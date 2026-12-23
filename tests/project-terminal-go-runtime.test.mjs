import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createTsRequire } from './ts-require.mjs';

const load = createTsRequire(process.cwd());
const { ensureGoToolchain, selectGoToolchainAsset } = load('./lib/agent/go-toolchain-runtime');

function release(version, osName, arch, bytes, sha256) {
  return {
    version, stable: true,
    files: [{
      filename: `${version}.${osName}-${arch}.${osName === 'windows' ? 'zip' : 'tar.gz'}`,
      os: osName, arch, kind: 'archive', size: bytes, sha256,
    }],
  };
}

test('Go runtime selects the newest stable official archive for the current host', () => {
  const hash = 'a'.repeat(64);
  const releases = [release('go1.26.9', 'linux', 'amd64', 20_000_000, hash), release('go1.27.5', 'linux', 'amd64', 22_000_000, hash),
    { ...release('go1.28rc1', 'linux', 'amd64', 22_000_000, hash), stable: false }, release('go1.27.5', 'windows', 'amd64', 22_000_000, hash)];
  assert.deepEqual(selectGoToolchainAsset(releases, 'linux', 'x64'), {
    version: 'go1.27.5', filename: 'go1.27.5.linux-amd64.tar.gz',
    url: 'https://go.dev/dl/go1.27.5.linux-amd64.tar.gz', sha256: hash, size: 22_000_000, archive: 'tar.gz',
  });
  assert.equal(selectGoToolchainAsset(releases, 'freebsd', 'x64'), null);
  assert.equal(selectGoToolchainAsset([release('go1.27.5', 'linux', 'amd64', 1, hash)], 'linux', 'x64'), null,
    'invalid archive metadata is not accepted');
});

test('Go runtime downloads, verifies, installs, probes and reuses a per-user toolchain', async (t) => {
  const dataDir = await mkdtemp(path.join(os.tmpdir(), 'sanmao-go-runtime-'));
  t.after(() => rm(dataDir, { recursive: true, force: true }));
  const bytes = Buffer.alloc(16 * 1024 * 1024, 41);
  const sha256 = createHash('sha256').update(bytes).digest('hex');
  const manifest = JSON.stringify([release('go1.27.5', 'linux', 'amd64', bytes.length, sha256)]);
  const fetchCalls = [];
  const fetchImpl = async (url) => {
    fetchCalls.push(String(url));
    if (String(url) === 'https://go.dev/dl/?mode=json') return new Response(manifest, { headers: { 'content-type': 'application/json' } });
    if (String(url) === 'https://go.dev/dl/go1.27.5.linux-amd64.tar.gz') return new Response(bytes);
    throw new Error(`Unexpected URL: ${url}`);
  };
  const runCalls = [];
  const runProcess = async (command, args, _signal, timeoutMs) => {
    runCalls.push({ command, args, timeoutMs });
    if (command === 'tar') {
      const destination = args[args.indexOf('-C') + 1];
      const bin = path.join(destination, 'go', 'bin');
      await mkdir(bin, { recursive: true });
      await writeFile(path.join(bin, 'go'), 'fixture-go-binary', { mode: 0o700 });
      return { code: 0, stdout: '', stderr: '' };
    }
    assert.equal(args[0], 'version');
    return { code: 0, stdout: 'go version go1.27.5 linux/amd64', stderr: '' };
  };
  const progress = [];
  const options = { signal: new AbortController().signal, dataDir, platform: 'linux', arch: 'x64', fetchImpl, runProcess, onProgress: (item) => progress.push(item) };
  const installed = await ensureGoToolchain(options);
  const expectedRoot = path.join(dataDir, 'agent', 'toolchains', 'go', 'linux-amd64', 'go1.27.5');
  assert.equal(installed.rootDirectory, expectedRoot);
  assert.equal(installed.directory, path.join(expectedRoot, 'bin'));
  assert.equal(await readFile(installed.executable, 'utf8'), 'fixture-go-binary');
  assert.deepEqual(fetchCalls, ['https://go.dev/dl/?mode=json', 'https://go.dev/dl/go1.27.5.linux-amd64.tar.gz']);
  assert.deepEqual(progress.map((item) => item.stage), ['downloading', 'extracting', 'verifying']);
  assert.equal(runCalls.find((call) => call.command === 'tar')?.timeoutMs, 2 * 60 * 60_000, 'Go archive extraction gets a two-hour stage budget');

  const reused = await ensureGoToolchain({ ...options, fetchImpl: async () => { throw new Error('cached Go must not download again'); } });
  assert.deepEqual(reused, installed);
});

test('Go runtime rejects a digest mismatch before extracting or installing files', async (t) => {
  const dataDir = await mkdtemp(path.join(os.tmpdir(), 'sanmao-go-runtime-bad-digest-'));
  t.after(() => rm(dataDir, { recursive: true, force: true }));
  const bytes = Buffer.alloc(16 * 1024 * 1024, 9);
  const manifest = JSON.stringify([release('go1.27.5', 'linux', 'amd64', bytes.length, '0'.repeat(64))]);
  let extracted = false;
  const fetchImpl = async (url) => String(url) === 'https://go.dev/dl/?mode=json'
    ? new Response(manifest) : new Response(bytes);
  await assert.rejects(ensureGoToolchain({ signal: new AbortController().signal, dataDir, platform: 'linux', arch: 'x64', fetchImpl,
    runProcess: async () => { extracted = true; return { code: 0, stdout: '', stderr: '' }; } }), /SHA-256/u);
  assert.equal(extracted, false);
  assert.deepEqual(await (await import('node:fs/promises')).readdir(path.join(dataDir, 'agent', 'toolchains', 'go', 'linux-amd64')), []);
});
