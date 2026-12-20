import assert from 'node:assert/strict';
import test from 'node:test';
import sharp from 'sharp';
import { createTsRequire } from './ts-require.mjs';

const root = process.cwd();
const load = createTsRequire(root);
const { compose65535LayeredImage } = load('./lib/65535-image-layer-results');

async function dataImage(format, color, alpha = 1) {
  const buffer = await sharp({
    create: { width: 8, height: 8, channels: 4, background: { ...color, alpha } },
  })[format]().toBuffer();
  const mime = format === 'jpeg' ? 'image/jpeg' : 'image/png';
  return 'data:' + mime + ';base64,' + buffer.toString('base64');
}

test('a five-file raster bundle keeps the JPG background and all four PNG layers', async () => {
  const urls = [
    await dataImage('jpeg', { r: 12, g: 34, b: 56 }),
    ...await Promise.all([
      dataImage('png', { r: 200, g: 20, b: 20 }, 0.6),
      dataImage('png', { r: 20, g: 200, b: 20 }, 0.6),
      dataImage('png', { r: 20, g: 20, b: 200 }, 0.6),
      dataImage('png', { r: 200, g: 200, b: 20 }, 0.6),
    ]),
  ];
  const result = await compose65535LayeredImage(urls.map((url) => ({ url })), 'RASTER_LAYERING');
  assert.equal(result.layerSet.layers.length, 5);
  assert.equal(result.layerSet.layers[0].mimeType, 'image/jpeg');
  assert.equal(result.layerSet.layers[0].name, '背景');
  assert.equal(result.layerSet.layers.at(-1).name, '前景 4');
  assert.match(result.url, /^data:image\/png;base64,/u);
});

test('a six-file bundle recognizes the first JPG as preview and keeps its five PNG layers', async () => {
  const preview = await dataImage('jpeg', { r: 40, g: 50, b: 60 });
  const layers = await Promise.all(Array.from({ length: 5 }, (_, index) =>
    dataImage('png', { r: 20 + index * 10, g: 80, b: 140 }, 0.6)));
  const result = await compose65535LayeredImage([preview, ...layers].map((url) => ({ url })), 'RASTER_LAYERING');
  assert.equal(result.layerSet.layers.length, 5);
  assert.deepEqual(result.layerSet.layers.map((layer) => layer.url), layers);
  assert.match(result.url, /^data:image\/jpeg;base64,/u);
});
