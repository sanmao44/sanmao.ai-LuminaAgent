import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import * as fs from 'node:fs/promises';
import { copyFile, mkdir, mkdtemp, readFile, readdir, rm, stat, utimes, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createTsRequire } from './ts-require.mjs';

const limit = 300 * 1024;
const image = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64');
const imageName = (id) => `1797000000000-1713555e-31a0-4c96-9929-6b278555500${id}.png`;
const imageUrl = (name) => '/api/storage/file?name=' + name;
const canvasWorkspace = (urls) => JSON.stringify({
  canvas: { documents: { current: { nodes: urls.map((url) => ({ type: 'media', data: { kind: 'image', url } })) } } },
});

async function fixture(t, overrides = {}) {
  const tmp = await mkdtemp(path.join(os.tmpdir(), 'sanmao-snapshot-retention-'));
  const originalCwd = process.cwd();
  process.chdir(tmp);
  const homeDir = path.join(tmp, 'home');
  const originalHomedir = os.homedir;
  os.homedir = () => homeDir;
  const data = path.join(tmp, 'data');
  const media = path.join(tmp, 'media');
  const images = path.join(media, 'images');
  const password = 'b'.repeat(64);
  const env = {
    SANMAO_DATA_DIR: data, SANMAO_PROVIDER_CONFIG_DIR: data, SANMAO_MEDIA_ROOT: media,
    SANMAO_MASTER_KEY: password, SANMAO_SNAPSHOT_TOTAL_MAX_BYTES: String(limit), SANMAO_SNAPSHOT_MIN_FREE_BYTES: '0',
    SANMAO_IMAGE_STORAGE_PATH: images, SANMAO_VIDEO_STORAGE_PATH: path.join(media, 'videos'), SANMAO_AUDIO_STORAGE_PATH: path.join(media, 'audio'),
  };
  const previous = new Map(Object.keys(env).map((key) => [key, process.env[key]]));
  Object.assign(process.env, env);
  t.after(async () => {
    process.chdir(originalCwd);
    os.homedir = originalHomedir;
    for (const [key, value] of previous) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    await rm(tmp, { recursive: true, force: true });
  });
  const load = createTsRequire(new URL('..', import.meta.url).pathname, overrides);
  const snapshots = load('./lib/local-snapshots');
  const mediaStore = load('./lib/local-snapshot-media-store');
  const archive = load('./lib/backup-archive');
  const crypto = load('./lib/backup-crypto');
  await mkdir(images, { recursive: true });
  const snapshotDir = path.join(data, 'backups', 'auto');
  const writeMedia = async (name, size) => writeFile(path.join(images, name), randomBytes(size));
  const blobs = () => mediaStore.listSnapshotMediaBlobs(snapshotDir);
  const managedBytes = async () => [...await snapshots.listLocalSnapshots(), ...await blobs()].reduce((sum, item) => sum + item.bytes, 0);
  return { data, images, snapshots, writeMedia, snapshotDir, blobs, managedBytes, archive, crypto, password };
}

