import assert from 'node:assert/strict';
import test from 'node:test';
import { createHash } from 'node:crypto';
import { createTsRequire } from './ts-require.mjs';

const load = createTsRequire(process.cwd(), {
  '@/lib/tools': { isArchiveToolCall: () => false },
  '@/lib/skills': { SKILL_TOOL_MAX_CALLS: 24, stripToolCallMarkup: (text) => text },
  '@/lib/agent/inline-tool-calls': { parseInlineToolCalls: () => [] },
});
const { pendingProjectTerminalCompletionPrompt, runMcpCapabilityFollowup } = load('./apps/api/agent-execution');
const { runToolLoop } = load('./packages/tool-runtime/tool-loop');

test('only active, non-detached terminal jobs block an AgentRun final answer', () => {
  const prompt = pendingProjectTerminalCompletionPrompt([
    { id: 'finite-running', state: 'running', detached: false },
    { id: 'service-detached', state: 'running', detached: true },
    { id: 'already-done', state: 'succeeded', detached: false },
  ]);
  assert.match(prompt, /finite-running/u);
  assert.doesNotMatch(prompt, /service-detached|already-done/u);
  assert.equal(pendingProjectTerminalCompletionPrompt([
    { id: 'service-detached', state: 'running', detached: true },
    { id: 'already-done', state: 'succeeded' },
  ]), false);
});

function toolCall(id, name, args) {
  return { id, function: { name, arguments: JSON.stringify(args) } };
}

function toolReceipt(call, ok, extra = {}) {
  return {
    role: 'tool',
    tool_call_id: call.id,
    content: JSON.stringify({ ok, ...extra }),
  };
}

function invalidArgumentFailure(call) {
  return {
    callId: call.id,
    toolName: call.function.name,
    category: 'model_misuse',
    code: 'INVALID_ARGUMENTS',
    message: '路径参数无效',
    retryable: false,
    recovery: 'repair_arguments',
    readOnly: false,
    evidence: [{ kind: 'arguments', detail: '路径参数无效', signal: 'validation_code', value: 'INVALID_ARGUMENTS' }],
  };
}

test('项目命令超过旧十分钟预算后仍能继续读取结果并回复', async () => {
  let now = 0;
  let modelCalls = 0;
  const outcome = await runMcpCapabilityFollowup({
    messages: [],
    toolRuntime: {
      runLoop: runToolLoop,
      executeCalls: async (calls) => {
        now += 11 * 60_000;
        return {
          results: calls.map((call) => toolReceipt(call, true, { exitCode: 0 })),
          deferredCalls: [],
          stalled: false,
          failures: [],
        };
      },
    },
    boundToolResult: (content) => content,
    mcpTools: [{ function: { name: 'project_terminal' } }],
    maxSteps: 3,
    maxCalls: 3,
    now: () => now,
    shouldContinue: () => true,
    callModel: async () => {
      modelCalls += 1;
      return modelCalls === 1
        ? { content: null, tool_calls: [toolCall('long-command', 'project_terminal', { command: 'npm test' })] }
        : { content: '命令结果已读取，复测完成。', tool_calls: [] };
    },
  });
  assert.equal(outcome.stopReason, 'no_tool_calls');
  assert.equal(outcome.text, '命令结果已读取，复测完成。');
  assert.equal(modelCalls, 2);
});

test('批量调用里多个参数失败时保留成功结果并逐个恢复', async () => {
  const firstFailed = toolCall('bad-1', 'filesystem_read', { path: '' });
  const secondFailed = toolCall('bad-2', 'filesystem_read', { path: null });
  const completed = toolCall('good-1', 'filesystem_read', { path: '/verified.txt' });
  const firstRepair = toolCall('repair-1', 'filesystem_read', { path: '/found/first.txt' });
  const secondRepair = toolCall('repair-2', 'filesystem_read', { path: '/found/second.txt' });
  const pendingCalls = [firstRepair, secondRepair];
  const prompts = [];
  const observedMessages = [];
  let modelCalls = 0;
  const executed = [];
  const messages = [
    { role: 'assistant', tool_calls: [firstFailed, secondFailed, completed] },
    toolReceipt(firstFailed, false),
    toolReceipt(secondFailed, false),
    toolReceipt(completed, true, { content: '已有成功结果' }),
  ];

  const outcome = await runMcpCapabilityFollowup({
    messages,
    toolRuntime: {
      runLoop: runToolLoop,
      executeCalls: async (calls) => {
        executed.push(...calls.map((call) => call.id));
        return { results: calls.map((call) => toolReceipt(call, true, { content: call.id })), deferredCalls: [], stalled: false, failures: [] };
      },
    },
    boundToolResult: (content) => content,
    mcpTools: [{ function: { name: 'filesystem_read' } }],
    maxSteps: 4,
    maxCalls: 4,
    deadlineMs: 10_000,
    failureRecovery: true,
    priorBatch: {
      calls: [firstFailed, secondFailed, completed],
      execution: {
        results: [toolReceipt(firstFailed, false), toolReceipt(secondFailed, false), toolReceipt(completed, true)],
        deferredCalls: [],
        stalled: false,
        failures: [invalidArgumentFailure(firstFailed), invalidArgumentFailure(secondFailed)],
      },
    },
    shouldContinue: () => true,
    callModel: async (stepMessages, toolOptions) => {
      modelCalls += 1;
      prompts.push(String(stepMessages.at(-1)?.content || ''));
      observedMessages.push(stepMessages);
      if (pendingCalls.length) return { content: null, tool_calls: [pendingCalls.shift()] };
      return { content: '两个路径都已修复，保留并完成已有结果。', tool_calls: [] };
    },
  });

  assert.equal(outcome.stopReason, 'no_tool_calls');
  assert.equal(outcome.text, '两个路径都已修复，保留并完成已有结果。');
  assert.equal(modelCalls, 3);
  assert.ok(observedMessages[0].some((message) => message.role === 'tool' && message.tool_call_id === completed.id && JSON.parse(message.content).ok === true), 'the acknowledged success remains in the model history during recovery');
  assert.deepEqual(executed, ['repair-1', 'repair-2']);
  assert.deepEqual(outcome.recoveredCalls, [
    { failedCallId: 'bad-1', successfulCallId: 'repair-1' },
    { failedCallId: 'bad-2', successfulCallId: 'repair-2' },
  ]);
  assert.match(prompts[0], /只允许修正参数/);
  assert.match(prompts[1], /只允许修正参数/);
});

test('工具失败后只允许改走已下发的只读替代工具，并把失败观察保留给模型', async () => {
  const failed = toolCall('missing-1', 'missing_lookup', { query: 'target' });
  const alternate = toolCall('list-1', 'list_directory', { path: '/project' });
  const prompts = [];
  const observedMessages = [];
  let modelCalls = 0;
  const outcome = await runMcpCapabilityFollowup({
    messages: [
      { role: 'assistant', tool_calls: [failed] },
      toolReceipt(failed, false, { error: 'CAPABILITY_MISSING' }),
    ],
    toolRuntime: {
      runLoop: runToolLoop,
      executeCalls: async (calls) => ({
        results: calls.map((call) => toolReceipt(call, true, { entries: ['package.json'] })),
        deferredCalls: [],
        stalled: false,
        failures: [],
      }),
    },
    boundToolResult: (content) => content,
    mcpTools: [{ function: { name: 'missing_lookup' } }, { function: { name: 'list_directory' } }],
    readOnlyToolNames: ['list_directory'],
    maxSteps: 4,
    maxCalls: 4,
    deadlineMs: 10_000,
    failureRecovery: true,
    priorBatch: {
      calls: [failed],
      execution: {
        results: [toolReceipt(failed, false, { error: 'CAPABILITY_MISSING' })],
        deferredCalls: [],
        stalled: false,
        failures: [{
          callId: failed.id,
          toolName: failed.function.name,
          category: 'capability_missing',
          code: 'CAPABILITY_MISSING',
          message: '没有对应能力',
          retryable: false,
          recovery: 'provide_tool',
          readOnly: false,
          evidence: [{ kind: 'policy', detail: '能力缺失', signal: 'policy_decision', value: 'allowed' }],
        }],
      },
    },
    shouldContinue: () => true,
    callModel: async (messages, toolOptions) => {
      modelCalls += 1;
      prompts.push({ instruction: String(messages.at(-1)?.content || ''), toolOptions });
      observedMessages.push(messages);
      return modelCalls === 1
        ? { content: null, tool_calls: [alternate] }
        : { content: '我通过目录列表找到了 package.json。', tool_calls: [] };
    },
  });

  assert.equal(outcome.stopReason, 'no_tool_calls');
  assert.equal(outcome.text, '我通过目录列表找到了 package.json。');
  assert.equal(modelCalls, 2);
  assert.deepEqual(prompts[0].toolOptions, { toolNames: ['list_directory'] });
  assert.match(prompts[0].instruction, /只读替代工具/);
  assert.ok(observedMessages[0].some((message) => message.role === 'tool'
    && message.tool_call_id === failed.id && JSON.parse(message.content).ok === false));
  assert.deepEqual(outcome.trace[0].calls, ['list_directory']);
});

