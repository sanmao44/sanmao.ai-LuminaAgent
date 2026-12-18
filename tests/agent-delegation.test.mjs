import assert from 'node:assert/strict';
import test from 'node:test';
import { createTsRequire } from './ts-require.mjs';

const load = createTsRequire(process.cwd());
const { createAgentDelegation } = load('./apps/api/agent-delegation');
const { readCommandSteps } = load('./lib/agent/command-step-history');

function setup(overrides = {}) {
  const signal = new AbortController().signal;
  const receipts = [];
  const cliSteps = [];
  const calls = [];
  const projects = [];
  const input = {
    parentRunId: 'parent-run-123456', modelId: 'test-model', brief: '检查仓库并验证变更。', signal,
    recordUsage: () => {}, onStep: (step) => receipts.push(step),
    invokeModel: async (payload, modelSignal) => {
      modelSignal.throwIfAborted();
      calls.push(payload);
      const context = JSON.parse(String(payload.messages[1].content));
      if (payload.tools?.length && !payload.messages.some((message) => message.role === 'tool')) {
        return { choices: [{ message: { tool_calls: [{ id: 'cli-' + calls.length, type: 'function', function: {
          name: 'project_terminal', arguments: JSON.stringify({ command: context.assignment.includes('测试') ? 'npm test' : 'git status --short' }),
        } }] } }], usage: { total_tokens: 3 } };
      }
      if (payload.tools?.length) {
        const toolResult = payload.messages.find((message) => message.role === 'tool');
        assert.ok(toolResult, 'the child model sees the actual CLI tool result before reporting');
        return { choices: [{ message: { content: '根据 CLI 实际回执完成分工。' } }], usage: { total_tokens: 4 } };
      }
      return { choices: [{ message: { content: '完成只读分析。' } }], usage: { total_tokens: 2 } };
    },
    terminal: {
      directory: 'C:/project',
      authorize: async () => true,
      onCommandStep: (step) => cliSteps.push(step),
      port: {
        listAuthorizedRoots: () => ['C:/project'],
        validateDirectory: (directory) => ({ ok: true, directory }),
        run: async ({ command, directory }, options) => {
          projects.push({ command, directory, readOnly: options.readOnly });
          options.receipt.onStep({ id: options.receipt.id, label: '项目终端', agentRunId: 'child-run-123456',
            executable: command.split(' ')[0], args: command.split(' ').slice(1), directory, state: 'succeeded', exitCode: 0,
            durationMs: 5, stdout: 'CLI completed', stderr: '', outputTruncated: false });
          return { command, directory, exitCode: 0, stdout: 'CLI completed', stderr: '', durationMs: 5,
            timedOut: false, cancelled: false, outputTruncated: false };
        },
      },
    },
    ...overrides,
  };
  return { run: createAgentDelegation(input), receipts, cliSteps, calls, projects };
}

function parsedResult(execution) {
  return JSON.parse(execution.results[0].content);
}

test('Ultra delegation records real model calls and associates each executed read-only CLI step with its child run', async () => {
  const state = setup();
  const execution = await state.run('delegate-call-1', { tasks: ['检查项目状态', '运行测试'] });
  const result = parsedResult(execution);

  assert.equal(result.ok, true);
  assert.deepEqual(state.projects.map(({ command, readOnly }) => [command, readOnly]), [['git status --short', true], ['npm test', true]]);
  assert.equal(state.calls.length, 4, 'each child invokes the configured model for its tool proposal and final report');
  assert.equal(state.cliSteps.length, 2);
  for (const child of result.children) {
    assert.equal(child.state, 'succeeded');
    assert.equal(child.modelCalls, 2);
    assert.equal(child.toolCalls, 1);
    assert.ok(child.task);
  }
  assert.deepEqual(new Set(state.cliSteps.map((step) => step.agentRunId)), new Set(result.children.map((child) => child.runId)));
  const sanitized = readCommandSteps([
    ...result.children.map((child) => ({ ...child, id: child.runId, kind: 'delegation', label: '子智能体' })),
    ...state.cliSteps,
  ]);
  assert.equal(sanitized.filter((step) => step.kind === 'delegation').length, 2);
  assert.equal(sanitized.filter((step) => step.kind === undefined && step.agentRunId).length, 2);
  assert.ok(sanitized.filter((step) => step.kind === 'delegation').every((step) => step.task && step.modelCalls === 2));
});

test('invalid or duplicate child assignments never call the model or start a CLI process', async () => {
  const state = setup();
  for (const args of [{ tasks: ['same', 'same'] }, { tasks: ['one'] }, { tasks: ['a', 'b'], extra: true }]) {
    const result = parsedResult(await state.run('invalid', args));
    assert.equal(result.errorCode, 'INVALID_TOOL_ARGUMENTS');
  }
  assert.equal(state.calls.length, 0);
  assert.equal(state.projects.length, 0);
  assert.equal(state.receipts.length, 0);
});
