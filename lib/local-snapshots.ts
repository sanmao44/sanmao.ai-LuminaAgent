import { createHash } from 'node:crypto';
import { createWriteStream, existsSync } from 'node:fs';
import { copyFile, lstat, mkdir, mkdtemp, readFile, readdir, rename, rm, stat, statfs, writeFile } from 'node:fs/promises';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import path from 'node:path';
import { createBackupArchiveStream, extractBackupArchiveFile, sha256, sha256File, type BackupArchiveFileEntry, type BackupArchiveEntry } from './backup-archive';
import { decryptBackupFile, encryptBackupFile } from './backup-crypto';
import { collectUnreferencedSnapshotMedia, ensureSnapshotMediaBlob, hashSnapshotMedia, listSnapshotMediaBlobs, restoreSnapshotMediaBlob, withSnapshotMediaStoreLock } from './local-snapshot-media-store';
import { recoverCanvasSnapshotImages, type SnapshotMediaReference } from './local-snapshot-canvas-images';
import { getStorageRoots } from './image-storage';
import { resolveMediaStoragePaths, type MediaStorageSettings } from './media-paths';
import { getAudioStorageRoots } from './audio-storage';
import { PORTABLE_TASK_FILES, validateDurableTaskRecords } from './persistence-domain-registry';
import { getVideoStorageRoots } from './video-storage';
import { encryptSecret } from './store';
import { resolveLocalDataDir, resolveProviderConfigDir } from './data-paths';
import { BackupRestoreTransaction, withStorageMaintenance } from './backup-restore-transaction';
import { validateWorkspaceShape } from './workspace-format';
import { parseBackupMcpConfig } from './backup-schema';
import { assertSqliteRestoreCanReplace, isSqliteActive, listSqliteRecords, markSqliteDatabaseChanged, openSqliteDatabase, readSqliteRecord, replaceSqliteDomain, sqliteDatabasePath } from './database/sqlite';
import { getStoredStateForBackup } from './store';
import { readAuthoritativeWorkspace } from './repositories/server-workspace-repository';

const dataDir = resolveLocalDataDir();
const providerConfigDir = resolveProviderConfigDir();
const snapshotDir = path.join(dataDir, 'backups', 'auto');
const statePath = path.join(providerConfigDir, 'state.json');
const workspacePath = path.join(dataDir, 'workspace.json');
const keyPath = path.join(providerConfigDir, 'master.key');
const snapshotKeyPath = path.join(providerConfigDir, 'snapshot.key');
const SNAPSHOT_FORMAT = 'sanmao-ai-auto-snapshot';
const SNAPSHOT_SCHEMA_VERSION = 2;
const SNAPSHOT_METADATA_SUFFIX = '.meta.json';
const KEEP_SNAPSHOTS = 3;
/** 快照失败后的退避时长：心跳每 2 秒触发一次，不能失败一次就重试一次。 */
const SNAPSHOT_RETRY_BACKOFF_MS = 30 * 60 * 1000;
let snapshotRetryAfter = 0;
/** Local snapshots deduplicate encrypted media blobs by plaintext SHA-256. */
const configuredSnapshotMaxBytes = Number(process.env.SANMAO_SNAPSHOT_TOTAL_MAX_BYTES);
const SNAPSHOT_TOTAL_MAX_BYTES = Number.isSafeInteger(configuredSnapshotMaxBytes) && configuredSnapshotMaxBytes > 0
  ? configuredSnapshotMaxBytes : 8 * 1024 * 1024 * 1024;
// Conservative allowance for one encrypted blob envelope plus its archive reference.
const MEDIA_OVERHEAD_BYTES = 1024;
const SNAPSHOT_MIN_FREE_BYTES = Number(process.env.SANMAO_SNAPSHOT_MIN_FREE_BYTES || 1536 * 1024 * 1024);
const SNAPSHOT_SIGNATURE_PATH = path.join(snapshotDir, 'content-signature.json');
/** 任务队列与 MCP 配置体积很小，恢复后缺了会丢状态，快照里一并带上。 */
export const SNAPSHOT_DURABLE_FILES = PORTABLE_TASK_FILES;
/** Media formats accepted by the storage layer and preserved by snapshots. */
const SNAPSHOT_MEDIA_PATTERNS = {
  videos: /\.(mp4|webm|mov|m4v|ogv)$/i,
  audio: /\.(mp3|wav|ogg|oga|m4a|aac|flac|opus|pcm|webm)$/i,
  images: /\.(png|jpe?g|webp|gif|bmp|svg|avif)$/i,
} as const;

type SnapshotMediaStats = { videos: number; audio: number; images: number; skipped: number };

type SnapshotMediaKind = 'videos' | 'audio' | 'images';
type SnapshotMediaPlanItem = { name: string; file: string; size: number; sha256: string; kind: SnapshotMediaKind };
type SnapshotMediaPlan = { items: SnapshotMediaPlanItem[]; bytes: number; skipped: number; signature: string[] };

