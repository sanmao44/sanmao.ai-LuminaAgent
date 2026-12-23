import { DatabaseSync } from 'node:sqlite';
import { mkdir } from 'node:fs/promises';
import { closeSync, existsSync, lstatSync, openSync, readFileSync, readSync } from 'node:fs';
import path from 'node:path';
import { resolveLocalDataDir } from '../data-paths';

export const SQLITE_SCHEMA_VERSION = 1;
export const SQLITE_DATABASE_FILE = 'sanmao.sqlite';
export const SQLITE_MARKER_FILE = 'database.json';

export type SqliteDatabaseMarker = {
  format: 'sanmao-sqlite-database';
  version: 1;
  schemaVersion: number;
  migrationId: string;
  activatedAt: string;
  databasePath: string;
  rollbackPath: string;
  legacyRoots: string[];
  rollbackManifestSha256?: string;
};

export function sqliteDatabasePath(dataDir = resolveLocalDataDir()) {
  return path.join(dataDir, SQLITE_DATABASE_FILE);
}

export function sqliteMarkerPath(dataDir = resolveLocalDataDir()) {
  return path.join(dataDir, SQLITE_MARKER_FILE);
}

/** Both restore paths stage and replace a single database file, not its journal. */
export function assertSqliteRestoreCanReplace(dataDir = resolveLocalDataDir()) {
  const file = sqliteDatabasePath(dataDir);
  if (['-wal', '-shm', '-journal'].some((suffix) => lstatSync(file + suffix, { throwIfNoEntry: false }))) {
    throw new Error('SQLite 仍有事务日志，不能安全恢复。请关闭其他实例后重试，不要手动删除日志文件。');
  }
  const handle = openSync(file, 'r');
  try {
    // Read/write format versions 1 = rollback journal, 2 = WAL, even with no sidecars.
    const header = Buffer.alloc(20);
    if (readSync(handle, header, 0, header.length, 0) !== header.length || header[18] !== 1 || header[19] !== 1) {
      throw new Error('SQLite 日志模式不支持在线恢复，现有数据库未替换。');
    }
  } finally { closeSync(handle); }
}

function validateCoreTables(db: DatabaseSync) {
  const tables = new Set((db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as Array<{ name: string }>).map(({ name }) => name));
  const missing = ['sanmao_meta', 'sanmao_records', 'sanmao_media_files'].filter((name) => !tables.has(name));
  if (missing.length) throw new Error(`SQLite 权威数据库核心表缺失：${missing.join(', ')}`);
}

// Derived indexes only. Existing v1 images acquire these inside the next real
// task write, never during read/validation or a rejected transition.
function ensureTaskIndexes(db: DatabaseSync) {
  db.exec(`
    CREATE INDEX IF NOT EXISTS sanmao_domain_order ON sanmao_records(domain, sort_order DESC);
    CREATE INDEX IF NOT EXISTS sanmao_task_status ON sanmao_records(domain, json_extract(value, '$.status'), sort_order DESC)
      WHERE domain GLOB 'task:*';
    CREATE INDEX IF NOT EXISTS sanmao_task_idempotency ON sanmao_records(domain, json_extract(value, '$.idempotencyKey'), sort_order DESC)
      WHERE domain GLOB 'task:*';
  `);
}

export function openSqliteDatabase(file: string) {
  const existed = existsSync(file);
  const db = new DatabaseSync(file);
  db.exec('PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;');
  if (existed) {
    try {
      validateCoreTables(db);
      return db;
    } catch (error) {
      db.close();
      throw error;
    }
  }
  db.exec(`
    CREATE TABLE IF NOT EXISTS sanmao_meta (
      key TEXT PRIMARY KEY NOT NULL,
      value TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS sanmao_records (
      domain TEXT NOT NULL,
      record_key TEXT NOT NULL,
      value TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      sort_order INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (domain, record_key)
    );
    CREATE TABLE IF NOT EXISTS sanmao_media_files (
      root_kind TEXT NOT NULL,
      relative_path TEXT NOT NULL,
      bytes INTEGER NOT NULL,
      sha256 TEXT NOT NULL,
      PRIMARY KEY (root_kind, relative_path)
    );
  `);
  ensureTaskIndexes(db);
  return db;
}

