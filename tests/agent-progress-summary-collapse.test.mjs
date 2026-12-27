import assert from 'node:assert/strict';
import test from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createTsRequire } from './ts-require.mjs';

const load = createTsRequire(new URL('..', import.meta.url).pathname, {
  './AgentExecutionPlanCard.module.css': { __esModule: true, default: { card: 'execution-plan-card' } },
});
const AgentProgressSummary = load('./components/AgentProgressSummary').default;
const AgentCommandSteps = load('./components/AgentCommandSteps').default;
const { readCommandSteps } = load('./lib/agent/command-step-history');
const { readAgentExecutionPlanSummary } = load('./packages/contracts/agent-plan');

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

function assertDetails(markup, commandCount, open = []) {
  const details = markup.match(/<details\b[^>]*>/g) ?? [];
  assert.equal(details.length, commandCount + 1);
  assert.match(details[0], /class="agent-progress-summary"/);
  assert.deepEqual(details.flatMap((tag, index) => /\sopen(?:\s|=|>)/.test(tag) ? [index] : []), open);
  for (const tag of details.slice(1)) assert.match(tag, /class="agent-command-step"/);
  assert.equal((markup.match(/<summary\b/g) ?? []).length, details.length);
}

test('command headers and exit codes stay visible with completed output collapsed', () => {
  const markup = render({ commandSteps: [command, failedCommand, file] });

  assertDetails(markup, 3);
  assert.match(markup, /成功 · 退出码 0 · 1.3s/);
  assert.match(markup, /失败 · 退出码 1/);
  assert.match(markup, /data-icon="terminal".*已运行 2 条命令.*1 次文件操作/u);
  assert.equal((markup.match(/class="agent-command-caret"/g) ?? []).length, 3);
  assert.match(markup, /Typecheck passed/);
  assert.match(markup, /Test failed/);
  assert.match(markup, /Project README/);
  assert.match(markup, /<dt>退出码<\/dt><dd>1<\/dd>/);
  assert.match(markup, /<dt>文件操作<\/dt>/);
  assert.ok(markup.endsWith('</div></details>'), 'receipt disclosures are nested inside execution history');
});

test('live command details stay expanded on request and recovered history keeps headers visible', () => {
  for (const live of [true, false]) {
    const markup = render({
      live, collapsible: true,
      commandSteps: [{ ...command, state: 'running', exitCode: null, stdout: '', durationMs: 0 }],
      steps: [{ stage: 'workspace_tool', status: 'active', message: '检查工作区' }],
    });
    assertDetails(markup, 1, live ? [1] : []);
    assert.match(markup, live ? /执行中 · 检查项目.*data-icon="terminal".*已运行 1 条命令.*1 个工作区步骤/u : /结果待核对 · 检查项目.*data-icon="terminal".*已运行 1 条命令.*1 个工作区步骤/u);
    assert.match(markup, /等待进程输出/);
    assert.ok(markup.includes(live ? '（进行中）' : '（结果未确认）'));
  }
});

test('live summaries name the current operation and approval waits without expanding the history', () => {
  const runningMarkup = render({
    live: true,
    commandSteps: [{ ...command, state: 'running', exitCode: null, stdout: '', durationMs: 0 }],
  });
  assert.match(runningMarkup, /执行中 · 检查项目.*data-icon="terminal".*已运行 1 条命令/u);
  assert.match(runningMarkup, /<details class="agent-progress-summary">/u);

  const waitingMarkup = render({
    live: true,
    steps: [{ stage: 'workspace_tool', status: 'waiting', message: '等待批准运行 npm test' }],
  });
  assert.match(waitingMarkup, /等待中 · 等待批准运行 npm test · 执行过程 · 1 个工作区步骤/u);
  assert.doesNotMatch(waitingMarkup, /<details class="agent-progress-summary"[^>]*open=/u);

  const recoveredMarkup = render({
    commandSteps: [{ ...command, state: 'running', exitCode: null, stdout: '', durationMs: 0 }],
  });
  assert.match(recoveredMarkup, /结果待核对 · 检查项目/u);
});
test('file-only and workspace-only histories stay collapsed without inventing commands', () => {
  const fileMarkup = render({ commandSteps: [file] });
  assertDetails(fileMarkup, 1);
  assert.match(fileMarkup, /<summary>执行过程 · 1 次文件操作<\/summary>/);
  assert.doesNotMatch(fileMarkup, /退出码|条命令/);

  const workspaceMarkup = render({ steps: [{ stage: 'workspace_tool', status: 'completed', message: '已检查工作区' }] });
  assertDetails(workspaceMarkup, 0);
  assert.match(workspaceMarkup, /执行过程 · 1 个工作区步骤/);
  assert.match(workspaceMarkup, /已检查工作区/);
});