/** Hash media content so unchanged files deduplicate even when names or timestamps change. */
async function planSnapshotMedia(settings: MediaStorageSettings, mediaBudget: number): Promise<SnapshotMediaPlan> {
  const items: SnapshotMediaPlanItem[] = [];
  const signature: string[] = [];
  let bytes = 0;
  let skipped = 0;
  const maxMediaBudget = mediaBudget;
  const included = new Set<string>();
  const mediaPaths = resolveMediaStoragePaths(settings);
  const targets = [
    { folder: 'videos' as const, pattern: SNAPSHOT_MEDIA_PATTERNS.videos, roots: getVideoStorageRoots(mediaPaths.video) },
    { folder: 'audio' as const, pattern: SNAPSHOT_MEDIA_PATTERNS.audio, roots: getAudioStorageRoots(mediaPaths.audio) },
    { folder: 'images' as const, pattern: SNAPSHOT_MEDIA_PATTERNS.images, roots: getStorageRoots(mediaPaths.image) },
  ];
  for (const target of targets) {
    const candidates: Array<{ relative: string; file: string; size: number; sha256: string }> = [];
    const seenRelative = new Set<string>();
    for (const root of target.roots.map((value) => path.resolve(value))) {
      for (const file of await listFiles(root)) {
        const relative = path.relative(root, file).split(path.sep).join('/');
        if (!relative || !target.pattern.test(relative) || seenRelative.has(relative)) continue;
        seenRelative.add(relative);
        const info = await stat(file);
        if (!info.isFile()) continue;
        if (info.size + MEDIA_OVERHEAD_BYTES > maxMediaBudget) { skipped += 1; continue; }
        const content = await hashSnapshotMedia(file);
        candidates.push({ relative, file, size: content.bytes, sha256: content.sha256 });
      }
    }
    candidates.sort((left, right) => left.relative.localeCompare(right.relative));
    for (const candidate of candidates) {
      const name = target.folder + '/' + candidate.relative;
      const cost = MEDIA_OVERHEAD_BYTES + Buffer.byteLength(name) + (included.has(candidate.sha256) ? 0 : candidate.size);
      if (cost > mediaBudget) { skipped += 1; continue; }
      mediaBudget -= cost;
      included.add(candidate.sha256);
      items.push({ name, file: candidate.file, size: candidate.size, sha256: candidate.sha256, kind: target.folder });
      signature.push(name + ':' + candidate.size + ':' + candidate.sha256);
      bytes += candidate.size;
    }
  }
  return { items, bytes, skipped, signature };
}
type LocalSnapshotResult = {
  path: string;
  createdAt: string;
  bytes: number;
  imageCount: number;
  videoCount: number;
  audioCount: number;
  skippedMediaCount: number;
  reason: string;
  /** 素材与上次快照完全一致时跳过重复打包。 */
  skipped?: boolean;
};
const snapshotsInFlight = new Map<string, Promise<LocalSnapshotResult>>();

function jsonBuffer(value: unknown) { return Buffer.from(JSON.stringify(value, null, 2), 'utf8'); }

async function listFiles(root: string): Promise<string[]> {
  try {
    const files: string[] = [];
    for (const entry of await readdir(root, { withFileTypes: true })) {
      const target = path.join(root, entry.name);
      if (entry.isDirectory()) files.push(...await listFiles(target));
      else if (entry.isFile()) files.push(target);
    }
    return files;
  } catch (error) {
    if ((error as NodeJS.ErrnoException)?.code === 'ENOENT') return [];
    throw error;
  }
}
async function snapshotPassword() {
  const readSnapshotKey = async () => {
    try {
      const value = (await readFile(snapshotKeyPath, 'utf8')).trim();
      if (/^[a-f0-9]{64}$/i.test(value)) return value;
      throw new Error('Local snapshot key format is invalid; existing recovery points were preserved.');
    } catch (error) {
      if ((error as NodeJS.ErrnoException)?.code === 'ENOENT') return null;
      throw error;
    }
  };
  const stable = await readSnapshotKey();
  if (stable) return stable;

  // Preserve the external-key contract: use the passphrase as supplied, never write it to disk.
  const external = process.env.SANMAO_MASTER_KEY?.trim();
  if (external) return external;

  // Preserve the file-backed snapshot key before a portable restore can rotate master.key.
  let candidate: string | undefined;
  try { candidate = (await readFile(keyPath, 'utf8')).trim(); }
  catch (error) { if ((error as NodeJS.ErrnoException)?.code !== 'ENOENT') throw error; }
  if (!candidate || !/^[a-f0-9]{64}$/i.test(candidate)) {
    await encryptSecret('SANMAO snapshot key initialization');
    candidate = (await readFile(keyPath, 'utf8')).trim();
  }
  if (!/^[a-f0-9]{64}$/i.test(candidate)) throw new Error('Local snapshot key is unavailable.');

  await mkdir(providerConfigDir, { recursive: true });
  try {
    await writeFile(snapshotKeyPath, candidate + '\n', { encoding: 'utf8', mode: 0o600, flag: 'wx', flush: true });
    return candidate;
  } catch (error) {
    if ((error as NodeJS.ErrnoException)?.code !== 'EEXIST') throw error;
    const raced = await readSnapshotKey();
    if (!raced) throw new Error('Local snapshot key could not be initialized safely.');
    return raced;
  }
}
function snapshotName() { return 'snapshot-v2-' + new Date().toISOString().replace(/[:.]/g, '-') + '.sanmao-snapshot'; }

