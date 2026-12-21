import assert from 'node:assert/strict';
import { mkdtemp, readFile, stat, writeFile, mkdir, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { DatabaseSync } from 'node:sqlite';
import { createHash } from 'node:crypto';
import { createTsRequire } from './ts-require.mjs';
import * as fs from 'node:fs/promises';

const migration = createTsRequire(process.cwd())('./lib/database/migration');
const sqlite = createTsRequire(process.cwd())('./lib/database/sqlite');
const execFileAsync = promisify(execFile);

function workspace() {
  return { schemaVersion: 1, updatedAt: 1, clientId: 'test', canvas: { projects: [], activeId: null, documents: {}, ui: {} }, gallery: [], chatSessions: [], assetIndex: [], assetCollections: [], preferences: {} };
}

async function isolatedFixture(t, run) {
  const root = await mkdtemp(path.join(os.tmpdir(), 'sanmao-db-durability-'));
  try {
    await run(root);
  } catch (error) {
    t.diagnostic(`Failure evidence retained at ${root}`);
    throw error;
  }
  await rm(root, { recursive: true, force: true });
}

function migrationWithFs(overrides) {
  return createTsRequire(process.cwd(), { 'node:fs/promises': { ...fs, ...overrides } })('./lib/database/migration');
}

// Historical v1 layout: neither the marker nor the journal had integrity
// fields. Build it independently of today's migration writer.
async function oldV1Fixture(root, empty = false) {
  const migrationId = 'db-20261001-old-v1';
  const provider = path.join(root, 'provider');
  const rollbackPath = path.join(root, 'migrations', migrationId, 'rollback');
  const journalPath = path.join(root, 'migrations', migrationId, 'journal.json');
  await mkdir(path.join(rollbackPath, 'data', 'mcp'), { recursive: true });
  await mkdir(path.join(rollbackPath, 'provider'), { recursive: true });
  await mkdir(provider);
  const files = empty ? [] : [
    ['data/workspace.json', path.join(root, 'workspace.json'), 'workspace', 'primary', workspace()],
    ['provider/state.json', path.join(provider, 'state.json'), 'provider-config', 'primary', { schemaVersion: 3, providers: [], models: [], settings: {} }],
    ['data/mcp/servers.json', path.join(root, 'mcp', 'servers.json'), 'mcp', 'primary', { servers: [] }],
    ['data/agent-progress.json', path.join(root, 'agent-progress.json'), 'task:agent-progress.json', 'old-run', [{ id: 'old-run', createdAt: 'now' }]],
  ];
  const db = new DatabaseSync(sqlite.sqliteDatabasePath(root));
  try {
    db.exec(`
      CREATE TABLE sanmao_meta (key TEXT PRIMARY KEY NOT NULL, value TEXT NOT NULL);
      CREATE TABLE sanmao_records (domain TEXT NOT NULL, record_key TEXT NOT NULL, value TEXT NOT NULL, updated_at TEXT NOT NULL, sort_order INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (domain, record_key));
      CREATE TABLE sanmao_media_files (root_kind TEXT NOT NULL, relative_path TEXT NOT NULL, bytes INTEGER NOT NULL, sha256 TEXT NOT NULL, PRIMARY KEY (root_kind, relative_path));
      INSERT INTO sanmao_meta VALUES ('schemaVersion', '1'), ('canonical', 'sqlite'), ('postCutoverWrites', '0');
    `);
    for (const [relative, source, domain, key, value] of files) {
      await mkdir(path.dirname(source), { recursive: true });
      const bytes = `${JSON.stringify(value, null, 2)}\n`;
      await writeFile(source, bytes);
      await writeFile(path.join(rollbackPath, relative), bytes);
      db.prepare('INSERT INTO sanmao_records VALUES (?, ?, ?, ?, ?)').run(domain, key, JSON.stringify(Array.isArray(value) ? value[0] : value), '2026-10-01', 1);
    }
  } finally { db.close(); }
  const marker = { format: 'sanmao-sqlite-database', version: 1, schemaVersion: 1, migrationId, activatedAt: '2026-10-01', databasePath: sqlite.sqliteDatabasePath(root), rollbackPath, legacyRoots: [root, provider] };
  const journal = { migrationId, phase: 'activated', databasePath: marker.databasePath, rollbackPath, updatedAt: '2026-10-01' };
  await writeFile(sqlite.sqliteMarkerPath(root), JSON.stringify(marker));
  await writeFile(journalPath, JSON.stringify(journal));
  return { marker, journal, journalPath, rollbackPath, provider };
}

test('a torn journal rewrite preserves the last committed rollback evidence', async (t) => {
  await isolatedFixture(t, async (root) => {
    await writeFile(path.join(root, 'workspace.json'), JSON.stringify(workspace()));
    const faulty = migrationWithFs({
      async writeFile(file, contents, options) {
        if (path.basename(String(file)).startsWith('journal.json') && JSON.parse(String(contents)).phase === 'activated') {
          await writeFile(file, String(contents).slice(0, 30), options);
          throw new Error('Injected torn journal write');
        }
        return writeFile(file, contents, options);
      },
    });
    await assert.rejects(() => faulty.migrateLegacyStorageToSqlite({ dataDir: root, providerConfigDir: root }), /Injected torn journal write/);
    const marker = sqlite.readSqliteMarker(root);
    const journal = JSON.parse(await readFile(path.join(root, 'migrations', marker.migrationId, 'journal.json'), 'utf8'));
    assert.equal(journal.phase, 'database-installed');
    assert.equal(sqlite.isSqliteActive(root), true);
    await migration.rollbackSqliteMigration(root);
    assert.equal(sqlite.isSqliteActive(root), false);
  });
});

test('true old v1 migration is verified and upgraded before reporting strict-window', async (t) => {
  await isolatedFixture(t, async (root) => {
    const old = await oldV1Fixture(root);
    const result = await migration.migrateLegacyStorageToSqlite({ dataDir: root, providerConfigDir: old.provider });
    const marker = sqlite.readSqliteMarker(root);
    const journal = JSON.parse(await readFile(old.journalPath, 'utf8'));
    assert.equal(result.rollbackMode, 'strict-window');
    assert.equal(marker.rollbackManifestSha256, createHash('sha256').update(JSON.stringify(journal.rollbackManifest)).digest('hex'));
    assert.equal(journal.legacyVerification.method, 'original-json-and-sqlite');
    await writeFile(path.join(root, 'workspace.json'), JSON.stringify({ ...workspace(), clientId: 'stale' }));
    await migration.rollbackSqliteMigration(root);
    assert.equal(JSON.parse(await readFile(path.join(root, 'workspace.json'), 'utf8')).clientId, 'test');
    assert.equal(JSON.parse(await readFile(old.journalPath, 'utf8')).legacyVerification.method, 'original-json-and-sqlite');
  });
});

test('true old v1 fixtures support direct rollback including an empty source set', async (t) => {
  for (const empty of [false, true]) await isolatedFixture(t, async (root) => {
    const old = await oldV1Fixture(root, empty);
    await migration.rollbackSqliteMigration(root);
    assert.equal(sqlite.isSqliteActive(root), false);
    const journal = JSON.parse(await readFile(old.journalPath, 'utf8'));
    assert.equal(journal.phase, 'rolled-back');
    assert.ok(journal.rollbackManifest.length > 0);
  });
});

test('unverifiable old v1 backups fail closed and retain marker, database, journal and sources', async (t) => {
  for (const damage of ['backup-changed', 'backup-missing', 'original-changed', 'both-changed', 'extra-file', 'sqlite-changed', 'new-write', 'missing-counter']) {
    await isolatedFixture(t, async (root) => {
      const old = await oldV1Fixture(root);
      const changed = JSON.stringify({ ...workspace(), clientId: 'changed' });
      if (damage === 'backup-changed' || damage === 'both-changed') await writeFile(path.join(old.rollbackPath, 'data', 'workspace.json'), changed);
      if (damage === 'backup-missing') await rm(path.join(old.rollbackPath, 'provider', 'state.json'));
      if (damage === 'original-changed' || damage === 'both-changed') await writeFile(path.join(root, 'workspace.json'), changed);
      if (damage === 'extra-file') await writeFile(path.join(old.rollbackPath, 'extra.json'), '{}');
      if (damage === 'new-write') sqlite.writeSqliteRecord('workspace', 'primary', { ...workspace(), clientId: 'changed' }, root);
      if (damage === 'sqlite-changed' || damage === 'missing-counter') {
        const db = new DatabaseSync(sqlite.sqliteDatabasePath(root));
        try {
          if (damage === 'missing-counter') db.exec("DELETE FROM sanmao_meta WHERE key = 'postCutoverWrites'");
          else db.prepare("UPDATE sanmao_records SET value = ? WHERE domain = 'workspace'").run(changed);
        } finally { db.close(); }
      }
      const paths = [sqlite.sqliteMarkerPath(root), sqlite.sqliteDatabasePath(root), old.journalPath, path.join(root, 'workspace.json')];
      const before = await Promise.all(paths.map((file) => readFile(file)));
      await assert.rejects(() => migration.rollbackSqliteMigration(root), /回滚|校验|验证|普通 rollback 已拒绝/);
      for (const [index, file] of paths.entries()) assert.deepEqual(await readFile(file), before[index], damage);
      assert.equal(sqlite.isSqliteActive(root), true);
    });
  }
});

test('rollback teardown is retryable after marker deletion or final journal write fails', async (t) => {
  for (const failure of ['marker-delete', 'final-journal']) await isolatedFixture(t, async (root) => {
    await writeFile(path.join(root, 'workspace.json'), JSON.stringify(workspace()));
    const result = await migration.migrateLegacyStorageToSqlite({ dataDir: root, providerConfigDir: root });
    const journalPath = path.join(root, 'migrations', result.migrationId, 'journal.json');
    const faulty = migrationWithFs({
      async rm(file, options) {
        if (failure === 'marker-delete' && file === sqlite.sqliteMarkerPath(root)) throw new Error('Injected marker delete failure');
        return rm(file, options);
      },
      async writeFile(file, contents, options) {
        if (failure === 'final-journal' && path.basename(String(file)).startsWith('journal.json') && JSON.parse(String(contents)).phase === 'rolled-back') throw new Error('Injected final journal failure');
        return writeFile(file, contents, options);
      },
    });
    await assert.rejects(() => faulty.rollbackSqliteMigration(root), /Injected/);
    await assert.rejects(() => stat(sqlite.sqliteDatabasePath(root)), { code: 'ENOENT' });
    assert.equal(JSON.parse(await readFile(journalPath, 'utf8')).phase, 'rollback-teardown');
    await migration.rollbackSqliteMigration(root);
    await migration.rollbackSqliteMigration(root);
    assert.equal(sqlite.isSqliteActive(root), false);
    assert.equal(JSON.parse(await readFile(journalPath, 'utf8')).phase, 'rolled-back');
    assert.equal(JSON.parse(await readFile(path.join(root, 'workspace.json'), 'utf8')).clientId, 'test');
  });
});

test('failed journal replacement leaves a flushed candidate and the committed journal intact', async (t) => {
  await isolatedFixture(t, async (root) => {
    await writeFile(path.join(root, 'workspace.json'), JSON.stringify(workspace()));
    let candidate;
    const faulty = migrationWithFs({
      async writeFile(file, contents, options) {
        if (path.basename(String(file)).startsWith('journal.json')) {
          assert.equal(options.flush, true);
          assert.equal(options.flag, 'wx');
        }
        return writeFile(file, contents, options);
      },
      async rename(source, target) {
        if (path.basename(target) === 'journal.json' && JSON.parse(await readFile(source, 'utf8')).phase === 'activated') {
          candidate = source;
          throw new Error('Injected journal rename failure');
        }
        return fs.rename(source, target);
      },
    });
    await assert.rejects(() => faulty.migrateLegacyStorageToSqlite({ dataDir: root, providerConfigDir: root }), /Injected journal rename failure/);
    const marker = sqlite.readSqliteMarker(root);
    assert.equal(JSON.parse(await readFile(candidate, 'utf8')).phase, 'activated');
    assert.equal(JSON.parse(await readFile(path.join(root, 'migrations', marker.migrationId, 'journal.json'), 'utf8')).phase, 'database-installed');
    await migration.rollbackSqliteMigration(root);
  });
});

test('legacy manifest upgrade can resume a failed marker replacement and rechecks evidence', async (t) => {
  for (const changed of [false, true]) await isolatedFixture(t, async (root) => {
    const old = await oldV1Fixture(root);
    const originalMarker = await readFile(sqlite.sqliteMarkerPath(root));
    const database = await readFile(sqlite.sqliteDatabasePath(root));
    const faulty = migrationWithFs({
      async rename(source, target) {
        if (target === sqlite.sqliteMarkerPath(root)) throw new Error('Injected upgrade marker failure');
        return fs.rename(source, target);
      },
    });
    await assert.rejects(() => faulty.rollbackSqliteMigration(root), /Injected upgrade marker failure/);
    assert.deepEqual(await readFile(sqlite.sqliteMarkerPath(root)), originalMarker);
    assert.deepEqual(await readFile(sqlite.sqliteDatabasePath(root)), database);
    const journalBefore = await readFile(old.journalPath);
    assert.equal(JSON.parse(journalBefore).legacyVerification.method, 'original-json-and-sqlite');
    if (changed) {
      await writeFile(path.join(old.rollbackPath, 'provider', 'state.json'), '{}');
      await assert.rejects(() => migration.rollbackSqliteMigration(root), /原始 JSON 校验/);
      assert.deepEqual(await readFile(sqlite.sqliteMarkerPath(root)), originalMarker);
      assert.deepEqual(await readFile(old.journalPath), journalBefore);
      assert.deepEqual(await readFile(sqlite.sqliteDatabasePath(root)), database);
    } else {
      await migration.rollbackSqliteMigration(root);
      assert.equal(sqlite.isSqliteActive(root), false);
    }
  });
});

test('a torn teardown checkpoint or restored JSON write cannot remove the active database', async (t) => {
  for (const failure of ['checkpoint', 'restore']) await isolatedFixture(t, async (root) => {
    await writeFile(path.join(root, 'workspace.json'), JSON.stringify(workspace()));
    const result = await migration.migrateLegacyStorageToSqlite({ dataDir: root, providerConfigDir: root });
    const stale = JSON.stringify({ ...workspace(), clientId: 'stale' });
    await writeFile(path.join(root, 'workspace.json'), stale);
    const marker = await readFile(sqlite.sqliteMarkerPath(root));
    const database = await readFile(sqlite.sqliteDatabasePath(root));
    const journalPath = path.join(root, 'migrations', result.migrationId, 'journal.json');
    const journal = await readFile(journalPath);
    const faulty = migrationWithFs({
      async writeFile(file, contents, options) {
        if ((failure === 'checkpoint' && path.basename(String(file)).startsWith('journal.json') && JSON.parse(String(contents)).phase === 'rollback-teardown')
          || (failure === 'restore' && path.basename(String(file)).startsWith('workspace.json'))) {
          await writeFile(file, String(contents).slice(0, 20), options);
          throw new Error('Injected torn rollback write');
        }
        return writeFile(file, contents, options);
      },
    });
    await assert.rejects(() => faulty.rollbackSqliteMigration(root), /Injected torn rollback write/);
    assert.deepEqual(await readFile(sqlite.sqliteMarkerPath(root)), marker);
    assert.deepEqual(await readFile(sqlite.sqliteDatabasePath(root)), database);
    assert.deepEqual(await readFile(journalPath), journal);
    if (failure === 'restore') assert.equal(await readFile(path.join(root, 'workspace.json'), 'utf8'), stale);
    await migration.rollbackSqliteMigration(root);
    assert.equal(sqlite.isSqliteActive(root), false);
  });
});

test('teardown retries refuse changed SQLite, backup or restored JSON without destroying evidence', async (t) => {
  for (const damage of ['sqlite', 'backup', 'restored-json']) await isolatedFixture(t, async (root) => {
    await writeFile(path.join(root, 'workspace.json'), JSON.stringify(workspace()));
    const result = await migration.migrateLegacyStorageToSqlite({ dataDir: root, providerConfigDir: root });
    const faulty = migrationWithFs({
      async rm(file, options) {
        if (file === sqlite.sqliteDatabasePath(root)) throw new Error('Injected database delete failure');
        return rm(file, options);
      },
    });
    await assert.rejects(() => faulty.rollbackSqliteMigration(root), /Injected database delete failure/);
    const journalPath = path.join(root, 'migrations', result.migrationId, 'journal.json');
    if (damage === 'sqlite') sqlite.writeSqliteRecord('workspace', 'primary', { ...workspace(), clientId: 'new-data' }, root);
    else await writeFile(damage === 'backup' ? path.join(result.rollbackPath, 'data', 'workspace.json') : path.join(root, 'workspace.json'), '{}');
    const files = [sqlite.sqliteMarkerPath(root), sqlite.sqliteDatabasePath(root), journalPath, path.join(root, 'workspace.json')];
    const before = await Promise.all(files.map((file) => readFile(file)));
    await assert.rejects(() => migration.rollbackSqliteMigration(root), /回滚|校验/);
    for (const [index, file] of files.entries()) assert.deepEqual(await readFile(file), before[index]);
  });
});

test('migration retry recovers a persisted teardown before staging a new migration', async (t) => {
  await isolatedFixture(t, async (root) => {
    await writeFile(path.join(root, 'workspace.json'), JSON.stringify(workspace()));
    const result = await migration.migrateLegacyStorageToSqlite({ dataDir: root, providerConfigDir: root });
    const faulty = migrationWithFs({
      async rm(file, options) {
        if (file === sqlite.sqliteMarkerPath(root)) throw new Error('Injected marker delete failure');
        return rm(file, options);
      },
    });
    await assert.rejects(() => faulty.rollbackSqliteMigration(root), /Injected marker delete failure/);
    await assert.rejects(() => migration.migrateLegacyStorageToSqlite({ dataDir: root, providerConfigDir: root, failAfter: 'before-commit' }), /before cutover/);
    assert.equal(JSON.parse(await readFile(path.join(root, 'migrations', result.migrationId, 'journal.json'), 'utf8')).phase, 'rolled-back');
    assert.equal(sqlite.isSqliteActive(root), false);
  });
});

test('a missing active database without a teardown checkpoint cannot bypass rollback checks', async (t) => {
  await isolatedFixture(t, async (root) => {
    await writeFile(path.join(root, 'workspace.json'), JSON.stringify(workspace()));
    const result = await migration.migrateLegacyStorageToSqlite({ dataDir: root, providerConfigDir: root });
    await rm(sqlite.sqliteDatabasePath(root));
    const marker = await readFile(sqlite.sqliteMarkerPath(root));
    const journalPath = path.join(root, 'migrations', result.migrationId, 'journal.json');
    const journal = await readFile(journalPath);
    await assert.rejects(() => migration.rollbackSqliteMigration(root), /数据库文件缺失/);
    assert.deepEqual(await readFile(sqlite.sqliteMarkerPath(root)), marker);
    assert.deepEqual(await readFile(journalPath), journal);
  });
});

test('database migration stages multiple roots and activates one authoritative sqlite store', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'sanmao-db-migration-'));
  const provider = path.join(root, 'provider');
  await mkdir(provider, { recursive: true });
  await writeFile(path.join(root, 'workspace.json'), JSON.stringify(workspace()));
  await writeFile(path.join(root, 'agent-progress.json'), JSON.stringify([{ id: 'run-1', createdAt: 'now' }]));
  await writeFile(path.join(provider, 'state.json'), JSON.stringify({ schemaVersion: 3, providers: [], models: [], settings: {} }));
  const result = await migration.migrateLegacyStorageToSqlite({ dataDir: root, providerConfigDir: provider, now: () => '2026-01-01T00:00:00.000Z' });
  assert.equal(result.activated, true);
  assert.equal(sqlite.isSqliteActive(root), true);
  assert.equal(sqlite.readSqliteRecord('workspace', 'primary', root).clientId, 'test');
  assert.equal(sqlite.readSqliteRecord('task:agent-progress.json', 'run-1', root).id, 'run-1');
  await stat(path.join(result.rollbackPath, 'data', 'workspace.json'));
});

