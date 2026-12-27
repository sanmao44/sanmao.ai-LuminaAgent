import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { existsSync, lstatSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createTsRequire } from './ts-require.mjs';

const load = createTsRequire(process.cwd());
const { createProjectWorktreeManagementPort, createProjectWorktreePort } = load('./lib/agent/project-worktree');
const { isValidAgentProjectTerminalCommand } = load('./packages/contracts/project-terminal');
const { executeProjectWorktreeCapability } = load('./packages/tool-runtime/project-worktree-capability');

function native(command, args, cwd) {
  const result = spawnSync(command, args, { cwd, encoding: 'utf8', windowsHide: true });
  if (result.error) throw result.error;
  return { status: result.status, stdout: result.stdout || '', stderr: result.stderr || '' };
}

function git(directory, ...args) {
  const result = native('git', ['-C', directory, ...args], directory);
  assert.equal(result.status, 0, result.stderr || result.stdout || `git ${args.join(' ')}`);
  return result.stdout.trim();
}

function terminalFor(directory) {
  return {
    listAuthorizedRoots: () => [directory],
    validateDirectory(candidate, roots) {
      const resolved = path.resolve(candidate);
      return roots.some((root) => path.resolve(root) === resolved)
        ? { ok: true, directory: resolved }
        : { ok: false, reason: 'outside test root' };
    },
    async run(input) {
      assert.equal(isValidAgentProjectTerminalCommand(input.command), true, input.command);
      const command = process.platform === 'win32' ? 'powershell.exe' : '/bin/sh';
      const args = process.platform === 'win32'
        ? ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', `${input.command}; exit $LASTEXITCODE`]
        : ['-lc', input.command];
      const result = native(command, args, input.directory);
      return {
        command: input.command,
        directory: input.directory,
        exitCode: result.status,
        stdout: result.stdout,
        stderr: result.stderr,
        durationMs: 1,
        timedOut: false,
        cancelled: false,
        outputTruncated: false,
        ...(result.status === 0 ? {} : { error: 'test shell command failed' }),
      };
    },
  };
}

async function createProject(t) {
  const parent = mkdtempSync(path.join(os.tmpdir(), 'sanmao-worktree-'));
  const project = path.join(parent, 'project');
  mkdirSync(project);
  t.after(() => rmSync(parent, { recursive: true, force: true }));
  git(project, 'init', '-b', 'main');
  git(project, 'config', 'user.name', 'SANMAO worktree test');
  git(project, 'config', 'user.email', 'worktree-test@example.invalid');
  mkdirSync(path.join(project, 'src'));
  writeFileSync(path.join(project, 'src', 'shared.txt'), 'base\n', 'utf8');
  git(project, 'add', '--', 'src/shared.txt');
  git(project, 'commit', '-m', 'initial');
  return { project, terminal: terminalFor(project), port: createProjectWorktreePort({ terminal: terminalFor(project) }) };
}

function runRequest(port, action, runId, directory, worktreeKey) {
  return port.execute({ action, runId, directory, ...(worktreeKey ? { worktreeKey } : {}), stepId: `${runId}-${action}`, signal: new AbortController().signal });
}

