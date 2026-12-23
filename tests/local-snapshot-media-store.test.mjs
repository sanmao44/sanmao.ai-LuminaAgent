import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, stat, utimes, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createTsRequire } from './ts-require.mjs';

const tmp = await mkdtemp(path.join(os.tmpdir(), 'sanmao-media-store-lock-'));
const storeRoot = path.join(tmp, 'snapshots');
const lib = new URL('../lib', import.meta.url).pathname;
const firstStore = createTsRequire(lib)('./local-snapshot-media-store');
const secondStore = createTsRequire(lib)('./local-snapshot-media-store');
test.after(() => rm(tmp, { recursive: true, force: true }));

test('snapshot media maintenance is serialized across independent module instances', async () => {
  let release;
  let enteredFirst;
  const firstEntered = new Promise((resolve) => { enteredFirst = resolve; });
  const gate = new Promise((resolve) => { release = resolve; });
  const order = [];
  const first = firstStore.withSnapshotMediaStoreLock(storeRoot, async () => {
    order.push('first-enter');
    enteredFirst();
    await gate;
    order.push('first-exit');
  });
  await firstEntered;
  let enteredSecond = false;
  const second = secondStore.withSnapshotMediaStoreLock(storeRoot, async () => {
    enteredSecond = true;
    order.push('second-enter');
  });
  await new Promise((resolve) => setTimeout(resolve, 50));
  assert.equal(enteredSecond, false);
  release();
  await Promise.all([first, second]);
  assert.deepEqual(order, ['first-enter', 'first-exit', 'second-enter']);
  await assert.rejects(stat(path.join(storeRoot, '.media-store.lock')), { code: 'ENOENT' });
});

test('snapshot media lock enters one uncontended operation and removes its lock file', async () => {
  let calls = 0;
  const result = await firstStore.withSnapshotMediaStoreLock(storeRoot, async () => { calls += 1; return 'ok'; });
  assert.equal(result, 'ok');
  assert.equal(calls, 1);
  await assert.rejects(stat(path.join(storeRoot, '.media-store.lock')), { code: 'ENOENT' });
});

test('snapshot media lock is released after a failed operation', async () => {
  await assert.rejects(firstStore.withSnapshotMediaStoreLock(storeRoot, async () => { throw new Error('injected'); }), /injected/);
  await assert.rejects(stat(path.join(storeRoot, '.media-store.lock')), { code: 'ENOENT' });
});

test('dead stale snapshot media lock is retired before a new operation', async () => {
  await mkdir(storeRoot, { recursive: true });
  const lockPath = path.join(storeRoot, '.media-store.lock');
  await writeFile(lockPath, JSON.stringify({ pid: 2_000_000_000, token: 'stale', startedAt: 1 }));
  const old = new Date(Date.now() - 10 * 60 * 1000);
  await utimes(lockPath, old, old);
  let entered = false;
  await firstStore.withSnapshotMediaStoreLock(storeRoot, async () => { entered = true; });
  assert.equal(entered, true);
  await assert.rejects(stat(lockPath), { code: 'ENOENT' });
  const names = await (await import('node:fs/promises')).readdir(storeRoot);
  assert.equal(names.some((name) => name.startsWith('.media-store.lock.stale-')), false);
});