test('审批或策略拦截保持硬停止，不进入自动恢复', async () => {
  const blocked = toolCall('blocked-1', 'filesystem_write', { path: '/protected.txt', content: 'x' });
  let modelCalls = 0;
  let executions = 0;
  const outcome = await runMcpCapabilityFollowup({
    messages: [{ role: 'assistant', tool_calls: [blocked] }, toolReceipt(blocked, false)],
    toolRuntime: {
      runLoop: runToolLoop,
      executeCalls: async () => { executions += 1; return { results: [], deferredCalls: [], stalled: false, failures: [] }; },
    },
    boundToolResult: (content) => content,
    mcpTools: [{ function: { name: 'filesystem_write' } }],
    maxSteps: 4,
    maxCalls: 4,
    failureRecovery: true,
    verification: { projectWork: true, plan: { objective: '运行测试', acceptanceCriteria: [] }, terminalName: 'project_terminal', tools: [] },
    priorBatch: {
      calls: [blocked],
      execution: {
        results: [toolReceipt(blocked, false)],
        deferredCalls: [],
        stalled: false,
        failures: [{
          ...invalidArgumentFailure(blocked),
          category: 'policy_blocked',
          code: 'WRITE_APPROVAL_REQUIRED',
          recovery: 'request_authorization',
          evidence: [{ kind: 'policy', detail: '需要审批', signal: 'policy_decision', value: 'defer' }],
        }],
      },
    },
    shouldContinue: () => true,
    callModel: async () => { modelCalls += 1; return { content: '不应运行', tool_calls: [] }; },
  });

  assert.equal(outcome.stopReason, 'tool_failure');
  assert.equal(outcome.verificationGap, undefined);
  assert.equal(outcome.text, '');
  assert.equal(modelCalls, 0);
  assert.equal(executions, 0);
});


test('incomplete or ambiguous batch receipts block every automatic recovery', async () => {
  const failed = toolCall('failed-1', 'filesystem_read', { path: '' });
  const other = toolCall('other-1', 'filesystem_read', { path: '/verified.txt' });
  const failure = invalidArgumentFailure(failed);
  const scenarios = [
    {
      name: 'unmatched requested call',
      calls: [failed, other],
      execution: { results: [toolReceipt(failed, false)], failures: [failure] },
    },
    {
      name: 'missing failure call id',
      calls: [failed],
      execution: { results: [toolReceipt(failed, false)], failures: [{ ...failure, callId: undefined }] },
    },
    {
      name: 'ambiguous duplicate call id',
      calls: [failed, { ...failed, function: { ...failed.function, arguments: '{"path":null}' } }],
      execution: { results: [toolReceipt(failed, false)], failures: [failure] },
    },
    {
      name: 'category recovery budget exceeded',
      calls: ['', null, '/missing-a', '/missing-b'].map((path, index) => toolCall(`failed-${index}`, 'filesystem_read', { path })),
      execution: {
        results: ['', null, '/missing-a', '/missing-b'].map((path, index) => toolReceipt(toolCall(`failed-${index}`, 'filesystem_read', { path }), false)),
        failures: ['', null, '/missing-a', '/missing-b'].map((path, index) => invalidArgumentFailure(toolCall(`failed-${index}`, 'filesystem_read', { path }))),
      },
    },
  ];

  for (const scenario of scenarios) {
    let modelCalls = 0;
    let executions = 0;
    const outcome = await runMcpCapabilityFollowup({
      messages: [],
      toolRuntime: {
        runLoop: runToolLoop,
        executeCalls: async () => { executions += 1; return { results: [], deferredCalls: [], stalled: false, failures: [] }; },
      },
      boundToolResult: (content) => content,
      mcpTools: [{ function: { name: 'filesystem_read' } }],
      maxSteps: 4,
      maxCalls: 4,
      failureRecovery: true,
      priorBatch: {
        calls: scenario.calls,
        execution: { ...scenario.execution, deferredCalls: [], stalled: false },
      },
      shouldContinue: () => true,
      callModel: async () => { modelCalls += 1; return { content: '不应继续', tool_calls: [] }; },
    });

    assert.equal(outcome.stopReason, 'tool_failure', scenario.name);
    assert.equal(outcome.text, '', scenario.name);
    assert.equal(modelCalls, 0, scenario.name);
    assert.equal(executions, 0, scenario.name);
  }
});

test('mixed environment and policy failures stop before any retry call', async () => {
  const read = toolCall('read-1', 'filesystem_read', { path: '/temporary.txt' });
  const write = toolCall('write-1', 'filesystem_write', { path: '/protected.txt', content: 'x' });
  const transportFailure = {
    callId: read.id,
    toolName: read.function.name,
    category: 'environment',
    code: 'ECONNRESET',
    message: 'connection reset',
    retryable: true,
    recovery: 'inspect_and_retry',
    readOnly: true,
    evidence: [{ kind: 'execution', detail: 'connection reset', signal: 'network_error_code', value: 'ECONNRESET' }],
  };
  const policyFailure = {
    ...invalidArgumentFailure(write),
    category: 'policy_blocked',
    code: 'WRITE_APPROVAL_REQUIRED',
    message: '需要审批',
    recovery: 'request_authorization',
    evidence: [{ kind: 'policy', detail: '需要审批', signal: 'policy_decision', value: 'defer' }],
  };
  let modelCalls = 0;
  let executions = 0;
  const outcome = await runMcpCapabilityFollowup({
    messages: [{ role: 'assistant', tool_calls: [read, write] }, toolReceipt(read, false), toolReceipt(write, false)],
    toolRuntime: {
      runLoop: runToolLoop,
      executeCalls: async () => { executions += 1; return { results: [], deferredCalls: [], stalled: false, failures: [] }; },
    },
    boundToolResult: (content) => content,
    mcpTools: [{ function: { name: 'filesystem_read' } }, { function: { name: 'filesystem_write' } }],
    maxSteps: 4,
    maxCalls: 4,
    failureRecovery: true,
    priorBatch: {
      calls: [read, write],
      execution: {
        results: [toolReceipt(read, false), toolReceipt(write, false)],
        deferredCalls: [],
        stalled: false,
        failures: [transportFailure, policyFailure],
      },
    },
    shouldContinue: () => true,
    callModel: async () => { modelCalls += 1; return { content: '不应重试受保护操作', tool_calls: [] }; },
  });

  assert.equal(outcome.stopReason, 'tool_failure');
  assert.equal(modelCalls, 0);
  assert.equal(executions, 0, 'neither the denied write nor the unrelated read is executed during recovery');
});

