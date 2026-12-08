import assert from 'node:assert/strict';
import { createTsRequire } from './ts-require.mjs';
import test from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

const load = createTsRequire(process.cwd());
const { default: AgentMessagePending } = load('./components/AgentMessagePending');
const { default: AgentProgressSummary } = load('./components/AgentProgressSummary');

test('pending Agent reply presents its text with an accessible spinner and elapsed time', () => {
  const markup = renderToStaticMarkup(createElement(AgentMessagePending, {
    content: '正在搜索相关资料…',
    elapsedSeconds: 12,

  }));
  assert.match(markup, /class="message-pending"/);
  assert.match(markup, /class="mini-loader" aria-hidden="true"/);
  assert.match(markup, /class="pending">正在搜索相关资料…<\/p>/);
  assert.match(markup, /class="message-pending-clock">12s<\/span>/);
});

test('pending Agent reply omits the clock until the page supplies elapsed time', () => {
  const markup = renderToStaticMarkup(createElement(AgentMessagePending, { content: '正在思考…' }));
  assert.match(markup, /正在思考…/);
  assert.doesNotMatch(markup, /message-pending-clock/);
});

test('HTML progress shows the current stage, previous outcomes and a separate elapsed clock', () => {
  const markup = renderToStaticMarkup(createElement(AgentMessagePending, {
    content: '校验 HTML（本轮已 12s）',
    elapsedSeconds: 12,
    steps: [
      { stage: 'html_validation', message: '初次校验', status: 'failed' },
      { stage: 'html_repair', message: '定向修复', status: 'completed' },
      { stage: 'html_validation', message: '再次校验 HTML', status: 'active' },
    ],
  }));
  assert.match(markup, /role="status">再次校验 HTML<\/p>/);
  assert.match(markup, /生成阶段记录/);
  assert.match(markup, /初次校验（未完成）/);
  assert.match(markup, /定向修复/);
  assert.equal((markup.match(/12s/g) || []).length, 1);
});

test('the completed summary distinguishes a failed package from a delivered HTML file', () => {
  const markup = renderToStaticMarkup(createElement(AgentProgressSummary, {
    steps: [
      { stage: 'html_packaging', message: '生成 ZIP', status: 'failed' },
      { stage: 'html_delivery', message: '交付 HTML', status: 'completed' },
    ],
  }));
  assert.match(markup, /<summary>查看生成过程（2 个阶段）<\/summary>/);
  assert.match(markup, /data-status="failed">[^<]*<span[^>]*>!<\/span><span>生成 ZIP（未完成）/);
  assert.match(markup, /data-status="completed">[^<]*<span[^>]*>✓<\/span><span>交付 HTML/);
});

test('workspace execution history is visible and labels an unconfirmed step truthfully', () => {
  const markup = renderToStaticMarkup(createElement(AgentProgressSummary, {
    collapsible: true,
    steps: [{ stage: 'workspace_tool', message: 'Read a workspace file', status: 'active' }],
  }));
  assert.match(markup, /<ol class="agent-progress-steps" aria-label="执行步骤">/);
  assert.doesNotMatch(markup, /<details/);
  assert.match(markup, /Read a workspace file（结果未确认）/);
});

test('main chat displays real command receipts separately from ordinary processing phases', () => {
  const steps = [{ stage: 'answering', message: '整理回复', status: 'completed' }];
  const phaseOnly = renderToStaticMarkup(createElement(AgentProgressSummary, { collapsible: true, steps }));
  assert.match(phaseOnly, /处理过程 · 1 个阶段/);
  assert.doesNotMatch(phaseOnly, /命令执行记录|退出码/);

  const markup = renderToStaticMarkup(createElement(AgentProgressSummary, {
    collapsible: true,
    steps,
    commandSteps: [{
      id: 'run-test', label: '项目脚本 test', executable: 'npm', args: ['run', 'test'], directory: '/fixture',
      state: 'failed', exitCode: 2, durationMs: 350, stdout: 'TAP version 13', stderr: 'TS2322', outputTruncated: true,
    }],
  }));
  assert.match(markup, /^<div class="agent-command-steps" aria-label="命令执行步骤"><details class="agent-command-step" data-state="failed"><summary/);
  assert.doesNotMatch(markup, /<details class="agent-progress-summary"/);
  assert.match(markup, /npm run test/);
  assert.match(markup, /工作目录<\/dt><dd>\/fixture<\/dd>/);
  assert.match(markup, /退出码<\/dt><dd>2<\/dd>/);
  assert.match(markup, /标准输出.*TAP version 13.*标准错误.*TS2322/);
  assert.match(markup, /输出已限长或隐藏敏感内容/);
});
