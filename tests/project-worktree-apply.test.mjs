import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createTsRequire } from './ts-require.mjs';

const load = createTsRequire(process.cwd());
const { executeProjectWorktreeApplyCapability } = load('./packages/tool-runtime/project-worktree-apply-capability');
const { projectWorktreeInfrastructure } = load('./lib/agent/project-worktree-infrastructure');

function git(directory, ...args) {
  return execFileSync('git', args, { cwd: directory, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
}

function readText(file) {
  return readFileSync(file, 'utf8').replace(/\r\n/gu, '\n');
}

function setupWorktree(t, runId) {
  const root = mkdtempSync(path.join(os.tmpdir(), 'sanmao-worktree-apply-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  writeFileSync(path.join(root, 'index.js'), 'export const value = 1;\n');
  writeFileSync(path.join(root, 'remove.txt'), 'remove me\n');
  git(root, 'init', '--quiet');
  git(root, 'config', 'user.name', 'SANMAO Test');
  git(root, 'config', 'user.email', 'sanmao-test@example.invalid');
  git(root, 'add', '--', 'index.js', 'remove.txt');
  git(root, 'commit', '--quiet', '-m', 'fixture');
  const reservation = projectWorktreeInfrastructure.reserve(runId, root);
  assert.ok(reservation);
  git(root, 'worktree', 'add', '--quiet', '-b', reservation.branch, reservation.targetDirectory);
  return { root, reservation, identity: {
    relativePath: reservation.relativePath,
    branch: reservation.branch,
    baseCommit: git(root, 'rev-parse', 'HEAD').trim(),
  } };
}

function terminal(root) {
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
  };
}

function apply(root, runId, identity, onStep) {
  return executeProjectWorktreeApplyCapability({
    call: { id: 'apply-worktree-test', function: { name: 'project_worktree_apply', arguments: '{}' } },
    signal: new AbortController().signal,
    port: terminal(root),
    directory: root,
    runId,
    worktree: projectWorktreeInfrastructure,
    identity,
    onStep,
  });
}

test('applies added, modified, and deleted worktree files, records Git steps, and recognizes a safe retry', async (t) => {
  const runId = 'agent-run-apply-success';
  const { root, reservation, identity } = setupWorktree(t, runId);
  writeFileSync(path.join(reservation.targetDirectory, 'index.js'), 'export const value = 2;\n');
  mkdirSync(path.join(reservation.targetDirectory, 'src'));
  writeFileSync(path.join(reservation.targetDirectory, 'src', 'tool.js'), 'export const tool = true;\n');
  rmSync(path.join(reservation.targetDirectory, 'remove.txt'));
  const steps = [];

  const first = await apply(root, runId, identity, (step) => steps.push(step));
  assert.equal(first.result.ok, true, JSON.stringify(first.result));
  assert.equal(first.result.applied, true);
  assert.equal(first.result.changedFiles, 3);
  assert.equal(first.result.added, 1);
  assert.equal(first.result.modified, 1);
  assert.equal(first.result.deleted, 1);
  assert.equal(readText(path.join(root, 'index.js')), 'export const value = 2;\n');
  assert.equal(readText(path.join(root, 'src', 'tool.js')), 'export const tool = true;\n');
  assert.equal(existsSync(path.join(root, 'remove.txt')), false);
  assert.ok(steps.some((step) => step.executable === 'git' && step.args[0] === 'apply' && step.state === 'succeeded'));

  const retry = await apply(root, runId, identity);
  assert.equal(retry.result.ok, true, JSON.stringify(retry.result));
  assert.equal(retry.result.applied, false);
  assert.equal(retry.result.alreadyApplied, true);
  assert.equal(readText(path.join(root, 'index.js')), 'export const value = 2;\n');
});

test('refuses a conflicting project change and preserves both the project and worktree contents', async (t) => {
  const runId = 'agent-run-apply-conflict';
  const { root, reservation, identity } = setupWorktree(t, runId);
  writeFileSync(path.join(reservation.targetDirectory, 'index.js'), 'export const value = 2;\n');
  writeFileSync(path.join(root, 'index.js'), 'export const value = 99;\n');

  const result = await apply(root, runId, identity);
  assert.equal(result.result.ok, false);
  assert.equal(result.result.errorCode, 'PROJECT_WORKTREE_APPLY_CONFLICT');
  assert.equal(readText(path.join(root, 'index.js')), 'export const value = 99;\n');
  assert.equal(readText(path.join(reservation.targetDirectory, 'index.js')), 'export const value = 2;\n');
});

test('rejects a worktree identity reserved for a different AgentRun before invoking Git', async (t) => {
  const runId = 'agent-run-apply-owner';
  const { root, reservation, identity } = setupWorktree(t, runId);
  let stepCount = 0;

  const result = await apply(root, 'agent-run-someone-else', identity, () => { stepCount += 1; });
  assert.equal(result.result.ok, false);
  assert.equal(result.result.errorCode, 'PROJECT_WORKTREE_IDENTITY_MISMATCH');
  assert.equal(stepCount, 0);
  assert.equal(readText(path.join(root, 'index.js')), 'export const value = 1;\n');
  assert.equal(existsSync(path.join(reservation.targetDirectory, 'index.js')), true);
});
