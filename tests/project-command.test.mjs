import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createTsRequire } from './ts-require.mjs';

const load = createTsRequire(process.cwd());
const { createProjectCommandPort } = load('./lib/agent/project-command');

function fixtureDirectory(t) {
  const parent = realpathSync.native(os.tmpdir());
  const prefix = 'sanmao-project-command-';
  const directory = mkdtempSync(path.join(parent, prefix));
  t.after(() => {
    const checked = realpathSync.native(directory);
    assert.equal(path.dirname(checked), parent);
    assert.ok(path.basename(checked).startsWith(prefix));
    rmSync(checked, { recursive: true, force: true });
  });
  return directory;
}

function createProject(parent, name, scripts = {}) {
  const directory = path.join(parent, name);
  mkdirSync(directory, { recursive: true });
  writeFileSync(path.join(directory, 'package.json'), JSON.stringify({ name, private: true, scripts }));
  writeFileSync(path.join(directory, 'package-lock.json'), '{}\n');
  return directory;
}

test('runs the fixed project script with real stdout, stderr, and exit code', async (t) => {
  const root = fixtureDirectory(t);
  const project = createProject(root, 'pass', {
    test: 'node -e "process.stdout.write(\'stdout-ok\'); process.stderr.write(\'stderr-ok\')"',
  });
  const port = createProjectCommandPort({ listAuthorizedRoots: () => [root] });

  const result = await port.run({ commandId: 'test', directory: project });

  assert.equal(result.exitCode, 0);
  assert.match(result.stdout, /stdout-ok/);
  assert.match(result.stderr, /stderr-ok/);
  assert.equal(result.error, undefined);
  assert.equal(result.errorCode, undefined);
  assert.equal(result.timedOut, false);
  assert.equal(result.cancelled, false);
  assert.ok(result.durationMs >= 0);
});

test('returns a structured non-zero project result instead of pretending the tool was unavailable', async (t) => {
  const root = fixtureDirectory(t);
  const project = createProject(root, 'fail', {
    test: 'node -e "process.stdout.write(\'failed\'); process.exit(7)"',
  });
  const port = createProjectCommandPort({ listAuthorizedRoots: () => [root] });

  const result = await port.run({ commandId: 'test', directory: project });

  assert.equal(result.exitCode, 7);
  assert.match(result.stdout, /failed/);
  assert.equal(result.errorCode, 'PROJECT_COMMAND_EXITED_NONZERO');
  assert.match(result.error, /退出码 7/);
});

test('rejects unsupported commands, missing scripts, multiple lockfiles, and unauthorized paths without execution', async (t) => {
  const parent = fixtureDirectory(t);
  const authorizedRoot = path.join(parent, 'authorized');
  const outsideRoot = path.join(parent, 'outside');
  mkdirSync(authorizedRoot, { recursive: true });
  mkdirSync(outsideRoot, { recursive: true });
  const valid = createProject(authorizedRoot, 'valid', { test: 'node -e "process.stdout.write(\'ran\')"' });
  const missingScript = createProject(authorizedRoot, 'missing-script', { test: 'node -e "process.stdout.write(\'ran\')"' });
  const multipleLocks = createProject(authorizedRoot, 'multiple-locks', { test: 'node -e "process.stdout.write(\'ran\')"' });
  writeFileSync(path.join(multipleLocks, 'pnpm-lock.yaml'), 'lockfileVersion: 9\n');
  const outside = createProject(outsideRoot, 'outside', { test: 'node -e "require(\'fs\').writeFileSync(\'side-effect.txt\', \'bad\')"' });
  const port = createProjectCommandPort({ listAuthorizedRoots: () => [authorizedRoot] });

  const invalid = await port.run({ commandId: 'install', directory: valid });
  assert.equal(invalid.errorCode, 'INVALID_COMMAND_ID');

  const absentScript = await port.run({ commandId: 'lint', directory: missingScript });
  assert.equal(absentScript.errorCode, 'PROJECT_SCRIPT_NOT_FOUND');

  const ambiguousManager = await port.run({ commandId: 'test', directory: multipleLocks });
  assert.equal(ambiguousManager.errorCode, 'PROJECT_PACKAGE_MANAGER_NOT_FOUND');

  const rejected = await port.run({ commandId: 'test', directory: outside });
  assert.equal(rejected.errorCode, 'PROJECT_PATH_REJECTED');
  assert.equal(rejected.exitCode, null);
  assert.equal(existsSync(path.join(outside, 'side-effect.txt')), false);
});

test('auto-selects the only current authorized project when directory is omitted', (t) => {
  const root = fixtureDirectory(t);
  const project = createProject(root, 'current', { test: 'node -e ""' });
  const port = createProjectCommandPort({ listAuthorizedRoots: () => [root] });

  assert.deepEqual(port.selectDirectory({
    instruction: '请在当前项目运行一次 test',
    cwd: project,
    authorizedRoots: [root],
  }), { ok: true, directory: project });
});

test('does not spawn after cancellation and stops a running command on timeout', async (t) => {
  const root = fixtureDirectory(t);
  const project = createProject(root, 'slow', {
    test: 'node -e "setTimeout(() => {}, 10000)"',
  });
  const port = createProjectCommandPort({ listAuthorizedRoots: () => [root] });
  const cancelled = new AbortController();
  cancelled.abort();

  const beforeStart = await port.run({ commandId: 'test', directory: project }, { signal: cancelled.signal });
  assert.equal(beforeStart.cancelled, true);
  assert.equal(beforeStart.exitCode, null);
  assert.equal(beforeStart.errorCode, 'COMMAND_CANCELLED');

  const timedOut = await port.run({ commandId: 'test', directory: project }, { timeoutMs: 1_000 });
  assert.equal(timedOut.timedOut, true);
  assert.equal(timedOut.cancelled, false);
  assert.equal(timedOut.exitCode, null);
  assert.equal(timedOut.errorCode, 'COMMAND_TIMEOUT');
});

test('bounds captured output without corrupting accepted UTF-8 bytes', async (t) => {
  const root = fixtureDirectory(t);
  const project = createProject(root, 'large-output', {
    test: 'node -e "process.stdout.write(\'错误\'.repeat(40000))"',
  });
  const port = createProjectCommandPort({ listAuthorizedRoots: () => [root] });

  const result = await port.run({ commandId: 'test', directory: project });

  assert.equal(result.exitCode, 0);
  assert.equal(result.outputTruncated, true);
  assert.ok(Buffer.byteLength(result.stdout) <= 64 * 1024);
  assert.match(result.stdout, /错误/);
  assert.doesNotMatch(result.stdout, /�/u);
});