test('worktrees isolate AgentRuns, resume by run id, apply checked patches, and preserve conflicts', async (t) => {
  const { project, port } = await createProject(t);
  const first = await runRequest(port, 'create', 'run-one', project);
  const second = await runRequest(port, 'create', 'run-two', project);
  assert.equal(first.ok, true, first.message);
  assert.equal(second.ok, true, second.message);
  assert.notEqual(first.worktreePath, second.worktreePath);
  assert.equal(git(project, 'status', '--porcelain=v1').trim(), '', 'worktrees stay out of the main worktree status');
  assert.equal(git(project, 'worktree', 'list', '--porcelain').split('worktree ').length - 1, 3);

  const firstPath = path.join(project, first.worktreePath);
  const secondPath = path.join(project, second.worktreePath);
  writeFileSync(path.join(firstPath, 'src', 'shared.txt'), 'first run\n', 'utf8');
  writeFileSync(path.join(secondPath, 'src', 'shared.txt'), 'second run\n', 'utf8');
  assert.equal(readFileSync(path.join(project, 'src', 'shared.txt'), 'utf8'), 'base\n');

  const inspected = await runRequest(port, 'inspect', 'run-one', project);
  assert.equal(inspected.ok, true, inspected.message);
  assert.match(inspected.status, /shared\.txt/u);
  assert.match(inspected.diffStat, /1 file changed/u);

  const applied = await runRequest(port, 'apply', 'run-one', project);
  assert.equal(applied.ok, true, applied.message);
  assert.equal(applied.applied, true);
  assert.equal(readFileSync(path.join(project, 'src', 'shared.txt'), 'utf8').replaceAll('\r\n', '\n'), 'first run\n');
  assert.equal(lstatSync(firstPath).isDirectory(), true, 'successful apply keeps the isolated worktree for recovery');

  const conflict = await runRequest(port, 'apply', 'run-two', project);
  assert.equal(conflict.ok, false);
  assert.equal(conflict.errorCode, 'PROJECT_WORKTREE_APPLY_CONFLICT');
  assert.equal(readFileSync(path.join(project, 'src', 'shared.txt'), 'utf8').replaceAll('\r\n', '\n'), 'first run\n', 'conflict check does not alter the main worktree');
  assert.equal(lstatSync(secondPath).isDirectory(), true, 'conflicting worktree is preserved');

  const resumed = await runRequest(port, 'create', 'run-one', project);
  assert.equal(resumed.ok, true, resumed.message);
  assert.equal(resumed.reused, true);
  const dirtyMain = await runRequest(port, 'create', 'run-three', project);
  assert.equal(dirtyMain.ok, false);
  assert.equal(dirtyMain.errorCode, 'PROJECT_WORKTREE_MAIN_DIRTY');
  const thirdKey = createHash('sha256').update('run-three').digest('hex').slice(0, 24);
  assert.equal(existsSync(path.join(project, '.sanmao-agent', 'worktrees', `run-${thirdKey}`)), false);
});

test('worktree actions reject a project path outside the selected authorized root before running Git', async () => {
  let commandCount = 0;
  const root = path.resolve(os.tmpdir());
  const terminal = {
    listAuthorizedRoots: () => [root],
    validateDirectory: () => ({ ok: false, reason: 'not authorized' }),
    async run() { commandCount += 1; throw new Error('must not run'); },
  };
  const port = createProjectWorktreePort({ terminal });
  const result = await runRequest(port, 'create', 'unauthorized-run', path.join(root, 'outside'));
  assert.equal(result.ok, false);
  assert.equal(result.errorCode, 'PROJECT_PATH_REJECTED');
  assert.equal(commandCount, 0);
});

test('worktree manager lists only verified SANMAO worktrees and reports status without file names', async (t) => {
  const { project, terminal, port } = await createProject(t);
  const clean = await runRequest(port, 'create', 'manager-clean', project);
  const dirty = await runRequest(port, 'create', 'manager-dirty', project);
  assert.equal(clean.ok && dirty.ok, true);
  writeFileSync(path.join(project, dirty.worktreePath, 'src', 'shared.txt'), 'pending change\n', 'utf8');
  writeFileSync(path.join(project, dirty.worktreePath, 'src', 'new.txt'), 'new file contents stay out of the preview\n', 'utf8');

  const manager = createProjectWorktreeManagementPort({ terminal });
  const diff = await manager.readDiff({ directory: project, worktreeKey: dirty.worktreeKey, signal: new AbortController().signal });
  assert.equal(diff.ok, true, diff.message);
  assert.match(diff.diff, /pending change/u);
  assert.equal(diff.untrackedCount, 1);
  assert.doesNotMatch(diff.diff, /new file contents|new\.txt/u);
  const result = await manager.list({ directory: project, signal: new AbortController().signal });

  assert.equal(result.ok, true, result.message);
  assert.equal(result.truncated, false);
  assert.equal(result.worktrees.length, 2);
  assert.equal(result.worktrees.find((item) => item.key === clean.worktreeKey)?.clean, true);
  assert.equal(result.worktrees.find((item) => item.key === clean.worktreeKey)?.changedCount, 0);
  assert.equal(result.worktrees.find((item) => item.key === dirty.worktreeKey)?.clean, false);
  assert.equal(result.worktrees.find((item) => item.key === dirty.worktreeKey)?.changedCount, 2);
  assert.doesNotMatch(JSON.stringify(result), /shared\.txt|pending change/u);
});

