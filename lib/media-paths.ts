import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import os from 'node:os';
import path from 'node:path';
import { resolveDataProfile, resolveLocalDataDir } from './data-paths';

/** 画布与生成记录用到的三类媒体。 */
export type MediaKind = 'image' | 'video' | 'audio';

/** 媒体库内的子目录名；各 storage 模块默认根都指向这里。 */
export const MEDIA_DIRECTORY_NAMES: Record<MediaKind, string> = {
  image: 'images',
  video: 'videos',
  audio: 'audio',
};

export const MEDIA_KINDS: MediaKind[] = ['image', 'video', 'audio'];

export type MediaStorageSettings = {
  mediaStoragePath?: string;
  imageStoragePath?: string;
  videoStoragePath?: string;
  audioStoragePath?: string;
};

export type MediaStoragePaths = Record<MediaKind, string>;

const REGISTRY_FILE = 'media-roots.json';

/**
 * All run modes share the user-level library by default, independent of the
 * checkout, version directory or data profile. SANMAO_MEDIA_ROOT explicitly
 * selects a different root for portable or custom layouts.
 */
export function resolveMediaRootDir(cwd = process.cwd(), configured: string | undefined = process.env.SANMAO_MEDIA_ROOT) {
  const value = String(configured || '').trim();
  if (value) return path.resolve(cwd, value);
  let home = '';
  try { home = os.homedir(); } catch { home = ''; }
  // This root must survive checkout, data-profile and installation-directory changes.
  return home ? path.join(home, '.sanmao-ai', 'media') : path.join(cwd, '.data', 'media');
}

/** Previous default retained as a read/copy source; files are never removed. */
export function legacyDefaultMediaDirectory(kind: MediaKind, cwd = process.cwd()) {
  let home = '';
  try { home = os.homedir(); } catch { home = ''; }
  const root = home ? path.join(home, '.sanmao-ai', 'media') : path.join(cwd, '.data', 'media');
  return path.join(root, MEDIA_DIRECTORY_NAMES[kind]);
}

/** Media directory used by the earlier per-data-profile default. */
export function dataProfileMediaDirectory(kind: MediaKind, cwd = process.cwd()) {
  return path.join(resolveLocalDataDir(cwd), 'media', MEDIA_DIRECTORY_NAMES[kind]);
}

/** Previous checkouts stored media under their own data profile. Keep these roots read-only. */
export function legacyCheckoutMediaDirectories(kind: MediaKind, cwd = process.cwd()) {
  const root = path.resolve(cwd);
  const directory = MEDIA_DIRECTORY_NAMES[kind];
  return [
    path.join(/*turbopackIgnore: true*/ root, '.data', 'media', directory),
    path.join(/*turbopackIgnore: true*/ root, '.data', directory),
    path.join(/*turbopackIgnore: true*/ root, 'data', 'media', directory),
    path.join(/*turbopackIgnore: true*/ root, 'data', directory),
  ];
}

/** 某一类媒体的默认目录，例如 <mediaRoot>/images。 */
export function mediaDirectory(kind: MediaKind, cwd = process.cwd()) {
  return path.join(resolveMediaRootDir(cwd), MEDIA_DIRECTORY_NAMES[kind]);
}

/** Resolve the single configured library, or preserve pre-upgrade per-kind paths. */
export function resolveMediaStoragePaths(settings: MediaStorageSettings = {}, cwd = process.cwd()): MediaStoragePaths {
  if (Object.prototype.hasOwnProperty.call(settings, 'mediaStoragePath')) {
    const configured = String(settings.mediaStoragePath || '').trim() || undefined;
    const root = resolveMediaRootDir(cwd, configured);
    return Object.fromEntries(MEDIA_KINDS.map((kind) => [kind, path.join(root, MEDIA_DIRECTORY_NAMES[kind])])) as MediaStoragePaths;
  }

  const legacyPaths: Record<MediaKind, string | undefined> = {
    image: settings.imageStoragePath || process.env.SANMAO_IMAGE_STORAGE_PATH,
    video: settings.videoStoragePath || process.env.SANMAO_VIDEO_STORAGE_PATH,
    audio: settings.audioStoragePath || process.env.SANMAO_AUDIO_STORAGE_PATH,
  };
  return Object.fromEntries(MEDIA_KINDS.map((kind) => [
    kind,
    path.resolve(cwd, String(legacyPaths[kind] || '').trim() || mediaDirectory(kind, cwd)),
  ])) as MediaStoragePaths;
}