test('定时快照只从已有 v2 快照补回仍被当前画布引用且所有目录都找不到的原图', async (t) => {
  const { data, images, snapshots } = await fixture(t);
  const [upload, generated, unreferenced, remote, fallback, existing, traversal] = [
    'canvas-' + imageName(1), ...[2, 3, 4, 5, 6, 7].map(imageName),
  ];
  const names = [upload, generated, unreferenced, remote, fallback, existing, traversal, 'sample.png'];
  for (const name of names) await writeFile(path.join(images, name), image);
  await snapshots.createLocalSnapshot('scheduled');
  for (const name of names) await rm(path.join(images, name));
  await mkdir(path.join(data, 'images'), { recursive: true });
  await writeFile(path.join(data, 'images', fallback), image);
  await writeFile(path.join(images, existing), 'kept');
  const workspace = canvasWorkspace([
    imageUrl(upload), imageUrl(generated), imageUrl(fallback), imageUrl(existing), imageUrl('sample.png'),
    'https://external.invalid' + imageUrl(remote), imageUrl('..%2F' + traversal),
  ]);
  await writeFile(path.join(data, 'workspace.json'), workspace);
  await snapshots.createLocalSnapshot('manual');
  assert.deepEqual(await readdir(images), [existing]);
  const saved = await snapshots.createLocalSnapshot('scheduled');
  assert.equal(saved.imageCount, 4);
  assert.deepEqual((await readdir(images)).sort(), [existing, generated, upload].sort());
  assert.deepEqual(await readFile(path.join(images, upload)), image);
  assert.deepEqual(await readFile(path.join(images, generated)), image);
  assert.equal(await readFile(path.join(images, existing), 'utf8'), 'kept');
  assert.equal(await readFile(path.join(data, 'workspace.json'), 'utf8'), workspace);
  assert.equal((await snapshots.createLocalSnapshot('scheduled')).skipped, true);
});

test('损坏的加密图像块不会发布残缺图片或阻断定时快照', async (t) => {
  const { data, images, snapshots, blobs } = await fixture(t);
  const name = imageName(8);
  await writeFile(path.join(images, name), image);
  await snapshots.createLocalSnapshot('scheduled');
  await writeFile((await blobs())[0].path, 'damaged');
  await rm(path.join(images, name));
  await writeFile(path.join(data, 'workspace.json'), canvasWorkspace([imageUrl(name)]));
  const saved = await snapshots.createLocalSnapshot('scheduled');
  assert.equal(saved.skipped, false);
  assert.equal(saved.imageCount, 0);
  assert.deepEqual(await readdir(images), []);
});

test('自动补图遇到并发写入时保留新文件，目录临时不可用时保留旧快照供下次恢复', async (t) => {
  const racing = imageName(1);
  const busy = imageName(2);
  let blocked = true;
  const { data, images, snapshots } = await fixture(t, {
    'node:fs/promises': {
      ...fs,
      async link(file, target) {
        if (path.basename(target) === racing) await writeFile(target, 'winner', { flag: 'wx' });
        if (blocked && path.basename(target) === busy) throw Object.assign(new Error('busy'), { code: 'EBUSY' });
        return fs.link(file, target);
      },
    },
  });
  for (const name of [racing, busy]) await writeFile(path.join(images, name), image);
  const source = await snapshots.createLocalSnapshot('scheduled');
  for (const name of [racing, busy]) await rm(path.join(images, name));
  await writeFile(path.join(data, 'workspace.json'), canvasWorkspace([imageUrl(racing), imageUrl(busy)]));
  await snapshots.createLocalSnapshot('manual');
  await snapshots.createLocalSnapshot('manual');
  await snapshots.createLocalSnapshot('scheduled');
  assert.deepEqual(await readdir(images), [racing]);
  assert.equal(await readFile(path.join(images, racing), 'utf8'), 'winner');
  assert.ok((await snapshots.listLocalSnapshots()).some((item) => item.path === source.path));
  blocked = false;
  await snapshots.createLocalSnapshot('scheduled');
  assert.deepEqual(await readFile(path.join(images, busy)), image);
});

test('图片盘空间不足时保留原快照，空间恢复后只补图层引用', async (t) => {
  let full = true;
  const { data, images, snapshots } = await fixture(t, {
    'node:fs/promises': {
      ...fs,
      statfs: (directory) => full && path.basename(directory) === 'images' ? { bavail: 0, bsize: 1 } : fs.statfs(directory),
    },
  });
  const name = imageName(1);
  const ignored = imageName(2);
  for (const file of [name, ignored]) await writeFile(path.join(images, file), image);
  await snapshots.createLocalSnapshot('scheduled');
  for (const file of [name, ignored]) await rm(path.join(images, file));
  const nodes = [null, {}, { data: { prompt: imageUrl(ignored), layerSet: { layers: [{ url: imageUrl(name) }] } } }];
  await writeFile(path.join(data, 'workspace.json'), JSON.stringify({ canvas: { documents: { current: { nodes } } } }));
  assert.equal((await snapshots.createLocalSnapshot('scheduled')).imageCount, 0);
  assert.deepEqual(await readdir(images), []);
  full = false;
  assert.equal((await snapshots.createLocalSnapshot('scheduled')).imageCount, 1);
  assert.deepEqual(await readdir(images), [name]);
});

