import assert from 'node:assert/strict';
import path from 'node:path';
import test from 'node:test';
import { createTsRequire } from './ts-require.mjs';

const load = createTsRequire(path.join(process.cwd(), 'lib'));
const { normalizeDocument, createAngleNode, createMedia, createPrompt, createUpscaleNode } = load('./canvas/model');
const { canRecoverCanvasTaskInBackground, canvasBackgroundTaskTargets, canvasUpscaleTaskIdentityMissing, canvasUpscaleTaskRequiresRecovery, canvasUpscaleRecoveryStatus, canvasGenerationLogRecoveryStatus, canvasNodeCanStopTask, canvasNodeForGenerationLog, canvasNodeHasCurrentTask, canvasNodeHasTask, canvasNodeIsActivelyTrackingTask, canvasNodeTaskIds, canvasNodeTracksTask, canvasVideoTaskSnapshotExpired, canvasVideoTaskSnapshotRetryDelayMs, markCanvasTaskObservationEnded, recoverCanvasTask, recoverCanvasUpscaleTask, canvasUpscaleTaskImageUrl, mergeCanvasTaskImages, retainCanvasVideoTaskAfterMissingSnapshot, stopCanvasTaskTracking } = load('./canvas/task-recovery');
const { applyCanvasTaskRecordRecovery, applyCanvasVideoTaskRecovery, inspectCanvasTaskRecord } = load('./canvas/task-record-recovery');
const { variantStatesFor } = load('./canvas/node-card');
const params = { kind: 'image', model: 'test', aspect: '1:1' };
const input = { nodeId: 'pending', taskId: 'task-a', status: 'success', urls: ['/one.png', '/two.png', '/three.png'], imageParams: params };

test('unconfirmed provider receipts stay distinct from running tasks', () => {
  assert.equal(canvasGenerationLogRecoveryStatus({ status: 'error', errorCode: 'provider_result_unconfirmed' }), 'unconfirmed');
  assert.equal(canvasGenerationLogRecoveryStatus({ status: 'error', errorCode: 'provider_rejected' }), 'error');
  assert.equal(canvasGenerationLogRecoveryStatus({ status: 'success' }), 'success');
  assert.equal(canvasGenerationLogRecoveryStatus({}), undefined);
  assert.equal(canvasGenerationLogRecoveryStatus({ status: 'queued', errorCode: 'provider_result_unconfirmed' }), 'queued');
});

test('detached task record inspection distinguishes pending, unconfirmed, usable success, and terminal snapshots', () => {
  assert.deepEqual(inspectCanvasTaskRecord({ status: 'pending' }), { kind: 'pending' });
  assert.deepEqual(inspectCanvasTaskRecord({ status: 'error', errorCode: 'provider_result_unconfirmed' }), { kind: 'unconfirmed' });
  assert.deepEqual(inspectCanvasTaskRecord({ status: 'success', imageUrls: ['/result.png', '/result.png'] }), { kind: 'success', imageCount: 1 });
  assert.deepEqual(inspectCanvasTaskRecord({ status: 'success', imageUrls: [] }), { kind: 'missing_output' });
  assert.deepEqual(inspectCanvasTaskRecord({ status: 'error', errorCode: 'provider_rejected' }), { kind: 'terminal' });
});

test('successful task records require image URLs before updating the canvas or checkpointing', async () => {
  let updated = false;
  let checkpointed = false;
  const result = await applyCanvasTaskRecordRecovery({
    record: { status: 'success', imageUrls: [] },
    nodeId: 'pending',
    taskId: 'task-a',
    imageParams: params,
    updateDocument: () => { updated = true; return true; },
    queueCheckpoint: () => { checkpointed = true; },
  });

  assert.deepEqual(result, { kind: 'missing_output' });
  assert.equal(updated, false);
  assert.equal(checkpointed, false);
});

test('a still-current variant task record may be pending without being classified as stale', async () => {
  const generator = load('./canvas/model').createGenerator('image', { x: 40, y: 60 });
  generator.id = 'variant-generator';
  generator.data.variantStates = [{ id: 'variant-1', instruction: 'first', status: 'running', resultIds: [], taskIds: ['task-a'] }];
  const document = normalizeDocument({ nodes: [generator], edges: [], groups: [] });
  const result = await applyCanvasTaskRecordRecovery({
    record: { status: 'pending' }, nodeId: 'variant-generator', taskId: 'task-a', imageParams: params,
    updateDocument: (updater) => updater(document) === document,
    queueCheckpoint: () => assert.fail('pending results must not create a checkpoint'),
  });
  assert.deepEqual(result, { kind: 'pending' });
});

test('a failed background document save does not queue an automatic checkpoint', async () => {
  const events = [];
  const result = await applyCanvasTaskRecordRecovery({
    record: { status: 'success', imageUrls: ['/recovered.png'] },
    nodeId: 'pending',
    taskId: 'task-a',
    imageParams: params,
    updateDocument: (updater) => {
      updater(fixture());
      events.push('save-failed');
      return false;
    },
    queueCheckpoint: () => events.push('checkpoint'),
  });

  assert.deepEqual(result, { kind: 'save_failed', taskState: 'recovered' });
  assert.deepEqual(events, ['save-failed']);
});

test('a recovered result is checkpointed only after the canvas update succeeds', async () => {
  const events = [];
  const result = await applyCanvasTaskRecordRecovery({
    record: { status: 'success', imageUrls: ['/recovered.png', '/recovered.png'] },
    nodeId: 'pending',
    taskId: 'task-a',
    imageParams: params,
    updateDocument: (updater) => {
      assert.equal(updater(fixture()).nodes[0].data.url, '/recovered.png');
      events.push('saved');
      return true;
    },
    queueCheckpoint: () => events.push('checkpoint'),
  });

  assert.deepEqual(result, { kind: 'recovered', imageCount: 1 });
  assert.deepEqual(events, ['saved', 'checkpoint']);
});

test('a saved layered image restores as one composite media node with its editable layers attached', async () => {
  const layerSet = {
    task: 'RASTER_LAYERING',
    width: 1024,
    height: 1024,
    layers: [
      { id: 'background', name: '背景', url: '/background.png', mimeType: 'image/png' },
      { id: 'foreground', name: '前景', url: '/foreground.png', mimeType: 'image/png' },
    ],
  };
  let document = fixture();
  const result = await applyCanvasTaskRecordRecovery({
    record: { status: 'error', imageUrls: ['/composite.png'], imageLayerSets: [layerSet] },
    nodeId: 'pending',
    taskId: 'task-a',
    imageParams: params,
    updateDocument: (updater) => {
      document = updater(document);
      return true;
    },
    queueCheckpoint: () => undefined,
  });

  const outputNodes = document.nodes.filter((node) => node.data.generation?.taskId === 'task-a');
  assert.deepEqual(result, { kind: 'recovered', imageCount: 1 });
  assert.equal(outputNodes.length, 1);
  assert.equal(outputNodes[0].data.url, '/composite.png');
  assert.deepEqual(outputNodes[0].data.layerSet, layerSet);
});

