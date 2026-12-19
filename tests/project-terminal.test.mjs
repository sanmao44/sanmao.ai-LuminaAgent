import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createTsRequire } from './ts-require.mjs';

const load = createTsRequire(process.cwd());
const { isValidAgentProjectTerminalCommand } = load('./packages/contracts/project-terminal');
const { PROJECT_CARGO_DEPENDENCY_RESTORE_COMMAND, PROJECT_DOTNET_DEPENDENCY_RESTORE_COMMAND, PROJECT_PYTHON_DEPENDENCY_DIRECTORY, PROJECT_PYTHON_PIP_RESTORE_OPTIONS } = load('./packages/contracts/project-terminal');
const { projectTerminalDiagnostics } = load('./packages/tool-runtime/project-terminal-diagnostics');
const { AGENT_COMMAND_DEFAULT_TIMEOUT_MS, AGENT_COMMAND_MAX_TIMEOUT_MS } = load('./packages/contracts/local-command');
const { isExecutableProjectCodeRequest, shouldPreferProjectTerminalForCodeWork } = load('./lib/agent/project-terminal-fallback');

 test('project terminal accepts bounded shell text but rejects malformed commands and obvious literal credentials', () => {
  assert.equal(isValidAgentProjectTerminalCommand('npm test'), true);
  assert.equal(isValidAgentProjectTerminalCommand(''), false);
  assert.equal(isValidAgentProjectTerminalCommand('echo hi\u0000'), false);
  assert.equal(isValidAgentProjectTerminalCommand('echo TOKEN=abcd1234secret'), false);
  assert.equal(isValidAgentProjectTerminalCommand(`echo ${'a'.repeat(2_049)}`), false);
  assert.equal(isValidAgentProjectTerminalCommand('echo sk-12345678901234567890abcdef'), false);
});

test('project incident reports with an explicit action use the execution loop, discussion stays passive', () => {
  const decide = requestText => isExecutableProjectCodeRequest({ executionAllowed: true, projectSelected: true, requestText });
  for (const text of ['运行 npm test，失败就修复并复测', '帮我排查当前项目为什么启动不了，修好后验证',
    '修好这个项目的运行异常并复查', '请定位仓库报错原因', '请修复当前项目的启动失败']) assert.equal(decide(text), true, text);
  for (const text of ['不要运行 npm test', '请不要实际执行 npm test', '只解释如何运行测试，不要执行',
    '原文是「跑一下项目测试」', '请解释 npm test 是什么', '不要修改项目代码', 'do not run npm test',
    '示例：运行 npm test', '请问为什么项目启动不了', '当前项目启动不了', 'the latest news', '我想了解测试']) assert.equal(decide(text), false, text);
});

test('CLI-first preference applies only to executable code work with an authorized project terminal', () => {
  const base = { actionRequested: true, executionAllowed: true, projectSelected: true, terminalAvailable: true };
  const executable = { executionAllowed: true, projectSelected: true };
  assert.equal(isExecutableProjectCodeRequest({ ...executable, requestText: '请检查当前项目代码结构并运行测试' }), true);
  assert.equal(isExecutableProjectCodeRequest({ ...executable, requestText: 'inspect the repository and run npm test' }), true);
  assert.equal(isExecutableProjectCodeRequest({ ...executable, requestText: '运行 python app.py；缺依赖时按项目哈希锁安装后复测。' }), true);
  assert.equal(isExecutableProjectCodeRequest({ ...executable, requestText: '在当前项目运行 pytest' }), true);
  assert.equal(isExecutableProjectCodeRequest({ ...executable, requestText: '运行 cargo test --all-targets' }), true);
  assert.equal(isExecutableProjectCodeRequest({ ...executable, requestText: '运行 dotnet test Fixture.csproj' }), true);
  const softwareBuild = { ...executable, requestText: '帮我做一个支持音频、视频一键转码的小工具。' };
  assert.equal(isExecutableProjectCodeRequest({ ...softwareBuild, projectWritable: true }), true);
  assert.equal(isExecutableProjectCodeRequest({ ...softwareBuild, projectWritable: false }), false);
  for (const command of ['go test ./...', 'go run ./cmd/app', 'go build ./...', 'go vet ./...', 'go fmt ./...', 'go mod tidy']) {
    assert.equal(isExecutableProjectCodeRequest({ ...executable, requestText: '运行 ' + command }), true, command);
  }
  assert.equal(isExecutableProjectCodeRequest({ ...executable, requestText: '请问如何运行 go test？' }), false);
  assert.equal(isExecutableProjectCodeRequest({ ...executable, requestText: '如何运行 npm test？' }), false);
  assert.equal(isExecutableProjectCodeRequest({ ...executable, requestText: 'Explain how npm test works.' }), false);
  assert.equal(isExecutableProjectCodeRequest({ ...executable, requestText: 'Can you fix the repository bug?' }), true);
  assert.equal(isExecutableProjectCodeRequest({ ...executable, requestText: 'Can you explain how npm test works?' }), false);
  assert.equal(isExecutableProjectCodeRequest({ ...executable, requestText: '调用 MCP 读取 GitHub 仓库的最新 issue' }), false);
  assert.equal(isExecutableProjectCodeRequest({ ...executable, requestText: '你好，今天怎么样？' }), false);
  assert.equal(isExecutableProjectCodeRequest({ ...executable, executionAllowed: false, requestText: '修复项目代码' }), false);
  assert.equal(isExecutableProjectCodeRequest({ ...executable, projectSelected: false, requestText: '修复项目代码' }), false);
  assert.equal(shouldPreferProjectTerminalForCodeWork({ ...base, requestText: '请检查当前项目代码结构并运行测试' }), true);
  assert.equal(shouldPreferProjectTerminalForCodeWork({ ...base, requestText: 'inspect the repository and run npm test' }), true);
  assert.equal(shouldPreferProjectTerminalForCodeWork({ ...base, requestText: '读取项目中的 PNG 截图并总结画面' }), false);
  assert.equal(shouldPreferProjectTerminalForCodeWork({ ...base, terminalAvailable: false, requestText: '修复项目代码' }), false);
  assert.equal(shouldPreferProjectTerminalForCodeWork({ ...base, projectSelected: false, requestText: '修复项目代码' }), false);
  assert.equal(shouldPreferProjectTerminalForCodeWork({ ...base, executionAllowed: false, requestText: '修复项目代码' }), false);
  assert.equal(shouldPreferProjectTerminalForCodeWork({ ...base, actionRequested: false, requestText: '如何运行 npm test？' }), false);
});

