import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createTsRequire } from './ts-require.mjs';

const load = createTsRequire(process.cwd());
const { ensureRustToolchain, findRustToolchainRoot, rustToolchainRequest, selectRustupAsset } = load('./lib/agent/rust-toolchain-runtime');

test('Rustup asset selection is pinned to official host-specific endpoints', () => {
  assert.deepEqual(selectRustupAsset('win32', 'x64'), {
    target: 'x86_64-pc-windows-msvc', filename: 'rustup-init.exe',
    url: 'https://static.rust-lang.org/rustup/dist/x86_64-pc-windows-msvc/rustup-init.exe',
    checksumUrl: 'https://static.rust-lang.org/rustup/dist/x86_64-pc-windows-msvc/rustup-init.exe.sha256',
  });
  assert.equal(selectRustupAsset('linux', 'arm64').target, 'aarch64-unknown-linux-gnu');
  assert.equal(selectRustupAsset('freebsd', 'x64'), null);
});

test('Rustup bootstrap verifies its official checksum, installs privately, and reuses the toolchain', async (t) => {
  const dataDir = await mkdtemp(path.join(os.tmpdir(), 'sanmao-rust-runtime-'));
  t.after(() => rm(dataDir, { recursive: true, force: true }));
  const archive = Buffer.alloc(1_100_000, 41);
  const checksum = createHash('sha256').update(archive).digest('hex');
  const fetchCalls = [];
  const fetchImpl = async (url) => {
    fetchCalls.push(String(url));
    return String(url).endsWith('.sha256') ? new Response(`${checksum}  rustup-init\n`) : new Response(archive);
  };
  const runCalls = [];
  const runProcess = async (command, args, _signal, timeoutMs, _cwd, environment) => {
    runCalls.push({ command, args, timeoutMs, environment });
    if (path.basename(command).startsWith('.rustup-init-')) {
      const bin = path.join(environment.CARGO_HOME, 'bin');
      await mkdir(bin, { recursive: true });
      for (const name of ['rustup', 'cargo', 'rustc']) await writeFile(path.join(bin, name), 'fixture-proxy', { mode: 0o700 });
      await mkdir(environment.RUSTUP_HOME, { recursive: true });
      return { code: 0, stdout: '', stderr: '' };
    }
    if (args[0] === 'run') return { code: 1, stdout: '', stderr: 'toolchain not installed' };
    if (args[0] === 'toolchain') return { code: 0, stdout: '', stderr: '' };
    if (args[0] === '--version' && path.basename(command).startsWith('rustc')) return { code: 0, stdout: 'rustc 1.94.0 (fixture)', stderr: '' };
    if (args[0] === '--version' && path.basename(command).startsWith('cargo')) return { code: 0, stdout: 'cargo 1.94.0 (fixture)', stderr: '' };
    throw new Error(`Unexpected Rust setup process: ${command} ${args.join(' ')}`);
  };
  const options = { signal: new AbortController().signal, dataDir, platform: 'linux', arch: 'x64', fetchImpl, runProcess };
  const installed = await ensureRustToolchain({ ...options, channel: '1.94.0', components: ['clippy'], targets: ['wasm32-unknown-unknown'] });
  assert.equal(installed.version, '1.94.0');
  assert.match(installed.rootDirectory, /agent[\\/]toolchains[\\/]rust[\\/]x86_64-unknown-linux-gnu/u);
  assert.equal(runCalls[0].args[0], '-y');
  assert.equal(runCalls[0].timeoutMs, 2 * 60 * 60_000, 'Rust installation gets a two-hour stage budget');
  assert.ok(runCalls.some((call) => call.args[0] === 'toolchain' && call.args.includes('1.94.0')));
  assert.ok(runCalls.some((call) => call.args[0] === 'toolchain' && call.args.includes('--component') && call.args.includes('--target')));
  assert.equal(runCalls[0].environment.CARGO_HOME, path.join(installed.rootDirectory, 'cargo'));
  assert.equal(runCalls[0].environment.RUSTUP_HOME, path.join(installed.rootDirectory, 'rustup'));
  assert.deepEqual(fetchCalls, [
    'https://static.rust-lang.org/rustup/dist/x86_64-unknown-linux-gnu/rustup-init.sha256',
    'https://static.rust-lang.org/rustup/dist/x86_64-unknown-linux-gnu/rustup-init',
  ]);
  assert.equal(await findRustToolchainRoot(dataDir, 'linux', 'x64'), installed.rootDirectory);
  const fetchCount = fetchCalls.length;
  await ensureRustToolchain({ ...options, channel: '1.94.0', components: ['clippy'], targets: ['wasm32-unknown-unknown'] });
  assert.equal(fetchCalls.length, fetchCount, 'cached rustup must not download another installer');
});

