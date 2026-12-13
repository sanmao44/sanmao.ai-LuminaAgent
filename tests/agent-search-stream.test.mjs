import assert from 'node:assert/strict';
import test from 'node:test';
import { createTsRequire } from './ts-require.mjs';

const load = createTsRequire(process.cwd());

test('streamed answers post-process accumulated text before final delivery', async () => {
  const { streamAgentResult } = load('./apps/api/agent-stream');
  const response = streamAgentResult(
    new Response('data: {"choices":[{"delta":{"content":"draft"}}]}\n\ndata: [DONE]\n\n', { headers: { 'Content-Type': 'text/event-stream' } }),
    { images: [], files: [], generations: [], model: 'test', deliverable: 'text', finalize: (text) => `${text} finalized` },
  );
  const body = await response.text();
  assert.match(body, /"type":"final"/);
  assert.match(body, /draft finalized/);
});

test('stream final event preserves CLARIFY and marks input as required', async () => {
  const { streamAgentResult } = load('./apps/api/agent-stream');
  const response = streamAgentResult(null, {
    images: [], files: [], generations: [], model: 'test', deliverable: 'CLARIFY',
    fallback: '请明确你要生成图片还是继续讨论。',
  });
  const events = (await response.text())
    .split('\n\n')
    .filter(Boolean)
    .map((frame) => JSON.parse(frame.replace(/^data: /, '')));
  const final = events.find((event) => event.type === 'final');
  assert.equal(final.deliverable, 'CLARIFY');
  assert.equal(final.needsInput, true);
});
test('stream final event carries the server-authoritative intent preview', async () => {
  const { streamAgentResult } = load('./apps/api/agent-stream');
  const preview = {
    deliverable: 'IMAGE',
    mode: 'execute',
    reason: '明确的图片生成请求',
    confidence: 'high',
    route: 'image',
    contextNeed: 'recent',
  };
  const response = streamAgentResult(null, {
    images: [], files: [], generations: [], model: 'test', deliverable: 'IMAGE',
    intentPreview: preview, fallback: '已完成',
  });
  const events = (await response.text())
    .split('\n\n')
    .filter(Boolean)
    .map((frame) => JSON.parse(frame.replace(/^data: /, '')));
  const final = events.find((event) => event.type === 'final');
  assert.deepEqual(final.intentPreview, preview);
});

test('provider coordinator fails over automatic candidates', async () => {
  const { createProviderCoordinator } = load('./packages/model-runtime/provider-coordinator');
  const attempts = [];
  const candidates = [
    { model: { id: 'one', displayName: 'One' }, provider: { id: 'p1', name: 'p1' } },
    { model: { id: 'two', displayName: 'Two' }, provider: { id: 'p2', name: 'p2' } },
  ];
  const coordinator = createProviderCoordinator({
    requestedModelId: 'auto', candidates, signal: new AbortController().signal,
    operationIdPrefix: 'test', nextAttempt: () => attempts.length + 1,
    observer: undefined, timeoutMs: 1000, failoverTimeoutMs: 1000, idleTimeoutMs: 1000,
    timeoutError: () => new Error('timeout'), isCancelled: () => false,
  });
  const result = await coordinator.invoke({}, new AbortController().signal, async (runtime) => {
    attempts.push(runtime.provider.name);
    if (attempts.length === 1) throw Object.assign(new Error('upstream'), { providerFailureKind: 'transport' });
    return runtime.model.id;
  });
  assert.equal(result, 'two');
  assert.deepEqual(attempts, ['p1', 'p2']);
});

test('provider coordinator applies a capability-specific timeout to candidate failover', async () => {
  const { createProviderCoordinator } = load('./packages/model-runtime/provider-coordinator');
  const { createAgentModelInvoker } = load('./packages/model-runtime/agent-invoker');
  const candidates = [
    { model: { id: 'one', displayName: 'One' }, provider: { id: 'p1', name: 'p1' } },
    { model: { id: 'two', displayName: 'Two' }, provider: { id: 'p2', name: 'p2' } },
  ];
  const attempts = [];
  const coordinator = createProviderCoordinator({
    requestedModelId: 'auto', candidates, signal: new AbortController().signal,
    operationIdPrefix: 'candidate-timeout-test', nextAttempt: () => attempts.length + 1,
    observer: undefined, timeoutMs: 1000, failoverTimeoutMs: 1000, idleTimeoutMs: 1000,
    timeoutError: (_phase, timeoutMs) => new Error(`timeout:${timeoutMs}`), isCancelled: () => false,
  });
  const invoker = createAgentModelInvoker({
    coordinator,
    defaultSignal: new AbortController().signal,
    invoke: async (runtime, _payload, signal) => {
      attempts.push(runtime.model.id);
      if (runtime.model.id === 'one') return new Promise((resolve, reject) => {
        signal.addEventListener('abort', () => reject(signal.reason), { once: true });
        setTimeout(() => resolve('late response'), 25);
      });
      return 'fallback response';
    },
  });
  const result = await invoker.invokeCandidates(candidates, {}, new AbortController().signal, 5);
  assert.equal(result, 'fallback response');
  assert.deepEqual(attempts, ['one', 'two']);
});

