import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readdir, readFile, rm, utimes } from 'node:fs/promises';
import * as fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createTsRequire } from './ts-require.mjs';

async function fixture(t, { splitProvider = false, roots, fsOverrides, active = false, settings = {} } = {}) {
  const base = await mkdtemp(path.join(os.tmpdir(), 'sanmao-storage-usage-'));
  t.after(() => rm(base, { recursive: true, force: true }));
  const data = path.join(base, '.data');
  const provider = splitProvider ? path.join(base, 'provider') : data;
  const media = path.join(base, 'media');
  const actualRoots = roots ? roots({ data, provider, media }) : [media];
  let settingsReads = 0;
  const load = createTsRequire(process.cwd(), {
    './data-paths': { resolveLocalDataDir: () => data, resolveProviderConfigDir: () => provider },
    './image-storage': { getStorageRoots: (configured) => configured ? [configured, ...actualRoots] : actualRoots },
    './video-storage': { getVideoStorageRoots: (configured) => configured ? [configured, ...actualRoots] : actualRoots },
    './audio-storage': { getAudioStorageRoots: () => actualRoots },
    './database/sqlite': { isSqliteActive: () => active },
    './repositories/server-provider-config': { readAuthoritativeProviderSettings: () => { settingsReads++; return settings; } },
    ...(fsOverrides ? { 'node:fs/promises': { ...fs, ...fsOverrides({ data, provider, media }) } } : {}),
  });
  const { getStorageUsage } = load('./lib/storage-maintenance');
  async function file(relative, bytes, root = data) {
    const target = path.join(root, relative);
    await mkdir(path.dirname(target), { recursive: true });
    await writeFile(target, Buffer.alloc(bytes, 97));
    return target;
  }
  return { data, provider, media, file, getStorageUsage, get settingsReads() { return settingsReads; } };
}

function assertTotal(usage) {
  const categories = Object.values(usage).filter((item) => item && typeof item === 'object');
  assert.equal(usage.totalBytes, categories.reduce((sum, item) => sum + item.bytes, 0));
}

test('counts legacy profile, separate provider state, logs, database sidecars and media exactly once', async (t) => {
  const f = await fixture(t, { splitProvider: true, roots: ({ data, media }) => [data, path.join(data, 'artifacts'), media, path.join(media, 'nested'), media] });
  const entries = {
    'state.json': 2, 'workspace.json': 3, 'workspace-meta.json': 5, 'video-tasks.json': 7,
    'mcp/servers.json': 11, 'mcp/calls/call.jsonl': 13, 'mcp/tool/node_modules/file.js': 17,
    'sanmao.sqlite': 19, 'sanmao.sqlite-wal': 23, 'sanmao.sqlite-shm': 29,
    'generation-logs.jsonl': 31, 'generation-logs-123.jsonl': 37,
    'backups/auto/snapshot.sanmao-snapshot': 41, 'backups/auto/meta.json': 43,
    'trash/images/old.png': 47, 'artifacts/image.png': 53, 'artifacts/report.docx': 59,
    'images/legacy.png': 61, 'videos/movie.mp4': 67, 'audio/sound.wav': 71, 'browser/downloads/a.bin': 73,
  };
  for (const [name, bytes] of Object.entries(entries)) await f.file(name, bytes);
  await f.file('state.json', 79, f.provider);
  await f.file('master.key', 83, f.provider);
  await f.file('snapshot.key', 89, f.provider);
  await f.file('unrelated-workspace.json', 10000, f.provider);
  await f.file('nested/external.png', 89, f.media);
  await f.file('nested/external.avif', 103, f.media);
  await f.file('nested/external.mp4', 97, f.media);
  await f.file('nested/external.wav', 101, f.media);
  const usage = await f.getStorageUsage('', '');
  assert.equal(usage.state.bytes, 253);
  assert.equal(usage.workspace.bytes, 8);
  assert.equal(usage.tasks.bytes, 7);
  assert.equal(usage.mcp.bytes, 41);
  assert.equal(usage.database.bytes, 71);
  assert.deepEqual(usage.logs, { files: 2, bytes: 68 });
  assert.equal(usage.snapshots.bytes, 84);
  assert.equal(usage.trash.bytes, 47);
  assert.equal(usage.artifacts.bytes, 112);
  assert.equal(usage.images.bytes, 253);
  assert.equal(usage.videos.bytes, 164);
  assert.equal(usage.audio.bytes, 172);
  assert.equal(usage.other.bytes, 73);
  assert.equal(usage.totalBytes, Object.values(entries).reduce((a, b) => a + b, 0) + 79 + 83 + 89 + 89 + 97 + 101 + 103);
  assertTotal(usage);
  assert.equal(usage.partial, false);
  assert.equal(f.settingsReads, 0);
  assert.equal(JSON.stringify(usage).includes(f.data), false);
});