test('a recovery cannot replay a successful operation under a changed call id', async () => {
  const failed = toolCall('failed-1', 'filesystem_read', { path: '' });
  const completed = toolCall('completed-1', 'filesystem_read', { path: '/verified.txt' });
  let modelCalls = 0;
  let executions = 0;
  const outcome = await runMcpCapabilityFollowup({
    messages: [{ role: 'assistant', tool_calls: [failed, completed] }, toolReceipt(failed, false), toolReceipt(completed, true, { content: '已有结果' })],
    toolRuntime: {
      runLoop: runToolLoop,
      executeCalls: async () => { executions += 1; return { results: [], deferredCalls: [], stalled: false, failures: [] }; },
    },
    boundToolResult: (content) => content,
    mcpTools: [{ function: { name: 'filesystem_read' } }],
    maxSteps: 4,
    maxCalls: 4,
    failureRecovery: true,
    priorBatch: {
      calls: [failed, completed],
      execution: {
        results: [toolReceipt(failed, false), toolReceipt(completed, true)],
        deferredCalls: [],
        stalled: false,
        failures: [invalidArgumentFailure(failed)],
      },
    },
    shouldContinue: () => true,
    callModel: async () => {
      modelCalls += 1;
      return { content: null, tool_calls: [toolCall('completed-2', 'filesystem_read', { path: '/verified.txt' })] };
    },
  });

  assert.equal(outcome.stopReason, 'tool_failure');
  assert.equal(outcome.text, '');
  assert.equal(modelCalls, 1);
  assert.equal(executions, 0);
});

function terminalExitFailure(call, exitCode = 2) {
  return {
    callId: call.id, toolName: 'project_terminal', category: 'command', code: 'PROJECT_TERMINAL_EXIT_NONZERO',
    message: '命令以明确的非零退出码结束。', retryable: false, recovery: 'stop', readOnly: false,
    evidence: [{ kind: 'result', detail: 'confirmed terminal process exit', signal: 'process_exit_code', value: exitCode }],
  };
}

test('a read-only search with no matches does not block delivery after the Agent reads the project', async () => {
  const search = toolCall('search-no-match', 'project_terminal', { command: 'rg --fixed-strings source-marker .' });
  const listDirectory = toolCall('read-project-after-search', 'project_terminal', { command: 'Get-ChildItem -Force' });
  const commands = [];
  let modelCalls = 0;
  const outcome = await runMcpCapabilityFollowup({
    messages: [
      { role: 'assistant', tool_calls: [search] },
      toolReceipt(search, false, { errorCode: 'PROJECT_TERMINAL_EXIT_NONZERO', exitCode: 1 }),
    ],
    toolRuntime: {
      runLoop: runToolLoop,
      executeCalls: async (calls) => {
        commands.push(...calls.map((call) => JSON.parse(call.function.arguments).command));
        return { results: calls.map((call) => toolReceipt(call, true, { exitCode: 0 })), deferredCalls: [], stalled: false, failures: [] };
      },
    },
    boundToolResult: (content) => content,
    mcpTools: [],
    recoveryFallbackTools: [{ function: { name: 'project_terminal' } }],
    fallbackToolNames: ['project_terminal'],
    terminalCommandRecovery: { toolName: 'project_terminal', failureCode: 'PROJECT_TERMINAL_EXIT_NONZERO' },
    maxSteps: 4,
    maxCalls: 4,
    failureRecovery: true,
    verification: {
      plan: {
        objective: '请读取当前项目的目录结构，并检查最可能导致 Agent 只聊天、不执行的代码入口。先实际读取文件，再给出结论。',
        acceptanceCriteria: [],
      },
      projectWork: true,
      terminalName: 'project_terminal',
      tools: [],
    },
    priorBatch: {
      calls: [search],
      execution: {
        results: [toolReceipt(search, false, { errorCode: 'PROJECT_TERMINAL_EXIT_NONZERO', exitCode: 1 })],
        deferredCalls: [],
        stalled: false,
        failures: [terminalExitFailure(search, 1)],
      },
    },
    shouldContinue: () => true,
    callModel: async (_messages, toolOptions) => {
      modelCalls += 1;
      if (modelCalls === 1) {
        assert.equal(toolOptions, undefined, 'a completed no-match search must not enter the forced failure-recovery lane');
        return { content: null, tool_calls: [listDirectory] };
      }
      return { content: '已读取项目目录和可用文件；没有源码文件，因此不虚构代码入口结论。', tool_calls: [] };
    },
  });

  assert.equal(outcome.stopReason, 'no_tool_calls');
  assert.equal(outcome.text, '已读取项目目录和可用文件；没有源码文件，因此不虚构代码入口结论。');
  assert.equal(modelCalls, 2);
  assert.deepEqual(commands, ['Get-ChildItem -Force']);
});

test('full-access missing dependencies trigger one fixed sandbox restore before retesting', async () => {
  const failed = toolCall('dependency-check', 'project_terminal', { command: 'npm run check' });
  const retest = toolCall('dependency-retest', 'project_terminal', { command: 'npm run check' });
  const restoreCommand = process.platform === 'win32'
    ? 'npm.cmd ci --ignore-scripts --no-audit --no-fund --registry=https://registry.npmjs.org/'
    : 'npm ci --ignore-scripts --no-audit --no-fund --registry=https://registry.npmjs.org/';
  const executions = [];
  let modelCalls = 0;
  const failure = { ...terminalExitFailure(failed), projectFailureKind: 'missing_dependency' };
  const outcome = await runMcpCapabilityFollowup({
    messages: [{ role: 'assistant', tool_calls: [failed] }, toolReceipt(failed, false, {
      errorCode: 'PROJECT_TERMINAL_EXIT_NONZERO', exitCode: 2, failureKind: 'missing_dependency',
    })],
    toolRuntime: {
      runLoop: runToolLoop,
      executeCalls: async (calls) => {
        executions.push(...calls.map((call) => JSON.parse(call.function.arguments)));
        return { results: calls.map((call) => toolReceipt(call, true, { exitCode: 0 })), deferredCalls: [], stalled: false, failures: [] };
      },
    },
    boundToolResult: (content) => content,
    mcpTools: [],
    recoveryFallbackTools: [{ function: { name: 'project_terminal' } }],
    fallbackToolNames: ['project_terminal'],
    terminalCommandRecovery: { toolName: 'project_terminal', failureCode: 'PROJECT_TERMINAL_EXIT_NONZERO' },
    automaticProjectRecovery: ({ failure: observed, failedCall, callId }) => {
      assert.equal(observed.projectFailureKind, 'missing_dependency');
      assert.equal(failedCall.id, failed.id);
      return { call: toolCall(callId, 'project_terminal', { command: restoreCommand }), kind: 'repair' };
    },
    maxSteps: 6,
    maxCalls: 5,
    failureRecovery: true,
    verification: { plan: { objective: '运行 npm run check', acceptanceCriteria: [] }, projectWork: true, terminalName: 'project_terminal', tools: [] },
    priorBatch: {
      calls: [failed],
      execution: {
        results: [toolReceipt(failed, false, { errorCode: 'PROJECT_TERMINAL_EXIT_NONZERO', exitCode: 2 })],
        deferredCalls: [], stalled: false, failures: [failure],
      },
    },
    shouldContinue: () => true,
    callModel: async () => {
      modelCalls += 1;
      if (modelCalls === 1) return { content: '依赖已恢复，正在复测原检查。', tool_calls: [] };
      if (modelCalls === 2) return { content: null, tool_calls: [retest] };
      return { content: '依赖已自动恢复，原检查复测通过。', tool_calls: [] };
    },
  });
  assert.equal(outcome.stopReason, 'no_tool_calls');
  assert.equal(outcome.text, '依赖已自动恢复，原检查复测通过。');
  assert.equal(modelCalls, 3);
  assert.deepEqual(executions, [{ command: restoreCommand }, { command: 'npm run check' }]);
  assert.equal(outcome.recoveredCalls.length, 1);
});

