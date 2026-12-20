import test from 'node:test';
import assert from 'node:assert/strict';
import { buildLibModules } from './lib-build.mjs';

const { main } = await buildLibModules(['lib/runtime-operation'], 'runtime-operation');

test('runtime helper claim accepts a lock transferred to another process', () => {
  assert.equal(main.hasRuntimeHelperClaim({
    operationId: 'operation-a',
    token: 'token-a',
    processId: 100,
    lock: { operationId: 'operation-a', token: 'token-a', pid: 101 },
  }), true);
});

test('runtime helper claim survives lock cleanup after a matching progress update', () => {
  assert.equal(main.hasRuntimeHelperClaim({
    operationId: 'operation-a',
    token: 'token-a',
    processId: 100,
    lock: null,
    status: { operationId: 'operation-a', state: 'building' },
  }), true);
});

test('runtime helper claim ignores the original lock owner and unrelated status', () => {
  assert.equal(main.hasRuntimeHelperClaim({
    operationId: 'operation-a',
    token: 'token-a',
    processId: 100,
    lock: { operationId: 'operation-a', token: 'token-a', pid: 100 },
    status: { operationId: 'operation-b', state: 'completed' },
  }), false);
  assert.equal(main.hasRuntimeHelperClaim({
    operationId: 'operation-a',
    token: 'token-a',
    processId: 100,
    status: { operationId: 'operation-a', state: 'failed' },
  }), false);
});