/** A legacy split configuration opens its image directory until the user unifies it. */
export function usesLegacyMediaStoragePaths(settings: MediaStorageSettings = {}, cwd = process.cwd()) {
  if (Object.prototype.hasOwnProperty.call(settings, 'mediaStoragePath')) return false;
  const current = resolveMediaStoragePaths(settings, cwd);
  const unifiedDefault = resolveMediaStoragePaths({ mediaStoragePath: '' }, cwd);
  return MEDIA_KINDS.some((kind) => path.resolve(current[kind]) !== path.resolve(unifiedDefault[kind]));
}

export function resolveMediaStorageRoot(settings: MediaStorageSettings = {}, cwd = process.cwd()) {
  if (Object.prototype.hasOwnProperty.call(settings, 'mediaStoragePath')) {
    return resolveMediaRootDir(cwd, String(settings.mediaStoragePath || '').trim() || undefined);
  }
  const paths = resolveMediaStoragePaths(settings, cwd);
  const image = path.resolve(paths.image);
  const video = path.resolve(paths.video);
  if (path.basename(image) === MEDIA_DIRECTORY_NAMES.image
    && path.basename(video) === MEDIA_DIRECTORY_NAMES.video
    && path.dirname(image) === path.dirname(video)) return path.dirname(image);
  return image;
}

function registryPath(cwd = process.cwd()) {
  // Keep the lookup index outside version checkouts and configured media roots.
  return path.join(path.dirname(legacyDefaultMediaDirectory('image', cwd)), REGISTRY_FILE);
}

type MediaRootRegistry = {
  version: number;
  updatedAt: string;
  roots: Record<string, string[]>;
  lookupOnlyRoots: Record<string, string[]>;
};

const registryCache = new Map<string, MediaRootRegistry>();

function emptyRegistry(): MediaRootRegistry {
  return { version: 1, updatedAt: new Date(0).toISOString(), roots: {}, lookupOnlyRoots: {} };
}

function readRegistryFile(file: string): MediaRootRegistry {
  const cached = registryCache.get(file);
  if (cached) return cached;
  let value = emptyRegistry();
  try {
    const parsed = JSON.parse(readFileSync(file, 'utf8')) as Partial<MediaRootRegistry>;
    if (parsed && typeof parsed === 'object' && parsed.roots && typeof parsed.roots === 'object') {
      const roots: Record<string, string[]> = {};
      const lookupOnlyRoots: Record<string, string[]> = {};
      for (const kind of MEDIA_KINDS) {
        const list = (parsed.roots as Record<string, unknown>)[kind];
        if (Array.isArray(list)) {
          roots[kind] = list.filter((item): item is string => typeof item === 'string' && item.trim().length > 0);
        }
        const lookupList = parsed.lookupOnlyRoots && typeof parsed.lookupOnlyRoots === 'object'
          ? (parsed.lookupOnlyRoots as Record<string, unknown>)[kind]
          : undefined;
        if (Array.isArray(lookupList)) {
          lookupOnlyRoots[kind] = lookupList.filter((item): item is string => typeof item === 'string' && Boolean(roots[kind]?.includes(item)));
        }
      }
      value = { version: 1, updatedAt: String(parsed.updatedAt || ''), roots, lookupOnlyRoots };
    }
  } catch { /* 注册表缺失或损坏时按空表处理，不影响默认目录。 */ }
  registryCache.set(file, value);
  return value;
}

