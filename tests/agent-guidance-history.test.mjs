import assert from 'node:assert/strict';
import test from 'node:test';
import { createTsRequire } from './ts-require.mjs';

const { appendAgentRunGuidanceMessage, createAgentGuidanceSubmissionTracker, mergeAcceptedAgentRunGuidanceHistory, mergeAgentRunGuidanceMessages } = createTsRequire(process.cwd())(
  './lib/conversation/agent-guidance-history',
);

test('accepted live guidance stays in chat history before its reply and survives finalization', () => {
  const initial = [
    { id: 'user-1', role: 'user', content: '生成一个图' },
    { id: 'assistant-1', role: 'assistant', content: '正在处理…', assistantRun: { runId: 'run-1', pendingSince: 1 } },
  ];
  const first = appendAgentRunGuidanceMessage(initial, {
    id: 'guide-1', runId: 'run-1', queueItemId: 'queue-1', content: '把背景改成蓝色',
  });
  const both = appendAgentRunGuidanceMessage(first, {
    id: 'guide-2', runId: 'run-1', queueItemId: 'queue-2', content: '主体再放大一点',
  });

  assert.deepEqual(both.map(({ id }) => id), ['user-1', 'guide-1', 'guide-2', 'assistant-1']);
  assert.equal(both[1].role, 'user');
  assert.deepEqual(both[1].agentGuidance, { runId: 'run-1', queueItemId: 'queue-1' });
  assert.deepEqual(
    appendAgentRunGuidanceMessage(both, {
      id: 'duplicate', runId: 'run-1', queueItemId: 'queue-2', content: 'duplicate',
    }).map(({ id }) => id),
    ['user-1', 'guide-1', 'guide-2', 'assistant-1'],
  );

  const finalized = mergeAgentRunGuidanceMessages(
    [initial[0]],
    both,
    'run-1',
  );
  assert.deepEqual(finalized.map(({ id }) => id), ['user-1', 'guide-1', 'guide-2']);
  assert.deepEqual(
    mergeAgentRunGuidanceMessages(finalized, both, 'run-1').map(({ id }) => id),
    ['user-1', 'guide-1', 'guide-2'],
  );
  assert.deepEqual(mergeAgentRunGuidanceMessages([initial[0]], both, 'another-run').map(({ id }) => id), ['user-1']);
});


test('different guidance items can be submitted concurrently without duplicate sends', () => {
  const tracker = createAgentGuidanceSubmissionTracker();

  assert.equal(tracker.begin('session-1', 'queue-1'), true);
  assert.equal(tracker.begin('session-1', 'queue-2'), true);
  assert.equal(tracker.begin('session-1', 'queue-1'), false);
  assert.equal(tracker.hasSession('session-1'), true);
  assert.equal(tracker.hasSession('session-2'), false);

  tracker.finish('session-1', 'queue-1');
  assert.equal(tracker.hasSession('session-1'), true);
  tracker.finish('session-1', 'queue-2');
  assert.equal(tracker.hasSession('session-1'), false);
});


test('a late accepted guidance save preserves a run failure and keeps guidance before its result', () => {
  const guidance = {
    id: 'guide-2', runId: 'run-1', queueItemId: 'queue-2', content: '继续按最新要求处理', assistantMessageId: 'assistant-1',
  };
  const latestMessages = [
    { id: 'user-1', role: 'user', content: '生成一个图' },
    { id: 'guide-1', role: 'user', content: '背景改成蓝色', agentGuidance: { runId: 'run-1', queueItemId: 'queue-1', assistantMessageId: 'assistant-1' } },
    { id: 'assistant-1', role: 'assistant', content: '正在处理…', pending: true, assistantRun: { runId: 'run-1', pendingSince: 1 } },
  ];
  const persistedMessages = [
    latestMessages[0],
    { id: 'assistant-1', role: 'assistant', content: '请求失败：provider timeout', agentError: true },
  ];

  const merged = mergeAcceptedAgentRunGuidanceHistory(latestMessages, persistedMessages, guidance);
  assert.deepEqual(merged.map(({ id }) => id), ['user-1', 'guide-1', 'guide-2', 'assistant-1']);
  assert.equal(merged.at(-1).agentError, true);
  assert.deepEqual(merged[1].agentGuidance, { runId: 'run-1', queueItemId: 'queue-1', assistantMessageId: 'assistant-1' });
});
