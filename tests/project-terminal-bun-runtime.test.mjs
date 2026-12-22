import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { mkdir, mkdtemp, rm, stat, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { zipSync } from 'fflate';
import { createTsRequire } from './ts-require.mjs';

const load = createTsRequire(process.cwd());
const runtime = load('./lib/agent/bun-toolchain-runtime');
const request = load('./lib/agent/project-terminal-bun');

function release(version, archive) {
  const tag = 'bun-v' + version;
  const filename = 'bun-windows-x64-baseline.zip';
  return {
    tag_name: tag,
    prerelease: false,
    assets: [{
      name: filename,
      browser_download_url: 'https://github.com/oven-sh/bun/releases/download/' + tag + '/' + filename,
      size: archive.length,
      digest: 'sha256:' + createHash('sha256').update(archive).digest('hex'),
    }],
  };
}

function binaryArchive() {
  const binary = randomBytes(8 * 1024 * 1024);
  return { binary, archive: Buffer.from(zipSync({ 'bun-windows-x64-baseline/bun.exe': binary })) };
}

test('Bun runtime selection accepts only the official stable target asset with a SHA-256 digest', () => {
  const { archive } = binaryArchive();
  const metadata = release('1.2.3', archive);
  const selected = runtime.selectBunToolchainAsset(metadata, 'win32', 'x64', '1.2.3');
  assert.equal(selected?.version, '1.2.3');
  assert.equal(selected?.filename, 'bun-windows-x64-baseline.zip');
  assert.equal(runtime.selectBunToolchainAsset(metadata, 'win32', 'x64', '1.2.4'), null);
  assert.equal(runtime.selectBunToolchainAsset(metadata, 'win32', 'ia32'), null);
  assert.equal(runtime.selectBunToolchainAsset({ ...metadata, prerelease: true }, 'win32', 'x64'), null);
  assert.equal(runtime.selectBunToolchainAsset({
    ...metadata,
    assets: metadata.assets.map((asset) => ({ ...asset, browser_download_url: 'https://example.invalid/bun.zip' })),
  }, 'win32', 'x64'), null);
  assert.equal(runtime.selectBunToolchainAsset({
    ...metadata,
    assets: metadata.assets.map((asset) => ({ ...asset, digest: undefined })),
  }, 'win32', 'x64'), null);
});

test('Bun installs into a private directory only after hash and version verification, then reuses the cache', async (t) => {
  const dataDir = await mkdtemp(path.join(os.tmpdir(), 'sanmao-bun-runtime-'));
  t.after(() => rm(dataDir, { recursive: true, force: true }));
  const { archive } = binaryArchive();
  const metadata = release('1.2.3', archive);
  const fetchCalls = [];
  const fetchImpl = async (url) => {
    fetchCalls.push(String(url));
    if (String(url).endsWith('/tags/bun-v1.2.3')) return new Response(JSON.stringify(metadata));
    if (String(url) === metadata.assets[0].browser_download_url) return new Response(archive);
    throw new Error('unexpected Bun download URL');
  };
  const processCalls = [];
  const runProcess = async (command, args) => {
    processCalls.push({ command, args });
    return { code: 0, stdout: '1.2.3\n', stderr: '' };
  };
  const progress = [];
  const installed = await runtime.ensureBunToolchain({
    signal: new AbortController().signal,
    dataDir,
    platform: 'win32',
    arch: 'x64',
    requestedVersion: '1.2.3',
    fetchImpl,
    runProcess,
    onProgress: (item) => progress.push(item),
  });
  assert.equal(installed.version, '1.2.3');
  assert.ok(installed.rootDirectory.endsWith(path.join('agent', 'toolchains', 'bun', 'win32-x64', '1.2.3')));
  assert.equal((await stat(installed.executable)).size, 8 * 1024 * 1024);
  assert.deepEqual(runtime.validateBunToolchainRoot(installed.rootDirectory, dataDir, 'win32', 'x64'), installed);
  assert.ok(progress.some((item) => item.stage === 'downloading'));
  assert.ok(progress.some((item) => item.stage === 'extracting'));
  assert.ok(progress.some((item) => item.stage === 'verifying'));
  const callsBeforeReuse = fetchCalls.length;
  const cached = await runtime.ensureBunToolchain({
    signal: new AbortController().signal,
    dataDir,
    platform: 'win32',
    arch: 'x64',
    requestedVersion: '1.2.3',
    fetchImpl: async () => { throw new Error('verified Bun cache must not download again'); },
    runProcess,
  });
  assert.equal(cached.executable, installed.executable);
  assert.equal(fetchCalls.length, callsBeforeReuse);
  assert.ok(processCalls.length >= 2, 'the downloaded and cached binaries are version checked');
});

test('Bun hash mismatch is rejected before extraction or execution', async (t) => {
  const dataDir = await mkdtemp(path.join(os.tmpdir(), 'sanmao-bun-bad-hash-'));
  t.after(() => rm(dataDir, { recursive: true, force: true }));
  const { archive } = binaryArchive();
  const metadata = release('1.2.3', archive);
  metadata.assets[0].digest = 'sha256:' + '0'.repeat(64);
  let processCalls = 0;
  const fetchImpl = async (url) => String(url).endsWith('/tags/bun-v1.2.3')
    ? new Response(JSON.stringify(metadata)) : new Response(archive);
  await assert.rejects(runtime.ensureBunToolchain({
    signal: new AbortController().signal,
    dataDir,
    platform: 'win32',
    arch: 'x64',
    requestedVersion: '1.2.3',
    fetchImpl,
    runProcess: async () => { processCalls += 1; return { code: 0, stdout: '1.2.3', stderr: '' }; },
  }), /SHA-256 校验失败/u);
  assert.equal(processCalls, 0);
  await assert.rejects(stat(path.join(dataDir, 'agent', 'toolchains', 'bun', 'win32-x64', '1.2.3')));
});

test('Bun requests recognize a single executable command and only exact project pins', async (t) => {
  const project = await mkdtemp(path.join(os.tmpdir(), 'sanmao-bun-request-'));
  t.after(() => rm(project, { recursive: true, force: true }));
  assert.deepEqual(request.bunInvocationFor('bun run build'), { commandName: 'bun' });
  assert.deepEqual(request.bunInvocationFor('bun.exe --version'), { commandName: 'bun.exe' });
  assert.equal(request.bunInvocationFor('bun run build && echo done'), null);
  assert.equal(request.bunToolchainMissing('bun run build', 'bash: bun: command not found'), true);
  assert.equal(request.bunToolchainMissing('bun run build', 'node: command not found'), false);
  assert.equal(request.bunToolchainMissing('bun run build && echo done', 'bun: command not found'), false);
  assert.equal(request.requestedBunVersion(project), undefined);
  await writeFile(path.join(project, 'package.json'), JSON.stringify({ packageManager: 'bun@1.2.3' }));
  assert.equal(request.requestedBunVersion(project), '1.2.3');
  await writeFile(path.join(project, 'package.json'), JSON.stringify({ packageManager: 'bun@^1.2.3' }));
  assert.equal(request.requestedBunVersion(project), undefined);
});

test('project terminal installs missing Bun once and retries the same command in the sandbox', async (t) => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'sanmao-terminal-bun-'));
  const project = path.join(root, 'project');
  const dataDir = path.join(root, 'data');
  await mkdir(project);
  await writeFile(path.join(project, 'package.json'), JSON.stringify({ packageManager: 'bun@1.2.3' }));
  t.after(() => rm(root, { recursive: true, force: true }));
  const { createProjectTerminalPort } = load('./lib/agent/project-terminal');
  const commands = [];
  const receipts = [];
  const setups = [];
  const bunRoot = path.join(dataDir, 'agent', 'toolchains', 'bun', 'win32-x64', '1.2.3');
  const port = createProjectTerminalPort({
    listAuthorizedRoots: () => [project],
    getDataDirectory: () => dataDir,
    findBunToolchain: async () => null,
    ensureBunToolchain: async (options) => {
      setups.push(options.requestedVersion);
      options.onProgress?.({ stage: 'verifying', version: '1.2.3' });
      return { executable: path.join(bunRoot, 'bun.exe'), rootDirectory: bunRoot, version: '1.2.3' };
    },
    runSandboxedCommand: async (request, options) => {
      commands.push(request);
      const missing = commands.length === 1;
      const step = {
        id: options.id, label: options.label, executable: 'OS sandbox', args: [request.command], directory: project,
        state: missing ? 'failed' : 'succeeded', exitCode: missing ? 127 : 0, durationMs: 1,
        stdout: missing ? '' : 'Bun 1.2.3', stderr: missing ? 'bash: bun: command not found' : '',
        outputTruncated: false,
      };
      options.onProgress?.(step);
      return { ...step, started: true };
    },
  });
  const result = await port.run({ directory: project, command: 'bun run build' }, {
    receipt: { id: 'bun-run', onStep: (step) => receipts.push(step) },
  });
  assert.equal(result.exitCode, 0, result.error);
  assert.deepEqual(setups, ['1.2.3']);
  assert.equal(commands.length, 2);
  assert.equal(commands[1].command, commands[0].command);
  assert.equal(commands[1].bunToolchainRootDirectory, bunRoot);
  assert.ok(receipts.some((step) => step.label === '自动准备 Bun 运行时' && step.state === 'succeeded'));
});

