import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm } from 'node:fs/promises';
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
test('project terminal returns bounded sanitized output so the Agent can base later steps on actual receipts', () => {
  const result = projectTerminalDiagnostics({
    exitCode: 0,
    outputTruncated: false,
    stdout: 'README contents\nAPI_KEY=fixture-private-token\nconst answer = 42;\n',
    stderr: 'C:\\private\\project\\src\\main.ts\n',
  });
  assert.equal(result.observedOutput.stdout.includes('README contents'), true);
  assert.equal(result.observedOutput.stdout.includes('const answer = 42;'), true);
  assert.match(result.observedOutput.stdout, /敏感行已隐藏/u);
  assert.equal(result.observedOutput.redactedLineCount, 1);
  assert.doesNotMatch(JSON.stringify(result), /fixture-private-token|API_KEY=|private\\project/u);

  const large = projectTerminalDiagnostics({
    exitCode: 0,
    outputTruncated: false,
    stdout: 'x'.repeat(5_000),
    stderr: '',
  });
  assert.equal(large.observedOutput.truncated, true);
  assert.equal(large.outputTruncated, true);
  assert.ok(large.observedOutput.stdout.length < 4_100);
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
  assert.doesNotMatch(JSON.stringify(result), /private-project|sk-1234567890/u);

  const policyBlocked = projectTerminalDiagnostics({
    exitCode: 1, outputTruncated: false, stdout: '',
    stderr: '<S S="Error">npm.ps1 cannot be loaded because running scripts is disabled. PSSecurityException UnauthorizedAccess</S>',
  });
  assert.deepEqual(policyBlocked.categories, ['execution_policy_blocked']);
  assert.deepEqual(policyBlocked.failureDetails, [
    'PowerShell 执行策略阻止了 .ps1 入口；改用同一工具的 .cmd/.exe 入口（如 npm.cmd），不要修改系统执行策略。',
  ]);
});
