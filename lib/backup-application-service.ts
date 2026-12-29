import { createReadStream, createWriteStream } from 'node:fs';
import { copyFile, mkdir, mkdtemp, readdir, readFile, rm, stat } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { createArchiveBudget, createBackupArchive, createBackupArchiveStream, describeBackupSource, extractBackupArchiveFile, extractBackupArchiveStreaming, sha256, type BackupArchiveEntry, type BackupArchiveFileEntry, type BackupArchiveSource } from '@/lib/backup-archive';
import { decryptBackupFile, decryptBackupPayload, encryptBackupFile, encryptBackupPayload, isEncryptedBackup, isEncryptedBackupFile, validateBackupPassword } from '@/lib/backup-crypto';
import { resolveMediaStoragePaths } from '@/lib/media-paths';
import { createLocalSnapshotUnderLock, SNAPSHOT_DURABLE_FILES } from '@/lib/local-snapshots';
import { listInstalledSkillDirs, listSkillFilesForBackup, resolveSkillArchivePath, resolveSkillsDir, shouldSkipSkillPath } from '@/lib/skills';
import { resolveLocalDataDir, resolveProviderConfigDir } from '@/lib/data-paths';
import { validateWorkspaceShape } from '@/lib/workspace-format';
import { BackupRestoreTransaction, withStorageMaintenance } from '@/lib/backup-restore-transaction';
import { getStoredStateForBackup } from '@/lib/store';
import { assertSqliteRestoreCanReplace, isSqliteActive, listSqliteRecords, markSqliteDatabaseChanged, openSqliteDatabase, readSqliteRecord, replaceSqliteDomain, sqliteDatabasePath } from '@/lib/database/sqlite';
import { CURRENT_BACKUP_SCHEMA_VERSION, parseBackupMcpConfig, validateCurrentBackupManifest } from '@/lib/backup-schema';
import { validateDurableTaskRecords } from '@/lib/persistence-domain-registry';
import type { RuntimeObserver } from '@/packages/contracts/observability';


const dataDir = resolveLocalDataDir();
const providerConfigDir = resolveProviderConfigDir();
const statePath = path.join(providerConfigDir, 'state.json');
const keyPath = path.join(providerConfigDir, 'master.key');
const workspacePath = path.join(dataDir, 'workspace.json');
const maxClientBytes = 80 * 1024 * 1024;
/**
 * 閹垹顦查弮鑸垫殻娑擃亜缍婂锝堫洣鏉╂稑鍞寸€涙﹫绱版稉鈧▎陇袙鐎靛棎鈧椒绔村▎陇袙閸樺绱濆畡鏉库偓鑲╁娑撳搫缍婂锝勭秼缁夘垳娈?3 閸婂秲鈧?
 * 娑撳﹪妾洪幐?4GiB 鐠佹儳鐣鹃垾鏂衡偓鏃傜閺夋劖妲搁柅鎰）婢х偤鏆遍惃鍕剁礉2GiB 娴兼俺顔€"鐎电厧鍤幋鎰閸楀瓨浠径宥勭瑝娴?閸欐ɑ鍨?
 * 闂堟瑩绮梽鐑芥Ш閿涘牆鐤勫ù瀣閺夋劖澧﹂崠鍛倵瀹告彃鍩?2.07GiB閿涘鈧倸鍟€婢堆冩皑韫囧懘銆忛幎濠冧划婢跺秵鏁奸幋鎰ウ瀵繈鈧?
 */
const maxArchiveBytes = 4 * 1024 * 1024 * 1024;
const maxArchiveLabel = `${maxArchiveBytes / (1024 * 1024 * 1024)}GB`;
const BACKUP_SCHEMA_VERSION = CURRENT_BACKUP_SCHEMA_VERSION;

async function readOptional(file: string): Promise<Buffer | null> {
  try { return await readFile(file); } catch (error) {
    if ((error as NodeJS.ErrnoException | undefined)?.code === 'ENOENT') return null;
    throw error;
  }
}

async function readDirectoryIfMissing(root: string) {
  try { return await readdir(root); } catch (error) {
    if ((error as NodeJS.ErrnoException | undefined)?.code === 'ENOENT') return [];
    throw error;
  }
}

async function readStateForBackup(): Promise<Buffer | null> {
  if (isSqliteActive()) return jsonBuffer(await getStoredStateForBackup());
  return readOptional(statePath);
}

async function readDurableTaskForBackup(name: string) {
  if (isSqliteActive()) {
    const records = listSqliteRecords<Record<string, unknown>>(`task:${name}`);
    return jsonBuffer(validateDurableTaskRecords(records.map((record) => record.value), name));
  }
  const raw = await readOptional(path.join(dataDir, name));
  if (raw === null) return jsonBuffer([]);
  validateDurableTaskRecords(JSON.parse(raw.toString('utf8')) as unknown, name);
  return raw;
}

