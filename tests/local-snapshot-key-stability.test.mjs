import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createTsRequire } from './ts-require.mjs';

const root = await mkdtemp(path.join(os.tmpdir(), 'sanmao-snapshot-key-stability-'));
const originalCwd = process.cwd();
process.chdir(root);
const homeDir = path.join(root, 'home');
const originalHomedir = os.homedir;
os.homedir = () => homeDir;
const dataDir = path.join(root, 'data');
const providerDir = path.join(root, 'provider');
const mediaDir = path.join(root, 'media');
const envKeys = ['SANMAO_DATA_DIR', 'SANMAO_PROVIDER_CONFIG_DIR', 'SANMAO_MASTER_KEY', 'SANMAO_IMAGE_STORAGE_PATH', 'SANMAO_VIDEO_STORAGE_PATH', 'SANMAO_SNAPSHOT_MIN_FREE_BYTES'];
const previousEnv = new Map(envKeys.map((key) => [key, process.env[key]]));
process.env.SANMAO_DATA_DIR = dataDir;
process.env.SANMAO_PROVIDER_CONFIG_DIR = providerDir;
delete process.env.SANMAO_MASTER_KEY;
process.env.SANMAO_IMAGE_STORAGE_PATH = path.join(mediaDir, 'images');
process.env.SANMAO_VIDEO_STORAGE_PATH = path.join(mediaDir, 'videos');
process.env.SANMAO_SNAPSHOT_MIN_FREE_BYTES = '0';
await mkdir(providerDir, { recursive: true });
await mkdir(process.env.SANMAO_IMAGE_STORAGE_PATH, { recursive: true });
await mkdir(process.env.SANMAO_VIDEO_STORAGE_PATH, { recursive: true });
const oldMasterKey = 'a'.repeat(64);
const replacementMasterKey = 'b'.repeat(64);
await writeFile(path.join(providerDir, 'master.key'), oldMasterKey + '\n', { mode: 0o600 });
const load = createTsRequire(new URL('../lib', import.meta.url).pathname);
const snapshots = load('./local-snapshots');
const archive = load('./backup-archive');
const crypto = load('./backup-crypto');
test.after(async () => {
  process.chdir(originalCwd);
  os.homedir = originalHomedir;
  await rm(root, { recursive: true, force: true });
  for (const [key, value] of previousEnv) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
});

test('portable master-key rotation does not invalidate existing local snapshots or blob encryption', async () => {
  const imagePath = path.join(process.env.SANMAO_IMAGE_STORAGE_PATH, 'key-stability.png');
  const image = Buffer.from('snapshot media survives portable key rotation');
  await writeFile(imagePath, image);
  const first = await snapshots.createLocalSnapshot('before-key-rotation');

  const snapshotKeyPath = path.join(providerDir, 'snapshot.key');
  assert.equal((await readFile(snapshotKeyPath, 'utf8')).trim(), oldMasterKey);
  await writeFile(path.join(providerDir, 'master.key'), replacementMasterKey + '\n', { mode: 0o600 });
  const second = await snapshots.createLocalSnapshot('after-key-rotation');
  assert.notEqual(first.path, second.path, 'the changed master key is represented in a new snapshot');

  for (const snapshot of [first, second]) {
    const payload = crypto.decryptBackupPayload(await readFile(snapshot.path), oldMasterKey);
    const entries = archive.extractBackupArchive(payload);
    assert.ok(entries.some((entry) => entry.name === 'manifest.json'), 'the snapshot remains decryptable with its stable key');
  }
  assert.deepEqual((await readFile(imagePath)), image);
});

test('non-hex environment passphrases support repeated snapshots and restore with the original key', async (t) => {
  const profile = path.join(root, 'passphrase');
  const imageRoot = path.join(profile, 'images');
  const passphrase = 'snapshot passphrase with spaces and punctuation!';
  const env = {
    SANMAO_DATA_DIR: path.join(profile, 'data'),
    SANMAO_PROVIDER_CONFIG_DIR: path.join(profile, 'provider'),
    SANMAO_MASTER_KEY: passphrase,
    SANMAO_MEDIA_ROOT: path.join(profile, 'media'),
    SANMAO_IMAGE_STORAGE_PATH: imageRoot,
    SANMAO_VIDEO_STORAGE_PATH: path.join(profile, 'videos'),
    SANMAO_AUDIO_STORAGE_PATH: path.join(profile, 'audio'),
    SANMAO_SNAPSHOT_MIN_FREE_BYTES: '0',
  };
  const previous = new Map(Object.keys(env).map((key) => [key, process.env[key]]));
  t.after(() => {
    for (const [key, value] of previous) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });
  Object.assign(process.env, env);
  await mkdir(imageRoot, { recursive: true });
  const imagePath = path.join(imageRoot, 'passphrase.png');
  const firstImage = Buffer.from('first image encrypted with the original passphrase');
  const secondImage = Buffer.from('second image encrypted with the original passphrase');
  const freshLoad = () => createTsRequire(new URL('../lib', import.meta.url).pathname)('./local-snapshots');
  const localSnapshots = freshLoad();

  await writeFile(imagePath, firstImage);
  const first = await localSnapshots.createLocalSnapshot('passphrase-first');
  const snapshotKey = path.join(env.SANMAO_PROVIDER_CONFIG_DIR, 'snapshot.key');
  await assert.rejects(readFile(snapshotKey, 'utf8'), { code: 'ENOENT' }, 'external secrets must stay off disk');
  await writeFile(imagePath, secondImage);
  const second = await localSnapshots.createLocalSnapshot('passphrase-second');
  assert.notEqual(second.path, first.path);

  const reloadedSnapshots = freshLoad();
  for (const [snapshot, expectedImage] of [[first, firstImage], [second, secondImage]]) {
    const payload = crypto.decryptBackupPayload(await readFile(snapshot.path), passphrase);
    assert.ok(archive.extractBackupArchive(payload).some((entry) => entry.name === 'manifest.json'));
    await rm(imagePath);
    const restored = await reloadedSnapshots.restoreLocalSnapshot(snapshot.path, imageRoot);
    assert.equal(restored.restoredImages, 1);
    assert.deepEqual(await readFile(imagePath), expectedImage);
  }
  await assert.rejects(readFile(snapshotKey, 'utf8'), { code: 'ENOENT' }, 'external secrets must stay off disk');
});