function parseSqliteMarker(raw: string, dataDir: string): SqliteDatabaseMarker {
  let marker: Partial<SqliteDatabaseMarker>;
  try { marker = JSON.parse(raw) as Partial<SqliteDatabaseMarker>; }
  catch (error) { throw new Error(`SQLite 权威标记损坏：${sqliteMarkerPath(dataDir)}`, { cause: error }); }
  if (marker.format !== 'sanmao-sqlite-database' || marker.version !== 1
    || marker.schemaVersion !== SQLITE_SCHEMA_VERSION || typeof marker.migrationId !== 'string'
    || !marker.migrationId || typeof marker.activatedAt !== 'string'
    || typeof marker.databasePath !== 'string' || typeof marker.rollbackPath !== 'string'
    || !Array.isArray(marker.legacyRoots) || marker.legacyRoots.some((root) => typeof root !== 'string')
    || (marker.rollbackManifestSha256 !== undefined && (typeof marker.rollbackManifestSha256 !== 'string' || !/^[a-f0-9]{64}$/.test(marker.rollbackManifestSha256)))) {
    throw new Error('SQLite 权威标记版本或字段无效，已拒绝回退旧 JSON');
  }
  return marker as SqliteDatabaseMarker;
}

function openValidatedSqliteDatabase(file: string) {
  if (!existsSync(file)) throw new Error('SQLite 权威数据库文件缺失，已拒绝回退旧 JSON');
  let db: DatabaseSync;
  // SQLite needs write access to recover a hot journal after an interrupted
  // transaction. Open directly: validation must never initialize missing tables.
  try { db = new DatabaseSync(file); }
  catch (error) { throw new Error('SQLite 权威数据库无法打开，已拒绝回退旧 JSON', { cause: error }); }
  try {
    validateCoreTables(db);
    const schema = db.prepare("SELECT value FROM sanmao_meta WHERE key = 'schemaVersion'").get() as { value?: string } | undefined;
    const canonical = db.prepare("SELECT value FROM sanmao_meta WHERE key = 'canonical'").get() as { value?: string } | undefined;
    if (schema?.value !== String(SQLITE_SCHEMA_VERSION) || canonical?.value !== 'sqlite') {
      throw new Error('SQLite 权威数据库元数据缺失或版本不兼容，已拒绝回退旧 JSON');
    }
    return db;
  } catch (error) {
    db.close();
    if (error instanceof Error && error.message.includes('已拒绝回退旧 JSON')) throw error;
    throw new Error('SQLite 权威数据库结构损坏，已拒绝回退旧 JSON', { cause: error });
  }
}

export function isSqliteActive(dataDir = resolveLocalDataDir()) {
  let raw: string;
  try { raw = readFileSync(sqliteMarkerPath(dataDir), 'utf8'); }
  catch (error) {
    if ((error as NodeJS.ErrnoException)?.code === 'ENOENT') {
      if (existsSync(sqliteDatabasePath(dataDir))) throw new Error('SQLite 数据库存在但权威标记缺失，已拒绝回退旧 JSON');
      return false;
    }
    throw new Error('SQLite 权威标记不可读，已拒绝回退旧 JSON', { cause: error });
  }
  parseSqliteMarker(raw, dataDir);
  openValidatedSqliteDatabase(sqliteDatabasePath(dataDir)).close();
  return true;
}

export function readSqliteMarker(dataDir = resolveLocalDataDir()): SqliteDatabaseMarker | null {
  try { return parseSqliteMarker(readFileSync(sqliteMarkerPath(dataDir), 'utf8'), dataDir); }
  catch (error) {
    if ((error as NodeJS.ErrnoException)?.code === 'ENOENT') return null;
    throw error;
  }
}

/**
 * Return the cutover identity captured by a repository when it is created.
 * A repository must never silently follow a later marker written by another
 * process or migration. Callers use this value as a process lifetime fence.
 */