for (const saved of [true, false]) {
  test(`task recovery waits for asynchronous persistence ${saved ? 'commit' : 'failure'} before reporting its result`, async () => {
    let finishSave;
    const pendingSave = new Promise((resolve) => { finishSave = resolve; });
    const events = [];
    const recovery = applyCanvasTaskRecordRecovery({
      record: { status: 'success', imageUrls: ['/recovered.png'] },
      nodeId: 'pending', taskId: 'task-a', imageParams: params,
      updateDocument: async (updater) => {
        assert.equal(updater(fixture()).nodes[0].data.url, '/recovered.png');
        events.push('saving');
        return pendingSave;
      },
      queueCheckpoint: () => events.push('checkpoint'),
    });
    let reported = false;
    void recovery.then(() => { reported = true; });
    await Promise.resolve();
    assert.equal(reported, false);
    assert.deepEqual(events, ['saving']);

    finishSave(saved);
    assert.deepEqual(await recovery, saved
      ? { kind: 'recovered', imageCount: 1 }
      : { kind: 'save_failed', taskState: 'recovered' });
    assert.deepEqual(events, saved ? ['saving', 'checkpoint'] : ['saving']);
  });
}

test('unconfirmed task records stop the running indicator but remain eligible for read-only recovery', async () => {
  let checkpointed = false;
  let updatedNode;
  const result = await applyCanvasTaskRecordRecovery({
    record: { status: 'error', errorCode: 'provider_result_unconfirmed' },
    nodeId: 'pending',
    taskId: 'task-a',
    imageParams: params,
    updateDocument: (updater) => {
      updatedNode = updater(fixture()).nodes[0];
      return true;
    },
    queueCheckpoint: () => { checkpointed = true; },
  });

  assert.deepEqual(result, { kind: 'unconfirmed' });
  assert.equal(updatedNode.data.status, 'failed');
  assert.equal(updatedNode.data.statusLabel, '结果待确认');
  assert.equal(updatedNode.data.taskTracking, 'stale');
  assert.equal(canRecoverCanvasTaskInBackground(updatedNode), true);
  assert.equal(checkpointed, false);
});

test('a result for a replaced task does not update the canvas or queue a checkpoint', async () => {
  let checkpointed = false;
  const replacedTask = fixture();
  replacedTask.nodes[0].data.jobId = 'new-task';
  const result = await applyCanvasTaskRecordRecovery({
    record: { status: 'success', imageUrls: ['/old-result.png'] },
    nodeId: 'pending',
    taskId: 'task-a',
    imageParams: params,
    updateDocument: (updater) => updater(replacedTask) === replacedTask,
    queueCheckpoint: () => { checkpointed = true; },
  });

  assert.deepEqual(result, { kind: 'stale' });
  assert.equal(checkpointed, false);
});

function fixture(type = 'media') {
  const node = type === 'media' ? createMedia('image', '', '等待', { x: 10, y: 20 }) : createPrompt({ x: 10, y: 20 });
  node.id = 'pending';
  node.data.jobId = 'task-a';
  node.data.status = 'running';
  return normalizeDocument({ nodes: [node], edges: [], groups: [] });
}

test('failed and paused video nodes remain candidates for late output recovery', () => {
  const video = fixture().nodes[0];
  video.data.kind = 'video';
  for (const status of ['queued', 'running', 'completed']) {
    video.data.status = status;
    assert.equal(canRecoverCanvasTaskInBackground(video), false, status);
  }
  video.data.status = 'failed';
  assert.equal(canRecoverCanvasTaskInBackground(video), true);
  video.data.status = 'running';
  video.data.taskTracking = 'stopped';
  assert.equal(canRecoverCanvasTaskInBackground(video), true);
  video.data.url = '/already-present.mp4';
  assert.equal(canRecoverCanvasTaskInBackground(video), false);
  video.data.url = '';
  video.data.jobId = '';
  assert.equal(canRecoverCanvasTaskInBackground(video), false);
});

test('video task recovery does not turn a temporary read failure or missing output into a new task', async () => {
  let writes = 0;
  const base = {
    nodeId: 'pending', taskId: 'task-a', imageParams: params,
    updateDocument: () => { writes += 1; },
  };
  assert.deepEqual(await applyCanvasVideoTaskRecovery({ ...base, readTask: async () => { throw new Error('network'); } }), { kind: 'unavailable' });
  assert.deepEqual(await applyCanvasVideoTaskRecovery({ ...base, readTask: async () => ({ status: 'done' }) }), { kind: 'missing_output' });
  assert.deepEqual(await applyCanvasVideoTaskRecovery({ ...base, readTask: async () => ({ status: 'failed', error: 'provider failure' }) }), { kind: 'terminal' });
  assert.equal(writes, 0);
});

test('a queued Worker snapshot resumes a stale video node and its result fills that same node', async () => {
  let document = fixture();
  Object.assign(document.nodes[0].data, { kind: 'video', status: 'failed', taskTracking: 'stale' });
  const snapshots = [
    { status: 'pending', errorCode: 'VIDEO_SUBMISSION_RETRY', providerResponse: { code: 'AGNES_VIDEO_QUEUE_FULL' } },
    { status: 'done', videoUrls: ['/result.mp4'] },
  ];
  const readIds = [];
  const recover = () => applyCanvasVideoTaskRecovery({
    nodeId: 'pending', taskId: 'task-a', imageParams: params,
    readTask: async (id) => { readIds.push(id); return snapshots.shift(); },
    updateDocument: (updater) => { document = updater(document); },
  });
  assert.deepEqual(await recover(), { kind: 'pending' });
  assert.equal(document.nodes[0].data.status, 'queued');
  assert.equal(document.nodes[0].data.taskTracking, undefined);
  assert.match(document.nodes[0].data.statusLabel, /服务商队列已满/);
  assert.deepEqual(await recover(), { kind: 'recovered' });
  assert.equal(document.nodes.length, 1);
  assert.equal(document.nodes[0].id, 'pending');
  assert.equal(document.nodes[0].data.status, 'completed');
  assert.equal(document.nodes[0].data.url, '/result.mp4');
  assert.deepEqual(readIds, ['task-a', 'task-a']);
});

test('late video output cannot replace a newer task on the same node', async () => {
  const document = fixture();
  document.nodes[0].data.kind = 'video';
  document.nodes[0].data.jobId = 'new-task';
  document.nodes[0].data.generation = { taskId: 'task-a' };
  assert.equal(canvasNodeHasTask(document.nodes[0], 'task-a'), true);
  assert.equal(canvasNodeHasCurrentTask(document.nodes[0], 'task-a'), false);
  let next;
  const result = await applyCanvasVideoTaskRecovery({
    nodeId: 'pending', taskId: 'task-a', imageParams: params,
    readTask: async () => ({ status: 'done', videoUrls: ['/old-output.mp4'] }),
    updateDocument: (updater) => { next = updater(document); },
  });
  assert.deepEqual(result, { kind: 'stale' });
  assert.equal(next, document);
});

test('recovery retains every image, the placeholder identity, and its placement', () => {
  const document = recoverCanvasTask(fixture(), input);
  assert.deepEqual(document.nodes.map((node) => node.data.url), input.urls);
  assert.equal(document.nodes[0].id, 'pending');
  assert.equal(document.nodes[0].x, 10);
  assert.equal(document.nodes[0].data.status, 'completed');
  assert.ok(document.nodes.every((node) => node.data.generation.taskId === 'task-a'));
  assert.equal(document.edges.length, 2);
});

test('a layered image task restores one composite node with its editable source layers', () => {
  const layerSet = {
    task: 'RASTER_LAYERING',
    width: 1530,
    height: 2720,
    layers: [
      { id: 'background', name: '背景', url: '/background.png', mimeType: 'image/png' },
      { id: 'foreground', name: '前景 1', url: '/foreground.png', mimeType: 'image/png' },
    ],
  };
  const document = recoverCanvasTask(fixture(), {
    ...input,
    urls: ['/composite.png'],
    imageLayerSets: [layerSet],
  });
  const results = document.nodes.filter((node) => node.data.role === '生成结果');
  assert.equal(results.length, 1);
  assert.equal(results[0].data.url, '/composite.png');
  assert.deepEqual(results[0].data.layerSet, layerSet);
});