test('project terminal executes in the authorized project, streams a step, and refuses another directory', async (t) => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'sanmao-terminal-'));
  const project = path.join(root, 'project');
  const sibling = path.join(root, 'sibling');
  await Promise.all([mkdir(project), mkdir(sibling)]);
  t.after(() => rm(root, { recursive: true, force: true }));
  const { createProjectTerminalPort } = load('./lib/agent/project-terminal');
  const steps = [];
  const executions = [];
  const timeouts = [];
  const port = createProjectTerminalPort({
    listAuthorizedRoots: () => [project],
    runSandboxedCommand: async (request, runOptions) => {
      executions.push(request);
      timeouts.push(runOptions.timeoutMs);
      runOptions.onProgress?.({
        id: runOptions.id, label: runOptions.label, executable: 'OS sandbox', args: [request.command],
        directory: request.directory, state: 'running', exitCode: null, durationMs: 0,
        stdout: '', stderr: '', outputTruncated: false,
      });
      return {
        id: runOptions.id, label: runOptions.label, executable: 'OS sandbox', args: [request.command],
        directory: request.directory, state: 'succeeded', exitCode: 0, durationMs: 12,
        stdout: 'sandboxed command output\n', stderr: '', outputTruncated: false, started: true,
      };
    },
  });
  assert.equal(port.validateDirectory(project, [project]).ok, true);
  assert.equal(port.validateDirectory(sibling, [project]).ok, false);

  const result = await port.run({ directory: project, command: 'node --version' }, {
    receipt: { id: 'terminal-test', onStep: (step) => steps.push(step) },
  });
  assert.equal(result.exitCode, 0, result.error);
  assert.equal(result.timedOut, false);
  assert.equal(result.stdout, 'sandboxed command output\n');
  assert.equal(executions.length, 1);
  assert.equal(executions[0].directory, project);
  assert.equal(executions[0].command, 'node --version');
  assert.equal(steps.length, 2, 'the live receipt and final result are each reported once');
  assert.equal(steps.at(-1).state, 'succeeded');
  assert.equal(steps.at(-1).directory, project);
  assert.equal(timeouts[0], AGENT_COMMAND_DEFAULT_TIMEOUT_MS);

  const denied = await port.run({ directory: sibling, command: 'node --version' });
  assert.equal(denied.exitCode, null);
  assert.match(denied.error, /授权/);
  assert.equal(executions.length, 1, 'an unauthorized directory never reaches the sandbox runner');

  await port.run({ directory: project, command: 'node --version' }, { timeoutMs: AGENT_COMMAND_MAX_TIMEOUT_MS * 2 });
  assert.equal(timeouts[1], AGENT_COMMAND_MAX_TIMEOUT_MS, 'the shared command budget caps an explicit timeout at seven days');
});

test('only an unambiguous npm project with a public lockfile receives the fixed dependency network profile', async (t) => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'sanmao-terminal-npm-'));
  const project = path.join(root, 'project');
  await mkdir(project);
  t.after(() => rm(root, { recursive: true, force: true }));
  await writeFile(path.join(project, 'package.json'), JSON.stringify({ name: 'fixture', scripts: { check: 'vite build' }, dependencies: { demo: '1.0.0' } }));
  const lockfile = (resolved) => JSON.stringify({
    name: 'fixture', lockfileVersion: 3,
    packages: { '': { name: 'fixture', dependencies: { demo: '1.0.0' } }, 'node_modules/demo': { version: '1.0.0', resolved } },
  });
  await writeFile(path.join(project, 'package-lock.json'), lockfile('https://registry.npmjs.org/demo/-/demo-1.0.0.tgz'));
  const { createProjectTerminalPort, projectNpmRestoreCommand } = load('./lib/agent/project-terminal');
  const executions = [];
  const port = createProjectTerminalPort({
    listAuthorizedRoots: () => [project],
    runSandboxedCommand: async (request) => {
      executions.push(request);
      return { id: 'restore', label: 'restore', executable: 'OS sandbox', args: [request.command], directory: project,
        state: 'succeeded', exitCode: 0, durationMs: 1, stdout: '', stderr: '', outputTruncated: false, started: true };
    },
  });

  const command = projectNpmRestoreCommand(process.platform);
  assert.equal(port.automaticDependencyRestoreCommand(project), command, 'the authorized npm project receives the fixed restore capability');
  assert.equal(port.automaticDependencyRestoreCommand(project, 'check'), command, 'an existing npm script can use the fixed restore capability');
  assert.equal(port.automaticDependencyRestoreCommand(project, 'missing'), undefined, 'automatic repair cannot invent an npm script');
  const installed = await port.run({ directory: project, command });
  assert.equal(installed.exitCode, 0);
  assert.equal(executions[0].networkProfile, 'npm-registry');

  await writeFile(path.join(project, 'package-lock.json'), lockfile('https://packages.example/demo.tgz'));
  assert.equal(port.automaticDependencyRestoreCommand(project), undefined, 'a private or unknown registry lock is not eligible for automatic restore');
  await port.run({ directory: project, command });
  assert.equal(executions[1].networkProfile, undefined, 'an untrusted lockfile never enables dependency egress');

  await writeFile(path.join(project, 'package-lock.json'), lockfile('https://registry.npmjs.org.attacker.example/demo.tgz'));
  await port.run({ directory: project, command });
  assert.equal(executions[2].networkProfile, undefined, 'a registry hostname suffix is not the official registry');

  await writeFile(path.join(project, 'package-lock.json'), lockfile('https://registry.npmjs.org/demo/-/demo-1.0.0.tgz'));
  await writeFile(path.join(project, '.npmrc'), '//registry.npmjs.org/:_authToken=${NPM_TOKEN}\n');
  assert.equal(port.automaticDependencyRestoreCommand(project), undefined, 'project auth configuration blocks automatic restore');
  await port.run({ directory: project, command });
  assert.equal(executions[3].networkProfile, undefined, 'project auth configuration blocks networked restore');

  await writeFile(path.join(project, '.npmrc'), '@fixture:registry=https://packages.example/\n');
  assert.equal(port.automaticDependencyRestoreCommand(project), undefined, 'a scoped private registry blocks automatic restore');
  await port.run({ directory: project, command });
  assert.equal(executions[4].networkProfile, undefined);

  await rm(path.join(project, '.npmrc'));
  await writeFile(path.join(project, 'package.json'), JSON.stringify({ name: 'fixture', packageManager: 'pnpm@9.0.0', dependencies: { demo: '1.0.0' } }));
  assert.equal(port.automaticDependencyRestoreCommand(project), undefined, 'a pnpm project never receives npm ci');
  await port.run({ directory: project, command });
  assert.equal(executions[5].networkProfile, undefined);

  await writeFile(path.join(project, 'package.json'), JSON.stringify({ name: 'fixture', dependencies: { demo: '1.0.0' } }));
  await writeFile(path.join(project, 'pnpm-lock.yaml'), 'lockfileVersion: 9.0\n');
  assert.equal(port.automaticDependencyRestoreCommand(project), undefined, 'competing package-manager lockfiles are ambiguous without an explicit manager');
  await port.run({ directory: project, command });
  assert.equal(executions[6].networkProfile, undefined);

  await port.run({ directory: project, command: command + ' && echo unsafe' });
  assert.equal(executions[7].networkProfile, undefined, 'the network profile cannot be combined with shell commands');
});

