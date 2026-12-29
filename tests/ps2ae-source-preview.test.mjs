import assert from 'node:assert/strict';
import test from 'node:test';
import sharp from 'sharp';
import { createTsRequire } from './ts-require.mjs';

const { readDesignPreview } = createTsRequire(process.cwd())('./lib/ps2ae/source-preview');
const jpeg = await sharp({ create: { width: 3, height: 2, channels: 3, background: '#15969a' } }).jpeg().toBuffer();

function resource(id, bytes, name = '') {
  const block = Buffer.alloc(6 + ((name.length + 2) & ~1) + 4);
  block.write('8BIM');
  block.writeUInt16BE(id, 4);
  block[6] = name.length;
  block.write(name, 7);
  block.writeUInt32BE(bytes.length, block.length - 4);
  return Buffer.concat([block, bytes, Buffer.alloc(bytes.length % 2)]);
}

function thumbnail(image = jpeg, width = 3, id = 1036) {
  const info = Buffer.alloc(28);
  info.writeUInt32BE(1);
  info.writeUInt32BE(width, 4);
  info.writeUInt32BE(2, 8);
  info.writeUInt32BE(image.length, 20);
  info.writeUInt16BE(24, 24);
  info.writeUInt16BE(1, 26);
  return resource(id, Buffer.concat([info, image]), 'ab');
}

function design(resources, version = 1) {
  const header = Buffer.alloc(34);
  header.write('8BPS');
  header.writeUInt16BE(version, 4);
  header.writeUInt16BE(4, 12);
  header.writeUInt32BE(1080, 14);
  header.writeUInt32BE(version === 2 ? 70000 : 1920, 18);
  header.writeUInt16BE(8, 22);
  header.writeUInt16BE(3, 24);
  header.writeUInt32BE(resources.length, 30);
  return new Blob([header, resources]);
}

test('picker reads saved PSD/PSB thumbnails across padded and large resources without opening layers', async () => {
  const resources = Buffer.concat([resource(1060, Buffer.alloc(75001), 'x'), thumbnail()]);
  for (const version of [1, 2]) {
    const file = design(resources, version);
    const reads = [];
    const preview = await readDesignPreview({
      size: 7 * 1024 ** 3,
      slice(a,b,type) {
        reads.push([a,b]);
        return file.slice(a,b,type);
      },
    });
    assert.equal(preview.width, version === 2 ? 70000 : 1920);
    assert.equal(preview.height, 1080);
    assert.equal(preview.thumbnail.type, 'image/jpeg');
    assert.deepEqual(Buffer.from(await preview.thumbnail.arrayBuffer()), jpeg);
    assert.ok(reads.length <= 3);
    assert.ok(reads.every(([a,b]) => b - a <= 32768));
  }
});

test('missing, BGR, truncated, oversize and mismatched images preserve dimensions, never block export', async () => {
  const ordinary = thumbnail();
  for (const resources of [
    Buffer.alloc(0), thumbnail(jpeg, 3, 1033), ordinary.subarray(0, 40), thumbnail(Buffer.alloc(20)),
    thumbnail(jpeg, 999), thumbnail(jpeg, 2), thumbnail(Buffer.alloc(70000)),
    Buffer.concat([Buffer.alloc(7), ordinary]),
    Buffer.concat([resource(1060, Buffer.alloc(3)), Buffer.alloc(6, 0xff)]),
  ]) {
    assert.deepEqual(await readDesignPreview(design(resources)), {width:1920, height:1080, thumbnail:undefined});
  }
  assert.equal(await readDesignPreview(new Blob(['not a PSD'])), undefined);
  const fake = design(ordinary, 3);
  assert.equal(await readDesignPreview(fake), undefined);
});

test('resource reads stop at the local chooser budget or immediately when a selection is replaced', async () => {
  const file = design(Buffer.concat([...Array(12).fill(resource(1060, Buffer.alloc(40000))), thumbnail()]));
  let count = 0;
  const tracked = {size:file.size, slice(...args) { count++; return file.slice(...args); }};
  assert.equal((await readDesignPreview(tracked)).thumbnail, undefined);
  assert.equal(count, 8);
  const controller = new AbortController();
  count = 0;
  const waiting = readDesignPreview(tracked, controller.signal);
  controller.abort();
  assert.equal(await waiting, undefined);
  assert.equal(count, 1);
  assert.equal(await readDesignPreview(tracked, controller.signal), undefined);
  assert.equal(count, 1);
});