test('full-access missing executables trigger a bounded project observation before repair and retest', async () => {
  const failed = toolCall('missing-cli-check', 'project_terminal', { command: 'npm run check' });
  const repair = toolCall('missing-cli-repair', 'project_terminal', { command: 'node prepare-cli.cjs' });
  const retest = toolCall('missing-cli-retest', 'project_terminal', { command: 'npm run check' });
  const observation = 'node -e "console.log(JSON.stringify({markers:[],scripts:[]}))"';
  const executions = [];
  let modelCalls = 0;
  const failure = { ...terminalExitFailure(failed), projectFailureKind: 'missing_executable' };
  const outcome = await runMcpCapabilityFollowup({
    messages: [{ role: 'assistant', tool_calls: [failed] }, toolReceipt(failed, false, {
      errorCode: 'PROJECT_TERMINAL_EXIT_NONZERO', exitCode: 127, failureKind: 'missing_executable',
    })],
    toolRuntime: {
      runLoop: runToolLoop,
      executeCalls: async (calls) => {
        executions.push(...calls.map((call) => ({ id: call.id, ...JSON.parse(call.function.arguments) })));
        return { results: calls.map((call) => toolReceipt(call, true, { exitCode: 0 })), deferredCalls: [], stalled: false, failures: [] };
      },
    },
    boundToolResult: (content) => content,
    mcpTools: [],
    recoveryFallbackTools: [{ function: { name: 'project_terminal' } }],
    fallbackToolNames: ['project_terminal'],
    terminalCommandRecovery: { toolName: 'project_terminal', failureCode: 'PROJECT_TERMINAL_EXIT_NONZERO' },
    automaticProjectRecovery: ({ failure: observed, failedCall, callId }) => {
      assert.equal(observed.projectFailureKind, 'missing_executable');
      assert.equal(failedCall.id, failed.id);
      return { call: toolCall(callId, 'project_terminal', { command: observation }), kind: 'observation' };
    },
    maxSteps: 8,
    maxCalls: 7,
    failureRecovery: true,
    verification: { plan: { objective: '运行 npm run check', acceptanceCriteria: [] }, projectWork: true, terminalName: 'project_terminal', tools: [] },
    priorBatch: {
      calls: [failed],
      execution: {
        results: [toolReceipt(failed, false, { errorCode: 'PROJECT_TERMINAL_EXIT_NONZERO', exitCode: 127 })],
        deferredCalls: [], stalled: false, failures: [failure],
      },
    },
    shouldContinue: () => true,
    callModel: async () => {
      modelCalls += 1;
      if (modelCalls === 1) return { content: null, tool_calls: [repair] };
      if (modelCalls === 2) return { content: null, tool_calls: [retest] };
      return { content: '已盘点可用 CLI，完成修复并复测原命令。', tool_calls: [] };
    },
  });
  assert.equal(outcome.stopReason, 'no_tool_calls');
  assert.equal(outcome.text, '已盘点可用 CLI，完成修复并复测原命令。');
  assert.equal(modelCalls, 3);
  assert.deepEqual(executions.map(({ command }) => command), [observation, 'node prepare-cli.cjs', 'npm run check']);
});

test('a read-only filesystem failure does not suppress recovery for a confirmed terminal exit in the same batch', async () => {
  const failedRead = toolCall('mixed-read-failure', 'list_directory', { path: '.' });
  const failedCommand = toolCall('mixed-terminal-failure', 'project_terminal', { command: 'npm test' });
  const repair = toolCall('mixed-terminal-repair', 'project_terminal', { command: 'node --version' });
  const retest = toolCall('mixed-terminal-retest', 'project_terminal', { command: 'npm test' });
  const executed = [];
  const offered = [];
  let modelCalls = 0;
  const readFailure = {
    callId: failedRead.id, toolName: 'list_directory', category: 'unclassified', code: 'FILESYSTEM_PATH_INVALID',
    message: '路径参数无效', retryable: false, recovery: 'stop', readOnly: true,
    evidence: [{ kind: 'result', detail: 'invalid project-relative path', signal: 'validation_code', value: 'FILESYSTEM_PATH_INVALID' }],
  };
  const outcome = await runMcpCapabilityFollowup({
    messages: [{ role: 'assistant', tool_calls: [failedRead, failedCommand] },
      toolReceipt(failedRead, false, { errorCode: 'FILESYSTEM_PATH_INVALID' }),
      toolReceipt(failedCommand, false, { errorCode: 'PROJECT_TERMINAL_EXIT_NONZERO', exitCode: 1 })],
    toolRuntime: {
      runLoop: runToolLoop,
      executeCalls: async (calls) => {
        executed.push(...calls.map((call) => ({ name: call.function.name, ...JSON.parse(call.function.arguments) })));
        return { results: calls.map((call) => toolReceipt(call, true, { exitCode: 0 })), deferredCalls: [], stalled: false, failures: [] };
      },
    },
    boundToolResult: (content) => content,
    mcpTools: [{ function: { name: 'list_directory' } }],
    recoveryFallbackTools: [{ function: { name: 'project_terminal' } }],
    fallbackToolNames: ['project_terminal'],
    readOnlyToolNames: ['list_directory'],
    terminalCommandRecovery: { toolName: 'project_terminal', failureCode: 'PROJECT_TERMINAL_EXIT_NONZERO' },
    maxSteps: 5,
    maxCalls: 5,
    failureRecovery: true,
    verification: { projectWork: true, plan: { objective: '运行 npm test', acceptanceCriteria: [] }, terminalName: 'project_terminal', tools: [] },
    priorBatch: {
      calls: [failedRead, failedCommand],
      execution: {
        results: [toolReceipt(failedRead, false, { errorCode: 'FILESYSTEM_PATH_INVALID' }),
          toolReceipt(failedCommand, false, { errorCode: 'PROJECT_TERMINAL_EXIT_NONZERO', exitCode: 1 })],
        deferredCalls: [], stalled: false, failures: [readFailure, terminalExitFailure(failedCommand, 1)],
      },
    },
    shouldContinue: () => true,
    callModel: async (_messages, toolOptions) => {
      modelCalls += 1;
      offered.push(toolOptions?.toolNames || null);
      if (modelCalls === 1) return { content: null, tool_calls: [repair] };
      if (modelCalls === 2) return { content: null, tool_calls: [retest] };
      return { content: '已根据真实命令回执完成复测。', tool_calls: [] };
    },
  });

  assert.equal(outcome.stopReason, 'no_tool_calls');
  assert.equal(outcome.text, '已根据真实命令回执完成复测。');
  assert.equal(modelCalls, 3);
  assert.deepEqual(offered[0], ['project_terminal']);
  assert.deepEqual(executed, [
    { name: 'project_terminal', command: 'node --version' },
    { name: 'project_terminal', command: 'npm test' },
  ]);
});

