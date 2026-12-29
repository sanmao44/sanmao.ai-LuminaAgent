import assert from 'node:assert/strict';
import test from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createTsRequire } from './ts-require.mjs';

const load = createTsRequire(process.cwd());
const { createMedia, normalizeDocument, normalizeCanvasStorageUrl } = load('./lib/canvas/model');
const MediaCard = load('./components/canvas/CanvasMediaNodeCard').default;

test('opening and resaving a canvas keeps old local media portable across server ports', () => {
  const image = '/api/storage/file?name=%E5%9B%BE%201.png&v=3';
  const video = '/api/storage/video?name=clip.mp4#t=2';
  const audio = '/api/storage/audio?name=sound.wav';
  const oldImage = 'http://localhost:3123' + image;
  const oldVideo = 'http://127.0.0.1:4123' + video;
  const oldAudio = 'http://[::1]:5123' + audio;
  const node = (id, data) => ({ id, type: 'media', x: 0, y: 0, data });
  const original = { nodes: [
    node('img', {
      kind: 'image', url: oldImage, prompt: oldImage,
      layerSet: { layers: [{ url: oldImage }] },
      mask: { url: oldImage, sourceUrl: oldImage },
    }),
    node('vid', { kind: 'video', url: oldVideo }),
    node('aud', { kind: 'audio', url: oldAudio, speechDraft: { audioUrls: [oldAudio] } }),
  ] };
  const restored = normalizeDocument(original);
  const [img, vid, aud] = restored.nodes.map((item) => item.data);
  assert.equal(img.url, image);
  assert.equal(img.layerSet.layers[0].url, image);
  assert.equal(img.mask.sourceUrl, image);
  assert.equal(img.prompt, oldImage);
  assert.equal(vid.url, video);
  assert.equal(aud.url, audio);
  assert.deepEqual(aud.speechDraft.audioUrls, [audio]);
  for (const node of restored.nodes) {
    const markup = renderToStaticMarkup(createElement(MediaCard, { node, pending: false, failed: false }));
    assert.ok(markup.includes(`src="${node.data.url.replaceAll('&', '&amp;')}"`));
  }
  assert.equal(original.nodes[0].data.url, oldImage);
  assert.deepEqual(normalizeDocument(JSON.parse(JSON.stringify(restored))).nodes.map((n) => n.data.url),
    [image, video, audio]);
});

test('new media uses the local service immediately and preserves third-party media URLs', () => {
  const file = '/api/storage/file?name=kept.png';
  assert.equal(createMedia('image', 'http://localhost:5555' + file, '', { x: 1, y: 2 }).data.url, file);
  for (const value of [
    file, 'https://cdn.example' + file, 'https://localhost.example' + file,
    'https://cdn.example/get?url=http://localhost:5555' + file,
    'http://localhost:5555/api/storage/images?name=one.png',
    'http://localhost:5555/api/storage/file?name=', 'http://[malformed' + file,
    'data:image/png;base64,AA==', 'blob:http://localhost:5555/image',
  ]) assert.equal(normalizeCanvasStorageUrl(value), value);
});

test('only the current origin is recognized on a non-loopback host', (context) => {
  const previous = globalThis.window;
  context.after(() => {
    if (previous === undefined) delete globalThis.window;
    else globalThis.window = previous;
  });
  globalThis.window = { location: { origin: 'https://canvas.example:8888' } };
  const file = '/api/storage/audio?name=kept.wav';
  assert.equal(normalizeCanvasStorageUrl('https://canvas.example:8888' + file), file);
  const external = 'https://canvas.example:7777' + file;
  assert.equal(normalizeCanvasStorageUrl(external), external);
});