test('recovered outpaint batches retain original-pixel protection metadata on every image', () => {
  const document = fixture();
  const operation = {
    operation: 'outpaint', inputWidth: 1000, inputHeight: 700,
    outputWidth: 1200, outputHeight: 900,
    sourceRect: { x: 100, y: 100, width: 1000, height: 700 },
    sourceCanvasUrl: '/immutable-padded.png',
  };
  document.nodes[0].data.imageOperation = operation;
  const recovered = recoverCanvasTask(document, input);
  assert.equal(recovered.nodes.length, input.urls.length);
  for (const node of recovered.nodes) {
    assert.deepEqual(node.data.imageOperation, operation);
    assert.equal(node.data.nativeWidth, 1200);
    assert.equal(node.data.nativeHeight, 900);
  }
  assert.equal(document.nodes[0].data.url, '');
});

test('stale observation ends running UI state, clears timers, and preserves task recovery', () => {
  const running = fixture();
  running.nodes[0].data.progress = 45;
  running.nodes[0].data.processingStartedAt = 100;
  running.nodes[0].data.taskUpdatedAt = 200;
  const stale = markCanvasTaskObservationEnded(running, {
    nodeIds: ['pending'],
    taskId: 'task-a',
    statusLabel: '任务结果待核对',
    tracking: 'stale',
  });

  assert.equal(stale.nodes[0].data.status, 'failed');
  assert.equal(stale.nodes[0].data.statusLabel, '任务结果待核对');
  assert.equal(stale.nodes[0].data.taskTracking, 'stale');
  assert.equal(stale.nodes[0].data.jobId, 'task-a');
  assert.equal(stale.nodes[0].data.progress, undefined);
  assert.equal(stale.nodes[0].data.processingStartedAt, undefined);
  assert.equal(stale.nodes[0].data.taskUpdatedAt, undefined);
  assert.equal(canRecoverCanvasTaskInBackground(stale.nodes[0]), true);
});

test('a late error from an older task cannot overwrite a newer task on the same node', () => {
  const newer = fixture();
  newer.nodes[0].data.jobId = 'task-b';
  newer.nodes[0].data.generation = { taskId: 'task-b' };
  const result = markCanvasTaskObservationEnded(newer, {
    nodeIds: ['pending'],
    taskId: 'task-a',
    statusLabel: '旧任务结果待核对',
    tracking: 'stale',
  });

  assert.equal(result, newer);
  assert.equal(result.nodes[0].data.status, 'running');
  assert.equal(result.nodes[0].data.jobId, 'task-b');
});

test('stale angle and upscale observations retain identifiers for background reconciliation', () => {
  const angle = createAngleNode();
  angle.data.jobId = 'angle-task';
  angle.data.status = 'running';
  const upscale = createUpscaleNode();
  upscale.data.jobId = 'upscale-task';
  upscale.data.upscaleRequestId = 'request-task';
  upscale.data.status = 'running';
  const document = normalizeDocument({ nodes: [angle, upscale], edges: [], groups: [] });
  const stale = markCanvasTaskObservationEnded(document, {
    nodeIds: [angle.id, upscale.id],
    statusLabel: '任务结果待核对',
    tracking: 'stale',
  });

  for (const node of stale.nodes) {
    assert.equal(node.data.status, 'failed');
    assert.equal(node.data.taskTracking, 'stale');
    assert.equal(canRecoverCanvasTaskInBackground(node), true);
  }
  assert.equal(stale.nodes.find((node) => node.id === angle.id).data.jobId, 'angle-task');
  const recoveredUpscale = stale.nodes.find((node) => node.id === upscale.id);
  assert.equal(recoveredUpscale.data.jobId, 'upscale-task');
  assert.equal(recoveredUpscale.data.upscaleRequestId, 'request-task');
});

test('stale tasks stop showing as running but can still recover a late result', () => {
  const stalled = recoverCanvasTask(fixture(), {
    ...input,
    status: 'stalled',
    error: '长时间未收到回执，结果状态待确认',
  });
  assert.equal(stalled.nodes[0].data.status, 'failed');
  assert.equal(stalled.nodes[0].data.taskTracking, 'stale');
  assert.equal(stalled.nodes[0].data.processingStartedAt, undefined);
  assert.equal(stalled.nodes[0].data.statusLabel, '长时间未收到回执，结果状态待确认');
  assert.equal(recoverCanvasTask(stalled, { ...input, status: 'pending' }), stalled);

  const completed = recoverCanvasTask(stalled, input);
  assert.equal(completed.nodes[0].data.status, 'completed');
  assert.equal(completed.nodes[0].data.taskTracking, undefined);
});

test('a manually stopped local tracker is not restarted by a pending server snapshot', () => {
  const stopped = stopCanvasTaskTracking(fixture(), {
    nodeId: 'pending',
    taskId: 'task-a',
    statusLabel: '已停止画布等待；远端状态待确认',
  });
  assert.equal(stopped.nodes[0].data.status, 'failed');
  assert.equal(stopped.nodes[0].data.taskTracking, 'stopped');
  assert.equal(stopped.nodes[0].data.jobId, 'task-a');
  assert.equal(stopped.nodes[0].data.processingStartedAt, undefined);
  assert.equal(canRecoverCanvasTaskInBackground(stopped.nodes[0]), true);
  assert.equal(recoverCanvasTask(stopped, { ...input, status: 'pending' }), stopped);
});

test('a late successful result still fills a manually stopped task node', () => {
  const stopped = stopCanvasTaskTracking(fixture(), {
    nodeId: 'pending',
    taskId: 'task-a',
    statusLabel: '已停止等待；结果待核对',
  });
  const completed = recoverCanvasTask(stopped, input);
  assert.equal(completed.nodes[0].data.status, 'completed');
  assert.equal(completed.nodes[0].data.url, '/one.png');
  assert.equal(completed.nodes[0].data.taskTracking, undefined);
});

test('repeated recovery and HTTP completion keep node identities without duplicate images', () => {
  const recovered = recoverCanvasTask(fixture(), input);
  const ids = recovered.nodes.map((node) => node.id);
  const outputs = input.urls.map((url) => createMedia('image', url, 'HTTP result', { x: 500, y: 500 }, {
    model: 'provider-model', generation: { kind: 'image', prompt: 'prompt', params, taskId: 'task-a', createdAt: 123 },
  }));
  const merged = mergeCanvasTaskImages(recovered, 'pending', 'task-a', outputs);
  assert.deepEqual(merged.nodes.map((node) => node.id), ids);
  assert.ok(merged.nodes.every((node) => node.data.model === 'provider-model'));
  assert.equal(merged.edges.length, 2);
  assert.deepEqual(recoverCanvasTask(merged, input).nodes.map((node) => node.id), ids);
});

test('HTTP completion followed by recovery adds no duplicate nodes', () => {
  const outputs = input.urls.map((url) => createMedia('image', url, 'HTTP result', { x: 0, y: 0 }, {
    generation: { kind: 'image', prompt: '', params, taskId: 'task-a', createdAt: 123 },
  }));
  const merged = mergeCanvasTaskImages(fixture(), 'pending', 'task-a', outputs);
  assert.deepEqual(recoverCanvasTask(merged, input).nodes.map((node) => node.id), merged.nodes.map((node) => node.id));
});

