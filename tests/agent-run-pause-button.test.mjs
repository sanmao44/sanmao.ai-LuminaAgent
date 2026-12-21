import assert from 'node:assert/strict';
import test from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createTsRequire } from './ts-require.mjs';

const load = createTsRequire(process.cwd(), {
  './AgentRunPauseButton.module.css': { __esModule: true, default: { activeStatus: 'active-status', activeStatusLabel: 'active-status-label' } },
  './AgentExecutionPlanCard.module.css': { __esModule: true, default: { card: 'execution-plan-card' } },
});
const RunPauseButton = load('./components/AgentRunPauseButton').default;
const render = (state, options = {}) => renderToStaticMarkup(createElement(RunPauseButton, {
  status: { runId: 'run-test', state, completedToolCalls: 0, updatedAt: '2026-12-02T00:00:00Z' },
  onAction() {},
  ...options,
}));

test('a busy run that asks a question still presents an enabled, labeled form', () => {
  const html = render('waiting_for_input', {
    busy: true,
    showWaitingStop: false,
    async onSubmitGuidance() {},
    status: {
      runId: 'run-test', state: 'waiting_for_input', completedToolCalls: 0, updatedAt: '2026-12-02T00:00:00Z',
      inputRequest: { questionId: 'q-1', prompt: '分镜要保留对白吗？', placeholder: '在这里回答', askedAt: '2026-12-02T00:00:00Z' },
    },
  });
  assert.match(html, /<form/);
  assert.match(html, /<label for="[^"]+">分镜要保留对白吗？<\/label>/);
  assert.match(html, /<input[^>]+placeholder="在这里回答"/);
  assert.match(html, /<button type="submit"[^>]*>补充并继续/);
  assert.doesNotMatch(html, /\bdisabled\b|停止任务/);
});

test('plan guidance stays compact in the composer while its proposal is rendered in the conversation', () => {
  const html = render('waiting_for_input', {
    status: {
      runId: 'run-plan-wait', state: 'waiting_for_input', completedToolCalls: 0, updatedAt: '2026-12-19T00:00:00Z',
      inputRequest: { questionId: 'plan-question', prompt: '计划已整理。', askedAt: '2026-12-19T00:00:00Z',
        planProposal: { version: 1, state: 'ready', revision: 1, objective: '修复上传问题', summary: '计划摘要。', assumptions: [],
          questions: [], steps: [{ id: 'fix', title: '修复', details: '修改上传逻辑', outputs: [] }], acceptanceCriteria: ['上传成功'], risks: [] } },
    },
    async onSubmitGuidance() {},
  });
  assert.match(html, /也可以补充或修改计划/);
  assert.doesNotMatch(html, /计划摘要|修改上传逻辑|待确认的执行计划/);
});

test('a surface with its own answer editor still has a stop control', () => {
  const html = render('waiting_for_input', { busy: true });
  assert.match(html, /停止任务/);
  assert.doesNotMatch(html, /<form|<input|\bdisabled\b/);
});

test('running and paused main Agent tasks still have a stop control when pause lives in the send button', () => {
  const props = { busy: true, showLifecycleControls: false, onStop() {} };
  for (const state of ['running', 'pausing', 'paused']) {
    assert.match(render(state, props), /aria-label="停止当前任务"/);
  }
  assert.doesNotMatch(render('cancelling', props), /停止当前任务/);
});

test('a successful run has no redundant card and other task controls remain', () => {
  assert.equal(render('succeeded'), '');
  assert.match(render('failed'), /role="status"/);
  assert.match(render('cancelled'), /role="status"/);
  assert.match(render('paused'), /继续任务/);
  assert.match(render('running'), /暂停任务/);
});

test('the fixed composer can keep run controls without expanding to show the full plan', () => {
  const status = {
    runId: 'run-plan', state: 'running', completedToolCalls: 0, updatedAt: '2026-12-16T00:00:00Z',
    executionPlan: { revision: 1, status: 'running', objective: '打开 D 盘', acceptanceCriteria: [], steps: [
      { id: 'interpret', kind: 'interpret', label: '确认意图与边界', purpose: '确认范围', status: 'completed' },
      { id: 'execute', kind: 'execute', label: '执行授权动作', purpose: '按授权执行', status: 'running' },
    ] },
  };
  const html = render('running', { status, showLifecycleControls: false, onStop() {} });
  assert.doesNotMatch(html, /打开 D 盘|执行计划/);
  assert.match(html, /停止任务/);
});