export function sqliteAuthorityId(dataDir = resolveLocalDataDir()) {
  return isSqliteActive(dataDir) ? readSqliteMarker(dataDir)?.migrationId || null : null;
}

export function assertSqliteAuthority(expectedMigrationId: string | null, dataDir = resolveLocalDataDir()) {
  const currentMigrationId = sqliteAuthorityId(dataDir);
  if (!currentMigrationId || currentMigrationId !== expectedMigrationId) {
    throw new Error('SQLite authoritative store changed; restart the application before using this repository instance');
  }
}

export function createSqliteAuthorityFence(dataDir = resolveLocalDataDir()) {
  const expectedMigrationId = sqliteAuthorityId(dataDir);
  return () => {
    const currentMigrationId = sqliteAuthorityId(dataDir);
    if (currentMigrationId !== expectedMigrationId) {
      throw new Error('Database authoritative store changed; restart the application before using this repository instance');
    }
  };
}

export async function ensureSqliteDirectory(dataDir = resolveLocalDataDir()) {
  await mkdir(dataDir, { recursive: true });
  return dataDir;
}

export function withSqliteDatabase<T>(fn: (db: DatabaseSync) => T, dataDir = resolveLocalDataDir()) {
  const db = openSqliteDatabase(sqliteDatabasePath(dataDir));
  try { return fn(db); } finally { db.close(); }
}

function checkMarkerIdentity(expected: string, dataDir: string) {
  if (readSqliteMarker(dataDir)?.migrationId !== expected) {
    throw new Error('SQLite authoritative store changed; restart the application before using this repository instance');
  }
}

/** Use the validated handle for the query as well. Never pool handles across a restore. */
export function withSqliteAuthority<T>(expected: string, fn: (db: DatabaseSync) => T, dataDir = resolveLocalDataDir()) {
  checkMarkerIdentity(expected, dataDir);
  const db = openValidatedSqliteDatabase(sqliteDatabasePath(dataDir));
  try { return fn(db); } finally { db.close(); }
}

/** Retry lock acquisition only. Blocking the JS thread in BEGIN would prevent a
 * different repository's asynchronous transaction on this host from finishing. */
export async function withSqliteTransaction<T>(fn: (db: DatabaseSync) => T | Promise<T>, dataDir = resolveLocalDataDir(), expected?: string): Promise<T> {
  const identity = expected ?? readSqliteMarker(dataDir)?.migrationId;
  if (!identity) throw new Error('SQLite database is not active');
  const deadline = Date.now() + 5000;
  for (let attempt = 0; ; attempt++) {
    checkMarkerIdentity(identity, dataDir);
    let db: DatabaseSync | undefined;
    try {
      db = openValidatedSqliteDatabase(sqliteDatabasePath(dataDir));
      db.exec('PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 0; BEGIN IMMEDIATE');
    } catch (error) {
      db?.close();
      // An exclusive writer can also block the schema check before BEGIN.
      const cause = error instanceof Error && error.cause ? error.cause : error;
      if ((cause as { errcode?: number })?.errcode !== 5 || Date.now() >= deadline) throw error;
      await new Promise(resolve => setTimeout(resolve, Math.min(10 * (attempt + 1), 100)));
      continue;
    }
    try {
      checkMarkerIdentity(identity, dataDir);
      const pending = fn(db);
      const result = pending instanceof Promise ? await pending : pending;
      if (pending instanceof Promise) checkMarkerIdentity(identity, dataDir);
      if (Number(db.prepare('SELECT total_changes() AS changes').get()?.changes)) {
        ensureTaskIndexes(db);
        markSqliteDatabaseChanged(db);
      }
      db.exec('PRAGMA busy_timeout = 5000; COMMIT');
      return result;
    } catch (error) {
      try { db.exec('ROLLBACK'); } catch {}
      throw error;
    } finally { db.close(); }
  }
}