async function createLocalSnapshotInternal(reason: string, protectedSnapshotName?: string) {
  await mkdir(snapshotDir, { recursive: true });
  const password = await snapshotPassword();
  const sqliteActive = isSqliteActive(dataDir);
  const state = sqliteActive
    ? jsonBuffer(await getStoredStateForBackup())
    : await readFile(statePath).catch((error) => (error as NodeJS.ErrnoException)?.code === 'ENOENT' ? jsonBuffer({ schemaVersion: 2, providers: [], models: [], settings: { agentModelId: null, defaultImageModelId: null, defaultProviderId: null, imageStoragePath: '' } }) : Promise.reject(error));
  const workspace = sqliteActive
    ? (() => { const value = readAuthoritativeWorkspace(dataDir); return value ? jsonBuffer(value) : Buffer.alloc(0); })()
    : await readFile(workspacePath).catch((error) => (error as NodeJS.ErrnoException)?.code === 'ENOENT' ? Buffer.alloc(0) : Promise.reject(error));
  const durable = new Map<string, Buffer>();
  for (const name of SNAPSHOT_DURABLE_FILES) {
    const data = sqliteActive
      ? jsonBuffer(listSqliteRecords<Record<string, unknown>>('task:' + name, dataDir).map((record) => record.value))
      : await readFile(path.join(dataDir, name)).catch((error) => (error as NodeJS.ErrnoException)?.code === 'ENOENT' ? jsonBuffer([]) : Promise.reject(error));
    validateDurableTaskRecords(JSON.parse(data.toString('utf8')) as unknown, name);
    durable.set(name, data);
  }
  const emptyMcpConfig = { version: 1, servers: [] };
  const mcpConfig = sqliteActive
    ? jsonBuffer(readSqliteRecord('mcp', 'primary', dataDir) ?? emptyMcpConfig)
    : await readFile(path.join(dataDir, 'mcp', 'servers.json')).catch((error) => (error as NodeJS.ErrnoException)?.code === 'ENOENT' ? jsonBuffer(emptyMcpConfig) : Promise.reject(error));
  parseBackupMcpConfig(mcpConfig);
  const logFiles = (await readdir(dataDir).catch((error) => (error as NodeJS.ErrnoException)?.code === 'ENOENT' ? [] : Promise.reject(error))).filter((value) => /^generation-logs(?:-\d+)?\.jsonl$/.test(value));
  const logData = new Map<string, Buffer>();
  for (const name of logFiles) {
    const data = await readFile(path.join(dataDir, name)).catch((error) => (error as NodeJS.ErrnoException)?.code === 'ENOENT' ? null : Promise.reject(error));
    if (data) logData.set(name, data);
  }
  const key = process.env.SANMAO_MASTER_KEY?.trim() ? Buffer.alloc(0) : await readFile(keyPath).catch((error) => (error as NodeJS.ErrnoException)?.code === 'ENOENT' ? Buffer.alloc(0) : Promise.reject(error));
  const stateObject = JSON.parse(state.toString('utf8')) as { settings?: { imageStoragePath?: string; videoStoragePath?: string } };
  const dataBytes = state.byteLength + workspace.byteLength + mcpConfig.byteLength
    + [...durable.values()].reduce((sum, data) => sum + data.byteLength, 0)
    + [...logData.values()].reduce((sum, data) => sum + data.byteLength, 0) + key.byteLength;
  const protection = reason === 'before-restore' || reason === 'before-snapshot-restore';
  const mediaBudget = reason === 'scheduled' ? Math.max(0, SNAPSHOT_TOTAL_MAX_BYTES - dataBytes - 4096) : Infinity;
  const manifests = new Map<string, Record<string, unknown>>();
  const retained = reason === 'scheduled' && workspace.length
    ? await recoverCanvasSnapshotImages({
      workspace,
      imageRoot: resolveMediaStoragePaths(stateObject.settings).image,
      sources: canvasRecoverySources(password, manifests),
      restore: async (reference, outputPath) => {
        if (!await reserveSnapshotSpace(reference.bytes + dataBytes * 2, path.dirname(outputPath))) {
          throw new Error('磁盘剩余空间不足，已保留原图恢复点');
        }
        return restoreSnapshotMediaBlob({
          blobPath: path.join(snapshotDir, reference.blob), outputPath, password,
          bytes: reference.bytes, sha256: reference.sha256,
        });
      },
    }).catch(() => { console.warn('[Snapshot] 画布原图检查未完成，继续创建快照。'); return []; })
    : [];
  const mediaPlan = await planSnapshotMedia(stateObject.settings || {}, mediaBudget);

  const signature = createHash('sha256').update(JSON.stringify({
    state: sha256(state),
    workspace: sha256(workspace),
    mcp: sha256(mcpConfig),
    durable: [...durable].map(([name, data]) => [name, sha256(data)]),
    logs: [...logData].map(([name, data]) => [name, sha256(data)]),
    key: key.length ? sha256(key) : null,
    media: mediaPlan.signature,
    skipped: mediaPlan.skipped,
  })).digest('hex');

  if (reason === 'scheduled') {
    const previous = await readSnapshotSignature();
    if (previous && previous.signature === signature) {
      const existing = (await listLocalSnapshots()).find((item) => item.name === previous.snapshot);
      if (existing && (manifests.get(existing.path) ?? await readSnapshotManifest(existing.path, password).catch(() => null))?.signature === signature) {
        const checkedBlobs = new Set<string>();
        for (const item of mediaPlan.items) {
          if (checkedBlobs.has(item.sha256)) continue;
          checkedBlobs.add(item.sha256);
          await ensureSnapshotMediaBlob({ filePath: item.file, storeRoot: snapshotDir, bytes: item.size, sha256: item.sha256, password });
        }
        await writeSnapshotSignature(signature, previous.snapshot);
        return { ...existing, ...mediaPlanCounts(mediaPlan), skippedMediaCount: mediaPlan.skipped, reason, skipped: true };
      }
    }
  }

  const existingBlobs = new Map((await listSnapshotMediaBlobs(snapshotDir)).map((blob) => [blob.sha256, blob.bytes]));
  const blobSizes = new Map<string, number>();
  for (const item of mediaPlan.items) blobSizes.set(item.sha256, existingBlobs.get(item.sha256) ?? (item.size + MEDIA_OVERHEAD_BYTES));
  let newBlobBytes = 0;
  let snapshotBlobBytes = 0;
  for (const [hash, bytes] of blobSizes) {
    snapshotBlobBytes += bytes;
    if (!existingBlobs.has(hash)) newBlobBytes += bytes;
  }
  const plannedBytes = newBlobBytes + dataBytes * 2 + 1024 * 1024;
  if (!await reserveSnapshotSpace(plannedBytes)) {
    throw new Error('磁盘剩余空间不足，已跳过本次快照；现有快照不会被提前删除');
  }

  const media: SnapshotMediaStats = { videos: 0, audio: 0, images: 0, skipped: mediaPlan.skipped };
  const mediaFiles: Array<{ name: string; bytes: number; sha256: string; blob: string }> = [];
  for (const item of mediaPlan.items) {
    mediaFiles.push({ name: item.name, bytes: item.size, sha256: item.sha256, blob: 'media/' + item.sha256 + '.blob' });
    media[item.kind] += 1;
  }

  const entries: BackupArchiveEntry[] = [{ name: 'server/state.json', data: state }];
  if (workspace.length) entries.push({ name: 'client/client.json', data: workspace });
  if (mcpConfig.length) entries.push({ name: 'server/mcp/servers.json', data: mcpConfig });
  for (const [name, data] of durable) entries.push({ name: 'server/tasks/' + name, data });
  for (const [name, data] of logData) entries.push({ name: 'server/logs/' + name, data });
  if (key.length) entries.push({ name: 'server/master.key', data: key });

  const createdAt = new Date().toISOString();
  const manifest = {
    format: SNAPSHOT_FORMAT,
    version: 2,
    schemaVersion: SNAPSHOT_SCHEMA_VERSION,
    canonical: { workspace: 'client/client.json' },
    reason,
    createdAt,
    signature,
    media,
    mediaFiles,
    files: entries.map((entry) => ({ name: entry.name, bytes: entry.data.byteLength, sha256: sha256(entry.data) })),
  };
  const archiveEntries: BackupArchiveEntry[] = [{ name: 'manifest.json', data: jsonBuffer(manifest) }, ...entries];
  const file = path.join(snapshotDir, snapshotName());
  const archivePath = file + '.archive.tmp';
  const encryptedPath = file + '.tmp';
  const metadataPath = file + SNAPSHOT_METADATA_SUFFIX;
  const metadataTemp = metadataPath + '.tmp';
  try {
    await pipeline(Readable.from(createBackupArchiveStream(archiveEntries)), createWriteStream(archivePath, { flags: 'wx' }));
    await encryptBackupFile(archivePath, encryptedPath, password);
    const encryptedInfo = await stat(encryptedPath);
    if (!protection && encryptedInfo.size + snapshotBlobBytes > SNAPSHOT_TOTAL_MAX_BYTES) {
      throw new Error('单份快照超过容量上限；现有恢复点未裁剪。请使用便携备份或调整快照容量上限。');
    }
    await rm(archivePath, { force: true });
    const previousSnapshots = await listLocalSnapshots();
    const projectedBytes = previousSnapshots.reduce((sum, snapshot) => sum + snapshot.bytes, encryptedInfo.size + newBlobBytes)
      + [...existingBlobs.values()].reduce((sum, bytes) => sum + bytes, 0);
    let references: Awaited<ReturnType<typeof snapshotReferenceIndex>> = null;
    if (previousSnapshots.length >= KEEP_SNAPSHOTS || projectedBytes > SNAPSHOT_TOTAL_MAX_BYTES) {
      references = await snapshotReferenceIndex(previousSnapshots, password, manifests);
      if (!references) {
        if (!protection && projectedBytes > SNAPSHOT_TOTAL_MAX_BYTES) {
          throw new Error('快照目录将超过容量上限，且旧恢复点无法验证；未写入新快照，也未删除旧恢复点。');
        }
        console.warn('[Snapshot] 快照引用无法验证，已跳过自动裁剪。');
      }
    }
    let storedMediaBytes = 0;
    const stored = new Set<string>();
    for (const item of mediaPlan.items) {
      if (stored.has(item.sha256)) continue;
      stored.add(item.sha256);
      const blob = await ensureSnapshotMediaBlob({ filePath: item.file, storeRoot: snapshotDir, bytes: item.size, sha256: item.sha256, password });
      storedMediaBytes += blob.storedBytes;
    }
    const metadata = { storageVersion: 2, skippedMediaCount: media.skipped, imageCount: media.images, videoCount: media.videos, audioCount: media.audio, mediaBytes: mediaPlan.bytes, storedMediaBytes, updatedAt: createdAt };
    await writeFile(metadataTemp, JSON.stringify(metadata, null, 2) + '\n', { flag: 'wx', flush: true });
    await rename(metadataTemp, metadataPath);
    try { await rename(encryptedPath, file); }
    catch (error) { await rm(metadataPath, { force: true }).catch(() => undefined); throw error; }
    if (references) {
      const current = { name: path.basename(file), path: file, bytes: encryptedInfo.size };
      references.set(current.name, new Set(blobSizes.keys()));
      try { await pruneLocalSnapshots([current, ...previousSnapshots], references, [current.name, protectedSnapshotName, ...retained]); }
      catch { console.warn('[Snapshot] 自动快照清理未完成；新快照已保留。'); }
    }
    await writeSnapshotSignature(signature, path.basename(file));
    return {
      path: file,
      createdAt,
      bytes: encryptedInfo.size,
      imageCount: media.images,
      videoCount: media.videos,
      audioCount: media.audio,
      skippedMediaCount: media.skipped,
      reason,
      skipped: false,
    };
  } catch (error) {
    await rm(archivePath, { force: true }).catch(() => undefined);
    await rm(encryptedPath, { force: true }).catch(() => undefined);
    await rm(metadataTemp, { force: true }).catch(() => undefined);
    throw error instanceof Error ? error : new Error(String(error));
  }
}
function mediaPlanCounts(plan: SnapshotMediaPlan) {
  return {
    imageCount: plan.items.filter((item) => item.kind === 'images').length,
    videoCount: plan.items.filter((item) => item.kind === 'videos').length,
    audioCount: plan.items.filter((item) => item.kind === 'audio').length,
  };
}

