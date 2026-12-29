import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, readdir, utimes, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createTsRequire } from './ts-require.mjs';

// 回收站目录在模块加载时由 SANMAO_DATA_DIR 决定，必须先设好环境再实例化模块。
const tmp = await mkdtemp(path.join(os.tmpdir(), 'sanmao-media-trash-'));
const dataDir = path.join(tmp, 'data');
process.env.SANMAO_DATA_DIR = dataDir;

const requireTs = createTsRequire(new URL('../lib', import.meta.url).pathname);
const logs = requireTs('./generation-log');

test('删除视频先移入回收站，超过保留期才清理', async () => {
  const mediaDir = path.join(tmp, 'videos');
  await mkdir(mediaDir, { recursive: true });
  const file = path.join(mediaDir, 'clip.mp4');
  await writeFile(file, 'video-bytes');
  const old = new Date(Date.now() - 30 * 86400000);
  await utimes(file, old, old);

  await logs.moveMediaToTrash(file, 'videos');
  const trashDir = path.join(dataDir, 'trash', 'videos');
  const trashed = await readdir(trashDir);
  assert.equal(trashed.length, 1);
  assert.equal(await readFile(path.join(trashDir, trashed[0]), 'utf8'), 'video-bytes');

  await logs.purgeExpiredMediaTrash();
  assert.equal((await readdir(trashDir)).length, 1, '未过期时必须保留');

  const expired = new Date(Date.now() - 8 * 24 * 60 * 60 * 1000);
  await utimes(path.join(trashDir, trashed[0]), expired, expired);
  await logs.purgeExpiredMediaTrash();
  assert.equal((await readdir(trashDir)).length, 0, '超过保留期后必须清理');
});

test('deleting a task leaves workspace media in place, including timeline URLs and portable keys', async () => {
  const workspace = { canvas: { documents: { a: { nodes: [
    { data: { videoEditor: { clips: [{ url: '/api/storage/video?name=keep.mp4' }] } } },
    { data: { storageKey: 'audio/keep.wav' } },
    { data: { layerSet: { layers: [{ url: '/api/storage/file?name=keep.avif' }] } } },
  ] } } } };
  const media = createTsRequire(process.cwd(), {
    './repositories/server-workspace-repository': { serverWorkspaceRepository: { read: async () => workspace } },
  })('./lib/generation-log');
  for (const [kind, name] of [['videos', 'keep.mp4'], ['audio', 'keep.wav'], ['images', 'keep.avif']]) {
    const file = path.join(tmp, name);
    await writeFile(file, kind);
    assert.equal(await media.moveMediaToTrash(file, kind), false);
    assert.equal(await readFile(file, 'utf8'), kind);
  }
});

test('a late canvas sync protects an expired trash copy from permanent deletion', async () => {
  let workspace = null;
  const media = createTsRequire(process.cwd(), {
    './repositories/server-workspace-repository': { serverWorkspaceRepository: { read: async () => workspace } },
  })('./lib/generation-log');
  const file = path.join(tmp, 'late.mp4');
  await writeFile(file, 'original');
  await media.moveMediaToTrash(file, 'videos');
  const dir = path.join(dataDir, 'trash', 'videos');
  const entry = (await readdir(dir)).find((name) => name.endsWith('-late.mp4'));
  const old = new Date(Date.now() - 9 * 86400000);
  await utimes(path.join(dir, entry), old, old);
  workspace = { canvas: { documents: { a: { nodes: [{ data: { url: '/api/storage/video?name=late.mp4' } }] } } } };
  await media.purgeExpiredMediaTrash();
  assert.equal(await readFile(path.join(dir, entry), 'utf8'), 'original');
});