test('concurrent Bun setup shares one installation and waits for its verified result', async (t) => {
  const dataDir = await mkdtemp(path.join(os.tmpdir(), 'sanmao-bun-concurrent-'));
  t.after(() => rm(dataDir, { recursive: true, force: true }));
  const { archive } = binaryArchive();
  const metadata = release('1.2.3', archive);
  let archiveDownloads = 0;
  let releaseArchive;
  const archiveGate = new Promise((resolve) => { releaseArchive = resolve; });
  const fetchImpl = async (url) => {
    if (String(url).endsWith('/tags/bun-v1.2.3')) return new Response(JSON.stringify(metadata));
    if (String(url) !== metadata.assets[0].browser_download_url) throw new Error('unexpected Bun download URL');
    archiveDownloads += 1;
    await archiveGate;
    return new Response(archive);
  };
  const runProcess = async () => ({ code: 0, stdout: '1.2.3\n', stderr: '' });
  const options = { signal: new AbortController().signal, dataDir, platform: 'win32', arch: 'x64', requestedVersion: '1.2.3', fetchImpl, runProcess };
  const first = runtime.ensureBunToolchain(options);
  while (archiveDownloads === 0) await new Promise((resolve) => setTimeout(resolve, 1));
  const second = runtime.ensureBunToolchain({ ...options, signal: new AbortController().signal });
  await new Promise((resolve) => setTimeout(resolve, 300));
  releaseArchive();
  const results = await Promise.all([first, second]);
  assert.equal(archiveDownloads, 1);
  assert.equal(results[0].version, '1.2.3');
  assert.equal(results[1].version, '1.2.3');
  assert.equal(results[0].executable, results[1].executable);
});

test('read-only and compound Bun commands never trigger automatic toolchain setup', async (t) => {
  const project = await mkdtemp(path.join(os.tmpdir(), 'sanmao-terminal-bun-boundary-'));
  t.after(() => rm(project, { recursive: true, force: true }));
  const { createProjectTerminalPort } = load('./lib/agent/project-terminal');
  let preparations = 0;
  const port = createProjectTerminalPort({
    listAuthorizedRoots: () => [project],
    findBunToolchain: async () => null,
    ensureBunToolchain: async () => { preparations += 1; throw new Error('must not install'); },
    runSandboxedCommand: async (request, options) => ({
      id: options.id, label: options.label, executable: 'OS sandbox', args: [request.command],
      directory: project, state: 'failed', exitCode: 127, durationMs: 1,
      stdout: '', stderr: 'bash: bun: command not found', outputTruncated: false, started: true,
    }),
  });
  await port.run({ directory: project, command: 'bun --version' }, { readOnly: true });
  await port.run({ directory: project, command: 'bun run build && echo done' });
  assert.equal(preparations, 0);
});