async function readMcpForBackup(): Promise<Buffer | null> {
  if (isSqliteActive()) {
    const value = readSqliteRecord<{ version?: number; servers?: unknown[] }>('mcp', 'primary');
    return value ? jsonBuffer(value) : null;
  }
  return readOptional(path.join(dataDir, 'mcp', 'servers.json'));
}

/** File-level restore transaction. Existing files are moved to a rollback tree
 * before writes, so a failed restore can return the live tree to its original
 * state without copying large media buffers. */
async function listFiles(root: string, optionalRoot = false): Promise<string[]> {
  let entries;
  try { entries = await readdir(root, { withFileTypes: true }); } catch (error) {
    if (optionalRoot && (error as NodeJS.ErrnoException | undefined)?.code === 'ENOENT') return [];
    throw error;
  }
  const result: string[] = [];
  for (const entry of entries) {
    const target = path.join(root, entry.name);
    if (entry.isDirectory()) result.push(...await listFiles(target));
    else if (entry.isFile()) result.push(target);
  }
  return result;
}

function jsonBuffer(value: unknown) {
  return Buffer.from(JSON.stringify(value, null, 2), 'utf8');
}

type BackupState = {
  schemaVersion?: number;
  providers: Array<Record<string, unknown>>;
  models: unknown[];
  settings: Record<string, unknown>;
  webSearchConfigs?: Record<string, unknown>;
  /** Legacy single-provider search configuration. */
  webSearch?: Record<string, unknown>;
  upscaleConnections?: Array<Record<string, unknown>>;
};

type BackupManifest = {
  format?: string;
  version?: number;
  schemaVersion?: number;
  canonical?: { workspace?: string };
  backupMode?: BackupMode;
  externalMasterKey?: boolean;
  imageCount?: number;
  videoCount?: number;
  audioCount?: number;
  files?: Array<{ name: string; bytes: number; sha256: string }>;
};

type RestoreEntry = BackupArchiveEntry | BackupArchiveFileEntry;

function asTaskRecords(raw: Buffer, name: string) {
  return validateDurableTaskRecords(JSON.parse(raw.toString('utf8')) as unknown, name);
}

function entryBytes(entry: RestoreEntry) {
  return 'data' in entry ? entry.data.byteLength : entry.size;
}

async function readEntry(entry: RestoreEntry) {
  return 'data' in entry ? entry.data : readFile(entry.filePath);
}

async function writeEntry(transaction: BackupRestoreTransaction, target: string, entry: RestoreEntry) {
  if ('data' in entry) await transaction.write(target, entry.data);
  else await transaction.copy(entry.filePath, target);
}

function entrySha256(entry: RestoreEntry) {
  return 'data' in entry ? Promise.resolve(sha256(entry.data)) : Promise.resolve(entry.sha256);
}

function validateState(raw: Buffer): BackupState {
  const parsed = JSON.parse(raw.toString('utf8')) as BackupState;
  if (!parsed || !Array.isArray(parsed.providers) || !Array.isArray(parsed.models) || !parsed.settings || typeof parsed.settings !== 'object') throw new Error('Invalid backup server state');
  return parsed;
}

function stripStateSecrets(state: BackupState): BackupState {
  const stripEncryptedFields = (value: Record<string, unknown>) => Object.fromEntries(
    Object.entries(value).filter(([key]) => !key.startsWith('encrypted')),
  );
  const searchProviders = ['anysearch', 'baidu-qianfan'].filter((provider) => {
    const config = state.webSearchConfigs?.[provider];
    return Boolean(config && typeof config === 'object');
  });
  const legacySearchProvider = state.webSearch?.provider;
  if ((legacySearchProvider === 'anysearch' || legacySearchProvider === 'baidu-qianfan') && !searchProviders.includes(legacySearchProvider)) {
    searchProviders.push(legacySearchProvider);
  }
  return {
    ...state,
    providers: state.providers.map(stripEncryptedFields),
    webSearch: undefined,
    webSearchConfigs: searchProviders.length
      ? Object.fromEntries(searchProviders.map((provider) => [provider, { provider }]))
      : undefined,
    upscaleConnections: Array.isArray(state.upscaleConnections)
      ? state.upscaleConnections.map(stripEncryptedFields)
      : state.upscaleConnections,
  } as BackupState;
}

function pickStateSecrets(value: Record<string, unknown>) {
  return Object.fromEntries(Object.entries(value).filter(([key]) => key.startsWith('encrypted')));
}

function isImageFile(file: string) {
  return /\.(png|jpe?g|webp|gif|bmp|svg|avif)$/i.test(file);
}

async function removeStaleFiles(transaction: BackupRestoreTransaction, root: string, expected: Set<string>, predicate: (file: string) => boolean) {
  for (const file of await listFiles(root, true)) {
    if (!predicate(file)) continue;
    if (!expected.has(path.resolve(file))) await transaction.remove(file);
  }
}

function fileNameFromPath(file: string) {
  return file.replace(/\\/g, '/').replace(/^\/+/, '').split('/').filter((part) => part && part !== '.' && part !== '..').join('/');
}