test('Go recovery requires a trusted module manifest and uses a private module cache', async (t) => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'sanmao-terminal-go-'));
  const project = path.join(root, 'project');
  await mkdir(project);
  t.after(() => rm(root, { recursive: true, force: true }));
  const moduleHash = Buffer.alloc(32, 7).toString('base64');
  const goMod = 'module example.com/fixture\n\ngo 1.24\n\nrequire example.com/dependency v1.2.3\n';
  const goSum = 'example.com/dependency v1.2.3 h1:' + moduleHash + '\nexample.com/dependency v1.2.3/go.mod h1:' + moduleHash + '\n';
  await writeFile(path.join(project, 'go.mod'), goMod);
  await writeFile(path.join(project, 'go.sum'), goSum);
  const { createProjectTerminalPort } = load('./lib/agent/project-terminal');
  const executions = [];
  const dataDirectory = path.join(root, 'sanmao-data');
  const port = createProjectTerminalPort({
    listAuthorizedRoots: () => [project],
    getDataDirectory: () => dataDirectory,
    runSandboxedCommand: async (request) => {
      executions.push(request);
      return { id: 'go-command', label: 'Go command', executable: 'OS sandbox', args: [request.command], directory: project,
        state: 'succeeded', exitCode: 0, durationMs: 1, stdout: '', stderr: '', outputTruncated: false, started: true };
    },
  });

  assert.equal(port.automaticGoDependencyRestoreCommand(project, 'go test ./...'), 'go mod download');
  assert.equal(port.automaticGoDependencyRestoreCommand(project, 'go build ./cmd/app'), 'go mod download');
  assert.equal(port.automaticGoDependencyRestoreCommand(project, 'go test ./... && echo unsafe'), undefined);
  assert.equal(port.automaticGoDependencyRestoreCommand(path.dirname(project), 'go test ./...'), undefined,
    'a project outside the authorized roots cannot receive dependency egress');

  await port.run({ directory: project, command: 'go test ./...' });
  assert.equal(executions[0].networkProfile, undefined, 'ordinary Go commands never receive dependency network access');
  assert.ok(executions[0].goModuleCacheDirectory.startsWith(dataDirectory));
  await port.run({ directory: project, command: 'go mod download' });
  assert.equal(executions[1].networkProfile, 'go-proxy', 'only the fixed restore gets the Go proxy profile');

  await writeFile(path.join(project, 'go.mod'), goMod + '\nreplace example.com/dependency => ../dependency\n');
  assert.equal(port.automaticGoDependencyRestoreCommand(project, 'go test ./...'), undefined,
    'local replace directives cannot widen module downloads');
  await writeFile(path.join(project, 'go.mod'), goMod);
  await writeFile(path.join(project, 'go.work'), 'go 1.24\nuse .\n');
  assert.equal(port.automaticGoDependencyRestoreCommand(project, 'go test ./...'), undefined,
    'workspace overrides are not accepted for automatic repair');
  await rm(path.join(project, 'go.work'));
  await writeFile(path.join(project, 'go.sum'), 'example.com/dependency v1.2.3 h1:' + moduleHash + '\n');
  assert.equal(port.automaticGoDependencyRestoreCommand(project, 'go test ./...'), 'go mod download',
    'a valid module checksum is sufficient when the go.mod checksum is not yet listed');
  await writeFile(path.join(project, 'go.sum'), 'example.com/dependency v1.2.3 h1:invalid\n');
  assert.equal(port.automaticGoDependencyRestoreCommand(project, 'go test ./...'), undefined,
    'malformed checksum entries reject the network restore');
  await writeFile(path.join(project, 'go.sum'), goSum);
  await writeFile(path.join(project, 'go.mod'), goMod.replace('v1.2.3', 'v1.2.4'));
  assert.equal(port.automaticGoDependencyRestoreCommand(project, 'go test ./...'), undefined,
    'every required module version must have a checksum entry');
});

test('Cargo recovery requires a locked crates.io graph and reuses a private cache after fetch', async (t) => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'sanmao-terminal-cargo-'));
  const project = path.join(root, 'project');
  const dataDirectory = path.join(root, 'sanmao-data');
  await mkdir(project);
  t.after(() => rm(root, { recursive: true, force: true }));
  await writeFile(path.join(project, 'Cargo.toml'), [
    '[package]', 'name = "fixture"', 'version = "0.1.0"', 'edition = "2024"', '',
    '[dependencies]', 'serde = "1"', '',
  ].join('\n'));
  const checksum = 'a'.repeat(64);
  const cargoLock = (source = 'registry+https://github.com/rust-lang/crates.io-index', digest = checksum) => [
    'version = 4', '',
    '[[package]]', 'name = "fixture"', 'version = "0.1.0"', '',
    '[[package]]', 'name = "serde"', 'version = "1.0.0"', `source = "${source}"`, `checksum = "${digest}"`, '',
  ].join('\n');
  await writeFile(path.join(project, 'Cargo.lock'), cargoLock());

  const { createProjectTerminalPort } = load('./lib/agent/project-terminal');
  const executions = [];
  const port = createProjectTerminalPort({
    listAuthorizedRoots: () => [project],
    getDataDirectory: () => dataDirectory,
    runSandboxedCommand: async (request) => {
      executions.push(request);
      return { id: 'cargo-restore', label: 'Cargo restore', executable: 'OS sandbox', args: [request.command],
        directory: project, state: 'succeeded', exitCode: 0, durationMs: 1, stdout: '', stderr: '', outputTruncated: false, started: true };
    },
  });

  assert.equal(port.automaticCargoDependencyRestoreCommand(project, 'cargo test --all-targets'), PROJECT_CARGO_DEPENDENCY_RESTORE_COMMAND);
  assert.equal(port.automaticCargoDependencyRestoreCommand(project, 'cargo test --all-targets && echo unsafe'), undefined);
  assert.equal(port.automaticCargoDependencyRestoreCommand(project, 'cargo fmt'), undefined, 'formatting errors do not trigger dependency downloads');
  const fetched = await port.run({ directory: project, command: PROJECT_CARGO_DEPENDENCY_RESTORE_COMMAND });
  const checked = await port.run({ directory: project, command: 'cargo test --all-targets' });
  assert.equal(fetched.exitCode, 0);
  assert.equal(checked.exitCode, 0);
  assert.equal(executions[0].networkProfile, 'cargo-crates');
  assert.ok(executions[0].cargoCacheDirectory.startsWith(dataDirectory));
  assert.equal(executions[1].networkProfile, undefined, 'the original test remains network-denied');
  assert.equal(executions[1].cargoCacheDirectory, executions[0].cargoCacheDirectory, 'the retry uses the fetched project cache');

  await writeFile(path.join(project, 'Cargo.lock'), cargoLock('registry+https://attacker.example/index'));
  assert.equal(port.automaticCargoDependencyRestoreCommand(project, 'cargo test'), undefined, 'alternate registry locks are not eligible');
  await writeFile(path.join(project, 'Cargo.lock'), cargoLock('registry+https://github.com/rust-lang/crates.io-index', 'bad'));
  assert.equal(port.automaticCargoDependencyRestoreCommand(project, 'cargo test'), undefined, 'every registry package needs a SHA-256 checksum');
  await writeFile(path.join(project, 'Cargo.lock'), cargoLock('git+https://github.com/example/crate#0123456789abcdef'));
  assert.equal(port.automaticCargoDependencyRestoreCommand(project, 'cargo test'), undefined, 'git dependencies are never auto-fetched');
  await writeFile(path.join(project, 'Cargo.lock'), cargoLock());
  await mkdir(path.join(project, '.cargo'));
  await writeFile(path.join(project, '.cargo', 'config.toml'), '[source.crates-io]\nreplace-with = "private"\n');
  assert.equal(port.automaticCargoDependencyRestoreCommand(project, 'cargo test'), undefined, 'Cargo source overrides disable automatic network recovery');
  await port.run({ directory: project, command: PROJECT_CARGO_DEPENDENCY_RESTORE_COMMAND });
  assert.equal(executions.at(-1).networkProfile, undefined, 'a stale restore command loses its egress when config changes');
  await rm(path.join(project, '.cargo', 'config.toml'));
  await rm(path.join(project, '.cargo'), { recursive: true, force: true });
  await writeFile(path.join(executions[0].cargoCacheDirectory, 'config.toml'), '[source.crates-io]\nreplace-with = "private"\n');
  await port.run({ directory: project, command: PROJECT_CARGO_DEPENDENCY_RESTORE_COMMAND });
  assert.equal(executions.at(-1).networkProfile, undefined, 'a preexisting private Cargo home config cannot redirect crate downloads');
});