async function snapshotFreeBytes(directory: string) {
  try {
    const info = await statfs(directory);
    return Number(info.bavail) * Number(info.bsize);
  } catch { return null; }
}

/** Never sacrifice an existing recovery point to make room for an uncommitted snapshot. */
async function reserveSnapshotSpace(requiredBytes: number, directory = snapshotDir) {
  const available = await snapshotFreeBytes(directory);
  return available === null || available >= requiredBytes + SNAPSHOT_MIN_FREE_BYTES;
}

function validateSnapshotMediaReferences(value: unknown): SnapshotMediaReference[] {
  if (!Array.isArray(value)) throw new Error('快照媒体引用清单无效');
  const names = new Set<string>();
  const bytesByHash = new Map<string, number>();
  return value.map((entry: unknown) => {
    if (!entry || typeof entry !== 'object') throw new Error('快照媒体引用无效');
    const item = entry as Partial<SnapshotMediaReference>;
    if (typeof item.name !== 'string' || typeof item.sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(item.sha256)
      || !Number.isSafeInteger(item.bytes) || Number(item.bytes) < 0
      || item.blob !== 'media/' + item.sha256 + '.blob' || item.name.includes('\\') || item.name.startsWith('/')) {
      throw new Error('快照媒体引用字段无效');
    }
    const folder = item.name.split('/')[0];
    const relative = item.name.slice(folder.length + 1);
    if (!relative || relative.split('/').includes('..') || !Object.prototype.hasOwnProperty.call(SNAPSHOT_MEDIA_PATTERNS, folder)
      || !SNAPSHOT_MEDIA_PATTERNS[folder as keyof typeof SNAPSHOT_MEDIA_PATTERNS].test(relative) || names.has(item.name)) {
      throw new Error('快照媒体引用路径无效');
    }
    const knownBytes = bytesByHash.get(item.sha256);
    if (knownBytes !== undefined && knownBytes !== item.bytes) throw new Error('相同快照媒体摘要的大小不一致');
    bytesByHash.set(item.sha256, Number(item.bytes));
    names.add(item.name);
    return { name: item.name, bytes: Number(item.bytes), sha256: item.sha256, blob: item.blob };
  });
}

