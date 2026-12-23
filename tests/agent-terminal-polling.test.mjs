import assert from 'node:assert/strict';
import test from 'node:test';
import { createTsRequire } from './ts-require.mjs';

const load = createTsRequire(process.cwd());
const { classifyAgentTerminalPollFailure } = load('./components/agent-terminal-polling');

test('a missing terminal session is abandoned so the user can start a fresh PTY', () => {
  assert.equal(classifyAgentTerminalPollFailure(404), 'session-expired');
});

test('temporary terminal failures retry while other client errors stop polling', () => {
  assert.equal(classifyAgentTerminalPollFailure(0), 'retry');
  assert.equal(classifyAgentTerminalPollFailure(429), 'retry');
  assert.equal(classifyAgentTerminalPollFailure(503), 'retry');
  assert.equal(classifyAgentTerminalPollFailure(403), 'stop');
});
