import assert from 'node:assert/strict';
import { createTsRequire } from './ts-require.mjs';
import test from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

const load = createTsRequire(process.cwd(), {
  './AgentExecutionPlanCard.module.css': { __esModule: true, default: {} },
});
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

test('a managed code task shows the current durable plan step without exposing command details', () => {
  const markup = renderToStaticMarkup(createElement(AgentMessagePending, {
    content: '正在处理…',
    runStatus: {
      state: 'running', completedToolCalls: 2,
      executionPlan: {
        revision: 3, status: 'running', objective: '修复上传失败并通过测试', acceptanceCriteria: [], currentStepId: 'verify',
        steps: [
          { id: 'inspect', kind: 'inspect', label: '检查上传路径', purpose: '定位失败原因', status: 'completed' },
          { id: 'repair', kind: 'repair', label: '修复上传处理', purpose: '处理真实错误', status: 'completed' },
          { id: 'verify', kind: 'execute', label: '运行相关测试', purpose: '确认修复有效', status: 'running' },
        ],
      },
    },
  }));
  assert.match(markup, /当前步骤/);
  assert.match(markup, /运行相关测试/);
  assert.match(markup, /确认修复有效/);
  assert.match(markup, /计划第 3 版 · 2\/3 步已完成/);
  assert.doesNotMatch(markup, /<input|<button|命令输出|打开 D 盘/);
});

test('approval, pause and wait-for-input states appear in the existing run card', () => {
  const executionPlan = {
    revision: 1, status: 'running', objective: '更新项目', acceptanceCriteria: [],
    steps: [{ id: 'edit', kind: 'repair', label: '编辑配置', purpose: '使用已授权的改动', status: 'running' }],
  };
  for (const [state, expected] of [
    ['waiting_for_approval', '等待你批准下一步操作'],
    ['paused', '任务已暂停'],
    ['waiting_for_input', '等待你补充信息'],
  ]) {
    const markup = renderToStaticMarkup(createElement(AgentMessagePending, {
      content: '处理中…', runStatus: { state, completedToolCalls: 0, executionPlan },
    }));
    assert.match(markup, new RegExp(expected));
  }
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
  assert.match(markup, /data-status="failed"[^]*?data-icon="failed"[^]*?生成 ZIP（未完成）/);
  assert.match(markup, /data-status="completed"[^]*?data-icon="check"[^]*?交付 HTML/);
});

test('workspace execution history is closed by default and labels an unconfirmed step truthfully', () => {
  const markup = renderToStaticMarkup(createElement(AgentProgressSummary, {
    collapsible: true,
    steps: [{ stage: 'workspace_tool', message: 'Read a workspace file', status: 'active' }],
  }));
  assert.match(markup, /^<details class="agent-progress-summary"><summary>执行过程 · 1 个工作区步骤<\/summary>/);
  assert.match(markup, /<ol class="agent-progress-steps" aria-label="执行步骤">/);
  assert.doesNotMatch(markup, /<details\b[^>]*\bopen(?:[\s=>])/);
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
  assert.match(markup, /^<details class="agent-progress-summary"><summary>.*data-icon="terminal".*已运行 1 条命令.*<\/summary><div class="agent-command-steps" aria-label="执行步骤"><details class="agent-command-step" data-state="failed"><summary/u);
  assert.doesNotMatch(markup.match(/^<details[^>]*>/)?.[0] || '', /\bopen(?:[\s=>])/);
  assert.match(markup, /npm run test/);
  assert.match(markup, /工作目录<\/dt><dd>\/fixture<\/dd>/);
  assert.match(markup, /退出码<\/dt><dd>2<\/dd>/);
  assert.match(markup, /耗时<\/dt><dd>0\.35 秒<\/dd>/);
  assert.match(markup, /标准输出.*TAP version 13.*标准错误.*TS2322/);
  assert.match(markup, /输出已限长或隐藏敏感内容/);
  assert.match(markup, /<ol class="agent-progress-steps" aria-label="生成阶段记录">/);
  assert.match(markup, /整理回复/);
});

