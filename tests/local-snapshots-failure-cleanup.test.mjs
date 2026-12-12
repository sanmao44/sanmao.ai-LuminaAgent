import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createTsRequire } from './ts-require.mjs';

const tmp = await mkdtemp(path.join(os.tmpdir(), 'sanmao-snapshot-create-failure-'));
const dataDir = path.join(tmp, 'data');
const mediaRoot = path.join(tmp, 'media');
process.env.SANMAO_DATA_DIR = dataDir;
process.env.SANMAO_MEDIA_ROOT = mediaRoot;
process.env.SANMAO_MASTER_KEY = 'c'.repeat(64);
process.env.SANMAO_SNAPSHOT_MIN_FREE_BYTES = '0';
const lib = new URL('../lib', import.meta.url).pathname;
const normal = createTsRequire(lib);
const archive = normal('./backup-archive');
const failingArchive = {
  ...archive,
  async *createBackupArchiveStream() { throw new Error('injected archive failure'); },
};
const failing = createTsRequire(lib, { './backup-archive': failingArchive })('./local-snapshots');
const mediaStore = normal('./local-snapshot-media-store');
test.after(() => rm(tmp, { recursive: true, force: true }));

test('archive creation failure removes newly published unreferenced media blobs', async () => {
  const imageDir = path.join(mediaRoot, 'images');
  await mkdir(imageDir, { recursive: true });
  await writeFile(path.join(imageDir, 'unique.png'), Buffer.alloc(8192, 29));
  const storeRoot = path.join(dataDir, 'backups', 'auto');
  await assert.rejects(failing.createLocalSnapshot('injected-failure'), /injected archive failure/);
  assert.deepEqual(await failing.listLocalSnapshots(), []);
  assert.deepEqual(await mediaStore.listSnapshotMediaBlobs(storeRoot), []);
  assert.equal((await readdir(storeRoot)).some((name) => name.endsWith('.tmp') || name.endsWith('.archive.tmp')), false);
});