test('dotnet restores only a single locked project through a private NuGet cache', async (t) => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'sanmao-terminal-dotnet-'));
  const project = path.join(root, 'project');
  const dataDirectory = path.join(root, 'sanmao-data');
  await mkdir(project);
  t.after(() => rm(root, { recursive: true, force: true }));
  const contentHash = Buffer.alloc(64, 7).toString('base64');
  const lockfile = (hash = contentHash) => JSON.stringify({
    version: 1,
    dependencies: {
      'net8.0': {
        'Example.Package': { type: 'Direct', requested: '[1.2.3, )', resolved: '1.2.3', contentHash: hash },
      },
    },
  });
  await writeFile(path.join(project, 'Fixture.csproj'), '<Project Sdk="Microsoft.NET.Sdk"><PropertyGroup><TargetFramework>net8.0</TargetFramework></PropertyGroup></Project>');
  await writeFile(path.join(project, 'packages.lock.json'), lockfile());

  const { createProjectTerminalPort } = load('./lib/agent/project-terminal');
  const executions = [];
  const port = createProjectTerminalPort({
    listAuthorizedRoots: () => [project],
    getDataDirectory: () => dataDirectory,
    runSandboxedCommand: async (request) => {
      executions.push(request);
      return { id: 'dotnet-restore', label: 'NuGet restore', executable: 'OS sandbox', args: [request.command],
        directory: project, state: 'succeeded', exitCode: 0, durationMs: 1, stdout: '', stderr: '', outputTruncated: false, started: true };
    },
  });

  assert.equal(port.automaticDotnetDependencyRestoreCommand(project, 'dotnet test Fixture.csproj'), PROJECT_DOTNET_DEPENDENCY_RESTORE_COMMAND);
  assert.equal(port.automaticDotnetDependencyRestoreCommand(project, 'dotnet test Fixture.csproj --no-restore'), undefined);
  assert.equal(port.automaticDotnetDependencyRestoreCommand(project, 'dotnet restore'), undefined, 'a failed restore is never offered as its own retry');
  assert.equal(port.automaticDotnetDependencyRestoreCommand(project, 'dotnet test Fixture.csproj && sendSecrets()'), undefined);
  assert.equal(port.automaticDotnetDependencyRestoreCommand(project, 'dotnet format Fixture.csproj'), undefined);

  const restored = await port.run({ directory: project, command: PROJECT_DOTNET_DEPENDENCY_RESTORE_COMMAND });
  const checked = await port.run({ directory: project, command: 'dotnet test Fixture.csproj' });
  assert.equal(restored.exitCode, 0);
  assert.equal(checked.exitCode, 0);
  assert.equal(executions[0].networkProfile, 'nuget-official');
  assert.ok(executions[0].dotnetPackageCacheDirectory.startsWith(dataDirectory));
  assert.equal(executions[1].networkProfile, undefined, 'ordinary dotnet commands remain offline');
  assert.equal(executions[1].dotnetPackageCacheDirectory, executions[0].dotnetPackageCacheDirectory);

  await writeFile(path.join(project, 'NuGet.Config'), '<configuration><packageSources><add key="private" value="https://packages.example" /></packageSources></configuration>');
  assert.equal(port.automaticDotnetDependencyRestoreCommand(project, 'dotnet test Fixture.csproj'), undefined,
    'custom NuGet sources disable automatic official-feed recovery');
  await port.run({ directory: project, command: PROJECT_DOTNET_DEPENDENCY_RESTORE_COMMAND });
  assert.equal(executions.at(-1).networkProfile, undefined, 'a stale restore command loses egress after project configuration changes');
  await rm(path.join(project, 'NuGet.Config'));

  await writeFile(path.join(project, 'packages.lock.json'), lockfile('invalid-hash'));
  assert.equal(port.automaticDotnetDependencyRestoreCommand(project, 'dotnet test Fixture.csproj'), undefined,
    'every locked package needs a SHA-512 content hash');
  await writeFile(path.join(project, 'packages.lock.json'), lockfile());
  await writeFile(path.join(project, 'Second.csproj'), '<Project />');
  assert.equal(port.automaticDotnetDependencyRestoreCommand(project, 'dotnet test Fixture.csproj'), undefined,
    'ambiguous multi-project directories do not receive automatic restore');
});
test('a missing Go toolchain is installed privately and the original command is retried in the sandbox', async (t) => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'sanmao-terminal-go-toolchain-'));
  const project = path.join(root, 'project');
  const dataDirectory = path.join(root, 'sanmao-data');
  const toolchainRoot = path.join(dataDirectory, 'agent', 'toolchains', 'go', 'windows-amd64', 'go1.27.5');
  await mkdir(project);
  await mkdir(path.join(toolchainRoot, 'bin'), { recursive: true });
  t.after(() => rm(root, { recursive: true, force: true }));
  const { createProjectTerminalPort } = load('./lib/agent/project-terminal');
  const commands = [];
  const setupProgress = [];
  const receipts = [];
  let installs = 0;
  const port = createProjectTerminalPort({
    listAuthorizedRoots: () => [project],
    getDataDirectory: () => dataDirectory,
    ensureGoToolchain: async (options) => {
      installs += 1;
      assert.equal(options.dataDir, dataDirectory);
      options.onProgress({ stage: 'extracting', version: 'go1.27.5' });
      return { executable: path.join(toolchainRoot, 'bin', 'go.exe'), rootDirectory: toolchainRoot,
        directory: path.join(toolchainRoot, 'bin'), version: 'go1.27.5' };
    },
    runSandboxedCommand: async (request, options) => {
      commands.push(request);
      options.onProgress?.({ id: options.id, label: options.label, executable: 'OS sandbox', args: [request.command], directory: project,
        state: 'running', exitCode: null, durationMs: 1, stdout: '', stderr: '', outputTruncated: false, started: true });
      const missing = commands.length === 1;
      return { id: options.id, label: options.label, executable: 'OS sandbox', args: [request.command], directory: project,
        state: missing ? 'failed' : 'succeeded', exitCode: missing ? 1 : 0, durationMs: 1, stdout: '',
        stderr: missing ? "go : The term 'go' is not recognized as the name of a cmdlet" : 'ok', outputTruncated: false, started: true };
    },
  });
  const result = await port.run({ directory: project, command: 'go test ./...' }, {
    receipt: { id: 'go-toolchain-recovery', onStep: (step) => { receipts.push(step); setupProgress.push(...step.args); } },
  });
  assert.equal(result.exitCode, 0);
  assert.equal(result.error, undefined);
  assert.equal(installs, 1);
  assert.deepEqual(commands.map((request) => request.command), ['go test ./...', 'go test ./...']);
  assert.equal(commands[1].goToolchainRootDirectory, toolchainRoot);
  assert.equal(commands[0].goToolchainRootDirectory, undefined);
  assert.ok(receipts.some((step) => step.label === '自动准备 Go 工具链'));
  assert.ok(setupProgress.some((value) => value.includes('go1.27.5')));
});

test('a missing .NET SDK is installed privately and the original command is retried in the sandbox', async (t) => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'sanmao-terminal-dotnet-toolchain-'));
  const project = path.join(root, 'project');
  const dataDirectory = path.join(root, 'sanmao-data');
  const toolchainRoot = path.join(dataDirectory, 'agent', 'toolchains', 'dotnet', 'win-x64', '10.0.100');
  await mkdir(project);
  await mkdir(toolchainRoot, { recursive: true });
  await writeFile(path.join(project, 'Fixture.csproj'), '<Project Sdk="Microsoft.NET.Sdk" />');
  t.after(() => rm(root, { recursive: true, force: true }));
  const { createProjectTerminalPort } = load('./lib/agent/project-terminal');
  const commands = [];
  const receipts = [];
  let installs = 0;
  const port = createProjectTerminalPort({
    listAuthorizedRoots: () => [project], getDataDirectory: () => dataDirectory,
    ensureDotnetToolchain: async (options) => {
      installs += 1;
      assert.equal(options.dataDir, dataDirectory);
      assert.equal(options.sdkVersion, undefined);
      options.onProgress({ stage: 'extracting', version: '10.0.100' });
      return { executable: path.join(toolchainRoot, 'dotnet.exe'), rootDirectory: toolchainRoot, version: '10.0.100' };
    },
    runSandboxedCommand: async (request, options) => {
      commands.push(request);
      const missing = commands.length === 1;
      return { id: options.id, label: options.label, executable: 'OS sandbox', args: [request.command], directory: project,
        state: missing ? 'failed' : 'succeeded', exitCode: missing ? 1 : 0, durationMs: 1, stdout: '',
        stderr: missing ? "dotnet : The term 'dotnet' is not recognized as the name of a cmdlet" : 'ok', outputTruncated: false, started: true };
    },
  });
  const result = await port.run({ directory: project, command: 'dotnet test Fixture.csproj' }, {
    receipt: { id: 'dotnet-toolchain-recovery', onStep: (step) => receipts.push(step) },
  });
  assert.equal(result.exitCode, 0);
  assert.equal(result.error, undefined);
  assert.equal(installs, 1);
  assert.deepEqual(commands.map((request) => request.command), ['dotnet test Fixture.csproj', 'dotnet test Fixture.csproj']);
  assert.equal(commands[1].dotnetToolchainRootDirectory, toolchainRoot);
  assert.ok(receipts.some((step) => step.label === '自动准备 .NET SDK'));
});