function registryRootsForRead(cwd = process.cwd()) {
  const installedDataDir = resolveDataProfile(cwd, {
    ...process.env,
    SANMAO_DATA_DIR: undefined,
    SANMAO_DATA_MODE: undefined,
    SANMAO_INSTALL_MODE: 'installed',
    SANMAO_INSTALLED: undefined,
    SANMAO_PORTABLE: undefined,
  }).dataDir;
  return [...new Set([
    path.dirname(legacyDefaultMediaDirectory('image', cwd)),
    resolveMediaRootDir(cwd),
    path.dirname(dataProfileMediaDirectory('image', cwd)),
    path.join(installedDataDir, 'media'),
    path.join(path.resolve(cwd), '.data', 'media'),
    path.join(path.resolve(cwd), 'data', 'media'),
  ])];
}

function readRegistry(cwd = process.cwd()): MediaRootRegistry {
  const merged = emptyRegistry();
  for (const root of registryRootsForRead(cwd)) {
    const stored = readRegistryFile(path.join(root, REGISTRY_FILE));
    for (const kind of MEDIA_KINDS) {
      const roots = [...new Set([...(merged.roots[kind] || []), ...(stored.roots[kind] || [])])];
      const lookupOnly = [...new Set([...(merged.lookupOnlyRoots[kind] || []), ...(stored.lookupOnlyRoots[kind] || [])])]
        .filter((item) => roots.includes(item));
      merged.roots[kind] = roots;
      merged.lookupOnlyRoots[kind] = lookupOnly;
    }
    if (stored.updatedAt > merged.updatedAt) merged.updatedAt = stored.updatedAt;
  }
  return merged;
}

function writeRegistry(value: MediaRootRegistry, cwd = process.cwd()) {
  const file = registryPath(cwd);
  const temporary = `${file}.${randomUUID()}.tmp`;
  try {
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(temporary, `${JSON.stringify(value, null, 2)}\n`, { encoding: 'utf8', flag: 'wx' });
    renameSync(temporary, file);
    registryCache.set(file, value);
    return true;
  } catch {
    return false;
  } finally {
    try { rmSync(temporary, { force: true }); } catch { /* 清理失败不能破坏已有注册表。 */ }
  }
}

/** 历史上出现过的媒体目录，用于在固定媒体库之外继续找回旧素材。 */
export function knownMediaRoots(kind: MediaKind, cwd = process.cwd()) {
  return readRegistry(cwd).roots[kind] || [];
}

/** 用户选择的自定义目录只作读取回退，不能被历史素材迁移顺带复制。 */
export function lookupOnlyMediaRoots(kind: MediaKind, cwd = process.cwd()) {
  return readRegistry(cwd).lookupOnlyRoots[kind] || [];
}

/** 批量保留历史读取目录；lookupOnly 标记不改变已有媒体文件。 */
export function rememberMediaRoots(kind: MediaKind, roots: readonly (string | undefined)[], cwd = process.cwd(), options: { lookupOnly?: boolean } = {}) {
  const targets = [...new Set(roots.map((root) => String(root || '').trim()).filter(Boolean).map((root) => path.resolve(cwd, root)))];
  if (!targets.length) return true;
  const registry = readRegistry(cwd);
  const current = registry.roots[kind] || [];
  // A registered directory may still contain files referenced by older projects;
  // never evict it just because the user has installed more versions.
  const next = [...current.filter((root) => !targets.includes(root)), ...targets];
  const currentLookupOnly = registry.lookupOnlyRoots[kind] || [];
  const lookupOnly = [...new Set([...currentLookupOnly, ...(options.lookupOnly ? targets : [])])].filter((root) => next.includes(root));
  if (next.length === current.length && next.every((root, index) => root === current[index])
    && lookupOnly.length === currentLookupOnly.length && lookupOnly.every((root, index) => root === currentLookupOnly[index])) return true;
  const value2: MediaRootRegistry = {
    version: 1,
    updatedAt: new Date().toISOString(),
    roots: { ...registry.roots, [kind]: next },
    lookupOnlyRoots: { ...registry.lookupOnlyRoots, [kind]: lookupOnly },
  };
  return writeRegistry(value2, cwd);
}

/** 历史目录发现仍为 best effort；设置切换可用批量接口确认登记是否成功。 */
export function rememberMediaRoot(kind: MediaKind, root: string | undefined, cwd = process.cwd()) {
  rememberMediaRoots(kind, [root], cwd);
}
