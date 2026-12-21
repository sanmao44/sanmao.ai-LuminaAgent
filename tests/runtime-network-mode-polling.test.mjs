import assert from 'node:assert/strict';
import test from 'node:test';
import { createTsRequire } from './ts-require.mjs';

const polling = createTsRequire(process.cwd())('./components/runtime-network-mode-polling');

test('network mode status polling is faster only while a switch is active', () => {
  assert.equal(polling.getRuntimeStatusPollIntervalMs(true), 500);
  assert.equal(polling.getRuntimeStatusPollIntervalMs(false), 1_500);
});
