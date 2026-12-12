import assert from 'node:assert/strict';
import test from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createTsRequire } from './ts-require.mjs';

const AgentProgressSummary = createTsRequire(new URL('..', import.meta.url).pathname)('./components/AgentProgressSummary').default;

const command = {
  id: 'command-1', label: '检查项目', executable: 'npm', args: ['run', 'typecheck'],
  directory: 'C:/project', state: 'succeeded', exitCode: 0, durationMs: 1250,
  stdout: 'Typecheck passed', stderr: '', outputTruncated: false,
};
const failedCommand = {
  ...command, id: 'command-2', label: '运行测试', args: ['test'], state: 'failed',
  exitCode: 1, stdout: '', stderr: 'Test failed',
};
const file = {
  ...command, id: 'file-1', kind: 'file', label: '读取文件', executable: 'read_file',
  args: ['README.md'], stdout: 'Project README',
};

const render = (props = {}) => renderToStaticMarkup(createElement(AgentProgressSummary, props));

function assertClosedDetails(markup, commandCount) {
  const details = markup.match(/<details\b[^>]*>/g) ?? [];
  assert.equal(details.length, commandCount + 1);
  assert.match(details[0], /class="agent-progress-summary"/);
  for (const tag of details) assert.doesNotMatch(tag, /\sopen(?:\s|=|>)/);
  for (const tag of details.slice(1)) assert.match(tag, /class="agent-command-step"/);
  assert.equal((markup.match(/<summary\b/g) ?? []).length, details.length);
}

test('command and file receipts have independent closed disclosures inside execution history', () => {
  const markup = render({ commandSteps: [command, failedCommand, file] });

  assertClosedDetails(markup, 3);
  assert.match(markup, /<summary>执行过程 · 2 条命令 · 1 次文件操作<\/summary>/);
  assert.equal((markup.match(/class="agent-command-caret"/g) ?? []).length, 3);
  assert.match(markup, /Typecheck passed/);
  assert.match(markup, /Test failed/);
  assert.match(markup, /Project README/);
  assert.match(markup, /<dt>退出码<\/dt><dd>1<\/dd>/);
  assert.match(markup, /<dt>文件操作<\/dt>/);
  assert.ok(markup.endsWith('</div></details>'), 'receipt disclosures are nested inside execution history');
});

test('live execution and recovered history both leave each command closed', () => {
  for (const live of [true, false]) {
    const markup = render({
      live, collapsible: true,
      commandSteps: [{ ...command, state: 'running', exitCode: null, stdout: '', durationMs: 0 }],
      steps: [{ stage: 'workspace_tool', status: 'active', message: '检查工作区' }],
    });
    assertClosedDetails(markup, 1);
    assert.match(markup, /执行过程 · 1 条命令 · 1 个工作区步骤/);
    assert.match(markup, /等待进程输出/);
    assert.ok(markup.includes(live ? '（进行中）' : '（结果未确认）'));
  }
});

test('file-only and workspace-only histories stay collapsed without inventing commands', () => {
  const fileMarkup = render({ commandSteps: [file] });
  assertClosedDetails(fileMarkup, 1);
  assert.match(fileMarkup, /<summary>执行过程 · 1 次文件操作<\/summary>/);
  assert.doesNotMatch(fileMarkup, /退出码|条命令/);

  const workspaceMarkup = render({ steps: [{ stage: 'workspace_tool', status: 'completed', message: '已检查工作区' }] });
  assertClosedDetails(workspaceMarkup, 0);
  assert.match(workspaceMarkup, /执行过程 · 1 个工作区步骤/);
  assert.match(workspaceMarkup, /已检查工作区/);
});

test('empty history stays absent and generation history retains its existing collapsed summary', () => {
  assert.equal(render(), '');
  for (const collapsible of [true, false]) {
    const markup = render({ collapsible, steps: [{ stage: 'answering', status: 'completed', message: '已生成回复' }] });
    assertClosedDetails(markup, 0);
    assert.ok(markup.includes(collapsible ? '处理过程 · 1 个阶段' : '查看生成过程（1 个阶段）'));
  }
});