test('an interrupted run shows only checkpoint-bound verification information and the safe recovery action', () => {
  const status = { runId: 'interrupted-test', state: 'interrupted', completedToolCalls: 3,
    recovery: 'needs_review', checkpoint: { sequence: 6 }, verificationSummary: { checkpointSequence: 4,
      passed: ['test'], pending: ['build', 'typecheck'], verifiedReadbacks: 1, pendingReadbacks: 2, pendingRetests: 1,
      unconfirmed: true, command: 'private' } };
  const html = render('interrupted', { status });
  assert.match(html, /已通过测试.*待检查构建、类型检查.*已读回核对 1 次.*2 个目标待读回.*1 项失败检查待复测.*未确认.*可能已过期/u);
  assert.doesNotMatch(html, /private|<button/u);
  const safe = { ...status, recovery: 'safe_to_continue', resumeCapability: 'text_only', checkpoint: { sequence: 4 } };
  assert.match(render('interrupted', { status: safe }), /需重新核验.*从检查点继续/u);
  const counted = checks => render('interrupted', { status: { ...safe, verificationSummary: { ...safe.verificationSummary, checks } } });
  assert.match(counted({ passed: 2, total: 4, command: 'private' }), /项目检查已通过 2\/4 项/u);
  for (const checks of [{ passed: 5, total: 4 }, { passed: -1, total: 4 }, { passed: 2, total: 3 }, { passed: 'private', total: 4 }]) {
    assert.doesNotMatch(counted(checks), /private|项目检查已通过/u);
  }
  for (const invalid of [{ passed: ['private'] }, { checkpointSequence: 15 }, { pendingRetests: -1 }, { pending: ['test'] }]) {
    const changed = { ...safe, verificationSummary: { ...safe.verificationSummary, ...invalid } };
    assert.doesNotMatch(render('interrupted', { status: changed }), /private|上次验收记录/u);
  }
});

test('saved image recovery is reachable even when the original request has non-replayable attachments', () => {
  const status = { runId: 'saved-image', state: 'interrupted', recovery: 'safe_to_continue',
    resumeCapability: 'none', savedImageDeliveryAvailable: true };
  assert.match(render('interrupted', { status }), /不会重新生成.*<button.*继续交付已保存的图片/u);
  assert.doesNotMatch(render('interrupted', { status: { ...status, recovery: 'needs_review' } }), /<button/u);
});

test('project recovery explicitly offers verification only and never shows private receipts', () => {
  const status = { runId: 'proof', state: 'interrupted', recovery: 'safe_to_continue', resumeCapability: 'text_only', projectRetestAvailable: true };
  assert.match(render('interrupted', { status }), /核对项目内容与授权.*只复测，不重做修复/u);
  assert.doesNotMatch(render('interrupted', { status: { ...status, recovery: 'needs_review' } }), /<button/u);
});

test('interrupted job offers status-only recovery, including non-replayable requests', () => {
  const status = { runId: 'remote', state: 'interrupted', recovery: 'safe_to_continue', resumeCapability: 'none', mcpJobAvailable: true };
  assert.match(render('interrupted', { status }), /只查询原任务进度.*<button.*继续查询进度/u);
  assert.doesNotMatch(render('interrupted', { status: { ...status, recovery: 'needs_review' } }), /<button/u);
});

test('active AgentRun states expose a compact live lifecycle status', () => {
  for (const state of ['running', 'pausing', 'paused']) {
    const html = render(state, { showLifecycleControls: false });
    assert.match(html, /class="active-status" role="status" aria-live="polite"/u);
    assert.doesNotMatch(html, /execution-plan-card|<details/u);
  }
});

test('approval lifecycle states expose status while the composer stays compact', () => {
  for (const state of ['waiting_for_approval', 'executing_approval']) {
    const html = render(state, { showLifecycleControls: false });
    assert.equal((html.match(/role="status" aria-live="polite"/gu) || []).length, 1);
    assert.doesNotMatch(html, /execution-plan-card|<details/u);
  }
});

test('settled AgentRun states do not retain the active lifecycle status line', () => {
  for (const state of ['succeeded', 'failed', 'cancelled']) {
    const html = render(state, { showLifecycleControls: false });
    assert.doesNotMatch(html, /class="active-status"/u);
  }
});