test('provider coordinator applies a per-runtime deadline to Claude Std calls', async () => {
  const { createProviderCoordinator } = load('./packages/model-runtime/provider-coordinator');
  const runtime = {
    model: { id: 'claude-sonnet-5-5', displayName: 'Claude Sonnet 5.5' },
    provider: { id: 'claude', name: '65535 Claude Std' },
  };
  const coordinator = createProviderCoordinator({
    requestedModelId: runtime.model.id,
    candidates: [runtime],
    signal: new AbortController().signal,
    operationIdPrefix: 'claude-timeout-test',
    nextAttempt: () => 1,
    observer: undefined,
    timeoutMs: 5,
    failoverTimeoutMs: 5,
    timeoutFor: (candidate, mode) => candidate.provider.id === 'claude' && mode === 'manual' ? 50 : 5,
    idleTimeoutMs: null,
    timeoutError: (_phase, timeoutMs) => new Error(`timeout:${timeoutMs}`),
    isCancelled: () => false,
  });
  const result = await coordinator.invoke({ tools: [{ function: { name: 'file_generate' } }] }, new AbortController().signal, (_candidate, signal) => new Promise((resolve, reject) => {
    const timer = setTimeout(() => resolve('generated'), 20);
    signal.addEventListener('abort', () => {
      clearTimeout(timer);
      reject(signal.reason);
    }, { once: true });
  }));
  assert.equal(result, 'generated');
});

test('provider coordinator keeps explicitly selected model single-homed', async () => {
  const { createProviderCoordinator } = load('./packages/model-runtime/provider-coordinator');
  const candidates = [
    { model: { id: 'one', displayName: 'One' }, provider: { id: 'p1', name: 'p1' } },
    { model: { id: 'two', displayName: 'Two' }, provider: { id: 'p2', name: 'p2' } },
  ];
  const coordinator = createProviderCoordinator({
    requestedModelId: 'one', candidates, signal: new AbortController().signal,
    operationIdPrefix: 'test', nextAttempt: () => 1,
    observer: undefined, timeoutMs: 1000, failoverTimeoutMs: 1000, idleTimeoutMs: 1000,
    timeoutError: () => new Error('timeout'), isCancelled: () => false,
  });
  await assert.rejects(() => coordinator.invoke({}, new AbortController().signal, async () => {
    throw new Error('selected provider failed');
  }), /selected provider failed/);
});

function providerTestRig(requestedModelId = 'auto') {
  const controller = new AbortController();
  const candidates = ['one', 'two', 'three', 'four'].map(id => ({ model: { id, displayName: id }, provider: { id, name: id } }));
  const retries = [], transitions = [], events = [];
  let n = 0;
  const coordinator = load('./packages/model-runtime/provider-coordinator').createProviderCoordinator({
    requestedModelId, candidates, signal: controller.signal, operationIdPrefix: 'recovery', nextAttempt: () => ++n,
    timeoutMs: 2000, failoverTimeoutMs: 2000, idleTimeoutMs: null, timeoutError: () => new Error('timeout'),
    observer: { emit: e => events.push(e.phase) }, reportFallback: (from, to) => transitions.push([from.model.id, to.model.id]),
    reportRetry: kind => retries.push(kind),
  });
  return { controller, coordinator, retries, transitions, events, candidates };
}

test('shared model recovery retries one confirmed connection failure, including a pinned tool call', async () => {
  const { coordinator, controller, retries, transitions, events } = providerTestRig('one');
  const result = await coordinator.invoke({ tools: [{}] }, controller.signal, async runtime => {
    if (!retries.length) throw Object.assign(new Error(), { providerFailureKind: 'transport', providerPossiblyAccepted: false });
    return runtime.model.id;
  });
  assert.equal(result, 'one');
  assert.deepEqual(retries, ['reconnect']);
  assert.deepEqual(transitions, []);
  assert.deepEqual(events, ['started','failed','started','completed']);
});

test('pinned model honors a short rate-limit delay once and cancels backoff immediately', async () => {
  for (const cancel of [false, true]) {
    const { coordinator, controller, candidates, retries, transitions } = providerTestRig();
    const wait = Promise.withResolvers();
    let calls = 0;
    const operation = coordinator.invokeSpecific(candidates[0], controller.signal, async () => {
      if (++calls > 1) return 'done';
      wait.resolve();
      throw Object.assign(new Error('rate'), { providerFailureKind: 'http', providerStatus: 429, providerRetryAfterMs: cancel ? 2000 : 1 });
    });
    await wait.promise;
    if (cancel) {
      await new Promise(resolve => setImmediate(resolve));
      controller.abort(new Error('cancelled'));
      await assert.rejects(operation, /cancelled/);
    } else assert.equal(await operation, 'done');
    assert.deepEqual(retries, ['rate']);
    assert.deepEqual(transitions, []);
    assert.equal(calls, cancel ? 1 : 2);
  }
});

test('automatic mode never repeats uncertain or denied submissions across model candidates', async () => {
  for (const fixture of [{ providerPossiblyAccepted: true }, { providerTaskId: 'receipt' }, { providerAcceptedTask: true },
    { providerFailureKind: 'timeout' }, { providerFailureKind: 'http', providerStatus: 403 }, { name: 'AbortError' }]) {
    const { coordinator, controller, events } = providerTestRig();
    await assert.rejects(coordinator.invoke({}, controller.signal, async () => { throw Object.assign(new Error('stop'), fixture); }), /stop/);
    assert.deepEqual(events, ['started', 'failed']);
  }
  const { coordinator, controller, transitions } = providerTestRig();
  await assert.rejects(coordinator.invoke({ tools: [{}] }, controller.signal, async () => {
    throw Object.assign(new Error('missing'), { providerStatus: 404, providerFailureKind: 'http' });
  }), /missing/);
  assert.deepEqual(transitions, [['one','two'],['two','three']]);
});
