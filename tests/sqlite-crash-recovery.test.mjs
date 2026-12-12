import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { promisify } from 'node:util';
import { createTsRequire } from './ts-require.mjs';

const sqlite = createTsRequire(process.cwd())('./lib/database/sqlite');
const execFileAsync = promisify(execFile);
const committed = { revision: 'committed' };

async function activeFixture(t) {
  const root = await mkdtemp(path.join(os.tmpdir(), 'sanmao-sqlite-crash-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const file = sqlite.sqliteDatabasePath(root);
  const db = sqlite.openSqliteDatabase(file);
  try {
    const insert = db.prepare('INSERT INTO sanmao_meta(key, value) VALUES (?, ?)');
    insert.run('schemaVersion', String(sqlite.SQLITE_SCHEMA_VERSION));
    insert.run('canonical', 'sqlite');
    insert.run('postCutoverWrites', '0');
    db.prepare('INSERT INTO sanmao_records(domain, record_key, value, updated_at) VALUES (?, ?, ?, ?)')
      .run('crash-recovery', 'primary', JSON.stringify(committed), '2026-12-12T00:00:00.000Z');
  } finally { db.close(); }
  await writeFile(sqlite.sqliteMarkerPath(root), JSON.stringify({
    format: 'sanmao-sqlite-database', version: 1, schemaVersion: sqlite.SQLITE_SCHEMA_VERSION,
    migrationId: 'crash-recovery-fixture', activatedAt: '2026-12-12T00:00:00.000Z',
    databasePath: file, rollbackPath: path.join(root, 'rollback'), legacyRoots: [root, root],
  }));
  return { root, file };
}

test('startup recovers a hot journal and preserves committed data after an interrupted transaction', async (t) => {
  const { root, file } = await activeFixture(t);
  const markerBefore = await readFile(sqlite.sqliteMarkerPath(root));
  await execFileAsync(process.execPath, ['-e', `
    const { DatabaseSync } = require('node:sqlite');
    const db = new DatabaseSync(process.argv[1]);
    db.exec('PRAGMA journal_mode = DELETE; PRAGMA synchronous = FULL; PRAGMA cache_size = 4; BEGIN IMMEDIATE');
    db.prepare("UPDATE sanmao_meta SET value = '1' WHERE key = 'postCutoverWrites'").run();
    db.prepare('UPDATE sanmao_records SET value = ? WHERE domain = ? AND record_key = ?')
      .run(JSON.stringify({ revision: 'uncommitted', padding: 'x'.repeat(1024 * 1024) }), 'crash-recovery', 'primary');
    // Exit without committing or closing: spilled pages require journal recovery.
    process.exit(0);
  `, file], { timeout: 10000 });

  assert.ok((await stat(`${file}-journal`)).size > 0);
  const readOnly = new DatabaseSync(file, { readOnly: true });
  try {
    assert.throws(() => readOnly.prepare('SELECT name FROM sqlite_master').all(), /readonly/i);
  } finally { readOnly.close(); }

  assert.equal(sqlite.isSqliteActive(root), true);
  assert.deepEqual(sqlite.readSqliteRecord('crash-recovery', 'primary', root), committed);
  assert.equal(sqlite.sqlitePostCutoverWrites(root), 0);
  assert.deepEqual(await readFile(sqlite.sqliteMarkerPath(root)), markerBefore);
  assert.equal(sqlite.withSqliteDatabase((db) => db.prepare('PRAGMA integrity_check').get().integrity_check, root), 'ok');

  const next = { revision: 'after-recovery' };
  sqlite.writeSqliteRecord('crash-recovery', 'primary', next, root);
  assert.deepEqual(sqlite.readSqliteRecord('crash-recovery', 'primary', root), next);
  assert.equal(sqlite.sqlitePostCutoverWrites(root), 1);
});

test('startup refuses missing core tables without recreating them', async (t) => {
  for (const table of ['sanmao_meta', 'sanmao_records', 'sanmao_media_files']) {
    await t.test(table, async (t) => {
      const { root, file } = await activeFixture(t);
      const db = new DatabaseSync(file);
      try { db.exec(`DROP TABLE ${table}`); } finally { db.close(); }
      const databaseBefore = await readFile(file);
      const markerBefore = await readFile(sqlite.sqliteMarkerPath(root));

      assert.throws(() => sqlite.isSqliteActive(root), /结构损坏|核心表缺失/);
      assert.throws(() => sqlite.readSqliteRecord('crash-recovery', 'primary', root));
      assert.throws(() => sqlite.openSqliteDatabase(file), /核心表缺失/);
      const check = new DatabaseSync(file, { readOnly: true });
      try {
        assert.equal(check.prepare('SELECT name FROM sqlite_master WHERE type = ? AND name = ?').get('table', table), undefined);
      } finally { check.close(); }
      assert.deepEqual(await readFile(file), databaseBefore);
      assert.deepEqual(await readFile(sqlite.sqliteMarkerPath(root)), markerBefore);
    });
  }
});

test('startup refuses incomplete authority metadata without repairing it', async (t) => {
  for (const key of ['schemaVersion', 'canonical']) {
    await t.test(key, async (t) => {
      const { root, file } = await activeFixture(t);
      const db = new DatabaseSync(file);
      try { db.prepare('DELETE FROM sanmao_meta WHERE key = ?').run(key); } finally { db.close(); }
      const databaseBefore = await readFile(file);
      assert.throws(() => sqlite.isSqliteActive(root), /元数据缺失或版本不兼容/);
      assert.deepEqual(await readFile(file), databaseBefore);
    });
  }
});

test('startup refuses a missing active database without creating an empty replacement', async (t) => {
  const { root, file } = await activeFixture(t);
  const markerBefore = await readFile(sqlite.sqliteMarkerPath(root));
  await rm(file);
  assert.throws(() => sqlite.isSqliteActive(root), /数据库文件缺失/);
  await assert.rejects(stat(file), { code: 'ENOENT' });
  assert.deepEqual(await readFile(sqlite.sqliteMarkerPath(root)), markerBefore);
});
