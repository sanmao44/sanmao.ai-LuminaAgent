import assert from 'node:assert/strict';
import * as fs from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createTsRequire } from './ts-require.mjs';

const fileName = 'video-tasks.json';
const createdAt = '2026-01-01T00:00:00.000Z';
const row = (id, status = 'running') => ({ id, idempotencyKey: id, createdAt, status, input: { count: 1 } });
async function fixture(t, sqlite = false, io = {}) {
  const root = await fs.mkdtemp(path.join(tmpdir(), 'sanmao-task-projection-'));
  t.after(() => fs.rm(root, { recursive: true, force: true, maxRetries: 5 }));
  const load = createTsRequire(process.cwd(), {
    'node:fs/promises': { ...fs, ...io },
    '../data-paths': { resolveLocalDataDir: () => root },
    './data-paths': { resolveLocalDataDir: () => root },
  });
  const file = path.join(root, fileName);
  await fs.writeFile(file, JSON.stringify([row('a', 'done'), row('b'), row('c', 'queued')]));
  if (sqlite) await load('./lib/database/migration').migrateLegacyStorageToSqlite({ dataDir: root, providerConfigDir: root });
  const create = () => load('./lib/repositories/task-repository').createTaskRepository({ fileName });
  return { root, file, create, repo: create(), db: load('./lib/database/sqlite') };
}

for (const storage of ['json', 'sqlite']) {
  test(`${storage}: selectors precede callbacks and pagination; returned rows and callbacks cannot poison later reads`, async t => {
    const { repo } = await fixture(t, storage === 'sqlite');
    const seen = [];
    const page = await repo.page({ statuses: ['queued', 'running'], ids: ['b', 'a', 'c', 'missing'], matches(task) {
      seen.push(task.id); task.input.count++; return true;
    }, compare: (a,b) => b.id.localeCompare(a.id), pageSize: 1, page: 999 });
    assert.deepEqual(seen, ['b', 'c']);
    assert.equal(page.total, 2);
    assert.equal(page.page, 2);
    assert.equal(page.tasks[0].id, 'b');
    assert.equal((await repo.page({ ids: [] })).total, 0);
    assert.equal((await repo.page({ statuses: [] })).total, 0);
    assert.equal((await repo.page({ pageSize: 1, page: 2 })).tasks[0].id, 'b');
    (await repo.list())[1].input.count = 10;
    (await repo.find('b')).input.count = 11;
    (await repo.findByIdempotencyKey('b')).input.count = 12;
    assert.equal((await repo.find('b')).input.count, 1);
  });
  test(`${storage}: guard, rollback, idempotency and competing writers preserve one authoritative task`, async t => {
    const { repo, create, file, db } = await fixture(t, storage === 'sqlite');
    const other = create();
    const before = await fs.stat(file, { bigint: true });
    assert.equal(await repo.updateIf('a', t => { t.input.count++; return null; }), null);
    assert.equal(await repo.updateIf('unknown', () => assert.fail('missing task must not invoke a guard')), null);
    assert.equal((await repo.insert({ ...row('new-id'), idempotencyKey: 'b' })).created, false);
    assert.equal((await fs.stat(file, { bigint: true })).ino, before.ino);
    if (storage === 'sqlite') assert.equal(db.sqlitePostCutoverWrites(), 0);
    await assert.rejects(repo.updateIf('b', () => { throw new Error('rejected'); }), /rejected/);
    const claim = store => store.updateIf('b', t => t.status === 'running' ? { id: 'invalid', status: 'done' } : null);
    const results = await Promise.all([claim(repo), claim(other)]);
    assert.deepEqual(results.filter(Boolean).map(t => t.id), ['b']);
    const inserts = await Promise.all([repo.insert(row('new')), other.insert(row('new'))]);
    assert.equal(inserts.filter(r => r.created).length, 1);
    await repo.mutate(records => { records[2].input.count++; });
    assert.equal((await other.find('b')).input.count, 2);
    assert.equal((await repo.remove('a')).input.count, 1);
    assert.deepEqual((await other.list(10)).map(t => t.id), ['new','b','c']);
    if (storage === 'sqlite') assert.equal(db.sqlitePostCutoverWrites(), 1);
  });
}

test('JSON: concurrent readers share parsing, same-size replacement with restored mtime invalidates, corruption never becomes a write base', async t => {
  let reads = 0;
  const { repo, file } = await fixture(t, false, { readFile: async (...args) => { reads++; return fs.readFile(...args); } });
  await Promise.all([repo.find('a'), repo.list(), repo.findByIdempotencyKey('b'), repo.page()]);
  assert.equal(reads, 1);
  const stamp = await fs.stat(file);
  const next = file + '.next';
  await fs.writeFile(next, (await fs.readFile(file, 'utf8')).replace('"count":1','"count":2'));
  await fs.utimes(next, stamp.atime, stamp.mtime);
  await fs.rename(next, file);
  assert.equal((await repo.find('a')).input.count, 2);
  await fs.writeFile(file, '[');
  await assert.rejects(repo.list(), SyntaxError);
  await assert.rejects(repo.updateIf('a', () => ({})), SyntaxError);
  assert.equal(await fs.readFile(file, 'utf8'), '[');
  await fs.unlink(file);
  assert.equal(await repo.find('a'), null);
});