async function appendDirectory(entries: BackupArchiveSource[], root: string, prefix: string, budget: ReturnType<typeof createArchiveBudget>) {
  const resolvedRoot = path.resolve(root);
  for (const file of await listFiles(resolvedRoot, true)) {
    const relative = fileNameFromPath(path.relative(resolvedRoot, file));
    if (!relative) continue;
    const name = `${prefix}/${relative}`;
    const fileStats = await stat(file);
    budget.add(fileStats.size, name);
    entries.push({ name, filePath: file, size: fileStats.size });
  }
}

function isMediaFile(file: string, kind: 'images' | 'videos' | 'audio') {
  const patterns = {
    images: /\.(png|jpe?g|webp|gif|bmp|svg|avif)$/i,
    videos: /\.(mp4|webm|mov|m4v|ogv)$/i,
    audio: /\.(mp3|wav|ogg|oga|m4a|aac|flac|opus|pcm|webm)$/i,
  } as const;
  return patterns[kind].test(file);
}

async function appendMediaDirectories(entries: BackupArchiveSource[], roots: string[], folder: 'images' | 'videos' | 'audio', budget: ReturnType<typeof createArchiveBudget>) {
  const seen = new Set(entries.filter((entry) => entry.name.startsWith(`${folder}/`)).map((entry) => entry.name));
  for (const root of roots) {
    const resolvedRoot = path.resolve(root);
    for (const file of await listFiles(resolvedRoot, true)) {
      const relative = fileNameFromPath(path.relative(resolvedRoot, file));
      if (!relative || !isMediaFile(relative, folder)) continue;
      const name = `${folder}/${relative}`;
      // Primary storage roots win; historical roots only fill missing relative paths.
      if (seen.has(name)) continue;
      const fileStats = await stat(file);
      budget.add(fileStats.size, name);
      entries.push({ name, filePath: file, size: fileStats.size });
      seen.add(name);
    }
  }
}

type BackupMode = 'content' | 'complete';

async function exportArchive(client: unknown, mode: BackupMode) {
  const includeSecrets = mode === 'complete';
  const budget = createArchiveBudget(maxArchiveBytes, maxArchiveLabel);
  const stateRaw = await readStateForBackup();
  const rawState = stateRaw === null ? { schemaVersion: 2, providers: [], models: [], settings: { agentModelId: null, defaultImageModelId: null, defaultProviderId: null, imageStoragePath: '' } } : validateState(stateRaw);
  const state = includeSecrets ? rawState : stripStateSecrets(rawState);
  const mediaPaths = resolveMediaStoragePaths(state.settings || {});
  const stateEntry = jsonBuffer(state);
  const clientEntry = jsonBuffer(client || {});
  budget.add(stateEntry.byteLength, 'server/state.json');
  budget.add(clientEntry.byteLength, 'client/client.json');
  const entries: BackupArchiveSource[] = [
    { name: 'server/state.json', data: stateEntry },
    { name: 'client/client.json', data: clientEntry },
  ];
  // client/client.json is the canonical workspace representation. The server
  // workspace file is only a sync mirror and is not emitted as a second truth.
  const masterKey = (await readOptional(keyPath)) ?? Buffer.alloc(0);
  if (includeSecrets && masterKey.length) entries.push({ name: 'server/master.key', data: masterKey });

  const logFilesOnDisk = (await readDirectoryIfMissing(dataDir)).filter((name) => /^generation-logs(?:-\d+)?\.jsonl$/.test(name));
  for (const name of logFilesOnDisk) {
    const data = await readFile(path.join(dataDir, name));
    budget.add(data.byteLength, `server/logs/${name}`);
    entries.push({ name: `server/logs/${name}`, data });
  }

  // Serving can search migration roots, but a portable backup only includes
  // the active roots. Otherwise an old checkout can silently enlarge the
  // backup and restore unrelated files.
  await appendMediaDirectories(entries, [mediaPaths.image], 'images', budget);
  await appendMediaDirectories(entries, [mediaPaths.video], 'videos', budget);
  await appendMediaDirectories(entries, [mediaPaths.audio], 'audio', budget);
  for (const name of SNAPSHOT_DURABLE_FILES) {
    const data = await readDurableTaskForBackup(name);
    if (!data.length) continue;
    budget.add(data.byteLength, `server/tasks/${name}`);
    entries.push({ name: `server/tasks/${name}`, data });
  }
  // MCP headers, env, URLs and arguments can contain credentials. Only the
  // explicitly selected complete backup may carry the configuration.
  const mcpConfig = includeSecrets ? await readMcpForBackup() : null;
  if (mcpConfig?.length) { budget.add(mcpConfig.byteLength, 'server/mcp/servers.json'); entries.push({ name: 'server/mcp/servers.json', data: mcpConfig }); }
  await appendDirectory(entries, path.join(dataDir, 'artifacts'), 'artifacts', budget);

  const skillsRoot = resolveSkillsDir();
  let skillCount = 0;
  let skillFileCount = 0;
  let skillOmittedFiles = 0;
  for (const skill of listInstalledSkillDirs(skillsRoot)) {
    let included = 0;
    for (const file of listSkillFilesForBackup(skill.dir)) {
      const name = `skills/${skill.id}/${file.path}`;
      if (Buffer.byteLength(name, 'utf8') > 256) { skillOmittedFiles += 1; continue; }
      const fileStats = await stat(file.file);
      budget.add(fileStats.size, name);
      entries.push({ name, filePath: file.file, size: fileStats.size });
      included += 1;
    }
    if (included) { skillCount += 1; skillFileCount += included; }
  }

  if (entries.length >= 100_000) throw new Error('备份归档文件数超过恢复上限');
  const files: Array<{ name: string; bytes: number; sha256: string }> = [];
  // File-backed entries can number in the thousands. Do not open them all at once.
  for (const entry of entries) {
    const description = await describeBackupSource(entry);
    if ('filePath' in entry) entry.sha256 = description.sha256;
    files.push({ name: entry.name, ...description });
  }
  const manifest = {
    format: 'sanmao-ai-local-backup-archive',
    version: 2,
    schemaVersion: BACKUP_SCHEMA_VERSION,
    canonical: { workspace: 'client/client.json' },
    backupMode: mode,
    includesSecrets: includeSecrets && Boolean(masterKey.length),
    exportedAt: new Date().toISOString(),
    imageCount: entries.filter((entry) => entry.name.startsWith('images/')).length,
    videoCount: entries.filter((entry) => entry.name.startsWith('videos/')).length,
    audioCount: entries.filter((entry) => entry.name.startsWith('audio/')).length,
    artifactCount: entries.filter((entry) => entry.name.startsWith('artifacts/')).length,
    includesWorkspace: Boolean((client as { workspace?: unknown } | null)?.workspace),
    includesMcpConfig: Boolean(mcpConfig?.length),
    portableDirectoryAuthorizations: false,
    skillCount,
    skillFileCount,
    skillOmittedFiles,
    portableImageStorage: true,
    externalMasterKey: Boolean(process.env.SANMAO_MASTER_KEY?.trim()),
    files,
  };
  return { entries: [{ name: 'manifest.json', data: jsonBuffer(manifest) }, ...entries], manifest };
}