test('reordered results preserve every image and its original node identity', () => {
  const recovered = recoverCanvasTask(fixture(), input);
  const identities = recovered.nodes.map((node) => [node.data.url, node.id]);
  const reordered = recoverCanvasTask(recovered, { ...input, urls: [...input.urls].reverse() });
  assert.deepEqual(reordered.nodes.map((node) => [node.data.url, node.id]), identities);
  assert.equal(reordered.edges.length, 2);
});

test('partial replies add new images without replacing earlier recovered images', () => {
  const partial = recoverCanvasTask(fixture(), { ...input, urls: ['/one.png'] });
  const extended = recoverCanvasTask(partial, { ...input, urls: ['/two.png', '/three.png'] });
  assert.deepEqual(extended.nodes.map((node) => node.data.url), input.urls);
  assert.equal(extended.nodes[0].id, 'pending');
  assert.deepEqual(recoverCanvasTask(extended, input).nodes.map((node) => node.id), extended.nodes.map((node) => node.id));
});

test('late pending and error replies cannot replace a completed image', () => {
  const completed = recoverCanvasTask(fixture(), input);
  for (const status of ['pending', 'error']) assert.equal(recoverCanvasTask(completed, { ...input, status }), completed);
});

test('late replies from an old task cannot affect a retry or deleted node', () => {
  const retry = fixture();
  retry.nodes[0].data.jobId = 'new-task';
  for (const status of ['pending', 'error', 'success']) assert.equal(recoverCanvasTask(retry, { ...input, status }), retry);
  const deleted = normalizeDocument(null);
  assert.equal(recoverCanvasTask(deleted, input), deleted);
  assert.equal(mergeCanvasTaskImages(deleted, 'pending', 'task-a', fixture().nodes), deleted);
});

test('Agent recovery retains all outputs and completion does not duplicate them', () => {
  const document = recoverCanvasTask(fixture('prompt'), input);
  assert.equal(document.nodes.length, 4);
  assert.equal(document.edges.length, 3);
  assert.equal(document.nodes[0].data.status, 'completed');
  const outputs = input.urls.map((url) => createMedia('image', url, 'Agent result', { x: 0, y: 0 }, {
    generation: { kind: 'image', prompt: '', params, taskId: 'task-a', parentNodeId: 'pending', createdAt: 123 },
  }));
  assert.deepEqual(mergeCanvasTaskImages(document, 'pending', 'task-a', outputs).nodes.map((node) => node.id), document.nodes.map((node) => node.id));
});

test('video recovery updates only its video placeholder', () => {
  const video = fixture(); video.nodes[0].data.kind = 'video';
  const result = recoverCanvasTask(video, { ...input, urls: ['/video.mp4'] });
  assert.equal(result.nodes.length, 1);
  assert.equal(result.nodes[0].data.url, '/video.mp4');
  assert.equal(result.nodes[0].data.kind, 'video');
});

test('node task identities include alternate persisted ids and active tracking excludes stopped work', () => {
  const node = fixture().nodes[0];
  node.data.jobId = 'worker-task';
  node.data.generation = { taskId: 'request-task' };
  node.data.upscaleRequestId = 'upscale-request';
  assert.deepEqual(canvasNodeTaskIds(node), ['worker-task', 'request-task', 'upscale-request']);
  for (const taskId of canvasNodeTaskIds(node)) assert.equal(canvasNodeHasTask(node, taskId), true);
  assert.equal(canvasNodeIsActivelyTrackingTask(node), true);
  assert.equal(canvasNodeCanStopTask(node, 'request-task'), true);
  node.data.taskTracking = 'stopped';
  assert.equal(canvasNodeIsActivelyTrackingTask(node), false);
  assert.equal(canvasNodeCanStopTask(node, 'request-task'), false);
});

test('ending observation marks a matching running local-edit mask as unconfirmed', () => {
  const source = createMedia('image', '/source.png', 'source', { x: 0, y: 0 });
  source.id = 'source';
  source.data.mask = { url: '/mask.png', status: 'running', taskId: 'task-a' };
  const pending = fixture().nodes[0];
  const document = normalizeDocument({ nodes: [source, pending], edges: [], groups: [] });

  const stopped = markCanvasTaskObservationEnded(document, {
    nodeIds: ['pending'], taskId: 'task-a', statusLabel: '已停止画布等待；远端状态仍待确认', tracking: 'stopped',
  });

  assert.equal(stopped.nodes.find((node) => node.id === 'pending').data.taskTracking, 'stopped');
  assert.equal(stopped.nodes.find((node) => node.id === 'source').data.mask.status, 'unconfirmed');
  assert.equal(stopped.nodes.find((node) => node.id === 'source').data.mask.error, '已停止画布等待；远端状态仍待确认');

  const recovered = recoverCanvasTask(document, {
    nodeId: 'pending', taskId: 'task-a', status: 'stalled', urls: [],
    error: '超时，结果状态待确认', imageParams: params,
  });
  assert.equal(recovered.nodes.find((node) => node.id === 'source').data.mask.status, 'unconfirmed');
  assert.equal(recovered.nodes.find((node) => node.id === 'source').data.mask.error, '超时，结果状态待确认');
});

test('variant task ids survive refresh enumeration and stop only the matching active variant', () => {
  const generator = load('./canvas/model').createGenerator('image', { x: 40, y: 60 });
  generator.id = 'variant-generator';
  generator.data.status = 'running';
  generator.data.variantBatchId = 'batch-a';
  generator.data.variantStates = [
    { id: 'variant-1', instruction: 'first', status: 'running', resultIds: [], taskIds: ['task-a'], updatedAt: 100 },
    { id: 'variant-2', instruction: 'second', status: 'running', resultIds: [], taskIds: ['task-b'], updatedAt: 200 },
  ];
  const document = normalizeDocument({ nodes: [generator], edges: [], groups: [] });

  assert.deepEqual(canvasBackgroundTaskTargets(document.nodes), [
    { nodeId: 'variant-generator', taskId: 'task-a' },
    { nodeId: 'variant-generator', taskId: 'task-b' },
  ]);
  assert.equal(canvasNodeTracksTask(document.nodes[0], 'task-a'), true);
  assert.equal(canvasNodeHasCurrentTask(document.nodes[0], 'task-a'), true);
  assert.equal(canvasNodeHasCurrentTask(document.nodes[0], 'old-task'), false);
  const stopped = stopCanvasTaskTracking(document, {
    nodeId: 'variant-generator', taskId: 'task-a', statusLabel: '已停止本机等待，结果待确认',
  });
  assert.equal(stopped.nodes[0].data.variantStates[0].status, 'failed');
  assert.equal(stopped.nodes[0].data.variantStates[0].taskTracking, 'stopped');
  assert.equal(stopped.nodes[0].data.variantStates[1].status, 'running');
  assert.deepEqual(canvasBackgroundTaskTargets(stopped.nodes), [
    { nodeId: 'variant-generator', taskId: 'task-a' },
    { nodeId: 'variant-generator', taskId: 'task-b' },
  ]);
});

test('current generator task matching keeps legacy ids without reviving an old variant attempt', () => {
  const generator = load('./canvas/model').createGenerator('image', { x: 40, y: 60 });
  generator.id = 'variant-generator';
  generator.data.generation = { taskId: 'legacy-current-task' };
  generator.data.variantStates = [
    { id: 'variant-1', instruction: 'first', status: 'running', resultIds: [], taskIds: ['old-attempt', 'current-attempt'] },
  ];

  assert.equal(canvasNodeHasCurrentTask(generator, 'legacy-current-task'), true);
  assert.equal(canvasNodeHasCurrentTask(generator, 'current-attempt'), true);
  assert.equal(canvasNodeHasCurrentTask(generator, 'old-attempt'), false);
  generator.data.generation.taskId = 'old-attempt';
  assert.equal(canvasNodeHasTask(generator, 'old-attempt'), true);
  assert.equal(canvasNodeHasCurrentTask(generator, 'old-attempt'), false);
});