async function readSnapshotManifest(snapshotPath: string, password: string) {
  const temporary = await mkdtemp(path.join(snapshotDir, '.snapshot-manifest-'));
  try {
    const archivePath = path.join(temporary, 'archive.gz');
    const entriesPath = path.join(temporary, 'entries');
    await decryptBackupFile(snapshotPath, archivePath, password);
    const entries = await extractBackupArchiveFile(archivePath, entriesPath);
    const manifest = entries.find((entry) => entry.name === 'manifest.json');
    if (!manifest) throw new Error('快照缺少 manifest.json');
    return JSON.parse(await readFile(manifest.filePath, 'utf8')) as Record<string, unknown>;
  } finally {
    await rm(temporary, { recursive: true, force: true });
  }
}

/** Read each authenticated manifest once per run, including the later retention check. */
async function* canvasRecoverySources(password: string, manifests: Map<string, Record<string, unknown>>) {
  for (const snapshot of await listLocalSnapshots()) {
    try {
      const manifest = await readSnapshotManifest(snapshot.path, password);
      manifests.set(snapshot.path, manifest);
      if (manifest.format !== SNAPSHOT_FORMAT || manifest.version !== 2 || manifest.schemaVersion !== SNAPSHOT_SCHEMA_VERSION) continue;
      yield { snapshot: snapshot.name, media: validateSnapshotMediaReferences(manifest.mediaFiles) };
    } catch { /* A damaged archive does not prevent checking older copies. */ }
  }
}

async function snapshotReferenceIndex(snapshots: Array<{ name: string; path: string }>, password: string, manifests?: Map<string, Record<string, unknown>>) {
  // null values are authenticated, self-contained legacy restore points. Do not auto-evict them.
  const index = new Map<string, Set<string> | null>();
  try {
    for (const snapshot of snapshots) {
      const manifest = manifests?.get(snapshot.path) ?? await readSnapshotManifest(snapshot.path, password);
      if (manifest.format !== SNAPSHOT_FORMAT) return null;
      if (manifest.version === 1 && (manifest.schemaVersion === undefined || manifest.schemaVersion === 1)) {
        index.set(snapshot.name, null);
        continue;
      }
      if (manifest.version !== 2 || manifest.schemaVersion !== SNAPSHOT_SCHEMA_VERSION) return null;
      index.set(snapshot.name, new Set(validateSnapshotMediaReferences(manifest.mediaFiles).map((media) => media.sha256)));
    }
    return index;
  } catch {
    return null;
  }
}

function countSnapshotMedia(index: Map<string, Set<string> | null>) {
  const counts = new Map<string, number>();
  for (const refs of index.values()) {
    if (refs) for (const hash of refs) counts.set(hash, (counts.get(hash) ?? 0) + 1);
  }
  return counts;
}

/** Count shared blobs once, and open each archive at most once during retention. */
async function pruneLocalSnapshots(
  snapshots: Array<{ name: string; path: string; bytes: number }>,
  index: Map<string, Set<string> | null>,
  protectedNames: Array<string | undefined>,
) {
  const protectedSet = new Set(protectedNames);
  const rolling = snapshots.filter((snapshot) => index.get(snapshot.name) !== null);
  const counts = countSnapshotMedia(index);
  const blobs = new Map((await listSnapshotMediaBlobs(snapshotDir)).map((blob) => [blob.sha256, blob.bytes]));
  let remaining = rolling.length;
  let totalBytes = rolling.reduce((sum, snapshot) => sum + snapshot.bytes, 0);
  for (const hash of counts.keys()) totalBytes += blobs.get(hash) ?? 0;

  for (const snapshot of rolling.reverse()) {
    if (remaining <= 1 || (remaining <= KEEP_SNAPSHOTS && totalBytes <= SNAPSHOT_TOTAL_MAX_BYTES)) break;
    if (protectedSet.has(snapshot.name)) continue;
    await rm(snapshot.path);
    await rm(snapshot.path + SNAPSHOT_METADATA_SUFFIX, { force: true });
    remaining -= 1;
    totalBytes -= snapshot.bytes;
    for (const hash of index.get(snapshot.name) ?? []) {
      const count = counts.get(hash) ?? 0;
      if (count > 1) counts.set(hash, count - 1);
      else { counts.delete(hash); totalBytes -= blobs.get(hash) ?? 0; }
    }
  }
  await collectUnreferencedSnapshotMedia(snapshotDir, new Set(counts.keys()));
}

async function readSnapshotSignature() {
  try {
    const value = JSON.parse(await readFile(SNAPSHOT_SIGNATURE_PATH, 'utf8')) as { signature?: unknown; snapshot?: unknown; checkedAt?: unknown };
    if (typeof value.signature === 'string' && value.signature && typeof value.snapshot === 'string' && value.snapshot) {
      return { signature: value.signature, snapshot: value.snapshot, checkedAt: typeof value.checkedAt === 'string' ? value.checkedAt : null };
    }
  } catch {}
  return null;
}

async function writeSnapshotSignature(signature: string, snapshot: string) {
  const checkedAt = new Date().toISOString();
  await writeFile(SNAPSHOT_SIGNATURE_PATH, `${JSON.stringify({ signature, snapshot, checkedAt, updatedAt: checkedAt }, null, 2)}\n`, 'utf8').catch(() => undefined);
}