test('素材没有变化时不重复打包，变化后重新生成', async (t) => {
  const { snapshots, writeMedia } = await fixture(t);
  await writeMedia('a.png', 128 * 1024);
  const first = await snapshots.createLocalSnapshot('scheduled');
  assert.equal(first.skipped, false);
  const second = await snapshots.createLocalSnapshot('scheduled');
  assert.equal(second.skipped, true);
  assert.equal(second.path, first.path);

  await writeMedia('b.png', 128 * 1024);
  const third = await snapshots.createLocalSnapshot('scheduled');
  assert.equal(third.skipped, false);
  assert.notEqual(third.path, first.path);

  const old = new Date(Date.now() - 25 * 60 * 60 * 1000);
  await utimes(third.path, old, old);
  const older = new Date(Date.now() - 26 * 60 * 60 * 1000);
  await utimes(first.path, older, older);
  assert.equal((await snapshots.ensureLocalSnapshot()).path, third.path, 'a recent content check avoids rescanning every heartbeat');
  assert.equal((await snapshots.ensureLocalSnapshot()).path, third.path);
});

test('总量按快照归档和唯一媒体块计算，超过上限仅回收不再引用的旧块', async (t) => {
  const { snapshots, writeMedia, managedBytes, blobs } = await fixture(t);
  await writeMedia('current.png', 128 * 1024);
  const first = await snapshots.createLocalSnapshot('scheduled');
  await writeMedia('current.png', 128 * 1024);
  const second = await snapshots.createLocalSnapshot('scheduled');
  await writeMedia('current.png', 128 * 1024);
  const latest = await snapshots.createLocalSnapshot('scheduled');
  assert.deepEqual((await snapshots.listLocalSnapshots()).map((item) => item.path), [latest.path, second.path]);
  assert.equal((await blobs()).length, 2);
  assert.ok(await managedBytes() <= limit);
  await assert.rejects(stat(first.path), { code: 'ENOENT' });
});

test('自动快照保留配置和可容纳的媒体，超大手动快照不会替换已有恢复点', async (t) => {
  const { snapshots, writeMedia, data, managedBytes, archive, crypto, password } = await fixture(t);
  await writeMedia('small.png', 16 * 1024);
  const first = await snapshots.createLocalSnapshot('scheduled');
  await writeMedia('oversized.png', 400 * 1024);
  await writeFile(path.join(data, 'state.json'), JSON.stringify({ providers: [], models: [], settings: { marker: 'latest' } }));

  await assert.rejects(snapshots.createLocalSnapshot('manual'), /单份快照超过容量上限/);
  assert.deepEqual((await snapshots.listLocalSnapshots()).map((item) => item.path), [first.path]);
  const latest = await snapshots.createLocalSnapshot('scheduled');
  assert.equal(latest.skippedMediaCount, 1);
  assert.equal(latest.imageCount, 1);
  const entries = archive.extractBackupArchive(crypto.decryptBackupPayload(await readFile(latest.path), password));
  assert.equal(JSON.parse(entries.find((entry) => entry.name === 'server/state.json').data).settings.marker, 'latest');
  assert.ok(await managedBytes() <= limit);
  await writeMedia('oversized.png', 410 * 1024);
  assert.equal((await snapshots.createLocalSnapshot('scheduled')).path, latest.path, 'omitted content alone is not a new restore point');
});

