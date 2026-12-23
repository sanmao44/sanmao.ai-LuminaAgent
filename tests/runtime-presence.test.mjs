import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { buildLibModules } from './lib-build.mjs';

const { main } = await buildLibModules(['lib/runtime-presence'], 'runtime-presence');

test('presence counts distinct active browser devices and expires old heartbeats', async (t) => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'sanmao-runtime-presence-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const store = main.createRuntimePresenceStore(directory, 90_000);

  assert.equal(await store.count(100_000), 0);
  assert.equal(await store.touch('browser-device-0001', 100_000), true);
  assert.equal(await store.touch('browser-device-0001', 110_000), true);
  assert.equal(await store.touch('browser-device-0002', 109_000), true);
  assert.equal(await store.count(110_000), 2);
  assert.equal(await store.count(200_000), 1);
  assert.equal(await store.count(201_000), 0);
});

test('presence rejects malformed client identifiers', async (t) => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'sanmao-runtime-presence-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const store = main.createRuntimePresenceStore(directory);
  assert.equal(await store.touch('../outside'), false);
  assert.equal(await store.count(), 0);
});