async function manifestEntries(entries: RestoreEntry[], manifest: { files?: Array<{ name: string; bytes: number; sha256: string }> }) {
  const expected = new Map<string, { bytes: number; sha256: string }>((manifest.files || []).map((file) => [file.name, { bytes: file.bytes, sha256: file.sha256 }]));
  const actual = new Set<string>();
  for (const entry of entries) {
    if (entry.name === 'manifest.json') continue;
    const file = expected.get(entry.name);
    if (!file || file.bytes !== entryBytes(entry) || file.sha256 !== await entrySha256(entry)) throw new Error("Backup file checksum failed: " + entry.name);
    actual.add(entry.name);
  }
  if (actual.size !== expected.size || [...expected.keys()].some((name) => !actual.has(name))) throw new Error('Backup is missing files');
  return expected;
}

async function prepareArchiveRestore(entries: RestoreEntry[]) {
  const byName = new Map(entries.map((entry) => [entry.name, entry]));
  const manifestEntry = byName.get('manifest.json');
  const stateEntry = byName.get('server/state.json');
  if (!manifestEntry || !stateEntry) throw new Error('Backup is missing manifest.json or server/state.json');
  const manifest = validateCurrentBackupManifest(JSON.parse((await readEntry(manifestEntry)).toString('utf8')) as BackupManifest) as BackupManifest;
  if (manifest.format !== 'sanmao-ai-local-backup-archive' || manifest.version !== 2) throw new Error('Unsupported backup version');
  await manifestEntries(entries, manifest);
  const state = validateState(await readEntry(stateEntry));
  const backupMode: BackupMode = manifest.backupMode === 'complete' || byName.has('server/master.key') ? 'complete' : 'content';
  const clientEntry = byName.get('client/client.json');
  if (manifest.canonical?.workspace === 'client/client.json' && !clientEntry) throw new Error('Backup is missing canonical client/client.json');
  const rawClient = clientEntry ? JSON.parse((await readEntry(clientEntry)).toString('utf8')) as { gallery?: unknown; chatSessions?: unknown; workspace?: unknown } : {};
  const client = rawClient.workspace && typeof rawClient.workspace === 'object'
    ? { workspace: rawClient.workspace as Record<string, unknown> }
    : rawClient;
  const canonicalWorkspace = (client.workspace && typeof client.workspace === 'object' ? client.workspace : client) as { gallery?: unknown; chatSessions?: unknown; preferences?: unknown };
  if (clientEntry) {
    if (!Array.isArray(canonicalWorkspace.gallery) || !Array.isArray(canonicalWorkspace.chatSessions)) throw new Error('Invalid backup browser history');
  }
  const workspaceEntry = byName.get('server/workspace.json');
  const workspace = (client.workspace && typeof client.workspace === 'object' ? client.workspace : null) || (workspaceEntry ? JSON.parse((await readEntry(workspaceEntry)).toString('utf8')) : null);
  if (workspace) validateWorkspaceShape(workspace);
  const tasks = new Map<string, ReturnType<typeof asTaskRecords>>();
  for (const name of SNAPSHOT_DURABLE_FILES) {
    const entry = byName.get('server/tasks/' + name);
    if (entry) tasks.set(name, asTaskRecords(await readEntry(entry), name));
  }
  const mcpEntry = byName.get('server/mcp/servers.json');
  const mcp = mcpEntry ? parseBackupMcpConfig(await readEntry(mcpEntry)) : null;
  const masterKey = byName.get('server/master.key');
  if (masterKey && !/^[a-f0-9]{64}$/i.test((await readEntry(masterKey)).toString('utf8').trim())) {
    throw new Error('备份主密钥格式无效');
  }
  return { entries, byName, manifest, state, backupMode, client, workspace, tasks, mcp, mcpEntry, masterKey };
}

