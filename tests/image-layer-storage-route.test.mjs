import assert from 'node:assert/strict';
import test from 'node:test';
import { createTsRequire } from './ts-require.mjs';

const calls = [];
const load = createTsRequire(process.cwd(), {
  '@/lib/image-storage': {
    persistGeneratedImages: async (images) => {
      calls.push(images);
      return { images, path: '/images' };
    },
  },
  '@/lib/store': { getPublicState: async () => ({ settings: { imageStoragePath: '/images' } }) },
  '@/lib/auth': { isTrustedAppRequest: () => true },
});
const { POST } = load('./app/api/storage/images/route');

function request(images) {
  return new Request('http://sanmao.test/api/storage/images', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ images }),
  });
}

test('image storage accepts valid raster and SVG source layers', async () => {
  calls.length = 0;
  const image = {
    url: 'https://cdn.example.com/composite.png',
    layerSet: {
      task: 'SVG_LAYERING', width: 2048, height: 2048,
      layers: [{ id: 'svg-1', name: '主视觉', url: 'https://cdn.example.com/shape.svg', mimeType: 'image/svg+xml' }],
    },
  };
  const response = await POST(request([image]));
  assert.equal(response.status, 200);
  assert.deepEqual(calls, [[image]]);
  assert.equal((await response.json()).images[0].layerSet.layers[0].mimeType, 'image/svg+xml');
});

test('image storage rejects private and malformed nested layer references before archival', async () => {
  calls.length = 0;
  const response = await POST(request([{
    url: 'https://cdn.example.com/composite.png',
    layerSet: {
      task: 'RASTER_LAYERING',
      layers: [{ id: 'layer-1', name: '背景', url: 'http://127.0.0.1/admin', mimeType: 'image/png' }],
    },
  }]));
  assert.equal(response.status, 400);
  assert.equal(calls.length, 0);
});