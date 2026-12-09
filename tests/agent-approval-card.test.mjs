import assert from 'node:assert/strict';
import test from 'node:test';
import { createTsRequire } from './ts-require.mjs';

let hookValues = [];
let hookIndex = 0;
let resume = async () => ({});
const load = createTsRequire(process.cwd(), {
  react: {
    useState(initial) {
      const index = hookIndex++;
      if (!(index in hookValues)) hookValues[index] = initial;
      return [hookValues[index], (next) => { hookValues[index] = typeof next === 'function' ? next(hookValues[index]) : next; }];
    },
    useRef(initial) {
      const index = hookIndex++;
      if (!(index in hookValues)) hookValues[index] = { current: initial };
      return hookValues[index];
    },
  },
  '@/lib/agent-client': { resumeAgentRun: (...args) => resume(...args) },
  '@/components/AgentCommandSteps': { AgentCommandRunning: () => null },
});
const AgentApprovalCard = load('./components/AgentApprovalCard').default;

function findElements(node, predicate) {
  if (Array.isArray(node)) return node.flatMap((child) => findElements(child, predicate));
  if (!node || typeof node !== 'object') return [];
  return [...(predicate(node) ? [node] : []), ...findElements(node.props?.children, predicate)];
}

test('the approval card returns the next model-proposed terminal approval to its owner', async () => {
  hookValues = [];
  hookIndex = 0;
  const first = {
    id: 'apv-first', expiresAt: Date.now() + 60_000, message: '运行检查',
    calls: [{ id: 'call-check', server: '本地终端', tool: 'project_terminal', risk: 'dangerous', reason: '检查', operation: { type: 'project-terminal', directory: 'C:/fixture', command: 'npm test' } }],
  };
  const next = {
    id: 'apv-next', expiresAt: Date.now() + 60_000, message: '运行修复验证',
    calls: [{ id: 'call-fix', server: '本地终端', tool: 'project_terminal', risk: 'dangerous', reason: '修复后验证', operation: { type: 'project-terminal', directory: 'C:/fixture', command: 'npm run check' } }],
  };
  let outcome;
  let request;
  resume = async (...args) => { request = args; return { ok: true, message: '检查失败，已准备修复步骤。', approval: next, needsApproval: true }; };
  const tree = AgentApprovalCard({ approval: first, onResolved: (value) => { outcome = value; } });
  const [approve] = findElements(tree, (element) => element.type === 'button' && element.props?.className === 'approve');

  assert.ok(approve);
  await approve.props.onClick();
  await new Promise((resolve) => setImmediate(resolve));

  assert.equal(request[0], first.id);
  assert.equal(request[1], 'approve');
  assert.deepEqual(outcome.approval, next);
  assert.equal(outcome.message, '检查失败，已准备修复步骤。');
});
