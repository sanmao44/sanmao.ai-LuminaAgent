import assert from 'node:assert/strict';
import test from 'node:test';
import { createTsRequire } from './ts-require.mjs';

const load = createTsRequire(process.cwd());
const { createDeliveryVerification } = load('./packages/agent-core/delivery-verification');
const { reviewApprovedTerminal } = load('./packages/agent-core/approved-terminal-review');
const { projectObservation } = load('./packages/tool-runtime/project-observation');
const { selectLocalProjectCommand } = load('./lib/agent-routing');
const { checkIdentity, directProjectChecks, explicitProjectCheck, nextProjectCheck } = load('./packages/agent-core/project-verification');
const { executeProjectTerminalCapability } = load('./packages/tool-runtime/project-terminal-capability');

function fixture(objective, acceptanceCriteria = []) {
  const plan = { objective, acceptanceCriteria };
  const check = createDeliveryVerification({ plan, projectWork: true, terminalName: 'project_terminal', tools: [] }, () => assert.fail());
  const run = (command, outcome = {}) => check.observe('project_terminal', JSON.stringify({ command }),
    JSON.stringify({ ok: true, exitCode: 0, ...outcome }));
  return { check, run, gap: () => check.gap(false) };
}

test('a fixed command shortcut cannot truncate a named script or mistake a test runner for npm test', () => {
  for (const input of ['运行 npm run test:unit', '执行 `npm run build:client`', '请运行 pnpm test:api',
    '运行 npm run lint.docs', '运行 node --test', '运行 go test', '执行 npm run check:all']) {
    assert.equal(selectLocalProjectCommand(input), null, input);
  }
  assert.equal(selectLocalProjectCommand('在当前项目运行 npm run build，返回真实退出码。'), 'build');
});

test('only complete explicit lists authorize a fixed sequence, with each missing step eligible once', () => {
  const commands = ['npm run test:unit', 'npm run test:e2e', 'npm run build'];
  assert.deepEqual(directProjectChecks('请在当前项目依次运行 `npm run test:unit`、npm run test:e2e，然后执行 npm run build。'), commands);
  assert.deepEqual(directProjectChecks('在当前项目按顺序运行 python app.py 和 npm test。'), ['python app.py', 'npm test']);
  assert.deepEqual(directProjectChecks('Please run node --test tests/a.test.mjs and node --test tests/b.test.mjs'),
    ['node --test tests/a.test.mjs', 'node --test tests/b.test.mjs']);
  assert.deepEqual(directProjectChecks('运行 python app.py'), ['python app.py']);
  assert.deepEqual(directProjectChecks('在当前项目运行 `python .\\scripts\\app.py`；缺依赖时按项目哈希锁安装后复测。'),
    ['python ./scripts/app.py']);
  assert.deepEqual(directProjectChecks('运行 python app.py 和 npm test'), ['python app.py', 'npm test']);
  for (const text of ['跳过 npm run build', '怎么运行 npm test 和 npm run build？', '例如运行 npm test 和 npm run build',
    '运行 npm test 和 npm run build --if-present', '运行 npm test 和 npm run publish', '运行 npm test 和 npm run test',
    '运行 npm test && npm run build', '运行 npm test 和 npm run test:unknown', '运行 npm test 和 npm run build，失败就部署',
    '运行 npm test 和 node --test ../a.js', '运行 npm test 和 node --test --require.js', '运行 npm test\n和 npm run build',
    '怎么运行 python app.py？', '例如运行 python app.py', '不要运行 python app.py', '运行 python ../app.py',
    '运行 python app.py --help', '运行 python app.py && npm test', '运行 python app.py；失败就部署']) {
    assert.equal(directProjectChecks(text), undefined, text);
  }
  const first = { command: commands[0], exitCode: 0 };
  assert.equal(nextProjectCheck(commands, [first]), commands[1]);
  for (const receipts of [[first, first], [{ ...first, exitCode: null }], [{ ...first, exitCode: 1 }],
    [{ ...first, command: commands[1] }], [{ ...first, tests: { total: 2, passed: 0, failed: 0 } }]]) {
    assert.equal(nextProjectCheck(commands, receipts), undefined);
  }
});

