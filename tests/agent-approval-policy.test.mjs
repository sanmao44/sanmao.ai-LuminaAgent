import assert from 'node:assert/strict';
import test from 'node:test';
import { createTsRequire } from './ts-require.mjs';

const load = createTsRequire(process.cwd());
const { AGENT_APPROVAL_POLICIES, AGENT_FULL_ACCESS_CONFIRMATION, confirmAgentFullAccess } = load('./components/agent-approval-policy');

test('the recommended approval mode is first and full access requires explicit opt-in', () => {
  assert.equal(AGENT_APPROVAL_POLICIES[0].id, 'trusted');
  assert.equal(AGENT_APPROVAL_POLICIES[0].label, '必要时确认');

  const previousWindow = globalThis.window;
  let prompt = '';
  globalThis.window = { confirm: (message) => { prompt = message; return false; } };
  try {
    assert.equal(confirmAgentFullAccess(), false);
    assert.equal(prompt, AGENT_FULL_ACCESS_CONFIRMATION);
    assert.match(prompt, /新开始/u);
    assert.match(prompt, /系统沙箱/u);
  } finally {
    if (previousWindow === undefined) delete globalThis.window;
    else globalThis.window = previousWindow;
  }
});