async function restoreArchive(prepared: Awaited<ReturnType<typeof prepareArchiveRestore>>) {
  const { entries, byName, manifest, state, backupMode, client, workspace, tasks, mcp, mcpEntry, masterKey } = prepared;
  // Recover any interrupted earlier restore before reading live data for the merge.
  await BackupRestoreTransaction.recover(dataDir);
  const sqliteActive = isSqliteActive(dataDir);
  if (sqliteActive) assertSqliteRestoreCanReplace(dataDir);
  if (backupMode === 'content') {
    const current = await readStateForBackup().then((raw) => raw === null ? null : validateState(raw));
    if (current) {
      const currentById = new Map(current.providers.map((provider) => [String(provider.id), provider]));
      state.providers = state.providers.map((provider) => {
        const existing = currentById.get(String(provider.id));
        return existing ? { ...provider, ...pickStateSecrets(existing) } : provider;
      });
      const currentSearchConfigs: Record<string, unknown> = {};
      for (const provider of ['anysearch', 'baidu-qianfan']) {
        const config = current.webSearchConfigs?.[provider];
        if (config && typeof config === 'object' && typeof (config as Record<string, unknown>).encryptedApiKey === 'string') {
          currentSearchConfigs[provider] = config;
        }
      }
      const legacySearch = current.webSearch;
      if ((legacySearch?.provider === 'anysearch' || legacySearch?.provider === 'baidu-qianfan')
        && typeof legacySearch.encryptedApiKey === 'string' && !currentSearchConfigs[legacySearch.provider]) {
        currentSearchConfigs[legacySearch.provider] = { encryptedApiKey: legacySearch.encryptedApiKey };
      }
      delete state.webSearch;
      if (Object.keys(currentSearchConfigs).length) state.webSearchConfigs = currentSearchConfigs;
      else delete state.webSearchConfigs;
      if (Array.isArray(current.upscaleConnections) && Array.isArray(state.upscaleConnections)) {
        const currentByProvider = new Map(current.upscaleConnections.map((connection) => [String(connection.provider), connection]));
        state.upscaleConnections = state.upscaleConnections.map((connection) => {
          const existing = currentByProvider.get(String(connection.provider));
          return existing ? { ...connection, ...pickStateSecrets(existing) } : connection;
        });
      }
    }
  }
  state.settings!.mediaStoragePath = '';
  delete state.settings!.imageStoragePath;
  delete state.settings!.videoStoragePath;
  delete state.settings!.audioStoragePath;
  await mkdir(dataDir, { recursive: true });
  await createLocalSnapshotUnderLock('before-restore');
  const transaction = new BackupRestoreTransaction(dataDir);
  let stagedDatabase: string | null = null;
  try {
    if (sqliteActive) {
      assertSqliteRestoreCanReplace(dataDir);
      stagedDatabase = path.join(dataDir, `.restore-db-${process.pid}-${Date.now()}.sqlite`);
      await copyFile(sqliteDatabasePath(dataDir), stagedDatabase);
      const db = openSqliteDatabase(stagedDatabase);
      try {
        replaceSqliteDomain(db, 'provider-config', [{ key: 'primary', value: state }], false);
        if (workspace) replaceSqliteDomain(db, 'workspace', [{ key: 'primary', value: workspace }], false);
        for (const [name, records] of tasks) {
          replaceSqliteDomain(db, 'task:' + name, records.map((value) => ({ key: value.id, value })), false);
        }
        // Content exports omit MCP intentionally; explicit legacy entries still restore.
        if (mcp || backupMode === 'complete') replaceSqliteDomain(db, 'mcp', mcp ? [{ key: 'primary', value: mcp }] : [], false);
        db.exec('BEGIN IMMEDIATE');
        markSqliteDatabaseChanged(db);
        db.exec('COMMIT');
      } finally { db.close(); }
      await transaction.copy(stagedDatabase, sqliteDatabasePath(dataDir));
    } else {
      await transaction.write(statePath, jsonBuffer(state));
    }
    if (workspace && !sqliteActive) await transaction.write(workspacePath, jsonBuffer(workspace));

  const restoredLogs = entries.filter((entry) => entry.name.startsWith('server/logs/') && entry.name.endsWith('.jsonl'));
  for (const name of (await readDirectoryIfMissing(dataDir)).filter((value) => /^generation-logs(?:-\d+)?\.jsonl$/.test(value))) await transaction.remove(path.join(dataDir, name));
  for (const entry of restoredLogs) await writeEntry(transaction, path.join(dataDir, path.basename(entry.name)), entry);
  if (masterKey && !process.env.SANMAO_MASTER_KEY?.trim()) await writeEntry(transaction, keyPath, masterKey);

  const restoreMediaPaths = resolveMediaStoragePaths({ mediaStoragePath: '' });
  const imageRoot = restoreMediaPaths.image;
  await mkdir(imageRoot, { recursive: true });
  const expectedImages = new Set<string>();
  for (const entry of entries.filter((value) => value.name.startsWith('images/'))) {
    const relative = entry.name.slice('images/'.length).replace(/\\/g, '/');
    if (relative && !relative.startsWith('/') && !relative.split('/').includes('..') && isImageFile(relative)) expectedImages.add(path.resolve(imageRoot, relative));
  }
  // An absent domain in a historical archive is not a request to clear the device.
  if (manifest.imageCount === expectedImages.size) await removeStaleFiles(transaction, imageRoot, expectedImages, isImageFile);
  let restoredImages = 0;
  for (const entry of entries.filter((value) => value.name.startsWith('images/'))) {
    const relative = entry.name.slice('images/'.length).replace(/\\/g, '/');
    if (!relative || relative.startsWith('/') || relative.split('/').includes('..') || !isImageFile(relative)) continue;
    const target = path.resolve(imageRoot, relative);
    if (target !== imageRoot && !target.startsWith(`${imageRoot}${path.sep}`)) continue;
    await mkdir(path.dirname(target), { recursive: true });
    await writeEntry(transaction, target, entry);
    restoredImages += 1;
  }

  let restoredVideos = 0;
  const videoRoot = restoreMediaPaths.video;
  const expectedVideos = new Set<string>();
  for (const entry of entries.filter((value) => value.name.startsWith('videos/'))) {
    const relative = entry.name.slice('videos/'.length).replace(/\\/g, '/');
    if (relative && !relative.startsWith('/') && !relative.split('/').includes('..') && /\.(mp4|webm|mov|m4v|ogv)$/i.test(relative)) expectedVideos.add(path.resolve(videoRoot, relative));
  }
  if (manifest.videoCount === expectedVideos.size) await removeStaleFiles(transaction, videoRoot, expectedVideos, (file) => /\.(mp4|webm|mov|m4v|ogv)$/i.test(file));
  for (const entry of entries.filter((value) => value.name.startsWith('videos/'))) {
    const relative = entry.name.slice('videos/'.length).replace(/\\/g, '/');
    if (!relative || relative.startsWith('/') || relative.split('/').includes('..') || !/\.(mp4|webm|mov|m4v|ogv)$/i.test(relative)) continue;
    const target = path.resolve(videoRoot, relative);
    if (target !== videoRoot && !target.startsWith(`${videoRoot}${path.sep}`)) continue;
    await mkdir(path.dirname(target), { recursive: true });
    await writeEntry(transaction, target, entry);
    restoredVideos += 1;
  }
  let restoredAudio = 0;
  const audioRoot = restoreMediaPaths.audio;
  const expectedAudio = new Set<string>();
  for (const entry of entries.filter((value) => value.name.startsWith('audio/'))) {
    const relative = entry.name.slice('audio/'.length).replace(/\\/g, '/');
    if (relative && !relative.startsWith('/') && !relative.split('/').includes('..') && /\.(mp3|wav|ogg|oga|m4a|aac|flac|opus|pcm|webm)$/i.test(relative)) expectedAudio.add(path.resolve(audioRoot, relative));
  }
  if (manifest.audioCount === expectedAudio.size) await removeStaleFiles(transaction, audioRoot, expectedAudio, (file) => isMediaFile(file, 'audio'));
  for (const entry of entries.filter((value) => value.name.startsWith('audio/'))) {
    const relative = entry.name.slice('audio/'.length).replace(/\\/g, '/');
    if (!relative || relative.startsWith('/') || relative.split('/').includes('..') || !isMediaFile(relative, 'audio')) continue;
    const target = path.resolve(audioRoot, relative);
    if (target !== audioRoot && !target.startsWith(`${audioRoot}${path.sep}`)) continue;
    await mkdir(path.dirname(target), { recursive: true });
    await writeEntry(transaction, target, entry);
    restoredAudio += 1;
  }

  const skillsRoot = resolveSkillsDir();
  const restoredSkillIds = new Set<string>();
  let restoredSkillFiles = 0;
  for (const entry of entries.filter((value) => value.name.startsWith('skills/'))) {
    const relative = entry.name.slice('skills/'.length);
    if (relative.split('/').length < 2 || shouldSkipSkillPath(relative)) continue;
    const target = resolveSkillArchivePath(skillsRoot, relative);
    if (!target) continue;
    await mkdir(path.dirname(target), { recursive: true });
    await writeEntry(transaction, target, entry);
    restoredSkillFiles += 1;
    restoredSkillIds.add(relative.split('/')[0]);
  }

  if (!sqliteActive) {
    for (const name of tasks.keys()) {
      const entry = byName.get('server/tasks/' + name);
      if (entry) await writeEntry(transaction, path.join(dataDir, name), entry);
    }
    if (mcpEntry) await writeEntry(transaction, path.join(dataDir, 'mcp', 'servers.json'), mcpEntry);
    else if (backupMode === 'complete') await transaction.remove(path.join(dataDir, 'mcp', 'servers.json'));
  }
  let restoredArtifacts = 0;
  const artifactRoot = path.resolve(dataDir, 'artifacts');
  // Protection snapshots do not include artifacts. Restore listed files without deleting other local artifacts.
  for (const entry of entries.filter((value) => value.name.startsWith('artifacts/'))) {
    const relative = entry.name.slice('artifacts/'.length).replace(/\\/g, '/');
    if (!relative || relative.startsWith('/') || relative.split('/').includes('..')) continue;
    const target = path.resolve(artifactRoot, relative);
    if (target !== artifactRoot && !target.startsWith(`${artifactRoot}${path.sep}`)) continue;
    await mkdir(path.dirname(target), { recursive: true });
    await writeEntry(transaction, target, entry);
    restoredArtifacts += 1;
  }

    if (sqliteActive) assertSqliteRestoreCanReplace(dataDir);
    await transaction.commit();
    return { client, manifest: { ...manifest, backupMode, schemaVersion: BACKUP_SCHEMA_VERSION }, restoredImages, restoredVideos, restoredAudio, restoredArtifacts, restoredWorkspace: Boolean(workspace), restoredSkills: restoredSkillIds.size, restoredSkillFiles, externalMasterKey: Boolean(manifest.externalMasterKey), includesSecrets: backupMode === 'complete' };
  } catch (error) {
    await transaction.rollback();
    throw error;
  } finally {
    // The staged database is copied into the transaction tree before commit;
    // removing this temporary never touches the live database.
    if (stagedDatabase) await rm(stagedDatabase, { force: true }).catch(() => undefined);
  }
}


