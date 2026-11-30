import assert from 'node:assert/strict';
import test from 'node:test';
import { createTsRequire } from './ts-require.mjs';

const { deriveCanvasTaskNextAction } = createTsRequire(process.cwd())('./lib/canvas/task-next-action');

const image = (overrides = {}) => ({
  id: overrides.id || 'image-task',
  status: overrides.status || 'success',
  mode: 'image',
  mediaKind: 'image',
  ...overrides,
});

test('task action prioritizes read-only confirmation over other work', () => {
  assert.deepEqual(deriveCanvasTaskNextAction([
    image({ id: 'check', status: 'error', errorCode: 'provider_result_unconfirmed' }),
    image({ id: 'restore', status: 'error', errorCode: 'provider_rejected' }),
    image({ id: 'running', status: 'pending' }),
  ]), {
    kind: 'check',
    count: 1,
    filter: 'attention',
    title: '有 1 条结果待核对',
    detail: '只读取原任务记录，确认前不会重复提交。',
    buttonLabel: '查看待核对',
  });
});

test('task action explains that an unconfirmed audio request may already be accepted', () => {
  assert.deepEqual(deriveCanvasTaskNextAction([
    image({ mode: 'audio', mediaKind: 'audio', status: 'error', errorCode: 'provider_result_unconfirmed' }),
  ]), {
    kind: 'check',
    count: 1,
    filter: 'attention',
    title: '有 1 条结果待核对',
    detail: '服务商可能已接收配音请求；先检查音频节点和记录，再决定是否重试。',
    buttonLabel: '查看待核对',
  });
});

test('task action points failed tasks to the existing recovery flow', () => {
  assert.deepEqual(deriveCanvasTaskNextAction([
    image({ status: 'error', errorCode: 'provider_rejected' }),
    image({ id: 'other', status: 'error', errorCode: 'provider_rejected' }),
  ]), {
    kind: 'restore',
    count: 2,
    filter: 'recoverable',
    title: '有 2 个失败任务可恢复',
    detail: '带回已保存参数成为可编辑草稿，检查后再提交。',
    buttonLabel: '查看可恢复',
  });
});

test('task action reports background work and an idle project clearly', () => {
  assert.equal(deriveCanvasTaskNextAction([
    image({ status: 'pending' }),
    image({ id: 'second', status: 'pending' }),
  ]).kind, 'running');
  assert.equal(deriveCanvasTaskNextAction([]).kind, 'ready');
  assert.equal(deriveCanvasTaskNextAction([image({ status: 'pending' })], {
    activeTaskIds: new Set(),
    attachedTaskIds: new Set(),
  }).kind, 'ready');
});

test('task action directs old pending tasks to review instead of implying active progress', () => {
  const now = Date.now();
  const action = deriveCanvasTaskNextAction([
    image({ status: 'pending', createdAt: new Date(now - 20 * 60_000).toISOString() }),
    image({ id: 'recent', status: 'pending', createdAt: new Date(now - 2 * 60_000).toISOString() }),
  ]);
  assert.deepEqual(action, {
    kind: 'stale',
    count: 1,
    filter: 'attention',
    title: '1 个任务长时间没有回执',
    detail: '先核对原任务或停止本机等待；服务商可能仍在处理，重试会创建新任务。',
    buttonLabel: '查看并处理',
  });
});

test('task action keeps the Worker-confirmed wait unless the user stopped it', () => {
  const log = image({ mode: 'video', mediaKind: 'video', status: 'pending', createdAt: new Date(Date.now() - 1_115_000).toISOString(), videoWait: { phase: 'queue-full' } });
  const ids = new Set([log.id]);
  const active = { activeTaskIds: ids, attachedTaskIds: ids };
  assert.equal(deriveCanvasTaskNextAction([log], active).kind, 'running');
  assert.equal(deriveCanvasTaskNextAction([{ ...log, videoWait: undefined }], active).kind, 'running');
  assert.equal(deriveCanvasTaskNextAction([log], { activeTaskIds: new Set(), attachedTaskIds: new Set() }).kind, 'ready');
  const staleTracking = { ...active, taskTrackingById: new Map([[log.id, 'stale']]) };
  assert.equal(deriveCanvasTaskNextAction([log], staleTracking).kind, 'running');
  assert.equal(deriveCanvasTaskNextAction([{ ...log, videoWait: undefined }], staleTracking).kind, 'stale');
  const stoppedTracking = { ...active, activeTaskIds: new Set(), taskTrackingById: new Map([[log.id, 'stopped']]) };
  assert.equal(deriveCanvasTaskNextAction([log], stoppedTracking).kind, 'stale');
});

test('detached and locally finished pending records do not become active queue tasks', () => {
  const now = Date.now();
  const detachedUnconfirmed = image({
    status: 'error',
    errorCode: 'provider_result_unconfirmed',
    createdAt: new Date(now - 60_000).toISOString(),
  });
  const action = deriveCanvasTaskNextAction([detachedUnconfirmed], {
    activeTaskIds: new Set(),
    attachedTaskIds: new Set(),
  });
  assert.equal(action.kind, 'check');
  assert.equal(action.filter, 'attention');
  assert.equal(action.title, '有 1 条历史结果待核对');
  assert.match(action.detail, /不占用画布等待队列/);
  assert.equal(action.buttonLabel, '查看历史记录');

  const oldPending = image({ status: 'pending', createdAt: new Date(now - 20 * 60_000).toISOString() });
  const stopped = deriveCanvasTaskNextAction([oldPending], {
    activeTaskIds: new Set(),
    attachedTaskIds: new Set([oldPending.id]),
  });
  assert.equal(stopped.kind, 'stale');
  assert.equal(stopped.filter, 'attention');
  assert.equal(stopped.buttonLabel, '查看待核对');
  assert.match(stopped.detail, /没有正在等待/);
});

test('local tracking state applies only to the matching task and suppresses false active progress', () => {
  const now = Date.now();
  const stoppedTask = image({ id: 'stopped-task', status: 'pending', createdAt: new Date(now - 60_000).toISOString() });
  const currentTask = image({ id: 'current-task', status: 'pending', createdAt: new Date(now - 60_000).toISOString() });
  const tracking = new Map([['stopped-task', 'stopped']]);

  const action = deriveCanvasTaskNextAction([stoppedTask, currentTask], tracking);
  assert.equal(action.kind, 'stale');
  assert.equal(action.count, 1);
  assert.equal(action.title, '1 个任务长时间没有回执');
});

test('combined task scopes preserve tracking status while excluding detached history from active work', () => {
  const now = Date.now();
  const locallyFinished = image({ id: 'finished-here', status: 'pending', createdAt: new Date(now - 60_000).toISOString() });
  const active = image({ id: 'active', status: 'pending', createdAt: new Date(now - 60_000).toISOString() });
  const detached = image({ id: 'detached', status: 'pending', createdAt: new Date(now - 60_000).toISOString() });
  const tracking = new Map([['finished-here', 'stopped']]);

  const action = deriveCanvasTaskNextAction([locallyFinished, active, detached], {
    taskTrackingById: tracking,
    activeTaskIds: new Set(['active']),
    attachedTaskIds: new Set(['finished-here', 'active']),
  });
  assert.equal(action.kind, 'stale');
  assert.equal(action.count, 1);
  assert.equal(action.title, '1 条结果记录长时间没有回执');
  assert.match(action.detail, /没有正在等待/);
});