test('database migration and rollback emit bounded observer events', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'sanmao-db-observer-'));
  const observer = new (createTsRequire(process.cwd())('./packages/contracts/observability').BufferedRuntimeObserver)();
  await writeFile(path.join(root, 'workspace.json'), JSON.stringify(workspace()));
  const result = await migration.migrateLegacyStorageToSqlite({ dataDir: root, providerConfigDir: root, observer });
  await migration.rollbackSqliteMigration(root, observer);
  const events = observer.snapshot().filter((event) => event.kind === 'database');
  assert.deepEqual(events.map((event) => event.phase), ['started', 'completed', 'started', 'completed']);
  assert.equal(events.some((event) => JSON.stringify(event).includes('workspace.json')), false);
  assert.ok(result.migrationId);
  await rm(root, { recursive: true, force: true });
});

test('database migration failure before cutover does not activate sqlite', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'sanmao-db-failure-'));
  await writeFile(path.join(root, 'workspace.json'), JSON.stringify(workspace()));
  await assert.rejects(() => migration.migrateLegacyStorageToSqlite({ dataDir: root, providerConfigDir: root, failAfter: 'before-commit' }));
  assert.equal(sqlite.isSqliteActive(root), false);
  assert.equal(JSON.parse(await readFile(path.join(root, 'workspace.json'), 'utf8')).clientId, 'test');
});

