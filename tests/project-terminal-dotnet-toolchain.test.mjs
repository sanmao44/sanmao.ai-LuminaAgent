import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createTsRequire } from './ts-require.mjs';

const load = createTsRequire(process.cwd());
const { dotnetRuntimeIdentifier, ensureDotnetToolchain, selectDotnetSdkAsset } = load('./lib/agent/dotnet-toolchain-runtime');
const { requestedDotnetSdkVersion } = load('./lib/agent/project-terminal-dotnet');

const sdkVersion = '10.0.100';
const archive = Buffer.from('mock Microsoft SDK archive');
const archiveHash = createHash('sha512').update(archive).digest('hex');
const archiveUrl = 'https://builds.dotnet.microsoft.com/dotnet/Sdk/10.0.100/dotnet-sdk-linux-x64.tar.gz';

function releaseManifest(version = sdkVersion, file = {}) {
  return { releases: [{ sdk: { version, files: [{ name: 'dotnet-sdk-linux-x64.tar.gz', rid: 'linux-x64', url: archiveUrl,
    hash: archiveHash, ...file }] } }] };
}
function mockFetch() {
  const responses = new Map([
    ['https://dotnetcli.blob.core.windows.net/dotnet/release-metadata/releases-index.json', {
      'releases-index': [{ 'channel-version': '10.0', 'latest-sdk': sdkVersion, 'release-type': 'lts', 'support-phase': 'active',
        'releases.json': 'https://dotnetcli.blob.core.windows.net/dotnet/release-metadata/10.0/releases.json' }],
    }],
    ['https://dotnetcli.blob.core.windows.net/dotnet/release-metadata/10.0/releases.json', releaseManifest()],
    [archiveUrl, archive],
  ]);
  return async (url) => {
    const value = responses.get(String(url));
    if (!value) return new Response('missing', { status: 404 });
    if (Buffer.isBuffer(value)) return new Response(value, { status: 200, headers: { 'content-length': String(value.length) } });
    return new Response(JSON.stringify(value), { status: 200, headers: { 'content-type': 'application/json' } });
  };
}

test('official .NET SDK selection maps platform architectures and rejects untrusted assets', () => {
  assert.equal(dotnetRuntimeIdentifier('win32', 'x64'), 'win-x64');
  assert.equal(dotnetRuntimeIdentifier('darwin', 'arm64'), 'osx-arm64');
  assert.equal(dotnetRuntimeIdentifier('linux', 'arm64'), 'linux-arm64');
  assert.equal(dotnetRuntimeIdentifier('freebsd', 'x64'), null);
  assert.equal(selectDotnetSdkAsset(releaseManifest(), sdkVersion, 'linux', 'x64')?.rid, 'linux-x64');
  assert.equal(selectDotnetSdkAsset(releaseManifest(sdkVersion, { hash: 'bad' }), sdkVersion, 'linux', 'x64'), null);
  assert.equal(selectDotnetSdkAsset(releaseManifest(sdkVersion, { url: 'https://attacker.example/sdk.tar.gz' }), sdkVersion, 'linux', 'x64'), null);
  assert.equal(selectDotnetSdkAsset(releaseManifest(sdkVersion, { rid: 'win-x64' }), sdkVersion, 'linux', 'x64'), null);
});

test('private .NET SDK bootstrap verifies Microsoft SHA-512 metadata and reuses a cached installation', async (t) => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'sanmao-dotnet-sdk-'));
  const dataDir = path.join(root, 'data');
  const signal = new AbortController().signal;
  const processCalls = [];
  t.after(() => rm(root, { recursive: true, force: true }));
  const runProcess = async (command, args, _signal, timeoutMs, cwd) => {
    processCalls.push({ command, args, timeoutMs, cwd });
    if (command === 'tar') {
      const destination = args[args.indexOf('-C') + 1];
      await mkdir(destination, { recursive: true });
      await writeFile(path.join(destination, 'dotnet'), '#!/bin/sh\nexit 0\n', { mode: 0o700 });
      return { code: 0, stdout: '', stderr: '' };
    }
    if (command.endsWith(`${path.sep}dotnet`) && args[0] === '--version') return { code: 0, stdout: `${sdkVersion}\n`, stderr: '' };
    throw new Error(`unexpected subprocess ${command}`);
  };
  const options = { signal, dataDir, platform: 'linux', arch: 'x64', fetchImpl: mockFetch(), runProcess };
  const installed = await ensureDotnetToolchain(options);
  assert.equal(installed.version, sdkVersion);
  assert.ok(installed.rootDirectory.startsWith(dataDir));
  assert.equal(processCalls.filter((call) => call.command === 'tar').length, 1);
  assert.equal(processCalls.find((call) => call.command === 'tar')?.timeoutMs, 2 * 60 * 60_000, '.NET archive extraction gets a two-hour stage budget');
  const reused = await ensureDotnetToolchain(options);
  assert.equal(reused.executable, installed.executable);
  assert.equal(processCalls.filter((call) => call.command === 'tar').length, 1, 'cached SDK is version-probed and reused');
});

test('global.json SDK selection stays inside the authorized project root', async (t) => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'sanmao-dotnet-global-'));
  const project = path.join(root, 'project');
  const nested = path.join(project, 'src');
  await mkdir(nested, { recursive: true });
  t.after(() => rm(root, { recursive: true, force: true }));
  await writeFile(path.join(project, 'global.json'), JSON.stringify({ sdk: { version: '8.0.408' } }));
  assert.equal(requestedDotnetSdkVersion(nested, [project]), '8.0.408');
  assert.equal(requestedDotnetSdkVersion(nested, [nested]), undefined, 'parent SDK pins outside the selected authorized root are ignored');
  await writeFile(path.join(project, 'global.json'), JSON.stringify({ sdk: { version: '8.0.408-preview.1' } }));
  assert.equal(requestedDotnetSdkVersion(nested, [project]), null, 'unsupported prerelease pins disable default SDK installation');
});
