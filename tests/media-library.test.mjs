import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { buildLibModules } from './lib-build.mjs';
import { createTsRequire } from './ts-require.mjs';

const dataDir = await mkdtemp(path.join(os.tmpdir(), 'sanmao-media-data-'));
const mediaRoot = await mkdtemp(path.join(os.tmpdir(), 'sanmao-media-root-'));
const registryHome = await mkdtemp(path.join(os.tmpdir(), 'sanmao-media-home-'));
const originalHomedir = os.homedir;
os.homedir = () => registryHome;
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
const audioStorage = await load('audio-storage');

test.after(async () => {
  delete process.env.SANMAO_MEDIA_ROOT;
  delete process.env.SANMAO_DATA_DIR;
  os.homedir = originalHomedir;
  await rm(dataDir, { recursive: true, force: true });
  await rm(mediaRoot, { recursive: true, force: true });
  await rm(registryHome, { recursive: true, force: true });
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

test('reads prior checkout media after a data-profile change without bulk copying it', async () => {
  const previousCheckout = path.join(dataDir, 'previous-checkout');
  const folders = {
    image: path.join(previousCheckout, '.data', 'media', 'images'),
    video: path.join(previousCheckout, '.data', 'media', 'videos'),
    audio: path.join(previousCheckout, '.data', 'media', 'audio'),
  };
  await Promise.all(Object.values(folders).map((folder) => mkdir(folder, { recursive: true })));
  await writeFile(path.join(folders.image, 'previous.png'), 'image-bytes');
  await writeFile(path.join(folders.video, 'previous.mp4'), 'video-bytes');
  await writeFile(path.join(folders.audio, 'previous.mp3'), 'audio-bytes');

  assert.equal(imageStorage.resolveStoredFileWithFallback('', 'previous.png', previousCheckout), path.join(folders.image, 'previous.png'));
  assert.equal(videoStorage.resolveStoredVideoFileWithFallback('', 'previous.mp4', previousCheckout), path.join(folders.video, 'previous.mp4'));
  assert.equal(audioStorage.resolveStoredAudioFileWithFallback('', 'previous.mp3', previousCheckout), path.join(folders.audio, 'previous.mp3'));

  for (const kind of ['image', 'video', 'audio']) {
    assert.ok(mediaPaths.legacyCheckoutMediaDirectories(kind, previousCheckout).includes(folders[kind]));
    assert.equal(mediaLibrary.mediaSourceRoots(kind, previousCheckout).includes(folders[kind]), false);
  }
});

test('keeps lookup-only roots reachable after checkout and media root change', async () => {
  const previousCheckout = path.join(dataDir, 'previous-checkout');
  const nextCheckout = path.join(dataDir, 'next-checkout');
  await mkdir(nextCheckout, { recursive: true });
  const previousMediaRoot = path.join(dataDir, 'previous-media-root');
  const nextMediaRoot = path.join(dataDir, 'next-media-root');
  const filename = 'retained-after-restart.png';
  const previousImages = path.join(previousCheckout, '.data', 'media', 'images');
  const previousFile = path.join(previousImages, filename);
  await mkdir(previousImages, { recursive: true });
  await writeFile(previousFile, 'image-bytes');

  const originalCwd = process.cwd();
  const originalMediaRoot = process.env.SANMAO_MEDIA_ROOT;
  const originalDataDir = process.env.SANMAO_DATA_DIR;
  try {
    delete process.env.SANMAO_DATA_DIR;
    process.env.SANMAO_MEDIA_ROOT = previousMediaRoot;
    process.chdir(previousCheckout);
    await mediaLibrary.runMediaLibraryMerge();
    assert.equal(existsSync(path.join(previousMediaRoot, 'images', filename)), false);

    process.env.SANMAO_MEDIA_ROOT = nextMediaRoot;
    process.env.SANMAO_DATA_DIR = path.join(nextCheckout, 'changed-data-profile');
    process.chdir(nextCheckout);
    await mediaLibrary.runMediaLibraryMerge();

    const restarted = createTsRequire(originalCwd, { 'node:os': { ...os, homedir: () => registryHome } });
    const restartedStorage = restarted('./lib/image-storage');
    const restartedMediaPaths = restarted('./lib/media-paths');
    assert.equal(restartedStorage.resolveStoredFileWithFallback('', filename, nextCheckout), previousFile);
    assert.ok(restartedMediaPaths.knownMediaRoots('image', nextCheckout).includes(previousImages));
    assert.equal(existsSync(path.join(nextMediaRoot, 'images', filename)), false);
  } finally {
    process.chdir(originalCwd);
    if (originalMediaRoot === undefined) delete process.env.SANMAO_MEDIA_ROOT;
    else process.env.SANMAO_MEDIA_ROOT = originalMediaRoot;
    if (originalDataDir === undefined) delete process.env.SANMAO_DATA_DIR;
    else process.env.SANMAO_DATA_DIR = originalDataDir;
  }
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
