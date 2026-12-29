import assert from 'node:assert/strict';
import test from 'node:test';
import { createTsRequire } from './ts-require.mjs';

const load = createTsRequire(process.cwd());
const { recoverCanvasImageCache, createCanvasImageArchiver } = load('./lib/canvas/image-recovery');
const { canvasProjectPackageImageUrls } = load('./lib/canvas/project-package');
const { CANVAS_IMAGE_CHECK_LIMIT } = load('./packages/contracts/canvas-image');
const file = (id) => 'canvas-1730000000000-01234567-89ab-4cde-a012-' + String(id).padStart(12, '0') + '.png';
const local = (id) => '/api/storage/file?name=' + file(id);
const node = (url, data = {}) => ({ type: 'media', data: { kind: 'image', url, ...data } });
function project(nodes) {
  let document = { nodes, edges: [{ source: 'one', target: 'two' }] };
  return {
    isActive: () => true,
    readDocument: () => document,
    updateDoc(update) { document = update(document); return true; },
  };
}
function mockFetch(t, fetch) {
  const original = globalThis.fetch;
  t.after(() => { globalThis.fetch = original; });
  globalThis.fetch = fetch;
}

test('failed remote images cannot starve the next image, a second project or a later undo', async (t) => {
  const fresh = 'https://cdn.example/api/media/fresh.png';
  const expired = Array.from({ length: 16 }, (_, i) => node('https://cdn.example/' + i));
  const a = project([...expired, node(fresh), node(fresh)]);
  const b = project([node(fresh)]);
  let requests = 0;
  mockFetch(t, async (_, options) => {
    requests++;
    const url = JSON.parse(options.body).images[0].url;
    if (url !== fresh) return new Response(null, { status: 404 });
    return Response.json({ images: [{ url: local(1) }] });
  });
  const archive = createCanvasImageArchiver(a);
  assert.equal(await archive(), 1);
  assert.equal(requests, 17);
  assert.deepEqual(a.readDocument().nodes.slice(-2).map((n) => n.data.url), [local(1), local(1)]);
  assert.equal(await archive(), 0);
  assert.equal(requests, 17);
  assert.equal(await createCanvasImageArchiver(b)(), 1);
  assert.equal(b.readDocument().nodes[0].data.url, local(1));
  a.updateDoc((doc) => ({ ...doc, nodes: [node(fresh)] }));
  assert.equal(await archive(), 1);
});

test('a cached original is uploaded once and relinked in the live document without changing captions', async (t) => {
  const original = local(1);
  const canvas = project([
    node(original, { prompt: original, storageKey: 'images/' + file(1) }),
    node(local(2), { layerSet: { layers: [{ url: original }] } }),
    node('https://cdn.example/test.png'),
  ]);
  const calls = [];
  mockFetch(t, async (url, options) => {
    calls.push(url);
    if (url === '/api/canvas/assets/check') {
      assert.deepEqual(JSON.parse(options.body).names, [file(1), file(2)]);
      return Response.json({ missing: [file(1), file(99)] });
    }
    if (url === original) {
      assert.equal(options.cache, 'only-if-cached');
      assert.equal(options.mode, 'same-origin');
      return new Response('original-bytes', { headers: { 'Content-Type': 'image/png' } });
    }
    assert.equal(await options.body.text(), 'original-bytes');
    canvas.updateDoc((doc) => ({ ...doc, nodes: [...doc.nodes, node(local(7))] }));
    return Response.json({ url: local(3), kind: 'image' });
  });
  assert.equal(await recoverCanvasImageCache(canvas), 1);
  assert.deepEqual(calls, ['/api/canvas/assets/check', original, '/api/canvas/assets']);
  const doc = canvas.readDocument();
  assert.equal(doc.nodes[0].data.url, local(3));
  assert.equal(doc.nodes[0].data.prompt, original);
  assert.equal(doc.nodes[0].data.storageKey, 'images/' + file(3));
  assert.equal(doc.nodes[1].data.layerSet.layers[0].url, local(3));
  assert.equal(doc.nodes.at(-1).data.url, local(7));
  assert.equal(doc.edges.length, 1);
});

test('a failed or partial cache response never replaces the file or removes a node', async (t) => {
  const canvas = project(Array.from({ length: CANVAS_IMAGE_CHECK_LIMIT + 1 }, (_, i) => node(local(i))));
  const initial = canvas.readDocument();
  const batches = [];
  mockFetch(t, async (url, options) => {
    if (url === '/api/canvas/assets/check') {
      const { names } = JSON.parse(options.body);
      batches.push(names.length);
      return Response.json({ missing: names.slice(0, 2) });
    }
    return new Response(null, { status: url === local(0) ? 206 : 504, headers: { 'Content-Type': 'image/png' } });
  });
  assert.equal(await recoverCanvasImageCache(canvas), 0);
  assert.deepEqual(batches, [CANVAS_IMAGE_CHECK_LIMIT, 1]);
  assert.equal(canvas.readDocument(), initial);
});

test('deleted and replaced media stay deleted and replaced during a late archive', async (t) => {
  const canvas = project([node('https://cdn.example/old.png'), node('https://cdn.example/old.png')]);
  mockFetch(t, async () => {
    canvas.updateDoc((doc) => ({ ...doc, nodes: [node(local(8))] }));
    return Response.json({ images: [{ url: local(9) }] });
  });
  await createCanvasImageArchiver(canvas)();
  assert.deepEqual(canvas.readDocument().nodes, [node(local(8))]);
});

test('portable packages keep layer, mask, source and image clip references without bundling videos', () => {
  const document = { nodes: [
    node(local(1), { layerSet: { layers: [{ url: local(2) }] }, mask: { url: local(3) } }),
    node('/api/storage/video?name=a.mp4', { kind: 'video', generation: { sourceImageUrl: local(4) },
      videoEditor: { clips: [{ type: 'image', url: local(5) }, { type: 'video', url: 'clip.mp4' }] } }),
  ] };
  assert.deepEqual(canvasProjectPackageImageUrls({ project: {}, document }), [1, 2, 3, 4, 5].map(local));
});

test('library check authenticates, bounds and validates names and never reports busy or fallback files missing', async () => {
  const unavailable = file(1);
  const present = file(2);
  const absent = file(3);
  const fs = await import('node:fs/promises');
  const path = await import('node:path');
  let trusted = false;
  const route = createTsRequire(process.cwd(), {
    '@/lib/auth': { isTrustedAppRequest: () => trusted },
    '@/lib/store': { getPublicState: async () => ({ settings: { imageStoragePath: 'first' } }) },
    '@/lib/media-library': { ensureMediaLibrary: async () => {} },
    'node:fs/promises': { ...fs, async lstat(target) {
      if (target.endsWith(unavailable)) throw Object.assign(new Error('busy'), { code: 'EBUSY' });
      if (target.endsWith(present) && path.dirname(target) !== path.resolve('first')) return {};
      throw Object.assign(new Error('missing'), { code: 'ENOENT' });
    } },
  })('./app/api/canvas/assets/check/route');
  const check = (names) => route.POST(new Request('http://localhost/api/canvas/assets/check', {
    method: 'POST', body: JSON.stringify({ names }),
  }));
  assert.equal((await check([absent])).status, 401);
  trusted = true;
  for (const names of [['../' + absent], [null], [123], [], Array(CANVAS_IMAGE_CHECK_LIMIT + 1).fill(absent)]) {
    assert.equal((await check(names)).status, 400);
  }
  assert.deepEqual(await (await check([unavailable, present, absent, absent])).json(), { missing: [absent] });
});