test('Rustup bootstrap refuses a checksum mismatch before executing an installer', async (t) => {
  const dataDir = await mkdtemp(path.join(os.tmpdir(), 'sanmao-rust-runtime-bad-hash-'));
  t.after(() => rm(dataDir, { recursive: true, force: true }));
  let executions = 0;
  const fetchImpl = async (url) => String(url).endsWith('.sha256')
    ? new Response(`${'0'.repeat(64)}  rustup-init`) : new Response(Buffer.alloc(1_100_000, 17));
  await assert.rejects(ensureRustToolchain({ signal: new AbortController().signal, dataDir, platform: 'linux', arch: 'x64', fetchImpl,
    runProcess: async () => { executions += 1; return { code: 0, stdout: '', stderr: '' }; } }), /SHA-256 校验失败/u);
  assert.equal(executions, 0);
});

test('Rust project toolchain requests honor a valid pinned manifest and reject unsupported manifests', async (t) => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'sanmao-rust-project-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const project = path.join(root, 'project');
  await mkdir(project);
  assert.deepEqual(rustToolchainRequest(project, 'cargo test'), { channel: 'stable', components: [], targets: [] });
  await writeFile(path.join(project, 'rust-toolchain.toml'), [
    '[toolchain]', 'channel = "1.94.0"', 'components = ["clippy", "rustfmt"]', 'targets = ["wasm32-unknown-unknown"]',
  ].join('\n'));
  assert.deepEqual(rustToolchainRequest(project, 'cargo clippy --all-targets'), {
    channel: '1.94.0', components: ['clippy', 'rustfmt'], targets: ['wasm32-unknown-unknown'],
  });
  assert.equal(rustToolchainRequest(project, 'npm test'), undefined, 'non-Rust commands do not bootstrap Rust');
  await writeFile(path.join(project, 'rust-toolchain.toml'), '[toolchain]\nchannel = "../../outside"\n');
  assert.equal(rustToolchainRequest(project, 'cargo test'), undefined, 'manifest values cannot become paths or commands');
  await writeFile(path.join(project, 'rust-toolchain.toml'), '[toolchain]\nchannel = "stable"\ncomponents = ["unknown-component"]\n');
  assert.equal(rustToolchainRequest(project, 'cargo test'), undefined, 'unknown components stop automatic setup');
  await rm(path.join(project, 'rust-toolchain.toml'));
  await writeFile(path.join(project, 'rust-toolchain'), 'nightly-2026-99-42\n');
  assert.equal(rustToolchainRequest(project, 'cargo test'), undefined, 'invalid dated channels are rejected');
});

