import assert from 'node:assert/strict';
import sharp from 'sharp';
import { buildLibModules } from '../tests/lib-build.mjs';

// Offline, no provider or user files. Run against a locally installed model.
const { main } = await buildLibModules(['lib/creative-review/simple-shape', 'lib/creative-review/local-vision'], 'lib/creative-review/local-vision');
const review = main.reviewCreativeVisualsLocally;
const frame = async color => {
  const svg = `<svg width="320" height="320" xmlns="http://www.w3.org/2000/svg"><rect width="320" height="320" fill="white"/><circle cx="160" cy="160" r="96" fill="${color}"/></svg>`;
  const jpeg = await sharp(Buffer.from(svg)).jpeg().toBuffer();
  return { dataUrl: `data:image/jpeg;base64,${jpeg.toString('base64')}`, location: '整张图片' };
};
const red = await frame('#ff0000');
const blue = await frame('#0000ff');
const measure = async (name, input) => {
  const start = performance.now();
  const before = review.getUsage().modelCalls;
  const result = await review({ mediaKind: 'image', brief: '红色的圆形', frames: [input] }, { deadlineMs: 75_000 });
  const ms = Number((performance.now() - start).toFixed(2));
  const calls = review.getUsage().modelCalls - before;
  console.log(JSON.stringify({ name, ms, calls, status: result.status, source: result.source }));
  return { result, calls };
};
const first = await measure('initial', red);
assert.equal(first.calls, 1);
assert.equal(first.result.source, 'vision');
assert.equal(first.result.status, 'pass');
const repeat = await measure('repeat', red);
assert.deepEqual(repeat.result, first.result);
assert.equal(repeat.calls, 0);
const changed = await measure('different image', blue);
assert.equal(changed.result.status, 'fail');
assert.equal(changed.result.source, 'rule');
const similar = await measure('changed pixels, same color family', await frame('#e52314'));
assert.equal(similar.calls, 1);
