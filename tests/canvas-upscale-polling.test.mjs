import assert from 'node:assert/strict';
import test from 'node:test';
import { createTsRequire } from './ts-require.mjs';

const load = createTsRequire(process.cwd() + '/lib');
const { waitForCanvasUpscaleResult } = load('./canvas/upscale-result-polling');

function clock() {
  let value = 0;
  return {
    now: () => value,
    delay: async (milliseconds) => { value += milliseconds; },
  };
}

test('a completed generation log recovers the original upscale while Worker status is still processing', async () => {
  const time = clock();
  let taskReads = 0;
  let logReads = 0;
  const result = await waitForCanvasUpscaleResult('worker-task', 'canvas-request', {
    readTask: async (id) => {
      assert.equal(id, 'worker-task');
      taskReads += 1;
      return { task: { id, status: 'processing' }, images: [] };
    },
    readLog: async (id) => {
      assert.equal(id, 'canvas-request');
      logReads += 1;
      return logReads === 1 ? { status: 'pending' } : {
        status: 'success', imageUrls: ['/api/storage/file?name=upscaled.png'], modelId: 'seedvr2-7b', modelName: 'SeedVR2',
      };
    },
  }, { now: time.now, delay: time.delay, initialDelayMs: 0, pollIntervalMs: 1, logPollEvery: 2, maxWaitMs: 20 });

  assert.equal(result.task.status, 'succeeded');
  assert.equal(result.images[0].url, '/api/storage/file?name=upscaled.png');
  assert.equal(result.model?.name, 'SeedVR2');
  assert.equal(taskReads, 4);
  assert.equal(logReads, 2);
});

test('a successful generation log is still recovered when the Worker snapshot read fails', async () => {
  const time = clock();
  let logReads = 0;
  const result = await waitForCanvasUpscaleResult('worker-task', 'canvas-request', {
    readTask: async () => { throw new Error('temporary status endpoint failure'); },
    readLog: async () => {
      logReads += 1;
      return { status: 'success', imageUrls: ['/recovered.png'] };
    },
  }, { now: time.now, delay: time.delay, initialDelayMs: 0, pollIntervalMs: 1, maxWaitMs: 20 });

  assert.equal(result.task.status, 'succeeded');
  assert.equal(result.images[0].url, '/recovered.png');
  assert.equal(logReads, 1);
});

test('pending or error logs never trigger resubmission and the local wait remains bounded', async () => {
  const time = clock();
  await assert.rejects(() => waitForCanvasUpscaleResult('worker-task', 'canvas-request', {
    readTask: async (id) => {
      assert.equal(id, 'worker-task');
      return { task: { id, status: 'processing' }, images: [] };
    },
    readLog: async () => ({ status: 'error', errorCode: 'provider_result_unconfirmed' }),
  }, {
    now: time.now,
    delay: time.delay,
    initialDelayMs: 0,
    pollIntervalMs: 1,
    logPollEvery: 1,
    maxWaitMs: 3,
  }), /超分结果尚未确认/u);
  assert.equal(time.now(), 3);
});