test('full-access terminal recovery requires evidence before classifying a dependency failure and rejects unverified success prose', async () => {
  const failed = toolCall('terminal-first', 'project_terminal', { command: 'npm test' });
  const recovery = toolCall('terminal-recovery', 'project_terminal', { command: 'npm run check' });
  const executions = [];
  const modelPrompts = [];
  let modelCalls = 0;
  const outcome = await runMcpCapabilityFollowup({
    messages: [{ role: 'assistant', tool_calls: [failed] }, toolReceipt(failed, false, { errorCode: 'PROJECT_TERMINAL_EXIT_NONZERO', exitCode: 2, failureDetails: ['包管理器错误码：ELIFECYCLE'] })],
    toolRuntime: {
      runLoop: runToolLoop,
      executeCalls: async (calls) => {
        executions.push(...calls.map((call) => call.function.arguments));
        return { results: calls.map((call) => toolReceipt(call, true, { exitCode: 0 })), deferredCalls: [], stalled: false, failures: [] };
      },
    },
    boundToolResult: (content) => content,
    mcpTools: [], recoveryFallbackTools: [{ function: { name: 'project_terminal' } }],
    fallbackToolNames: ['project_terminal'], terminalCommandRecovery: { toolName: 'project_terminal', failureCode: 'PROJECT_TERMINAL_EXIT_NONZERO' },
    maxSteps: 4, maxCalls: 4, failureRecovery: true,
    priorBatch: { calls: [failed], execution: { results: [toolReceipt(failed, false, { errorCode: 'PROJECT_TERMINAL_EXIT_NONZERO', exitCode: 2 })], deferredCalls: [], stalled: false, failures: [terminalExitFailure(failed)] } },
    shouldContinue: () => true,
    callModel: async (messages, toolOptions) => {
      modelCalls += 1; modelPrompts.push(String(messages.at(-1)?.content || ''));
      if (modelCalls === 1) {
        assert.deepEqual(toolOptions?.toolNames, ['project_terminal']);
        assert.match(modelPrompts[0], /不同的、最小必要/u);
        assert.doesNotMatch(modelPrompts[0], /Node 模块缺失|npm ci --ignore-scripts/u,
          'a generic ELIFECYCLE exit does not prove a missing dependency or authorize package installation');
        return { content: null, tool_calls: [recovery] };
      }
      return { content: '核验命令成功，任务完成。', tool_calls: [] };
    },
  });
  assert.equal(outcome.stopReason, 'verification_gap');
  assert.equal(outcome.verificationGap, 'retest');
  assert.equal(outcome.text, '');
  assert.match(modelPrompts[2], /复测/u);
  assert.equal(modelCalls, 3);
  assert.equal(executions.length, 1);
  assert.deepEqual(JSON.parse(executions[0]), { command: 'npm run check' });
});

test('PowerShell execution-policy recovery links only the matching CLI wrapper result', async () => {
  const failed = toolCall('npm-policy-first', 'project_terminal', { command: 'npm --version' });
  const recovered = toolCall('npm-policy-cmd', 'project_terminal', { command: 'npm.cmd --version' });
  let modelCalls = 0;
  const outcome = await runMcpCapabilityFollowup({
    messages: [toolReceipt(failed, false, { errorCode: 'PROJECT_TERMINAL_EXIT_NONZERO', exitCode: 1, categories: ['execution_policy_blocked'] })],
    toolRuntime: {
      runLoop: runToolLoop,
      executeCalls: async (calls) => ({ results: calls.map((call) => toolReceipt(call, true, { exitCode: 0 })), deferredCalls: [], stalled: false, failures: [] }),
    },
    boundToolResult: (content) => content,
    mcpTools: [],
    recoveryFallbackTools: [{ function: { name: 'project_terminal' } }],
    fallbackToolNames: ['project_terminal'],
    terminalCommandRecovery: { toolName: 'project_terminal', failureCode: 'PROJECT_TERMINAL_EXIT_NONZERO' },
    maxSteps: 4,
    maxCalls: 4,
    failureRecovery: true,
    priorBatch: {
      calls: [failed],
      execution: {
        results: [toolReceipt(failed, false, { errorCode: 'PROJECT_TERMINAL_EXIT_NONZERO', exitCode: 1, categories: ['execution_policy_blocked'] })],
        deferredCalls: [], stalled: false, failures: [terminalExitFailure(failed, 1)],
      },
    },
    shouldContinue: () => true,
    callModel: async () => {
      modelCalls += 1;
      return modelCalls === 1 ? { content: null, tool_calls: [recovered] } : { content: '已核验 npm.cmd 版本。', tool_calls: [] };
    },
  });
  assert.equal(outcome.stopReason, 'no_tool_calls');
  assert.equal(outcome.text, '已核验 npm.cmd 版本。');
  assert.equal(modelCalls, 2);
  assert.deepEqual(outcome.recoveredCalls, [{ failedCallId: 'npm-policy-first', successfulCallId: 'npm-policy-cmd' }]);
});

test('terminal recovery blocks the original command and never retries timeouts or unconfirmed states', async () => {
  const failed = toolCall('terminal-original', 'project_terminal', { command: 'npm test' });
  const same = toolCall('terminal-same', 'project_terminal', { command: 'npm test' });
  let sameCalls = 0;
  let sameExecutions = 0;
  const common = {
    toolRuntime: { runLoop: runToolLoop, executeCalls: async () => { sameExecutions += 1; return { results: [], deferredCalls: [], stalled: false, failures: [] }; } },
    boundToolResult: (content) => content, mcpTools: [], recoveryFallbackTools: [{ function: { name: 'project_terminal' } }],
    fallbackToolNames: ['project_terminal'], terminalCommandRecovery: { toolName: 'project_terminal', failureCode: 'PROJECT_TERMINAL_EXIT_NONZERO' },
    maxSteps: 3, maxCalls: 3, failureRecovery: true, shouldContinue: () => true,
  };
  const sameOutcome = await runMcpCapabilityFollowup({
    ...common, messages: [{ role: 'assistant', tool_calls: [failed] }, toolReceipt(failed, false, { errorCode: 'PROJECT_TERMINAL_EXIT_NONZERO', exitCode: 2 })],
    priorBatch: { calls: [failed], execution: { results: [toolReceipt(failed, false, { errorCode: 'PROJECT_TERMINAL_EXIT_NONZERO', exitCode: 2 })], deferredCalls: [], stalled: false, failures: [terminalExitFailure(failed)] } },
    callModel: async () => { sameCalls += 1; return { content: null, tool_calls: [same] }; },
  });
  assert.equal(sameOutcome.stopReason, 'tool_failure');
  assert.equal(sameCalls, 1);
  assert.equal(sameExecutions, 0);

  const timeoutFailure = { ...terminalExitFailure(failed), category: 'environment', code: 'PROJECT_TERMINAL_TIMEOUT', evidence: [{ kind: 'result', detail: 'timeout', signal: 'environment_error_code', value: 'PROJECT_TERMINAL_TIMEOUT' }] };
  let timeoutCalls = 0;
  const timeoutOutcome = await runMcpCapabilityFollowup({
    ...common, messages: [{ role: 'assistant', tool_calls: [failed] }, toolReceipt(failed, false, { errorCode: 'PROJECT_TERMINAL_TIMEOUT' })],
    priorBatch: { calls: [failed], execution: { results: [toolReceipt(failed, false, { errorCode: 'PROJECT_TERMINAL_TIMEOUT' })], deferredCalls: [], stalled: false, failures: [timeoutFailure] } },
    callModel: async () => { timeoutCalls += 1; return { content: 'must not retry', tool_calls: [] }; },
  });
  assert.equal(timeoutOutcome.stopReason, 'tool_failure');
  assert.equal(timeoutCalls, 0);
  assert.equal(sameExecutions, 0);
});


