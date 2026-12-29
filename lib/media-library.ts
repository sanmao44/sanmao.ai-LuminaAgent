import { constants, existsSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { copyFile, lstat, link, mkdir, open, readdir, rename, rm, stat } from 'node:fs/promises';
import path from 'node:path';
import { resolveLocalDataDir } from './data-paths';
import {
  MEDIA_DIRECTORY_NAMES,
  MEDIA_KINDS,
  knownMediaRoots,
  legacyCheckoutMediaDirectories,
  lookupOnlyMediaRoots,
  legacyDefaultMediaDirectory,
  mediaDirectory,
  rememberMediaRoot,
  rememberMediaRoots,
  resolveMediaRootDir,
  type MediaKind,
} from './media-paths';

/** 各媒体类型的可落库扩展名，复制旧素材时只搬运真正属于该类媒体的文件。 */
const MEDIA_EXTENSIONS: Record<MediaKind, RegExp> = {
  image: /\.(png|jpe?g|webp|gif|bmp|svg|avif)$/i,
  video: /\.(mp4|webm|mov|m4v|ogv)$/i,
  audio: /\.(mp3|wav|ogg|oga|m4a|aac|flac|opus|weba|webm|pcm|bin)$/i,
};

const ENV_STORAGE_KEYS: Record<MediaKind, string> = {
  image: 'SANMAO_IMAGE_STORAGE_PATH',
  video: 'SANMAO_VIDEO_STORAGE_PATH',
  audio: 'SANMAO_AUDIO_STORAGE_PATH',
};

const COPY_CHUNK_BYTES = 256 * 1024;

export type MediaLibrarySummary = {
  root: string;
  copied: Record<MediaKind, number>;
  repaired: Record<MediaKind, number>;
  present: Record<MediaKind, number>;
  sources: Record<MediaKind, string[]>;
  enabled: boolean;
};

function emptyCounters() {
  return { image: 0, video: 0, audio: 0 } as Record<MediaKind, number>;
}

async function isExactPrefix(source: string, destination: string, prefixSize: number) {
  let sourceHandle: Awaited<ReturnType<typeof open>> | undefined;
  let destinationHandle: Awaited<ReturnType<typeof open>> | undefined;
  try {
    sourceHandle = await open(source, 'r');
    destinationHandle = await open(destination, 'r');
    let offset = 0;
    while (offset < prefixSize) {
      const length = Math.min(COPY_CHUNK_BYTES, prefixSize - offset);
      const sourceChunk = Buffer.allocUnsafe(length);
      const destinationChunk = Buffer.allocUnsafe(length);
      const [sourceRead, destinationRead] = await Promise.all([
        sourceHandle.read(sourceChunk, 0, length, offset),
        destinationHandle.read(destinationChunk, 0, length, offset),
      ]);
      if (sourceRead.bytesRead !== length || destinationRead.bytesRead !== length
        || !sourceChunk.equals(destinationChunk)) return false;
      offset += length;
    }
    return true;
  } catch {
    return false;
  } finally {
    await sourceHandle?.close().catch(() => undefined);
    await destinationHandle?.close().catch(() => undefined);
  }
}

/** Stage and flush each file before atomically making it visible in the library. */
async function copyMediaFile(source: string, destination: string) {
  const sourceBefore = await stat(source);
  const destinationBefore = await lstat(destination).catch(() => null);
  let shouldRepair = Boolean(destinationBefore?.isFile()
    && destinationBefore.size > 0
    && destinationBefore.size < sourceBefore.size
    && await isExactPrefix(source, destination, destinationBefore.size));
  if (destinationBefore && !shouldRepair) return 'present' as const;

  const temporary = destination + '.' + process.pid + '.' + randomUUID() + '.tmp';
  try {
    await copyFile(source, temporary, constants.COPYFILE_EXCL);
    const [temporaryStats, sourceAfter] = await Promise.all([stat(temporary), stat(source)]);
    if (temporaryStats.size !== sourceBefore.size || sourceAfter.size !== sourceBefore.size
      || sourceAfter.mtimeMs !== sourceBefore.mtimeMs) {
      throw new Error('媒体文件在迁移期间发生变化');
    }
    const handle = await open(temporary, 'r+');
    try { await handle.sync(); } finally { await handle.close(); }

    if (shouldRepair) {
      const current = await lstat(destination).catch(() => null);
      if (!current) {
        await link(temporary, destination);
        return 'copied' as const;
      }
      shouldRepair = Boolean(current.isFile()
        && current.size > 0
        && current.size < sourceBefore.size
        && await isExactPrefix(source, destination, current.size));
      if (!shouldRepair) return 'present' as const;
      await rename(temporary, destination);
      return 'repaired' as const;
    }

    try {
      await link(temporary, destination);
      return 'copied' as const;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
      const current = await lstat(destination).catch(() => null);
      const isRepairable = Boolean(current?.isFile()
        && current.size > 0
        && current.size < sourceBefore.size
        && await isExactPrefix(source, destination, current.size));
      if (!isRepairable) return 'present' as const;
      await rename(temporary, destination);
      return 'repaired' as const;
    }
  } finally {
    await rm(temporary, { force: true }).catch(() => undefined);
  }
}

function uniquePaths(values: Array<string | undefined>) {
  const result: string[] = [];
  for (const value of values) {
    const trimmed = String(value || '').trim();
    if (!trimmed) continue;
    const resolved = path.resolve(trimmed);
    if (!result.includes(resolved)) result.push(resolved);
  }
  return result;
}

/** 每类媒体的历史目录候选：旧运行目录的 .data、旧版 image_generation_records、以及注册表里的目录。 */
export function mediaSourceRoots(kind: MediaKind, cwd = process.cwd()) {
  const localData = resolveLocalDataDir(cwd);
  const directory = MEDIA_DIRECTORY_NAMES[kind];
  const lookupOnlyRoots = new Set([...lookupOnlyMediaRoots(kind, cwd), ...legacyCheckoutMediaDirectories(kind, cwd)].map((root) => path.resolve(root)));
  return uniquePaths([
    String(process.env.SANMAO_MEDIA_ROOT || '').trim() ? undefined : legacyDefaultMediaDirectory(kind, cwd),
    kind === 'image' ? path.join(cwd, '..', 'image_generation_records') : '',
    ...legacyCheckoutMediaDirectories(kind, cwd),
    process.env[ENV_STORAGE_KEYS[kind]],
    path.join(localData, directory),
    path.join(localData, 'media', directory),
    ...knownMediaRoots(kind, cwd),
  ]).filter((root) => !lookupOnlyRoots.has(root));
}

async function listMediaFiles(root: string): Promise<string[]> {
  const directories = [root];
  const files: string[] = [];
  while (directories.length) {
    const directory = directories.pop()!;
    const entries = await readdir(directory, { withFileTypes: true }).catch(() => []);
    for (const entry of entries) {
      const target = path.join(directory, entry.name);
      if (entry.isDirectory()) directories.push(target);
      else if (entry.isFile()) files.push(target);
    }
  }
  return files;
}

async function mergeKind(kind: MediaKind, target: string, copyEnabled: boolean) {
  const summary = { copied: 0, repaired: 0, present: 0, sources: [] as string[] };
  const pattern = MEDIA_EXTENSIONS[kind];
  for (const source of mediaSourceRoots(kind)) {
    if (path.resolve(source) === path.resolve(target) || !existsSync(source)) continue;
    summary.sources.push(source);
    rememberMediaRoot(kind, source);
    if (!copyEnabled) continue;
    for (const file of await listMediaFiles(source)) {
      const name = path.basename(file);
      if (!pattern.test(name)) continue;
      const destination = path.join(target, name);
      try {
        const result = await copyMediaFile(file, destination);
        summary[result] += 1;
      } catch { /* 单个文件复制失败（占用/权限）不应影响其余素材。 */ }
    }
  }
  return summary;
}

let mergeInFlight: { key: string; promise: Promise<MediaLibrarySummary> } | null = null;

/**
 * 把历史运行目录里的媒体并入固定媒体库（只复制、不删除、同名跳过）。
 * 即使复制被跳过，注册表也会让 /api/storage/* 继续从旧目录读取素材。
 */
export async function ensureMediaLibrary(): Promise<MediaLibrarySummary> {
  const key = resolveMediaRootDir();
  if (mergeInFlight?.key === key) return mergeInFlight.promise;
  const promise = runMediaLibraryMerge().catch(() => ({
    root: resolveMediaRootDir(),
    copied: emptyCounters(),
    repaired: emptyCounters(),
    present: emptyCounters(),
    sources: { image: [], video: [], audio: [] } as Record<MediaKind, string[]>,
    enabled: false,
  }));
  mergeInFlight = { key, promise };
  return promise;
}

/** 真正执行一次并入；ensureMediaLibrary 会按媒体库根做进程内去重。 */
export async function runMediaLibraryMerge(): Promise<MediaLibrarySummary> {
  const root = resolveMediaRootDir();
  const copyEnabled = process.env.SANMAO_MEDIA_LIBRARY_COPY !== '0';
  const summary: MediaLibrarySummary = {
    root,
    copied: emptyCounters(),
    repaired: emptyCounters(),
    present: emptyCounters(),
    sources: { image: [], video: [], audio: [] } as Record<MediaKind, string[]>,
    enabled: copyEnabled,
  };
  const cwd = process.cwd();
  for (const kind of MEDIA_KINDS) {
    const lookupOnlyCheckoutRoots = legacyCheckoutMediaDirectories(kind, cwd).filter(existsSync);
    if (lookupOnlyCheckoutRoots.length
      && !rememberMediaRoots(kind, lookupOnlyCheckoutRoots, cwd, { lookupOnly: true })) {
      throw new Error(`无法持久记录 ${kind} 历史素材目录`);
    }
    const target = mediaDirectory(kind);
    // 用户显式配置过存储路径时尊重其选择，只登记目录用于回退。
    const explicit = String(process.env[ENV_STORAGE_KEYS[kind]] || '').trim();
    if (copyEnabled && !explicit) {
      try { await mkdir(target, { recursive: true }); } catch { /* 目录创建失败时后续复制会自然跳过。 */ }
    }
    const result = await mergeKind(kind, target, copyEnabled && !explicit);
    summary.copied[kind] = result.copied;
    summary.repaired[kind] = result.repaired;
    summary.present[kind] = result.present;
    summary.sources[kind] = result.sources;
  }
  return summary;
}