export async function createBackupExport(client: unknown, backupPassword: string, mode: BackupMode, observer?: RuntimeObserver) {
  const operationId = `backup-export-${randomUUID()}`;
  const startedAt = Date.now();
  void observer?.emit({ operationId, kind: 'backup', phase: 'started', at: startedAt, identity: mode });
  try {
    validateBackupPassword(backupPassword);
    const result = await exportArchive(client, mode);
    const encrypted = encryptBackupPayload(await createBackupArchive(result.entries), backupPassword);
    if (encrypted.byteLength > maxArchiveBytes) throw new Error(`备份归档超过 ${maxArchiveLabel}`);
    void observer?.emit({ operationId, kind: 'backup', phase: 'completed', at: Date.now(), durationMs: Date.now() - startedAt, status: 'exported', identity: mode });
    return { encrypted, manifest: result.manifest };
  } catch (error) {
    void observer?.emit({ operationId, kind: 'backup', phase: 'failed', at: Date.now(), durationMs: Date.now() - startedAt, status: 'failed', identity: mode, errorClass: error instanceof Error ? error.name : 'UnknownError' });
    throw error;
  }
}

/**
 * Production export path. Archive and encryption are both disk/stream based;
 * the returned directory is owned by the caller and must be removed after the
 * HTTP response finishes.
 */