test('full-access terminal recovery repeats repair and verification until the command passes', async () => {
  const failed = toolCall('terminal-loop-original', 'project_terminal', { command: 'npm test' });
  const repairOne = toolCall('terminal-loop-repair-1', 'project_terminal', { command: 'npm.cmd --version' });
  const verifyOne = toolCall('terminal-loop-verify-1', 'project_terminal', { command: 'npm test' });
  const repairTwo = toolCall('terminal-loop-repair-2', 'project_terminal', { command: 'node --version' });
  const verifyTwo = toolCall('terminal-loop-verify-2', 'project_terminal', { command: 'npm test' });
  const executedCommands = [];
  const prompts = [];
  const summaries = [];
  let verificationAttempts = 0;
  let modelCalls = 0;

  const outcome = await runMcpCapabilityFollowup({
    messages: [{ role: 'assistant', tool_calls: [failed] }, toolReceipt(failed, false, { errorCode: 'PROJECT_TERMINAL_EXIT_NONZERO', exitCode: 2 })],
    toolRuntime: {
      runLoop: runToolLoop,
      executeCalls: async (calls) => {
        const results = [];
        const failures = [];
        for (const call of calls) {
          const command = JSON.parse(call.function.arguments).command;
          executedCommands.push(command);
          if (command === 'npm test' && verificationAttempts++ === 0) {
            results.push(toolReceipt(call, false, { errorCode: 'PROJECT_TERMINAL_EXIT_NONZERO', exitCode: 1 }));
            failures.push(terminalExitFailure(call, 1));
          } else {
            results.push(toolReceipt(call, true, { exitCode: 0 }));
          }
        }
        return { results, deferredCalls: [], stalled: false, failures };
      },
    },
    boundToolResult: (content) => content,
    mcpTools: [],
    recoveryFallbackTools: [{ function: { name: 'project_terminal' } }],
    fallbackToolNames: ['project_terminal'],
    terminalCommandRecovery: { toolName: 'project_terminal', failureCode: 'PROJECT_TERMINAL_EXIT_NONZERO' },
    maxSteps: 8,
    maxCalls: 5,
    failureRecovery: true,
    verification: { projectWork: true, plan: { objective: '运行测试', acceptanceCriteria: [] }, terminalName: 'project_terminal', tools: [] },
    saveVerificationSummary: async (summary, callId) => { summaries.push({ ...summary, callId }); },
    priorBatch: {
      calls: [failed],
      execution: {
        results: [toolReceipt(failed, false, { errorCode: 'PROJECT_TERMINAL_EXIT_NONZERO', exitCode: 2 })],
        deferredCalls: [],
        stalled: false,
        failures: [terminalExitFailure(failed)],
      },
    },
    shouldContinue: () => true,
    callModel: async (messages) => {
      modelCalls += 1;
      prompts.push(String(messages.at(-1)?.content || ''));
      if (modelCalls === 1) return { content: null, tool_calls: [repairOne] };
      if (modelCalls === 2) return { content: null, tool_calls: [verifyOne] };
      if (modelCalls === 3) return { content: null, tool_calls: [repairTwo] };
      if (modelCalls === 4) return { content: null, tool_calls: [verifyTwo] };
      return { content: 'npm test 已成功，任务完成。', tool_calls: [] };
    },
  });

  assert.equal(outcome.stopReason, 'no_tool_calls');
  assert.equal(outcome.text, 'npm test 已成功，任务完成。');
  assert.equal(verificationAttempts, 2);
  assert.deepEqual(summaries.map((s) => s.pendingRetests), [1, 1, 1, 1, 0]);
  assert.deepEqual(summaries.at(-1).passed, ['test']);
  assert.equal(summaries.at(-1).callId, verifyTwo.id);
  assert.equal(modelCalls, 5);
  assert.deepEqual(executedCommands, ['npm.cmd --version', 'npm test', 'node --version', 'npm test']);
  assert.equal(prompts.some((prompt) => /依据新输出继续/u.test(prompt)), true);
  assert.equal(outcome.recoveredCalls.some((call) => call.successfulCallId === 'terminal-loop-verify-2'), true);
});

test('confirmed project command failures can repair through the authorized project writer, then retest', async () => {
  const failed = toolCall('writer-recovery-check', 'project_terminal', { command: 'node check.cjs' });
  const repair = toolCall('writer-recovery-edit', 'project_files_write', {
    operation: 'create', path: '.repair-marker', content: 'fixed',
  });
  const retest = toolCall('writer-recovery-retest', 'project_terminal', { command: 'node check.cjs' });
  const executions = [];
  let modelCalls = 0;
  const failure = terminalExitFailure(failed, 1);
  const outcome = await runMcpCapabilityFollowup({
    messages: [{ role: 'assistant', tool_calls: [failed] }, toolReceipt(failed, false, {
      errorCode: 'PROJECT_TERMINAL_EXIT_NONZERO', exitCode: 1,
    })],
    toolRuntime: {
      runLoop: runToolLoop,
      executeCalls: async (calls) => {
        executions.push(...calls.map((call) => ({ name: call.function.name, args: JSON.parse(call.function.arguments) })));
        return {
          results: calls.map((call) => call.function.name === 'project_files_write'
            ? toolReceipt(call, true, { verified: true })
            : toolReceipt(call, true, { exitCode: 0 })),
          deferredCalls: [], stalled: false, failures: [],
        };
      },
    },
    boundToolResult: (content) => content,
    mcpTools: [{ function: { name: 'project_files_write' } }],
    recoveryFallbackTools: [{ function: { name: 'project_terminal' } }],
    fallbackToolNames: ['project_terminal'],
    terminalCommandRecovery: { toolName: 'project_terminal', failureCode: 'PROJECT_TERMINAL_EXIT_NONZERO' },
    projectWriteToolName: 'project_files_write',
    maxSteps: 6,
    maxCalls: 5,
    failureRecovery: true,
    verification: { plan: { objective: '运行 node check.cjs', acceptanceCriteria: [] }, projectWork: true, terminalName: 'project_terminal', tools: [] },
    priorBatch: {
      calls: [failed],
      execution: {
        results: [toolReceipt(failed, false, { errorCode: 'PROJECT_TERMINAL_EXIT_NONZERO', exitCode: 1 })],
        deferredCalls: [], stalled: false, failures: [failure],
      },
    },
    shouldContinue: () => true,
    callModel: async () => {
      modelCalls += 1;
      if (modelCalls === 1) return { content: null, tool_calls: [repair] };
      if (modelCalls === 2) return { content: null, tool_calls: [retest] };
      return { content: '项目文件已修复，原检查复测通过。', tool_calls: [] };
    },
  });

  assert.equal(outcome.stopReason, 'no_tool_calls');
  assert.equal(outcome.text, '项目文件已修复，原检查复测通过。');
  assert.equal(modelCalls, 3);
  assert.deepEqual(executions, [
    { name: 'project_files_write', args: { operation: 'create', path: '.repair-marker', content: 'fixed' } },
    { name: 'project_terminal', args: { command: 'node check.cjs' } },
  ]);
  assert.equal(outcome.recoveredCalls.length, 1);
});

test('a resolved terminal failure can be checked again after a later edit invalidates its pass', async () => {
  const cmd = (id, command) => toolCall(id, 'project_terminal', { command });
  const failed = cmd('first', 'npm test');
  const replies = [cmd('repair', 'node fix.cjs'), cmd('retest', 'npm test'), cmd('last-edit', 'node finish.cjs'),
    '已经完成', cmd('final-check', 'npm test'), '已复测最终版本'];
  const executed = [];
  const result = await runMcpCapabilityFollowup({
    messages: [], mcpTools: [], recoveryFallbackTools: [{ function: { name: 'project_terminal' } }],
    fallbackToolNames: ['project_terminal'], terminalCommandRecovery: { toolName: 'project_terminal', failureCode: 'PROJECT_TERMINAL_EXIT_NONZERO' },
    verification: { projectWork: true, plan: { objective: '修复项目并运行测试', acceptanceCriteria: [] }, terminalName: 'project_terminal', tools: [] },
    failureRecovery: true, maxSteps: 8, maxCalls: 6, boundToolResult: (text) => text, shouldContinue: () => true,
    priorBatch: { calls: [failed], execution: { results: [toolReceipt(failed, false, { errorCode: 'PROJECT_TERMINAL_EXIT_NONZERO', exitCode: 2 })],
      deferredCalls: [], stalled: false, failures: [terminalExitFailure(failed)] } },
    toolRuntime: { runLoop: runToolLoop, executeCalls: async (calls) => {
      executed.push(...calls.map((call) => call.id));
      return { results: calls.map((call) => toolReceipt(call, true, { exitCode: 0 })), deferredCalls: [], stalled: false, failures: [] };
    } },
    callModel: async () => {
      const next = replies.shift();
      return typeof next === 'string' ? { content: next } : { tool_calls: [next] };
    },
  });
  assert.deepEqual(executed, ['repair', 'retest', 'last-edit', 'final-check']);
  assert.equal(result.text, '已复测最终版本');
  assert.equal(result.verificationGap, undefined);
});

