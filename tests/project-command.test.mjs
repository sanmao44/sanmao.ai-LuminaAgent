import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { EventEmitter } from 'node:events';
import os from 'node:os';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import test from 'node:test';
import { createTsRequire } from './ts-require.mjs';

const load = createTsRequire(process.cwd());
const { createProjectCommandPort } = load('./lib/agent/project-command');
const { AGENT_COMMAND_DEFAULT_TIMEOUT_MS } = load('./packages/contracts/local-command');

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

test('fixed project scripts inherit the shared long-running command budget', async (t) => {
  const root = fixtureDirectory(t);
  const project = createProject(root, 'long-timeout', { test: 'node -e ""' });
  let timeoutMs;
  const timeoutLoad = createTsRequire(process.cwd(), {
    './local-command-process': {
      runLocalCommand: async (options) => {
        timeoutMs = options.timeoutMs;
        return { id: options.id, label: options.label, directory: options.directory, executable: options.executable,
          args: options.args, started: true, state: 'succeeded', exitCode: 0, durationMs: 1,
          stdout: '', stderr: '', outputTruncated: false };
      },
    },
  });
  const port = timeoutLoad('./lib/agent/project-command').createProjectCommandPort({ listAuthorizedRoots: () => [root] });

  const result = await port.run({ commandId: 'test', directory: project });

  assert.equal(result.exitCode, 0);
  assert.equal(timeoutMs, AGENT_COMMAND_DEFAULT_TIMEOUT_MS);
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

test('does not spawn after cancellation and maps a confirmed process timeout', async (t) => {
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

  // Verify timeout mapping without depending on npm startup speed or changes
  // to its subprocess tree while Windows taskkill enumerates descendants.
  const timeoutLoad = createTsRequire(process.cwd(), {
    './local-command-process': {
      runLocalCommand: async (options) => {
        assert.equal(options.timeoutMs, 1_000);
        assert.equal(options.directory, project);
        return { id: options.id, label: options.label, directory: options.directory,
          executable: options.executable, args: options.args, started: true,
          state: 'timed_out', exitCode: null, durationMs: 1_000,
          stdout: '', stderr: '', outputTruncated: false };
      },
    },
  });
  const timeoutPort = timeoutLoad('./lib/agent/project-command').createProjectCommandPort({ listAuthorizedRoots: () => [root] });
  const timedOut = await timeoutPort.run({ commandId: 'test', directory: project }, { timeoutMs: 1_000 });
  assert.equal(timedOut.timedOut, true, JSON.stringify(timedOut));
  assert.equal(timedOut.cancelled, false);
  assert.equal(timedOut.exitCode, null);
  assert.equal(timedOut.errorCode, 'COMMAND_TIMEOUT');
});

function useWindowsPlatform(t) {
  const platform = Object.getOwnPropertyDescriptor(globalThis.process, 'platform');
  Object.defineProperty(globalThis.process, 'platform', { ...platform, value: 'win32' });
  const restore = () => Object.defineProperty(globalThis.process, 'platform', platform);
  t.after(restore);
  return restore;
}

function controlledWindowsCommand(t) {
  const spawns = [];
  const command = Object.assign(new EventEmitter(), {
    pid: 54321, exitCode: null, signalCode: null,
    stdout: new PassThrough(), stderr: new PassThrough(),
    kills: [], kill(signal) { this.kills.push(signal); }, unref() {},
  });
  const killer = new EventEmitter();
  const processLoad = createTsRequire(globalThis.process.cwd(), {
    'node:child_process': {
      spawn(executable, args, options) {
        spawns.push({ executable, args, options });
        return spawns.length === 1 ? command : killer;
      },
    },
  });
  return {
    run: processLoad('./lib/agent/local-command-process').runLocalCommand,
    command, killer, spawns,
    fireTimeout: (delay) => t.mock.timers.tick(delay),
  };
}

test('Windows command timeout requires a successful tree cleanup and closed command in either order', async (t) => {
  useWindowsPlatform(t);
  t.mock.timers.enable({ apis: ['setTimeout'] });
  for (const cleanupFirst of [false, true]) {
    const process = controlledWindowsCommand(t);
    const pending = process.run({ id: 'timeout', label: 'slow', directory: 'C:\\project', executable: 'cmd.exe', args: [], timeoutMs: 1_000 });
    let settled = false;
    void pending.then(() => { settled = true; });
    process.command.emit('spawn');
    process.fireTimeout(1_000);
    assert.match(process.spawns[1].executable, /taskkill\.exe$/u);
    assert.deepEqual(process.spawns[1].args, ['/PID', '54321', '/T', '/F']);
    if (cleanupFirst) {
      process.killer.emit('close', 0);
      await Promise.resolve();
      await Promise.resolve();
      assert.equal(settled, false, 'tree cleanup alone cannot confirm that the command has closed');
      process.command.emit('close', 1);
    } else {
      process.command.emit('close', 1);
      await Promise.resolve();
      assert.equal(settled, false, 'command closure alone cannot confirm that descendants were cleaned up');
      process.killer.emit('close', 0);
    }
    const result = await pending;
    assert.equal(result.state, 'timed_out', JSON.stringify(result));
    assert.equal(result.exitCode, null);
    assert.equal(result.started, true);
  }
});

test('Windows command timeout keeps failed tree cleanup unconfirmed even after the command closes', async (t) => {
  const restorePlatform = useWindowsPlatform(t);
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const process = controlledWindowsCommand(t);
  const pending = process.run({ id: 'timeout', label: 'slow', directory: 'C:\\project', executable: 'cmd.exe', args: [], timeoutMs: 1_000 });
  process.command.emit('spawn');
  process.fireTimeout(1_000);
  process.command.emit('close', 1);
  process.killer.emit('close', 128);
  const result = await pending;
  assert.equal(result.state, 'unknown', JSON.stringify(result));
  assert.equal(result.exitCode, null);
  assert.match(result.error, /无法确认所有子进程均已退出/u);
  assert.deepEqual(process.command.kills, ['SIGKILL']);

  restorePlatform();
  const root = fixtureDirectory(t);
  const project = createProject(root, 'unconfirmed', { test: 'node -e ""' });
  const unknownLoad = createTsRequire(globalThis.process.cwd(), {
    './local-command-process': { runLocalCommand: async () => result },
  });
  const port = unknownLoad('./lib/agent/project-command').createProjectCommandPort({ listAuthorizedRoots: () => [root] });
  const mapped = await port.run({ commandId: 'test', directory: project }, { timeoutMs: 1_000 });
  assert.equal(mapped.timedOut, false);
  assert.equal(mapped.errorCode, 'PROCESS_TERMINATED');
  assert.match(mapped.error, /无法确认所有子进程均已退出/u);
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
