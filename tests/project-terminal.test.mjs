import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createTsRequire } from './ts-require.mjs';

const load = createTsRequire(process.cwd());
const { isValidAgentProjectTerminalCommand } = load('./packages/contracts/project-terminal');
const { projectTerminalDiagnostics } = load('./lib/agent/command-step-preview');

 test('project terminal accepts bounded shell text but rejects malformed commands and obvious literal credentials', () => {
  assert.equal(isValidAgentProjectTerminalCommand('npm test'), true);
  assert.equal(isValidAgentProjectTerminalCommand(''), false);
  assert.equal(isValidAgentProjectTerminalCommand('echo hi\u0000'), false);
  assert.equal(isValidAgentProjectTerminalCommand('echo TOKEN=abcd1234secret'), false);
  assert.equal(isValidAgentProjectTerminalCommand(`echo ${'a'.repeat(2_049)}`), false);
  assert.equal(isValidAgentProjectTerminalCommand('echo sk-12345678901234567890abcdef'), false);
});

test('project terminal executes in the authorized project, streams a step, and refuses another directory', async (t) => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'sanmao-terminal-'));
  const project = path.join(root, 'project');
  const sibling = path.join(root, 'sibling');
  await Promise.all([mkdir(project), mkdir(sibling)]);
  t.after(() => rm(root, { recursive: true, force: true }));
  const { createProjectTerminalPort } = load('./lib/agent/project-terminal');
  const port = createProjectTerminalPort({ listAuthorizedRoots: () => [project] });
  assert.equal(port.validateDirectory(project, [project]).ok, true);
  assert.equal(port.validateDirectory(sibling, [project]).ok, false);

  const steps = [];
  const result = await port.run({ directory: project, command: 'node --version' }, {
    receipt: { id: 'terminal-test', onStep: (step) => steps.push(step) },
  });
  assert.equal(result.exitCode, 0, result.error);
  assert.equal(result.timedOut, false);
  assert.ok(result.stdout.trim().startsWith('v'));
  assert.ok(steps.length > 0);
  assert.equal(steps.at(-1).state, 'succeeded');
  assert.equal(steps.at(-1).directory, project);

  const denied = await port.run({ directory: sibling, command: 'node --version' });
  assert.equal(denied.exitCode, null);
  assert.match(denied.error, /授权/);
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
});