test('missing files and fresh profiles report zero without creating directories or activating SQLite', async (t) => {
  const f = await fixture(t);
  const usage = await f.getStorageUsage();
  assert.equal(usage.totalBytes, 0);
  assert.equal(usage.partial, false);
  assert.equal(f.settingsReads, 0);
  await assert.rejects(readdir(f.data), { code: 'ENOENT' });
  await assert.rejects(readdir(f.media), { code: 'ENOENT' });
});

test('same provider directory is not double counted and legacy settings are read without repair', async (t) => {
  const f = await fixture(t);
  const state = JSON.stringify({ settings: { imageStoragePath: path.join(f.media, 'custom') }, models: [] });
  await mkdir(f.data);
  await writeFile(path.join(f.data, 'state.json'), state);
  await f.file('master.key', 32);
  await f.file('custom/a.gif', 8, f.media);
  const usage = await f.getStorageUsage();
  assert.equal(usage.state.bytes, Buffer.byteLength(state) + 32);
  assert.equal(usage.images.bytes, 8);
  assert.equal(await readFile(path.join(f.data, 'state.json'), 'utf8'), state);
  assert.deepEqual((await readdir(f.data)).sort(), ['master.key', 'state.json']);
  assertTotal(usage);
});

test('active SQLite uses authoritative settings and counts main/WAL/SHM plus retained JSON physically', async (t) => {
  const f = await fixture(t, { active: true });
  for (const [name, bytes] of [['sanmao.sqlite', 50], ['sanmao.sqlite-wal', 15], ['sanmao.sqlite-shm', 10], ['workspace.json', 5]]) await f.file(name, bytes);
  const before = await readFile(path.join(f.data, 'sanmao.sqlite'));
  const usage = await f.getStorageUsage();
  assert.equal(f.settingsReads, 1);
  assert.equal(usage.database.bytes, 75);
  assert.equal(usage.workspace.bytes, 5);
  assert.equal(usage.totalBytes, 80);
  assert.deepEqual(await readFile(path.join(f.data, 'sanmao.sqlite')), before);
  await assert.rejects(readFile(path.join(f.data, 'database.json')), { code: 'ENOENT' });
});

test('unreadable directories and files produce a partial safe result and do not discard readable siblings', async (t) => {
  const f = await fixture(t, { fsOverrides: ({ data }) => ({
    readdir: async (root, ...args) => {
      if (root === path.join(data, 'mcp')) throw Object.assign(new Error('private path and contents'), { code: 'EACCES' });
      return fs.readdir(root, ...args);
    },
    lstat: async (file) => {
      if (file.endsWith('blocked.json')) throw Object.assign(new Error('secret error'), { code: 'EACCES' });
      return fs.lstat(file);
    },
  }) });
  await f.file('mcp/hidden.json', 100);
  await f.file('blocked.json', 200);
  await f.file('workspace.json', 17);
  const usage = await f.getStorageUsage('', '');
  assert.equal(usage.workspace.bytes, 17);
  assert.equal(usage.totalBytes, 17);
  assert.equal(usage.partial, true);
  assert.equal(usage.scanErrors, 2);
  assert.equal(JSON.stringify(usage).includes('secret'), false);
  assertTotal(usage);
});