test('terminal recovery normalizes command casing on Windows and whitespace before a repair succeeds', async () => {
  const replayCommand = process.platform === 'win32' ? 'npm    TEST' : 'npm    test';
  const failedCheck = toolCall('terminal-replay-check', 'project_terminal', { command: 'npm test' });
  const failedRepair = toolCall('terminal-replay-repair', 'project_terminal', { command: 'npm --version' });
  let modelCalls = 0;
  let executions = 0;
  const outcome = await runMcpCapabilityFollowup({
    messages: [{ role: 'assistant', tool_calls: [failedCheck] }, toolReceipt(failedCheck, false, { errorCode: 'PROJECT_TERMINAL_EXIT_NONZERO', exitCode: 2 })],
    toolRuntime: {
      runLoop: runToolLoop,
      executeCalls: async (calls) => {
        executions += calls.length;
        return {
          results: calls.map((call) => toolReceipt(call, false, { errorCode: 'PROJECT_TERMINAL_EXIT_NONZERO', exitCode: 1 })),
          deferredCalls: [], stalled: false, failures: calls.map((call) => terminalExitFailure(call, 1)),
        };
      },
    },
    boundToolResult: (content) => content,
    mcpTools: [],
    recoveryFallbackTools: [{ function: { name: 'project_terminal' } }],
    fallbackToolNames: ['project_terminal'],
    terminalCommandRecovery: { toolName: 'project_terminal', failureCode: 'PROJECT_TERMINAL_EXIT_NONZERO' },
    maxSteps: 6, maxCalls: 4, failureRecovery: true,
    priorBatch: {
      calls: [failedCheck],
      execution: {
        results: [toolReceipt(failedCheck, false, { errorCode: 'PROJECT_TERMINAL_EXIT_NONZERO', exitCode: 2 })],
        deferredCalls: [], stalled: false, failures: [terminalExitFailure(failedCheck)],
      },
    },
    shouldContinue: () => true,
    callModel: async () => {
      modelCalls += 1;
      return modelCalls === 1
        ? { content: null, tool_calls: [failedRepair] }
        : { content: null, tool_calls: [toolCall('terminal-replay-check-again', 'project_terminal', { command: replayCommand })] };
    },
  });

  assert.equal(outcome.stopReason, 'tool_failure');
  assert.equal(outcome.text, '');
  assert.equal(modelCalls, 2);
  assert.equal(executions, 1, 'the earlier failed check is blocked despite equivalent casing or whitespace');
});

test('terminal recovery budget exhaustion stops without accepting unsupported success text', async () => {
  const failed = toolCall('terminal-budget-original', 'project_terminal', { command: 'npm test' });
  let modelCalls = 0;
  let terminalCalls = 0;
  const outcome = await runMcpCapabilityFollowup({
    messages: [{ role: 'assistant', tool_calls: [failed] }, toolReceipt(failed, false, { errorCode: 'PROJECT_TERMINAL_EXIT_NONZERO', exitCode: 2 })],
    toolRuntime: {
      runLoop: runToolLoop,
      executeCalls: async (calls) => {
        terminalCalls += calls.length;
        const results = [];
        const failures = [];
        for (const call of calls) {
          const command = JSON.parse(call.function.arguments).command;
          if (command === 'npm test') {
            results.push(toolReceipt(call, false, { errorCode: 'PROJECT_TERMINAL_EXIT_NONZERO', exitCode: 1 }));
            failures.push(terminalExitFailure(call, 1));
          } else {
            results.push(toolReceipt(call, true, { exitCode: 0 }));
          }
        }
        return { results, deferredCalls: [], stalled: false, failures };
      },
    },
    boundToolResult: (content) => content,
    mcpTools: [],
    recoveryFallbackTools: [{ function: { name: 'project_terminal' } }],
    fallbackToolNames: ['project_terminal'],
    terminalCommandRecovery: { toolName: 'project_terminal', failureCode: 'PROJECT_TERMINAL_EXIT_NONZERO' },
    maxSteps: 8,
    maxCalls: 8,
    failureRecovery: true,
    priorBatch: {
      calls: [failed],
      execution: {
        results: [toolReceipt(failed, false, { errorCode: 'PROJECT_TERMINAL_EXIT_NONZERO', exitCode: 2 })],
        deferredCalls: [],
        stalled: false,
        failures: [terminalExitFailure(failed)],
      },
    },
    shouldContinue: () => true,
    callModel: async () => {
      modelCalls += 1;
      if (modelCalls === 1) return { content: null, tool_calls: [toolCall('terminal-budget-repair-1', 'project_terminal', { command: 'npm --version' })] };
      if (modelCalls === 2) return { content: null, tool_calls: [toolCall('terminal-budget-verify-1', 'project_terminal', { command: 'npm test' })] };
      if (modelCalls === 3) return { content: null, tool_calls: [toolCall('terminal-budget-repair-2', 'project_terminal', { command: 'node --version' })] };
      if (modelCalls === 4) return { content: null, tool_calls: [toolCall('terminal-budget-verify-2', 'project_terminal', { command: 'npm test' })] };
      if (modelCalls === 5) return { content: null, tool_calls: [toolCall('terminal-budget-repair-3', 'project_terminal', { command: 'git --version' })] };
      if (modelCalls === 6) return { content: null, tool_calls: [toolCall('terminal-budget-verify-3', 'project_terminal', { command: 'npm test' })] };
      return { content: '任务已经成功完成。', tool_calls: [] };
    },
  });

  assert.equal(outcome.stopReason, 'tool_failure');
  assert.equal(outcome.text, '');
  assert.equal(terminalCalls, 6, 'three repair commands and three verification attempts exhaust the bounded recovery budget');
  assert.equal(modelCalls, 6, 'the model never gets a chance to claim success after the final failed verification');
});

function verificationFixture({ objective = '', criteria = [], initial, replies, local = false, maxCalls = 12, outputs = {}, signal = new AbortController().signal }) {
  const observed = [];
  const names = ['write', 'read', 'other', 'project_terminal'];
  const receipts = (calls) => ({ deferredCalls: [], stalled: false, failures: [], results: calls.map((call) => toolReceipt(call, true,
    call.function.name === 'project_terminal' ? { exitCode: 0 } : { content: outputs[call.id] || 'content', fileTextSha256: createHash('sha256').update(outputs[call.id] || 'content').digest('hex') })) });
  const executed = [];
  const prompts = [];
  const progress = [];
  const summaries = [];
  return runMcpCapabilityFollowup({
    saveVerificationSummary: async (summary, callId) => { summaries.push({ ...summary, callId }); },
    messages: [], signal, mcpTools: names.map((name) => ({ function: { name } })),
    readOnlyToolNames: ['read', 'other'], failureRecovery: true,
    verification: { plan: { objective, acceptanceCriteria: criteria }, projectWork: Boolean(objective), terminalName: 'project_terminal',
      tools: names.slice(0, 3).map((name) => ({ name, serverId: name === 'other' ? '2' : '1', filesystem: true,
        localReadback: local, operation: name === 'write' ? 'write_file' : 'read_text_file', readOnly: name !== 'write' })) },
    priorBatch: { calls: initial, execution: receipts(initial) },
    toolRuntime: { runLoop: runToolLoop, executeCalls: async (calls) => { observed.push(...calls); executed.push(...calls.map((c) => c.id)); return receipts(calls); } },
    onVerification: (message) => progress.push(message),
    boundToolResult: (text) => text, shouldContinue: () => true, maxCalls, maxSteps: 12,
    callModel: async (messages, tools) => {
      prompts.push({ content: messages.at(-1)?.content, tools });
      const next = replies.shift();
      return typeof next === 'string' ? { content: next } : { tool_calls: next };
    },
  }).then((result) => ({ ...result, executed, observed, prompts, progress, summaries }));
}

