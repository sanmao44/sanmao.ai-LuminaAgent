import assert from 'node:assert/strict';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { createTsRequire } from './ts-require.mjs';

const normalization = createTsRequire(fileURLToPath(new URL('..', import.meta.url)))('./lib/conversation/session-normalization');

const image = {
  id: 'image-1',
  url: '/image.png',
  prompt: '',
  source: 'generate',
  createdAt: 1,
  favorite: false,
};

function session(messages, extra = {}) {
  return {
    id: 'session-1',
    title: '会话',
    createdAt: 1,
    updatedAt: 1,
    messages,
    ...extra,
  };
}

test('legacy conversations default to automatic routing while explicit model choices persist', () => {
  assert.equal(normalization.normalizeAgentModelId(undefined), 'auto');
  assert.equal(normalization.normalizeAgentModelId('  '), 'auto');
  assert.equal(normalization.normalizeAgentModelId('provider/model-a'), 'provider/model-a');
});

test('normalizes assistant images and preserves already-marked sources', () => {
  const result = normalization.normalizeAssistantImageSources([
    { id: 'user', role: 'user', content: 'hi', images: [image] },
    { id: 'assistant', role: 'assistant', content: 'ok', images: [image] },
    { id: 'marked', role: 'assistant', content: 'ok', images: [{ ...image, source: 'agent' }] },
  ]);

  assert.equal(result[0].images[0].source, 'generate');
  assert.equal(result[1].images[0].source, 'agent');
  assert.equal(result[2].images[0].source, 'agent');
});

test('projects legacy assistant messages into one virtual version and clamps index', () => {
  const message = {
    id: 'assistant',
    role: 'assistant',
    content: 'answer',
    webSearch: { query: 'q' },
    activeVersion: 99,
  };

  assert.deepEqual(normalization.messageVersionsFor(message), [{
    id: 'assistant-v1',
    content: 'answer',
    images: undefined,
    files: undefined,
    interrupted: undefined,
    webSearch: { query: 'q' },
    webSearchDecision: undefined,
    task: undefined,
    durationSeconds: undefined,
    createdAt: 0,
  }]);
  assert.equal(normalization.messageVersionIndex(message), 0);
});

test('projects structured follow-ups through legacy and stored assistant versions', () => {
  const followUps = [{ id: 'fu-1', label: '继续', prompt: '继续展开', kind: 'question', risk: 'none' }];
  const legacy = normalization.messageVersionsFor({ id: 'assistant-1', role: 'assistant', content: '回答', followUps });
  assert.deepEqual(legacy[0].followUps, followUps);
  const projected = normalization.applyMessageVersion(
    { id: 'assistant-2', role: 'assistant', content: '旧回答', followUps },
    [{ id: 'v1', content: '新回答', followUps, createdAt: 1 }],
    0,
  );
  assert.deepEqual(projected.followUps, followUps);
});

test('does not leak follow-ups when switching to a version without suggestions', () => {
  const followUps = [{ id: 'fu-1', label: '继续', prompt: '继续展开', kind: 'question', risk: 'none' }];
  const message = {
    id: 'assistant-follow-ups',
    role: 'assistant',
    content: '有建议',
    followUps,
  };
  const versions = [
    { id: 'v1', content: '有建议', followUps, createdAt: 1 },
    { id: 'v2', content: '没有建议', createdAt: 2 },
  ];

  const withoutSuggestions = normalization.applyMessageVersion(message, versions, 1);
  assert.equal('followUps' in withoutSuggestions, false);
  assert.equal(normalization.applyMessageVersion(withoutSuggestions, versions, 0).followUps, followUps);
});

test('applies a version while retaining message-level search metadata', () => {
  const message = {
    id: 'assistant',
    role: 'assistant',
    content: 'old',
    webSearch: { query: 'q' },
  };
  const version = {
    id: 'assistant-v2',
    content: 'new',
    createdAt: 2,
  };
  const result = normalization.applyMessageVersion(message, [version], 0);

  assert.equal(result.content, 'new');
  assert.deepEqual(result.webSearch, message.webSearch);
  assert.equal(result.activeVersion, 0);
  assert.deepEqual(result.versions, [version]);
});

test('switching to a version without searches clears the other version’s source links', () => {
  const search = { source: 'external', query: 'q', resultCount: 1,
    sourceLinks: [{ title: 'Source', url: 'https://example.test/source' }] };
  const message = { id: 'assistant', role: 'assistant', content: 'With search', webSearch: search };
  const versions = [
    { id: 'v1', content: 'With search', createdAt: 1, webSearch: search },
    { id: 'v2', content: 'Direct answer', createdAt: 2 },
  ];
  const direct = normalization.applyMessageVersion(message, versions, 1);
  assert.equal(direct.webSearch, undefined);
  assert.deepEqual(normalization.applyMessageVersion(direct, versions, 0).webSearch, search);
});

test('persists clarification state per assistant version and clears stale state on retry', () => {
  const message = {
    id: 'assistant',
    role: 'assistant',
    content: '请补充信息',
    needsInput: true,
  };
  const versions = normalization.messageVersionsFor(message);
  assert.equal(versions[0].needsInput, true);

  const result = normalization.applyMessageVersion(message, [{
    id: 'assistant-v2',
    content: '已完成',
    needsInput: false,
    createdAt: 2,
  }], 0);
  assert.equal(result.needsInput, false);

  const legacyResult = normalization.applyMessageVersion(message, [{
    id: 'assistant-v1',
    content: '旧版本',
    createdAt: 1,
  }], 0);
  assert.equal('needsInput' in legacyResult, false);
});

