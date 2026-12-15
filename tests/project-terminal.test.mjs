import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createTsRequire } from './ts-require.mjs';

const load = createTsRequire(process.cwd());
const { isValidAgentProjectTerminalCommand } = load('./packages/contracts/project-terminal');
const { projectTerminalDiagnostics } = load('./packages/tool-runtime/project-terminal-diagnostics');
const { isExecutableProjectCodeRequest, shouldPreferProjectTerminalForCodeWork } = load('./lib/agent/project-terminal-fallback');

 test('project terminal accepts bounded shell text but rejects malformed commands and obvious literal credentials', () => {
  assert.equal(isValidAgentProjectTerminalCommand('npm test'), true);
  assert.equal(isValidAgentProjectTerminalCommand(''), false);
  assert.equal(isValidAgentProjectTerminalCommand('echo hi\u0000'), false);
  assert.equal(isValidAgentProjectTerminalCommand('echo TOKEN=abcd1234secret'), false);
  assert.equal(isValidAgentProjectTerminalCommand(`echo ${'a'.repeat(2_049)}`), false);
  assert.equal(isValidAgentProjectTerminalCommand('echo sk-12345678901234567890abcdef'), false);
});

test('project incident reports with an explicit action use the execution loop, discussion stays passive', () => {
  const decide = requestText => isExecutableProjectCodeRequest({ executionAllowed: true, projectSelected: true, requestText });
  for (const text of ['运行 npm test，失败就修复并复测', '帮我排查当前项目为什么启动不了，修好后验证',
    '修好这个项目的运行异常并复查', '请定位仓库报错原因', '请修复当前项目的启动失败']) assert.equal(decide(text), true, text);
  for (const text of ['不要运行 npm test', '请不要实际执行 npm test', '只解释如何运行测试，不要执行',
    '原文是「跑一下项目测试」', '请解释 npm test 是什么', '不要修改项目代码', 'do not run npm test',
    '示例：运行 npm test', '请问为什么项目启动不了', '当前项目启动不了', 'the latest news', '我想了解测试']) assert.equal(decide(text), false, text);
});

test('CLI-first preference applies only to executable code work with an authorized project terminal', () => {
  const base = { actionRequested: true, executionAllowed: true, projectSelected: true, terminalAvailable: true };
  const executable = { executionAllowed: true, projectSelected: true };
  assert.equal(isExecutableProjectCodeRequest({ ...executable, requestText: '请检查当前项目代码结构并运行测试' }), true);
  assert.equal(isExecutableProjectCodeRequest({ ...executable, requestText: 'inspect the repository and run npm test' }), true);
  assert.equal(isExecutableProjectCodeRequest({ ...executable, requestText: '如何运行 npm test？' }), false);
  assert.equal(isExecutableProjectCodeRequest({ ...executable, requestText: 'Explain how npm test works.' }), false);
  assert.equal(isExecutableProjectCodeRequest({ ...executable, requestText: 'Can you fix the repository bug?' }), true);
  assert.equal(isExecutableProjectCodeRequest({ ...executable, requestText: 'Can you explain how npm test works?' }), false);
  assert.equal(isExecutableProjectCodeRequest({ ...executable, requestText: '调用 MCP 读取 GitHub 仓库的最新 issue' }), false);
  assert.equal(isExecutableProjectCodeRequest({ ...executable, requestText: '你好，今天怎么样？' }), false);
  assert.equal(isExecutableProjectCodeRequest({ ...executable, executionAllowed: false, requestText: '修复项目代码' }), false);
  assert.equal(isExecutableProjectCodeRequest({ ...executable, projectSelected: false, requestText: '修复项目代码' }), false);
  assert.equal(shouldPreferProjectTerminalForCodeWork({ ...base, requestText: '请检查当前项目代码结构并运行测试' }), true);
  assert.equal(shouldPreferProjectTerminalForCodeWork({ ...base, requestText: 'inspect the repository and run npm test' }), true);
  assert.equal(shouldPreferProjectTerminalForCodeWork({ ...base, requestText: '读取项目中的 PNG 截图并总结画面' }), false);
  assert.equal(shouldPreferProjectTerminalForCodeWork({ ...base, terminalAvailable: false, requestText: '修复项目代码' }), false);
  assert.equal(shouldPreferProjectTerminalForCodeWork({ ...base, projectSelected: false, requestText: '修复项目代码' }), false);
  assert.equal(shouldPreferProjectTerminalForCodeWork({ ...base, executionAllowed: false, requestText: '修复项目代码' }), false);
  assert.equal(shouldPreferProjectTerminalForCodeWork({ ...base, actionRequested: false, requestText: '如何运行 npm test？' }), false);
});