test('cleanup removes only a clean exact managed worktree and retains its branch', async (t) => {
  const { project, port, terminal } = await createProject(t);
  const created = await runRequest(port, 'create', 'cleanable-run', project);
  assert.equal(created.ok, true, created.message);

  const removed = await runRequest(port, 'cleanup', 'cleanup-request-run', project, created.worktreeKey);

  assert.equal(removed.ok, true, removed.message);
  assert.equal(removed.branchRetained, true);
  assert.equal(existsSync(path.join(project, created.worktreePath)), false);
  assert.equal(git(project, 'branch', '--list', created.branch).trim(), created.branch);
  const listed = await createProjectWorktreeManagementPort({ terminal }).list({ directory: project });
  assert.deepEqual(listed.worktrees, []);
});

test('cleanup refuses ignored worktree files so normal Git removal cannot erase them', async (t) => {
  const { project, port, terminal } = await createProject(t);
  writeFileSync(path.join(project, '.gitignore'), 'ignored-local/\n', 'utf8');
  git(project, 'add', '--', '.gitignore');
  git(project, 'commit', '-m', 'ignore local worktree files');
  const created = await runRequest(port, 'create', 'ignored-cleanup-run', project);
  assert.equal(created.ok, true, created.message);
  const ignoredDirectory = path.join(project, created.worktreePath, 'ignored-local');
  mkdirSync(ignoredDirectory);
  const protectedFile = path.join(ignoredDirectory, 'local.txt');
  writeFileSync(protectedFile, 'keep this file\n', 'utf8');

  const listed = await createProjectWorktreeManagementPort({ terminal }).list({ directory: project });
  const cleanup = await runRequest(port, 'cleanup', 'cleanup-request-run', project, created.worktreeKey);

  assert.equal(listed.worktrees.find((item) => item.key === created.worktreeKey)?.clean, false);
  assert.equal(cleanup.ok, false);
  assert.equal(cleanup.errorCode, 'PROJECT_WORKTREE_DIRTY');
  assert.equal(readFileSync(protectedFile, 'utf8'), 'keep this file\n');
  assert.equal(existsSync(path.join(project, created.worktreePath)), true);
});

test('cleanup refuses dirty worktrees and invalid keys without deleting project content', async (t) => {
  const { project, port } = await createProject(t);
  const created = await runRequest(port, 'create', 'dirty-cleanup-run', project);
  assert.equal(created.ok, true, created.message);
  const file = path.join(project, created.worktreePath, 'src', 'shared.txt');
  writeFileSync(file, 'user worktree change\n', 'utf8');

  const dirty = await runRequest(port, 'cleanup', 'cleanup-request-run', project, created.worktreeKey);
  const invalid = await runRequest(port, 'cleanup', 'cleanup-request-run', project, '../outside');

  assert.equal(dirty.ok, false);
  assert.equal(dirty.errorCode, 'PROJECT_WORKTREE_DIRTY');
  assert.equal(invalid.ok, false);
  assert.equal(invalid.errorCode, 'INVALID_WORKTREE_KEY');
  assert.equal(existsSync(file), true);
  assert.equal(git(project, 'worktree', 'list', '--porcelain').split(/\r?\nworktree /u).length, 2);
});

test('worktree capability requires an explicit well-formed key for cleanup and forwards only the confirmed target', async () => {
  const calls = [];
  const base = {
    call: { id: 'tool-call' },
    signal: new AbortController().signal,
    directory: 'C:/projects/demo',
    runId: 'cleanup-request-run',
    port: { execute: async (request) => { calls.push(request); return { ok: true, action: request.action, message: 'cleaned' }; } },
  };
  const missing = await executeProjectWorktreeCapability({ ...base, args: { action: 'cleanup' } });
  const malformed = await executeProjectWorktreeCapability({ ...base, args: { action: 'cleanup', worktreeKey: '../outside' } });
  const validKey = 'b'.repeat(24);
  const valid = await executeProjectWorktreeCapability({ ...base, args: { action: 'cleanup', worktreeKey: validKey } });

  assert.equal(missing.result.errorCode, 'INVALID_WORKTREE_KEY');
  assert.equal(malformed.result.errorCode, 'INVALID_WORKTREE_KEY');
  assert.equal(valid.result.ok, true);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].worktreeKey, validKey);
});
