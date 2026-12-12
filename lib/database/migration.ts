import { copyFile, mkdir, readFile, rename, rm, stat, writeFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { resolveLocalDataDir, resolveProviderConfigDir } from '../data-paths';
import { validateWorkspaceShape } from '../workspace-format';
import { createHash } from 'node:crypto';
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
  phase: 'staging' | 'validated' | 'database-installing' | 'database-installed' | 'activated' | 'rolled-back';
  databasePath: string;
  rollbackPath: string;
  updatedAt: string;
};

const TASK_FILES = SQLITE_TASK_FILES;

async function readJson(file: string) {
  try { return JSON.parse(await readFile(file, 'utf8')) as unknown; } catch (error) {
    if ((error as NodeJS.ErrnoException)?.code === 'ENOENT') return null;
    throw new Error(`读取迁移源失败：${path.basename(file)}`, { cause: error });
  }
}

function sha256(value: Buffer) { return createHash('sha256').update(value).digest('hex'); }

async function copyIfExists(source: string, target: string) {
  try { await stat(source); } catch (error) {
    if ((error as NodeJS.ErrnoException)?.code === 'ENOENT') return false;
    throw error;
  }
  await mkdir(path.dirname(target), { recursive: true });
  await copyFile(source, target);
  return true;
}

async function writeMigrationJournal(file: string, journal: DatabaseMigrationJournal) {
  await writeFile(file, `${JSON.stringify(journal, null, 2)}\n`, { encoding: 'utf8', flush: true });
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
    if ((journal.phase === 'database-installing' || journal.phase === 'database-installed') && !readSqliteMarker(dataDir)) {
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
  const rollbackSources = [
    { source: path.join(dataDir, 'workspace.json'), relative: 'data/workspace.json' },
    { source: path.join(providerConfigDir, 'state.json'), relative: 'provider/state.json' },
    { source: path.join(dataDir, 'mcp', 'servers.json'), relative: 'data/mcp/servers.json' },
    ...TASK_FILES.map((file) => ({ source: path.join(dataDir, file), relative: `data/${file}` })),
  ];
  for (const item of rollbackSources) await copyIfExists(item.source, path.join(rollback, item.relative));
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
    await writeMigrationJournal(journalPath, { migrationId, phase: 'validated', databasePath: path.join(dataDir, SQLITE_DATABASE_FILE), rollbackPath: rollback, updatedAt: now() });
  } catch (error) {
    try { db.exec('ROLLBACK'); } catch {}
    db.close();
    throw error;
  }
  db.close();
  if (options.failAfter === 'validate' || options.failAfter === 'before-commit') throw new Error('Injected database migration failure before cutover');
  const activePath = path.join(dataDir, SQLITE_DATABASE_FILE);
  const marker: SqliteDatabaseMarker = { format: 'sanmao-sqlite-database', version: 1, schemaVersion: SQLITE_SCHEMA_VERSION, migrationId, activatedAt: now(), databasePath: activePath, rollbackPath: rollback, legacyRoots: [dataDir, providerConfigDir] };
  const tempActive = `${activePath}.${migrationId}.tmp`;
  await copyFile(databasePath, tempActive);
  await writeMigrationJournal(journalPath, { migrationId, phase: 'database-installing', databasePath: activePath, rollbackPath: rollback, updatedAt: now() });
  await rename(tempActive, activePath);
  await writeMigrationJournal(journalPath, { migrationId, phase: 'database-installed', databasePath: activePath, rollbackPath: rollback, updatedAt: now() });
  await writeFile(path.join(dataDir, SQLITE_MARKER_FILE), `${JSON.stringify(marker, null, 2)}\n`, { encoding: 'utf8', flush: true });
  await writeMigrationJournal(journalPath, { migrationId, phase: 'activated', databasePath: activePath, rollbackPath: rollback, updatedAt: now() });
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
  const marker = await readJson(path.join(dataDir, SQLITE_MARKER_FILE)) as SqliteDatabaseMarker | null;
  if (!marker || marker.format !== 'sanmao-sqlite-database') throw new Error('No active SQLite migration');
  if (sqlitePostCutoverWrites(dataDir) > 0) {
    throw new Error('SQLite 已在 cutover 后产生新写入，普通 rollback 已拒绝；请先导出当前数据，再执行 reverse migration。');
  }
  const rollbackRoot = path.resolve(marker.rollbackPath);
  const rollbackInfo = await stat(rollbackRoot).catch((error) => {
    if ((error as NodeJS.ErrnoException)?.code === 'ENOENT') return null;
    throw error;
  });
  if (!rollbackInfo?.isDirectory()) throw new Error('SQLite 回滚源缺失或不可读，已拒绝删除当前数据库');
  const restore = async (root: string, relative = '') => {
    const entries = await (await import('node:fs/promises')).readdir(path.join(root, relative), { withFileTypes: true }).catch((error) => (error as NodeJS.ErrnoException)?.code === 'ENOENT' ? [] : Promise.reject(error));
    for (const entry of entries) {
      const child = path.join(relative, entry.name);
      if (entry.isDirectory()) { await restore(root, child); continue; }
      if (!entry.isFile()) continue;
      const source = path.join(root, child);
      const targetRelative = child.startsWith(`data${path.sep}`) ? child.slice(`data${path.sep}`.length) : child.startsWith(`provider${path.sep}`) ? child.slice(`provider${path.sep}`.length) : child;
      const targetRoot = child.startsWith(`provider${path.sep}`) ? path.resolve(marker.legacyRoots[1] || dataDir) : path.resolve(marker.legacyRoots[0] || dataDir);
      const target = path.join(targetRoot, targetRelative);
      await mkdir(path.dirname(target), { recursive: true });
      await copyFile(source, target);
    }
  };
  await restore(rollbackRoot);
  /*
   * The SQLite file is removed only after all rollback sources are restored.
   * This keeps a failed rollback recoverable from the marker and journal.
   */
  await rm(path.join(dataDir, SQLITE_DATABASE_FILE), { force: true });
  await rm(path.join(dataDir, SQLITE_MARKER_FILE), { force: true });
  const journalPath = path.join(path.dirname(rollbackRoot), 'journal.json');
  await writeMigrationJournal(journalPath, { migrationId: marker.migrationId, phase: 'rolled-back', databasePath: sqliteDatabasePath(dataDir), rollbackPath: rollbackRoot, updatedAt: new Date().toISOString() }).catch(() => undefined);
  return { migrationId: marker.migrationId, rolledBack: true };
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