export async function createBackupExportFile(client: unknown, backupPassword: string, mode: BackupMode, observer?: RuntimeObserver) {
  const operationId = `backup-export-${randomUUID()}`;
  const startedAt = Date.now();
  void observer?.emit({ operationId, kind: 'backup', phase: 'started', at: startedAt, identity: mode });
  let result: Awaited<ReturnType<typeof exportArchive>>;
  try { validateBackupPassword(backupPassword); result = await exportArchive(client, mode); } catch (error) {
    void observer?.emit({ operationId, kind: 'backup', phase: 'failed', at: Date.now(), durationMs: Date.now() - startedAt, status: 'failed', identity: mode, errorClass: error instanceof Error ? error.name : 'UnknownError' });
    throw error;
  }
  const staging = await mkdtemp(path.join(tmpdir(), 'sanmao-backup-export-'));
  const archivePath = path.join(staging, 'archive.gz');
  const encryptedPath = path.join(staging, 'backup.sanmao-backup');
  try {
    await pipeline(Readable.from(createBackupArchiveStream(result.entries)), createWriteStream(archivePath, { flags: 'wx' }));
    await encryptBackupFile(archivePath, encryptedPath, backupPassword);
    const encryptedInfo = await stat(encryptedPath);
    if (encryptedInfo.size > maxArchiveBytes) throw new Error(`备份归档超过 ${maxArchiveLabel}`);
    void observer?.emit({ operationId, kind: 'backup', phase: 'completed', at: Date.now(), durationMs: Date.now() - startedAt, status: 'exported', identity: mode });
    return { filePath: encryptedPath, cleanupPath: staging, manifest: result.manifest };
  } catch (error) {
    void observer?.emit({ operationId, kind: 'backup', phase: 'failed', at: Date.now(), durationMs: Date.now() - startedAt, status: 'failed', identity: mode, errorClass: error instanceof Error ? error.name : 'UnknownError' });
    await rm(staging, { recursive: true, force: true }).catch(() => undefined);
    throw error;
  }
}

