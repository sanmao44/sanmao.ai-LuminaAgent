import assert from 'node:assert/strict';
import test from 'node:test';
import { createTsRequire } from './ts-require.mjs';

const { withProviderResponseDeadline } = createTsRequire(process.cwd())('./packages/model-runtime/invocation');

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