test('variant presentation preserves the stopped marker after another variant changes', () => {
  const generator = load('./canvas/model').createGenerator('image', { x: 40, y: 60 });
  generator.id = 'variant-generator';
  generator.data.variantRequirements = ['first', 'second'];
  generator.data.variantStates = [
    { id: 'variant-1', instruction: 'first', status: 'failed', resultIds: [], taskIds: ['task-a'], taskTracking: 'stopped' },
    { id: 'variant-2', instruction: 'second', status: 'running', resultIds: [], taskIds: ['task-b'] },
  ];
  const visibleStates = variantStatesFor(generator);
  assert.equal(visibleStates[0].taskTracking, 'stopped');
  assert.equal(visibleStates[1].taskTracking, undefined);
});

test('image variant recovery restores only its own output and is idempotent after refresh', () => {
  const generator = load('./canvas/model').createGenerator('image', { x: 40, y: 60 });
  generator.id = 'variant-generator';
  generator.data.status = 'running';
  generator.data.variantBatchId = 'batch-a';
  generator.data.params = params;
  generator.data.variantStates = [
    { id: 'variant-1', instruction: 'first', status: 'running', resultIds: [], taskIds: ['task-a'], updatedAt: 100 },
    { id: 'variant-2', instruction: 'second', status: 'running', resultIds: [], taskIds: ['task-b'], updatedAt: 200 },
  ];
  const document = normalizeDocument({ nodes: [generator], edges: [], groups: [] });
  const recovered = recoverCanvasTask(document, {
    nodeId: 'variant-generator', taskId: 'task-a', status: 'success', urls: ['/variant-a.png'], imageParams: params,
  });

  assert.equal(recovered.nodes.find((node) => node.id === 'variant-generator').data.variantStates[0].status, 'completed');
  assert.equal(recovered.nodes.find((node) => node.id === 'variant-generator').data.variantStates[1].status, 'running');
  const output = recovered.nodes.find((node) => node.data.url === '/variant-a.png');
  assert.ok(output);
  assert.equal(output.data.generation.taskId, 'task-a');
  assert.equal(output.data.generation.variantIndex, 0);
  assert.deepEqual(recovered.nodes.find((node) => node.id === 'variant-generator').data.variantStates[0].resultIds, [output.id]);
  assert.equal(recovered.edges.filter((edge) => edge.target === output.id).length, 1);

  const repeated = recoverCanvasTask(recovered, {
    nodeId: 'variant-generator', taskId: 'task-a', status: 'success', urls: ['/variant-a.png'], imageParams: params,
  });
  assert.equal(repeated.nodes.filter((node) => node.data.url === '/variant-a.png').length, 1);
  assert.equal(repeated.edges.filter((edge) => edge.target === output.id).length, 1);
});

test('image variant recovery attaches late layer metadata to its existing composite node', () => {
  const generator = load('./canvas/model').createGenerator('image', { x: 40, y: 60 });
  generator.id = 'variant-generator';
  generator.data.status = 'running';
  generator.data.variantBatchId = 'batch-a';
  generator.data.params = params;
  generator.data.variantStates = [
    { id: 'variant-1', instruction: 'first', status: 'running', resultIds: [], taskIds: ['task-a'], updatedAt: 100 },
  ];
  const existing = createMedia('image', '/variant-a.png', '图片变体 1-1', { x: 500, y: 60 }, {
    role: '变体结果',
    generation: { kind: 'image', prompt: 'first', params, taskId: 'task-a', createdAt: 100 },
  });
  existing.id = 'existing-composite';
  const document = normalizeDocument({ nodes: [generator, existing], edges: [], groups: [] });
  const layerSet = {
    task: 'RASTER_LAYERING', width: 1530, height: 2720,
    layers: [{ id: 'background', name: '背景', url: '/background.png', mimeType: 'image/png' }],
  };

  const recovered = recoverCanvasTask(document, {
    nodeId: 'variant-generator', taskId: 'task-a', status: 'success',
    urls: ['/variant-a.png'], imageLayerSets: [layerSet], imageParams: params,
  });
  const output = recovered.nodes.find((node) => node.id === 'existing-composite');

  assert.deepEqual(output.data.layerSet, layerSet);
  assert.equal(recovered.nodes.filter((node) => node.data.url === '/variant-a.png').length, 1);
  assert.equal(recovered.edges.filter((edge) => edge.target === 'existing-composite').length, 1);
});

test('late task from a previous variant retry cannot complete the latest attempt', () => {
  const generator = load('./canvas/model').createGenerator('image', { x: 40, y: 60 });
  generator.id = 'variant-generator';
  generator.data.variantBatchId = 'batch-a';
  generator.data.variantStates = [{ id: 'variant-1', instruction: 'first', status: 'running', resultIds: [], taskIds: ['task-old', 'task-new'] }];
  const document = normalizeDocument({ nodes: [generator], edges: [], groups: [] });
  const result = recoverCanvasTask(document, {
    nodeId: 'variant-generator', taskId: 'task-old', status: 'success', urls: ['/old.png'], imageParams: params,
  });
  assert.equal(result, document);
  assert.deepEqual(canvasBackgroundTaskTargets(document.nodes), [{ nodeId: 'variant-generator', taskId: 'task-new' }]);
});

test('late video variant recovery updates its original generator batch but cannot overwrite a newer batch', () => {
  const generator = load('./canvas/model').createGenerator('video', { x: 0, y: 0 });
  generator.id = 'generator';
  generator.data.variantBatchId = 'original-batch';
  generator.data.status = 'failed';
  generator.data.variantStates = [{
    id: 'variant', instruction: '原镜头', status: 'failed', progress: 0, error: 'old polling error',
    taskIds: ['task-a'], resultIds: ['pending'],
  }];
  const video = fixture().nodes[0];
  video.data.kind = 'video';
  video.data.status = 'failed';
  video.data.generation = { kind: 'video', prompt: '原镜头', params: { kind: 'video', model: 'test' },
    sourceGeneratorId: generator.id, variantIndex: 0, variantBatchId: 'original-batch' };
  const document = normalizeDocument({ nodes: [generator, video], edges: [], groups: [] });
  const result = recoverCanvasTask(document, { ...input, urls: ['/video.mp4'] });
  assert.equal(result.nodes[0].data.status, 'completed');
  assert.equal(result.nodes[0].data.variantStates[0].status, 'completed');
  assert.equal(result.nodes[0].data.variantStates[0].error, undefined);
  assert.deepEqual(result.nodes[0].data.variantStates[0].resultIds, ['pending']);
  assert.equal(result.nodes[1].data.url, '/video.mp4');

  document.nodes[0].data.variantBatchId = 'new-batch';
  const newer = recoverCanvasTask(document, { ...input, urls: ['/video.mp4'] });
  assert.equal(newer.nodes[0], document.nodes[0]);
  assert.equal(newer.nodes[0].data.variantStates[0].status, 'failed');
});

test('upscale recovery prefers an existing output over any local Worker status', () => {
  for (const status of ['processing', 'failed', 'cancelled']) {
    assert.equal(canvasUpscaleRecoveryStatus({ status }, { status: 'success' }, false), 'succeeded');
    assert.equal(canvasUpscaleRecoveryStatus({ status }, null, true), 'succeeded');
  }
  assert.equal(canvasUpscaleRecoveryStatus({ status: 'processing' }, { status: 'error' }, false), 'processing');
  assert.equal(canvasUpscaleRecoveryStatus(null, { status: 'pending' }, false), 'processing');
});