test('converts persisted pending messages to interrupted and fills project fallback', () => {
  const result = normalization.normalizeChatSession(session([
    {
      id: 'pending',
      role: 'assistant',
      content: '  ',
      pending: true,
      activity: 'working',
      pendingSince: 10,
    },
  ]), 'creative-project');

  assert.equal(result.projectId, 'creative-project');
  assert.equal(result.messages[0].interrupted, true);
  assert.equal(result.messages[0].content, '本轮回答在页面刷新或重启后中断。');
  assert.equal('pending' in result.messages[0], false);
  assert.equal('activity' in result.messages[0], false);
  assert.equal('pendingSince' in result.messages[0], false);
});

test('normalizes stored versions and keeps a valid project id', () => {
  const result = normalization.normalizeChatSession(session([
    {
      id: 'assistant',
      role: 'assistant',
      content: 'old',
      activeVersion: 20,
      versions: [
        { id: 'v1', content: 'first', createdAt: 1 },
        { id: 'v2', content: 'second', images: [image], createdAt: 2 },
      ],
    },
  ], { projectId: '  project-1  ' }), 'fallback');

  assert.equal(result.projectId, 'project-1');
  assert.equal(result.messages[0].content, 'second');
  assert.equal(result.messages[0].activeVersion, 1);
  assert.equal(result.messages[0].images[0].source, 'agent');
});

test('keeps a recovered interrupted run visible for an explicit checkpoint resume', () => {
  const status = {
    runId: 'run-recovered',
    state: 'interrupted',
    completedToolCalls: 1,
    updatedAt: new Date().toISOString(),
    recovery: 'safe_to_continue',
    resumeCapability: 'text_only',
  };
  const result = normalization.normalizeChatSession(session([
    {
      id: 'assistant-recovered',
      role: 'assistant',
      content: '任务已中断。',
      interrupted: true,
      assistantRun: { runId: status.runId, pendingSince: 10 },
      agentRunStatus: status,
    },
  ]), 'creative-project');

  assert.equal(result.messages[0].pending, undefined);
  assert.deepEqual(result.messages[0].assistantRun, { runId: status.runId, pendingSince: 10 });
  assert.deepEqual(result.messages[0].agentRunStatus, status);
});

test('reply history only shows the progress of the selected version', () => {
  const progressSteps = [{ stage: 'html_delivery', message: 'HTML 已交付', status: 'completed' }];
  const message = { id: 'assistant', role: 'assistant', content: '交付文件', progressSteps };
  const versions = [normalization.messageVersionsFor(message)[0], { id: 'text', content: '仅文字', createdAt: 1 }];
  const text = normalization.applyMessageVersion(message, versions, 1);
  assert.equal(text.progressSteps, undefined);
  const html = normalization.applyMessageVersion(text, versions, 0);
  assert.deepEqual(html.progressSteps, progressSteps);
  assert.deepEqual(normalization.normalizeChatSession(session([html]), 'project').messages[0].progressSteps, progressSteps);
});

test('command receipts stay attached to the version that actually ran them', () => {
  const commandStep = {
    id: 'retry-command-1', label: '检查项目', executable: 'node', args: ['--version'], directory: 'C:/repo',
    state: 'succeeded', exitCode: 0, durationMs: 12, stdout: 'v22.0.0', stderr: '', outputTruncated: false,
  };
  const result = normalization.normalizeChatSession(session([{
    id: 'assistant', role: 'assistant', content: '重试未完成', activeVersion: 1,
    versions: [
      { id: 'answer', content: '上一版回答', createdAt: 1 },
      { id: 'failed-retry', content: '重试未完成', commandSteps: [commandStep], createdAt: 2 },
    ],
  }]), 'project').messages[0];

  assert.deepEqual(result.commandSteps, [commandStep]);
  const previous = normalization.applyMessageVersion(result, result.versions, 0);
  assert.equal(previous.commandSteps, undefined);
  const retry = normalization.applyMessageVersion(previous, result.versions, 1);
  assert.deepEqual(retry.commandSteps, [commandStep]);
});

test('verification belongs to the selected version after retry and reload', () => {
  const draft = { id: 'draft', role: 'assistant', verificationGap: 'visual_review', content: '待验收' };
  const versions = [...normalization.messageVersionsFor(draft), { id: 'verified', content: '已核验', createdAt: 1 }];
  const fixed = normalization.applyMessageVersion(draft, versions, 1);
  assert.equal(fixed.verificationGap, undefined);
  const restored = normalization.normalizeChatSession(session([{ ...fixed, activeVersion: 0 }])).messages[0];
  assert.equal(restored.verificationGap, 'visual_review');
  assert.equal(normalization.applyMessageVersion(restored, versions, 1).verificationGap, undefined);
});

test('remote delivery status stays with the correct response version across a reload', () => {
  const remote = { id: 'm1', role: 'assistant', remoteDelivery: 'link_only', content: '已核对链接' };
  const versions = [...normalization.messageVersionsFor(remote), { id: 'v2', content: '文字', createdAt: 1 }];
  const text = normalization.applyMessageVersion(remote, versions, 1);
  assert.equal(text.remoteDelivery, undefined);
  const restored = normalization.normalizeChatSession(session([{ ...text, activeVersion: 0 }])).messages[0];
  assert.equal(restored.remoteDelivery, 'link_only');
  assert.equal(normalization.applyMessageVersion(restored, versions, 1).remoteDelivery, undefined);
});
