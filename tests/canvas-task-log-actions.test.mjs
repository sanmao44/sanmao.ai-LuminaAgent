import assert from 'node:assert/strict';
import test from 'node:test';
import { createTsRequire } from './ts-require.mjs';

const { deriveCanvasTaskPrimaryAction, shouldOfferCanvasTaskRecordCheck } = createTsRequire(process.cwd())('./lib/canvas/task-log-actions');

const action = (overrides = {}) => deriveCanvasTaskPrimaryAction({
  kind: 'image',
  needsRecordCheck: false,
  canPreserveAudio: false,
  canRestoreTaskContext: false,
  canRetryTask: false,
  canContinueTask: false,
  hasMediaResult: false,
  ...overrides,
});

test('task-card primary action prioritizes read-only confirmation and local draft recovery', () => {
  assert.equal(action({ needsRecordCheck: true, canRetryTask: true }), 'check');
  assert.equal(action({ kind: 'audio', canPreserveAudio: true, canRetryTask: true }), 'preserve-audio');
});

test('only pending image logs or inactive failures with saved results expose record inspection', () => {
  const base = {
    kind: 'image',
    status: 'pending',
    needsAttention: false,
    hasExactTaskNode: false,
    hasActiveOwner: false,
    hasSavedResult: false,
  };

  assert.equal(shouldOfferCanvasTaskRecordCheck(base), true);
  assert.equal(shouldOfferCanvasTaskRecordCheck({ ...base, status: 'success', errorCode: 'provider_result_unconfirmed' }), false);
  assert.equal(shouldOfferCanvasTaskRecordCheck({ ...base, hasActiveOwner: true }), false);
  assert.equal(shouldOfferCanvasTaskRecordCheck({ ...base, hasExactTaskNode: true }), false);
  assert.equal(shouldOfferCanvasTaskRecordCheck({ ...base, errorCode: 'provider_result_unconfirmed', hasActiveOwner: true }), true);
  assert.equal(shouldOfferCanvasTaskRecordCheck({ ...base, status: 'error' }), false);
  assert.equal(shouldOfferCanvasTaskRecordCheck({ ...base, status: 'error', hasSavedResult: true }), true);
  assert.equal(shouldOfferCanvasTaskRecordCheck({ ...base, status: 'error', hasSavedResult: true, hasActiveOwner: true }), false);
  assert.equal(shouldOfferCanvasTaskRecordCheck({ ...base, kind: 'video', status: 'error', hasSavedResult: true }), false);
});

test('task-card primary action prefers recovery, retry, then continuing a successful result', () => {
  assert.equal(action({ canRestoreTaskContext: true, canRetryTask: true }), 'restore');
  assert.equal(action({ canRetryTask: true }), 'retry');
  assert.equal(action({ canContinueTask: true, hasMediaResult: true }), 'continue');
});

test('task-card makes an explicitly retryable video failure actionable before context recovery', () => {
  assert.equal(action({ kind: 'video', canRestoreTaskContext: true, canRetryTask: true }), 'retry');
});

test('task-card primary action opens media, focuses an empty media node, and omits an empty LLM action', () => {
  assert.equal(action({ hasMediaResult: true }), 'open');
  assert.equal(action(), 'focus');
  assert.equal(action({ kind: 'llm' }), null);
});