test('upscale recovery stops local waiting without reopening submission after a timeout or local cancellation', () => {
  const node = createUpscaleNode({ x: 40, y: 60 });
  Object.assign(node.data, { status: 'running', upscaleRequestId: 'request-key', jobId: 'worker-task', processingStartedAt: 1000 });
  const document = normalizeDocument({ nodes: [node], edges: [], groups: [] });
  const target = { nodeId: node.id, taskId: 'worker-task', requestId: 'request-key' };
  const timeout = { status: 'failed', errorCode: 'TASK_TIMEOUT', providerTaskId: 'remote-job' };
  const cancelled = { status: 'cancelled', providerTaskId: 'remote-job' };
  const lostReceipt = { status: 'error', errorCode: 'provider_result_unconfirmed' };
  for (const [snapshot, log] of [[timeout, null], [cancelled, null], [null, lostReceipt]]) {
    const status = canvasUpscaleRecoveryStatus(snapshot, log, false);
    assert.equal(status, 'unconfirmed');
    const stopped = recoverCanvasUpscaleTask(document, { ...target, status });
    assert.equal(stopped.nodes[0].data.status, 'failed');
    assert.equal(stopped.nodes[0].data.processingStartedAt, undefined);
    assert.equal(canvasUpscaleTaskRequiresRecovery(stopped.nodes[0]), true);
    assert.equal(recoverCanvasUpscaleTask(stopped, { ...target, status }), stopped);
    const recovered = recoverCanvasUpscaleTask(stopped, { ...target, status: 'succeeded', imageUrl: '/late.png' });
    assert.equal(recovered.nodes[0].data.url, '/late.png');
    assert.equal(recovered.nodes[0].data.status, 'completed');
  }
});

test('a legacy upscale pending without a Worker snapshot has a bounded local spinner', () => {
  const node = createUpscaleNode();
  Object.assign(node.data, { status: 'running', upscaleRequestId: 'request-key', processingStartedAt: 1000 });
  const document = normalizeDocument({ nodes: [node], edges: [], groups: [] });
  const target = { nodeId: node.id, taskId: 'request-key', requestId: 'request-key', status: 'processing' };
  assert.equal(recoverCanvasUpscaleTask(document, { ...target, now: 1000 + 239_999 }), document);
  const ended = recoverCanvasUpscaleTask(document, { ...target, now: 1000 + 240_000 });
  assert.equal(ended.nodes[0].data.taskTracking, 'stale');
  assert.equal(canvasUpscaleTaskRequiresRecovery(ended.nodes[0]), true);
});

test('reopening the canvas cannot make an unresolved upscale with no ID re-submittable', () => {
  const upscale = createUpscaleNode();
  upscale.data.status = 'running';
  const document = normalizeDocument({ nodes: [upscale], edges: [], groups: [] });
  const { document: reopened } = load('./canvas/model').recoverInterruptedCanvasDocument(document);
  assert.equal(reopened.nodes[0].data.status, 'failed');
  assert.equal(reopened.nodes[0].data.taskTracking, 'stale');
  assert.equal(canvasUpscaleTaskIdentityMissing(reopened.nodes[0]), true);
  assert.deepEqual(canvasBackgroundTaskTargets(reopened.nodes), []);
  assert.equal(canvasUpscaleTaskIdentityMissing(normalizeDocument(reopened).nodes[0]), true);
});

test('upscale task snapshots update the existing node only after a retained output is available', () => {
  const upscale = load('./canvas/model').createUpscaleNode({ x: 40, y: 60 });
  upscale.id = 'upscale-node';
  upscale.data.status = 'running';
  upscale.data.jobId = 'worker-task';
  upscale.data.upscaleRequestId = 'request-key';
  const document = normalizeDocument({ nodes: [upscale], edges: [], groups: [] });
  const pending = recoverCanvasUpscaleTask(document, {
    nodeId: 'upscale-node', taskId: 'worker-task', requestId: 'request-key', status: 'processing',
  });
  assert.equal(pending, document);

  const completed = recoverCanvasUpscaleTask(document, {
    nodeId: 'upscale-node', taskId: 'worker-task', requestId: 'request-key', status: 'succeeded',
    imageUrl: '/upscaled.png', modelName: 'Cloud Upscaler',
  });
  assert.equal(completed.nodes.length, 1);
  assert.equal(completed.edges, document.edges);
  assert.equal(completed.nodes[0].id, 'upscale-node');
  assert.equal(completed.nodes[0].data.url, '/upscaled.png');
  assert.equal(completed.nodes[0].data.model, 'Cloud Upscaler');
  assert.equal(completed.nodes[0].data.resultSource, 'upscale-node');
  assert.equal(completed.nodes[0].data.status, 'completed');
  assert.equal(completed.nodes[0].data.generation.taskId, 'request-key');
  assert.equal(recoverCanvasUpscaleTask(completed, {
    nodeId: 'upscale-node', taskId: 'worker-task', requestId: 'request-key', status: 'succeeded', imageUrl: '/upscaled.png',
  }), completed);
});

test('queued upscale requests recover by their current request id, not an older generation id', () => {
  const upscale = createUpscaleNode({ x: 40, y: 60 });
  upscale.id = 'upscale-node';
  upscale.data.status = 'queued';
  upscale.data.upscaleRequestId = 'current-request';
  upscale.data.generation = { kind: 'image', operation: 'upscale', taskId: 'previous-request' };
  const document = normalizeDocument({ nodes: [upscale], edges: [], groups: [] });

  assert.equal(canvasUpscaleTaskRequiresRecovery(document.nodes[0]), true);
  assert.equal(canRecoverCanvasTaskInBackground(document.nodes[0]), true);
  assert.deepEqual(canvasBackgroundTaskTargets(document.nodes), [
    { nodeId: 'upscale-node', taskId: 'current-request' },
  ]);
});

test('upscale recovery falls back to the generation log when a succeeded Worker snapshot has no image URL', () => {
  const upscale = createUpscaleNode({ x: 40, y: 60 });
  upscale.id = 'upscale-node';
  upscale.data.status = 'running';
  upscale.data.jobId = 'worker-task';
  upscale.data.upscaleRequestId = 'request-key';
  const document = normalizeDocument({ nodes: [upscale], edges: [], groups: [] });
  const snapshot = { task: { status: 'succeeded', localImageUrl: '', remoteImageUrl: '' }, images: [] };
  const imageUrl = canvasUpscaleTaskImageUrl(snapshot, { imageUrls: ['/stored/upscaled.png'] });

  const recovered = recoverCanvasUpscaleTask(document, {
    nodeId: 'upscale-node', taskId: 'worker-task', requestId: 'request-key', status: 'succeeded', imageUrl,
  });
  assert.equal(recovered.nodes[0].data.url, '/stored/upscaled.png');
  assert.equal(recovered.nodes[0].data.status, 'completed');
});

