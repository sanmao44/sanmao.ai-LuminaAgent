import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { buildLibModules } from './lib-build.mjs';

const dataDir = await mkdtemp(path.join(os.tmpdir(), 'sanmao-media-data-'));
const mediaRoot = await mkdtemp(path.join(os.tmpdir(), 'sanmao-media-root-'));
// storage 模块在导入时读取 SANMAO_DATA_DIR，因此必须在加载前设定。
process.env.SANMAO_DATA_DIR = dataDir;
process.env.SANMAO_MEDIA_ROOT = mediaRoot;

const { main: mediaLibrary, load } = await buildLibModules(
  [
    'lib/data-paths',
    'lib/media-paths',
    'lib/media-file-storage',
    'lib/image-storage',
    'lib/video-aspect-normalizer',
    'lib/video-trim-service',
    'lib/video-storage',
    'lib/audio-storage',
    'lib/media-library',
  ],
  'media-library',
);
const mediaPaths = await load('media-paths');
const imageStorage = await load('image-storage');
const videoStorage = await load('video-storage');

test.after(async () => {
  delete process.env.SANMAO_MEDIA_ROOT;
  delete process.env.SANMAO_DATA_DIR;
  await rm(dataDir, { recursive: true, force: true });
  await rm(mediaRoot, { recursive: true, force: true });
});

async function writeMedia(folder, name, contents) {
  const target = path.join(dataDir, folder);
  await mkdir(target, { recursive: true });
  await writeFile(path.join(target, name), contents);
}

test('defaults the media root to the user-level library', () => {
  const previous = process.env.SANMAO_MEDIA_ROOT;
  delete process.env.SANMAO_MEDIA_ROOT;
  try {
    assert.equal(mediaPaths.resolveMediaRootDir(), path.join(os.homedir(), '.sanmao-ai', 'media'));
    assert.equal(mediaPaths.resolveMediaRootDir('C:/tmp/work', 'media'), path.resolve('C:/tmp/work', 'media'));
  } finally {
    process.env.SANMAO_MEDIA_ROOT = previous;
  }
});

test('an explicit media root does not import files from the default user library', () => {
  const defaultImages = path.join(os.homedir(), '.sanmao-ai', 'media', 'images');
  assert.equal(mediaLibrary.mediaSourceRoots('image').map((item) => path.resolve(item)).includes(path.resolve(defaultImages)), false);
});

test('keeps historical run directories reachable for every media kind', async () => {
  await writeMedia('images', 'legacy.png', 'image-bytes');
  await writeMedia('videos', 'legacy.mp4', 'video-bytes');
  await writeMedia('audio', 'legacy.mp3', 'audio-bytes');

  assert.ok(imageStorage.getStorageRoots('').map((item) => path.resolve(item)).includes(path.resolve(path.join(dataDir, 'images'))));
  assert.ok(videoStorage.getVideoStorageRoots('').map((item) => path.resolve(item)).includes(path.resolve(path.join(dataDir, 'videos'))));

  assert.equal(path.resolve(imageStorage.resolveStoredFileWithFallback('', 'legacy.png')), path.resolve(path.join(dataDir, 'images', 'legacy.png')));
  assert.equal(path.resolve(videoStorage.resolveStoredVideoFileWithFallback('', 'legacy.mp4')), path.resolve(path.join(dataDir, 'videos', 'legacy.mp4')));
});

test('merges legacy media into the fixed library without deleting sources', async () => {
  await writeMedia('images', 'keep.png', 'image-bytes');
  await writeMedia('videos', 'keep.mp4', 'video-bytes');
  await writeMedia('audio', 'keep.mp3', 'audio-bytes');
  await writeMedia('audio', 'keep.pcm', 'pcm-bytes');

  const summary = await mediaLibrary.runMediaLibraryMerge();
  assert.equal(summary.root, path.resolve(mediaRoot));
  assert.ok(summary.copied.image >= 1);
  assert.ok(summary.copied.video >= 1);
  assert.ok(summary.copied.audio >= 1);
  assert.ok(existsSync(path.join(mediaRoot, 'images', 'keep.png')));
  assert.ok(existsSync(path.join(mediaRoot, 'videos', 'keep.mp4')));
  assert.ok(existsSync(path.join(mediaRoot, 'audio', 'keep.mp3')));
  assert.ok(existsSync(path.join(mediaRoot, 'audio', 'keep.pcm')));
  assert.equal(await readFile(path.join(dataDir, 'videos', 'keep.mp4'), 'utf8'), 'video-bytes');
});

test('awaits migration and atomically repairs an interrupted prefix copy', async () => {
  const name = 'recovery-' + Date.now() + '.png';
  const complete = Buffer.from('complete-media-file-content');
  await writeMedia('images', name, complete);
  await mkdir(path.join(mediaRoot, 'images'), { recursive: true });
  await writeFile(path.join(mediaRoot, 'images', name), complete.subarray(0, 9));

  const summary = await mediaLibrary.ensureMediaLibrary();

  assert.equal(summary.repaired.image, 1);
  assert.deepEqual(await readFile(path.join(mediaRoot, 'images', name)), complete);
  assert.equal(existsSync(path.join(dataDir, 'images', name)), true);
  assert.equal((await readdir(path.join(mediaRoot, 'images'))).some((entry) => entry.endsWith('.tmp')), false);
});

test('does not replace an empty destination whose origin cannot be verified', async () => {
  const name = 'empty-target-' + Date.now() + '.mp4';
  await writeMedia('videos', name, Buffer.from('source-video-content'));
  await mkdir(path.join(mediaRoot, 'videos'), { recursive: true });
  await writeFile(path.join(mediaRoot, 'videos', name), Buffer.alloc(0));

  const summary = await mediaLibrary.runMediaLibraryMerge();

  assert.equal(summary.repaired.video, 0);
  assert.ok(summary.present.video >= 1);
  assert.equal((await readFile(path.join(mediaRoot, 'videos', name))).byteLength, 0);
  assert.deepEqual(await readFile(path.join(dataDir, 'videos', name)), Buffer.from('source-video-content'));
});

test('never overwrites an existing library file and reports it as present', async () => {
  await writeMedia('videos', 'duplicate.mp4', 'old-bytes');
  await mediaLibrary.runMediaLibraryMerge();
  assert.equal(await readFile(path.join(mediaRoot, 'videos', 'duplicate.mp4'), 'utf8'), 'old-bytes');

  await writeMedia('videos', 'duplicate.mp4', 'new-bytes');
  const summary = await mediaLibrary.runMediaLibraryMerge();
  assert.equal(summary.copied.video, 0);
  assert.ok(summary.present.video >= 1);
  assert.equal(await readFile(path.join(mediaRoot, 'videos', 'duplicate.mp4'), 'utf8'), 'old-bytes');
});

test('remembers merged sources so later lookups still resolve them', async () => {
  await mediaLibrary.runMediaLibraryMerge();
  const registered = mediaPaths.knownMediaRoots('video').map((item) => path.resolve(item));
  assert.ok(registered.includes(path.resolve(path.join(dataDir, 'videos'))));
});
