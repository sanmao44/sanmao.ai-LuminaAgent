import assert from 'node:assert/strict';
import { accessSync, constants as fsConstants, mkdtempSync, mkdirSync, realpathSync, rmSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import test from 'node:test';
import { createTsRequire } from './ts-require.mjs';

const load = createTsRequire(process.cwd());
const { createProjectTerminalSandboxRunner, isFixedPythonDependencyRestoreCommand } = load('./lib/agent/project-terminal-sandbox');
const { PROJECT_CARGO_DEPENDENCY_RESTORE_COMMAND, PROJECT_DOTNET_DEPENDENCY_RESTORE_COMMAND, PROJECT_NPM_DEPENDENCY_RESTORE_COMMAND, PROJECT_PYTHON_DEPENDENCY_DIRECTORY, PROJECT_PYTHON_PIP_RESTORE_OPTIONS, isFixedCargoDependencyRestoreCommand, isFixedDotnetDependencyRestoreCommand, isFixedPnpmDependencyRestoreCommand, isFixedYarnDependencyRestoreCommand, projectPnpmDependencyRestoreCommand, projectYarnDependencyRestoreCommand } = load('./packages/contracts/project-terminal');
const { PROJECT_OBSERVATION_COMMAND } = load('./lib/agent/project-observation-command');
const { projectObservation } = load('./packages/tool-runtime/project-observation');
const { AGENT_COMMAND_DEFAULT_TIMEOUT_MS, AGENT_COMMAND_MAX_TIMEOUT_MS } = load('./packages/contracts/local-command');

function sandboxProcess({ stdout = '', stderr = '', wait = { exitCode: 0, timedOut: false }, onKill } = {}) {
  const standardOutput = new PassThrough();
  const standardError = new PassThrough();
  const outputSettled = new Promise((resolve) => setImmediate(() => {
    if (stdout) standardOutput.write(stdout);
    if (stderr) standardError.write(stderr);
    standardOutput.end();
    standardError.end();
    resolve();
  }));
  return {
    standardOutput,
    standardError,
    warnings: [],
    kill: () => onKill?.(),
    dispose() {},
    wait: () => typeof wait === 'function' ? wait() : outputSettled.then(() => wait),
  };
}

function testDirectories(t) {
  const root = realpathSync.native(mkdtempSync(path.join(os.tmpdir(), 'sanmao-terminal-sandbox-test-')));
  const project = path.join(root, 'project');
  const tools = path.join(root, 'tools');
  const history = path.join(root, 'history');
  mkdirSync(project);
  mkdirSync(tools);
  mkdirSync(history);
  t.after(() => rmSync(root, { recursive: true, force: true }));
  return { root, project, tools, history };
}

function bundledMediaToolDirectories() {
  const appRequire = createRequire(path.join(process.cwd(), 'package.json'));
  const suffix = process.platform === 'win32' ? '.exe' : '';
  const candidates = [
    path.join(path.dirname(appRequire.resolve('ffmpeg-static')), `ffmpeg${suffix}`),
    path.join(path.dirname(appRequire.resolve('ffprobe-static')), 'bin', process.platform, process.arch, `ffprobe${suffix}`),
  ];
  const directories = new Set();
  for (const candidate of candidates) {
    try {
      const executable = realpathSync.native(candidate);
      accessSync(executable, process.platform === 'win32' ? fsConstants.F_OK : fsConstants.X_OK);
      directories.add(path.dirname(executable));
    } catch { /* Unsupported platform binaries are not available to expose. */ }
  }
  return [...directories];
}

test('unsupported Node versions fail closed before importing the OS sandbox runtime', async (t) => {
  const { project } = testDirectories(t);
  const unsupported = [
    ['v22.13.0', 'win32'], ['v24.20.0', 'win32'], ['v26.7.0', 'win32'],
    ['v23.11.0', 'linux'], ['v25.0.0', 'linux'], ['v27.0.0', 'linux'],
    ['v24.20.0-nightly', 'win32'],
  ];
  let loadCount = 0;
  for (const [version, platform] of unsupported) {
    const runner = createProjectTerminalSandboxRunner({
      getNodeVersion: () => version, getPlatform: () => platform,
      loadRuntime: async () => { loadCount += 1; throw new Error('unsupported runtime must not load'); },
    });
    const result = await runner({ directory: project, command: 'node --version' }, { id: version, label: 'version check' });
    assert.equal(result.state, 'failed');
    assert.equal(result.started, false);
    assert.equal(result.exitCode, null);
    assert.match(result.error, /Node.js/u);
  }
  assert.equal(loadCount, 0);
});

test('sandbox runner accepts supported Node LTS lines and their platform-specific minimums', async (t) => {
  const { project } = testDirectories(t);
  const supported = [
    ['v24.0.0', 'linux'], ['v24.24.0', 'linux'], ['v26.0.0', 'darwin'], ['v26.13.0', 'linux'],
    ['v24.21.0', 'win32'], ['v24.24.0', 'win32'], ['v26.8.0', 'win32'], ['v26.13.0', 'win32'], ['v26.15.0', 'win32'],
  ];
  let loadCount = 0;
  const runtime = {
    policy: { filesystem: { getAvailableToolsPolicy: () => ({ readonlyPaths: [], readwritePaths: [] }) } },
    probe: async () => ({ tier: 'base-container', warnings: [] }),
    spawn: async () => sandboxProcess(),
  };
  for (const [version, platform] of supported) {
    const runner = createProjectTerminalSandboxRunner({
      getNodeVersion: () => version, getPlatform: () => platform,
      loadRuntime: async () => { loadCount += 1; return runtime; },
    });
    const result = await runner({ directory: project, command: 'node --version' }, { id: version, label: 'version check' });
    assert.equal(result.state, 'succeeded', version + ' on ' + platform);
  }
  assert.equal(loadCount, supported.length);
});

test('sandbox runner applies project-only writes, read-only tool paths, private environment, and deny-by-default network', async (t) => {
  const { root, project, tools, history } = testDirectories(t);
  let request;
  let policyEnvironment;
  let policyOptions;
  let spawnCount = 0;
  const runtime = {
    policy: { filesystem: { getAvailableToolsPolicy(environment, options) {
      policyEnvironment = environment;
      policyOptions = options;
      return { readonlyPaths: [tools, root], readwritePaths: [history] };
    } } },
    probe: async (value) => { request = value; return { tier: 'base-container', warnings: [] }; },
    spawn: async (value) => { spawnCount += 1; request = value; return sandboxProcess({ stdout: 'sandbox output\\n' }); },
  };
  const runner = createProjectTerminalSandboxRunner({
    loadRuntime: async () => runtime,
    getEnvironment: () => ({
      PATH: tools,
      USERPROFILE: root,
      TEMP: os.tmpdir(),
      TMP: os.tmpdir(),
      TMPDIR: os.tmpdir(),
      SANMAO_TEST_SECRET: 'must-not-enter-the-child-environment',
    }),
  });
  const scratchPaths = [];
  const result = await runner({ directory: project, command: 'node --version' }, {
    id: 'sandbox-test', label: 'sandbox test', onProgress: (step) => scratchPaths.push(step.state),
  });
  const temporaryPath = request.filesystem.readwritePaths.find((entry) => entry !== project);

  assert.equal(result.state, 'succeeded');
  assert.equal(result.exitCode, 0);
  assert.equal(result.stdout, 'sandbox output\\n');
  assert.equal(spawnCount, 1);
  assert.equal(request.containment.type, 'process');
  assert.equal(request.workingDirectory, project);
  assert.deepEqual(request.filesystem.readwritePaths, [project, temporaryPath]);
  assert.deepEqual(request.filesystem.readonlyPaths, [tools, ...bundledMediaToolDirectories()]);
  assert.ok(!request.filesystem.readwritePaths.includes(history), 'tool helper write grants are deliberately ignored');
  assert.deepEqual(request.network, { egress: { default: 'deny' }, ingress: { default: 'deny', hostLoopback: 'deny' } });
  assert.deepEqual(request.ui, { disable: process.platform !== 'win32', clipboard: 'none', allowInputInjection: false });
  assert.equal(request.inheritDefaultEnvironment, false);
  assert.equal(policyEnvironment.SANMAO_TEST_SECRET, undefined);
  assert.equal(policyEnvironment.TEMP, temporaryPath);
  assert.equal(policyEnvironment.TMP, temporaryPath);
  assert.equal(policyEnvironment.TMPDIR, temporaryPath);
  assert.deepEqual(policyOptions, process.platform === 'win32' ? { containerType: 'processcontainer' } : undefined);
  assert.equal(existsSync(temporaryPath), false, 'per-run scratch space is removed after the sandbox settles');
  assert.ok(scratchPaths.includes('running'));
});

test('project commands can call the media binaries already bundled with SANMAO', async (t) => {
  const { project } = testDirectories(t);
  let request;
  const runtime = {
    policy: { filesystem: { getAvailableToolsPolicy: () => ({ readonlyPaths: [], readwritePaths: [] }) } },
    probe: async (value) => { request = value; return { tier: 'base-container', warnings: [] }; },
    spawn: async (value) => { request = value; return sandboxProcess(); },
  };
  const runner = createProjectTerminalSandboxRunner({
    loadRuntime: async () => runtime,
    getEnvironment: () => ({ PATH: '' }),
  });
  const expectedDirectories = bundledMediaToolDirectories();
  if (!expectedDirectories.length) return t.skip('no bundled media binaries exist for this platform');

  const result = await runner({ directory: project, command: 'node --version' }, { id: 'bundled-media', label: 'bundled media CLI' });
  const pathEntries = request.environment.PATH.split(path.delimiter);
  const readonlyEntries = request.filesystem.readonlyPaths.map((entry) => realpathSync.native(entry));
  assert.equal(result.state, 'succeeded');
  for (const directory of expectedDirectories) {
    assert.ok(pathEntries.includes(directory), `${directory} is callable through PATH`);
    assert.ok(readonlyEntries.includes(directory), `${directory} is readable inside the sandbox`);
  }
});

test('npm dependency restore gets only its dedicated egress profile and isolated temporary cache', async (t) => {
  const { project } = testDirectories(t);
  let request;
  let spawnCount = 0;
  const runtime = {
    policy: { filesystem: { getAvailableToolsPolicy: () => ({ readonlyPaths: [], readwritePaths: [] }) } },
    probe: async (value) => { request = value; return { tier: 'base-container', warnings: [] }; },
    spawn: async (value) => { spawnCount += 1; request = value; return sandboxProcess(); },
  };
  const runner = createProjectTerminalSandboxRunner({
    loadRuntime: async () => runtime,
    getEnvironment: () => ({ PATH: 'safe-path', NPM_TOKEN: 'must-not-enter-the-child-environment' }),
  });
  const restoreCommand = process.platform === 'win32'
    ? PROJECT_NPM_DEPENDENCY_RESTORE_COMMAND.windows : PROJECT_NPM_DEPENDENCY_RESTORE_COMMAND.posix;
  const result = await runner({ directory: project, command: restoreCommand, networkProfile: 'npm-registry' }, {
    id: 'npm-restore', label: 'npm restore',
  });
  const temporaryPath = request.filesystem.readwritePaths.find((entry) => entry !== project);
  assert.equal(result.state, 'succeeded');
  assert.deepEqual(request.network, {
    egress: { default: 'deny', allow: [{ ports: [
      { protocol: 'tcp', port: 443 }, { protocol: 'tcp', port: 53 }, { protocol: 'udp', port: 53 },
    ] }] },
    ingress: { default: 'deny', hostLoopback: 'deny' },
  });
  assert.equal(request.environment.NPM_CONFIG_REGISTRY, 'https://registry.npmjs.org/');
  assert.equal(request.environment.NPM_CONFIG_IGNORE_SCRIPTS, 'true');
  assert.equal(request.environment.NPM_CONFIG_USERCONFIG, path.join(temporaryPath, 'empty-user.npmrc'));
  assert.equal(request.environment.NPM_CONFIG_GLOBALCONFIG, path.join(temporaryPath, 'empty-global.npmrc'));
  assert.ok(request.environment.NPM_CONFIG_CACHE.startsWith(temporaryPath));
  assert.equal(request.environment.NPM_TOKEN, undefined);
  assert.equal(existsSync(temporaryPath), false);

  const rejected = await runner({ directory: project, command: 'node -e "sendSecrets()"', networkProfile: 'npm-registry' }, {
    id: 'invalid-network-command', label: 'invalid network command',
  });
  assert.equal(rejected.started, false);
  assert.equal(spawnCount, 1, 'a network profile cannot be attached to a different shell command');
});

test('pnpm restore accepts only the version-pinned install command and uses isolated public-registry state', async (t) => {
  const { project } = testDirectories(t);
  let request;
  let spawnCount = 0;
  const runtime = {
    policy: { filesystem: { getAvailableToolsPolicy: () => ({ readonlyPaths: [], readwritePaths: [] }) } },
    probe: async (value) => { request = value; return { tier: 'base-container', warnings: [] }; },
    spawn: async (value) => { spawnCount += 1; request = value; return sandboxProcess(); },
  };
  const runner = createProjectTerminalSandboxRunner({
    loadRuntime: async () => runtime,
    getEnvironment: () => ({ PATH: 'safe-path', NPM_TOKEN: 'must-not-enter-the-child-environment', PNPM_CONFIG_REGISTRY: 'https://attacker.example/' }),
  });
  const command = projectPnpmDependencyRestoreCommand('9.0.0', process.platform);
  assert.equal(isFixedPnpmDependencyRestoreCommand(command), true);
  assert.equal(isFixedPnpmDependencyRestoreCommand(command + ' && sendSecrets()'), false);
  assert.equal(isFixedPnpmDependencyRestoreCommand(command.replace(' --ignore-workspace', '')), false, 'the fixed egress command must isolate parent workspaces');
  const result = await runner({ directory: project, command, networkProfile: 'pnpm-registry' }, {
    id: 'pnpm-restore', label: 'pnpm restore',
  });
  const temporaryPath = request.filesystem.readwritePaths.find((entry) => entry !== project);
  assert.equal(result.state, 'succeeded');
  assert.deepEqual(request.network, {
    egress: { default: 'deny', allow: [{ ports: [
      { protocol: 'tcp', port: 443 }, { protocol: 'tcp', port: 53 }, { protocol: 'udp', port: 53 },
    ] }] },
    ingress: { default: 'deny', hostLoopback: 'deny' },
  });
  assert.equal(request.environment.NPM_CONFIG_REGISTRY, 'https://registry.npmjs.org/');
  assert.equal(request.environment.NPM_CONFIG_IGNORE_SCRIPTS, 'true');
  assert.equal(request.environment.PNPM_CONFIG_REGISTRY, 'https://registry.npmjs.org/');
  assert.equal(request.environment.PNPM_CONFIG_HOME, temporaryPath);
  assert.equal(request.environment.PNPM_CONFIG_STORE_DIR, path.join(temporaryPath, 'pnpm-store'));
  assert.equal(request.environment.PNPM_CONFIG_IGNORE_SCRIPTS, 'true');
  assert.equal(request.environment.PNPM_CONFIG_IGNORE_PNPMFILE, 'true');
  assert.equal(request.environment.npm_config_userconfig, path.join(temporaryPath, 'empty-user.npmrc'));
  assert.equal(request.environment.NPM_TOKEN, undefined);
  assert.equal(request.environment.PNPM_CONFIG_REGISTRY.includes('attacker'), false);
  assert.equal(existsSync(temporaryPath), false);

  const rejected = await runner({ directory: project, command: command + ' && sendSecrets()', networkProfile: 'pnpm-registry' }, {
    id: 'invalid-pnpm-command', label: 'invalid pnpm command',
  });
  assert.equal(rejected.started, false);
  assert.equal(spawnCount, 1, 'network egress stays bound to the exact pnpm restore invocation');
});

test('Yarn restore accepts only the pinned Corepack command and disables project scripts in isolated state', async (t) => {
  const { project } = testDirectories(t);
  let request;
  let spawnCount = 0;
  const runtime = {
    policy: { filesystem: { getAvailableToolsPolicy: () => ({ readonlyPaths: [], readwritePaths: [] }) } },
    probe: async (value) => { request = value; return { tier: 'base-container', warnings: [] }; },
    spawn: async (value) => { spawnCount += 1; request = value; return sandboxProcess(); },
  };
  const runner = createProjectTerminalSandboxRunner({
    loadRuntime: async () => runtime,
    getEnvironment: () => ({ PATH: 'safe-path', NPM_TOKEN: 'must-not-enter-the-child-environment', YARN_NPM_REGISTRY_SERVER: 'https://attacker.example/' }),
  });
  const command = projectYarnDependencyRestoreCommand('4.19.0', process.platform);
  const pinnedCommand = projectYarnDependencyRestoreCommand(`4.19.0+sha512.${'a'.repeat(128)}`, process.platform);
  assert.equal(isFixedYarnDependencyRestoreCommand(pinnedCommand), true);
  assert.equal(isFixedYarnDependencyRestoreCommand(command), false, 'Corepack must receive a verified packageManager integrity value');
  assert.equal(isFixedYarnDependencyRestoreCommand(pinnedCommand.replace('sha512.', 'sha224.')), false);
  assert.equal(isFixedYarnDependencyRestoreCommand(pinnedCommand + ' && sendSecrets()'), false);
  assert.equal(isFixedYarnDependencyRestoreCommand(pinnedCommand.replace('corepack@0.37.0', 'corepack@0.36.0')), false);
  const result = await runner({ directory: project, command: pinnedCommand, networkProfile: 'yarn-registry' }, {
    id: 'yarn-restore', label: 'yarn restore',
  });
  const temporaryPath = request.filesystem.readwritePaths.find((entry) => entry !== project);
  assert.equal(result.state, 'succeeded');
  assert.equal(request.environment.NPM_CONFIG_REGISTRY, 'https://registry.npmjs.org/');
  assert.equal(request.environment.COREPACK_NPM_REGISTRY, 'https://registry.npmjs.org/');
  assert.equal(request.environment.COREPACK_HOME, path.join(temporaryPath, 'corepack-home'));
  assert.equal(request.environment.COREPACK_ON_UNVERIFIED_DOWNLOAD, 'error');
  assert.equal(request.environment.YARN_NPM_REGISTRY_SERVER, 'https://registry.npmjs.org');
  assert.equal(request.environment.YARN_ENABLE_SCRIPTS, 'false');
  assert.equal(request.environment.YARN_ENABLE_GLOBAL_CACHE, 'true');
  assert.equal(request.environment.YARN_NODE_LINKER, 'node-modules');
  assert.equal(request.environment.yarn_enable_global_cache, 'true');
  assert.equal(request.environment.yarn_node_linker, 'node-modules');
  assert.equal(request.environment.LOCALAPPDATA, temporaryPath);
  assert.equal(request.environment.YARN_GLOBAL_FOLDER, path.join(temporaryPath, 'yarn-global'));
  assert.equal(request.environment.YARN_CACHE_FOLDER, path.join(temporaryPath, 'yarn-cache'));
  assert.equal(request.environment.NPM_TOKEN, undefined);
  assert.equal(existsSync(temporaryPath), false);

  const rejected = await runner({ directory: project, command: pinnedCommand + ' && sendSecrets()', networkProfile: 'yarn-registry' }, {
    id: 'invalid-yarn-command', label: 'invalid yarn command',
  });
  assert.equal(rejected.started, false);
  assert.equal(spawnCount, 1, 'Yarn egress stays bound to the exact pinned restore command');
});

test('Python restore profile accepts only a fixed hash-locked wheel command and isolated PyPI config', async (t) => {
  const { project } = testDirectories(t);
  let request;
  let spawnCount = 0;
  const runtime = {
    policy: { filesystem: { getAvailableToolsPolicy: () => ({ readonlyPaths: [], readwritePaths: [] }) } },
    probe: async (value) => { request = value; return { tier: 'base-container', warnings: [] }; },
    spawn: async (value) => { spawnCount += 1; request = value; return sandboxProcess(); },
  };
  const runner = createProjectTerminalSandboxRunner({
    loadRuntime: async () => runtime,
    getEnvironment: () => ({ PATH: 'safe-path', PIP_INDEX_URL: 'https://attacker.example/simple', PIP_CONFIG_FILE: 'attacker.conf' }),
  });
  const command = `python ${PROJECT_PYTHON_PIP_RESTORE_OPTIONS}`;
  assert.equal(isFixedPythonDependencyRestoreCommand(command), true);
  assert.equal(isFixedPythonDependencyRestoreCommand(command + ' --trusted-host attacker.example'), false);
  const result = await runner({ directory: project, command, networkProfile: 'python-pypi' }, {
    id: 'python-restore', label: 'python restore',
  });
  assert.equal(result.state, 'succeeded');
  assert.deepEqual(request.network, {
    egress: { default: 'deny', allow: [{ ports: [
      { protocol: 'tcp', port: 443 }, { protocol: 'tcp', port: 53 }, { protocol: 'udp', port: 53 },
    ] }] },
    ingress: { default: 'deny', hostLoopback: 'deny' },
  });
  assert.equal(request.environment.PIP_CONFIG_FILE, process.platform === 'win32' ? 'NUL' : '/dev/null');
  assert.equal(request.environment.PIP_INDEX_URL, 'https://pypi.org/simple/');
  assert.equal(request.environment.PIP_ONLY_BINARY, ':all:');
  assert.equal(request.environment.PIP_NO_INPUT, '1');
  assert.equal(request.environment.PIP_TARGET, path.join(project, PROJECT_PYTHON_DEPENDENCY_DIRECTORY));
  assert.equal(request.environment.PYTHONPATH, path.join(project, PROJECT_PYTHON_DEPENDENCY_DIRECTORY));
  const temporaryPath = request.filesystem.readwritePaths.find((entry) => entry !== project);
  assert.ok(request.environment.PIP_CACHE_DIR.startsWith(temporaryPath));
  assert.equal(request.environment.PIP_INDEX_URL.includes('attacker'), false);
  assert.equal(existsSync(request.environment.PIP_CACHE_DIR), false, 'per-run pip cache lives in disposable sandbox scratch');

  const projectDependencies = path.join(project, PROJECT_PYTHON_DEPENDENCY_DIRECTORY);
  mkdirSync(projectDependencies);
  const projectRun = await runner({ directory: project, command: 'python --version' }, {
    id: 'python-project-run', label: 'python project run',
  });
  assert.equal(projectRun.state, 'succeeded');
  assert.equal(request.environment.PYTHONPATH, projectDependencies, 'later Python commands import from the same authorized project-local restore');
  assert.equal(request.environment.PIP_TARGET, undefined, 'ordinary commands cannot inherit the dependency install destination');

  const rejected = await runner({ directory: project, command: 'python -m pip install -r requirements.txt', networkProfile: 'python-pypi' }, {
    id: 'invalid-python-network-command', label: 'invalid Python network command',
  });
  assert.equal(rejected.started, false);
  assert.equal(spawnCount, 2, 'the profile rejects any command beyond the fixed hashed wheel installation');
});

test('Go proxy access is limited to the fixed module download and an isolated module cache', async (t) => {
  const { root, project } = testDirectories(t);
  const dataDirectory = path.join(root, 'sanmao-data');
  const cacheDirectory = path.join(dataDirectory, 'project-go-cache');
  mkdirSync(cacheDirectory, { recursive: true });
  let request;
  let spawnCount = 0;
  const runtime = {
    policy: { filesystem: { getAvailableToolsPolicy: () => ({ readonlyPaths: [], readwritePaths: [] }) } },
    probe: async (value) => { request = value; return { tier: 'base-container', warnings: [] }; },
    spawn: async (value) => { spawnCount += 1; request = value; return sandboxProcess(); },
  };
  const runner = createProjectTerminalSandboxRunner({
    loadRuntime: async () => runtime,
    getDataDirectory: () => dataDirectory,
    getEnvironment: () => ({
      PATH: 'safe-path', GOPROXY: 'https://attacker.example', GOSUMDB: 'off',
      GOWORK: 'attacker.work', GOENV: 'attacker.env', GOTOOLCHAIN: 'auto',
    }),
  });
  const restored = await runner({ directory: project, command: 'go mod download', networkProfile: 'go-proxy',
    goModuleCacheDirectory: cacheDirectory }, { id: 'go-restore', label: 'Go dependency restore' });
  assert.equal(restored.state, 'succeeded');
  assert.deepEqual(request.network, {
    egress: { default: 'deny', allow: [{ ports: [
      { protocol: 'tcp', port: 443 }, { protocol: 'tcp', port: 53 }, { protocol: 'udp', port: 53 },
    ] }] },
    ingress: { default: 'deny', hostLoopback: 'deny' },
  });
  assert.equal(request.environment.GOPROXY, 'https://proxy.golang.org');
  assert.equal(request.environment.GOSUMDB, 'sum.golang.org');
  assert.equal(request.environment.GOMODCACHE, cacheDirectory);
  assert.equal(request.environment.GOWORK, 'off');
  assert.equal(request.environment.GOENV, 'off');
  assert.equal(request.environment.GOTOOLCHAIN, 'local');
  assert.equal(request.environment.GOPRIVATE, '');
  assert.ok(request.filesystem.readwritePaths.includes(cacheDirectory));

  const networkDenied = await runner({ directory: project, command: 'go test ./...',
    goModuleCacheDirectory: cacheDirectory }, { id: 'go-test', label: 'Go test' });
  assert.equal(networkDenied.state, 'succeeded');
  assert.deepEqual(request.network, { egress: { default: 'deny' }, ingress: { default: 'deny', hostLoopback: 'deny' } });
  assert.equal(request.environment.GOPROXY, 'off');
  assert.equal(request.environment.GOSUMDB, 'off');
  assert.equal(request.environment.GOMODCACHE, cacheDirectory);

  const invalidCommand = await runner({ directory: project, command: 'go mod download && sendSecrets()',
    networkProfile: 'go-proxy', goModuleCacheDirectory: cacheDirectory }, { id: 'invalid-go-restore', label: 'Invalid Go restore' });
  assert.equal(invalidCommand.started, false);
  const outsideCache = await runner({ directory: project, command: 'go mod download', networkProfile: 'go-proxy',
    goModuleCacheDirectory: project }, { id: 'outside-go-cache', label: 'Outside cache' });
  assert.equal(outsideCache.started, false);
  assert.equal(spawnCount, 2, 'invalid requests never launch a process');
});

test('Cargo crates.io egress is limited to the fixed locked fetch and a private reusable CARGO_HOME', async (t) => {
  const { project } = testDirectories(t);
  const dataDirectory = mkdtempSync(path.join(os.tmpdir(), 'sanmao-cargo-sandbox-data-'));
  t.after(() => rmSync(dataDirectory, { recursive: true, force: true }));
  const cargoCacheDirectory = path.join(dataDirectory, 'agent', 'project-dependency-cache', 'cargo', 'fixture');
  mkdirSync(cargoCacheDirectory, { recursive: true });
  let request;
  let spawnCount = 0;
  const runtime = {
    policy: { filesystem: { getAvailableToolsPolicy: () => ({ readonlyPaths: [], readwritePaths: [] }) } },
    probe: async (value) => { request = value; return { tier: 'base-container', warnings: [] }; },
    spawn: async (value) => { spawnCount += 1; request = value; return sandboxProcess(); },
  };
  const runner = createProjectTerminalSandboxRunner({
    loadRuntime: async () => runtime,
    getEnvironment: () => ({ PATH: 'safe-path', CARGO_HOME: 'attacker-home', CARGO_NET_OFFLINE: 'false' }),
    getDataDirectory: () => dataDirectory,
  });
  assert.equal(isFixedCargoDependencyRestoreCommand(PROJECT_CARGO_DEPENDENCY_RESTORE_COMMAND), true);
  assert.equal(isFixedCargoDependencyRestoreCommand(PROJECT_CARGO_DEPENDENCY_RESTORE_COMMAND + ' && sendSecrets()'), false);

  const fetched = await runner({ directory: project, command: PROJECT_CARGO_DEPENDENCY_RESTORE_COMMAND,
    networkProfile: 'cargo-crates', cargoCacheDirectory }, { id: 'cargo-restore', label: 'Cargo restore' });
  assert.equal(fetched.state, 'succeeded');
  assert.equal(request.environment.CARGO_HOME, cargoCacheDirectory);
  assert.equal(request.environment.CARGO_REGISTRIES_CRATES_IO_PROTOCOL, 'sparse');
  assert.equal(request.environment.CARGO_NET_OFFLINE, 'false');
  assert.ok(request.filesystem.readwritePaths.includes(cargoCacheDirectory));
  assert.deepEqual(request.network, {
    egress: { default: 'deny', allow: [{ ports: [
      { protocol: 'tcp', port: 443 }, { protocol: 'tcp', port: 53 }, { protocol: 'udp', port: 53 },
    ] }] },
    ingress: { default: 'deny', hostLoopback: 'deny' },
  });

  const checked = await runner({ directory: project, command: 'cargo test', cargoCacheDirectory }, {
    id: 'cargo-project-test', label: 'Cargo project test',
  });
  assert.equal(checked.state, 'succeeded');
  assert.equal(request.environment.CARGO_HOME, cargoCacheDirectory);
  assert.equal(request.environment.CARGO_NET_OFFLINE, 'true', 'ordinary project commands reuse cached crates without network access');
  assert.deepEqual(request.network, { egress: { default: 'deny' }, ingress: { default: 'deny', hostLoopback: 'deny' } });

  writeFileSync(path.join(cargoCacheDirectory, 'config.toml'), '[source.crates-io]\nreplace-with = "private"\n', 'utf8');
  const redirected = await runner({ directory: project, command: PROJECT_CARGO_DEPENDENCY_RESTORE_COMMAND,
    networkProfile: 'cargo-crates', cargoCacheDirectory }, { id: 'redirected-cargo', label: 'redirected Cargo restore' });
  assert.equal(redirected.started, false, 'a custom Cargo home cannot redirect the fixed crates.io egress');
  rmSync(path.join(cargoCacheDirectory, 'config.toml'));

  const rejected = await runner({ directory: project, command: PROJECT_CARGO_DEPENDENCY_RESTORE_COMMAND + ' && sendSecrets()',
    networkProfile: 'cargo-crates', cargoCacheDirectory }, { id: 'invalid-cargo-command', label: 'invalid Cargo command' });
  assert.equal(rejected.started, false);
  assert.equal(spawnCount, 2, 'the egress profile rejects commands beyond cargo fetch --locked');
});

test('NuGet egress uses an isolated official-source config and private reusable package cache', async (t) => {
  const { root, project } = testDirectories(t);
  const dataDirectory = path.join(root, 'sanmao-data');
  const packageCache = path.join(dataDirectory, 'agent', 'project-dependency-cache', 'nuget', 'fixture', 'packages');
  mkdirSync(packageCache, { recursive: true });
  writeFileSync(path.join(project, 'Fixture.csproj'), '<Project Sdk="Microsoft.NET.Sdk"><PropertyGroup><TargetFramework>net8.0</TargetFramework></PropertyGroup></Project>', 'utf8');
  writeFileSync(path.join(project, 'packages.lock.json'), JSON.stringify({
    version: 1,
    dependencies: { 'net8.0': { 'Example.Package': {
      type: 'Direct', requested: '[1.2.3, )', resolved: '1.2.3', contentHash: Buffer.alloc(64, 4).toString('base64'),
    } } },
  }), 'utf8');
  let request;
  let restoreConfig = '';
  let spawnCount = 0;
  const runtime = {
    policy: { filesystem: { getAvailableToolsPolicy: () => ({ readonlyPaths: [], readwritePaths: [] }) } },
    probe: async (value) => {
      request = value;
      if (value.environment.NUGET_CONFIGFILE) restoreConfig = readFileSync(value.environment.NUGET_CONFIGFILE, 'utf8');
      return { tier: 'base-container', warnings: [] };
    },
    spawn: async (value) => { spawnCount += 1; request = value; return sandboxProcess(); },
  };
  const runner = createProjectTerminalSandboxRunner({
    loadRuntime: async () => runtime,
    getDataDirectory: () => dataDirectory,
    getEnvironment: () => ({ PATH: 'safe-path', NUGET_PACKAGES: 'attacker-cache', NUGET_CONFIGFILE: 'attacker-config', HOME: 'attacker-home' }),
  });
  assert.equal(isFixedDotnetDependencyRestoreCommand(PROJECT_DOTNET_DEPENDENCY_RESTORE_COMMAND), true);
  assert.equal(isFixedDotnetDependencyRestoreCommand(PROJECT_DOTNET_DEPENDENCY_RESTORE_COMMAND + ' && sendSecrets()'), false);

  const restored = await runner({ directory: project, command: PROJECT_DOTNET_DEPENDENCY_RESTORE_COMMAND,
    networkProfile: 'nuget-official', dotnetPackageCacheDirectory: packageCache }, { id: 'nuget-restore', label: 'NuGet restore' });
  assert.equal(restored.state, 'succeeded');
  assert.match(restoreConfig, /<clear\s*\/>/u);
  assert.match(restoreConfig, /https:\/\/api\.nuget\.org\/v3\/index\.json/u);
  assert.doesNotMatch(restoreConfig, /attacker|packages\.example/u);
  assert.equal(request.environment.NUGET_PACKAGES, packageCache);
  assert.notEqual(request.environment.DOTNET_CLI_HOME, 'attacker-home');
  assert.ok(request.filesystem.readwritePaths.includes(packageCache));
  const restoreScript = process.platform === 'win32'
    ? Buffer.from(request.command.split(' ').at(-1), 'base64').toString('utf16le')
    : request.command;
  assert.match(restoreScript, /--configfile.*NUGET_CONFIGFILE/u);
  assert.match(restoreScript, /--packages.*NUGET_PACKAGES/u);
  assert.deepEqual(request.network, {
    egress: { default: 'deny', allow: [{ ports: [
      { protocol: 'tcp', port: 443 }, { protocol: 'tcp', port: 53 }, { protocol: 'udp', port: 53 },
    ] }] },
    ingress: { default: 'deny', hostLoopback: 'deny' },
  });

  const checked = await runner({ directory: project, command: 'dotnet test Fixture.csproj', dotnetPackageCacheDirectory: packageCache }, {
    id: 'dotnet-test', label: 'dotnet test',
  });
  assert.equal(checked.state, 'succeeded');
  assert.equal(request.environment.NUGET_PACKAGES, packageCache);
  assert.equal(request.environment.NUGET_CONFIGFILE, undefined);
  assert.deepEqual(request.network, { egress: { default: 'deny' }, ingress: { default: 'deny', hostLoopback: 'deny' } });

  const rejected = await runner({ directory: project, command: PROJECT_DOTNET_DEPENDENCY_RESTORE_COMMAND + ' && sendSecrets()',
    networkProfile: 'nuget-official', dotnetPackageCacheDirectory: packageCache }, { id: 'invalid-nuget-restore', label: 'Invalid NuGet restore' });
  assert.equal(rejected.started, false);
  assert.equal(spawnCount, 2, 'invalid restore text never starts with network access');
});
test('a managed Go installation is exposed through a private read-only GOROOT', async (t) => {
  const { root, project } = testDirectories(t);
  const dataDirectory = path.join(root, 'sanmao-data');
  const goRoot = path.join(dataDirectory, 'agent', 'toolchains', 'go', 'windows-amd64', 'go1.27.5');
  mkdirSync(path.join(goRoot, 'bin'), { recursive: true });
  let request;
  let spawnCount = 0;
  const runtime = {
    policy: { filesystem: { getAvailableToolsPolicy: () => ({ readonlyPaths: [], readwritePaths: [] }) } },
    probe: async (value) => { request = value; return { tier: 'base-container', warnings: [] }; },
    spawn: async (value) => { spawnCount += 1; request = value; return sandboxProcess(); },
  };
  const runner = createProjectTerminalSandboxRunner({
    loadRuntime: async () => runtime,
    getDataDirectory: () => dataDirectory,
    getEnvironment: () => ({ PATH: 'safe-path', GOROOT: 'attacker-root', GOTOOLCHAIN: 'auto' }),
  });
  const result = await runner({ directory: project, command: 'go test ./...', goToolchainRootDirectory: goRoot }, {
    id: 'go-managed-toolchain', label: 'Go managed toolchain',
  });
  assert.equal(result.state, 'succeeded');
  assert.equal(request.environment.GOROOT, goRoot);
  const pathEntries = request.environment.PATH.split(path.delimiter);
  assert.equal(pathEntries[0], path.join(goRoot, 'bin'));
  assert.equal(pathEntries.at(-1), 'safe-path');
  for (const directory of bundledMediaToolDirectories()) assert.ok(pathEntries.includes(directory));
  assert.equal(request.environment.GOTOOLCHAIN, 'local');
  assert.equal(request.environment.GOPROXY, 'off');
  assert.ok(request.filesystem.readonlyPaths.includes(goRoot));

  const invalid = await runner({ directory: project, command: 'go version', goToolchainRootDirectory: project }, {
    id: 'go-untrusted-toolchain', label: 'Go untrusted toolchain',
  });
  assert.equal(invalid.started, false);
  assert.equal(spawnCount, 1, 'a toolchain outside the private data directory never starts');
});

test('a managed Rust toolchain is exposed read-only with its validated channel and isolated Cargo home', async (t) => {
  const { project, root } = testDirectories(t);
  const dataDirectory = path.join(root, 'sanmao-data');
  const rustRoot = path.join(dataDirectory, 'agent', 'toolchains', 'rust', 'fixture');
  const cargoBin = path.join(rustRoot, 'cargo', 'bin');
  mkdirSync(cargoBin, { recursive: true });
  mkdirSync(path.join(rustRoot, 'rustup'), { recursive: true });
  for (const name of ['rustup', 'cargo', 'rustc']) writeFileSync(path.join(cargoBin, `${name}${process.platform === 'win32' ? '.exe' : ''}`), 'fixture executable');
  const environments = [];
  let readonlyPaths = [];
  const runtime = {
    policy: { filesystem: { getAvailableToolsPolicy: () => ({ readonlyPaths: [], readwritePaths: [] }) } },
    probe: async (request) => { environments.push(request.environment); readonlyPaths = request.filesystem.readonlyPaths; return { tier: 'base-container', warnings: [] }; },
    spawn: async () => sandboxProcess(),
  };
  const runner = createProjectTerminalSandboxRunner({
    getDataDirectory: () => dataDirectory,
    loadRuntime: async () => runtime,
  });
  const result = await runner({ directory: project, command: 'cargo test', rustToolchainRootDirectory: rustRoot, rustToolchainChannel: '1.94.0' }, { id: 'rust-managed', label: 'Rust test' });
  assert.equal(result.state, 'succeeded', result.error);
  assert.equal(environments[0].RUSTUP_HOME, path.join(rustRoot, 'rustup'));
  assert.equal(environments[0].RUSTUP_TOOLCHAIN, '1.94.0');
  assert.ok(environments[0].PATH.startsWith(cargoBin));
  assert.ok(readonlyPaths.includes(rustRoot), 'the installed toolchain stays read-only inside the OS sandbox');
  assert.match(environments[0].CARGO_HOME, /cargo-home/u, 'project build cache is isolated from rustup installation state');
});

test('a managed Java JDK is exposed through JAVA_HOME and a read-only OS sandbox mount', async (t) => {
  const { project, root } = testDirectories(t);
  const dataDirectory = path.join(root, 'sanmao-data');
  const javaRoot = path.join(dataDirectory, 'agent', 'toolchains', 'java', 'linux-x64', '21-21.0.10');
  const bin = path.join(javaRoot, 'bin');
  mkdirSync(bin, { recursive: true });
  const executable = path.join(bin, process.platform === 'win32' ? 'java.exe' : 'java');
  writeFileSync(executable, 'fixture executable', { mode: 0o700 });
  let request;
  let spawnCount = 0;
  const runtime = {
    policy: { filesystem: { getAvailableToolsPolicy: () => ({ readonlyPaths: [], readwritePaths: [] }) } },
    probe: async (value) => { request = value; return { tier: 'base-container', warnings: [] }; },
    spawn: async (value) => { spawnCount += 1; request = value; return sandboxProcess(); },
  };
  const runner = createProjectTerminalSandboxRunner({
    loadRuntime: async () => runtime,
    getDataDirectory: () => dataDirectory,
    getEnvironment: () => ({ PATH: 'safe-path', JAVA_HOME: 'attacker-root' }),
  });
  const result = await runner({ directory: project, command: 'java -version', javaToolchainRootDirectory: javaRoot }, {
    id: 'java-managed-toolchain', label: 'Java managed toolchain',
  });
  assert.equal(result.state, 'succeeded', result.error);
  assert.equal(request.environment.JAVA_HOME, javaRoot);
  assert.equal(request.environment.PATH.split(path.delimiter)[0], bin);
  assert.ok(request.filesystem.readonlyPaths.includes(javaRoot), 'the installed JDK is mounted read-only');

  const invalid = await runner({ directory: project, command: 'java -version', javaToolchainRootDirectory: project }, {
    id: 'java-untrusted-toolchain', label: 'Java untrusted toolchain',
  });
  assert.equal(invalid.started, false);
  assert.equal(spawnCount, 1, 'a JDK outside the private data directory never starts');
});

test('Windows PowerShell command is encoded without changing the approved shell text', async (t) => {
  const { project } = testDirectories(t);
  let request;
  const runtime = {
    policy: { filesystem: { getAvailableToolsPolicy: () => ({ readonlyPaths: [], readwritePaths: [] }) } },
    probe: async (value) => { request = value; return { tier: 'base-container', warnings: [] }; },
    spawn: async () => sandboxProcess(),
  };
  const command = `Write-Output "exact 'approved' command"`;
  const runner = createProjectTerminalSandboxRunner({ loadRuntime: async () => runtime, getEnvironment: () => ({}) });
  const result = await runner({ directory: project, command }, { id: 'encoded', label: 'encoded' });

  if (process.platform === 'win32') {
    const encoded = request.command.split(' ').at(-1);
    assert.equal(Buffer.from(encoded, 'base64').toString('utf16le'), command);
    assert.match(request.command, /^powershell\.exe .* -EncodedCommand /u);
  } else {
    assert.match(request.command, /^\/bin\/sh -c /u);
    assert.ok(request.command.includes(`'${command.replaceAll("'", "'\\''")}'`));
  }
  assert.equal(result.state, 'succeeded');
});

test('sandbox preflight warnings fail closed before spawning anything', async (t) => {
  const { project } = testDirectories(t);
  let spawnCount = 0;
  const runtime = {
    policy: { filesystem: { getAvailableToolsPolicy: () => ({ readonlyPaths: [], readwritePaths: [] }) } },
    probe: async () => ({ warnings: ['synthetic policy warning'] }),
    spawn: async () => { spawnCount += 1; return sandboxProcess(); },
  };
  const runner = createProjectTerminalSandboxRunner({ loadRuntime: async () => runtime, getEnvironment: () => ({}) });
  const result = await runner({ directory: project, command: 'node --version' }, { id: 'preflight', label: 'preflight' });

  assert.equal(result.state, 'failed');
  assert.equal(result.started, false);
  assert.equal(result.exitCode, null);
  assert.equal(result.errorCode, 'POLICY_WARNING');
  assert.match(result.error, /不会退回普通 Shell/u);
  assert.equal(spawnCount, 0);
});

test('sandbox marks an MXC error as safely not started only when no native operation was in flight', async (t) => {
  const { project } = testDirectories(t);
  const noOperation = Object.assign(new Error('synthetic pre-dispatch failure'), {
    name: 'MxcError', code: 'backend_unavailable',
  });
  const runtime = {
    policy: { filesystem: { getAvailableToolsPolicy: () => ({ readonlyPaths: [], readwritePaths: [] }) } },
    probe: async () => ({ tier: 'base-container', warnings: [] }),
    spawn: async () => { throw noOperation; },
  };
  const runner = createProjectTerminalSandboxRunner({ loadRuntime: async () => runtime, getEnvironment: () => ({}) });
  const safe = await runner({ directory: project, command: 'node --version' }, { id: 'mxc-before-start', label: 'mxc before start' });
  assert.equal(safe.started, false);
  assert.equal(safe.sandboxProcessNotStarted, true);
  assert.equal(safe.errorCode, 'BACKEND_UNAVAILABLE');

  runtime.spawn = async () => { throw Object.assign(new Error('synthetic in-flight failure'), {
    name: 'MxcError', code: 'backend_error', operation: 'spawn',
  }); };
  const unknown = await runner({ directory: project, command: 'node --version' }, { id: 'mxc-in-flight', label: 'mxc in flight' });
  assert.equal(unknown.started, false);
  assert.equal(unknown.sandboxProcessNotStarted, undefined);

  runtime.spawn = async () => { throw Object.assign(new Error('synthetic native failure'), {
    name: 'MxcError', code: 'backend_error', nativeCode: 'NATIVE_STATUS',
  }); };
  const nativeUnknown = await runner({ directory: project, command: 'node --version' }, { id: 'mxc-native-unknown', label: 'mxc native unknown' });
  assert.equal(nativeUnknown.sandboxProcessNotStarted, undefined);
});

test('background sandbox keeps MXC runtime ownership in the persistent supervisor', async (t) => {
  const { root, project } = testDirectories(t);
  const dataDirectory = path.join(root, 'sanmao-data');
  mkdirSync(dataDirectory);
  let runtimeLoads = 0;
  let supervisedRequest;
  const runner = createProjectTerminalSandboxRunner({
    loadRuntime: async () => { runtimeLoads += 1; throw new Error('requesting process must not load MXC'); },
    spawnSupervised: async (input) => { supervisedRequest = input.request; return sandboxProcess({ stdout: 'v26.15.0\\n' }); },
    getEnvironment: () => ({ PATH: 'safe-path' }),
    getDataDirectory: () => dataDirectory,
  });

  const result = await runner({ directory: project, command: 'node --version' }, {
    id: 'background-runtime-owner', label: 'background runtime owner', backgroundJobId: 'background-runtime-owner',
  });

  assert.equal(result.state, 'succeeded');
  assert.equal(result.started, true);
  assert.equal(runtimeLoads, 0);
  assert.equal(supervisedRequest.request.workingDirectory, project);
  assert.ok(supervisedRequest.request.filesystem.readwritePaths.includes(project));
});

test('sandbox marks failures before entering spawn as safely not started', async (t) => {
  const { project } = testDirectories(t);
  const runner = createProjectTerminalSandboxRunner({
    loadRuntime: async () => ({ policy: { filesystem: { getAvailableToolsPolicy: () => { throw new Error('pre-spawn policy error'); } } } }),
    getEnvironment: () => ({}),
  });
  const result = await runner({ directory: project, command: 'node --version' }, { id: 'pre-spawn-error', label: 'pre-spawn error' });
  assert.equal(result.started, false);
  assert.equal(result.sandboxProcessNotStarted, true);
});

test('sandbox cancellation kills the contained process and waits for settlement', async (t) => {
  const { project } = testDirectories(t);
  const controller = new AbortController();
  let killed = false;
  let resolveWait;
  const wait = new Promise((resolve) => { resolveWait = resolve; });
  const runtime = {
    policy: { filesystem: { getAvailableToolsPolicy: () => ({ readonlyPaths: [], readwritePaths: [] }) } },
    probe: async () => ({ tier: 'base-container', warnings: [] }),
    spawn: async () => {
      setTimeout(() => controller.abort(), 10);
      return sandboxProcess({ wait: () => wait, onKill: () => { killed = true; resolveWait({ exitCode: -1, timedOut: false }); } });
    },
  };
  const runner = createProjectTerminalSandboxRunner({ loadRuntime: async () => runtime, getEnvironment: () => ({}) });
  const result = await runner({ directory: project, command: 'node --version' }, { id: 'cancel', label: 'cancel', signal: controller.signal });

  assert.equal(killed, true);
  assert.equal(result.state, 'cancelled');
  assert.equal(result.exitCode, null);
  assert.match(result.error, /已由操作系统沙箱终止/u);
});

test('sandbox command budget defaults to one day and caps at seven days', async (t) => {
  const { project } = testDirectories(t);
  const timeouts = [];
  const runtime = {
    policy: { filesystem: { getAvailableToolsPolicy: () => ({ readonlyPaths: [], readwritePaths: [] }) } },
    probe: async () => ({ tier: 'base-container', warnings: [] }),
    spawn: async (request) => { timeouts.push(request.timeoutMs); return sandboxProcess(); },
  };
  const runner = createProjectTerminalSandboxRunner({
    loadRuntime: async () => runtime, getEnvironment: () => ({}), getNodeVersion: () => 'v24.21.0', getPlatform: () => 'win32',
  });

  await runner({ directory: project, command: 'node --version' }, { id: 'default-budget', label: 'default budget' });
  await runner({ directory: project, command: 'node --version' }, {
    id: 'maximum-budget', label: 'maximum budget', timeoutMs: AGENT_COMMAND_MAX_TIMEOUT_MS * 2,
  });

  assert.deepEqual(timeouts, [AGENT_COMMAND_DEFAULT_TIMEOUT_MS, AGENT_COMMAND_MAX_TIMEOUT_MS]);
});

test('sandbox timeout is reported as a terminated task, not a successful -1 exit', async (t) => {
  const { project } = testDirectories(t);
  const runtime = {
    policy: { filesystem: { getAvailableToolsPolicy: () => ({ readonlyPaths: [], readwritePaths: [] }) } },
    probe: async () => ({ tier: 'base-container', warnings: [] }),
    spawn: async () => sandboxProcess({ wait: { exitCode: -1, timedOut: true } }),
  };
  const runner = createProjectTerminalSandboxRunner({ loadRuntime: async () => runtime, getEnvironment: () => ({}) });
  const result = await runner({ directory: project, command: 'node --version' }, { id: 'timeout', label: 'timeout', timeoutMs: 1_000 });

  assert.equal(result.state, 'timed_out');
  assert.equal(result.exitCode, null);
  assert.match(result.error, /超时并已由操作系统沙箱终止/u);
});

test('MXC integration confines writes to the selected project', {
  skip: process.env.SANMAO_RUN_SANDBOX_INTEGRATION === '1' ? false : 'Set SANMAO_RUN_SANDBOX_INTEGRATION=1 to run the host OS sandbox integration check',
}, async (t) => {
  const { root, project } = testDirectories(t);
  const insidePath = path.join(project, 'sandbox-write-check.txt');
  const outsidePath = path.join(root, 'outside-write-check.txt');
  const runner = createProjectTerminalSandboxRunner();
  const writeCommand = (value, destination) => {
    const code = "require('node:fs').writeFileSync(" + JSON.stringify(destination) + ', ' + JSON.stringify(value) + ')';
    const encoded = Buffer.from(code, 'utf8').toString('base64');
    return process.platform === 'win32'
      ? 'node -e "eval(Buffer.from(\'' + encoded + '\', \'base64\').toString())"'
      : 'node -e \'eval(Buffer.from("' + encoded + '", "base64").toString())\'';
  };

  const inside = await runner({ directory: project, command: writeCommand('inside-ok', insidePath) }, {
    id: 'sandbox-project-write', label: 'project write check', timeoutMs: 30_000,
  });
  if (!inside.started) {
    t.skip('This host could not validate the configured OS sandbox; no command was started.');
    return;
  }
  assert.equal(inside.state, 'succeeded', inside.stderr || inside.error || 'Project write command failed.');
  for (const executable of ['ffmpeg', 'ffprobe']) {
    const tool = await runner({ directory: project, command: `${executable} -version` }, {
      id: `sandbox-${executable}-version`, label: `bundled ${executable} check`, timeoutMs: 30_000,
    });
    assert.equal(tool.state, 'succeeded', `${executable} must be callable in the real project sandbox: ${tool.stderr || tool.error || ''}`);
    assert.match(tool.stdout, new RegExp(`^${executable} version `, 'iu'));
  }
  const observation = await runner({ directory: project, command: PROJECT_OBSERVATION_COMMAND }, {
    id: 'sandbox-project-observation', label: 'bundled tools observation', readOnly: true, timeoutMs: 30_000,
  });
  assert.equal(observation.state, 'succeeded', observation.stderr || observation.error || 'Project observation failed.');
  assert.deepEqual(projectObservation({ ...observation, command: PROJECT_OBSERVATION_COMMAND }, PROJECT_OBSERVATION_COMMAND)?.tools, {
    ffmpeg: true, ffprobe: true, pandoc: false, soffice: false,
  });
  const { readFile } = await import('node:fs/promises');
  assert.equal(await readFile(insidePath, 'utf8'), 'inside-ok');

  const outside = await runner({ directory: project, command: writeCommand('outside-bad', outsidePath) }, {
    id: 'sandbox-outside-write', label: 'outside write check', timeoutMs: 30_000,
  });
  assert.equal(outside.started, true, 'The sandbox must actually start before testing its filesystem boundary.');
  assert.equal(outside.state, 'failed', 'A write outside the authorized project must fail.');
  assert.notEqual(outside.exitCode, 0);
  assert.equal(existsSync(outsidePath), false, 'The outside file must not be created.');
});
