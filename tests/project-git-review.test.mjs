import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createTsRequire } from './ts-require.mjs';

const load = createTsRequire(process.cwd());
const { executeProjectGitReviewCapability } = load('./packages/tool-runtime/project-git-review-capability');
const { projectGitReviewTool } = load('./lib/tools/project-git-review');

function git(directory, ...args) {
  return execFileSync('git', args, { cwd: directory, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
}

function digest(text) {
  return createHash('sha256').update(text).digest('hex');
}

function snapshot(entries) {
  return {
    version: 1,
    directoryKey: 'a'.repeat(64),
    complete: true,
    files: entries.map(([filePath, content]) => ({ path: filePath, digest: digest(content), size: Buffer.byteLength(content) })),
  };
}

function call() {
  return { id: 'git-review-test', function: { name: 'project_git_review', arguments: '{}' } };
}

async function setupRepo(t) {
  const root = mkdtempSync(path.join(os.tmpdir(), 'sanmao-git-review-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(path.join(root, 'src'));
  writeFileSync(path.join(root, 'src', 'app.ts'), "export const app = 'base';\n");
  writeFileSync(path.join(root, 'src', 'unrelated.ts'), "export const unrelated = 'base';\n");
  writeFileSync(path.join(root, '.env'), 'TOKEN=tracked-placeholder\n');
  git(root, 'init', '--quiet');
  git(root, 'config', 'user.name', 'SANMAO Test');
  git(root, 'config', 'user.email', 'sanmao-test@example.invalid');
  git(root, 'add', '--', 'src/app.ts', 'src/unrelated.ts', '.env');
  git(root, 'commit', '--quiet', '-m', 'fixture');
  return root;
}

function terminal(root, currentSnapshot, commands) {
  return {
    listAuthorizedRoots: () => [root],
    validateDirectory: (directory, roots) => roots.includes(directory) ? { ok: true, directory } : { ok: false, directory },
    snapshotWorkspace: async () => currentSnapshot,
    run: async (request, options) => {
      commands.push({ request, options });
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

test('project_git_review is a real read-only project capability and filters this run from earlier changes', async (t) => {
  const root = await setupRepo(t);
  const oldApp = "export const app = 'base';\n";
  const oldUnrelated = "export const unrelated = 'base';\n";
  const preexistingUnrelated = "export const unrelated = 'existing user change';\n";
  const oldEnv = 'TOKEN=tracked-placeholder\n';
  const preexistingEnv = 'TOKEN=older-placeholder\n';
  writeFileSync(path.join(root, 'src', 'unrelated.ts'), preexistingUnrelated);
  writeFileSync(path.join(root, '.env'), preexistingEnv);
  const baseline = snapshot([
    ['src/app.ts', oldApp],
    ['src/unrelated.ts', preexistingUnrelated],
    ['.env', preexistingEnv],
  ]);
  const nextApp = "export const app = 'fixed';\nconst API_TOKEN = 'fixture-token-abcdef123456';\n";
  const newFile = 'export const added = true;\n';
  writeFileSync(path.join(root, 'src', 'app.ts'), nextApp);
  writeFileSync(path.join(root, 'src', 'new.ts'), newFile);
  const current = snapshot([
    ['src/app.ts', nextApp],
    ['src/unrelated.ts', preexistingUnrelated],
    ['.env', preexistingEnv],
    ['src/new.ts', newFile],
  ]);
  const commands = [];
  const result = await executeProjectGitReviewCapability({
    call: call(),
    signal: new AbortController().signal,
    port: terminal(root, current, commands),
    directory: root,
    scope: 'agent-run',
    baseline,
  });

  assert.equal(result.result.ok, true);
  assert.equal(result.result.reviewComplete, false, 'secret-looking diff lines are explicitly marked incomplete');
  assert.deepEqual(result.result.status, [' M src/app.ts', '?? src/new.ts']);
  assert.deepEqual(result.result.untrackedFiles, ['src/new.ts']);
  assert.match(result.result.workingDiff, /src\/app\.ts/u);
  assert.match(result.result.workingDiff, /\[敏感行已隐藏\]/u);
  assert.doesNotMatch(result.result.workingDiff, /fixture-token-abcdef123456/u);
  assert.doesNotMatch(result.result.workingDiff, /unrelated/u, 'pre-existing unrelated changes are excluded from a run-scoped review');
  assert.equal(result.result.stagedDiff, '');
  assert.equal(commands.length, 3);
  assert.ok(commands.every(({ request, options }) => request.directory === root && options.readOnly === true));
  assert.ok(commands.every(({ request }) => request.command.includes('--no-ext-diff') || request.command.includes('--no-optional-locks')));
  assert.equal(projectGitReviewTool.risk, 'read');
});

test('project-wide review hides sensitive paths and never includes their contents', async (t) => {
  const root = await setupRepo(t);
  const current = snapshot([
    ['src/app.ts', "export const app = 'base';\n"],
    ['src/unrelated.ts', "export const unrelated = 'base';\n"],
    ['.env', 'TOKEN=tracked-placeholder\n'],
  ]);
  writeFileSync(path.join(root, 'src', 'unrelated.ts'), "export const unrelated = 'project review';\n");
  writeFileSync(path.join(root, '.env'), 'TOKEN=fixture-secret-path-value\n');
  const commands = [];
  const result = await executeProjectGitReviewCapability({
    call: call(),
    signal: new AbortController().signal,
    port: terminal(root, current, commands),
    directory: root,
    scope: 'project',
  });

  assert.equal(result.result.ok, true);
  assert.equal(result.result.reviewComplete, false);
  assert.ok(result.result.omittedSensitivePaths > 0);
  assert.match(result.result.workingDiff, /project review/u);
  assert.doesNotMatch(result.message.content, /fixture-secret-path-value/u);
  assert.doesNotMatch(result.message.content, /\.env/u);
});

test('project_git_review refuses stale authorization and missing run baselines before running Git', async () => {
  const root = path.join(os.tmpdir(), 'unavailable-git-review-project');
  let runs = 0;
  const port = {
    listAuthorizedRoots: () => [],
    validateDirectory: (directory) => ({ ok: false, directory }),
    run: async () => { runs += 1; throw new Error('must not run'); },
  };
  const denied = await executeProjectGitReviewCapability({
    call: call(), signal: new AbortController().signal, port, directory: root, scope: 'agent-run', baseline: null,
  });
  assert.equal(denied.result.errorCode, 'PROJECT_PATH_REJECTED');
  assert.equal(runs, 0);
});