test('read-only dotnet checks never trigger SDK installation after a missing command', async (t) => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'sanmao-terminal-dotnet-readonly-'));
  const project = path.join(root, 'project');
  await mkdir(project);
  await writeFile(path.join(project, 'Fixture.csproj'), '<Project Sdk="Microsoft.NET.Sdk" />');
  t.after(() => rm(root, { recursive: true, force: true }));
  const { createProjectTerminalPort } = load('./lib/agent/project-terminal');
  let installs = 0;
  const port = createProjectTerminalPort({ listAuthorizedRoots: () => [project],
    ensureDotnetToolchain: async () => { installs += 1; throw new Error('must not install'); },
    runSandboxedCommand: async (request) => ({ id: 'dotnet-readonly', label: 'dotnet read only', executable: 'OS sandbox', args: [request.command], directory: project,
      state: 'failed', exitCode: 1, durationMs: 1, stdout: '', stderr: 'dotnet: command not found', outputTruncated: false, started: true }),
  });
  await port.run({ directory: project, command: 'dotnet test Fixture.csproj' }, { readOnly: true });
  assert.equal(installs, 0);
});

test('read-only Go inspections never trigger toolchain installation after a missing command', async (t) => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'sanmao-terminal-go-readonly-'));
  const project = path.join(root, 'project');
  await mkdir(project);
  t.after(() => rm(root, { recursive: true, force: true }));
  const { createProjectTerminalPort } = load('./lib/agent/project-terminal');
  let installs = 0;
  let executions = 0;
  const port = createProjectTerminalPort({
    listAuthorizedRoots: () => [project],
    ensureGoToolchain: async () => { installs += 1; throw new Error('must not install'); },
    runSandboxedCommand: async (request) => {
      executions += 1;
      return { id: 'go-readonly', label: 'Go read only', executable: 'OS sandbox', args: [request.command], directory: project,
        state: 'failed', exitCode: 1, durationMs: 1, stdout: '', stderr: 'go: command not found', outputTruncated: false, started: true };
    },
  });
  await port.run({ directory: project, command: 'go version' }, { readOnly: true });
  assert.equal(executions, 1);
  assert.equal(installs, 0);
});

test('pnpm recovery requires its pinned manager, a public v9 lockfile, and a declared script', async (t) => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'sanmao-terminal-pnpm-'));
  const project = path.join(root, 'project');
  await mkdir(project);
  t.after(() => rm(root, { recursive: true, force: true }));
  const manifest = { name: 'fixture', packageManager: 'pnpm@9.0.0', scripts: { check: 'vite build' }, dependencies: { demo: '1.0.0' } };
  const lockfile = (tarball = 'https://registry.npmjs.org/demo/-/demo-1.0.0.tgz', integrity = 'sha512-YQ==') => [
    "lockfileVersion: '9.0'",
    'importers:',
    '  .:',
    '    dependencies:',
    '      demo:',
    '        specifier: 1.0.0',
    '        version: 1.0.0',
    'packages:',
    '  demo@1.0.0:',
    `    resolution: {integrity: ${integrity}, tarball: ${tarball}}`,
    'snapshots:',
    '  demo@1.0.0: {}',
    '',
  ].join('\n');
  await writeFile(path.join(project, 'package.json'), JSON.stringify(manifest));
  await writeFile(path.join(project, 'pnpm-lock.yaml'), lockfile());
  const { createProjectTerminalPort } = load('./lib/agent/project-terminal');
  const { projectPnpmDependencyRestoreCommand } = load('./packages/contracts/project-terminal');
  const executions = [];
  const port = createProjectTerminalPort({
    listAuthorizedRoots: () => [project],
    runSandboxedCommand: async (request) => {
      executions.push(request);
      return { id: 'pnpm-restore', label: 'pnpm restore', executable: 'OS sandbox', args: [request.command], directory: project,
        state: 'succeeded', exitCode: 0, durationMs: 1, stdout: '', stderr: '', outputTruncated: false, started: true };
    },
  });

  const command = projectPnpmDependencyRestoreCommand('9.0.0', process.platform);
  assert.equal(port.automaticDependencyRestoreCommand(project), command);
  assert.equal(port.automaticDependencyRestoreCommand(project, 'check', 'pnpm'), command);
  assert.equal(port.automaticDependencyRestoreCommand(project, 'missing', 'pnpm'), undefined, 'automatic repair cannot invent a script');
  assert.equal(port.automaticDependencyRestoreCommand(project, 'check', 'npm'), undefined, 'a command cannot use another package manager lockfile');
  await writeFile(path.join(root, 'pnpm-workspace.yaml'), 'packages:\n  - project\n');
  assert.equal(port.automaticDependencyRestoreCommand(project), command, 'the fixed command is scoped to the project despite an ancestor workspace');
  await rm(path.join(root, 'pnpm-workspace.yaml'));
  const installed = await port.run({ directory: project, command });
  assert.equal(installed.exitCode, 0);
  assert.equal(executions[0].networkProfile, 'pnpm-registry');

  await writeFile(path.join(project, 'pnpm-lock.yaml'), lockfile('https://packages.example/demo.tgz'));
  assert.equal(port.automaticDependencyRestoreCommand(project), undefined, 'private tarball origins are not eligible');
  await writeFile(path.join(project, 'pnpm-lock.yaml'), lockfile('https://registry.npmjs.org.attacker.example/demo.tgz'));
  assert.equal(port.automaticDependencyRestoreCommand(project), undefined, 'a registry hostname suffix is not the official registry');
  await writeFile(path.join(project, 'pnpm-lock.yaml'), lockfile('https://registry.npmjs.org/demo.tgz', ''));
  assert.equal(port.automaticDependencyRestoreCommand(project), undefined, 'every locked package must carry integrity metadata');
  await writeFile(path.join(project, 'pnpm-lock.yaml'), lockfile());
  await writeFile(path.join(project, 'package.json'), JSON.stringify({ ...manifest, packageManager: 'pnpm@9.0.0-rc.1' }));
  assert.equal(port.automaticDependencyRestoreCommand(project), undefined, 'only a stable exact pnpm version can be bootstrapped');
  await writeFile(path.join(project, 'package.json'), JSON.stringify(manifest));
  await writeFile(path.join(project, 'pnpm-lock.yaml'), lockfile().replace("'9.0'", "'6.0'"));
  assert.equal(port.automaticDependencyRestoreCommand(project), undefined, 'unsupported lockfile formats stay out of automatic recovery');
  await writeFile(path.join(project, 'pnpm-lock.yaml'), lockfile());
  await writeFile(path.join(project, '.npmrc'), '//registry.npmjs.org/:_authToken=${NPM_TOKEN}\n');
  assert.equal(port.automaticDependencyRestoreCommand(project), undefined, 'project auth configuration blocks bootstrap and install');
  await rm(path.join(project, '.npmrc'));
  await writeFile(path.join(project, 'pnpm-workspace.yaml'), 'packages:\n  - packages/*\n');
  assert.equal(port.automaticDependencyRestoreCommand(project), undefined, 'workspace installs are not broadened to an entire repository');
});