test('a completed upscale without a recoverable image URL stops the spinner but keeps late recovery enabled', () => {
  const upscale = createUpscaleNode({ x: 40, y: 60 });
  upscale.id = 'upscale-node';
  upscale.data.status = 'running';
  upscale.data.jobId = 'worker-task';
  upscale.data.upscaleRequestId = 'request-key';
  upscale.data.url = '/previous.png';
  const document = normalizeDocument({ nodes: [upscale], edges: [], groups: [] });

  const recovered = recoverCanvasUpscaleTask(document, {
    nodeId: 'upscale-node', taskId: 'worker-task', requestId: 'request-key', status: 'succeeded',
  });
  assert.equal(recovered.nodes[0].data.status, 'failed');
  assert.match(recovered.nodes[0].data.statusLabel, /图片地址暂不可用/u);
  assert.equal(recovered.nodes[0].data.taskTracking, 'stale');
  assert.equal(recovered.nodes[0].data.url, '/previous.png');
  assert.equal(canRecoverCanvasTaskInBackground(recovered.nodes[0]), true);
  assert.equal(normalizeDocument(recovered).nodes[0].data.status, 'failed', 'normalization must not present the retained old image as the new completed result');
  assert.equal(recoverCanvasUpscaleTask(recovered, {
    nodeId: 'upscale-node', taskId: 'worker-task', requestId: 'request-key', status: 'succeeded',
  }), recovered, 'a late no-URL receipt cannot downgrade a completed recovery');
});

test('an explicit upscale rejection unlocks manual submission without promoting an older image', () => {
  const upscale = createUpscaleNode({ x: 40, y: 60 });
  Object.assign(upscale.data, { status: 'failed', taskTracking: 'stale', jobId: 'worker-task', upscaleRequestId: 'request-key', url: '/previous.png' });
  const document = normalizeDocument({ nodes: [upscale], edges: [], groups: [] });
  const receipt = { status: 'failed', errorCode: 'INSUFFICIENT_BALANCE', retryDisposition: 'explicit_rejection' };
  const status = canvasUpscaleRecoveryStatus(receipt, null, false);
  assert.equal(status, 'failed');
  assert.equal(canvasUpscaleRecoveryStatus({ ...receipt, providerTaskId: 'remote' }, null, false), 'unconfirmed');
  assert.equal(canvasUpscaleRecoveryStatus(null, { status: 'error', errorCode: 'upscale_provider_failed' }, false), 'failed');

  const terminal = recoverCanvasUpscaleTask(document, {
    nodeId: upscale.id, taskId: 'worker-task', requestId: 'request-key', status, error: 'Provider rejected',
  });
  assert.equal(terminal.nodes[0].data.status, 'failed');
  assert.equal(terminal.nodes[0].data.url, '/previous.png');
  assert.equal(terminal.nodes[0].data.taskTracking, undefined);
  assert.equal(canRecoverCanvasTaskInBackground(terminal.nodes[0]), false);
  assert.equal(normalizeDocument(terminal).nodes[0].data.status, 'failed');
});

test('upscale generation logs recover accepted results when no Worker task id was returned', () => {
  const upscale = load('./canvas/model').createUpscaleNode({ x: 40, y: 60 });
  upscale.id = 'upscale-node';
  upscale.data.status = 'running';
  upscale.data.upscaleRequestId = 'request-key';
  const document = normalizeDocument({ nodes: [upscale], edges: [], groups: [] });

  assert.deepEqual(canvasBackgroundTaskTargets(document.nodes), [{ nodeId: 'upscale-node', taskId: 'request-key' }]);
  const recovered = recoverCanvasUpscaleTask(document, {
    nodeId: 'upscale-node', taskId: 'request-key', requestId: 'request-key', status: 'succeeded', imageUrl: '/stored/upscaled.png',
  });
  assert.equal(recovered.nodes[0].data.url, '/stored/upscaled.png');
  assert.equal(recovered.nodes[0].data.status, 'completed');
  assert.equal(recovered.nodes[0].data.upscaleRequestId, 'request-key');
});

test('running upscale retries with a retained image URL are still recovered from task results', () => {
  const upscale = createUpscaleNode({ x: 40, y: 60 });
  upscale.id = 'upscale-node';
  upscale.data.status = 'running';
  upscale.data.jobId = 'worker-task';
  upscale.data.upscaleRequestId = 'request-key';
  upscale.data.url = '/previous.png';
  const document = normalizeDocument({ nodes: [upscale], edges: [], groups: [] });

  assert.equal(canRecoverCanvasTaskInBackground(upscale), true);
  assert.equal(canvasNodeIsActivelyTrackingTask(upscale), true);
  assert.deepEqual(canvasBackgroundTaskTargets(document.nodes), [{ nodeId: 'upscale-node', taskId: 'worker-task' }]);

  const imageUrl = canvasUpscaleTaskImageUrl(null, { imageUrls: ['/replacement.png'] });
  const recovered = recoverCanvasUpscaleTask(document, {
    nodeId: 'upscale-node', taskId: 'worker-task', requestId: 'request-key', status: 'succeeded', imageUrl,
  });
  assert.equal(recovered.nodes[0].data.url, '/replacement.png');
  assert.equal(recovered.nodes[0].data.status, 'completed');
});

test('a replacement upscale result cannot reuse the previous result mask', () => {
  const upscale = load('./canvas/model').createUpscaleNode();
  upscale.id = 'upscale-node';
  upscale.data.status = 'running';
  upscale.data.jobId = 'worker-task';
  upscale.data.upscaleRequestId = 'request-key';
  upscale.data.url = '/previous.png';
  upscale.data.mask = { url: '/previous-mask.png', status: 'pending' };
  const document = normalizeDocument({ nodes: [upscale], edges: [], groups: [] });
  const output = { nodeId: upscale.id, taskId: 'worker-task', requestId: 'request-key', status: 'succeeded' };

  const same = recoverCanvasUpscaleTask(document, { ...output, imageUrl: '/previous.png' });
  assert.equal(same.nodes[0].data.mask.url, '/previous-mask.png');
  const replaced = recoverCanvasUpscaleTask(document, { ...output, imageUrl: '/replacement.png' });
  assert.equal(replaced.nodes[0].data.url, '/replacement.png');
  assert.equal(replaced.nodes[0].data.mask, undefined);
  assert.deepEqual(replaced.nodes[0].data.params, document.nodes[0].data.params);
});

test('an upscale request key alone survives refresh normalization and remains recoverable', () => {
  const upscale = createUpscaleNode({ x: 40, y: 60 });
  upscale.id = 'upscale-node';
  upscale.data.status = 'running';
  upscale.data.upscaleRequestId = 'request-key';
  const document = normalizeDocument({ nodes: [upscale], edges: [], groups: [] });

  const recovered = load('./canvas/model').recoverInterruptedCanvasDocument(document);
  assert.equal(recovered.document.nodes[0].data.status, 'failed');
  assert.equal(recovered.document.nodes[0].data.taskTracking, 'stale');
  assert.deepEqual(canvasBackgroundTaskTargets(recovered.document.nodes), [{ nodeId: 'upscale-node', taskId: 'request-key' }]);
});

test('a previous Worker task cannot overwrite a newly started upscale retry with its retained image URL', () => {
  const upscale = createUpscaleNode({ x: 40, y: 60 });
  upscale.id = 'upscale-node';
  upscale.data.status = 'running';
  upscale.data.jobId = undefined;
  upscale.data.upscaleRequestId = 'new-request-key';
  upscale.data.url = '/previous.png';
  upscale.data.generation = { kind: 'image', operation: 'upscale', taskId: 'new-request-key' };
  const document = normalizeDocument({ nodes: [upscale], edges: [], groups: [] });

  assert.equal(recoverCanvasUpscaleTask(document, {
    nodeId: 'upscale-node', taskId: 'old-worker-task', requestId: 'new-request-key',
    status: 'succeeded', imageUrl: '/old-result.png',
  }), document);
});