test('one current-turn imperative command becomes an exact, bounded verification target', () => {
  assert.equal(explicitProjectCheck('在当前项目里用命令行运行 node check.cjs；若失败，依据报错修复并重新验证。'), 'node check.cjs');
  assert.equal(explicitProjectCheck('运行 `node scripts/check.mjs`，失败后修复。'), 'node scripts/check.mjs');
  assert.equal(explicitProjectCheck('运行 node .\\scripts\\check.cjs；若失败先修复再验证。'), 'node ./scripts/check.cjs');
  assert.equal(explicitProjectCheck('运行 python app.py；缺依赖时按项目哈希锁安装后复测。'), 'python app.py');
  assert.equal(explicitProjectCheck('运行 python3 .\\scripts\\App.PY；失败后修复并复测。'), 'python3 ./scripts/App.PY');
  assert.equal(checkIdentity('node .\\scripts\\check.cjs'), 'node ./scripts/check.cjs');
  assert.equal(checkIdentity('python.exe .\\scripts\\app.py'), 'python ./scripts/app.py');
  for (const input of [
    '怎么运行 node check.cjs？',
    '请解释 node check.cjs 的用途',
    '运行 node ../check.cjs',
    '运行 node /tmp/check.cjs',
    '运行 node check.cjs && npm test',
    '运行 node check.cjs，顺便部署',
    '怎么运行 python app.py？',
    '请解释 python app.py 的用途',
    '运行 python ../app.py',
    '运行 python /tmp/app.py',
    '运行 python app.py --help',
    '运行 python app.py && npm test',
  ]) assert.equal(explicitProjectCheck(input), undefined, input);
});

test('only the exact user-command target discharges a generic project verification requirement', () => {
  const objective = '在当前项目里用命令行运行 node check.cjs；若失败，依据报错修复并重新验证。';
  const scope = { projectWork: true, plan: { objective, acceptanceCriteria: [] }, terminalName: 'project_terminal', tools: [] };
  const check = createDeliveryVerification(scope, () => assert.fail());
  assert.equal(check.gap(false), 'project_check');
  assert.equal(check.canCheck(JSON.stringify({ command: 'node other.cjs' }), false), false);
  assert.equal(check.canCheck(JSON.stringify({ command: 'node check.cjs' }), false), true,
    'the exact command the user asked to run is eligible for the initial verification');
  check.observe('project_terminal', JSON.stringify({ command: 'node check.cjs' }), JSON.stringify({ ok: false, exitCode: 1 }));
  assert.equal(check.gap(true), 'retest');
  assert.equal(check.canCheck(JSON.stringify({ command: 'node check.cjs' }), true), true);
  check.observe('project_terminal', JSON.stringify({ command: 'node check.cjs' }), JSON.stringify({ ok: true, exitCode: 0 }));
  assert.equal(check.gap(false), undefined);
  check.observe('project_terminal', JSON.stringify({ command: 'node check.cjs' }), JSON.stringify({ ok: false, exitCode: 1 }));
  assert.equal(check.gap(true), 'retest', 'a later failure invalidates the previously passing exact check');

  const windowsScope = { ...scope, plan: { objective: '运行 node .\\scripts\\check.cjs；失败后修复。', acceptanceCriteria: [] } };
  const windowsCheck = createDeliveryVerification(windowsScope, () => assert.fail());
  assert.equal(windowsCheck.canCheck(JSON.stringify({ command: 'node .\\scripts\\check.cjs' }), false), true);
  windowsCheck.observe('project_terminal', JSON.stringify({ command: 'node .\\scripts\\check.cjs' }), JSON.stringify({ ok: false, exitCode: 1 }));
  assert.equal(windowsCheck.canCheck(JSON.stringify({ command: 'node .\\scripts\\check.cjs' }), true), true);
  windowsCheck.observe('project_terminal', JSON.stringify({ command: 'node .\\scripts\\check.cjs' }), JSON.stringify({ ok: true, exitCode: 0 }));
  assert.equal(windowsCheck.gap(false), undefined);
});