test('Yarn recovery requires an exact manager, a trusted checksum lockfile and a public registry', async (t) => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'sanmao-terminal-yarn-'));
  const project = path.join(root, 'project');
  await mkdir(project);
  t.after(() => rm(root, { recursive: true, force: true }));
  const { createProjectTerminalPort } = load('./lib/agent/project-terminal');
  const { projectYarnDependencyRestoreCommand } = load('./packages/contracts/project-terminal');
  const yarnIntegrity = `+sha512.${'a'.repeat(128)}`;
  const executions = [];
  const port = createProjectTerminalPort({
    listAuthorizedRoots: () => [project],
    runSandboxedCommand: async (request) => {
      executions.push(request);
      return { id: 'yarn-restore', label: 'yarn restore', executable: 'OS sandbox', args: [request.command], directory: project,
        state: 'succeeded', exitCode: 0, durationMs: 1, stdout: '', stderr: '', outputTruncated: false, started: true };
    },
  });
  const classicManifest = { name: 'fixture', packageManager: `yarn@1.22.22${yarnIntegrity}`, scripts: { check: 'vite build' }, dependencies: { demo: '^1.0.0' } };
  const classicLock = [
    '# yarn lockfile v1', '', 'demo@^1.0.0:', '  version "1.0.0"',
    '  resolved "https://registry.yarnpkg.com/demo/-/demo-1.0.0.tgz#0123456789012345678901234567890123456789"',
    `  integrity sha512-${Buffer.alloc(64).toString('base64')}`, '',
  ].join('\n');
  await writeFile(path.join(project, 'package.json'), JSON.stringify(classicManifest));
  await writeFile(path.join(project, 'yarn.lock'), classicLock);
  const classicCommand = projectYarnDependencyRestoreCommand(`1.22.22${yarnIntegrity}`, process.platform);
  assert.equal(port.automaticDependencyRestoreCommand(project), classicCommand);
  assert.equal(port.automaticDependencyRestoreCommand(project, 'check', 'yarn'), classicCommand);
  assert.equal(port.automaticDependencyRestoreCommand(project, 'missing', 'yarn'), undefined);
  assert.equal(port.automaticDependencyRestoreCommand(project, 'check', 'npm'), undefined);
  const classicResult = await port.run({ directory: project, command: classicCommand });
  assert.equal(classicResult.exitCode, 0);
  assert.equal(executions.at(-1).networkProfile, 'yarn-registry');
  await writeFile(path.join(project, 'yarn.lock'), classicLock.replace(`sha512-${Buffer.alloc(64).toString('base64')}`, 'sha512-YQ=='));
  assert.equal(port.automaticDependencyRestoreCommand(project, 'check', 'yarn'), undefined, 'malformed integrity hashes are rejected');

  const modernManifest = { ...classicManifest, packageManager: `yarn@4.19.0${yarnIntegrity}` };
  const modernLock = [
    '__metadata:', '  version: 8', '  cacheKey: 10c0', '',
    '"demo@npm:^1.0.0":', '  version: 1.0.0', '  resolution: "demo@npm:1.0.0"',
    `  checksum: 10c0/${'0'.repeat(128)}`, '  languageName: node', '  linkType: hard', '',
  ].join('\n');
  await writeFile(path.join(project, 'package.json'), JSON.stringify(modernManifest));
  await writeFile(path.join(project, 'yarn.lock'), modernLock);
  const modernCommand = projectYarnDependencyRestoreCommand(`4.19.0${yarnIntegrity}`, process.platform);
  assert.equal(port.automaticDependencyRestoreCommand(project, 'check', 'yarn'), modernCommand);
  await writeFile(path.join(project, 'package.json'), JSON.stringify({ ...modernManifest, packageManager: 'yarn@4.19.0' }));
  assert.equal(port.automaticDependencyRestoreCommand(project, 'check', 'yarn'), undefined, 'an unhashed manager download is not eligible');
  await writeFile(path.join(project, 'package.json'), JSON.stringify(modernManifest));
  assert.match(modernCommand, /corepack@0\.37\.0/u);
  assert.match(modernCommand, /node -e/u);
  assert.match(modernCommand, /yarn@4\.19\.0\+sha512\./u);
  await writeFile(path.join(project, 'yarn.lock'), modernLock.replace('demo@npm:1.0.0', 'demo@https://attacker.example/demo.tgz'));
  assert.equal(port.automaticDependencyRestoreCommand(project, 'check', 'yarn'), undefined, 'non-npm resolutions never enable dependency egress');
  await writeFile(path.join(project, 'yarn.lock'), modernLock.replace(`  checksum: 10c0/${'0'.repeat(128)}\n`, ''));
  assert.equal(port.automaticDependencyRestoreCommand(project, 'check', 'yarn'), undefined, 'every package needs a checksum');
  await writeFile(path.join(project, 'yarn.lock'), modernLock);
  await writeFile(path.join(project, '.yarnrc.yml'), 'npmScopes:\n  private:\n    npmRegistryServer: https://attacker.example\n');
  assert.equal(port.automaticDependencyRestoreCommand(project, 'check', 'yarn'), undefined, 'custom project Yarn configuration is rejected');
  await rm(path.join(project, '.yarnrc.yml'));
  await writeFile(path.join(project, '.npmrc'), '//registry.npmjs.org/:_authToken=${NPM_TOKEN}\n');
  assert.equal(port.automaticDependencyRestoreCommand(project, 'check', 'yarn'), undefined, 'auth configuration blocks bootstrap and install');
});

test('only a pinned SHA-256 requirements lock enables wheel-only Python recovery', async (t) => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'sanmao-terminal-python-'));
  const project = path.join(root, 'project');
  await mkdir(project);
  t.after(() => rm(root, { recursive: true, force: true }));
  const digest = 'a'.repeat(64);
  await writeFile(path.join(project, 'requirements.txt'), `demo==1.0.0 --hash=sha256:${digest}\n`);
  const { createProjectTerminalPort } = load('./lib/agent/project-terminal');
  const executions = [];
  const port = createProjectTerminalPort({
    listAuthorizedRoots: () => [project],
    runSandboxedCommand: async (request) => {
      executions.push(request);
      return { id: 'python-restore', label: 'python restore', executable: 'OS sandbox', args: [request.command],
        directory: project, state: 'succeeded', exitCode: 0, durationMs: 1, stdout: '', stderr: '', outputTruncated: false, started: true };
    },
  });

  const command = `python ${PROJECT_PYTHON_PIP_RESTORE_OPTIONS}`;
  assert.equal(port.automaticPythonDependencyRestoreCommand(project, 'python app.py'), command);
  assert.equal(port.automaticPythonDependencyRestoreCommand(project, 'python -m pip install -r requirements.txt'), undefined,
    'a failed pip restore cannot be transformed into another install command');
  assert.equal(port.automaticPythonDependencyRestoreCommand(project, 'python app.py && echo unsafe'), undefined);
  const restored = await port.run({ directory: project, command });
  assert.equal(restored.exitCode, 0);
  assert.equal(executions[0].networkProfile, 'python-pypi');

  await writeFile(path.join(project, PROJECT_PYTHON_DEPENDENCY_DIRECTORY), 'not a directory');
  assert.equal(port.automaticPythonDependencyRestoreCommand(project, 'python app.py'), undefined,
    'an existing non-directory cannot be used as an automatic install target');
  await rm(path.join(project, PROJECT_PYTHON_DEPENDENCY_DIRECTORY));

  await writeFile(path.join(project, 'uv.lock'), 'version = 1\n');
  assert.equal(port.automaticPythonDependencyRestoreCommand(project, 'python app.py'), undefined,
    'a different Python lock manager prevents requirements.txt from becoming a second authority');
  await rm(path.join(project, 'uv.lock'));

  await writeFile(path.join(project, 'requirements.txt'), `demo>=1.0.0 --hash=sha256:${digest}\n`);
  assert.equal(port.automaticPythonDependencyRestoreCommand(project, 'python app.py'), undefined,
    'ranges are not accepted as a pinned restore lock');
  await port.run({ directory: project, command });
  assert.equal(executions[1].networkProfile, undefined, 'a stale restore command loses network access when the lock changes');
});

