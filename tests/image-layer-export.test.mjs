import assert from 'node:assert/strict';
import test from 'node:test';
import { unzipSync } from 'fflate';
import sharp from 'sharp';
import { createTsRequire } from './ts-require.mjs';

const load = createTsRequire(process.cwd());
const { buildImageLayerZip, buildLayeredPsdBytes } = load('./lib/image-layer-export');
const { compose65535LayeredImage } = load('./lib/65535-image-layer-results');

test('layer ZIP keeps original SVG and raster bytes in background-to-foreground order', async () => {
  const payloads = new Map([
    ['/base.svg', new Uint8Array([60, 115, 118, 103, 47, 62])],
    ['/front.png', new Uint8Array([137, 80, 78, 71])],
  ]);
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (url) => new Response(payloads.get(String(url)), { status: 200 });
  try {
    const bytes = await buildImageLayerZip([
      { id: 'bg', name: '背景', url: '/base.svg', mimeType: 'image/svg+xml' },
      { id: 'front', name: '前景', url: '/front.png', mimeType: 'image/png' },
    ]);
    const archive = unzipSync(bytes);
    assert.deepEqual(Object.keys(archive), ['01-背景.svg', '02-前景.png']);
    assert.deepEqual(archive['01-背景.svg'], payloads.get('/base.svg'));
    assert.deepEqual(archive['02-前景.png'], payloads.get('/front.png'));
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('layered PSD has a valid PSD header and preserves named layer records', () => {
  const pixels = Uint8ClampedArray.from([
    255, 0, 0, 255,
    0, 255, 0, 255,
  ]);
  const bytes = buildLayeredPsdBytes({
    width: 2,
    height: 1,
    layers: [
      { id: 'bg', name: '背景', url: '', mimeType: 'image/png', visible: true, opacity: 100, pixels },
      { id: 'front', name: '前景', url: '', mimeType: 'image/png', visible: false, opacity: 42, pixels },
    ],
    composite: pixels,
  });
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  assert.equal(new TextDecoder().decode(bytes.slice(0, 4)), '8BPS');
  assert.equal(view.getUint16(4), 1);
  assert.equal(view.getUint16(12), 3);
  assert.equal(view.getUint32(14), 1);
  assert.equal(view.getUint32(18), 2);
  assert.ok(new TextDecoder().decode(bytes).includes('前景'));
  assert.ok(new TextDecoder().decode(bytes).includes('背景'));
});

test('65535 ordered source files become one aligned preview and retain every source layer', async () => {
  const background = await sharp({ create: { width: 3, height: 2, channels: 4, background: { r: 0, g: 0, b: 255, alpha: 1 } } }).png().toBuffer();
  const foreground = await sharp({ create: { width: 3, height: 2, channels: 4, background: { r: 255, g: 0, b: 0, alpha: 0.5 } } }).png().toBuffer();
  const result = await compose65535LayeredImage([
    { url: `data:image/png;base64,${background.toString('base64')}` },
    { url: `data:image/png;base64,${foreground.toString('base64')}` },
  ], 'RASTER_LAYERING');
  assert.equal(result.layerSet?.width, 3);
  assert.equal(result.layerSet?.height, 2);
  assert.deepEqual(result.layerSet?.layers.map((layer) => layer.name), ['背景', '前景 1']);
  assert.deepEqual(result.layerSet?.layers.map((layer) => layer.mimeType), ['image/png', 'image/png']);
  const composite = Buffer.from(result.url.split(',')[1], 'base64');
  const { data } = await sharp(composite).raw().toBuffer({ resolveWithObject: true });
  assert.ok(data[0] > 100 && data[2] > 100, 'the foreground should be alpha-composited over the opaque background');
});

test('65535 merged JPEG preview plus five PNG exports becomes one preview with five editable layers', async () => {
  const preview = await sharp({ create: { width: 4, height: 3, channels: 3, background: { r: 24, g: 48, b: 72 } } }).jpeg().toBuffer();
  const layerBuffers = await Promise.all(Array.from({ length: 5 }, (_, index) => sharp({
    create: { width: 4, height: 3, channels: 4, background: { r: 20 * index, g: 40, b: 200, alpha: 0.5 } },
  }).png().toBuffer()));
  const inputs = [preview, ...layerBuffers].map((buffer) => ({
    url: `data:image/${buffer === preview ? 'jpeg' : 'png'};base64,${buffer.toString('base64')}`,
  }));

  const result = await compose65535LayeredImage(inputs, 'RASTER_LAYERING');

  assert.equal(result.url.startsWith('data:image/jpeg;base64,'), true);
  assert.deepEqual(Buffer.from(result.url.split(',')[1], 'base64'), preview);
  assert.equal(result.layerSet?.layers.length, 5);
  assert.deepEqual(result.layerSet?.layers.map((layer) => layer.name), ['背景', '前景 1', '前景 2', '前景 3', '前景 4']);
  assert.ok(result.layerSet?.layers.every((layer) => layer.mimeType === 'image/png'));
});

