import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createTsRequire } from './ts-require.mjs';

// 媒体目录在模块加载时读取环境变量，必须先准备好临时目录再实例化模块。
const tmp = await mkdtemp(path.join(os.tmpdir(), 'sanmao-snapshot-media-'));
const originalCwd = process.cwd();
process.chdir(tmp);
const homeDir = path.join(tmp, 'home');
const originalHomedir = os.homedir;
os.homedir = () => homeDir;
const dataDir = path.join(tmp, 'data');
const mediaRoot = path.join(tmp, 'media');
process.env.SANMAO_DATA_DIR = dataDir;
process.env.SANMAO_MEDIA_ROOT = mediaRoot;
process.env.SANMAO_MASTER_KEY = 'a'.repeat(64);

const requireTs = createTsRequire(new URL('../lib', import.meta.url).pathname);
const snapshots = requireTs('./local-snapshots');
const archive = requireTs('./backup-archive');
const crypto = requireTs('./backup-crypto');

test.after(async () => {
  process.chdir(originalCwd);
  os.homedir = originalHomedir;
  await rm(tmp, { recursive: true, force: true });
});

const image = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFAAH/q842iQAAAABJRU5ErkJggg==', 'base64');
const video = Buffer.alloc(4096, 3);
const audio = Buffer.alloc(2048, 5);
const gif = Buffer.from('GIF89a-test-image');
const bmp = Buffer.from('BM-test-image');
const svg = Buffer.from('<svg xmlns=\"http://www.w3.org/2000/svg\"><rect/></svg>');
const mediaFiles = [
  ['images', 'sample.png', image],
  ['images', 'sample.gif', gif],
  ['images', 'sample.bmp', bmp],
  ['images', 'sample.svg', svg],
  ['videos', 'sample.mp4', video],
  ['videos', 'shared.mp4', image],
  ['audio', 'sample.mp3', audio],
];

for (const [folder, name, data] of mediaFiles) {
  await mkdir(path.join(mediaRoot, folder), { recursive: true });
  await writeFile(path.join(mediaRoot, folder, name), data);
}

test('v2 快照将媒体独立加密去重，并包含 GIF、BMP、SVG', async () => {
  const snapshot = await snapshots.createLocalSnapshot('test');
  assert.equal(snapshot.imageCount, 4);
  assert.equal(snapshot.videoCount, 2);
  assert.equal(snapshot.audioCount, 1);

  const raw = await readFile(snapshot.path);
  const entries = archive.extractBackupArchive(crypto.decryptBackupPayload(raw, process.env.SANMAO_MASTER_KEY));
  const manifest = JSON.parse(entries.find((entry) => entry.name === 'manifest.json').data.toString('utf8'));
  assert.equal(manifest.version, 2);
  assert.equal(manifest.schemaVersion, 2);
  assert.deepEqual(manifest.canonical, { workspace: 'client/client.json' });
  assert.equal(entries.some((entry) => entry.name.startsWith('images/') || entry.name.startsWith('videos/') || entry.name.startsWith('audio/')), false);
  assert.deepEqual(manifest.media, { videos: 2, audio: 1, images: 4, skipped: 0 });
  assert.deepEqual(
    manifest.mediaFiles.map(({ name }) => name).sort(),
    ['audio/sample.mp3', 'images/sample.bmp', 'images/sample.gif', 'images/sample.png', 'images/sample.svg', 'videos/sample.mp4', 'videos/shared.mp4'],
  );
  const temp = await mkdtemp(path.join(tmp, 'restore-'));
  try {
    for (const ref of manifest.mediaFiles) {
      const output = path.join(temp, path.basename(ref.name));
      await crypto.decryptBackupFile(path.join(path.dirname(snapshot.path), ref.blob), output, process.env.SANMAO_MASTER_KEY);
      assert.deepEqual(await readFile(output), mediaFiles.find(([folder, name]) => ref.name === folder + '/' + name)[2]);
    }
  } finally { await rm(temp, { recursive: true, force: true }); }
});
test('媒体文件丢失后可以按快照恢复回来', async () => {
  for (const [folder, name] of mediaFiles) await rm(path.join(mediaRoot, folder, name), { force: true });
  const [snapshot] = await snapshots.listLocalSnapshots();

  const restored = await snapshots.restoreLocalSnapshot(snapshot.path, '');
  assert.equal(restored.restoredImages, 4);
  assert.equal(restored.restoredVideos, 2);
  assert.equal(restored.restoredAudio, 1);
  for (const [folder, name, data] of mediaFiles) {
    assert.deepEqual(await readFile(path.join(mediaRoot, folder, name)), data);
  }
});