test('mixed live execution counts only received workspace steps, commands and file operations', () => {
  const command = {
    id: 'observed-command', label: '检查项目', executable: 'npm', args: ['run', 'check'], directory: '/fixture',
    state: 'running', exitCode: null, durationMs: 0, stdout: '', stderr: '', outputTruncated: false,
  };
  const markup = renderToStaticMarkup(createElement(AgentProgressSummary, {
    live: true,
    commandSteps: [command, { ...command, id: 'observed-file', kind: 'file', label: '读取文件', executable: 'read_file', args: ['README.md'], state: 'succeeded' }],
    steps: [
      { stage: 'workspace_tool', message: '读取项目文件', status: 'completed', durationMs: 42 },
      { stage: 'workspace_tool', message: '运行检查', status: 'active' },
      { stage: 'answering', message: '整理回复', status: 'waiting' },
    ],
  }));
  assert.match(markup, /^<details class="agent-progress-summary"><summary>等待中 · 整理回复 · .*data-icon="terminal".*已运行 1 条命令.*1 次文件操作.*2 个工作区步骤<\/summary>/u);
  assert.doesNotMatch(markup.match(/^<details[^>]*>/)?.[0] || '', /\bopen(?:[\s=>])/);
  assert.equal((markup.match(/class="agent-progress-summary"/g) || []).length, 1);
  assert.equal((markup.match(/class="agent-command-step"/g) || []).length, 2);
  assert.equal((markup.match(/class="agent-command-step"[^>]*\bopen=""/g) || []).length, 1);
  assert.equal((markup.match(/<li /g) || []).length, 3);
  assert.match(markup, /npm run check/);
  assert.match(markup, /文件操作<\/dt><dd><code>read_file README\.md<\/code>/);
  assert.match(markup, /读取项目文件 · 42 ms/);
  assert.match(markup, /运行检查（进行中）/);
  assert.match(markup, /整理回复（等待审批）/);
});

test('file-only receipts do not imply CLI commands or workspace progress', () => {
  const markup = renderToStaticMarkup(createElement(AgentProgressSummary, {
    commandSteps: [{
      id: 'read-only', kind: 'file', label: '读取文件', executable: 'read_file', args: ['README.md'], directory: '/fixture',
      state: 'succeeded', exitCode: null, durationMs: 15, stdout: 'Observed file content', stderr: '', outputTruncated: false,
    }],
  }));
  assert.match(markup, /^<details class="agent-progress-summary"><summary>执行过程 · 1 次文件操作<\/summary>/);
  assert.doesNotMatch(markup, /条命令|个工作区步骤|<ol|退出码/);
  assert.doesNotMatch(markup.match(/^<details[^>]*>/)?.[0] || '', /\bopen(?:[\s=>])/);
  assert.doesNotMatch(markup, /class="agent-command-step"[^>]*\bopen=""/);
  assert.match(markup, /Observed file content/);
});

test('generation-only summaries retain both labels and empty history renders nothing', () => {
  for (const collapsible of [false, true]) {
    const markup = renderToStaticMarkup(createElement(AgentProgressSummary, {
      collapsible, live: true,
      steps: [{ stage: 'html_generation', message: '生成 HTML', status: 'active' }],
    }));
    assert.match(markup, /^<details class="agent-progress-summary"><summary>/);
    assert.ok(markup.includes(`<summary>${collapsible ? '处理过程 · 1 个阶段' : '查看生成过程（1 个阶段）'}</summary>`));
    assert.doesNotMatch(markup, /<details\b[^>]*\bopen(?:[\s=>])|执行过程|命令执行步骤/);
    assert.match(markup, /aria-label="生成阶段记录"/);
    assert.match(markup, /生成 HTML（进行中）/);
    assert.equal(renderToStaticMarkup(createElement(AgentProgressSummary, { collapsible })), '');
  }
});
