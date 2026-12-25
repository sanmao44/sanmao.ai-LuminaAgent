import assert from 'node:assert/strict';
import path from 'node:path';
import test from 'node:test';
import { createTsRequire } from './ts-require.mjs';

const load = createTsRequire(process.cwd(), { [path.resolve('lib/canvas/api.ts')]: {} });
const { readAgentChatFile, createCreativeReferenceFromFile } = load('./lib/agent/attachment-client');
const { chatFileTypeLabel } = load('./lib/chat-file-preview');
const { buildLayeredPsdBytes } = load('./lib/image-layer-export');
const id = prefix => prefix + '-1';
const pixels = new Uint8ClampedArray([10, 30, 60, 255]);
function layered(names) {
  const layers = names.map((name, i) => ({ name, visible: i % 2 === 0, opacity: 100, pixels }));
  return buildLayeredPsdBytes({ width: 1, height: 1, layers, composite: pixels });
}

test('PSD is a local structure summary even with image MIME; names, own visibility and reference text survive', async t => {
  const fetch = t.mock.method(globalThis, 'fetch', () => { throw Error('unexpected network request'); });
  const bytes = layered(['画板内标题🎨', '隐藏\n备注']);
  const file = new File([bytes, 'DO_NOT_SEND_PIXELS'], '稿件.PSD', { type: 'image/vnd.adobe.photoshop' });
  const attachment = await readAgentChatFile(file, id);
  assert.match(attachment.content, /1 × 1 px，RGB，8 位/);
  assert.match(attachment.content, /可见 · 图层 · "画板内标题🎨"/);
  assert.match(attachment.content, /隐藏 · 图层 · "隐藏 备注"/);
  assert.equal(attachment.sourceSize, file.size);
  assert.equal(attachment.encoding, 'utf8');
  assert.equal(attachment.size, Buffer.byteLength(attachment.content));
  assert.equal(attachment.truncated, false);
  assert.equal(chatFileTypeLabel(attachment).trim(), 'PSD 图层摘要');
  assert.doesNotMatch(JSON.stringify(attachment), /DO_NOT_SEND_PIXELS|base64|data:image/);
  const ref = await createCreativeReferenceFromFile(file, { target: 'agent', createId: id });
  assert.equal(ref.kind, 'text');
  assert.equal(ref.text, attachment.content);
  assert.equal(ref.dataUrl, undefined);
  assert.equal(fetch.mock.callCount(), 0);
});

test('PSB reads 64-bit lengths and skips a multi-GB resource section without copying pixels', async () => {
  const first = Buffer.alloc(34);
  first.write('8BPS'); first.writeUInt16BE(2, 4); first.writeUInt16BE(4, 12);
  first.writeUInt32BE(2000, 14); first.writeUInt32BE(50000, 18);
  first.writeUInt16BE(16, 22); first.writeUInt16BE(4, 24);
  const resourceSize = 0xffffffff;
  first.writeUInt32BE(resourceSize, 30);
  const tail = Buffer.alloc(100);
  tail.writeBigUInt64BE(0x100000080n, 0); tail.writeBigUInt64BE(0x100000040n, 8);
  tail.writeInt16BE(-1, 16); tail.writeUInt16BE(1, 34);
  tail.write('8BIMnorm', 46); tail.writeUInt32BE(12, 58);
  tail[70] = 3; tail.write('sky', 71);
  const reads = [];
  const file = {
    name: '大设计稿.psb', type: '', size: first.length + resourceSize + 8 + 0x100000080 + 128,
    slice(start, end) {
      reads.push([start, end]);
      const window = Buffer.alloc(end - start);
      (start ? tail : first).copy(window);
      return new Blob([window]);
    },
  };
  const result = await readAgentChatFile(file, id);
  assert.equal(chatFileTypeLabel(result).trim(), 'PSB 图层摘要');
  assert.match(result.content, /50000 × 2000 px，CMYK，16 位/);
  assert.match(result.content, /可见 · 图层 · "sky"/);
  assert.deepEqual(reads.map(([start]) => start), [0, first.length + resourceSize]);
  assert.ok(reads.every(([a, b]) => b - a <= 65536));
});

test('PSD preview handles flat images, bounds very long summaries and fails closed on damaged documents', async () => {
  const make = bytes => new File([bytes], 'file.psd');
  const flat = layered([]);
  assert.match((await readAgentChatFile(make(flat), id)).content, /未读取到常规图层/);
  const many = await readAgentChatFile(make(layered(Array(1200).fill('标题'.repeat(45)))), id);
  assert.equal(many.truncated, true);
  assert.match(many.content, /部分图层/);
  assert.ok(many.content.length < 17000);
  for (const data of [new Uint8Array(0), new Uint8Array(45), layered(['x']).slice(0, 50)]) {
    await assert.rejects(readAgentChatFile(make(data), id), /PSD/);
  }
  const ordinary = await readAgentChatFile(new File(['normal'], 'draft.psd.txt'), id);
  assert.equal(ordinary.content, 'normal');
});