test('SQLite: writers on distinct repository instances yield to an outstanding async transaction, never repeat a callback', async t => {
  const { repo, create, db, root } = await fixture(t, true);
  const other = create();
  const entered = Promise.withResolvers();
  const writer = repo.mutate(async tasks => {
    entered.resolve();
    await new Promise(resolve => setTimeout(resolve, 30));
    tasks[1].input.count++;
  });
  await entered.promise;
  let calls = 0;
  const update = other.updateIf('b', task => { calls++; return { input: { count: task.input.count + 1 } }; });
  await Promise.all([writer, update]);
  assert.equal(calls, 1);
  assert.equal((await repo.find('b')).input.count, 3);
  const marker = db.readSqliteMarker(root);
  await fs.writeFile(db.sqliteMarkerPath(root), JSON.stringify({ ...marker, migrationId: 'other' }));
  await assert.rejects(repo.find('b'), /changed/);
  await assert.rejects(other.updateIf('b', () => assert.fail('stale writer')), /changed/);
});

test('SQLite: legacy v1 images read without indexes and a single update preserves unrelated rows and ordering', async t => {
  const { repo, db } = await fixture(t, true);
  const domain = `task:${fileName}`;
  db.withSqliteDatabase(handle => {
    handle.exec('DROP INDEX IF EXISTS sanmao_task_status; DROP INDEX IF EXISTS sanmao_task_idempotency; DROP INDEX IF EXISTS sanmao_domain_order;');
    handle.prepare("UPDATE sanmao_records SET updated_at = 'original' WHERE domain = ?").run(domain);
  });
  assert.equal((await repo.page({ statuses: ['running'] })).total, 1);
  await repo.updateIf('b', () => ({ status: 'queued' }));
  const untouched = db.withSqliteDatabase(handle => handle.prepare("SELECT record_key AS id FROM sanmao_records WHERE domain = ? AND updated_at = 'original' ORDER BY sort_order DESC").all(domain));
  assert.deepEqual(untouched.map(t => t.id), ['a','c']);
  assert.deepEqual((await repo.page({ statuses: ['queued'] })).tasks.map(t => t.id), ['b','c']);
});

test('JSON: replacing the file during a read cannot publish stale rows; grant records bypass projections', async t => {
  let reads = 0;
  const { repo, file, root } = await fixture(t, false, { readFile: async (...args) => {
    const data = await fs.readFile(...args);
    if (++reads === 1) {
      await fs.writeFile(args[0] + '.replacement', JSON.stringify([row('new')]));
      await fs.rename(args[0] + '.replacement', args[0]);
    }
    return data;
  } });
  assert.equal((await repo.find('new')).id, 'new');
  assert.equal(await repo.find('a'), null);
  const load = createTsRequire(process.cwd(), {
    'node:fs/promises': { ...fs, readFile: (...args) => { reads++; return fs.readFile(...args); } },
    './data-paths': { resolveLocalDataDir: () => root }, '../data-paths': { resolveLocalDataDir: () => root },
  });
  const direct = load('./lib/repositories/task-repository').createTaskRepository({ fileName: path.basename(file), cacheReads: false });
  const before = reads;
  await direct.find('new'); await direct.find('new');
  assert.equal(reads - before, 2);
});

test('SQLite: exclusive lock during validation is retried without replaying the guard', async t => {
  const { repo, db, root } = await fixture(t, true);
  const holder = db.openSqliteDatabase(db.sqliteDatabasePath(root));
  holder.exec('BEGIN EXCLUSIVE');
  let calls = 0;
  const release = setTimeout(() => holder.exec('ROLLBACK'), 40);
  try {
    assert.equal((await repo.updateIf('a', () => { calls++; return { status: 'new' }; })).status, 'new');
    assert.equal(calls, 1);
  } finally { clearTimeout(release); holder.close(); }
});

test('JSON: repeated hot-row updates preserve canonical UTF-8 bytes, including after other writers and failed guards', async t => {
  const { repo, create, file } = await fixture(t);
  const other = create();
  const expected = [row('a'), row('b'), row('c')];
  expected[0].input.content = '测试\n  { "id":"b" }\n'.repeat(70_000);
  await fs.writeFile(file, JSON.stringify(expected));
  for (const i of [1, 0, 2]) {
    for (const content of ['中文与😀', 'second', '\n  {\n  }\n', 'end']) {
      const input = { ...expected[i].input, content: (i === 0 ? '猫'.repeat(360_000) : '') + content };
      const id = expected[i].id;
      expected[i].input = input;
      await repo.updateIf(id, () => ({ input }));
      assert.equal(await repo.updateIf(id, task => { task.input.content = 'not committed'; return null; }), null);
      assert.ok((await fs.readFile(file)).equals(Buffer.from(JSON.stringify(expected, null, 2) + '\n')));
    }
    await other.update('a', { status: 'changed-' + i });
    expected[0].status = 'changed-' + i;
    await repo.update(expected[i].id, { status: 'final-' + i });
    expected[i].status = 'final-' + i;
    assert.ok((await fs.readFile(file)).equals(Buffer.from(JSON.stringify(expected, null, 2) + '\n')));
  }
  await fs.writeFile(file, '[bad data');
  await assert.rejects(repo.updateIf('c', () => assert.fail('stale range')), SyntaxError);
  assert.equal(await fs.readFile(file, 'utf8'), '[bad data');
});
