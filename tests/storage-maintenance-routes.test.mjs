import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile, rm, utimes } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createTsRequire } from './ts-require.mjs';

function fixture({ trusted = true, enabled = true, purge, failUsage = false } = {}) {
  const calls = [];
  const load = createTsRequire(process.cwd(), {
    '@/lib/auth': { isTrustedAppRequest: () => trusted, isAdminRequest: () => trusted },
    '@/lib/local-lifecycle': {
      isLocalLifecycleEnabled: () => enabled,
      touchLocalSession: () => calls.push('touch'), releaseLocalSession: () => calls.push('close'),
    },
    '@/lib/local-snapshots': {
      ensureLocalSnapshot: async () => calls.push('ensure'),
      createLocalSnapshot: async () => calls.push('create'),
      listLocalSnapshots: async () => { calls.push('list'); return []; },
    },
    '@/lib/generation-log': { purgeExpiredMediaTrash: async () => { calls.push('purge'); await purge?.(); } },
    '@/lib/store': { getPublicState: async () => { throw new Error('GET must not normalize or repair state'); } },
    '@/lib/storage-maintenance': { getStorageUsage: async (...args) => {
      calls.push(['usage', ...args]);
      if (failUsage) throw new Error('private path/content');
      return { totalBytes: 12 };
    } },
  });
  return { calls, usage: load('./app/api/storage/usage/route'), snapshots: load('./app/api/storage/snapshots/route'), lifecycle: load('./app/api/lifecycle/route') };
}
const request = (body) => new Request('http://127.0.0.1:3210/api/lifecycle', { method: 'POST', body: JSON.stringify(body) });

test('usage GET only reads usage; snapshots GET only lists and both disable caching', async () => {
  const f = fixture();
  const usage = await f.usage.GET(new Request('http://127.0.0.1:3210/api/storage/usage'));
  const snapshots = await f.snapshots.GET(new Request('http://127.0.0.1:3210/api/storage/snapshots'));
  assert.equal(usage.status, 200);
  assert.deepEqual(await usage.json(), { usage: { totalBytes: 12 } });
  assert.deepEqual(await snapshots.json(), { snapshots: [] });
  assert.equal(usage.headers.get('cache-control'), 'no-store');
  assert.equal(snapshots.headers.get('cache-control'), 'no-store');
  assert.deepEqual(f.calls, [['usage'], 'list']);
});

test('only a trusted enabled heartbeat with a valid session invokes purge and snapshot scheduling', async () => {
  const f = fixture();
  assert.equal((await f.lifecycle.GET()).status, 200);
  assert.deepEqual(f.calls, []);
  assert.equal((await f.lifecycle.POST(request({ sessionId: 'session-123', event: 'heartbeat' }))).status, 204);
  assert.deepEqual(f.calls, ['touch', 'purge', 'ensure']);
  assert.equal((await f.lifecycle.POST(request({ sessionId: 'session-123', event: 'close' }))).status, 204);
  assert.deepEqual(f.calls, ['touch', 'purge', 'ensure', 'close']);
});

test('untrusted/disabled/invalid lifecycle requests never perform maintenance', async () => {
  for (const [options, body, status] of [
    [{ trusted: false }, { sessionId: 'session-123', event: 'heartbeat' }, 401],
    [{ enabled: false }, { sessionId: 'session-123', event: 'heartbeat' }, 404],
    [{}, { sessionId: 'short', event: 'heartbeat' }, 400],
    [{}, { sessionId: 'session-123', event: 'unknown' }, 400],
  ]) {
    const f = fixture(options);
    assert.equal((await f.lifecycle.POST(request(body))).status, status);
    assert.deepEqual(f.calls, []);
  }
  const f = fixture();
  assert.equal((await f.lifecycle.POST(new Request('http://127.0.0.1:3210', { method: 'POST', body: '{' }))).status, 400);
  assert.deepEqual(f.calls, []);
});

test('untrusted GET requests cannot read storage or snapshot inventories', async () => {
  const f = fixture({ trusted: false });
  assert.equal((await f.usage.GET(new Request('http://127.0.0.1'))).status, 401);
  assert.equal((await f.snapshots.GET(new Request('http://127.0.0.1'))).status, 401);
  assert.deepEqual(f.calls, []);
});

test('usage failure response does not expose filesystem paths or sensitive error bodies', async () => {
  const f = fixture({ failUsage: true });
  const response = await f.usage.GET(new Request('http://127.0.0.1'));
  assert.equal(response.status, 500);
  assert.deepEqual(await response.json(), { error: '读取存储统计失败' });
});

test('heartbeat keeps existing seven-day trash TTL and GET leaves expired trash untouched', async (t) => {
  const data = await mkdtemp(path.join(os.tmpdir(), 'sanmao-storage-heartbeat-'));
  t.after(() => rm(data, { recursive: true, force: true }));
  const load = createTsRequire(process.cwd(), { './data-paths': { resolveLocalDataDir: () => data } });
  const { purgeExpiredMediaTrash } = load('./lib/generation-log');
  const now = Date.now();
  for (const kind of ['images', 'videos', 'audio']) {
    const root = path.join(data, 'trash', kind);
    await mkdir(root, { recursive: true });
    for (const [name, age] of [['expired', 8], ['recent', 6]]) {
      const file = path.join(root, name);
      await writeFile(file, 'test');
      await utimes(file, new Date(now - age * 86400000), new Date(now - age * 86400000));
    }
  }
  const f = fixture({ purge: purgeExpiredMediaTrash });
  await f.usage.GET(new Request('http://127.0.0.1'));
  await f.snapshots.GET(new Request('http://127.0.0.1'));
  assert.equal(await readFile(path.join(data, 'trash/images/expired'), 'utf8'), 'test');
  assert.equal((await f.lifecycle.POST(request({ sessionId: 'session-123', event: 'heartbeat' }))).status, 204);
  for (const kind of ['images', 'videos', 'audio']) {
    await assert.rejects(readFile(path.join(data, 'trash', kind, 'expired')), { code: 'ENOENT' });
    assert.equal(await readFile(path.join(data, 'trash', kind, 'recent'), 'utf8'), 'test');
  }
});
