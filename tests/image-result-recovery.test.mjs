import assert from 'node:assert/strict';
import path from 'node:path';
import test from 'node:test';
import { createTsRequire } from './ts-require.mjs';

const load = createTsRequire(path.join(process.cwd(), 'lib'));
const { isImageResultRecoveryRequest, planImageResultRecovery, resolveImageResultRecovery } = load('./conversation/image-result-recovery');

test('image recovery is limited to explicit missing-result requests', () => {
  for (const text of ['我没看到图片', '图片没显示出来', '这张图在哪儿？', '图片加载不出来']) {
    assert.equal(isImageResultRecoveryRequest(text), true, text);
  }
  for (const text of ['再生成一张图片', '看看这张图片', '图片为什么是横的？']) {
    assert.equal(isImageResultRecoveryRequest(text), false, text);
  }
});

test('recovery reuses images from only the latest completed assistant message', () => {
  const image = { url: '/api/storage/file?name=result.png' };
  assert.deepEqual(planImageResultRecovery([
    { role: 'assistant', images: [image] },
    { role: 'assistant', pending: true, generationTaskId: 'still-running' },
  ]), { kind: 'images', images: [image] });
});

test('recovery resolves only the latest assistant task and never an older unrelated result', () => {
  assert.deepEqual(planImageResultRecovery([
    { role: 'assistant', generationTaskId: 'older-task' },
    { role: 'assistant', generationTaskId: 'latest-task' },
  ]), { kind: 'task', taskId: 'latest-task' });
  assert.deepEqual(planImageResultRecovery([
    { role: 'assistant', generationTaskId: 'older-task' },
    { role: 'assistant', content: 'No image task was recorded.' },
  ]), { kind: 'unavailable' });
});

test('recovery reads the exact latest task and returns its successful image URLs', async () => {
  const requested = [];
  const result = await resolveImageResultRecovery([
    { role: 'assistant', generationTaskId: 'older-task' },
    { role: 'assistant', generationTaskId: 'latest-task' },
  ], async (taskId) => {
    requested.push(taskId);
    return { status: 'success', imageUrls: ['/recovered.png'] };
  });

  assert.deepEqual(requested, ['latest-task']);
  assert.equal(result.kind, 'recovered');
  assert.equal(result.source, 'task');
  assert.deepEqual(result.kind === 'recovered' && result.source === 'task' ? result.urls : [], ['/recovered.png']);
});

test('recovery returns existing chat images without reading task logs', async () => {
  let reads = 0;
  const image = { url: '/chat-image.png' };
  const result = await resolveImageResultRecovery([
    { role: 'assistant', images: [image] },
  ], async () => { reads += 1; return null; });

  assert.equal(result.kind, 'recovered');
  assert.equal(result.source, 'conversation');
  assert.deepEqual(result.kind === 'recovered' && result.source === 'conversation' ? result.images : [], [image]);
  assert.equal(reads, 0);
});

test('unconfirmed tasks remain pending and are never automatically resubmitted', async () => {
  const result = await resolveImageResultRecovery([
    { role: 'assistant', generationTaskId: 'accepted-task' },
  ], async () => ({ status: 'error', errorCode: 'provider_result_unconfirmed' }));

  assert.deepEqual(result, { kind: 'waiting', taskId: 'accepted-task' });
});