test('only recognized observations enter the model, with no free-form names, scripts, paths or output', () => {
  const { observationCommand: probe } = load('./lib/agent/project-terminal').createProjectTerminalPort();
  assert.ok(isValidAgentProjectTerminalCommand(probe));
  const read = (command, stdout, extra) => projectTerminalDiagnostics({ command, stdout, stderr: '', exitCode: 0, outputTruncated: false, ...extra }, probe).observation;
  const manifest = JSON.stringify({ scripts: { test: 'private value', 'private-name': 'bad', lint: 42, build: 'sensitive' } });
  assert.deepEqual(read('cat package.json', manifest), { scripts: ['test', 'build'] });
  assert.deepEqual(read(probe, JSON.stringify({ scripts: ['test', 'private'], markers: ['src', '.env', 'secret.key'] })), { markers: ['src'], scripts: ['test'] });
  assert.deepEqual(read(probe, JSON.stringify({ scripts: ['test', 'private'], markers: ['src', '.env'], tools: { ffmpeg: true, ffprobe: false, pandoc: true, soffice: false, privateExecutable: '/secret' } })), { markers: ['src'], scripts: ['test'], tools: { ffmpeg: true, ffprobe: false, pandoc: true, soffice: false } });
  assert.deepEqual(read(probe, JSON.stringify({ scripts: [], markers: [], tools: { ffmpeg: 'yes', privateExecutable: '/secret' } })), { markers: [], scripts: [] }, 'untrusted values and unknown tools do not enter the observation');
  assert.deepEqual(read('Get-ChildItem -Name', 'other\r\npackage-lock.json\r\n.env\r\n'), { markers: ['package-lock.json'] });
  assert.deepEqual(read('node --version', 'v26.13.0\n'), { version: '26.13.0' });
  assert.deepEqual(read('npm test', '# tests 3\n# pass 2\n# fail 0\n'), { tests: { total: 3, passed: 2, failed: 0 } });
  for (const extra of [{ outputTruncated: true }, { timedOut: true }, { cancelled: true }, { exitCode: 1 }]) assert.equal(read('cat package.json', manifest, extra), undefined);
  assert.equal(read('node --version', 'v26.13.0\nuntrusted'), undefined);
  assert.equal(read('echo package.json', manifest), undefined);
  assert.equal(read('npm test', '# tests 1\n# pass 2\n# fail 0'), undefined);
});

test('project terminal keeps full output in local receipts and sends only structured diagnostics to the Agent', () => {
  const result = projectTerminalDiagnostics({
    exitCode: 0,
    outputTruncated: false,
    stdout: 'README contents\nAPI_KEY=fixture-private-token\nconst answer = 42;\n',
    stderr: 'C:\\private\\project\\src\\main.ts\n',
  });
  assert.deepEqual(result, {
    exitCode: 0, outputTruncated: false, categories: [], typeScriptCodes: [], failureDetails: [],
  });
  assert.equal('observedOutput' in result, false);
  assert.doesNotMatch(JSON.stringify(result), /README contents|const answer|fixture-private-token|API_KEY=|private\\project/u);

  const large = projectTerminalDiagnostics({
    exitCode: 0,
    outputTruncated: false,
    stdout: 'x'.repeat(5_000),
    stderr: '',
  });
  assert.equal(large.outputTruncated, false, 'output limits are reported from the actual command receipt, not a model preview');
  assert.equal('observedOutput' in large, false);
});

test('project terminal summarizes TAP and runtime failures while redacting stack paths and secret values', () => {
  const result = projectTerminalDiagnostics({
    exitCode: 1,
    outputTruncated: false,
    stdout: 'not ok 2 - writes the project artifact\n# fail 1\n',
    stderr: 'AssertionError [ERR_ASSERTION]: expected "sk-12345678901234567890abcdef"\n    at TestContext.<anonymous> (C:\\Users\\wc103\\private-project\\fixture.test.mjs:41:17)',
  });

  assert.deepEqual(result.categories, ['test_failure', 'assertion_failure']);
  assert.deepEqual(result.failureDetails, [
    '测试失败 #2：writes the project artifact',
    '测试失败数：1',
    '运行时错误：AssertionError（ERR_ASSERTION）',
    '代码位置：第 41 行，第 17 列',
  ]);
  assert.equal(result.failureKind, 'test_failure');
  assert.match(result.recoveryHint, /失败测试/u);
  assert.doesNotMatch(JSON.stringify(result), /private-project|sk-1234567890|fixture\\.test\\.mjs/u);

  const specReporter = projectTerminalDiagnostics({
    exitCode: 1,
    outputTruncated: false,
    stdout: '✖ renders a missing value (0.3ms)\n',
    stderr: '',
  });
  assert.ok(specReporter.categories.includes('test_failure'));
  assert.deepEqual(specReporter.failureDetails, ['测试失败：renders a missing value']);
});

test('Cargo crate failures identify the locked Rust recovery path', () => {
  const result = projectTerminalDiagnostics({
    command: 'cargo test --all-targets',
    exitCode: 101,
    outputTruncated: false,
    stdout: '',
    stderr: "error: no matching package named `serde` found\nlocation searched: crates.io index\nrequired by package `fixture v0.1.0`",
  });
  assert.ok(result.categories.includes('missing_module'));
  assert.equal(result.failureKind, 'missing_dependency');
  assert.equal(result.dependencyRuntime, 'cargo');
  assert.match(result.recoveryHint, /Cargo\.lock/u);

  const codeFailure = projectTerminalDiagnostics({
    command: 'cargo test --all-targets', exitCode: 101, outputTruncated: false,
    stdout: '', stderr: 'error[E0432]: unresolved import `crate::service`',
  });
  assert.equal(codeFailure.dependencyRuntime, undefined, 'ordinary Rust source errors do not trigger crate downloads');
});

