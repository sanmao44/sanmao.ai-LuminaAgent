import assert from 'node:assert/strict';
import test from 'node:test';
import { createTsRequire } from './ts-require.mjs';

const lifecycle = createTsRequire(process.cwd())('./lib/conversation/assistant-run-lifecycle');

const status = (state, extra = {}) => ({
  runId: 'run-1', state, completedToolCalls: 2, updatedAt: '2026-11-30T00:00:00.000Z', ...extra,
});

test('managed Agent failure remains a failure with its real reason and retry affordance', () => {
  const failedStatus = status('failed', { error: 'typecheck 返回退出码 1。' });
  const outcome = lifecycle.managedAssistantRunOutcome(Object.assign(new Error(failedStatus.error), { terminalState: 'failed' }), { status: failedStatus });
  const message = lifecycle.settleManagedAssistantRunMessage({
    content: '正在连接原助手任务…', pending: true, pendingSince: 10, activity: { stage: 'answering' },
    assistantRun: { runId: failedStatus.runId, model: 'model-a' },
  }, outcome);

  assert.equal(message.content, '请求失败：typecheck 返回退出码 1。');
  assert.equal(message.agentError, true);
  assert.equal(message.agentErrorModelId, 'model-a');
  assert.deepEqual(message.agentRunStatus, failedStatus);
  assert.equal(message.interrupted, undefined);
  assert.equal(message.assistantRun, undefined);
  assert.equal(message.pending, undefined);
  assert.equal(message.activity, undefined);
});

test('managed interruption keeps the checkpoint marker and durable recovery status without pending UI state', () => {
  const interruptedStatus = status('interrupted', { recovery: 'safe_to_continue', resumeCapability: 'text_only' });
  const outcome = lifecycle.managedAssistantRunOutcome(new Error('执行进程退出。'), { status: interruptedStatus });
  const runMarker = { runId: interruptedStatus.runId, pendingSince: 10 };
  const message = lifecycle.settleManagedAssistantRunMessage({
    content: '', pending: true, activity: { stage: 'answering' }, assistantRun: runMarker,
  }, outcome);

  assert.equal(message.interrupted, true);
  assert.equal(message.agentRunStatus, interruptedStatus);
  assert.equal(message.assistantRun, runMarker);
  assert.equal(message.pending, undefined);
  assert.equal(message.activity, undefined);
  assert.equal(message.content, '执行进程退出。');
});

test('a local stop does not overwrite a durable server failure', () => {
  const failedStatus = status('failed', { error: '模型执行失败。' });
  const outcome = lifecycle.managedAssistantRunOutcome(new Error('cancel request raced'), {
    userRequestedStop: true, status: failedStatus,
  });
  assert.equal(outcome.kind, 'failed');
  assert.equal(outcome.status, failedStatus);
});

test('unknown or explicitly cancelled runs clear reconnect markers and do not stay generating', () => {
  const unknown = lifecycle.settleManagedAssistantRunMessage({
    content: '', pending: true, pendingSince: 10, activity: {}, assistantRun: { runId: 'missing' },
  }, lifecycle.managedAssistantRunOutcome(new Error('找不到原助手任务。')));
  assert.equal(unknown.content, '找不到原助手任务。');
  assert.equal(unknown.agentRunRecoveryIssue, '找不到原助手任务。');
  assert.equal(unknown.pending, undefined);
  assert.equal(unknown.assistantRun, undefined);
  assert.equal(unknown.interrupted, true);

  const cancelled = lifecycle.settleManagedAssistantRunMessage({ content: '', pending: true, assistantRun: { runId: 'cancelled' } }, {
    kind: 'cancelled', status: status('cancelled'),
  });
  assert.equal(cancelled.content, '本轮回答已停止。');
  assert.equal(cancelled.pending, undefined);
  assert.equal(cancelled.assistantRun, undefined);
  assert.equal(cancelled.interrupted, true);
});

test('retry settlement updates only the in-flight version and retains earlier versions', () => {
  const failedStatus = status('failed', { error: '工具执行失败。' });
  const message = lifecycle.settleManagedAssistantRunMessage({
    content: 'new version',
    assistantRun: { runId: failedStatus.runId, retryVersionId: 'v2', model: 'model-b' },
    versions: [
      { id: 'v1', content: 'previous answer' },
      { id: 'v2', content: 'in flight' },
    ],
    activeVersion: 1,
  }, { kind: 'failed', status: failedStatus, reason: failedStatus.error });

  assert.deepEqual(message.versions, [
    { id: 'v1', content: 'previous answer' },
    { id: 'v2', content: '请求失败：工具执行失败。', interrupted: undefined },
  ]);
  assert.equal(message.activeVersion, 1);
  assert.equal(message.content, '请求失败：工具执行失败。');
  assert.equal(message.agentError, true);
});

test('initial and regenerated replies retain the exact interrupted version and reject unverified stream claims', () => {
  const durable = status('interrupted', { mcpJobAvailable: true, error: '外部任务 a1 等待结果', recovery: 'safe_to_continue' });
  const error = Object.assign(new Error('断线'), { agentRunStatus: durable, progressSteps: [{ label: '检查进度' }] });
  for (const retryVersionId of [undefined, 'new']) {
    const request = { runId: durable.runId, pendingId: 'answer', retryVersionId, partialText: '已交付' };
    const message = { id: request.pendingId, content: '已交付', pending: true, agentError: true, agentRunRecoveryIssue: '旧错误',
      assistantRun: { runId: durable.runId, retryVersionId }, versions: retryVersionId ? [{ id: 'old', content: '上一版' }, { id: 'new', content: '' }] : undefined };
    const retained = lifecycle.retainInterruptedAssistantRun([message], request, error);
    const [settled] = JSON.parse(JSON.stringify(retained.messages));
    assert.equal(settled.content, durable.error);
    assert.equal(settled.assistantRun.runId, durable.runId);
    assert.equal(settled.agentRunStatus.mcpJobAvailable, true);
    assert.deepEqual(settled.progressSteps, error.progressSteps);
    assert.equal(settled.pending, undefined);
    assert.equal(settled.agentError, undefined);
    assert.equal(settled.agentRunRecoveryIssue, undefined);
    if (retryVersionId) {
      assert.equal(settled.activeVersion, 1);
      assert.equal(settled.versions[0].content, '上一版');
      assert.equal(settled.versions[1].content, durable.error);
    }
    assert.equal(lifecycle.retainInterruptedAssistantRun([message], { ...request, runId: 'stale' }, error), undefined);
    assert.equal(lifecycle.retainInterruptedAssistantRun([message], { ...request, retryVersionId: 'stale' }, error), undefined);
    assert.equal(lifecycle.retainInterruptedAssistantRun([message], request, new Error('failed')), undefined);
  }
});

test('history restores controls for the latest bound reply only, including after a reload with queued user input', () => {
  const run = status('interrupted', { mcpJobAvailable: true, recovery: 'safe_to_continue' });
  const reply = { role: 'assistant', content: '等待结果', assistantRun: { runId: run.runId }, agentRunStatus: run };
  assert.deepEqual(lifecycle.interruptedAssistantStatus(JSON.parse(JSON.stringify([reply, { role: 'user', content: '排队' }]))), run);
  for (const history of [[], [{ ...reply, assistantRun: undefined }], [{ ...reply, assistantRun: { runId: 'other' } }],
    [reply, { role: 'assistant', content: '已经结束' }], [{ ...reply, agentRunStatus: status('cancelled') }]]) {
    assert.equal(lifecycle.interruptedAssistantStatus(history), null);
  }
});
