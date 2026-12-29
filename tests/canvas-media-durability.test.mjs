import assert from 'node:assert/strict';
import * as fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import sharp from 'sharp';
import { createTsRequireSuite } from './ts-require.mjs';

const workspace = process.cwd();
const loadSuite = createTsRequireSuite();

async function fixture(t) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'sanmao-canvas-durability-'));
  const preferred = path.join(root, 'preferred');
  const fallback = path.join(root, 'fallback');
  const settings = { imageStoragePath: preferred, videoStoragePath: preferred, audioStoragePath: preferred };
  const paths = {
    SANMAO_MEDIA_ROOT: fallback, SANMAO_DATA_DIR: path.join(root, 'data'),
    SANMAO_IMAGE_STORAGE_PATH: '', SANMAO_VIDEO_STORAGE_PATH: '', SANMAO_AUDIO_STORAGE_PATH: '',
  };
  const previous = Object.keys(paths).map((key) => [key, process.env[key]]);
  t.after(async () => {
    process.chdir(workspace);
    for (const [key, value] of previous) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    await fs.rm(root, { recursive: true, force: true });
  });
  Object.assign(process.env, paths);
  process.chdir(root);
  const busy = (read) => async (file, ...args) => {
    if (path.basename(file) === 'busy') throw Object.assign(new Error('File busy'), { code: 'EBUSY' });
    return read(file, ...args);
  };
  const load = loadSuite(workspace, {
    'node:os': { ...os, homedir: () => root },
    'node:fs/promises': { ...fs, readFile: busy(fs.readFile), stat: busy(fs.stat) },
    '@/lib/auth': { isTrustedAppRequest: () => true },
    '@/lib/store': { getPublicState: async () => ({ settings }) },
    '@/lib/media-library': { ensureMediaLibrary: async () => undefined },
    '@/lib/runtime-operation': { beginRuntimeRequest: async () => async () => {} },
  });
  const post = (body, mime, name = 'source.png') => load('./app/api/canvas/assets/route').POST(
    new Request('http://localhost/api/canvas/assets', {
      method: 'POST', headers: { 'content-type': mime, 'x-file-name': name }, body,
    }),
  );
  const get = (kind, name, headers = {}) => load(`./app/api/storage/${kind}/route`).GET(
    new Request(`http://localhost/api/storage/${kind}?name=${encodeURIComponent(name)}`, { headers }),
  );
  return { load, preferred, fallback, post, get };
}

test('canvas and portable project uploads keep AVIF bytes and reject unreadable images before saving', async (t) => {
  const { load, preferred, post, get } = await fixture(t);
  const avif = await sharp({ create: { width: 2, height: 2, channels: 3, background: 'red' } }).avif().toBuffer();
  const api = load('./lib/canvas/api');
  const project = load('./lib/canvas/project-package');
  const dataUrl = 'data:image/avif;base64,' + avif.toString('base64');
  const document = { nodes: [{ id: 'node', type: 'media', data: { kind: 'image', url: 'source.avif' } }], edges: [], groups: [], camera: { x: 0, y: 0, zoom: 1 } };
  const portable = project.embedCanvasProjectPackageImages(project.canvasProjectPackageFromDocument({ name: 'AVIF', document }),
    [{ id: 'image-1', name: 'AVIF', sourceUrl: 'source.avif', dataUrl }]);
  const parsed = project.parseCanvasProjectPackage(portable);
  const originalFetch = globalThis.fetch;
  t.after(() => { globalThis.fetch = originalFetch; });
  globalThis.fetch = (url, options) => {
    if (url === dataUrl) return originalFetch(url, options);
    assert.equal(url, '/api/canvas/assets');
    assert.match(options.headers['X-File-Name'], /\.avif$/);
    return post(options.body, options.headers['Content-Type'], options.headers['X-File-Name']);
  };
  const uploaded = (await api.uploadCanvasProjectPackageImages(parsed.embeddedImages)).get('image-1');
  assert.match(uploaded.storageKey, /\.avif$/);
  const response = await get('file', path.basename(uploaded.storageKey));
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('content-type'), 'image/avif');
  assert.deepEqual(Buffer.from(await response.arrayBuffer()), avif);
  assert.equal((await post('', 'image/png')).status, 400);
  assert.equal((await post('<html>failed</html>', 'image/png')).status, 415);
  assert.equal((await post('<svg><script>alert(1)</script></svg>', 'image/svg+xml')).status, 415);
  assert.deepEqual(await fs.readdir(preferred), [path.basename(uploaded.storageKey)]);
});

test('damaged primary copies do not mask valid media, references or video ranges', async (t) => {
  const { load, preferred, fallback, get } = await fixture(t);
  const png = await sharp({ create: { width: 2, height: 2, channels: 3, background: 'red' } }).png().toBuffer();
  await fs.mkdir(preferred);
  for (const [kind, folder, name, contents] of [
    ['file', 'images', 'image.png', png],
    ['video', 'videos', 'clip.mp4', Buffer.from('video bytes')],
    ['audio', 'audio', 'clip.mp3', Buffer.from('audio bytes')],
  ]) {
    await fs.mkdir(path.join(fallback, folder), { recursive: true });
    await fs.writeFile(path.join(fallback, folder, name), contents);
    await fs.writeFile(path.join(preferred, name), kind === 'file' ? png.subarray(0, 45) : Buffer.alloc(0));
    const response = await get(kind, name);
    assert.equal(response.status, 200);
    assert.deepEqual(Buffer.from(await response.arrayBuffer()), contents);
    assert.equal((await get(kind, 'busy')).status, 503);
    assert.equal((await get(kind, 'missing')).status, 404);
    assert.equal((await get(kind, '../outside')).status, 400);
  }
  const range = await get('video', 'clip.mp4', { range: 'bytes=2-4' });
  assert.equal(range.status, 206);
  assert.equal(range.headers.get('content-range'), 'bytes 2-4/11');
  assert.equal(await range.text(), 'deo');
  const reference = await load('./lib/image-storage').resolveStoredImageReference('/api/storage/file?name=image.png', preferred);
  assert.equal(reference, 'data:image/png;base64,' + png.toString('base64'));
});