test('managed workspace review shows file diffs inside a collapsed execution receipt', () => {
  const commandSteps = readCommandSteps([{
    id: 'managed-workspace-review', kind: 'workspace', label: '工作区变更核对', state: 'succeeded', coverage: 'complete',
    files: [{ path: 'src/update.ts', change: 'modified', diff: '--- a/src/update.ts\n+++ b/src/update.ts\n-const oldValue = 1;\n+const oldValue = 2;' }],
    totalChanges: 1, durationMs: 8,
  }]);
  const markup = render({ commandSteps });

  assertDetails(markup, 1);
  assert.match(markup, /执行过程 · 1 次工作区核对/u);
  assert.match(markup, /观察到 1 个文件变化/u);
  assert.match(markup, /修改 · src\/update\.ts/u);
  assert.match(markup, /-const oldValue = 1;/u);
  assert.match(markup, /\+const oldValue = 2;/u);
  assert.doesNotMatch(markup, /<details class="agent-command-step"[^>]*\bopen=""/u);
});

test('empty history stays absent and generation history retains its existing collapsed summary', () => {
  assert.equal(render(), '');
  for (const collapsible of [true, false]) {
    const markup = render({ collapsible, steps: [{ stage: 'answering', status: 'completed', message: '已生成回复' }] });
    assertDetails(markup, 0);
    assert.ok(markup.includes(collapsible ? '处理过程 · 1 个阶段' : '查看生成过程（1 个阶段）'));
  }
});

test('the live composer stays compact and the settled reply retains its collapsed plan and verification receipt', () => {
  const executionPlan = readAgentExecutionPlanSummary({
    revision: 2,
    status: 'running',
    objective: '修复入口并运行测试',
    acceptanceCriteria: ['测试通过', '浏览器中的登录流程符合产品要求'],
    currentStepId: 'test',
    budget: { maxCostUsd: 99 },
    steps: [
      { id: 'inspect', kind: 'inspect', label: '检查项目', purpose: '读取相关文件', status: 'completed', lastFailure: 'private error' },
      { id: 'test', kind: 'execute', label: '运行测试', purpose: '验证改动', status: 'running', lastToolName: 'internal_tool_name' },
    ],
  });
  const props = {
    executionPlan,
    verificationSummary: {
      planRevision: 2,
      passed: ['test'], pending: ['build'], checks: { passed: 1, total: 2 },
      verifiedReadbacks: 0, pendingReadbacks: 0, pendingRetests: 0, unconfirmed: false,
      criteriaEvidence: [
        { criterionIndex: 0, status: 'passed', checks: ['test'] },
        { criterionIndex: 1, status: 'unlinked', checks: [] },
      ],
    },
  };
  const liveMarkup = render({ ...props, live: true });
  assert.doesNotMatch(liveMarkup, /execution-plan-card/u, 'a live execution plan must not stretch the composer');
  const markup = render(props);

  assert.match(markup, /^<details><summary>/u);
  assert.doesNotMatch(markup, /<details[^>]*\bopen(?:\s|=|>)/u, 'settled plans stay collapsed by default');
  assert.match(markup, /修复入口并运行测试/);
  assert.match(markup, /测试通过/);
  assert.match(markup, /已由测试验证/);
  assert.match(markup, /尚未关联可执行检查/);
  assert.match(markup, /运行测试/);
  assert.match(markup, /已完成 1\/2 项检查/);
  assert.match(markup, /通过：测试/);
  assert.match(markup, /待完成：构建/);
  assert.doesNotMatch(markup, /private error|internal_tool_name|99/);
});

test('a live AgentRun shows its authoritative current plan step before any tool receipt exists', () => {
  const executionPlan = readAgentExecutionPlanSummary({
    revision: 1,
    status: 'running',
    objective: '修复上传功能',
    currentStepId: 'write-and-verify',
    acceptanceCriteria: ['修复写入项目并通过测试'],
    steps: [
      { id: 'inspect', kind: 'inspect', label: '检查项目现状', purpose: '定位上传问题', status: 'completed' },
      { id: 'write-and-verify', kind: 'execute', label: '写入修复并运行测试', purpose: '修复后复验', status: 'running' },
    ],
  });
  const markup = render({ executionPlan, live: true, collapsible: true });

  assert.match(markup, /当前步骤：写入修复并运行测试/u);
  assert.doesNotMatch(markup, /修复上传功能|定位上传问题|execution-plan-card|<details/u);
});