test('project terminal executes in the authorized project, streams a step, and refuses another directory', async (t) => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'sanmao-terminal-'));
  const project = path.join(root, 'project');
  const sibling = path.join(root, 'sibling');
  await Promise.all([mkdir(project), mkdir(sibling)]);
  t.after(() => rm(root, { recursive: true, force: true }));
  const { createProjectTerminalPort } = load('./lib/agent/project-terminal');
  const steps = [];
  const executions = [];
  const port = createProjectTerminalPort({
    listAuthorizedRoots: () => [project],
    runSandboxedCommand: async (request, runOptions) => {
      executions.push(request);
      runOptions.onProgress?.({
        id: runOptions.id, label: runOptions.label, executable: 'OS sandbox', args: [request.command],
        directory: request.directory, state: 'running', exitCode: null, durationMs: 0,
        stdout: '', stderr: '', outputTruncated: false,
      });
      return {
        id: runOptions.id, label: runOptions.label, executable: 'OS sandbox', args: [request.command],
        directory: request.directory, state: 'succeeded', exitCode: 0, durationMs: 12,
        stdout: 'sandboxed command output\n', stderr: '', outputTruncated: false, started: true,
      };
    },
  });
  assert.equal(port.validateDirectory(project, [project]).ok, true);
  assert.equal(port.validateDirectory(sibling, [project]).ok, false);

  const result = await port.run({ directory: project, command: 'node --version' }, {
    receipt: { id: 'terminal-test', onStep: (step) => steps.push(step) },
  });
  assert.equal(result.exitCode, 0, result.error);
  assert.equal(result.timedOut, false);
  assert.equal(result.stdout, 'sandboxed command output\n');
  assert.equal(executions.length, 1);
  assert.equal(executions[0].directory, project);
  assert.equal(executions[0].command, 'node --version');
  assert.equal(steps.length, 2, 'the live receipt and final result are each reported once');
  assert.equal(steps.at(-1).state, 'succeeded');
  assert.equal(steps.at(-1).directory, project);

  const denied = await port.run({ directory: sibling, command: 'node --version' });
  assert.equal(denied.exitCode, null);
  assert.match(denied.error, /授权/);
  assert.equal(executions.length, 1, 'an unauthorized directory never reaches the sandbox runner');
});

test('only a fixed npm restore with a public registry lockfile receives the dependency network profile', async (t) => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'sanmao-terminal-npm-'));
  const project = path.join(root, 'project');
  await mkdir(project);
  t.after(() => rm(root, { recursive: true, force: true }));
  await writeFile(path.join(project, 'package.json'), JSON.stringify({ name: 'fixture', dependencies: { demo: '1.0.0' } }));
  const lockfile = (resolved) => JSON.stringify({
    name: 'fixture', lockfileVersion: 3,
    packages: { '': { name: 'fixture', dependencies: { demo: '1.0.0' } }, 'node_modules/demo': { version: '1.0.0', resolved } },
  });
  await writeFile(path.join(project, 'package-lock.json'), lockfile('https://registry.npmjs.org/demo/-/demo-1.0.0.tgz'));
  const { createProjectTerminalPort, projectNpmRestoreCommand } = load('./lib/agent/project-terminal');
  const executions = [];
  const port = createProjectTerminalPort({
    listAuthorizedRoots: () => [project],
    runSandboxedCommand: async (request) => {
      executions.push(request);
      return { id: 'restore', label: 'restore', executable: 'OS sandbox', args: [request.command], directory: project,
        state: 'succeeded', exitCode: 0, durationMs: 1, stdout: '', stderr: '', outputTruncated: false, started: true };
    },
  });

  const command = projectNpmRestoreCommand(process.platform);
  const installed = await port.run({ directory: project, command });
  assert.equal(installed.exitCode, 0);
  assert.equal(executions[0].networkProfile, 'npm-registry');

  await writeFile(path.join(project, 'package-lock.json'), lockfile('https://packages.example/demo.tgz'));
  await port.run({ directory: project, command });
  assert.equal(executions[1].networkProfile, undefined, 'an untrusted lockfile never enables dependency egress');

  await writeFile(path.join(project, 'package-lock.json'), lockfile('https://registry.npmjs.org.attacker.example/demo.tgz'));
  await port.run({ directory: project, command });
  assert.equal(executions[2].networkProfile, undefined, 'a registry hostname suffix is not the official registry');

  await writeFile(path.join(project, 'package-lock.json'), lockfile('https://registry.npmjs.org/demo/-/demo-1.0.0.tgz'));
  await writeFile(path.join(project, '.npmrc'), '//registry.npmjs.org/:_authToken=${NPM_TOKEN}\n');
  await port.run({ directory: project, command });
  assert.equal(executions[3].networkProfile, undefined, 'project auth configuration blocks networked restore');

  await port.run({ directory: project, command: command + ' && echo unsafe' });
  assert.equal(executions[4].networkProfile, undefined, 'the network profile cannot be combined with shell commands');
});