test('invalid legacy state is neither rewritten nor renamed and statistics stay available', async (t) => {
  const f = await fixture(t);
  await mkdir(f.data);
  await writeFile(path.join(f.data, 'state.json'), 'invalid json');
  const usage = await f.getStorageUsage();
  assert.equal(usage.state.bytes, 12);
  assert.equal(usage.partial, true);
  assert.deepEqual(await readdir(f.data), ['state.json']);
  assert.equal(await readFile(path.join(f.data, 'state.json'), 'utf8'), 'invalid json');
});

test('real SQLite adapter reads an isolated activated fixture without altering database or activation marker', async (t) => {
  const base = await mkdtemp(path.join(os.tmpdir(), 'sanmao-storage-sqlite-fixture-'));
  const data = path.join(base, 'profile');
  const provider = path.join(base, 'provider');
  const customMedia = path.join(base, 'custom-media');
  await mkdir(data);
  await mkdir(provider);
  await mkdir(customMedia);
  await writeFile(path.join(customMedia, 'a.png'), Buffer.alloc(13));
  const paths = { resolveLocalDataDir: () => data, resolveProviderConfigDir: () => provider };
  const load = createTsRequire(process.cwd(), {
    './data-paths': paths, '../data-paths': paths,
    './image-storage': { getStorageRoots: (configured) => configured ? [configured] : [] },
    './video-storage': { getVideoStorageRoots: () => [] },
    './audio-storage': { getAudioStorageRoots: () => [] },
  });
  const adapter = load('./lib/database/sqlite');
  const db = adapter.openSqliteDatabase(path.join(data, 'sanmao.sqlite'));
  t.after(async () => { db.close(); await rm(base, { recursive: true, force: true }); });
  db.exec('PRAGMA journal_mode = WAL;');
  adapter.replaceSqliteDomain(db, 'provider-config', [{ key: 'primary', value: { settings: { imageStoragePath: customMedia } } }]);
  db.prepare("INSERT INTO sanmao_meta(key, value) VALUES ('schemaVersion', ?)").run(String(adapter.SQLITE_SCHEMA_VERSION));
  db.prepare("INSERT INTO sanmao_meta(key, value) VALUES ('canonical', 'sqlite')").run();
  const marker = JSON.stringify({ format: 'sanmao-sqlite-database', version: 1, schemaVersion: adapter.SQLITE_SCHEMA_VERSION, migrationId: 'isolated-test', activatedAt: '2026-01-01T00:00:00.000Z', databasePath: adapter.sqliteDatabasePath(data), rollbackPath: path.join(data, 'migrations', 'isolated-test', 'rollback'), legacyRoots: [data, provider] });
  await writeFile(path.join(data, 'database.json'), marker);
  const before = await readFile(path.join(data, 'sanmao.sqlite'));
  const usage = await load('./lib/storage-maintenance').getStorageUsage();
  assert.equal(usage.images.bytes, 13);
  assert.equal(usage.database.files, 4);
  const sizes = await Promise.all(['sanmao.sqlite', 'sanmao.sqlite-wal', 'sanmao.sqlite-shm', 'database.json'].map(async (name) => (await fs.stat(path.join(data, name))).size));
  assert.equal(usage.database.bytes, sizes.reduce((sum, bytes) => sum + bytes, 0));
  assert.equal(usage.partial, false);
  assert.equal(adapter.isSqliteActive(), true);
  assert.deepEqual(await readFile(path.join(data, 'sanmao.sqlite')), before);
  assert.equal(await readFile(path.join(data, 'database.json'), 'utf8'), marker);
  assert.equal(await readFile(path.join(customMedia, 'a.png')).then((b) => b.length), 13);
  assertTotal(usage);
});