test('NuGet package failures enable locked restore while C# compiler failures do not', () => {
  const missingAssets = projectTerminalDiagnostics({
    command: 'dotnet build Fixture.csproj', exitCode: 1, outputTruncated: false, stdout: '',
    stderr: "error NETSDK1004: Assets file 'obj/project.assets.json' not found. Run a NuGet package restore to generate this file.",
  });
  assert.ok(missingAssets.categories.includes('missing_module'));
  assert.equal(missingAssets.failureKind, 'missing_dependency');
  assert.equal(missingAssets.dependencyRuntime, 'dotnet');
  assert.match(missingAssets.recoveryHint, /packages\.lock\.json/u);

  const packageUnavailable = projectTerminalDiagnostics({
    command: 'dotnet test Fixture.csproj', exitCode: 1, outputTruncated: false, stdout: '',
    stderr: "error NU1101: Unable to find package Example.Private. No packages exist with this id in source(s): nuget.org",
  });
  assert.equal(packageUnavailable.dependencyRuntime, 'dotnet');
  assert.equal(packageUnavailable.failureKind, 'missing_dependency');

  const compilerError = projectTerminalDiagnostics({
    command: 'dotnet build Fixture.csproj', exitCode: 1, outputTruncated: false, stdout: '',
    stderr: 'Fixture.cs(12,4): error CS0246: The type or namespace name could not be found',
  });
  assert.notEqual(compilerError.failureKind, 'missing_dependency');
  assert.equal(compilerError.dependencyRuntime, undefined, 'source compilation errors never trigger package downloads');

  const sourceUnavailable = projectTerminalDiagnostics({
    command: 'dotnet test Fixture.csproj', exitCode: 1, outputTruncated: false, stdout: '',
    stderr: 'error NU1301: Unable to load the service index for source https://api.nuget.org/v3/index.json',
  });
  assert.notEqual(sourceUnavailable.failureKind, 'missing_dependency', 'network failures are not mislabeled as missing packages');
  assert.equal(sourceUnavailable.dependencyRuntime, undefined);
});
test('missing dotnet SDK diagnostics describe the official private recovery path', () => {
  const result = projectTerminalDiagnostics({ command: 'dotnet test Fixture.sln', exitCode: 1, outputTruncated: false, stdout: '',
    stderr: "dotnet : The term 'dotnet' is not recognized as the name of a cmdlet", error: '.NET SDK 自动准备失败：network unavailable' });
  assert.equal(result.failureKind, 'missing_executable');
  assert.equal(result.missingCommand, 'dotnet');
  assert.match(result.recoveryHint, /Microsoft 官方发布清单/u);
  assert.ok(result.failureDetails.some((detail) => detail.includes('network unavailable')));
});

test('Go toolchain bootstrap failures reach the Agent as bounded actionable diagnostics', () => {
  const result = projectTerminalDiagnostics({
    command: 'go test ./...',
    exitCode: 1,
    outputTruncated: false,
    stdout: '',
    stderr: "go : The term 'go' is not recognized as the name of a cmdlet, function, script file, or operable program.",
    error: 'Go 工具链自动准备失败，原命令未能完成重跑：Go 工具链归档的大小或 SHA-256 校验失败。',
  });
  assert.equal(result.failureKind, 'missing_executable');
  assert.equal(result.missingCommand, 'go');
  assert.match(result.recoveryHint, /Go 官方稳定清单/u);
  assert.ok(result.failureDetails.some((detail) => detail.includes('SHA-256 校验失败')));
});

test('project terminal sends bounded compiler diagnostics to the model without exposing source paths or credential values', () => {
  const result = projectTerminalDiagnostics({
    exitCode: 2,
    outputTruncated: true,
    stdout: '',
    stderr: String.raw`C:\Users\wc103\private-project\source.ts(12,4): error TS2322: Type 'string' is not assignable to type 'number'.
C:\Users\wc103\private-project\secret.ts(4,2): error TS2345: Type '"sk-12345678901234567890abcdef"' is not assignable to type 'string'.
npm error code ELIFECYCLE`,
  });
  assert.equal(result.exitCode, 2);
  assert.equal(result.outputTruncated, true);
  assert.deepEqual(result.typeScriptCodes, ['TS2322', 'TS2345']);
  assert.deepEqual(result.failureDetails, [
    'TypeScript TS2322（第 12 行，第 4 列）：Type \'string\' is not assignable to type \'number\'.',
    '包管理器错误码：ELIFECYCLE',
  ]);
  assert.equal(result.failureKind, 'type_error');
  assert.match(result.recoveryHint, /类型定义/u);
  assert.doesNotMatch(JSON.stringify(result), /private-project|sk-1234567890/u);

  const policyBlocked = projectTerminalDiagnostics({
    exitCode: 1, outputTruncated: false, stdout: '',
    stderr: '<S S="Error">npm.ps1 cannot be loaded because running scripts is disabled. PSSecurityException UnauthorizedAccess</S>',
  });
  assert.deepEqual(policyBlocked.categories, ['execution_policy_blocked']);
  assert.deepEqual(policyBlocked.failureDetails, [
    'PowerShell 执行策略阻止了 .ps1 入口；改用同一工具的 .cmd/.exe 入口（如 npm.cmd），不要修改系统执行策略。',
  ]);
  assert.equal(policyBlocked.failureKind, 'permission_failure');

  const missingPackage = projectTerminalDiagnostics({
    exitCode: 1, outputTruncated: false, stdout: "Error [ERR_MODULE_NOT_FOUND]: Cannot find package 'example' imported from app.mjs", stderr: '',
  });
  assert.ok(missingPackage.categories.includes('missing_module'));
  assert.equal(missingPackage.failureKind, 'missing_dependency');
  assert.equal(missingPackage.dependencyRuntime, 'node');
  const missingPythonModule = projectTerminalDiagnostics({
    exitCode: 1, outputTruncated: false, stdout: "ModuleNotFoundError: No module named 'example'", stderr: '',
  });
  assert.ok(missingPythonModule.categories.includes('missing_module'));
  assert.equal(missingPythonModule.failureKind, 'missing_dependency');
  assert.equal(missingPythonModule.dependencyRuntime, 'python');

  const missingGoModule = projectTerminalDiagnostics({
    command: 'go test ./...', exitCode: 1, outputTruncated: false, stdout: '',
    stderr: 'no required module provides package example.com/dependency; to add it:\n\tgo get example.com/dependency',
  });
  assert.equal(missingGoModule.failureKind, 'missing_dependency');
  assert.equal(missingGoModule.dependencyRuntime, 'go');
  const goCodeFailure = projectTerminalDiagnostics({
    command: 'go test ./...', exitCode: 1, outputTruncated: false, stdout: '', stderr: 'undefined: NewService',
  });
  assert.notEqual(goCodeFailure.dependencyRuntime, 'go', 'ordinary Go code failures do not trigger dependency repair');

  const missingExecutable = projectTerminalDiagnostics({
    exitCode: 1, outputTruncated: false, stdout: '', stderr: 'sh: 1: vite: not found',
  });
  assert.equal(missingExecutable.failureKind, 'missing_executable');
  assert.equal(missingExecutable.missingCommand, 'vite');

  const missingWindowsCommand = projectTerminalDiagnostics({
    exitCode: 1, outputTruncated: false, stdout: '', stderr: "The term 'gh' is not recognized as the name of a cmdlet. CommandNotFoundException",
  });
  assert.equal(missingWindowsCommand.missingCommand, 'gh');

  const missingScript = projectTerminalDiagnostics({
    exitCode: 1, outputTruncated: false, stdout: '', stderr: 'npm error Missing script: "check"',
  });
  assert.equal(missingScript.failureKind, 'missing_executable');
  assert.equal(missingScript.missingCommand, undefined);

  const syntax = projectTerminalDiagnostics({
    exitCode: 1, outputTruncated: false, stdout: 'SyntaxError: Unexpected token }', stderr: '',
  });
  assert.equal(syntax.failureKind, 'syntax_error');

  const projectScoped = projectTerminalDiagnostics({
    directory: '/workspace/demo', exitCode: 1, outputTruncated: false, stdout: '',
    stderr: '/workspace/demo/src/app.ts(4,2): error TS2322: Type \'string\' is not assignable to type \'number\'.\n    at run (/workspace/demo/src/app.ts:4:2)',
  });
  assert.match(projectScoped.failureDetails[0], /文件 src\/app\.ts/u);
  assert.match(projectScoped.failureDetails.at(-1), /文件 src\/app\.ts/u);
  assert.deepEqual(projectScoped.repairTargets, [{ path: 'src/app.ts', line: 4, column: 2 }]);
  assert.doesNotMatch(JSON.stringify(projectScoped), /workspace\/demo/u);
});