export async function restoreBackupArchive(uploaded: Buffer, backupPassword: string, observer?: RuntimeObserver) {
  const operationId = `backup-restore-${randomUUID()}`;
  const startedAt = Date.now();
  void observer?.emit({ operationId, kind: 'backup', phase: 'started', at: startedAt, identity: 'buffer' });
  try {
  if (uploaded.byteLength > maxArchiveBytes) throw new Error(`Backup archive exceeds ${maxArchiveLabel}`);
  const encrypted = isEncryptedBackup(uploaded);
  const archive = encrypted ? decryptBackupPayload(uploaded, backupPassword) : uploaded;
  if (archive.byteLength > maxArchiveBytes) throw new Error(`Backup archive exceeds ${maxArchiveLabel}`);
  const prepared = await prepareArchiveRestore(await extractBackupArchiveStreaming(archive));
  const result = await withStorageMaintenance(dataDir, () => restoreArchive(prepared));
  const output = { legacyUnencrypted: !encrypted, ...result };
  void observer?.emit({ operationId, kind: 'backup', phase: 'completed', at: Date.now(), durationMs: Date.now() - startedAt, status: 'restored', identity: 'buffer' });
  return output;
  } catch (error) {
    void observer?.emit({ operationId, kind: 'backup', phase: 'failed', at: Date.now(), durationMs: Date.now() - startedAt, status: 'failed', identity: 'buffer', errorClass: error instanceof Error ? error.name : 'UnknownError' });
    throw error;
  }
}

/** Restore an HTTP upload using disk staging. The request route writes the
 * upload to a temporary file, then this service decrypts and extracts one
 * entry at a time without a full archive Buffer. */
export async function restoreBackupArchiveFile(uploadedPath: string, backupPassword: string, uploadedBytes: number, observer?: RuntimeObserver) {
  const operationId = `backup-restore-${randomUUID()}`;
  const startedAt = Date.now();
  void observer?.emit({ operationId, kind: 'backup', phase: 'started', at: startedAt, identity: 'file' });
  const staging = await mkdtemp(path.join(tmpdir(), 'sanmao-restore-'));
  const archivePath = path.join(staging, 'archive.gz');
  const extractDir = path.join(staging, 'entries');
  try {
    if (uploadedBytes > maxArchiveBytes) throw new Error(`Backup archive exceeds ${maxArchiveLabel}`);
    const encrypted = await isEncryptedBackupFile(uploadedPath);
    if (encrypted) {
      await decryptBackupFile(uploadedPath, archivePath, backupPassword);
    } else {
      await pipeline(createReadStream(uploadedPath), createWriteStream(archivePath, { flags: 'wx' }));
    }
    const info = await stat(archivePath);
    if (info.size > maxArchiveBytes) throw new Error(`Backup archive exceeds ${maxArchiveLabel}`);
    const prepared = await prepareArchiveRestore(await extractBackupArchiveFile(archivePath, extractDir));
    const result = await withStorageMaintenance(dataDir, () => restoreArchive(prepared));
    const output = { legacyUnencrypted: !encrypted, ...result };
    void observer?.emit({ operationId, kind: 'backup', phase: 'completed', at: Date.now(), durationMs: Date.now() - startedAt, status: 'restored', identity: 'file' });
    return output;
  } catch (error) {
    void observer?.emit({ operationId, kind: 'backup', phase: 'failed', at: Date.now(), durationMs: Date.now() - startedAt, status: 'failed', identity: 'file', errorClass: error instanceof Error ? error.name : 'UnknownError' });
    throw error;
  } finally {
    await rm(staging, { recursive: true, force: true }).catch(() => undefined);
  }
}

export function getBackupLimits() {
  return { maxArchiveBytes, maxArchiveLabel, maxClientBytes };
}

