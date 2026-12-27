import assert from 'node:assert/strict';
import test from 'node:test';
import { createTsRequire } from './ts-require.mjs';

const load = createTsRequire(process.cwd());
const { applyAgentRunModelUsage } = load('./packages/agent-core/model-usage');
const { invokeProviderWithFailover } = load('./packages/model-runtime/invocation');
const { readProviderUsage } = load('./packages/model-runtime/usage');
const { readAgentRunModelUsage } = load('./packages/contracts/agent');

const empty = () => ({ pendingAttemptIds: [] });

test('AgentRun model usage counts each provider attempt once and keeps missing cost visible', () => {
  const id = 'run-scope-a-provider-1';
  let state = applyAgentRunModelUsage(empty(), { attemptId: id, phase: 'started', modelId: 'model-a' });
  state = applyAgentRunModelUsage(state, { attemptId: id, phase: 'started', modelId: 'model-a' });
  state = applyAgentRunModelUsage(state, {
    attemptId: id,
    phase: 'completed',
    usage: { inputTokens: 10, outputTokens: 5, totalTokens: 15, providerReportedCostUsd: 0.003 },
  });
  state = applyAgentRunModelUsage(state, { attemptId: id, phase: 'completed', usage: { providerReportedCostUsd: 99 } });
  const secondId = 'run-scope-a-provider-2';
  state = applyAgentRunModelUsage(state, { attemptId: secondId, phase: 'started' });
  state = applyAgentRunModelUsage(state, { attemptId: secondId, phase: 'failed' });

  assert.deepEqual(state, {
    usage: {
      providerAttempts: 2,
      inputTokens: 10,
      inputTokenReports: 1,
      outputTokens: 5,
      outputTokenReports: 1,
      totalTokens: 15,
      totalTokenReports: 1,
      providerReportedCostUsd: 0.003,
      reportedCostAttempts: 1,
    },
    pendingAttemptIds: [],
  });
  assert.equal(state.usage.reportedCostAttempts < state.usage.providerAttempts, true);
});

test('an unresolved provider attempt survives projection as unknown usage', () => {
  const state = applyAgentRunModelUsage(empty(), { attemptId: 'run-scope-b-provider-1', phase: 'started' });
  assert.deepEqual(readAgentRunModelUsage(state.usage, state.pendingAttemptIds.length), {
    providerAttempts: 1,
    pendingProviderAttempts: 1,
    inputTokens: 0,
    inputTokenReports: 0,
    outputTokens: 0,
    outputTokenReports: 0,
    totalTokens: 0,
    totalTokenReports: 0,
    providerReportedCostUsd: 0,
    reportedCostAttempts: 0,
  });
});
test('provider invocation lifecycle reaches the AgentRun usage reducer for success and failure', async () => {
  let state = empty();
  const runtime = { id: 'model-a' };
  let attempt = 0;
  const invoke = (operation) => invokeProviderWithFailover({
    current: () => runtime,
    canFailover: false,
    advance: () => false,
    signal: new AbortController().signal,
    operation,
    identity: (selected) => selected.id,
    modelId: (selected) => selected.id,
    readUsage: readProviderUsage,
    onAttempt: (event) => { state = applyAgentRunModelUsage(state, event); },
    operationIdPrefix: 'run-scope-c',
    nextAttempt: () => ++attempt,
  });

  await invoke(async () => ({ usage: { prompt_tokens: 7, completion_tokens: 3, cost_usd: 0.001 } }));
  await assert.rejects(invoke(async () => {
    throw Object.assign(new Error('provider failed'), { providerUsage: { usage: { input_tokens: 2 } } });
  }), /provider failed/u);

  assert.deepEqual(state, {
    usage: {
      providerAttempts: 2,
      inputTokens: 9,
      inputTokenReports: 2,
      outputTokens: 3,
      outputTokenReports: 1,
      totalTokens: 10,
      totalTokenReports: 1,
      providerReportedCostUsd: 0.001,
      reportedCostAttempts: 1,
    },
    pendingAttemptIds: [],
  });
});

test('streamed provider usage settles the AgentRun attempt only after the SSE body completes', async () => {
  let state = empty();
  const runtime = { id: 'stream-model' };
  const response = await invokeProviderWithFailover({
    current: () => runtime,
    canFailover: false,
    advance: () => false,
    signal: new AbortController().signal,
    operation: async () => new Response(new ReadableStream({
      start(controller) {
        const encoder = new TextEncoder();
        controller.enqueue(encoder.encode('data: {"choices":[{"delta":{"content":"Done"},"finish_reason":null}]}\n\n'));
        controller.enqueue(encoder.encode('data: {"choices":[{"delta":{},"finish_reason":"stop"}],"usage":{"prompt_tokens":12,"completion_tokens":4,"cost_usd":0.002}}\n\n'));
        controller.enqueue(encoder.encode('data: [DONE]\n\n'));
        controller.close();
      },
    }), { headers: { 'Content-Type': 'text/event-stream; charset=utf-8' } }),
    identity: (selected) => selected.id,
    modelId: (selected) => selected.id,
    readUsage: readProviderUsage,
    onAttempt: (event) => { state = applyAgentRunModelUsage(state, event); },
    operationIdPrefix: 'run-stream-scope',
    nextAttempt: () => 1,
  });

  assert.deepEqual(state.pendingAttemptIds, ['run-stream-scope-provider-1']);
  assert.equal(state.usage.providerAttempts, 1);
  const body = await response.text();
  assert.match(body, /data: \[DONE\]/u);
  assert.deepEqual(state.pendingAttemptIds, []);
  assert.deepEqual(state.usage, {
    providerAttempts: 1,
    inputTokens: 12,
    inputTokenReports: 1,
    outputTokens: 4,
    outputTokenReports: 1,
    totalTokens: 16,
    totalTokenReports: 1,
    providerReportedCostUsd: 0.002,
    reportedCostAttempts: 1,
  });
});

test('an incomplete provider stream closes its attempt without claiming a completed response', async () => {
  let state = empty();
  const phases = [];
  const response = await invokeProviderWithFailover({
    current: () => ({ id: 'interrupted-stream-model' }),
    canFailover: false,
    advance: () => false,
    signal: new AbortController().signal,
    operation: async () => new Response('data: {"usage":{"prompt_tokens":8,"completion_tokens":2}}\n\n', {
      headers: { 'Content-Type': 'text/event-stream' },
    }),
    identity: (selected) => selected.id,
    modelId: (selected) => selected.id,
    readUsage: readProviderUsage,
    onAttempt: (event) => { phases.push(event.phase); state = applyAgentRunModelUsage(state, event); },
    operationIdPrefix: 'run-incomplete-stream-scope',
    nextAttempt: () => 1,
  });

  await response.text();
  assert.deepEqual(phases, ['started', 'failed']);
  assert.deepEqual(state.pendingAttemptIds, []);
  assert.deepEqual(state.usage, {
    providerAttempts: 1,
    inputTokens: 8,
    inputTokenReports: 1,
    outputTokens: 2,
    outputTokenReports: 1,
    totalTokens: 10,
    totalTokenReports: 1,
    providerReportedCostUsd: 0,
    reportedCostAttempts: 0,
  });
});