test('任务队列与 MCP 配置一并进快照，并能随快照恢复', async () => {
  const videoTasks = [{ id: 'video-1', status: 'running' }];
  const mcpConfig = { version: 1, servers: [{ id: 'server-1' }] };
  await writeFile(path.join(dataDir, 'video-tasks.json'), JSON.stringify(videoTasks));
  await mkdir(path.join(dataDir, 'mcp'), { recursive: true });
  await writeFile(path.join(dataDir, 'mcp', 'servers.json'), JSON.stringify(mcpConfig));

  const snapshot = await snapshots.createLocalSnapshot('tasks');
  await rm(path.join(dataDir, 'video-tasks.json'), { force: true });
  await rm(path.join(dataDir, 'mcp'), { recursive: true, force: true });

  const restored = await snapshots.restoreLocalSnapshot(snapshot.path, '');
  assert.equal(restored.restoredTasks, snapshots.SNAPSHOT_DURABLE_FILES.length);
  assert.equal(restored.restoredMcpConfig, true);
  assert.deepEqual(JSON.parse(await readFile(path.join(dataDir, 'video-tasks.json'), 'utf8')), videoTasks);
  assert.deepEqual(JSON.parse(await readFile(path.join(dataDir, 'mcp', 'servers.json'), 'utf8')), mcpConfig);
});


test('损坏的媒体块只导致安全拒绝，不中断恢复进程或覆盖现有文件', async () => {
  const snapshot = await snapshots.createLocalSnapshot('corruption-test');
  const archiveEntries = archive.extractBackupArchive(crypto.decryptBackupPayload(await readFile(snapshot.path), process.env.SANMAO_MASTER_KEY));
  const manifest = JSON.parse(archiveEntries.find((entry) => entry.name === 'manifest.json').data.toString('utf8'));
  const ref = manifest.mediaFiles.find(({ name }) => name === 'images/sample.png');
  const blobPath = path.join(path.dirname(snapshot.path), ref.blob);
  const originalBlob = await readFile(blobPath);
  const existingImage = await readFile(path.join(mediaRoot, 'images/sample.png'));
  const before = await snapshots.listLocalSnapshots();
  try {
    const corrupted = Buffer.from(originalBlob);
    corrupted[corrupted.length - 1] ^= 1;
    await writeFile(blobPath, corrupted);
    await assert.rejects(snapshots.restoreLocalSnapshot(snapshot.path, ''), /认证|损坏|完整性|篡改|authentication|integrity/i);
    assert.deepEqual(await snapshots.listLocalSnapshots(), before, 'preflight should not publish a protection snapshot');
    assert.deepEqual(await readFile(path.join(mediaRoot, 'images/sample.png')), existingImage);
  } finally { await writeFile(blobPath, originalBlob); }
});