test('post-write verification requires the same service, target and written bytes; cannot replay an acknowledged write', async () => {
  const args = { path: 'index.txt', content: 'new' };
  const write = toolCall('write-1', 'write', args);
  const result = await verificationFixture({ initial: [write], replies: ['已经完成', [toolCall('repeat', 'write', args),
    toolCall('unrelated', 'other', { path: args.path }), toolCall('wrong', 'read', { path: 'other.txt' }), toolCall('old', 'read', { path: args.path })],
    '看起来没问题', [toolCall('verified', 'read', { path: args.path })], '核对完成'], outputs: { unrelated: 'new', wrong: 'new', old: 'old', verified: 'new' } });
  assert.deepEqual(result.executed, ['unrelated', 'wrong', 'old', 'verified']);
  assert.deepEqual(result.prompts[1].tools.toolNames, ['read', 'other']);
  assert.equal(result.text, '核对完成');
  assert.equal(result.progress.length, 2);
  assert.equal(result.verificationGap, undefined);
  assert.deepEqual(result.summaries.map((s) => [s.pendingReadbacks, s.verifiedReadbacks]), [[1, 0], [1, 0], [0, 1]]);
  assert.doesNotMatch(JSON.stringify(result.summaries), /index.txt|content|new/);
});

test('project execution must check each requested criterion after the latest change', async () => {
  const cmd = (id, command) => toolCall(id, 'project_terminal', { command });
  const result = await verificationFixture({ objective: '修复代码并运行测试', criteria: ['类型检查通过'],
    initial: [cmd('early', 'npm test'), cmd('edit', 'node repair.cjs')],
    replies: ['完成', [cmd('diagnosis', 'echo npm test'), cmd('check', 'npm run typecheck')], '完成', [cmd('recheck', 'npm test')], '两项通过'] });
  assert.equal(result.text, '两项通过');
  assert.deepEqual(result.summaries.map((s) => s.passed), [[], ['typecheck'], ['test', 'typecheck']]);
  assert.deepEqual(result.summaries.map((s) => s.pending), [['test', 'typecheck'], ['test'], []]);
  assert.match(result.prompts[1].content, /test、typecheck/u);
  assert.match(result.prompts[3].content, /（test）/u);
  assert.deepEqual(result.executed, ['check', 'recheck'], 'a verification nudge cannot execute an unrelated command');
});

test('no new evidence stops verification nudges; read-only questions and cancellation do not trigger extra work', async () => {
  const initial = [toolCall('first', 'write', { path: 'a.txt', content: 'value' })];
  const stop = await verificationFixture({ initial, replies: ['', '虚假的成功'] });
  assert.equal(stop.text, '');
  assert.equal(stop.verificationGap, 'readback');
  assert.equal(stop.prompts.length, 2);
  const read = await verificationFixture({ initial: [toolCall('one', 'read', { path: 'a' })], replies: ['回答'] });
  assert.equal(read.text, '回答');
  assert.equal(read.prompts.length, 1);
  assert.deepEqual(read.summaries, []);
  const cancelled = await verificationFixture({ initial, replies: [], signal: AbortSignal.abort() });
  assert.equal(cancelled.stopReason, 'signal');
  assert.equal(cancelled.prompts.length, 0);
});

test('full-access project edits run a fresh discovered check, while other policies keep the approval path', async () => {
  const observationCommand = 'node -e "read known project scripts"';
  const oldObservation = toolCall('old-project-observation', 'project_terminal', { command: observationCommand });
  const edit = toolCall('verified-project-edit', 'edit_file', { path: '/project/src/fix.ts', oldText: 'wrong', newText: 'right' });
  const scripts = { markers: ['package.json', 'package-lock.json'], scripts: ['test'] };
  const initialResults = [
    toolReceipt(oldObservation, true, { exitCode: 0, observation: scripts }),
    toolReceipt(edit, true, { editVerified: true, editBaseSha256: 'before' }),
  ];
  const options = {
    messages: [],
    toolRuntime: {
      runLoop: runToolLoop,
      executeCalls: async (calls) => ({
        results: calls.map((call) => {
          const command = JSON.parse(call.function.arguments).command;
          if (command === observationCommand) return toolReceipt(call, true, { exitCode: 0, observation: scripts });
          if (command === 'npm run test') return toolReceipt(call, true, { exitCode: 0, observation: { tests: { total: 3, passed: 3, failed: 0 } } });
          throw new Error(`Unexpected automatic command: ${command}`);
        }),
        deferredCalls: [], stalled: false, failures: [],
      }),
    },
    boundToolResult: (content) => content,
    mcpTools: [],
    recoveryFallbackTools: [{ function: { name: 'project_terminal' } }],
    fallbackToolNames: ['project_terminal'],
    terminalCommandRecovery: { toolName: 'project_terminal', failureCode: 'PROJECT_TERMINAL_EXIT_NONZERO' },
    maxSteps: 5,
    maxCalls: 5,
    failureRecovery: true,
    verification: { plan: { objective: '修复项目代码', acceptanceCriteria: [] }, projectWork: true, terminalName: 'project_terminal', tools: [
      { name: 'edit_file', serverId: 'local', operation: 'edit_file', readOnly: false, filesystem: true },
    ] },
    projectObservationCommand: observationCommand,
    priorBatch: { calls: [oldObservation, edit], execution: { results: initialResults, deferredCalls: [], stalled: false, failures: [] } },
    shouldContinue: () => true,
  };
  const executed = [];
  const auto = await runMcpCapabilityFollowup({
    ...options,
    allowAutomaticProjectChecks: () => true,
    toolRuntime: {
      ...options.toolRuntime,
      executeCalls: async (calls) => {
        for (const call of calls) executed.push(JSON.parse(call.function.arguments).command);
        return options.toolRuntime.executeCalls(calls);
      },
    },
    callModel: async () => ({ content: '修复并测试完成。', tool_calls: [] }),
  });
  assert.deepEqual(executed, [observationCommand, 'npm run test'], JSON.stringify({ auto, executed }));
  assert.equal(auto.verificationGap, undefined);
  assert.equal(auto.text, '修复并测试完成。');

  let blockedExecutions = 0;
  const approval = await runMcpCapabilityFollowup({
    ...options,
    allowAutomaticProjectChecks: () => false,
    toolRuntime: {
      ...options.toolRuntime,
      executeCalls: async () => { blockedExecutions += 1; return { results: [], deferredCalls: [], stalled: false, failures: [] }; },
    },
    callModel: async () => ({ content: '已修复。', tool_calls: [] }),
  });
  assert.equal(blockedExecutions, 0, 'the execution policy prevents automatic command execution');
  assert.equal(approval.verificationGap, 'project_check');
});

test('verified local writes are checked automatically through the same runtime without echoing file bodies', async () => {
  const write = (id, path, content = 'content') => toolCall(id, 'write', { path, content });
  const initial = [write('a', 'a.txt', 'old'), write('b', 'a.txt'), write('c', 'dir/b.txt')];
  const result = await verificationFixture({ initial, local: true, replies: ['done', 'verified'] });
  assert.deepEqual(result.observed.map(c => [c.function.name, JSON.parse(c.function.arguments)]), [
    ['read', { path: 'a.txt' }], ['read', { path: 'dir/b.txt' }],
  ]);
  assert.equal(result.text, 'verified');
  assert.equal(result.summaries.at(-1).verifiedReadbacks, 2);
  assert.doesNotMatch(result.prompts[1].content, /content|fileTextSha256|\.txt/u);
  const missed = await verificationFixture({ initial, local: true, maxCalls: 1, replies: ['done', 'verified'] });
  assert.equal(missed.executed.length, 1);
  assert.equal(missed.verificationGap, 'readback');
  const wrong = await verificationFixture({ initial: [write('w', 'file', 'different')], local: true, replies: ['done', 'done', 'done'] });
  assert.equal(wrong.observed.length, 1);
  assert.equal(wrong.text, '');
  assert.equal(wrong.verificationGap, 'readback');
  const already = await verificationFixture({ initial: [write('w', 'file'), toolCall('read-1', 'read', { path: 'file' })], local: true, replies: ['done'] });
  assert.equal(already.observed.length, 0);
  assert.equal(already.text, 'done');
});