test('database rollback restores legacy roots and leaves an auditable journal', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'sanmao-db-rollback-'));
  const provider = path.join(root, 'provider');
  await mkdir(provider, { recursive: true });
  await writeFile(path.join(root, 'workspace.json'), JSON.stringify(workspace()));
  await writeFile(path.join(provider, 'state.json'), JSON.stringify({ schemaVersion: 3, providers: [], models: [], settings: {} }));
  const result = await migration.migrateLegacyStorageToSqlite({ dataDir: root, providerConfigDir: provider, now: () => '2026-01-01T00:00:00.000Z' });
  const journal = JSON.parse(await readFile(path.join(root, 'migrations', result.migrationId, 'journal.json'), 'utf8'));
  assert.equal(journal.phase, 'activated');
  for (const entry of journal.rollbackManifest) {
    if (entry.sourceStatus !== 'present') continue;
    assert.equal(entry.sha256, createHash('sha256').update(await readFile(path.join(result.rollbackPath, entry.relativePath))).digest('hex'));
  }
  await writeFile(path.join(root, 'workspace.json'), JSON.stringify({ ...workspace(), clientId: 'stale-json' }));
  await writeFile(path.join(provider, 'state.json'), '{}');
  await migration.rollbackSqliteMigration(root);
  assert.equal(sqlite.isSqliteActive(root), false);
  assert.equal(JSON.parse(await readFile(path.join(root, 'workspace.json'), 'utf8')).clientId, 'test');
  assert.equal(JSON.parse(await readFile(path.join(provider, 'state.json'), 'utf8')).schemaVersion, 3);
  const rollbackJournal = JSON.parse(await readFile(path.join(root, 'migrations', result.migrationId, 'journal.json'), 'utf8'));
  assert.equal(rollbackJournal.phase, 'rolled-back');
});