export async function createLocalSnapshotUnderLock(reason = 'scheduled', protectedSnapshotName?: string) {
  try { return await createLocalSnapshotInternal(reason, protectedSnapshotName); }
  catch (error) {
    try {
      const retained = await snapshotReferenceIndex(await listLocalSnapshots(), await snapshotPassword());
      if (retained) await collectUnreferencedSnapshotMedia(snapshotDir, new Set(countSnapshotMedia(retained).keys()));
    } catch { /* Cleanup must not replace the original snapshot failure. */ }
    throw error;
  }
}

export async function createLocalSnapshot(reason = 'scheduled') {
  const existing = snapshotsInFlight.get(reason);
  if (existing) return existing;
  const operation = withSnapshotMediaStoreLock(snapshotDir, () => createLocalSnapshotUnderLock(reason))
    .finally(() => { snapshotsInFlight.delete(reason); });
  snapshotsInFlight.set(reason, operation);
  return operation;
}

export async function ensureLocalSnapshot() {
  const snapshots = await listLocalSnapshots();
  const latest = snapshots[0];
  if (latest && Date.now() - new Date(latest.createdAt).getTime() < 24 * 60 * 60 * 1000) return latest;
  const signature = await readSnapshotSignature();
  if (latest && signature?.snapshot === latest.name && signature.checkedAt
    && Date.now() - Date.parse(signature.checkedAt) < 24 * 60 * 60 * 1000) return latest;
  if (Date.now() < snapshotRetryAfter) return latest ?? null;
  try {
    const created = await createLocalSnapshot('scheduled');
    snapshotRetryAfter = 0;
    return created;
  } catch (error) {
    // 心跳每 2 秒就会走到这里。失败后必须退避，否则每个心跳都要重新打包几 GB
    // 素材，把 CPU、内存和事件循环全部吃满，静态资源（服务商 logo 等）随之超时，
    // 界面看起来就是"所有 logo 都不见了"。同时不要把异常抛回心跳，避免前端
    // 认为会话失效而停止上报。
    snapshotRetryAfter = Date.now() + SNAPSHOT_RETRY_BACKOFF_MS;
    console.error('[Snapshot] 自动快照失败，将稍后重试：', error);
    return latest ?? null;
  }
}

