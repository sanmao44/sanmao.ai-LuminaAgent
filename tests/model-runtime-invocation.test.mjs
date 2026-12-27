import assert from 'node:assert/strict';
import test from 'node:test';
import { createTsRequire } from './ts-require.mjs';

const { invokeProviderWithFailover, withProviderResponseDeadline } = createTsRequire(process.cwd())('./packages/model-runtime/invocation');
const { readProviderUsage } = createTsRequire(process.cwd())('./packages/model-runtime/usage');

const options = (signal, overrides = {}) => ({
  signal,
  timeoutMs: 60_000,
  idleTimeoutMs: null,
  timeoutError: () => Object.assign(new Error('provider response timed out'), { name: 'TimeoutError' }),
  operation: async () => new Promise(() => {}),
  ...overrides,
});

test('provider cancellation settles promptly even if an operation ignores its AbortSignal', async () => {
  const parent = new AbortController();
  let providerSignal;
  let markStarted;
  const started = new Promise((resolve) => { markStarted = resolve; });
  const pending = withProviderResponseDeadline(options(parent.signal, {
    operation: (signal) => {
      providerSignal = signal;
      markStarted();
      return new Promise(() => {});
    },
  }));

  await started;
  const reason = new Error('AGENT_CANCELLED');
  parent.abort(reason);

  await assert.rejects(pending, (error) => error === reason);
  assert.equal(providerSignal.aborted, true);
});

test('provider response deadline settles even if an operation ignores its AbortSignal', async () => {
  const parent = new AbortController();
  let providerSignal;
  const pending = withProviderResponseDeadline(options(parent.signal, {
    timeoutMs: 10,
    operation: (signal) => {
      providerSignal = signal;
      return new Promise(() => {});
    },
  }));

  await assert.rejects(pending, (error) => error.name === 'TimeoutError' && /timed out/u.test(error.message));
  assert.equal(providerSignal.aborted, true);
});

test('an already-cancelled provider call does not start the operation', async () => {
  const parent = new AbortController();
  const reason = new Error('AGENT_CANCELLED');
  parent.abort(reason);
  let called = false;

  await assert.rejects(withProviderResponseDeadline(options(parent.signal, {
    operation: async () => { called = true; return 'unexpected'; },
  })), (error) => error === reason);
  assert.equal(called, false);
});

test('an explicitly permitted uncertain image timeout switches providers without retrying the same model', async () => {
  const candidates = [{ id: 'agnes-primary' }, { id: 'free-vision-fallback' }];
  const calls = [];
  let selected = 0;
  const result = await invokeProviderWithFailover({
    current: () => candidates[selected],
    canFailover: true,
    forceFailoverOnError: (error) => error?.providerFailureKind === 'timeout',
    advance: () => {
      if (selected >= candidates.length - 1) return false;
      selected += 1;
      return true;
    },
    signal: new AbortController().signal,
    operation: async (runtime) => {
      calls.push(runtime.id);
      if (runtime.id === 'agnes-primary') {
        throw Object.assign(new Error('image response timed out'), {
          providerFailureKind: 'timeout',
          providerPossiblyAccepted: true,
        });
      }
      return 'fallback answer';
    },
    identity: (runtime) => runtime.id,
    operationIdPrefix: 'image-failover',
    nextAttempt: () => calls.length,
  });

  assert.equal(result, 'fallback answer');
  assert.deepEqual(calls, ['agnes-primary', 'free-vision-fallback']);
});

test('ambiguous image timeouts still stop when the application has not opted into fallback', async () => {
  let advanced = false;
  await assert.rejects(invokeProviderWithFailover({
    current: () => ({ id: 'agnes-primary' }),
    canFailover: true,
    forceFailoverOnError: () => false,
    advance: () => { advanced = true; return true; },
    signal: new AbortController().signal,
    operation: async () => {
      throw Object.assign(new Error('image response timed out'), {
        providerFailureKind: 'timeout',
        providerPossiblyAccepted: true,
      });
    },
    identity: (runtime) => runtime.id,
    operationIdPrefix: 'image-failover-disabled',
    nextAttempt: () => 1,
  }), (error) => error?.providerFailureKind === 'timeout');
  assert.equal(advanced, false);
});

test('provider usage normalization keeps reported token and USD fields without estimating cost', () => {
  assert.deepEqual(readProviderUsage({ usage: {
    prompt_tokens: 4,
    completion_tokens: '3',
    cost_usd: 0.0025,
    arbitrary: 'not copied',
  } }), {
    inputTokens: 4,
    outputTokens: 3,
    totalTokens: 7,
    providerReportedCostUsd: 0.0025,
  });
  assert.deepEqual(readProviderUsage({ usage: { input_tokens: 8, output_tokens: 2, cost: 999 } }), {
    inputTokens: 8,
    outputTokens: 2,
    totalTokens: 10,
  });
  assert.equal(readProviderUsage({ usage: { input_tokens: true, output_tokens: -1, cost_usd: 'Infinity' } }), undefined);
});

test('provider attempt telemetry includes normalized usage on success and provider failures', async () => {
  const events = [];
  const observer = { emit: (event) => events.push(event) };
  const runtime = { model: { id: 'model-a' }, provider: { name: 'Provider A' } };
  const invoke = (operation) => invokeProviderWithFailover({
    current: () => runtime,
    canFailover: false,
    advance: () => false,
    signal: new AbortController().signal,
    operation,
    identity: (selected) => selected.provider.name,
    modelId: (selected) => selected.model.id,
    readUsage: readProviderUsage,
    operationIdPrefix: 'usage-test',
    observer,
    nextAttempt: () => events.length + 1,
  });

  await invoke(async () => ({ usage: { input_tokens: 2, output_tokens: 3, cost_usd: 0.001 } }));
  await assert.rejects(invoke(async () => {
    throw Object.assign(new Error('provider failed'), { providerUsage: { usage: { prompt_tokens: 5, costUsd: 0.004 } } });
  }), /provider failed/u);

  const terminal = events.filter((event) => event.phase !== 'started');
  assert.equal(terminal.length, 2);
  assert.deepEqual(terminal.map(({ phase, modelId, usage }) => ({ phase, modelId, usage })), [
    { phase: 'completed', modelId: 'model-a', usage: { inputTokens: 2, outputTokens: 3, totalTokens: 5, providerReportedCostUsd: 0.001 } },
    { phase: 'failed', modelId: 'model-a', usage: { inputTokens: 5, providerReportedCostUsd: 0.004 } },
  ]);
});