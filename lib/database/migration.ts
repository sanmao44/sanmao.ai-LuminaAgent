import { copyFile, mkdir, open, readFile, rename, rm, stat, lstat, writeFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { resolveLocalDataDir, resolveProviderConfigDir } from '../data-paths';
import { validateWorkspaceShape } from '../workspace-format';
import { isSqliteActive, openSqliteDatabase, readSqliteMarker, sqliteDatabasePath, SQLITE_DATABASE_FILE, SQLITE_MARKER_FILE, SQLITE_SCHEMA_VERSION, sqlitePostCutoverWrites, type SqliteDatabaseMarker } from './sqlite';
import type { RuntimeObserver } from '../../packages/contracts/observability';
import { SQLITE_TASK_FILES } from '../persistence-domain-registry';

export type DatabaseMigrationOptions = {
  dataDir?: string;
  providerConfigDir?: string;
  failAfter?: 'stage' | 'validate' | 'before-commit';
  now?: () => string;
  observer?: RuntimeObserver;
};

export type DatabaseMigrationResult = {
  migrationId: string;
  databasePath: string;
  rollbackPath: string;
  imported: Record<string, number>;
  legacyRoots: string[];
  activated: boolean;
  restartRequired: boolean;
  rollbackMode: 'strict-window';
};

type DatabaseMigrationJournal = {
  migrationId: string;
  phase: 'staging' | 'validated' | 'database-installing' | 'database-installed' | 'activated' | 'rollback-teardown' | 'rolled-back';
  databasePath: string;
  rollbackPath: string;
  updatedAt: string;
  rollbackManifest?: RollbackManifestEntry[];
  legacyVerification?: { method: 'original-json-and-sqlite'; verifiedAt: string };
  rollbackMarker?: SqliteDatabaseMarker;
  rollbackDatabaseSha256?: string;
};

type RollbackManifestEntry = {
  sourcePath: string;
  relativePath: string;
  sourceStatus: 'present' | 'missing';
  sha256: string | null;
};

const TASK_FILES = SQLITE_TASK_FILES;

function rollbackSources(dataDir: string, providerConfigDir: string) {
  return [
    { source: path.join(dataDir, 'workspace.json'), relative: 'data/workspace.json', domain: 'workspace' },
    { source: path.join(providerConfigDir, 'state.json'), relative: 'provider/state.json', domain: 'provider-config' },
    { source: path.join(dataDir, 'mcp', 'servers.json'), relative: 'data/mcp/servers.json', domain: 'mcp' },
    ...TASK_FILES.map((file) => ({ source: path.join(dataDir, file), relative: `data/${file}`, domain: `task:${file}` })),
  ];
}

function sha256(value: Uint8Array | string) {
  return createHash('sha256').update(value).digest('hex');
}

function normalizedRelative(value: string) {
  return value.split(/[\\/]+/).join('/');
}

async function rollbackFiles(root: string, allowedDirectories: Set<string>, relative = ''): Promise<string[]> {
  const entries = await readdir(path.join(root, relative), { withFileTypes: true });
  const files: string[] = [];
  for (const entry of entries) {
    const child = path.join(relative, entry.name);
    if (entry.isDirectory()) {
      if (!allowedDirectories.has(normalizedRelative(child))) throw new Error('SQLite 回滚树包含未记录目录');
      files.push(...await rollbackFiles(root, allowedDirectories, child));
    } else if (entry.isFile()) {
      files.push(normalizedRelative(child));
    } else {
      throw new Error(`SQLite 回滚树包含不可恢复的条目：${child}`);
    }
  }
  return files;
}

async function validateRollbackTree(marker: SqliteDatabaseMarker, rollbackRoot: string, suppliedJournal?: DatabaseMigrationJournal) {
  const rootInfo = await lstat(rollbackRoot);
  if (!rootInfo.isDirectory()) throw new Error('SQLite 回滚源不是普通目录');
  const journalPath = path.join(path.dirname(rollbackRoot), 'journal.json');
  let journal: DatabaseMigrationJournal;
  try {
    journal = suppliedJournal || JSON.parse(await readFile(journalPath, 'utf8')) as DatabaseMigrationJournal;
  } catch (error) {
    throw new Error('SQLite 回滚日志缺失或损坏，已拒绝删除当前数据库', { cause: error });
  }
  const manifest = journal?.rollbackManifest;
  if (!journal || journal.migrationId !== marker.migrationId || typeof journal.rollbackPath !== 'string'
    || path.resolve(journal.rollbackPath) !== rollbackRoot || journal.databasePath !== marker.databasePath
    || !Array.isArray(manifest) || !marker.rollbackManifestSha256
    || marker.legacyRoots.length !== 2) {
    throw new Error('SQLite 回滚清单缺失或与权威标记不一致，已拒绝删除当前数据库');
  }
  if (sha256(JSON.stringify(manifest)) !== marker.rollbackManifestSha256) {
    throw new Error('SQLite 回滚清单摘要校验失败，已拒绝删除当前数据库');
  }

  const expectedFiles = new Set<string>();
  const recordedPaths = new Set<string>();
  const allowedDirectories = new Set<string>();
  const restoreFiles: Array<{ target: string; contents: Buffer }> = [];
  for (const item of manifest) {
    if (!item || typeof item.sourcePath !== 'string' || typeof item.relativePath !== 'string'
      || item.relativePath !== normalizedRelative(item.relativePath)
      || (item.sourceStatus !== 'present' && item.sourceStatus !== 'missing')
      || (item.sourceStatus === 'present' && (typeof item.sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(item.sha256)))
      || (item.sourceStatus === 'missing' && item.sha256 !== null)) {
      throw new Error('SQLite 回滚清单字段无效，已拒绝删除当前数据库');
    }
    const parts = item.relativePath.split('/');
    if (!['data', 'provider'].includes(parts[0]) || parts.length < 2
      || parts.some((part) => !part || part === '.' || part === '..' || part.includes(':'))
      || recordedPaths.has(item.relativePath)) {
      throw new Error('SQLite 回滚清单路径无效，已拒绝删除当前数据库');
    }
    recordedPaths.add(item.relativePath);
    const sourcePath = path.resolve(marker.legacyRoots[parts[0] === 'provider' ? 1 : 0], ...parts.slice(1));
    if (sourcePath !== path.resolve(item.sourcePath)) throw new Error('SQLite 回滚源路径与清单不一致');
    for (let index = 1; index < parts.length; index++) allowedDirectories.add(parts.slice(0, index).join('/'));
    if (item.sourceStatus === 'present') expectedFiles.add(item.relativePath);
  }
  const actualFiles = new Set(await rollbackFiles(rollbackRoot, allowedDirectories));
  if (actualFiles.size !== expectedFiles.size || [...actualFiles].some((file) => !expectedFiles.has(file))) {
    throw new Error('SQLite 回滚树不完整或包含未记录文件，已拒绝删除当前数据库');
  }
  // Keep the verified bytes: restoration must not re-enumerate or re-read a
  // tree that may change after preflight.
  for (const item of manifest) {
    const target = path.join(rollbackRoot, item.relativePath);
    const info = await lstat(target).catch((error) => {
      if ((error as NodeJS.ErrnoException)?.code === 'ENOENT') return null;
      throw error;
    });
    if (item.sourceStatus === 'present') {
      if (!info?.isFile()) throw new Error(`SQLite 回滚源缺失或不是普通文件：${item.relativePath}`);
      const contents = await readFile(target);
      if (sha256(contents) !== item.sha256) {
        throw new Error(`SQLite 回滚源摘要校验失败：${item.relativePath}`);
      }
      restoreFiles.push({ target: item.sourcePath, contents });
    } else {
      if (info) throw new Error(`SQLite 迁移时缺失源文件却出现在回滚树：${item.relativePath}`);
    }
  }
  return { restoreFiles, manifest, journal };
}

async function readJson(file: string) {
  try { return JSON.parse(await readFile(file, 'utf8')) as unknown; } catch (error) {
    if ((error as NodeJS.ErrnoException)?.code === 'ENOENT') return null;
    throw new Error(`读取迁移源失败：${path.basename(file)}`, { cause: error });
  }
}

async function copyIfExists(source: string, target: string) {
  try { await stat(source); } catch (error) {
    if ((error as NodeJS.ErrnoException)?.code === 'ENOENT') return false;
    throw error;
  }
  await mkdir(path.dirname(target), { recursive: true });
  await copyFile(source, target);
  return true;
}

async function syncMigrationDirectory(directory: string) {
  // Windows does not expose directory fsync through Node. The replacement
  // still uses a flushed sibling file and never truncates the committed file.
  if (process.platform === 'win32') return;
  const handle = await open(directory, 'r');
  try { await handle.sync(); } finally { await handle.close(); }
}

async function writeMigrationFile(file: string, contents: string | Uint8Array) {
  const temporary = `${file}.${randomUUID()}.tmp`;
  // Keep failed temporary writes as evidence; readers only use the committed
  // name. In particular, never unlink the old journal before replacement.
  await writeFile(temporary, contents, { flag: 'wx', flush: true });
  await rename(temporary, file);
  await syncMigrationDirectory(path.dirname(file));
}

async function writeMigrationJournal(file: string, journal: DatabaseMigrationJournal) {
  await writeMigrationFile(file, `${JSON.stringify(journal, null, 2)}\n`);
}

function validateMigrationPaths(marker: SqliteDatabaseMarker, dataDir: string) {
  if (path.basename(marker.migrationId) !== marker.migrationId || ['.', '..'].includes(marker.migrationId)
    || marker.legacyRoots.length !== 2 || path.resolve(marker.legacyRoots[0]) !== path.resolve(dataDir)
    || marker.legacyRoots.some((root) => !path.isAbsolute(root))
    || marker.databasePath !== sqliteDatabasePath(dataDir)
    || path.resolve(marker.rollbackPath) !== path.join(dataDir, 'migrations', marker.migrationId, 'rollback')) {
    throw new Error('SQLite 回滚标记路径不一致，已保留迁移证据');
  }
}

async function readLegacySource(file: string) {
  const info = await lstat(file).catch((error) => {
    if ((error as NodeJS.ErrnoException)?.code === 'ENOENT') return null;
    throw error;
  });
  if (!info) return null;
  if (!info.isFile()) throw new Error('SQLite 旧版回滚源不是普通文件');
  return readFile(file);
}

async function ensureRollbackManifest(dataDir: string, marker: SqliteDatabaseMarker) {
  validateMigrationPaths(marker, dataDir);
  if (marker.rollbackManifestSha256) return marker;
  const journalPath = path.join(path.dirname(marker.rollbackPath), 'journal.json');
  const journal = await readJson(journalPath) as DatabaseMigrationJournal | null;
  if (!journal || !['activated', 'database-installed'].includes(journal.phase)) {
    throw new Error('SQLite 旧版回滚日志缺失或完整性字段不一致，已拒绝自动升级');
  }
  if (sqlitePostCutoverWrites(dataDir) > 0) throw new Error('SQLite 已在 cutover 后产生新写入，普通 rollback 已拒绝');

  // Old v1 never recorded source hashes or presence. Do not bless a new hash
  // of an arbitrary backup: require the untouched original JSON bytes AND the
  // complete, unchanged SQLite import to independently corroborate the tree.
  const manifest: RollbackManifestEntry[] = [];
  const expected = new Map<string, string>();
  for (const item of rollbackSources(marker.legacyRoots[0], marker.legacyRoots[1])) {
    const contents = await readLegacySource(path.join(marker.rollbackPath, item.relative));
    const original = await readLegacySource(item.source);
    if ((contents === null) !== (original === null) || (contents && (!original || !contents.equals(original)))) {
      throw new Error('SQLite 旧版回滚源无法由原始 JSON 校验，已保留迁移证据');
    }
    manifest.push({ sourcePath: item.source, relativePath: item.relative, sourceStatus: contents ? 'present' : 'missing', sha256: contents ? sha256(contents) : null });
    const value: unknown = contents ? JSON.parse(contents.toString('utf8')) : null;
    if (item.domain.startsWith('task:')) {
      if (value !== null) for (const task of asArray(value, item.source)) expected.set(JSON.stringify([item.domain, task.id]), JSON.stringify(task));
    } else if (value) {
      if (item.domain === 'workspace') validateWorkspaceShape(value);
      expected.set(JSON.stringify([item.domain, 'primary']), JSON.stringify(value));
    }
  }
  const db = openSqliteDatabase(sqliteDatabasePath(dataDir));
  try {
    const writes = db.prepare("SELECT value FROM sanmao_meta WHERE key = 'postCutoverWrites'").get() as { value: string } | undefined;
    const rows = db.prepare('SELECT domain, record_key, value FROM sanmao_records').all() as Array<{ domain: string; record_key: string; value: string }>;
    const media = db.prepare('SELECT COUNT(*) AS count FROM sanmao_media_files').get() as { count: number };
    if (writes?.value !== '0' || media.count !== 0 || rows.length !== expected.size
      || rows.some((row) => expected.get(JSON.stringify([row.domain, row.record_key])) !== row.value)) {
      throw new Error('SQLite 旧版回滚源与 cutover 数据不一致，已拒绝验证升级');
    }
  } finally { db.close(); }
  const upgraded = { ...marker, rollbackManifestSha256: sha256(JSON.stringify(manifest)) };
  if (journal.rollbackManifest !== undefined && sha256(JSON.stringify(journal.rollbackManifest)) !== upgraded.rollbackManifestSha256) {
    throw new Error('SQLite 旧版回滚清单与验证结果不一致，已保留迁移证据');
  }
  const upgradedJournal: DatabaseMigrationJournal = { ...journal, rollbackManifest: manifest, legacyVerification: { method: 'original-json-and-sqlite', verifiedAt: new Date().toISOString() } };
  await validateRollbackTree(upgraded, path.resolve(marker.rollbackPath), upgradedJournal);
  // Journal first: if marker installation fails, a retry re-verifies the old
  // evidence rather than treating the unauthenticated manifest as trusted.
  await writeMigrationJournal(journalPath, upgradedJournal);
  await writeMigrationFile(path.join(dataDir, SQLITE_MARKER_FILE), `${JSON.stringify(upgraded, null, 2)}\n`);
  return upgraded;
}

async function finishRollbackTeardown(dataDir: string, journal: DatabaseMigrationJournal) {
  const marker = journal.rollbackMarker;
  if (!marker || !/^[a-f0-9]{64}$/.test(journal.rollbackDatabaseSha256 || '')) throw new Error('SQLite 回滚清理检查点缺失，已保留证据');
  validateMigrationPaths(marker, dataDir);
  const current = readSqliteMarker(dataDir);
  if (current && JSON.stringify(current) !== JSON.stringify(marker)) throw new Error('SQLite 回滚期间权威标记已变化');
  const { restoreFiles } = await validateRollbackTree(marker, path.resolve(marker.rollbackPath), journal);
  for (const file of restoreFiles) {
    if (!(await readFile(file.target)).equals(file.contents)) throw new Error('SQLite 回滚后 JSON 已变化，已拒绝继续清理');
  }
  const database = await readLegacySource(sqliteDatabasePath(dataDir));
  if (database) {
    if (!current || sha256(database) !== journal.rollbackDatabaseSha256 || sqlitePostCutoverWrites(dataDir) > 0) {
      throw new Error('SQLite 回滚清理前数据库已变化，已拒绝删除');
    }
    await rm(sqliteDatabasePath(dataDir), { force: true });
    await syncMigrationDirectory(dataDir);
  }
  await rm(path.join(dataDir, SQLITE_MARKER_FILE), { force: true });
  await syncMigrationDirectory(dataDir);
  await writeMigrationJournal(path.join(path.dirname(marker.rollbackPath), 'journal.json'), { ...journal, phase: 'rolled-back', updatedAt: new Date().toISOString() });
  return { migrationId: marker.migrationId, rolledBack: true };
}

async function recoverDatabaseMigrations(dataDir: string) {
  const migrationsRoot = path.join(dataDir, 'migrations');
  for (const entry of await readdir(migrationsRoot, { withFileTypes: true }).catch((error) => (error as NodeJS.ErrnoException)?.code === 'ENOENT' ? [] : Promise.reject(error))) {
    if (!entry.isDirectory()) continue;
    const root = path.join(migrationsRoot, entry.name);
    const journalPath = path.join(root, 'journal.json');
    let journal: DatabaseMigrationJournal;
    try { journal = JSON.parse(await readFile(journalPath, 'utf8')) as DatabaseMigrationJournal; } catch (error) {
      if ((error as NodeJS.ErrnoException)?.code === 'ENOENT') continue;
      throw new Error(`数据库迁移日志损坏：${entry.name}`, { cause: error });
    }
    if (journal.phase === 'rollback-teardown') {
      await finishRollbackTeardown(dataDir, journal);
    } else if ((journal.phase === 'database-installing' || journal.phase === 'database-installed') && !readSqliteMarker(dataDir)) {
      if (path.resolve(journal.databasePath) === path.resolve(sqliteDatabasePath(dataDir))) await rm(journal.databasePath, { force: true });
      await rm(root, { recursive: true, force: true });
    } else if (journal.phase === 'staging' || journal.phase === 'validated') {
      await rm(root, { recursive: true, force: true });
    }
  }
}

function asArray(value: unknown, file: string) {
  if (!Array.isArray(value)) throw new Error(`迁移源必须是数组：${path.basename(file)}`);
  const ids = new Set<string>();
  return value.map((item, index) => {
    if (!item || typeof item !== 'object' || typeof (item as { id?: unknown }).id !== 'string' || !(item as { id: string }).id) {
      throw new Error(`迁移源记录无效：${path.basename(file)}#${index}`);
    }
    const id = (item as { id: string }).id;
    if (ids.has(id)) throw new Error(`迁移源包含重复 ID：${path.basename(file)}#${id}`);
    ids.add(id);
    return item as Record<string, unknown>;
  });
}

async function migrateLegacyStorageToSqliteInternal(options: DatabaseMigrationOptions = {}): Promise<DatabaseMigrationResult> {
  const dataDir = path.resolve(options.dataDir || resolveLocalDataDir());
  const providerConfigDir = path.resolve(options.providerConfigDir || resolveProviderConfigDir());
  const now = options.now || (() => new Date().toISOString());
  await mkdir(dataDir, { recursive: true });
  await recoverDatabaseMigrations(dataDir);
  const active = readSqliteMarker(dataDir);
  if (active && !isSqliteActive(dataDir)) throw new Error('SQLite marker exists but database is missing or invalid; restore from rollback before retrying');
  if (active && isSqliteActive(dataDir)) {
    await ensureRollbackManifest(dataDir, active);
    return { migrationId: active.migrationId, databasePath: active.databasePath, rollbackPath: active.rollbackPath, imported: {}, legacyRoots: active.legacyRoots, activated: true, restartRequired: false, rollbackMode: 'strict-window' };
  }
  const migrationId = `db-${now().replace(/[^0-9A-Za-z]/g, '')}-${randomUUID().slice(0, 8)}`;
  const root = path.join(dataDir, 'migrations', migrationId);
  const staging = path.join(root, 'staging');
  const rollback = path.join(root, 'rollback');
  const journalPath = path.join(root, 'journal.json');
  const databasePath = path.join(staging, SQLITE_DATABASE_FILE);
  await mkdir(staging, { recursive: true });
  await mkdir(rollback, { recursive: true });
  await writeMigrationJournal(journalPath, { migrationId, phase: 'staging', databasePath: path.join(dataDir, SQLITE_DATABASE_FILE), rollbackPath: rollback, updatedAt: now() });
  const manifest: RollbackManifestEntry[] = [];
  for (const item of rollbackSources(dataDir, providerConfigDir)) {
    const rollbackFile = path.join(rollback, item.relative);
    const present = await copyIfExists(item.source, rollbackFile);
    manifest.push({
      sourcePath: item.source,
      relativePath: item.relative,
      sourceStatus: present ? 'present' : 'missing',
      sha256: present ? sha256(await readFile(rollbackFile)) : null,
    });
  }
  const rollbackManifestSha256 = sha256(JSON.stringify(manifest));
  await writeMigrationJournal(journalPath, { migrationId, phase: 'staging', databasePath: path.join(dataDir, SQLITE_DATABASE_FILE), rollbackPath: rollback, updatedAt: now(), rollbackManifest: manifest });
  const db = openSqliteDatabase(databasePath);
  const imported: Record<string, number> = {};
  const insert = db.prepare('INSERT INTO sanmao_records(domain, record_key, value, updated_at, sort_order) VALUES (?, ?, ?, ?, ?)');
  let order = 0;
  const put = (domain: string, key: string, value: unknown) => {
    // Higher sort_order is the first item returned by all repositories.
    insert.run(domain, key, JSON.stringify(value), now(), 1_000_000_000 - order++);
    imported[domain] = (imported[domain] || 0) + 1;
  };
  try {
    db.exec('BEGIN IMMEDIATE');
    // Import the immutable rollback copies, not the live JSON files. This makes
    // the rollback image and the SQLite image describe one consistent cutover.
    const workspace = await readJson(path.join(rollback, 'data', 'workspace.json'));
    if (workspace) { validateWorkspaceShape(workspace); put('workspace', 'primary', workspace); }
    const state = await readJson(path.join(rollback, 'provider', 'state.json'));
    if (state) put('provider-config', 'primary', state);
    const mcp = await readJson(path.join(rollback, 'data', 'mcp', 'servers.json'));
    if (mcp) put('mcp', 'primary', mcp);
    for (const file of TASK_FILES) {
      const source = path.join(rollback, 'data', file);
      const raw = await readJson(source);
      if (raw === null) continue;
      const tasks = asArray(raw, source);
      for (const task of tasks) put(`task:${file}`, String(task.id), task);
    }
    if (options.failAfter === 'stage') throw new Error('Injected database migration failure after staging');
    db.prepare("INSERT INTO sanmao_meta(key, value) VALUES ('schemaVersion', ?)").run(String(SQLITE_SCHEMA_VERSION));
    db.prepare("INSERT INTO sanmao_meta(key, value) VALUES ('canonical', ?)").run('sqlite');
    db.prepare("INSERT INTO sanmao_meta(key, value) VALUES ('postCutoverWrites', '0') ON CONFLICT(key) DO UPDATE SET value = '0'").run();
    db.exec('COMMIT');
    await writeMigrationJournal(journalPath, { migrationId, phase: 'validated', databasePath: path.join(dataDir, SQLITE_DATABASE_FILE), rollbackPath: rollback, updatedAt: now(), rollbackManifest: manifest });
  } catch (error) {
    try { db.exec('ROLLBACK'); } catch {}
    db.close();
    throw error;
  }
  db.close();
  if (options.failAfter === 'validate' || options.failAfter === 'before-commit') throw new Error('Injected database migration failure before cutover');
  const activePath = path.join(dataDir, SQLITE_DATABASE_FILE);
  const marker: SqliteDatabaseMarker = { format: 'sanmao-sqlite-database', version: 1, schemaVersion: SQLITE_SCHEMA_VERSION, migrationId, activatedAt: now(), databasePath: activePath, rollbackPath: rollback, legacyRoots: [dataDir, providerConfigDir], rollbackManifestSha256 };
  const tempActive = `${activePath}.${migrationId}.tmp`;
  await copyFile(databasePath, tempActive);
  await writeMigrationJournal(journalPath, { migrationId, phase: 'database-installing', databasePath: activePath, rollbackPath: rollback, updatedAt: now(), rollbackManifest: manifest });
  await rename(tempActive, activePath);
  await writeMigrationJournal(journalPath, { migrationId, phase: 'database-installed', databasePath: activePath, rollbackPath: rollback, updatedAt: now(), rollbackManifest: manifest });
  await writeFile(path.join(dataDir, SQLITE_MARKER_FILE), `${JSON.stringify(marker, null, 2)}\n`, { encoding: 'utf8', flush: true });
  await writeMigrationJournal(journalPath, { migrationId, phase: 'activated', databasePath: activePath, rollbackPath: rollback, updatedAt: now(), rollbackManifest: manifest });
  // The marker is the cutover fence. Legacy JSON stays untouched as an
  // explicit rollback source; all new server writes route to SQLite.
  return { migrationId, databasePath: activePath, rollbackPath: rollback, imported, legacyRoots: [dataDir, providerConfigDir], activated: true, restartRequired: true, rollbackMode: 'strict-window' };
}

export async function migrateLegacyStorageToSqlite(options: DatabaseMigrationOptions = {}): Promise<DatabaseMigrationResult> {
  const operationId = `database-migration-${randomUUID()}`;
  const startedAt = Date.now();
  void options.observer?.emit({ operationId, kind: 'database', phase: 'started', at: startedAt, identity: 'legacy-to-sqlite' });
  try {
    const result = await migrateLegacyStorageToSqliteInternal(options);
    void options.observer?.emit({ operationId, kind: 'database', phase: 'completed', at: Date.now(), durationMs: Date.now() - startedAt, status: result.activated ? 'activated' : 'already-active', identity: result.migrationId });
    return result;
  } catch (error) {
    void options.observer?.emit({ operationId, kind: 'database', phase: 'failed', at: Date.now(), durationMs: Date.now() - startedAt, status: 'failed', errorClass: error instanceof Error ? error.name : 'UnknownError' });
    throw error;
  }
}

async function rollbackSqliteMigrationInternal(dataDir = resolveLocalDataDir()) {
  dataDir = path.resolve(dataDir);
  let marker = readSqliteMarker(dataDir);
  if (!marker) {
    // A marker can already be gone when the final journal commit failed.
    // Resolve that persisted operation, never manufacture a missing database.
    const candidates: DatabaseMigrationJournal[] = [];
    const root = path.join(dataDir, 'migrations');
    for (const entry of await readdir(root, { withFileTypes: true }).catch((error) => (error as NodeJS.ErrnoException)?.code === 'ENOENT' ? [] : Promise.reject(error))) {
      if (!entry.isDirectory()) continue;
      const journal = await readJson(path.join(root, entry.name, 'journal.json')) as DatabaseMigrationJournal | null;
      if (journal?.rollbackMarker && ['rollback-teardown', 'rolled-back'].includes(journal.phase)
        && journal.databasePath === sqliteDatabasePath(dataDir)) candidates.push(journal);
    }
    const pending = candidates.filter((item) => item.phase === 'rollback-teardown');
    if (pending.length > 1) throw new Error('SQLite 存在多个未完成回滚，已保留证据');
    const journal = pending[0] || candidates.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))[0];
    if (!journal) throw new Error('No active SQLite migration');
    if (journal.phase === 'rollback-teardown') return finishRollbackTeardown(dataDir, journal);
    if (await readLegacySource(sqliteDatabasePath(dataDir))) throw new Error('SQLite 回滚完成后出现未标记数据库，已拒绝删除');
    if (!journal.rollbackMarker) throw new Error('SQLite 回滚清理检查点缺失');
    validateMigrationPaths(journal.rollbackMarker, dataDir);
    return { migrationId: journal.migrationId, rolledBack: true };
  }
  marker = await ensureRollbackManifest(dataDir, marker);
  const rollbackRoot = path.resolve(marker.rollbackPath);
  const rollbackInfo = await lstat(rollbackRoot).catch((error) => {
    if ((error as NodeJS.ErrnoException)?.code === 'ENOENT') return null;
    throw error;
  });
  if (!rollbackInfo?.isDirectory()) throw new Error('SQLite 回滚源缺失或不可读，已拒绝删除当前数据库');
  const { restoreFiles, journal } = await validateRollbackTree(marker, rollbackRoot);
  if (journal.phase === 'rollback-teardown') return finishRollbackTeardown(dataDir, journal);
  if (sqlitePostCutoverWrites(dataDir) > 0) {
    throw new Error('SQLite 已在 cutover 后产生新写入，普通 rollback 已拒绝；请先导出当前数据，再执行 reverse migration。');
  }
  for (const file of restoreFiles) {
    await mkdir(path.dirname(file.target), { recursive: true });
    await writeMigrationFile(file.target, file.contents);
  }
  // Persist proof of the restored image and the exact database approved for
  // deletion BEFORE teardown. Recovery must work even with no database/marker.
  const journalPath = path.join(path.dirname(rollbackRoot), 'journal.json');
  const teardown: DatabaseMigrationJournal = { ...journal, phase: 'rollback-teardown', updatedAt: new Date().toISOString(), rollbackMarker: marker, rollbackDatabaseSha256: sha256(await readFile(sqliteDatabasePath(dataDir))) };
  await writeMigrationJournal(journalPath, teardown);
  return finishRollbackTeardown(dataDir, teardown);
}

export async function rollbackSqliteMigration(dataDir = resolveLocalDataDir(), observer?: RuntimeObserver) {
  const operationId = `database-rollback-${randomUUID()}`;
  const startedAt = Date.now();
  void observer?.emit({ operationId, kind: 'database', phase: 'started', at: startedAt, identity: 'sqlite-rollback' });
  try {
    const result = await rollbackSqliteMigrationInternal(dataDir);
    void observer?.emit({ operationId, kind: 'database', phase: 'completed', at: Date.now(), durationMs: Date.now() - startedAt, status: 'rolled-back', identity: result.migrationId });
    return result;
  } catch (error) {
    void observer?.emit({ operationId, kind: 'database', phase: 'failed', at: Date.now(), durationMs: Date.now() - startedAt, status: 'failed', errorClass: error instanceof Error ? error.name : 'UnknownError' });
    throw error;
  }
}

