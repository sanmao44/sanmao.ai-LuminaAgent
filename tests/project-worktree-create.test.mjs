import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createTsRequire } from './ts-require.mjs';

const load = createTsRequire(process.cwd());
const { executeProjectWorktreeCreateCapability } = load('./packages/tool-runtime/project-worktree-create-capability');
const { createToolExecutionAdapter } = load('./packages/tool-runtime/adapter');
const { projectWorktreeInfrastructure } = load('./lib/agent/project-worktree-infrastructure');
const { projectTerminalTool } = load('./lib/tools/terminal');

function git(directory, ...args) {
  return execFileSync('git', args, { cwd: directory, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
}

function setupRepo(t) {
  const root = mkdtempSync(path.join(os.tmpdir(), 'sanmao-worktree-create-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  writeFileSync(path.join(root, 'index.js'), 'export const value = 1;\n');
  git(root, 'init', '--quiet');
  git(root, 'config', 'user.name', 'SANMAO Test');
  git(root, 'config', 'user.email', 'sanmao-test@example.invalid');
  git(root, 'add', '--', 'index.js');
  git(root, 'commit', '--quiet', '-m', 'fixture');
  return root;
}

function terminal(root, calls) {
  return {
    listAuthorizedRoots: () => [root],
    validateDirectory: (directory, roots) => {
      const resolved = path.resolve(directory);
      const relative = path.relative(root, resolved);
      const contained = relative === '' || (!path.isAbsolute(relative) && relative !== '..' && !relative.startsWith(`..${path.sep}`));
      return roots.includes(root) && contained && existsSync(resolved)
        ? { ok: true, directory: resolved }
        : { ok: false, directory: resolved };
    },
    snapshotWorkspace: async (directory) => ({
      version: 1,
      directoryKey: createHash('sha256').update(path.resolve(directory)).digest('hex'),
      complete: true,
      files: [],
    }),
    run: async (request, options) => {
      calls.push({ request, options });
      if (!request.command.startsWith('git ')) {
        return { ...request, exitCode: 0, stdout: 'fixture command ran', stderr: '', durationMs: 1, timedOut: false, cancelled: false, outputTruncated: false };
      }
      const args = request.command.trim().split(/\s+/u).slice(1);
      try {
        const stdout = execFileSync('git', args, { cwd: request.directory, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
        return { ...request, exitCode: 0, stdout, stderr: '', durationMs: 1, timedOut: false, cancelled: false, outputTruncated: false };
      } catch (error) {
        const failure = error && typeof error === 'object' ? error : {};
        return {
          ...request,
          exitCode: typeof failure.status === 'number' ? failure.status : 1,
          stdout: String(failure.stdout || ''),
          stderr: String(failure.stderr || ''),
          durationMs: 1,
          timedOut: false,
          cancelled: false,
          outputTruncated: false,
        };
      }
    },
  };
}

function call() {
  return { id: 'worktree-create-test', function: { name: 'project_worktree_create', arguments: '{}' } };
}

test('creates a real AgentRun worktree, verifies it, and reuses it idempotently', async (t) => {
  const root = setupRepo(t);
  const calls = [];
  const result = await executeProjectWorktreeCreateCapability({
    call: call(),
    signal: new AbortController().signal,
    port: terminal(root, calls),
    directory: root,
    runId: 'agent-run-worktree-test',
    worktree: projectWorktreeInfrastructure,
  });

  assert.equal(result.result.ok, true);
  assert.equal(result.result.created, true);
  assert.match(result.result.relativePath, /^\.sanmao-agent-worktrees\/agent-/u);
  assert.match(result.result.branch, /^sanmao\/agent-/u);
  assert.equal(realpathSync(path.resolve(root, result.result.relativePath)), realpathSync(result.workingDirectory));
  assert.equal(realpathSync(git(result.workingDirectory, 'rev-parse', '--show-toplevel').trim()), realpathSync(result.workingDirectory));
  assert.match(git(root, 'worktree', 'list', '--porcelain', '-z'), new RegExp(result.result.branch));
  assert.equal(result.message.content.includes(root), false, 'tool response only contains the project-relative path');
  assert.deepEqual(calls.map(({ options }) => options.readOnly), [true, true, false, true, true]);

  const retry = await executeProjectWorktreeCreateCapability({
    call: { ...call(), id: 'worktree-create-retry' },
    signal: new AbortController().signal,
    port: terminal(root, calls),
    directory: root,
    runId: 'agent-run-worktree-test',
    worktree: projectWorktreeInfrastructure,
  });
  assert.equal(retry.result.ok, true);
  assert.equal(retry.result.created, false);
  assert.equal(retry.workingDirectory, result.workingDirectory);
  assert.equal(calls.filter(({ request }) => request.command.includes('worktree add')).length, 1);

  const resumed = await executeProjectWorktreeCreateCapability({
    call: { ...call(), id: 'worktree-resume-existing' },
    signal: new AbortController().signal,
    port: terminal(root, calls),
    directory: root,
    runId: 'agent-run-worktree-test',
    worktree: projectWorktreeInfrastructure,
    existingOnly: true,
    expectedIdentity: result.worktreeIdentity,
  });
  assert.equal(resumed.result.ok, true);
  assert.equal(resumed.workingDirectory, result.workingDirectory);
  assert.deepEqual(resumed.worktreeIdentity, result.worktreeIdentity);
  assert.equal(calls.filter(({ request }) => request.command.includes('worktree add')).length, 1);
});

test('resumed terminal commands are routed to the verified original worktree', async (t) => {
  const root = setupRepo(t);
  const calls = [];
  const projectTerminal = terminal(root, calls);
  const created = await executeProjectWorktreeCreateCapability({
    call: call(), signal: new AbortController().signal, port: projectTerminal, directory: root,
    runId: 'agent-run-adapter-resume', worktree: projectWorktreeInfrastructure,
  });
  assert.equal(created.result.ok, true);
  const state = {
    generatedFiles: [], mcpToolCallCount: 0, mcpTurnBudget: 0, usedMcpTools: [], browserUses: [],
    browserRecoveryNeeded: false, generated: [], browserDownloadCount: 0, stalledMcpReason: '',
    batchItems: [], generations: [], recentPageText: '', skillToolCalls: 0, skillInstalls: 0,
    generatedArtifactCount: 0, usedSkills: [],
  };
  const execute = createToolExecutionAdapter({
    state,
    toolExecutionKind: () => 'command',
    mcpTools: [],
    reportToolProgress: () => {},
    agentToolProgress: () => null,
    requestController: new AbortController(),
    normalizeGeneratedFile: () => null,
    skillContext: {},
    skillInstaller: { kind: 'agent', name: 'test', detail: 'test' },
    parseToolArguments: (raw) => JSON.parse(raw || '{}'),
    mcpPorts: {}, imagePorts: {}, artifactInfrastructure: {},
    validateCanvasPatch: () => ({ ok: true }),
    agentRunId: 'agent-run-adapter-resume',
    executionPublicState: { settings: {} },
    projectTerminal,
    projectWorktree: projectWorktreeInfrastructure,
    projectWorktreeResumeRequired: true,
    projectWorktreeResumeDirectory: created.workingDirectory,
    projectWorktreeResumeIdentity: created.worktreeIdentity,
    projectTerminalDirectory: root,
  });
  const callToResume = { id: 'terminal-after-restart', function: { name: projectTerminalTool.name, arguments: JSON.stringify({ command: 'node --version' }) } };
  const policy = { allowed: true, reason: '', name: projectTerminalTool.name, source: 'native', permissions: projectTerminalTool.permissions, tool: projectTerminalTool };
  const output = await execute({ call: callToResume, policy, args: { command: 'node --version' } });
  assert.equal(JSON.parse(output.results[0].content).ok, true);
  assert.equal(calls.at(-1).request.directory, created.workingDirectory);
  assert.notEqual(calls.at(-1).request.directory, root);
});

test('resume refuses a missing worktree without creating or falling back to the main worktree', async (t) => {
  const root = setupRepo(t);
  const calls = [];
  const runId = 'agent-run-missing-resume';
  const reservation = projectWorktreeInfrastructure.reserve(runId, root);
  const result = await executeProjectWorktreeCreateCapability({
    call: { ...call(), id: 'worktree-resume-missing' },
    signal: new AbortController().signal,
    port: terminal(root, calls),
    directory: root,
    runId,
    worktree: projectWorktreeInfrastructure,
    existingOnly: true,
    expectedIdentity: {
      relativePath: reservation.relativePath,
      branch: reservation.branch,
      baseCommit: git(root, 'rev-parse', 'HEAD').trim(),
    },
  });
  assert.equal(result.result.ok, false);
  assert.equal(result.result.errorCode, 'PROJECT_WORKTREE_RESUME_MISSING');
  assert.equal(calls.some(({ request }) => request.command.includes('worktree add')), false);
});

test('rejects an unsafe saved base commit before interpolating a Git verification command', async (t) => {
  const root = setupRepo(t);
  const calls = [];
  const result = await executeProjectWorktreeCreateCapability({
    call: call(), signal: new AbortController().signal, port: terminal(root, calls), directory: root,
    runId: 'agent-run-unsafe-resume', worktree: projectWorktreeInfrastructure, existingOnly: true,
    expectedIdentity: {
      relativePath: '.sanmao-agent-worktrees/agent-0123456789abcdef0123',
      branch: 'sanmao/agent-0123456789abcdef0123', baseCommit: 'a'.repeat(12) + '; whoami',
    },
  });
  assert.equal(result.result.ok, false);
  assert.equal(result.result.errorCode, 'PROJECT_WORKTREE_IDENTITY_INVALID');
  assert.equal(calls.length, 0);
});

test('refuses stale project authorization without running Git', async () => {
  let runs = 0;
  const result = await executeProjectWorktreeCreateCapability({
    call: call(),
    signal: new AbortController().signal,
    directory: path.join(os.tmpdir(), 'revoked-worktree-project'),
    runId: 'agent-run-revoked',
    worktree: projectWorktreeInfrastructure,
    port: {
      listAuthorizedRoots: () => [],
      validateDirectory: (directory) => ({ ok: false, directory }),
      run: async () => { runs += 1; throw new Error('must not run'); },
    },
  });
  assert.equal(result.result.ok, false);
  assert.equal(result.result.errorCode, 'PROJECT_PATH_REJECTED');
  assert.equal(runs, 0);
});

test('refuses a worktree target whose existing parent is a symlink without running Git', async (t) => {
  const root = setupRepo(t);
  const outside = mkdtempSync(path.join(os.tmpdir(), 'sanmao-worktree-outside-'));
  t.after(() => rmSync(outside, { recursive: true, force: true }));
  mkdirSync(path.join(root, '.sanmao-agent-worktrees'));
  symlinkSync(outside, path.join(root, '.sanmao-agent-worktrees', 'agent-parent-link'), process.platform === 'win32' ? 'junction' : 'dir');
  const calls = [];
  const worktree = {
    ...projectWorktreeInfrastructure,
    reserve: () => ({ relativePath: '.sanmao-agent-worktrees/agent-parent-link/agent-child', branch: 'sanmao/agent-fixture', targetDirectory: path.join(root, '.sanmao-agent-worktrees', 'agent-parent-link', 'agent-child') }),
  };
  const result = await executeProjectWorktreeCreateCapability({
    call: call(), signal: new AbortController().signal, port: terminal(root, calls), directory: root,
    runId: 'agent-run-symlink-target', worktree,
  });
  assert.equal(result.result.ok, false);
  assert.equal(result.result.errorCode, 'PROJECT_WORKTREE_TARGET_PATH_INVALID');
  assert.equal(calls.length, 0);
  assert.equal(git(root, 'worktree', 'list', '--porcelain', '-z').includes('agent-child'), false);
});

test('refuses a non-directory file in the existing worktree target path without running Git', async (t) => {
  const root = setupRepo(t);
  mkdirSync(path.join(root, '.sanmao-agent-worktrees'));
  writeFileSync(path.join(root, '.sanmao-agent-worktrees', 'agent-parent-file'), 'owned file');
  const calls = [];
  const worktree = {
    ...projectWorktreeInfrastructure,
    reserve: () => ({ relativePath: '.sanmao-agent-worktrees/agent-parent-file/agent-child', branch: 'sanmao/agent-fixture', targetDirectory: path.join(root, '.sanmao-agent-worktrees', 'agent-parent-file', 'agent-child') }),
  };
  const result = await executeProjectWorktreeCreateCapability({
    call: call(), signal: new AbortController().signal, port: terminal(root, calls), directory: root,
    runId: 'agent-run-file-target', worktree,
  });
  assert.equal(result.result.ok, false);
  assert.equal(result.result.errorCode, 'PROJECT_WORKTREE_TARGET_PATH_INVALID');
  assert.equal(calls.length, 0);
  assert.equal(readFileSync(path.join(root, '.sanmao-agent-worktrees', 'agent-parent-file'), 'utf8'), 'owned file');
});

test('refuses an incomplete Git inventory before the mutating create command', async (t) => {
  const directory = mkdtempSync(path.join(os.tmpdir(), 'truncated-worktree-project-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const commands = [];
  const result = await executeProjectWorktreeCreateCapability({
    call: call(),
    signal: new AbortController().signal,
    directory,
    runId: 'agent-run-truncated',
    worktree: projectWorktreeInfrastructure,
    port: {
      listAuthorizedRoots: () => [directory],
      validateDirectory: (value) => ({ ok: true, directory: value }),
      run: async (request) => {
        commands.push(request.command);
        return {
          ...request,
          exitCode: 0,
          stdout: request.command.includes('rev-parse --show-toplevel') ? directory + '\n' : 'worktree truncated',
          stderr: '',
          durationMs: 1,
          timedOut: false,
          cancelled: false,
          outputTruncated: request.command.includes('worktree list'),
        };
      },
    },
  });
  assert.equal(result.result.ok, false);
  assert.equal(result.result.errorCode, 'PROJECT_WORKTREE_LIST_FAILED');
  assert.equal(commands.some((command) => command.includes('worktree add')), false);
});