test('only recognized observations enter the model, with no free-form names, scripts, paths or output', () => {
  const { observationCommand: probe } = load('./lib/agent/project-terminal').createProjectTerminalPort();
  assert.ok(isValidAgentProjectTerminalCommand(probe));
  const read = (command, stdout, extra) => projectTerminalDiagnostics({ command, stdout, stderr: '', exitCode: 0, outputTruncated: false, ...extra }, probe).observation;
  const manifest = JSON.stringify({ scripts: { test: 'private value', 'private-name': 'bad', lint: 42, build: 'sensitive' } });
  assert.deepEqual(read('cat package.json', manifest), { scripts: ['test', 'build'] });
  assert.deepEqual(read(probe, JSON.stringify({ scripts: ['test', 'private'], markers: ['src', '.env', 'secret.key'] })), { markers: ['src'], scripts: ['test'] });
  assert.deepEqual(read('Get-ChildItem -Name', 'other\r\npackage-lock.json\r\n.env\r\n'), { markers: ['package-lock.json'] });
  assert.deepEqual(read('node --version', 'v26.13.0\n'), { version: '26.13.0' });
  assert.deepEqual(read('npm test', '# tests 3\n# pass 2\n# fail 0\n'), { tests: { total: 3, passed: 2, failed: 0 } });
  for (const extra of [{ outputTruncated: true }, { timedOut: true }, { cancelled: true }, { exitCode: 1 }]) assert.equal(read('cat package.json', manifest, extra), undefined);
  assert.equal(read('node --version', 'v26.13.0\nuntrusted'), undefined);
  assert.equal(read('echo package.json', manifest), undefined);
  assert.equal(read('npm test', '# tests 1\n# pass 2\n# fail 0'), undefined);
});

test('project terminal keeps full output in local receipts and sends only structured diagnostics to the Agent', () => {
  const result = projectTerminalDiagnostics({
    exitCode: 0,
    outputTruncated: false,
    stdout: 'README contents\nAPI_KEY=fixture-private-token\nconst answer = 42;\n',
    stderr: 'C:\\private\\project\\src\\main.ts\n',
  });
  assert.deepEqual(result, {
    exitCode: 0, outputTruncated: false, categories: [], typeScriptCodes: [], failureDetails: [],
  });
  assert.equal('observedOutput' in result, false);
  assert.doesNotMatch(JSON.stringify(result), /README contents|const answer|fixture-private-token|API_KEY=|private\\project/u);

  const large = projectTerminalDiagnostics({
    exitCode: 0,
    outputTruncated: false,
    stdout: 'x'.repeat(5_000),
    stderr: '',
  });
  assert.equal(large.outputTruncated, false, 'output limits are reported from the actual command receipt, not a model preview');
  assert.equal('observedOutput' in large, false);
});

test('project terminal summarizes TAP and runtime failures while redacting stack paths and secret values', () => {
  const result = projectTerminalDiagnostics({
    exitCode: 1,
    outputTruncated: false,
    stdout: 'not ok 2 - writes the project artifact\n# fail 1\n',
    stderr: 'AssertionError [ERR_ASSERTION]: expected "sk-12345678901234567890abcdef"\n    at TestContext.<anonymous> (C:\\Users\\wc103\\private-project\\fixture.test.mjs:41:17)',
  });

  assert.deepEqual(result.categories, ['test_failure', 'assertion_failure']);
  assert.deepEqual(result.failureDetails, [
    '测试失败 #2：writes the project artifact',
    '测试失败数：1',
    '运行时错误：AssertionError（ERR_ASSERTION）',
    '代码位置：第 41 行，第 17 列',
  ]);
  assert.equal(result.failureKind, 'test_failure');
  assert.match(result.recoveryHint, /失败测试/u);
  assert.doesNotMatch(JSON.stringify(result), /private-project|sk-1234567890|fixture\\.test\\.mjs/u);

  const specReporter = projectTerminalDiagnostics({
    exitCode: 1,
    outputTruncated: false,
    stdout: '✖ renders a missing value (0.3ms)\n',
    stderr: '',
  });
  assert.ok(specReporter.categories.includes('test_failure'));
  assert.deepEqual(specReporter.failureDetails, ['测试失败：renders a missing value']);
});

