import assert from 'node:assert/strict';
import { access, chmod, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import test from 'node:test';
import { createTsRequire } from './ts-require.mjs';

const load = createTsRequire(process.cwd());
const { ensurePythonToolchain, findPythonToolchain, selectPythonToolchainAsset } = load('./lib/agent/python-toolchain-runtime');

function asset(version, target, digest = 'a'.repeat(64)) {
  return {
    name: `cpython-${version}+20261215-${target}-install_only_stripped.tar.gz`,
    size: 2 * 1024 * 1024,
    digest: `sha256:${digest}`,
  };
}

function release(assets) {
  return { tag_name: '20261215', draft: false, prerelease: false, assets };
}

function pythonRuntimeRoot(dataDirectory, version, platform = process.platform, arch = process.arch) {
  const cpu = arch === 'arm64' ? 'aarch64' : 'x86_64';
  const target = platform === 'win32' ? `${cpu}-pc-windows-msvc`
    : platform === 'darwin' ? `${cpu}-apple-darwin` : `${cpu}-unknown-linux-gnu`;
  return path.join(dataDirectory, 'agent', 'toolchains', 'python', target, version);
}

test('Python release selection requires a stable matching target and a published SHA-256 digest', () => {
  const target = 'x86_64-pc-windows-msvc';
  const manifest = release([
    asset('3.14.11', target),
    asset('3.15.3', target, 'b'.repeat(64)),
    asset('3.16.0rc1', target),
    asset('3.15.3', 'aarch64-pc-windows-msvc'),
    { ...asset('3.16.0', target), digest: undefined },
  ]);

  assert.equal(selectPythonToolchainAsset(manifest, 'win32', 'x64')?.version, '3.15.3');
  assert.equal(selectPythonToolchainAsset(manifest, 'win32', 'x64', '14')?.version, '3.14.11');
  assert.equal(selectPythonToolchainAsset(manifest, 'win32', 'x64', '13'), null);
  assert.equal(selectPythonToolchainAsset({ ...manifest, prerelease: true }, 'win32', 'x64'), null);
  assert.equal(selectPythonToolchainAsset(manifest, 'freebsd', 'x64'), null);
});

test('Python runtime installation verifies archive size and digest, exposes aliases, and reuses the private install', async (t) => {
  const temp = await mkdtemp(path.join(os.tmpdir(), 'sanmao-python-runtime-'));
  const dataDirectory = path.join(temp, 'data');
  t.after(() => rm(temp, { recursive: true, force: true }));
  const bytes = Buffer.alloc(2 * 1024 * 1024, 7);
  const { createHash } = await import('node:crypto');
  const digest = createHash('sha256').update(bytes).digest('hex');
  const manifest = release([asset('3.15.3', 'x86_64-pc-windows-msvc', digest)]);
  const fetchCalls = [];
  const fetchImpl = async (url) => {
    fetchCalls.push(String(url));
    return String(url).includes('/releases/latest')
      ? new Response(JSON.stringify(manifest), { headers: { 'content-length': String(JSON.stringify(manifest).length) } })
      : new Response(bytes, { headers: { 'content-length': String(bytes.length) } });
  };
  const runCalls = [];
  const runProcess = async (command, args, _signal, timeoutMs) => {
    runCalls.push({ command, timeoutMs });
    if (command === 'tar') {
      const destination = args[args.indexOf('-C') + 1];
      await mkdir(path.join(destination, 'python'), { recursive: true });
      await writeFile(path.join(destination, 'python', 'python.exe'), 'verified test interpreter');
      return { code: 0, stdout: '', stderr: '' };
    }
    return { code: 0, stdout: 'Python 3.15.3\n', stderr: '' };
  };
  const options = { signal: new AbortController().signal, dataDir: dataDirectory, platform: 'win32', arch: 'x64', fetchImpl, runProcess };

  const installed = await ensurePythonToolchain(options);
  assert.equal(installed.version, '3.15.3');
  assert.equal(runCalls.find((call) => call.command === 'tar')?.timeoutMs, 2 * 60 * 60_000, 'Python archive extraction gets a two-hour stage budget');
  assert.equal(installed.rootDirectory, pythonRuntimeRoot(dataDirectory, '3.15.3', 'win32', 'x64'));
  assert.ok(fetchCalls.length === 2, 'one manifest request and one verified archive request');
  assert.ok(await findPythonToolchain({ ...options, fetchImpl: undefined }) instanceof Object);

  await ensurePythonToolchain({ ...options, fetchImpl: async () => { throw new Error('cached Python must not be downloaded again'); } });
  assert.equal(fetchCalls.length, 2);
});

test('an installed host Python is copied into the private runtime before network fallback', async (t) => {
  const temp = await mkdtemp(path.join(os.tmpdir(), 'sanmao-python-host-adopt-'));
  const dataDirectory = path.join(temp, 'data');
  const hostRoot = path.join(temp, 'host-python');
  const hostExecutable = path.join(hostRoot, 'python.exe');
  await mkdir(hostRoot, { recursive: true });
  await writeFile(hostExecutable, 'host interpreter');
  t.after(() => rm(temp, { recursive: true, force: true }));
  const runCalls = [];
  const runProcess = async (command, args, _signal, timeoutMs) => {
    runCalls.push({ command, timeoutMs });
    if ((command === 'py' || command === 'python') && args[0] === '-c') return { code: 0, stdout: hostExecutable + '\n3.15.2\n', stderr: '' };
    if (args[0] === '--version') return { code: 0, stdout: 'Python 3.15.2\n', stderr: '' };
    throw new Error('unexpected host probe: ' + command);
  };
  const installed = await ensurePythonToolchain({
    signal: new AbortController().signal, dataDir: dataDirectory, platform: 'win32', arch: 'x64', runProcess,
  });
  assert.equal(installed.version, '3.15.2');
  assert.ok(installed.rootDirectory.startsWith(path.join(dataDirectory, 'agent', 'toolchains', 'python')));
  assert.notEqual(installed.rootDirectory, hostRoot);
  await access(path.join(installed.rootDirectory, 'python.exe'));
});
test('corrupt Python downloads are rejected before extraction', async (t) => {
  const temp = await mkdtemp(path.join(os.tmpdir(), 'sanmao-python-corrupt-'));
  t.after(() => rm(temp, { recursive: true, force: true }));
  const bytes = Buffer.alloc(2 * 1024 * 1024, 9);
  const manifest = release([asset('3.15.3', 'x86_64-pc-windows-msvc', 'c'.repeat(64))]);
  let extracted = false;
  const fetchImpl = async (url) => String(url).includes('/releases/latest')
    ? new Response(JSON.stringify(manifest))
    : new Response(bytes);
  const runProcess = async (command) => {
    if (command === 'tar') extracted = true;
    return { code: 0, stdout: '', stderr: '' };
  };

  await assert.rejects(ensurePythonToolchain({ signal: new AbortController().signal, dataDir: path.join(temp, 'data'),
    platform: 'win32', arch: 'x64', fetchImpl, runProcess }), /SHA-256/u);
  assert.equal(extracted, false);
});

test('a missing Python interpreter is privately installed and the original command retries with it', async (t) => {
  const temp = await mkdtemp(path.join(os.tmpdir(), 'sanmao-terminal-python-'));
  const project = path.join(temp, 'project');
  const dataDirectory = path.join(temp, 'data');
  const runtimeRoot = pythonRuntimeRoot(dataDirectory, '3.12.12');
  await mkdir(project);
  await writeFile(path.join(project, '.python-version'), '3.12.8\n');
  t.after(() => rm(temp, { recursive: true, force: true }));
  const { createProjectTerminalPort } = load('./lib/agent/project-terminal');
  const calls = [];
  const receipts = [];
  let installs = 0;
  const command = process.platform === 'win32' ? 'py -3.12 app.py' : 'python3.12 app.py';
  const retryCommand = process.platform === 'win32' ? 'python app.py' : command;
  const port = createProjectTerminalPort({
    listAuthorizedRoots: () => [project], getDataDirectory: () => dataDirectory,
    ensurePythonToolchain: async (options) => {
      installs += 1;
      assert.equal(options.requestedMinor, '12');
      options.onProgress({ stage: 'extracting', version: '3.12.12' });
      return { executable: path.join(runtimeRoot, 'python.exe'), rootDirectory: runtimeRoot, version: '3.12.12' };
    },
    runSandboxedCommand: async (request, options) => {
      calls.push(request);
      const missing = calls.length === 1;
      return { id: options.id, label: options.label, executable: 'OS sandbox', args: [request.command], directory: project,
        state: missing ? 'failed' : 'succeeded', exitCode: missing ? 1 : 0, durationMs: 1, stdout: '',
        stderr: missing ? process.platform === 'win32' ? "py : The term 'py' is not recognized as the name of a cmdlet" : 'python3.12: command not found' : 'ok',
        outputTruncated: false, started: true };
    },
  });

  const result = await port.run({ directory: project, command }, {
    receipt: { id: 'python-recovery', onStep: (step) => receipts.push(step) },
  });
  assert.equal(result.exitCode, 0);
  assert.equal(installs, 1);
  assert.deepEqual(calls.map((request) => request.command), [command, retryCommand]);
  assert.equal(calls[0].pythonToolchainRootDirectory, undefined);
  assert.equal(calls[1].pythonToolchainRootDirectory, runtimeRoot);
  assert.ok(receipts.some((step) => step.label === '自动准备 Python 运行时'));
});

test('Windows Python install aliases and unavailable launcher diagnostics trigger private recovery', async (t) => {
  const temp = await mkdtemp(path.join(os.tmpdir(), 'sanmao-terminal-python-alias-'));
  const project = path.join(temp, 'project');
  const dataDirectory = path.join(temp, 'data');
  const runtimeRoot = pythonRuntimeRoot(dataDirectory, '3.15.3');
  await mkdir(project);
  t.after(() => rm(temp, { recursive: true, force: true }));

  const scenarios = [
    { command: 'python --version', stderr: 'Python was not found; run without arguments to install from the Microsoft Store.' },
    { command: 'python --version', stderr: 'No installed Python found! Use the Python install manager to add a runtime.' },
    { command: 'python --version', stderr: '#< CLIXML_x000d_<CategoryInfo>ResourceUnavailable: ApplicationFailedException_x000d_<FullyQualifiedErrorId>NativeCommandFailed_x000d_</CategoryInfo><S>python.exe failed to start</S>' },
    ...(process.platform === 'win32' ? [{
      command: 'py -3.12 --version', stderr: 'Requested Python version (3.12) not installed', requestedMinor: '12', retryCommand: 'python --version',
    }] : []),
  ];

  for (const scenario of scenarios) {
    const { createProjectTerminalPort } = load('./lib/agent/project-terminal');
    const calls = [];
    let installs = 0;
    const port = createProjectTerminalPort({
      listAuthorizedRoots: () => [project], getDataDirectory: () => dataDirectory,
      ensurePythonToolchain: async (options) => {
        installs += 1;
        if (scenario.requestedMinor) assert.equal(options.requestedMinor, scenario.requestedMinor);
        return { executable: path.join(runtimeRoot, process.platform === 'win32' ? 'python.exe' : 'bin/python3'),
          rootDirectory: runtimeRoot, version: '3.15.3' };
      },
      runSandboxedCommand: async (request, options) => {
        calls.push(request);
        const firstAttempt = calls.length === 1;
        return { id: options.id, label: options.label, executable: 'OS sandbox', args: [request.command], directory: project,
          state: firstAttempt ? 'failed' : 'succeeded', exitCode: firstAttempt ? 1 : 0, durationMs: 1, stdout: '',
          stderr: firstAttempt ? scenario.stderr : 'Python 3.15.3\\n', outputTruncated: false, started: true };
      },
    });

    const result = await port.run({ directory: project, command: scenario.command });
    assert.equal(result.exitCode, 0, scenario.stderr);
    assert.equal(installs, 1, scenario.stderr);
    assert.equal(calls.length, 2, scenario.stderr);
    assert.equal(calls[1].command, scenario.retryCommand || scenario.command, scenario.stderr);
    assert.equal(calls[1].pythonToolchainRootDirectory, runtimeRoot, scenario.stderr);
  }
});

test('read-only Python inspection never installs a missing runtime', async (t) => {
  const temp = await mkdtemp(path.join(os.tmpdir(), 'sanmao-terminal-python-readonly-'));
  const project = path.join(temp, 'project');
  await mkdir(project);
  t.after(() => rm(temp, { recursive: true, force: true }));
  const { createProjectTerminalPort } = load('./lib/agent/project-terminal');
  let installs = 0;
  let executions = 0;
  const port = createProjectTerminalPort({
    listAuthorizedRoots: () => [project], getDataDirectory: () => path.join(temp, 'data'),
    ensurePythonToolchain: async () => { installs += 1; throw new Error('read-only inspection must not install'); },
    runSandboxedCommand: async (request, options) => {
      executions += 1;
      return { id: options.id, label: options.label, executable: 'OS sandbox', args: [request.command], directory: project,
        state: 'failed', exitCode: 1, durationMs: 1, stdout: '', stderr: process.platform === 'win32'
          ? "python : The term 'python' is not recognized as the name of a cmdlet" : '/bin/sh: 1: python: not found',
        outputTruncated: false, started: true };
    },
  });
  await port.run({ directory: project, command: 'python --version' }, { readOnly: true });
  assert.equal(executions, 1);
  assert.equal(installs, 0);
});

function sandboxProcess() {
  const standardOutput = new PassThrough();
  const standardError = new PassThrough();
  const settled = new Promise((resolve) => setImmediate(() => {
    standardOutput.end();
    standardError.end();
    resolve({ exitCode: 0, timedOut: false });
  }));
  return { standardOutput, standardError, warnings: [], kill() {}, dispose() {}, wait: () => settled };
}

test('sandbox exposes only a validated private Python runtime as read-only', async (t) => {
  const temp = await mkdtemp(path.join(os.tmpdir(), 'sanmao-python-sandbox-'));
  const project = path.join(temp, 'project');
  const dataDirectory = path.join(temp, 'data');
  const runtimeRoot = pythonRuntimeRoot(dataDirectory, '3.15.3');
  const executable = process.platform === 'win32' ? path.join(runtimeRoot, 'python.exe') : path.join(runtimeRoot, 'bin', 'python3');
  await mkdir(path.dirname(executable), { recursive: true });
  await mkdir(project);
  await writeFile(executable, 'verified test interpreter');
  if (process.platform !== 'win32') await chmod(executable, 0o700);
  t.after(() => rm(temp, { recursive: true, force: true }));
  const { createProjectTerminalSandboxRunner } = load('./lib/agent/project-terminal-sandbox');
  let request;
  let spawnCount = 0;
  const runtime = {
    policy: { filesystem: { getAvailableToolsPolicy: () => ({ readonlyPaths: [], readwritePaths: [] }) } },
    probe: async (value) => { request = value; return { tier: 'base-container', warnings: [] }; },
    spawn: async (value) => { spawnCount += 1; request = value; return sandboxProcess(); },
  };
  const runner = createProjectTerminalSandboxRunner({
    loadRuntime: async () => runtime, getDataDirectory: () => dataDirectory, getEnvironment: () => ({ PATH: 'safe-path' }),
  });
  const result = await runner({ directory: project, command: 'python --version', pythonToolchainRootDirectory: runtimeRoot }, {
    id: 'python-managed-runtime', label: 'Python managed runtime',
  });
  assert.equal(result.state, 'succeeded');
  assert.equal(request.environment.PYTHONHOME, runtimeRoot);
  assert.equal(request.environment.PATH.split(path.delimiter)[0], path.dirname(executable));
  assert.ok(request.filesystem.readonlyPaths.includes(runtimeRoot));

  const rejected = await runner({ directory: project, command: 'python --version', pythonToolchainRootDirectory: project }, {
    id: 'python-untrusted-runtime', label: 'Python untrusted runtime',
  });
  assert.equal(rejected.started, false);
  assert.equal(spawnCount, 1);
});


test('background Python recovery prepares through the supervisor before one sandbox retry', async (t) => {
  const temp = await mkdtemp(path.join(os.tmpdir(), 'sanmao-terminal-python-supervised-'));
  const project = path.join(temp, 'project');
  const dataDirectory = path.join(temp, 'data');
  const runtimeRoot = pythonRuntimeRoot(dataDirectory, '3.12.12');
  await mkdir(project);
  await writeFile(path.join(project, '.python-version'), '3.12.8\\n');
  t.after(() => rm(temp, { recursive: true, force: true }));
  const { createProjectTerminalPort } = load('./lib/agent/project-terminal');
  const calls = [];
  const events = [];
  let directInstalls = 0;
  let supervisedInstalls = 0;
  const port = createProjectTerminalPort({
    listAuthorizedRoots: () => [project],
    getDataDirectory: () => dataDirectory,
    ensurePythonToolchain: async () => {
      directInstalls += 1;
      throw new Error('background toolchain setup must use the supervisor');
    },
    prepareToolchainUnderSupervisor: async (input) => {
      supervisedInstalls += 1;
      assert.deepEqual(input.setup, { kind: 'python', requestedMinor: '12' });
      await input.onStarted?.(input.id, input.setup);
      input.onProgress?.({ stage: 'verifying', version: '3.12.12' });
      return { rootDirectory: runtimeRoot };
    },
    runSandboxedCommand: async (request, options) => {
      calls.push(request);
      events.push('sandbox:' + options.id);
      const missing = calls.length === 1;
      return { id: options.id, label: options.label, executable: 'OS sandbox', args: [request.command], directory: project,
        state: missing ? 'failed' : 'succeeded', exitCode: missing ? 1 : 0, durationMs: 1,
        stdout: '', stderr: missing ? 'python3.12: command not found' : 'ok',
        outputTruncated: false, started: true };
    },
  });
  const result = await port.run({ directory: project, command: 'python3.12 app.py' }, {
    backgroundJob: true,
    receipt: { id: 'python-supervised-recovery', onStep: () => undefined },
    onBackgroundCommand: async (id) => { events.push('persist-command:' + id); },
    onBackgroundToolchainSetup: async (id, setup) => { events.push('persist-setup:' + id + ':' + setup.kind); },
  });
  assert.equal(result.exitCode, 0);
  assert.equal(directInstalls, 0);
  assert.equal(supervisedInstalls, 1);
  assert.equal(calls.length, 2);
  assert.equal(calls[0].pythonToolchainRootDirectory, undefined);
  assert.equal(calls[1].pythonToolchainRootDirectory, runtimeRoot);
  assert.ok(events.indexOf('persist-setup:python-supervised-recovery:python-toolchain:python')
    < events.indexOf('persist-command:python-supervised-recovery:python-retry'));
});