test('a live plan step does not duplicate an existing command or workspace receipt', () => {
  const executionPlan = readAgentExecutionPlanSummary({
    revision: 1,
    status: 'running',
    objective: '修复上传功能',
    currentStepId: 'write-and-verify',
    acceptanceCriteria: [],
    steps: [{ id: 'write-and-verify', kind: 'execute', label: '写入修复并运行测试', purpose: '复验', status: 'running' }],
  });
  const markup = render({
    executionPlan,
    live: true,
    commandSteps: [{ ...command, state: 'running', exitCode: null, stdout: '', durationMs: 0 }],
  });

  assert.doesNotMatch(markup, /当前步骤：/u);
  assert.match(markup, /执行中 · 检查项目/u);
});

test('verification from another plan revision stays historical and does not mark new criteria', () => {
  const executionPlan = readAgentExecutionPlanSummary({
    revision: 2, status: 'running', objective: '更新登录体验', acceptanceCriteria: ['登录页符合新规范'],
    steps: [{ id: 'inspect', kind: 'inspect', label: '检查项目', purpose: '读取文件', status: 'completed' }],
  });
  const markup = render({ executionPlan, verificationSummary: {
    planRevision: 1, passed: ['test'], pending: [], verifiedReadbacks: 0, pendingReadbacks: 0,
    pendingRetests: 0, unconfirmed: false, criteriaEvidence: [{ criterionIndex: 0, status: 'passed', checks: ['test'] }],
  } });

  assert.match(markup, /上一计划\/检查点的验收结果/);
  assert.doesNotMatch(markup, /已由测试验证/);
});


test('tool, screenshot, and Ultra delegation receipts survive sanitization and remain individually expandable', () => {
  const steps = readCommandSteps([
    { id: 'mcp-capture', kind: 'tool', label: 'MCP 调用', toolName: 'desktop__screenshot', state: 'succeeded', durationMs: 24 },
    { id: 'observed-image', kind: 'image', label: '收到 MCP 图像', toolName: 'desktop__screenshot', imageCount: 1,
      previewUrls: ['/api/storage/file?name=screen.png'], modelInput: 'received', state: 'succeeded', durationMs: 35 },
    { id: 'child-run-123456', kind: 'delegation', label: '子智能体 1', parentRunId: 'parent-run-123456',
      modelId: 'test-model', index: 1, task: '通过 CLI 运行真实测试并报告退出码', modelCalls: 2,
      state: 'succeeded', durationMs: 82, totalTokens: 91, toolCalls: 1,
      finding: 'CLI 回执显示入口文件为 src/index.ts。' },
    { id: 'child-cli-123456', agentRunId: 'child-run-123456', label: '子智能体 CLI', executable: 'npm', args: ['test'],
      directory: 'C:/project', state: 'succeeded', exitCode: 0, durationMs: 72, stdout: '真实测试通过', stderr: '', outputTruncated: false },
  ]);
  const markup = render({ commandSteps: steps });

  assert.match(markup, /data-icon="terminal".*已运行 1 条命令.*其他工具 1 次.*1 次图像观察.*1 个子智能体/u);
  assert.match(markup, /desktop__screenshot/);
  assert.match(markup, /智能体查看的图像 1/);
  assert.match(markup, /CLI 回执显示入口文件为 src\/index\.ts/);
  assert.match(markup, /<dt>工具调用<\/dt><dd>1<\/dd>/);
  assert.match(markup, /<dt>分工<\/dt><dd>通过 CLI 运行真实测试并报告退出码<\/dd>/);
  assert.match(markup, /<dt>实际模型调用<\/dt><dd>2<\/dd>/);
  assert.match(markup, /CLI 执行步骤 · 1/);
  assert.equal((markup.match(/class="agent-command-step"/g) || []).length, 4);
  assert.equal((markup.match(/class="agent-command-step"[^>]*\bopen=""/g) || []).length, 0);
  assert.match(markup, /<details class="agent-progress-summary">/);
  assert.doesNotMatch(markup, /<details class="agent-progress-summary"[^>]*open/u);
  const running = steps.map(step => step.agentRunId ? { ...step, state: 'running', exitCode: null } : step);
  assertDetails(render({ commandSteps: running, live: true }), 4, [3, 4]);
  assert.match(renderToStaticMarkup(createElement(AgentCommandSteps, { steps })), /图像已随视觉模型请求发送；Provider 已返回响应/);
});