test('an unconfirmed upscale receipt stops the spinner but preserves read-only recovery identity', () => {
  const upscale = createUpscaleNode({ x: 40, y: 60 });
  upscale.id = 'upscale-node';
  upscale.data.status = 'running';
  upscale.data.jobId = 'worker-task';
  upscale.data.upscaleRequestId = 'request-key';
  upscale.data.url = '/previous.png';
  const document = normalizeDocument({ nodes: [upscale], edges: [], groups: [] });

  const unconfirmed = markCanvasTaskObservationEnded(document, {
    nodeIds: ['upscale-node'], taskId: 'request-key',
    statusLabel: '本机等待已结束，服务商结果待确认；正在后台恢复，请勿重复提交', tracking: 'stale',
  });
  assert.equal(unconfirmed.nodes[0].data.status, 'failed');
  assert.equal(unconfirmed.nodes[0].data.taskTracking, 'stale');
  assert.equal(unconfirmed.nodes[0].data.upscaleRequestId, 'request-key');
  assert.equal(unconfirmed.nodes[0].data.jobId, 'worker-task');
  assert.equal(unconfirmed.nodes[0].data.url, '/previous.png');
  assert.equal(canvasUpscaleTaskRequiresRecovery(unconfirmed.nodes[0]), true);
  assert.equal(canRecoverCanvasTaskInBackground(unconfirmed.nodes[0]), true);
});

test('stopping upscale observation keeps the previous image but still allows late-result recovery', () => {
  const upscale = createUpscaleNode({ x: 40, y: 60 });
  upscale.id = 'upscale-node';
  upscale.data.status = 'running';
  upscale.data.jobId = 'worker-task';
  upscale.data.upscaleRequestId = 'request-key';
  upscale.data.url = '/previous.png';
  upscale.data.processingStartedAt = 123;
  const document = normalizeDocument({ nodes: [upscale], edges: [], groups: [] });

  const stopped = stopCanvasTaskTracking(document, {
    nodeId: 'upscale-node', taskId: 'worker-task', statusLabel: '已停止等待；结果待核对',
  });
  assert.equal(stopped.nodes[0].data.status, 'failed');
  assert.equal(stopped.nodes[0].data.taskTracking, 'stopped');
  assert.equal(stopped.nodes[0].data.processingStartedAt, undefined);
  assert.equal(stopped.nodes[0].data.url, '/previous.png');
  assert.equal(canRecoverCanvasTaskInBackground(stopped.nodes[0]), true);
});

test('upscale failures preserve the node and stale task snapshots are ignored', () => {
  const upscale = load('./canvas/model').createUpscaleNode();
  upscale.id = 'upscale-node';
  upscale.data.status = 'running';
  upscale.data.jobId = 'new-worker-task';
  upscale.data.upscaleRequestId = 'new-request-key';
  const document = normalizeDocument({ nodes: [upscale], edges: [], groups: [] });
  assert.equal(recoverCanvasUpscaleTask(document, {
    nodeId: 'upscale-node', taskId: 'old-worker-task', requestId: 'new-request-key', status: 'succeeded', imageUrl: '/old.png',
  }), document);
  const failed = recoverCanvasUpscaleTask(document, {
    nodeId: 'upscale-node', taskId: 'new-worker-task', requestId: 'new-request-key', status: 'failed', error: 'Provider failed',
  });
  assert.equal(failed.nodes[0].id, 'upscale-node');
  assert.equal(failed.nodes[0].data.status, 'failed');
  assert.equal(failed.nodes[0].data.statusLabel, 'Provider failed');
  assert.equal(failed.nodes[0].data.progress, undefined);
});

test('a missing video task record ends local tracking without claiming provider failure', () => {
  const video = fixture();
  video.nodes[0].data.kind = 'video';
  video.nodes[0].data.progress = 0;
  video.nodes[0].data.processingStartedAt = 123;
  const message = '后台任务记录已丢失，服务商状态未知；请核对生成记录后再操作，避免重复提交';
  const result = recoverCanvasTask(video, {
    ...input,
    status: 'error',
    urls: [],
    error: message,
  });

  assert.equal(result.nodes[0].data.status, 'failed');
  assert.equal(result.nodes[0].data.progress, undefined);
  assert.equal(result.nodes[0].data.processingStartedAt, undefined);
  assert.equal(result.nodes[0].data.statusLabel, message);
});

test('a temporarily missing video snapshot stays queued and can recover the original task', () => {
  const video = fixture();
  video.nodes[0].data.kind = 'video';
  video.nodes[0].data.status = 'queued';
  video.nodes[0].data.statusLabel = '服务商已接收，等待排队';

  const unavailable = retainCanvasVideoTaskAfterMissingSnapshot(video, { nodeId: 'pending', taskId: 'task-a' });
  assert.equal(unavailable.nodes[0].data.status, 'queued');
  assert.equal(unavailable.nodes[0].data.statusLabel, '任务状态暂不可用，正在重新查询');
  assert.equal(retainCanvasVideoTaskAfterMissingSnapshot(unavailable, { nodeId: 'pending', taskId: 'task-a' }), unavailable);

  const observedPending = recoverCanvasTask(unavailable, { ...input, status: 'pending', urls: [] });
  assert.equal(observedPending.nodes[0].data.status, 'running');
  const completed = recoverCanvasTask(observedPending, { ...input, status: 'success', urls: ['/finished.mp4'] });
  assert.equal(completed.nodes[0].data.status, 'completed');
  assert.equal(completed.nodes[0].data.url, '/finished.mp4');
});

test('video snapshot retry delay backs off and caps at thirty seconds', () => {
  assert.deepEqual([1, 2, 3, 4, 20].map(canvasVideoTaskSnapshotRetryDelayMs), [5000, 10000, 20000, 30000, 30000]);
});

test('a missing video snapshot becomes stale after the shared task attention window', () => {
  const startedAt = 1_000;
  assert.equal(canvasVideoTaskSnapshotExpired(startedAt, startedAt + 15 * 60_000 - 1), false);
  assert.equal(canvasVideoTaskSnapshotExpired(startedAt, startedAt + 15 * 60_000), true);
  assert.equal(canvasVideoTaskSnapshotExpired(0, startedAt + 15 * 60_000), false);
});

test('audio generation logs resolve their existing audio node by task and node lineage', () => {
  const audio = createMedia('audio', '/voice.mp3', '配音', { x: 10, y: 20 });
  audio.id = 'audio-node';
  audio.data.jobId = 'audio-task';
  const document = normalizeDocument({ nodes: [audio], edges: [], groups: [] });
  assert.equal(canvasNodeForGenerationLog(document, { id: 'log-1', taskId: 'audio-task', mode: 'audio', mediaKind: 'audio', prompt: '旁白' })?.id, 'audio-node');
  assert.equal(canvasNodeForGenerationLog(document, { id: 'log-2', mode: 'audio', mediaKind: 'audio', nodeId: 'audio-node', prompt: '旁白' })?.id, 'audio-node');
});

test('audio generation logs resolve their preserved recovery draft by source task', () => {
  const recoveryDraft = createMedia('audio', '', '恢复的配音草稿', { x: 10, y: 20 }, {
    status: 'draft',
    recoveryTaskId: 'audio-task-unknown',
    speechDraft: { text: '旁白', modelId: 'auto' },
  });
  recoveryDraft.id = 'audio-recovery-node';
  const document = normalizeDocument({ nodes: [recoveryDraft], edges: [], groups: [] });

  assert.equal(canvasNodeForGenerationLog(document, {
    id: 'audio-log',
    taskId: 'audio-task-unknown',
    mode: 'audio',
    mediaKind: 'audio',
    prompt: '旁白',
  })?.id, 'audio-recovery-node');
});
