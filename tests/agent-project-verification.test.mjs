import assert from 'node:assert/strict';
import test from 'node:test';
import { createTsRequire } from './ts-require.mjs';

const load = createTsRequire(process.cwd());
const { createDeliveryVerification } = load('./packages/agent-core/delivery-verification');
const { reviewApprovedTerminal } = load('./packages/agent-core/approved-terminal-review');
const { projectObservation } = load('./packages/tool-runtime/project-observation');
const { selectLocalProjectCommand } = load('./lib/agent-routing');
const { directProjectChecks, isExpectedReadOnlySearchMiss, nextProjectCheck, requestedChecks } = load('./packages/agent-core/project-verification');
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
  assert.deepEqual(directProjectChecks('Please run node --test tests/a.test.mjs and node --test tests/b.test.mjs'),
    ['node --test tests/a.test.mjs', 'node --test tests/b.test.mjs']);
  for (const text of ['跳过 npm run build', '怎么运行 npm test 和 npm run build？', '例如运行 npm test 和 npm run build',
    '运行 npm test 和 npm run build --if-present', '运行 npm test 和 npm run publish', '运行 npm test 和 npm run test',
    '运行 npm test && npm run build', '运行 npm test 和 npm run test:unknown', '运行 npm test 和 npm run build，失败就部署',
    '运行 npm test 和 node --test ../a.js', '运行 npm test 和 node --test --require.js', '运行 npm test\n和 npm run build']) {
    assert.equal(directProjectChecks(text), undefined, text);
  }
  const first = { command: commands[0], exitCode: 0 };
  assert.equal(nextProjectCheck(commands, [first]), commands[1]);
  for (const receipts of [[first, first], [{ ...first, exitCode: null }], [{ ...first, exitCode: 1 }],
    [{ ...first, command: commands[1] }], [{ ...first, tests: { total: 2, passed: 0, failed: 0 } }]]) {
    assert.equal(nextProjectCheck(commands, receipts), undefined);
  }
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

test('a file-only task completes on exact readback without inventing a code check, while bug fixes still require verification', () => {
  const content = 'SANMAO agent file delivery check 2026-12-23';
  const tools = [
    { name: 'project_files_write', serverId: 'local-project', operation: 'write_file', readOnly: false, filesystem: true },
    { name: 'project_files_read', serverId: 'local-project', operation: 'read_file', readOnly: true, filesystem: true, localReadback: true },
  ];
  const plan = {
    objective: '在当前项目中仅创建 agent-execution-check.txt，写入指定内容，随后读取并确认内容完全一致。',
    acceptanceCriteria: ['文件只创建一次，完整读取后与指定内容一致。'],
  };
  const scope = { plan, projectWork: true, terminalName: 'project_terminal', tools };
  assert.deepEqual(requestedChecks(scope), [], 'file creation and exact readback do not imply a test/build requirement');

  const verification = createDeliveryVerification(scope, (value) => value);
  const writeArgs = { path: 'agent-execution-check.txt', content };
  verification.observe('project_files_write', JSON.stringify(writeArgs), JSON.stringify({ ok: true }));
  assert.equal(verification.gap(false), 'readback');
  assert.deepEqual(verification.takeReadbacks(new Set(['project_files_read']), 1), [
    { name: 'project_files_read', path: writeArgs.path },
  ]);
  verification.observe('project_files_read', JSON.stringify({ path: writeArgs.path }), JSON.stringify({ ok: true, fileTextSha256: content }));
  assert.equal(verification.gap(false), undefined, 'the matching readback is the requested acceptance evidence');

  const codeFix = createDeliveryVerification({
    plan: { objective: '修复当前项目中的 bug，并确认修复结果。', acceptanceCriteria: [] },
    projectWork: true,
    terminalName: 'project_terminal',
    tools,
  }, (value) => value);
  assert.equal(codeFix.gap(false), 'project_check', 'a software repair still needs an independent successful check');
  const scriptCreation = createDeliveryVerification({
    plan: { objective: '实现一个 Python 脚本执行功能并确认结果。', acceptanceCriteria: [] },
    projectWork: true,
    terminalName: 'project_terminal',
    tools,
  }, (value) => value);
  assert.equal(scriptCreation.gap(false), 'project_check', 'a generated executable script still needs a successful run or project check');
  assert.deepEqual(requestedChecks({
    plan: { objective: '在当前项目创建一个 Node 命令行小工具，生成启动文件和说明并运行验收。', acceptanceCriteria: [] },
    projectWork: true,
    terminalName: 'project_terminal',
    tools,
  }), [], 'a new runnable CLI project is complete when its requested launch command succeeds');
});

test('a read-only code-entry audit does not require a project test run', () => {
  assert.deepEqual(requestedChecks({
    plan: {
      objective: '请读取当前项目的目录结构，并检查最可能导致 Agent 只聊天、不执行的代码入口。先实际读取文件，再给出结论。',
      acceptanceCriteria: [],
    },
    projectWork: true,
    terminalName: 'project_terminal',
    tools: [],
  }), [], 'a source audit is complete from its requested reads and findings; it does not imply code changes or runtime validation');

  assert.deepEqual(requestedChecks({
    plan: { objective: '检查应用功能并验证修复结果。', acceptanceCriteria: [] },
    projectWork: true,
    terminalName: 'project_terminal',
    tools: [],
  }), [{ kind: 'verify' }], 'runtime checks and repair verification still require independent evidence');
});

test('only known read-only search CLIs treat exit code 1 as a successful no-match result', () => {
  for (const command of [
    'rg -n "missing marker" src',
    'grep -R -n "missing marker" src',
    'egrep -n "missing marker" src',
    'fgrep -n "missing marker" src',
    'findstr /s /n "missing marker" src\\*.ts',
    'git grep -n "missing marker" -- src',
  ]) {
    assert.equal(isExpectedReadOnlySearchMiss(command, 1), true, command);
    assert.equal(isExpectedReadOnlySearchMiss(command, 2), false, command);
  }
  for (const [command, exitCode] of [
    ['rg -n "missing marker" src', 2],
    ['npm test', 1],
    ['rg -n "missing marker" src > result.txt', 1],
    ['git status --short', 1],
  ]) {
    assert.equal(isExpectedReadOnlySearchMiss(command, exitCode), false, command);
  }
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