test('同一摘要的媒体引用大小不一致时，在读取 blob 前拒绝恢复', async () => {
  const state = Buffer.from(JSON.stringify({ schemaVersion: 2, providers: [], models: [], settings: { imageStoragePath: '' } }));
  const hash = 'a'.repeat(64);
  const manifest = {
    format: 'sanmao-ai-auto-snapshot', version: 2, schemaVersion: 2, canonical: { workspace: 'client/client.json' },
    media: { videos: 0, audio: 0, images: 2, skipped: 0 },
    mediaFiles: [
      { name: 'images/a.png', bytes: 1, sha256: hash, blob: 'media/' + hash + '.blob' },
      { name: 'images/b.png', bytes: 2, sha256: hash, blob: 'media/' + hash + '.blob' },
    ],
    files: [{ name: 'server/state.json', bytes: state.length, sha256: archive.sha256(state) }],
  };
  const archiveBytes = await archive.createBackupArchive([
    { name: 'manifest.json', data: Buffer.from(JSON.stringify(manifest)) },
    { name: 'server/state.json', data: state },
  ]);
  const snapshotDir = path.join(dataDir, 'backups', 'auto');
  await mkdir(snapshotDir, { recursive: true });
  const snapshotPath = path.join(snapshotDir, 'snapshot-v2-invalid-media-manifest.sanmao-snapshot');
  await writeFile(snapshotPath, crypto.encryptBackupPayload(archiveBytes, process.env.SANMAO_MASTER_KEY));
  await assert.rejects(snapshots.restoreLocalSnapshot(snapshotPath, ''), /相同快照媒体摘要的大小不一致/);
  await rm(snapshotPath, { force: true });
});
test('JSON 存储模式拒绝结构无效的任务快照且不覆盖当前数据', async () => {
  const base = await snapshots.createLocalSnapshot('invalid-task-validation-base');
  const encrypted = await readFile(base.path);
  const entries = archive.extractBackupArchive(crypto.decryptBackupPayload(encrypted, process.env.SANMAO_MASTER_KEY));
  const manifest = JSON.parse(entries.find((entry) => entry.name === 'manifest.json').data.toString('utf8'));
  const taskName = 'video-tasks.json';
  const taskEntryName = 'server/tasks/' + taskName;
  const invalidTask = Buffer.from('[{"id":42}]');
  manifest.files = manifest.files.filter((entry) => entry.name !== taskEntryName);
  manifest.files.push({ name: taskEntryName, bytes: invalidTask.length, sha256: archive.sha256(invalidTask) });
  const rewritten = [
    { name: 'manifest.json', data: Buffer.from(JSON.stringify(manifest)) },
    ...entries.filter((entry) => entry.name !== 'manifest.json' && entry.name !== taskEntryName),
    { name: taskEntryName, data: invalidTask },
  ];
  const forgedPayload = await archive.createBackupArchive(rewritten);
  const forgedPath = path.join(path.dirname(base.path), 'snapshot-v2-invalid-task-' + Date.now() + '.sanmao-snapshot');
  await writeFile(forgedPath, crypto.encryptBackupPayload(forgedPayload, process.env.SANMAO_MASTER_KEY));

  const currentTaskPath = path.join(dataDir, taskName);
  const existingTask = await readFile(currentTaskPath).catch((error) => error.code === 'ENOENT' ? null : Promise.reject(error));
  const sentinel = Buffer.from('[{"id":"preserve-current"}]');
  await writeFile(currentTaskPath, sentinel);
  try {
    await assert.rejects(() => snapshots.restoreLocalSnapshot(forgedPath, ''), /任务记录格式无效：video-tasks\.json#0/);
    assert.deepEqual(await readFile(currentTaskPath), sentinel);
  } finally {
    if (existingTask) await writeFile(currentTaskPath, existingTask);
    else await rm(currentTaskPath, { force: true });
  }
});

test('新快照明确记录空 task/MCP，恢复空状态而非保留恢复点之后的数据', async () => {
  const task = path.join(dataDir, 'video-tasks.json');
  const mcp = path.join(dataDir, 'mcp', 'servers.json');
  await rm(task, { force: true });
  await rm(mcp, { force: true });
  const snapshot = await snapshots.createLocalSnapshot('manual');
  await writeFile(task, JSON.stringify([{ id: 'later-task' }]));
  await mkdir(path.dirname(mcp), { recursive: true });
  await writeFile(mcp, JSON.stringify({ version: 1, servers: [{ id: 'later-server' }] }));
  await snapshots.restoreLocalSnapshot(snapshot.path, '');
  assert.deepEqual(JSON.parse(await readFile(task)), []);
  assert.deepEqual(JSON.parse(await readFile(mcp)), { version: 1, servers: [] });
});


test('统一媒体库设置将快照中的媒体恢复到分类目录', async () => {
  for (const [folder, name, data] of mediaFiles) {
    await mkdir(path.join(mediaRoot, folder), { recursive: true });
    await writeFile(path.join(mediaRoot, folder, name), data);
  }
  const snapshot = await snapshots.createLocalSnapshot('unified-media-restore');
  const restoredRoot = path.join(tmp, 'restored-media-library');
  for (const [folder, name] of mediaFiles) await rm(path.join(mediaRoot, folder, name), { force: true });

  try {
    const restored = await snapshots.restoreLocalSnapshot(snapshot.path, { mediaStoragePath: restoredRoot });
    assert.equal(restored.restoredImages, 4);
    assert.equal(restored.restoredVideos, 2);
    assert.equal(restored.restoredAudio, 1);
    for (const [folder, name, expected] of mediaFiles) {
      assert.deepEqual(await readFile(path.join(restoredRoot, folder, name)), expected);
    }
  } finally {
    await snapshots.restoreLocalSnapshot(snapshot.path, { mediaStoragePath: '' });
    await rm(restoredRoot, { recursive: true, force: true });
  }
});