export async function listLocalSnapshots() {
  const result: Array<{ name: string; path: string; createdAt: string; bytes: number; skippedMediaCount?: number; imageCount?: number; videoCount?: number; audioCount?: number }> = [];
  for (const name of await readdir(snapshotDir).catch((error) => (error as NodeJS.ErrnoException)?.code === 'ENOENT' ? [] : Promise.reject(error))) {
    if (!/^snapshot-.*\.sanmao-snapshot$/.test(name)) continue;
    const file = path.join(snapshotDir, name);
    let info: Awaited<ReturnType<typeof stat>>;
    try { info = await lstat(file); } catch (error) {
      if ((error as NodeJS.ErrnoException)?.code === 'ENOENT') continue;
      throw error;
    }
    let metadata: { skippedMediaCount?: number; imageCount?: number; videoCount?: number; audioCount?: number } = {};
    try { metadata = JSON.parse(await readFile(`${file}${SNAPSHOT_METADATA_SUFFIX}`, 'utf8')) as typeof metadata; } catch (error) {
      if ((error as NodeJS.ErrnoException)?.code !== 'ENOENT') metadata = {};
    }
    if (!info.isFile()) throw new Error('快照路径不是普通文件');
    result.push({ name, path: file, createdAt: new Date(info.mtimeMs).toISOString(), bytes: info.size,
      skippedMediaCount: metadata?.skippedMediaCount, imageCount: metadata?.imageCount,
      videoCount: metadata?.videoCount, audioCount: metadata?.audioCount });
  }
  return result.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

async function validateEntries(entries: BackupArchiveFileEntry[]) {
  const byName = new Map(entries.map((entry) => [entry.name, entry]));
  const manifestEntry = byName.get('manifest.json');
  const stateEntry = byName.get('server/state.json');
  if (!manifestEntry || !stateEntry) throw new Error('快照缺少 manifest.json 或 server/state.json');
  const manifest = JSON.parse(await readFile(manifestEntry.filePath, 'utf8')) as {
    format?: string;
    version?: number;
    schemaVersion?: number;
    canonical?: { workspace?: string };
    media?: { skipped?: number };
    mediaFiles?: unknown;
    files?: Array<{ name: string; bytes: number; sha256: string }>;
  };
  if (manifest.format !== SNAPSHOT_FORMAT || (manifest.version !== 1 && manifest.version !== 2) || !Array.isArray(manifest.files)) {
    throw new Error('快照格式不受支持');
  }
  const legacyWorkspaceEntry = manifest.schemaVersion === undefined;
  if (manifest.version === 1 && !legacyWorkspaceEntry
    && (manifest.schemaVersion !== 1 || manifest.canonical?.workspace !== 'client/client.json')) {
    throw new Error('快照 schema 版本或 canonical workspace 无效');
  }
  if (manifest.version === 2
    && (manifest.schemaVersion !== SNAPSHOT_SCHEMA_VERSION || manifest.canonical?.workspace !== 'client/client.json')) {
    throw new Error('快照 schema 版本或 canonical workspace 无效');
  }
  const expected = new Map<string, { name: string; bytes: number; sha256: string }>();
  for (const file of manifest.files) {
    if (!file || typeof file.name !== 'string' || !Number.isSafeInteger(file.bytes) || file.bytes < 0
      || typeof file.sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(file.sha256) || expected.has(file.name)) {
      throw new Error('快照文件清单无效');
    }
    expected.set(file.name, file);
  }
  for (const entry of entries) {
    if (entry.name === 'manifest.json') continue;
    const expectedEntry = expected.get(entry.name);
    if (!expectedEntry || expectedEntry.bytes !== entry.size || expectedEntry.sha256 !== entry.sha256) {
      throw new Error('快照文件校验失败');
    }
  }
  if (expected.size !== entries.length - 1) throw new Error('快照缺少文件');
  const state = JSON.parse(await readFile(stateEntry.filePath, 'utf8')) as { providers?: unknown; models?: unknown; settings?: Record<string, unknown> };
  if (!Array.isArray(state.providers) || !Array.isArray(state.models) || !state.settings || typeof state.settings !== 'object') {
    throw new Error('快照中的服务端配置格式无效');
  }
  const workspaceEntry = byName.get('client/client.json') || (legacyWorkspaceEntry ? byName.get('server/workspace.json') : undefined);
  if (workspaceEntry) validateWorkspaceShape(JSON.parse(await readFile(workspaceEntry.filePath, 'utf8')));
  const mediaFiles = manifest.version === 2 ? validateSnapshotMediaReferences(manifest.mediaFiles) : [];
  const tasks = new Map<string, ReturnType<typeof validateDurableTaskRecords>>();
  for (const name of SNAPSHOT_DURABLE_FILES) {
    const task = byName.get('server/tasks/' + name);
    if (!task) continue;
    let records: unknown;
    try { records = JSON.parse(await readFile(task.filePath, 'utf8')) as unknown; }
    catch { throw new Error('快照任务文件 JSON 无效：' + name); }
    tasks.set(name, validateDurableTaskRecords(records, name));
  }
  const mcpEntry = byName.get('server/mcp/servers.json');
  const mcp = mcpEntry ? parseBackupMcpConfig(await readFile(mcpEntry.filePath)) : null;
  return { byName, state, legacyWorkspaceEntry, manifest, mediaFiles, tasks, mcp };
}

export async function restoreLocalSnapshot(snapshotPath: string, configuredStorage: string | (MediaStorageSettings & { mediaStorageUsesLegacyPaths?: boolean }) = '') {
  return withStorageMaintenance(dataDir, async () => {
    const name = path.basename(snapshotPath);
    const selected = (await listLocalSnapshots()).find((item) => item.name === name && path.resolve(item.path) === path.resolve(snapshotPath));
    if (!selected) throw new Error('指定快照不存在');
    return restoreLocalSnapshotInternal(selected.path, configuredStorage, selected.name);
  });
}

async function restoreLocalSnapshotInternal(snapshotPath: string, configuredStorage: string | (MediaStorageSettings & { mediaStorageUsesLegacyPaths?: boolean }) = '', protectedSnapshotName?: string) {
  if (!existsSync(snapshotPath)) throw new Error('快照文件不存在');
  await mkdir(dataDir, { recursive: true });
  const password = await snapshotPassword();
  const temporary = await mkdtemp(path.join(dataDir, '.snapshot-restore-'));
  const transaction = new BackupRestoreTransaction(dataDir, 'snapshot-' + process.pid + '-' + Date.now());
  try {
    const archivePath = path.join(temporary, 'snapshot.archive.gz');
    const entriesPath = path.join(temporary, 'entries');
    await decryptBackupFile(snapshotPath, archivePath, password);
    const entries = await extractBackupArchiveFile(archivePath, entriesPath);
    const { byName, state, legacyWorkspaceEntry, manifest, mediaFiles, tasks, mcp } = await validateEntries(entries);
    const stagedMediaByHash = await stageSnapshotMedia(mediaFiles, temporary, password);
    await BackupRestoreTransaction.recover(dataDir);
    const sqliteActive = isSqliteActive(dataDir);
    if (sqliteActive) assertSqliteRestoreCanReplace(dataDir);
    await createLocalSnapshotUnderLock('before-snapshot-restore', protectedSnapshotName);
    const requestedMediaSettings = typeof configuredStorage === 'string'
      ? { imageStoragePath: configuredStorage, mediaStorageUsesLegacyPaths: true }
      : configuredStorage;
    const restoreMediaSettings: MediaStorageSettings = Object.prototype.hasOwnProperty.call(requestedMediaSettings, 'mediaStoragePath')
      ? { mediaStoragePath: String(requestedMediaSettings.mediaStoragePath || '') }
      : requestedMediaSettings.mediaStorageUsesLegacyPaths
        ? {
          imageStoragePath: requestedMediaSettings.imageStoragePath,
          videoStoragePath: requestedMediaSettings.videoStoragePath,
          ...(requestedMediaSettings.audioStoragePath ? { audioStoragePath: requestedMediaSettings.audioStoragePath } : {}),
        }
        : { mediaStoragePath: '' };
    state.settings = { ...state.settings, ...restoreMediaSettings };
    if (!Object.prototype.hasOwnProperty.call(restoreMediaSettings, 'mediaStoragePath')) delete state.settings.mediaStoragePath;
    if (!Object.prototype.hasOwnProperty.call(restoreMediaSettings, 'imageStoragePath')) delete state.settings.imageStoragePath;
    if (!Object.prototype.hasOwnProperty.call(restoreMediaSettings, 'videoStoragePath')) delete state.settings.videoStoragePath;
    if (!Object.prototype.hasOwnProperty.call(restoreMediaSettings, 'audioStoragePath')) delete state.settings.audioStoragePath;
    await mkdir(providerConfigDir, { recursive: true });
    if (sqliteActive) {
      assertSqliteRestoreCanReplace(dataDir);
      const stagedDatabase = path.join(temporary, 'snapshot.sqlite');
      await copyFile(sqliteDatabasePath(dataDir), stagedDatabase);
      const db = openSqliteDatabase(stagedDatabase);
      try {
        replaceSqliteDomain(db, 'provider-config', [{ key: 'primary', value: state }]);
        const workspace = byName.get('client/client.json') || (legacyWorkspaceEntry ? byName.get('server/workspace.json') : undefined);
        if (workspace) replaceSqliteDomain(db, 'workspace', [{ key: 'primary', value: JSON.parse(await readFile(workspace.filePath, 'utf8')) }]);
        for (const [name, records] of tasks) {
          replaceSqliteDomain(db, 'task:' + name, records.map((value) => ({ key: value.id, value })));
        }
        if (mcp) replaceSqliteDomain(db, 'mcp', [{ key: 'primary', value: mcp }]);
        db.exec('BEGIN IMMEDIATE');
        markSqliteDatabaseChanged(db);
        db.exec('COMMIT');
      } finally { db.close(); }
      await transaction.copy(stagedDatabase, sqliteDatabasePath(dataDir));
      await rm(stagedDatabase, { force: true });
    } else {
      await transaction.write(statePath, JSON.stringify(state, null, 2) + '\n');
    }
    const restoredLogs = entries.filter((entry) => entry.name.startsWith('server/logs/') && entry.name.endsWith('.jsonl'));
    for (const name of (await readdir(dataDir).catch((error) => (error as NodeJS.ErrnoException)?.code === 'ENOENT' ? [] : Promise.reject(error))).filter((value) => /^generation-logs(?:-\d+)?\.jsonl$/.test(value))) {
      await transaction.remove(path.join(dataDir, name));
    }
    for (const entry of restoredLogs) await transaction.copy(entry.filePath, path.join(dataDir, path.basename(entry.name)));
    let restoredTasks = 0;
    for (const name of SNAPSHOT_DURABLE_FILES) {
      const entry = byName.get('server/tasks/' + name);
      if (!entry) continue;
      if (!sqliteActive) await transaction.copy(entry.filePath, path.join(dataDir, name));
      restoredTasks += 1;
    }
    const mcpConfig = byName.get('server/mcp/servers.json');
    if (mcpConfig && !sqliteActive) await transaction.copy(mcpConfig.filePath, path.join(dataDir, 'mcp', 'servers.json'));
    const masterKey = byName.get('server/master.key');
    if (masterKey && !process.env.SANMAO_MASTER_KEY?.trim()) await transaction.copy(masterKey.filePath, keyPath);
    const workspace = byName.get('client/client.json') || (legacyWorkspaceEntry ? byName.get('server/workspace.json') : undefined);
    if (workspace && !sqliteActive) await transaction.copy(workspace.filePath, workspacePath);
    const mediaPaths = resolveMediaStoragePaths(restoreMediaSettings);
    const imageRoot = mediaPaths.image;
    const videoRoot = mediaPaths.video;
    const audioRoot = mediaPaths.audio;
    let restoredImages = 0;
    let restoredVideos = 0;
    let restoredAudio = 0;
    if (manifest.version === 1) {
      restoredImages = await restoreSnapshotMedia(transaction, entries, 'images', imageRoot, SNAPSHOT_MEDIA_PATTERNS.images);
      restoredVideos = await restoreSnapshotMedia(transaction, entries, 'videos', videoRoot, SNAPSHOT_MEDIA_PATTERNS.videos);
      restoredAudio = await restoreSnapshotMedia(transaction, entries, 'audio', audioRoot, SNAPSHOT_MEDIA_PATTERNS.audio);
    } else {
      restoredImages = await restoreSnapshotMediaReferences(transaction, mediaFiles, 'images', imageRoot, stagedMediaByHash);
      restoredVideos = await restoreSnapshotMediaReferences(transaction, mediaFiles, 'videos', videoRoot, stagedMediaByHash);
      restoredAudio = await restoreSnapshotMediaReferences(transaction, mediaFiles, 'audio', audioRoot, stagedMediaByHash);
    }
    if (sqliteActive) assertSqliteRestoreCanReplace(dataDir);
    await transaction.commit();
    return { restoredImages, restoredVideos, restoredAudio, restoredTasks, restoredMcpConfig: Boolean(mcpConfig), restoredWorkspace: Boolean(workspace), skippedMediaCount: Number(manifest.media?.skipped || 0), state };
  } catch (error) {
    await transaction.rollback();
    throw error;
  } finally {
    await rm(temporary, { recursive: true, force: true }).catch(() => undefined);
  }
}

/** Restore legacy v1 media entries from the extracted archive without buffering them. */
async function restoreSnapshotMedia(transaction: BackupRestoreTransaction, entries: BackupArchiveFileEntry[], folder: 'images' | 'videos' | 'audio', root: string, pattern: RegExp) {
  await mkdir(root, { recursive: true });
  let restored = 0;
  for (const entry of entries.filter((value) => value.name.startsWith(folder + '/'))) {
    const relative = entry.name.slice(folder.length + 1).replace(/\\/g, '/');
    if (!relative || relative.startsWith('/') || relative.split('/').includes('..') || !pattern.test(relative)) continue;
    const target = path.resolve(root, relative);
    if (target !== root && !target.startsWith(root + path.sep)) continue;
    await transaction.copy(entry.filePath, target);
    restored += 1;
  }
  return restored;
}

async function stageSnapshotMedia(references: SnapshotMediaReference[], temporary: string, password: string) {
  const staged = new Map<string, string>();
  for (const reference of references) {
    if (staged.has(reference.sha256)) continue;
    const outputPath = path.join(temporary, 'media-' + reference.sha256 + '.raw');
    await restoreSnapshotMediaBlob({
      blobPath: path.join(snapshotDir, reference.blob), outputPath, password,
      bytes: reference.bytes, sha256: reference.sha256,
    });
    staged.set(reference.sha256, outputPath);
  }
  return staged;
}

async function restoreSnapshotMediaReferences(transaction: BackupRestoreTransaction, references: SnapshotMediaReference[], folder: 'images' | 'videos' | 'audio', root: string, stagedByHash: Map<string, string>) {
  await mkdir(root, { recursive: true });
  let restored = 0;
  for (const reference of references.filter((item) => item.name.startsWith(folder + '/'))) {
    const relative = reference.name.slice(folder.length + 1);
    if (!relative || relative.startsWith('/') || relative.split('/').includes('..')) continue;
    const target = path.resolve(root, relative);
    if (target !== root && !target.startsWith(root + path.sep)) continue;
    const staged = stagedByHash.get(reference.sha256);
    if (!staged) throw new Error('快照媒体预检遗漏了文件');
    await transaction.copy(staged, target);
    restored += 1;
  }
  return restored;
}