test('恢复期间创建的安全快照和选中的快照均不会被字节上限裁掉', async (t) => {
  const { snapshots, images } = await fixture(t);
  const imagePath = path.join(images, 'restore-protection.png');
  const targetImage = randomBytes(180 * 1024);
  const liveImage = randomBytes(180 * 1024);
  await writeFile(imagePath, targetImage);
  const target = await snapshots.createLocalSnapshot('manual');
  await writeFile(imagePath, liveImage);
  await snapshots.restoreLocalSnapshot(target.path, images);
  const retained = await snapshots.listLocalSnapshots();
  assert.equal(retained.length, 2);
  assert.equal(retained[1].path, target.path);
  assert.deepEqual(await readFile(imagePath), targetImage);
  await snapshots.restoreLocalSnapshot(retained[0].path, images);
  assert.deepEqual(await readFile(imagePath), liveImage);
});

test('保留快照引用无法验证时跳过整个自动裁剪', async (t) => {
  const { snapshots, writeMedia, snapshotDir } = await fixture(t);
  const seed = await snapshots.createLocalSnapshot('manual');
  const copies = [];
  for (let index = 0; index < 8; index += 1) {
    const name = 'snapshot-v2-retention-copy-' + index + '.sanmao-snapshot';
    await copyFile(seed.path, path.join(snapshotDir, name));
    copies.push(name);
  }
  const corruptName = 'snapshot-unknown-format.sanmao-snapshot';
  const corruptPath = path.join(snapshotDir, corruptName);
  await writeFile(corruptPath, 'not-an-encrypted-snapshot');
  await utimes(corruptPath, new Date(0), new Date(0));
  await writeMedia('retention-preflight-trigger.png', 64 * 1024);
  await snapshots.createLocalSnapshot('manual');
  const names = new Set(await readdir(snapshotDir));
  assert.ok(names.has(corruptName));
  assert.ok(copies.every((name) => names.has(name)), '引用预检失败时不应开始数量裁剪');
  await writeMedia('retention-preflight-trigger.png', 265 * 1024);
  await assert.rejects(snapshots.createLocalSnapshot('manual'), /容量上限/);
  assert.deepEqual(new Set(await readdir(snapshotDir)), names);
});

test('已认证的旧版附件归档不会被新的三点滚动保留淘汰', async (t) => {
  const { snapshots, data, images, snapshotDir, archive, crypto, password } = await fixture(t);
  const legacyState = Buffer.from(JSON.stringify({ providers: [], models: [], settings: {} }));
  const legacyImage = Buffer.from('legacy standalone media');
  const body = [{ name: 'server/state.json', data: legacyState }, { name: 'images/legacy.png', data: legacyImage }];
  const manifest = { format: 'sanmao-ai-auto-snapshot', version: 1, files: body.map(({ name, data }) => ({ name, bytes: data.length, sha256: archive.sha256(data) })) };
  const legacyArchive = await archive.createBackupArchive([{ name: 'manifest.json', data: Buffer.from(JSON.stringify(manifest)) }, ...body]);
  await mkdir(snapshotDir, { recursive: true });
  const legacy = path.join(snapshotDir, 'snapshot-v2-misleading-legacy-name.sanmao-snapshot');
  await writeFile(legacy, crypto.encryptBackupPayload(legacyArchive, password));
  await utimes(legacy, new Date(0), new Date(0));
  const taskFile = path.join(data, 'video-tasks.json');
  for (let i = 0; i < 5; i += 1) {
    await writeFile(taskFile, JSON.stringify([{ id: `live-${i}` }]));
    await snapshots.createLocalSnapshot('scheduled');
  }
  assert.equal((await snapshots.listLocalSnapshots()).length, 4, 'three rolling points plus the prior legacy archive');
  await snapshots.restoreLocalSnapshot(legacy, images);
  assert.deepEqual(await readFile(path.join(images, 'legacy.png')), legacyImage);
  assert.deepEqual(JSON.parse(await readFile(taskFile)), [{ id: 'live-4' }], 'legacy missing tasks mean preserve current');
});