test('a terminal receipt from a different project or a different command cannot discharge a check', async () => {
  const directory = 'project';
  const args = { command: 'npm run test:e2e' };
  for (const change of [{ command: 'npm test' }, { directory: 'other' }]) {
    const { result } = await executeProjectTerminalCapability({ call: { id: 'request' }, args, directory, signal: new AbortController().signal,
      port: { listAuthorizedRoots: () => [directory], validateDirectory: () => ({ ok: true, directory }),
        run: async input => ({ ...input, ...change, exitCode: 0, stdout: '', stderr: '', outputTruncated: false }) } });
    assert.equal(result.ok, false);
    assert.equal(result.errorCode, 'PROJECT_TERMINAL_EXECUTION_UNCONFIRMED');
  }
});

test('named checks require independent receipts across objective and criteria, then expire after a change', () => {
  const { run, gap, check } = fixture('修改代码，运行 `npm run test:unit` 和 npm run test:e2e', ['npm run check', 'npm run test:e2e']);
  run('npm.cmd run test:unit');
  run('npm run test:other');
  assert.deepEqual(check.summary([]).pending, ['test', 'verify']);
  assert.deepEqual(check.summary([]).checks, { passed: 1, total: 3 });
  const allowed = command => check.canCheck(JSON.stringify({ command }), false);
  for (const command of ['npm test', 'npm run test:unit', 'npm run test:e2e -- --help', 'pnpm run test:e2e', 'npm run test:e2e -- --only']) {
    assert.equal(allowed(command), false, command);
  }
  assert.equal(allowed('npm run test:e2e'), true);
  assert.match(check.prompt(gap()), /test:e2e.*npm run check/u);
  run('npm run check');
  assert.equal(gap(), 'project_check');
  run('npm run test:e2e');
  assert.equal(gap(), undefined);
  run('npm run test:unit', { ok: false, exitCode: 1 });
  assert.deepEqual(check.summary([]).checks, { passed: 2, total: 3 });
  run('node fix.cjs');
  assert.deepEqual(check.summary([]).checks, { passed: 0, total: 3 });
  assert.doesNotMatch(JSON.stringify(check.summary([])), /npm|unit|e2e/);
});

test('distinct test files, negation and explicit build variants survive receipt matching', () => {
  const { run, gap, check } = fixture('运行 node --test tests/a.test.mjs 和 node --test tests/b.test.mjs，跳过 npm run build:docs，运行 npm run build:web');
  run('node --test tests/a.test.mjs');
  run('npm run build:docs');
  const prompt = check.prompt(gap());
  assert.doesNotMatch(prompt, /build:docs|a\.test/);
  assert.match(prompt, /b\.test.*build:web/);
  run('node --test tests/b.test.mjs');
  run('npm run build:web');
  assert.equal(gap(), undefined);
});

test('empty, all-skipped or failed test statistics override a successful exit, including across approvals', () => {
  const command = 'npm run test:unit';
  const plan = { objective: '运行 npm run test:unit 和 npm run test:e2e', acceptanceCriteria: [] };
  for (const [total, passed, failed] of [[0, 0, 0], [3, 0, 0], [3, 2, 1], [3, 3, 0]]) {
    const observation = projectObservation({ command, exitCode: 0, outputTruncated: false,
      stdout: `# tests ${total}\n# pass ${passed}\n# fail ${failed}\n` });
    assert.deepEqual(observation?.tests, { total, passed, failed });
    const { run, gap } = fixture(plan.objective);
    run(command, { observation });
    run('npm run test:e2e');
    const expected = passed === 3 ? undefined : 'project_check';
    assert.equal(gap(), expected);
    const first = reviewApprovedTerminal({ plan, receipts: [], remainingCalls: 4, remainingMs: 6000 },
      { callId: 'a', command, exitCode: 0, inspection: false, tests: observation.tests });
    assert.equal(first.gap, 'project_check');
    const last = reviewApprovedTerminal(first.review, { callId: 'b', command: 'npm run test:e2e', exitCode: 0, inspection: false });
    assert.equal(last.gap, expected);
  }
});
