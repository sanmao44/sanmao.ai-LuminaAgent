import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createTsRequire } from './ts-require.mjs';

const load = createTsRequire(process.cwd());
const { executeProjectWorktreeInventoryCapability } = load('./packages/tool-runtime/project-worktree-inventory-capability');
const { projectWorktreeInventoryTool } = load('./lib/tools/project-worktree-inventory');

function git(directory, ...args) {
  return execFileSync('git', args, { cwd: directory, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
}

function call() {
  return { id: 'worktree-inventory-test', function: { name: 'project_worktree_inventory', arguments: '{}' } };
}

function terminal(root, calls) {
  return {
    listAuthorizedRoots: () => [root],
    validateDirectory: (directory, roots) => roots.includes(directory) ? { ok: true, directory } : { ok: false, directory },
    run: async (request, options) => {
      calls.push({ request, options });
      try {
        const args = request.command.split(/\s+/u).slice(1);
        const stdout = git(request.directory, ...args);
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

async function setupRepo(t) {
  const root = mkdtempSync(path.join(os.tmpdir(), 'sanmao-worktree-inventory-'));
  const outsideWorktree = root + '-external';
  t.after(() => {
    rmSync(root, { recursive: true, force: true });
    rmSync(outsideWorktree, { recursive: true, force: true });
  });
  writeFileSync(path.join(root, 'index.js'), 'export const value = 1;\n');
  git(root, 'init', '--quiet');
  git(root, 'config', 'user.name', 'SANMAO Test');
  git(root, 'config', 'user.email', 'sanmao-test@example.invalid');
  git(root, 'add', '--', 'index.js');
  git(root, 'commit', '--quiet', '-m', 'fixture');
  git(root, 'worktree', 'add', '--quiet', '-b', 'external-feature', outsideWorktree);
  git(root, 'worktree', 'lock', '--reason', `sensitive-reason-${path.basename(root)}`, outsideWorktree);
  return { root, outsideWorktree };
}

test('worktree inventory reads real Git state, keeps steps read-only, and redacts external paths and lock reasons', async (t) => {
  const { root, outsideWorktree } = await setupRepo(t);
  const calls = [];
  const result = await executeProjectWorktreeInventoryCapability({
    call: call(),
    signal: new AbortController().signal,
    port: terminal(root, calls),
    directory: root,
    onStep: () => undefined,
  });

  assert.equal(result.result.ok, true);
  assert.equal(result.result.complete, true);
  const currentBranch = git(root, 'branch', '--show-current').trim();
  assert.deepEqual(result.result.worktrees.map(({ current, branch, locked }) => ({ current, branch, locked })), [
    { current: true, branch: currentBranch, locked: false },
    { current: false, branch: 'external-feature', locked: true },
  ]);
  assert.equal(result.result.worktrees[0].location, '当前项目');
  assert.match(result.result.worktrees[1].location, /项目外 worktree/u);
  assert.equal(result.message.content.includes(root), false);
  assert.equal(result.message.content.includes(outsideWorktree), false);
  assert.equal(result.message.content.includes('sensitive-reason'), false);
  assert.equal(calls.length, 2);
  assert.ok(calls.every(({ request, options }) => request.directory === root && options.readOnly === true));
  assert.match(calls[1].request.command, /worktree list --porcelain -z/u);
  assert.deepEqual(calls.map(({ options }) => options.receipt?.id), [
    'worktree-inventory:worktree-inventory-test:root',
    'worktree-inventory:worktree-inventory-test:list',
  ]);
  assert.equal(projectWorktreeInventoryTool.risk, 'read');
});

test('worktree inventory refuses stale project authorization without starting Git', async () => {
  const directory = path.join(os.tmpdir(), 'unavailable-worktree-project');
  let runs = 0;
  const result = await executeProjectWorktreeInventoryCapability({
    call: call(),
    signal: new AbortController().signal,
    directory,
    port: {
      listAuthorizedRoots: () => [],
      validateDirectory: (value) => ({ ok: false, directory: value }),
      run: async () => { runs += 1; throw new Error('must not run'); },
    },
  });
  assert.equal(result.result.ok, false);
  assert.equal(result.result.errorCode, 'PROJECT_PATH_REJECTED');
  assert.equal(runs, 0);
});

test('worktree inventory marks truncated Git output incomplete instead of claiming a safe cleanup list', async () => {
  const directory = path.join(os.tmpdir(), 'truncated-worktree-project');
  const hash = 'b'.repeat(40);
  const port = {
    listAuthorizedRoots: () => [directory],
    validateDirectory: (value) => ({ ok: true, directory: value }),
    run: async (request) => ({
      ...request,
      exitCode: 0,
      stdout: request.command.includes('rev-parse --show-toplevel')
        ? directory + '\n'
        : `worktree ${directory}\0HEAD ${hash}\0branch refs/heads/main\0\0`,
      stderr: '',
      durationMs: 1,
      timedOut: false,
      cancelled: false,
      outputTruncated: request.command.includes('worktree list'),
    }),
  };
  const result = await executeProjectWorktreeInventoryCapability({
    call: call(), signal: new AbortController().signal, port, directory,
  });
  assert.equal(result.result.ok, true);
  assert.equal(result.result.complete, false);
  assert.equal(result.result.truncated, true);
  assert.match(result.result.message || '', /不能据此回收任何工作区/u);
});