test('database rollback refuses after a post-cutover write instead of losing new data', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'sanmao-db-rollback-window-'));
  await writeFile(path.join(root, 'workspace.json'), JSON.stringify(workspace()));
  const result = await migration.migrateLegacyStorageToSqlite({ dataDir: root, providerConfigDir: root, now: () => '2026-01-01T00:00:00.000Z' });
  sqlite.writeSqliteRecord('workspace', 'primary', { ...workspace(), clientId: 'after-cutover' }, root);
  await assert.rejects(() => migration.rollbackSqliteMigration(root), /普通 rollback 已拒绝/);
  assert.equal(sqlite.isSqliteActive(root), true);
  assert.equal(sqlite.readSqliteRecord('workspace', 'primary', root).clientId, 'after-cutover');
  assert.ok(result.restartRequired);
});

test('opening an active database with a missing core table fails without recreating it', async () => {
  for (const table of ['sanmao_records', 'sanmao_media_files']) {
    const root = await mkdtemp(path.join(os.tmpdir(), 'sanmao-db-missing-table-'));
    try {
      await writeFile(path.join(root, 'workspace.json'), JSON.stringify(workspace()));
      await migration.migrateLegacyStorageToSqlite({ dataDir: root, providerConfigDir: root });
      const db = new DatabaseSync(sqlite.sqliteDatabasePath(root));
      db.exec(`DROP TABLE ${table}`);
      db.close();
      const databaseBefore = await readFile(sqlite.sqliteDatabasePath(root));
      const markerBefore = await readFile(sqlite.sqliteMarkerPath(root));

      assert.throws(() => sqlite.isSqliteActive(root), /结构损坏|核心表缺失/);
      assert.throws(() => sqlite.readSqliteRecord('workspace', 'primary', root));
      assert.throws(() => sqlite.openSqliteDatabase(sqlite.sqliteDatabasePath(root)), /核心表缺失/);
      const check = new DatabaseSync(sqlite.sqliteDatabasePath(root));
      const remaining = check.prepare('SELECT name FROM sqlite_master WHERE type = ? AND name = ?').get('table', table);
      check.close();
      assert.equal(remaining, undefined, `${table} must remain missing`);
      assert.deepEqual(await readFile(sqlite.sqliteDatabasePath(root)), databaseBefore);
      assert.deepEqual(await readFile(sqlite.sqliteMarkerPath(root)), markerBefore);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  }
});

test('database rollback validates every copied source digest before restoring or deleting', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'sanmao-db-rollback-digest-'));
  try {
    await writeFile(path.join(root, 'workspace.json'), JSON.stringify(workspace()));
    const result = await migration.migrateLegacyStorageToSqlite({ dataDir: root, providerConfigDir: root });
    const markerBefore = await readFile(sqlite.sqliteMarkerPath(root), 'utf8');
    const rollbackWorkspace = path.join(result.rollbackPath, 'data', 'workspace.json');
    await writeFile(rollbackWorkspace, JSON.stringify({ ...workspace(), clientId: 'tampered' }));
    await writeFile(path.join(root, 'workspace.json'), JSON.stringify({ ...workspace(), clientId: 'keep-current' }));

    await assert.rejects(() => migration.rollbackSqliteMigration(root), /回滚|摘要|校验/);
    assert.equal(await readFile(path.join(root, 'workspace.json'), 'utf8'), JSON.stringify({ ...workspace(), clientId: 'keep-current' }));
    assert.equal(await readFile(sqlite.sqliteMarkerPath(root), 'utf8'), markerBefore);
    assert.equal(sqlite.isSqliteActive(root), true);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('database rollback validates the complete tree, including recorded missing sources, before restoring', async () => {
  for (const tamper of ['remove-copied-source', 'remove-late-source', 'corrupt-late-source', 'remove-tree', 'add-previously-missing-source', 'add-unrecorded-file', 'add-unrecorded-directory', 'remove-journal', 'corrupt-journal', 'remove-manifest', 'tamper-manifest', 'old-marker']) {
    const root = await mkdtemp(path.join(os.tmpdir(), 'sanmao-db-rollback-tree-'));
    try {
      await writeFile(path.join(root, 'workspace.json'), JSON.stringify(workspace()));
      await writeFile(path.join(root, 'state.json'), '{"providers":[]}');
      const result = await migration.migrateLegacyStorageToSqlite({ dataDir: root, providerConfigDir: root });
      const rollbackWorkspace = path.join(result.rollbackPath, 'data', 'workspace.json');
      const journalPath = path.join(root, 'migrations', result.migrationId, 'journal.json');
      await writeFile(path.join(root, 'workspace.json'), JSON.stringify({ ...workspace(), clientId: 'keep-current' }));
      if (tamper === 'remove-copied-source') {
        await rm(rollbackWorkspace);
      } else if (tamper === 'remove-late-source') {
        await rm(path.join(result.rollbackPath, 'provider', 'state.json'));
      } else if (tamper === 'corrupt-late-source') {
        await writeFile(path.join(result.rollbackPath, 'provider', 'state.json'), '{"providers":[1]}');
      } else if (tamper === 'remove-tree') {
        await rm(result.rollbackPath, { recursive: true });
      } else if (tamper === 'add-previously-missing-source') {
        await writeFile(path.join(result.rollbackPath, 'data', 'agent-progress.json'), '[]');
      } else if (tamper === 'add-unrecorded-file') {
        await writeFile(path.join(result.rollbackPath, 'extra.json'), '{}');
      } else if (tamper === 'add-unrecorded-directory') {
        await mkdir(path.join(result.rollbackPath, 'extra'));
      } else if (tamper === 'remove-journal') {
        await rm(journalPath);
      } else if (tamper === 'corrupt-journal') {
        await writeFile(journalPath, '{');
      } else if (tamper === 'old-marker') {
        const marker = JSON.parse(await readFile(sqlite.sqliteMarkerPath(root), 'utf8'));
        delete marker.rollbackManifestSha256;
        await writeFile(sqlite.sqliteMarkerPath(root), JSON.stringify(marker));
      } else {
        const journal = JSON.parse(await readFile(journalPath, 'utf8'));
        if (tamper === 'remove-manifest') delete journal.rollbackManifest;
        else journal.rollbackManifest = [];
        await writeFile(journalPath, JSON.stringify(journal));
      }

      const markerBefore = await readFile(sqlite.sqliteMarkerPath(root));
      const databaseBefore = await readFile(sqlite.sqliteDatabasePath(root));
      await assert.rejects(() => migration.rollbackSqliteMigration(root), /回滚|源|完整|校验/);
      assert.equal(await readFile(path.join(root, 'workspace.json'), 'utf8'), JSON.stringify({ ...workspace(), clientId: 'keep-current' }));
      assert.deepEqual(await readFile(sqlite.sqliteMarkerPath(root)), markerBefore);
      assert.deepEqual(await readFile(sqlite.sqliteDatabasePath(root)), databaseBefore);
      assert.equal(sqlite.isSqliteActive(root), true);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  }
});

test('migration records source presence and digests and can roll back an explicitly empty source set', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'sanmao-db-empty-sources-'));
  try {
    const result = await migration.migrateLegacyStorageToSqlite({ dataDir: root, providerConfigDir: root });
    const journal = JSON.parse(await readFile(path.join(root, 'migrations', result.migrationId, 'journal.json'), 'utf8'));
    const marker = sqlite.readSqliteMarker(root);
    assert.ok(journal.rollbackManifest.length > 0);
    assert.equal(journal.rollbackManifest.every((item) => item.sourceStatus === 'missing' && item.sha256 === null && path.isAbsolute(item.sourcePath)), true);
    assert.equal(marker.rollbackManifestSha256, createHash('sha256').update(JSON.stringify(journal.rollbackManifest)).digest('hex'));
    await migration.rollbackSqliteMigration(root);
    assert.equal(sqlite.isSqliteActive(root), false);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('backup restore closes rollback window and preserves restored SQLite data', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'sanmao-db-backup-restore-window-'));
  const previousDataDir = process.env.SANMAO_DATA_DIR;
  const previousProviderDir = process.env.SANMAO_PROVIDER_CONFIG_DIR;
  const previousImageStorage = process.env.SANMAO_IMAGE_STORAGE_PATH;
  const previousVideoStorage = process.env.SANMAO_VIDEO_STORAGE_PATH;
  const previousAudioStorage = process.env.SANMAO_AUDIO_STORAGE_PATH;
  const previousMediaRoot = process.env.SANMAO_MEDIA_ROOT;
  const previousSnapshotMinFree = process.env.SANMAO_SNAPSHOT_MIN_FREE_BYTES;
  process.env.SANMAO_DATA_DIR = root;
  process.env.SANMAO_PROVIDER_CONFIG_DIR = root;
  process.env.SANMAO_IMAGE_STORAGE_PATH = path.join(root, 'images');
  process.env.SANMAO_VIDEO_STORAGE_PATH = path.join(root, 'videos');
  process.env.SANMAO_AUDIO_STORAGE_PATH = path.join(root, 'audio');
  process.env.SANMAO_MEDIA_ROOT = path.join(root, 'media-root');
  process.env.SANMAO_SNAPSHOT_MIN_FREE_BYTES = '0';
  try {
    await writeFile(path.join(root, 'workspace.json'), JSON.stringify({ ...workspace(), clientId: 'before' }));
    await migration.migrateLegacyStorageToSqlite({ dataDir: root, providerConfigDir: root, now: () => '2026-01-01T00:00:00.000Z' });
    const baseLoad = createTsRequire(process.cwd());
    const isolatedMediaPaths = { ...baseLoad('./lib/media-paths'), knownMediaRoots: () => [] };
    const mediaPathsModule = path.resolve(process.cwd(), 'lib/media-paths');
    const backup = createTsRequire(process.cwd(), {
      '@/lib/media-paths': isolatedMediaPaths,
      [mediaPathsModule]: isolatedMediaPaths,
    })('./lib/backup-application-service');
    const restoredWorkspace = { ...workspace(), clientId: 'restored' };
    const exported = await backup.createBackupExport({ workspace: restoredWorkspace }, 'test-password', 'content');
    await backup.restoreBackupArchive(exported.encrypted, 'test-password');
    await assert.rejects(() => migration.rollbackSqliteMigration(root), /普通 rollback 已拒绝/);
    assert.equal(sqlite.readSqliteRecord('workspace', 'primary', root).clientId, 'restored');
  } finally {
    if (previousDataDir === undefined) delete process.env.SANMAO_DATA_DIR;
    else process.env.SANMAO_DATA_DIR = previousDataDir;
    if (previousProviderDir === undefined) delete process.env.SANMAO_PROVIDER_CONFIG_DIR;
    else process.env.SANMAO_PROVIDER_CONFIG_DIR = previousProviderDir;
    if (previousImageStorage === undefined) delete process.env.SANMAO_IMAGE_STORAGE_PATH;
    else process.env.SANMAO_IMAGE_STORAGE_PATH = previousImageStorage;
    if (previousVideoStorage === undefined) delete process.env.SANMAO_VIDEO_STORAGE_PATH;
    else process.env.SANMAO_VIDEO_STORAGE_PATH = previousVideoStorage;
    if (previousAudioStorage === undefined) delete process.env.SANMAO_AUDIO_STORAGE_PATH;
    else process.env.SANMAO_AUDIO_STORAGE_PATH = previousAudioStorage;
    if (previousMediaRoot === undefined) delete process.env.SANMAO_MEDIA_ROOT;
    else process.env.SANMAO_MEDIA_ROOT = previousMediaRoot;
    if (previousSnapshotMinFree === undefined) delete process.env.SANMAO_SNAPSHOT_MIN_FREE_BYTES;
    else process.env.SANMAO_SNAPSHOT_MIN_FREE_BYTES = previousSnapshotMinFree;
    await rm(root, { recursive: true, force: true });
  }
});

test('migration command drains runtime and reports restart-required cutover', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'sanmao-db-command-'));
  await writeFile(path.join(root, 'workspace.json'), JSON.stringify(workspace()));
  try {
    const { stdout } = await execFileAsync(process.execPath, ['scripts/migrate-database.mjs'], {
      cwd: process.cwd(),
      env: { ...process.env, SANMAO_DATA_DIR: root, SANMAO_PROVIDER_CONFIG_DIR: root },
    });
    const result = JSON.parse(stdout);
    assert.equal(result.restartRequired, true);
    assert.equal(JSON.parse(await readFile(path.join(root, 'runtime-draining.json'), 'utf8')).operationId.startsWith('database-migration-'), true);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