test('project terminal sends bounded compiler diagnostics to the model without exposing source paths or credential values', () => {
  const result = projectTerminalDiagnostics({
    exitCode: 2,
    outputTruncated: true,
    stdout: '',
    stderr: String.raw`C:\Users\wc103\private-project\source.ts(12,4): error TS2322: Type 'string' is not assignable to type 'number'.
C:\Users\wc103\private-project\secret.ts(4,2): error TS2345: Type '"sk-12345678901234567890abcdef"' is not assignable to type 'string'.
npm error code ELIFECYCLE`,
  });
  assert.equal(result.exitCode, 2);
  assert.equal(result.outputTruncated, true);
  assert.deepEqual(result.typeScriptCodes, ['TS2322', 'TS2345']);
  assert.deepEqual(result.failureDetails, [
    'TypeScript TS2322（第 12 行，第 4 列）：Type \'string\' is not assignable to type \'number\'.',
    '包管理器错误码：ELIFECYCLE',
  ]);
  assert.equal(result.failureKind, 'type_error');
  assert.match(result.recoveryHint, /类型定义/u);
  assert.doesNotMatch(JSON.stringify(result), /private-project|sk-1234567890/u);

  const policyBlocked = projectTerminalDiagnostics({
    exitCode: 1, outputTruncated: false, stdout: '',
    stderr: '<S S="Error">npm.ps1 cannot be loaded because running scripts is disabled. PSSecurityException UnauthorizedAccess</S>',
  });
  assert.deepEqual(policyBlocked.categories, ['execution_policy_blocked']);
  assert.deepEqual(policyBlocked.failureDetails, [
    'PowerShell 执行策略阻止了 .ps1 入口；改用同一工具的 .cmd/.exe 入口（如 npm.cmd），不要修改系统执行策略。',
  ]);
  assert.equal(policyBlocked.failureKind, 'permission_failure');

  const missingPackage = projectTerminalDiagnostics({
    exitCode: 1, outputTruncated: false, stdout: "Error [ERR_MODULE_NOT_FOUND]: Cannot find package 'example' imported from app.mjs", stderr: '',
  });
  assert.ok(missingPackage.categories.includes('missing_module'));
  assert.equal(missingPackage.failureKind, 'missing_dependency');
  const missingPythonModule = projectTerminalDiagnostics({
    exitCode: 1, outputTruncated: false, stdout: "ModuleNotFoundError: No module named 'example'", stderr: '',
  });
  assert.ok(missingPythonModule.categories.includes('missing_module'));
  assert.equal(missingPythonModule.failureKind, 'missing_dependency');

  const missingExecutable = projectTerminalDiagnostics({
    exitCode: 1, outputTruncated: false, stdout: '', stderr: 'gh: command not found',
  });
  assert.equal(missingExecutable.failureKind, 'missing_executable');

  const syntax = projectTerminalDiagnostics({
    exitCode: 1, outputTruncated: false, stdout: 'SyntaxError: Unexpected token }', stderr: '',
  });
  assert.equal(syntax.failureKind, 'syntax_error');

  const projectScoped = projectTerminalDiagnostics({
    directory: '/workspace/demo', exitCode: 1, outputTruncated: false, stdout: '',
    stderr: '/workspace/demo/src/app.ts(4,2): error TS2322: Type \'string\' is not assignable to type \'number\'.\n    at run (/workspace/demo/src/app.ts:4:2)',
  });
  assert.match(projectScoped.failureDetails[0], /文件 src\/app\.ts/u);
  assert.match(projectScoped.failureDetails.at(-1), /文件 src\/app\.ts/u);
  assert.deepEqual(projectScoped.repairTargets, [{ path: 'src/app.ts', line: 4, column: 2 }]);
  assert.doesNotMatch(JSON.stringify(projectScoped), /workspace\/demo/u);
});