test('project terminal installs Rust after a real missing-toolchain receipt and reruns the same command once', async (t) => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'sanmao-terminal-rust-loop-'));
  const project = path.join(root, 'project');
  const dataDir = path.join(root, 'sanmao-data');
  await mkdir(project);
  await writeFile(path.join(project, 'Cargo.toml'), '[package]\nname = "fixture"\nversion = "0.1.0"\nedition = "2024"\n');
  t.after(() => rm(root, { recursive: true, force: true }));
  const { createProjectTerminalPort } = load('./lib/agent/project-terminal');
  const executions = [];
  const receipts = [];
  let preparationOptions;
  const rustRoot = path.join(dataDir, 'agent', 'toolchains', 'rust', 'fixture');
  const port = createProjectTerminalPort({
    listAuthorizedRoots: () => [project], getDataDirectory: () => dataDir,
    findRustToolchainRoot: async () => undefined,
    ensureRustToolchain: async (options) => { preparationOptions = options; options.onProgress?.({ stage: 'installing', channel: options.channel }); return { rootDirectory: rustRoot, channel: options.channel, version: '1.94.0' }; },
    runSandboxedCommand: async (request, options) => {
      executions.push(request);
      const missing = executions.length === 1;
      const state = missing ? 'failed' : 'succeeded';
      const stderr = missing ? 'cargo: command not found' : '';
      options.onProgress?.({ id: options.id, label: options.label, executable: 'OS sandbox', args: [request.command],
        directory: project, state, exitCode: missing ? 127 : 0, durationMs: 1, stdout: '', stderr, outputTruncated: false });
      return { id: options.id, label: options.label, executable: 'OS sandbox', args: [request.command], directory: project,
        state, exitCode: missing ? 127 : 0, durationMs: 1, stdout: missing ? '' : 'tests passed', stderr, outputTruncated: false, started: true };
    },
  });
  const result = await port.run({ directory: project, command: 'cargo test --all-targets' }, { receipt: { id: 'rust-run', onStep: (step) => receipts.push(step) } });
  assert.equal(result.exitCode, 0, result.error);
  assert.equal(result.stdout, 'tests passed');
  assert.equal(executions.length, 2);
  assert.equal(executions[0].command, 'cargo test --all-targets');
  assert.equal(executions[1].command, executions[0].command);
  assert.equal(executions[1].rustToolchainRootDirectory, rustRoot);
  assert.equal(executions[1].rustToolchainChannel, 'stable');
  assert.equal(preparationOptions.channel, 'stable');
  assert.equal(preparationOptions.dataDir, dataDir);
});

test('project terminal does not prepare Rust for read-only inspection or ordinary missing dependencies', async (t) => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'sanmao-terminal-rust-boundaries-'));
  const project = path.join(root, 'project');
  await mkdir(project);
  await writeFile(path.join(project, 'Cargo.toml'), '[package]\nname = "fixture"\nversion = "0.1.0"\n');
  t.after(() => rm(root, { recursive: true, force: true }));
  const { createProjectTerminalPort } = load('./lib/agent/project-terminal');
  let preparations = 0;
  let scenario = 'missing';
  const port = createProjectTerminalPort({
    listAuthorizedRoots: () => [project], findRustToolchainRoot: async () => undefined,
    ensureRustToolchain: async () => { preparations += 1; throw new Error('must not prepare'); },
    runSandboxedCommand: async (request, options) => {
      const stderr = scenario === 'missing' ? 'cargo: command not found' : 'error[E0432]: unresolved import `serde`';
      return { id: options.id, label: options.label, executable: 'OS sandbox', args: [request.command], directory: project,
        state: 'failed', exitCode: 1, durationMs: 1, stdout: '', stderr, outputTruncated: false, started: true };
    },
  });
  const readOnly = await port.run({ directory: project, command: 'cargo test' }, { readOnly: true });
  assert.equal(readOnly.exitCode, 1);
  assert.equal(preparations, 0, 'read-only inspection does not install a toolchain');
  scenario = 'dependency';
  const compileFailure = await port.run({ directory: project, command: 'cargo test' });
  assert.equal(compileFailure.exitCode, 1);
  assert.equal(preparations, 0, 'ordinary compiler and dependency errors do not trigger SDK installation');
});
