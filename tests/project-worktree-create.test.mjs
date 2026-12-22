import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { existsSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createTsRequire } from './ts-require.mjs';

const load = createTsRequire(process.cwd());
const { executeProjectWorktreeCreateCapability } = load('./packages/tool-runtime/project-worktree-create-capability');
const require = createRequire(import.meta.url);
const { projectWorktreeInfrastructure } = require('../lib/agent/project-worktree-infrastructure.ts');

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

test('refuses an incomplete Git inventory before the mutating create command', async () => {
  const directory = path.resolve(os.tmpdir(), 'truncated-worktree-project');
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