test('filesystem write receipts show scoped paths, edit evidence, and preview-only status', () => {
  const steps = readCommandSteps([
    { id: 'file-edit', kind: 'tool', label: 'MCP 调用', toolName: 'edit_file', state: 'succeeded', durationMs: 21,
      filesystemWrite: {
        operation: 'edit_file', mode: 'mutation', status: 'succeeded',
        paths: [{ role: 'target', rootLabel: '项目', path: 'src/app.ts' }],
        verification: 'readback_verified',
        diff: '--- /private/project/src/app.ts\n+++ /private/project/src/app.ts\n@@ -1 +1 @@\n-old\n+new',
      } },
    { id: 'file-preview', kind: 'tool', label: 'MCP 调用', toolName: 'edit_file', state: 'succeeded', durationMs: 8,
      filesystemWrite: {
        operation: 'edit_file', mode: 'preview', status: 'succeeded',
        paths: [{ role: 'target', rootLabel: '项目', path: 'src/next.ts' }],
        verification: 'preview_only',
      } },
  ]);
  const markup = render({ commandSteps: steps });

  assert.match(markup, /编辑文件 · 项目\/src\/app\.ts/);
  assert.match(markup, /写入后读回核验通过/);
  assert.match(markup, /<dt>文件路径<\/dt><dd><code>项目\/src\/app\.ts<\/code><\/dd>/);
  assert.match(markup, /--- 项目\/src\/app\.ts/);
  assert.match(markup, /仅生成差异预览，未写入文件/);
  assert.doesNotMatch(markup, /\/private\/project/u);
});

test('filesystem read receipts show the authorized relative path without retaining file content or digest values', () => {
  const steps = readCommandSteps([
    { id: 'file-read', kind: 'tool', label: '读取文件', toolName: 'read_text_file', state: 'succeeded', durationMs: 21,
      filesystemReadReceipt: {
        path: { role: 'target', rootLabel: '项目', path: 'src/agent.ts' },
        status: 'succeeded', content_digest_recorded: true,
      } },
    { id: 'unsafe-read', kind: 'tool', label: '读取文件', toolName: 'read_file', state: 'succeeded', durationMs: 21,
      filesystemReadReceipt: {
        path: { role: 'target', rootLabel: '项目', path: '/private/project/secret.txt' },
        status: 'succeeded', content_digest_recorded: true,
      } },
  ]);
  const markup = render({ commandSteps: steps });

  assert.equal(steps[0].filesystemReadReceipt?.path.path, 'src/agent.ts');
  assert.equal(steps[1].filesystemReadReceipt, undefined);
  assert.match(markup, /读取 · 项目\/src\/agent\.ts/u);
  assert.match(markup, /<dt>文件路径<\/dt><dd><code>项目\/src\/agent\.ts<\/code><\/dd>/u);
  assert.match(markup, /内容摘要回执<\/dt><dd>已记录（不含正文或摘要值）/u);
  assert.doesNotMatch(markup, /private\/project|secret\.txt/u);
});

test('terminal receipts show uncertain and unstarted outcomes without a fabricated exit', () => {
  for (const [state, label] of [['timed_out', '超时'], ['cancelled', '已取消'], ['unknown', '待核对'], ['failed', '未启动']]) {
    const markup = render({ commandSteps: [{ ...command, executable: 'PowerShell · MXC 操作系统沙箱',
      args: ['node check.cjs'], state, started: state === 'failed' ? false : state === 'unknown' ? undefined : true, exitCode: null }] });
    assert.ok(markup.includes(label));
    if (state === 'failed') { assert.match(markup, /命令未启动 · 1 条/u); assert.doesNotMatch(markup, /已运行/u); }
    if (state === 'unknown') assert.match(markup, /命令状态待核 · 1 条/u);
    assert.match(markup, /<code>node check.cjs<\/code>/);
    assert.doesNotMatch(markup, /退出码 0/);
  }
  const coded = render({ commandSteps: [{ ...command, state: 'failed', started: false, exitCode: null, errorCode: 'SUPERVISOR_REJECTED' }] });
  assert.match(coded, /<dt>错误代码<\/dt><dd><code>SUPERVISOR_REJECTED<\/code><\/dd>/u);
});
