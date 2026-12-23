import assert from 'node:assert/strict';
import test from 'node:test';
import { createTsRequire } from './ts-require.mjs';

const load = createTsRequire(process.cwd());
const { shouldOfferProjectTerminalFallback } = load('./lib/agent/project-terminal-fallback');

test('project terminal is offered as a fallback for executable tool actions in a selected project', () => {
  assert.equal(shouldOfferProjectTerminalFallback({
    executionAllowed: true,
    canvasExecution: false,
    projectSelected: true,
    actionNeedsTools: true,
  }), true);
});

test('project terminal fallback stays hidden without project authorization or for non-action turns', () => {
  const base = { executionAllowed: true, canvasExecution: false, projectSelected: true, actionNeedsTools: true };
  assert.equal(shouldOfferProjectTerminalFallback({ ...base, projectSelected: false }), false);
  assert.equal(shouldOfferProjectTerminalFallback({ ...base, executionAllowed: false }), false);
  assert.equal(shouldOfferProjectTerminalFallback({ ...base, canvasExecution: true }), false);
  assert.equal(shouldOfferProjectTerminalFallback({ ...base, actionNeedsTools: false }), false);
});