export function sqlitePostCutoverWrites(dataDir = resolveLocalDataDir()) {
  if (!isSqliteActive(dataDir)) return 0;
  return withSqliteDatabase((db) => Number((db.prepare("SELECT value FROM sanmao_meta WHERE key = 'postCutoverWrites'").get() as { value?: string } | undefined)?.value || 0), dataDir);
}

/** Mark the SQLite authoritative image as changed after cutover. */
export function markSqliteDatabaseChanged(db: DatabaseSync) {
  db.exec("INSERT INTO sanmao_meta(key, value) VALUES ('postCutoverWrites', '1') ON CONFLICT(key) DO UPDATE SET value = '1' WHERE value <> '1'");
}

export function readSqliteRecord<T>(domain: string, key: string, dataDir = resolveLocalDataDir()): T | null {
  if (!isSqliteActive(dataDir)) return null;
  return withSqliteDatabase((db) => {
    const row = db.prepare('SELECT value FROM sanmao_records WHERE domain = ? AND record_key = ?').get(domain, key) as { value?: string } | undefined;
    if (!row?.value) return null;
    return JSON.parse(row.value) as T;
  }, dataDir);
}

export function writeSqliteRecord<T>(domain: string, key: string, value: T, dataDir = resolveLocalDataDir()) {
  if (!isSqliteActive(dataDir)) throw new Error('SQLite database is not active');
  withSqliteDatabase((db) => {
    db.exec('BEGIN IMMEDIATE');
    try {
      const current = db.prepare('SELECT sort_order FROM sanmao_records WHERE domain = ? AND record_key = ?').get(domain, key) as { sort_order?: number } | undefined;
      const order = current?.sort_order ?? Number((db.prepare('SELECT COALESCE(MAX(sort_order), 0) + 1 as next FROM sanmao_records WHERE domain = ?').get(domain) as { next?: number }).next || 1);
      db.prepare(`INSERT INTO sanmao_records(domain, record_key, value, updated_at, sort_order)
        VALUES (?, ?, ?, ?, ?)
        ON CONFLICT(domain, record_key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`)
        .run(domain, key, JSON.stringify(value), new Date().toISOString(), order);
      markSqliteDatabaseChanged(db);
      db.exec('COMMIT');
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  }, dataDir);
}

export function listSqliteRecords<T>(domain: string, dataDir = resolveLocalDataDir()): Array<{ key: string; value: T }> {
  if (!isSqliteActive(dataDir)) return [];
  return withSqliteDatabase((db) => (db.prepare('SELECT record_key as key, value FROM sanmao_records WHERE domain = ? ORDER BY sort_order DESC').all(domain) as Array<{ key: string; value: string }>).map((row) => ({ key: row.key, value: JSON.parse(row.value) as T })), dataDir);
}

export function deleteSqliteRecord(domain: string, key: string, dataDir = resolveLocalDataDir()) {
  if (!isSqliteActive(dataDir)) return;
  withSqliteDatabase((db) => {
    db.exec('BEGIN IMMEDIATE');
    try {
      db.prepare('DELETE FROM sanmao_records WHERE domain = ? AND record_key = ?').run(domain, key);
      markSqliteDatabaseChanged(db);
      db.exec('COMMIT');
    } catch (error) {
      try { db.exec('ROLLBACK'); } catch {}
      throw error;
    }
  }, dataDir);
}

/** Replace one domain inside a prepared database image. This is used by
 * staged backup restore; callers atomically swap the image only after every
 * domain has validated. */
export function replaceSqliteDomain<T>(db: DatabaseSync, domain: string, records: Array<{ key: string; value: T }>, countAsPostCutoverWrite = true) {
  db.exec('BEGIN IMMEDIATE');
  try {
    db.prepare('DELETE FROM sanmao_records WHERE domain = ?').run(domain);
    const insert = db.prepare(`INSERT INTO sanmao_records(domain, record_key, value, updated_at, sort_order)
      VALUES (?, ?, ?, ?, ?)`);
    const now = new Date().toISOString();
    records.forEach((record, index) => insert.run(domain, record.key, JSON.stringify(record.value), now, records.length - index));
    if (countAsPostCutoverWrite) markSqliteDatabaseChanged(db);
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

