import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { mkdtemp, mkdir, rm, symlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createTsRequireSuite } from './ts-require.mjs';

const load = createTsRequireSuite()(process.cwd());
const { createHomebrewPackageManager } = load('./lib/agent/homebrew-package-manager');
const { createLocalDevicePort } = load('./lib/agent/local-device');
const { LOCAL_PACKAGE_DOWNLOAD_MAX_FILES } = load('./packages/contracts/local-device');
const { bootstrapHomebrew, verifyHomebrewInstallerSource, HOMEBREW_INSTALLER_URL, HOMEBREW_INSTALLER_SHA256 } = load('./lib/agent/homebrew-bootstrap');
const signal = new AbortController().signal;
const formula = (token, tap = 'homebrew/core') => ({
  name: token.split('-').map(part => part[0].toUpperCase() + part.slice(1)).join(' '),
  full_name: token, tap, versions: { stable: '1.2.3' }, installed: [],
});
const cask = (token, tap = 'homebrew/cask') => ({ token, name: [token], tap, version: '2.3.4', installed: null });
const json = (formulae = [], casks = []) => JSON.stringify({ formulae, casks });
async function temporaryRoot(t) {
  const root = await mkdtemp(join(tmpdir(), 'sanmao-homebrew-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  return root;
}
function downloadRunner(cacheDirectory, cachedPaths, infoVersions = ['1.2.3']) {
  const calls = [];
  let infoCount = 0;
  const runHomebrew = async args => {
    calls.push([...args]);
    if (args[0] === 'info') {
      const version = infoVersions[Math.min(infoCount, infoVersions.length - 1)];
      infoCount += 1;
      return { code: 0, stdout: json([{ ...formula('widget'), versions: { stable: version } }]) };
    }
    if (args[0] === 'fetch') return { code: 0, stdout: '' };
    if (args[0] === '--cache') {
      return { code: 0, stdout: args.length === 1 ? cacheDirectory : cachedPaths.join('\n') };
    }
    assert.fail('Unexpected Homebrew command: ' + args.join(' '));
  };
  return { calls, runHomebrew };
}

test('Homebrew bootstrap verifies pinned source bytes before launching the official installer', async () => {
  const source = Buffer.from('#!/bin/bash\nexit 0\n');
  const digest = createHash('sha256').update(source).digest('hex');
  assert.equal(verifyHomebrewInstallerSource(source, digest), true);
  assert.equal(verifyHomebrewInstallerSource(source, 'f'.repeat(64)), false);
  assert.equal(verifyHomebrewInstallerSource(Buffer.alloc(128 * 1024 + 1), digest), false);
  let installedSource;
  await bootstrapHomebrew({ platform: 'linux', architecture: 'x64', signal }, {
    expectedSha256: digest,
    fetchInstaller: async () => source,
    runInstaller: async input => { installedSource = input.source; },
  });
  assert.deepEqual(Buffer.from(installedSource), source);

  let requestedUrl;
  let installerRan = false;
  await assert.rejects(bootstrapHomebrew({ platform: 'linux', architecture: 'x64', signal }, {
    fetchInstaller: async url => { requestedUrl = url; return source; },
    runInstaller: async () => { installerRan = true; },
  }), /HOMEBREW_BOOTSTRAP_INTEGRITY_FAILED/u);
  assert.equal(requestedUrl, HOMEBREW_INSTALLER_URL);
  assert.equal(HOMEBREW_INSTALLER_SHA256.length, 64);
  assert.equal(installerRan, false);
});

test('Homebrew bootstrap refuses unsupported platforms before fetching installer code', async () => {
  let fetchCount = 0;
  const dependencies = { fetchInstaller: async () => { fetchCount += 1; return Buffer.from('script'); } };
  await assert.rejects(bootstrapHomebrew({ platform: 'darwin', architecture: 'x64', signal }, dependencies), /HOMEBREW_BOOTSTRAP_UNSUPPORTED/u);
  await assert.rejects(bootstrapHomebrew({ platform: 'win32', architecture: 'x64', signal }, dependencies), /HOMEBREW_BOOTSTRAP_UNSUPPORTED/u);
  assert.equal(fetchCount, 0);
});

test('Homebrew package-manager preparation bootstraps only on explicit install-if-missing', async () => {
  let ready = false;
  let bootstrapCalls = 0;
  let versionChecks = 0;
  const manager = createHomebrewPackageManager({
    platform: 'linux',
    runHomebrew: async args => {
      assert.deepEqual(args, ['--version']);
      versionChecks += 1;
      if (!ready) throw new Error('HOMEBREW_UNAVAILABLE');
      return { code: 0, stdout: 'Homebrew 5.0.0' };
    },
    bootstrap: async input => {
      bootstrapCalls += 1;
      assert.equal(input.platform, 'linux');
      ready = true;
    },
  });
  await assert.rejects(manager.prepare(signal), /HOMEBREW_UNAVAILABLE/u);
  assert.equal(bootstrapCalls, 0);
  await manager.prepare(signal, { installIfMissing: true });
  assert.equal(bootstrapCalls, 1);
  assert.equal(versionChecks, 3, 'the manager is checked before and after the bootstrap');
});
test('Homebrew resolves only exact official formula and cask identities for automatic actions', async () => {
  const calls = [];
  const manager = createHomebrewPackageManager({ platform: 'darwin', runHomebrew: async args => {
    calls.push(args);
    if (args[0] === 'search' && args[1] === '--formula') return { code: 0, stdout: 'widget\n' };
    if (args[0] === 'search' && args[1] === '--cask') return { code: 0, stdout: 'widget\n' };
    if (args[0] === 'info' && args[2] === '--formula') return { code: 0, stdout: json([formula('widget')]) };
    if (args[0] === 'info' && args[2] === '--cask') return { code: 0, stdout: json([], [cask('widget')]) };
    assert.fail('Unexpected Homebrew command: ' + args.join(' '));
  } });
  const result = await manager.resolvePackage('Widget', signal);
  assert.deepEqual(result, { complete: true, matches: [
    { packageId: 'homebrew.formula.widget', name: 'Widget', exactMatch: true },
    { packageId: 'homebrew.cask.widget', name: 'widget', exactMatch: true },
  ] });
  assert.equal(calls.filter(args => args[0] === 'search').length, 2);
  assert.equal(calls.filter(args => args[0] === 'info').length, 2);
});

test('Homebrew fuzzy candidates are bounded and explicitly marked non-exact', async () => {
  const calls = [];
  const manager = createHomebrewPackageManager({ platform: 'linux', runHomebrew: async args => {
    calls.push(args);
    assert.equal(args[1], '--formula');
    return { code: 0, stdout: 'widget-helper\nwidget-tools\n' };
  } });
  const result = await manager.resolvePackage('widget', signal);
  assert.equal(result.complete, true);
  assert.deepEqual(result.matches.map(item => item.exactMatch), [false, false]);
  assert.equal(calls.some(args => args[0] === 'info'), false, 'fuzzy results cannot be installed without explicit ID verification');
});

test('Homebrew installation uses a revalidated exact ID and never upgrades the selected package', async () => {
  const calls = [];
  const manager = createHomebrewPackageManager({ platform: 'darwin', runHomebrew: async (args, _signal, timeout) => {
    calls.push({ args, timeout });
    if (args[0] === 'info') return { code: 0, stdout: json([formula('widget')]) };
    if (args[0] === 'install') return { code: 0, stdout: '' };
    assert.fail('Unexpected Homebrew command: ' + args.join(' '));
  } });
  assert.equal(await manager.install('homebrew.formula.widget', '1.2.3', signal), 'completed');
  assert.equal(calls.filter(item => item.args[0] === 'info').length, 1, 'the exact source and version are checked before install');
  assert.deepEqual(calls.at(-1), {
    args: ['install', '--formula', 'homebrew/core/widget', '--no-ask'], timeout: 600_000,
  });
  assert.equal(await manager.install('homebrew.formula.widget', '1.2.2', signal), 'failed', 'stale version must not run install');
});

test('Homebrew rejects option-like queries and Linux casks', async () => {
  let calls = 0;
  const manager = createHomebrewPackageManager({ platform: 'linux', runHomebrew: async () => {
    calls += 1;
    return { code: 0, stdout: json() };
  } });
  await assert.rejects(manager.resolvePackage('--help', signal), /INVALID_PACKAGE_QUERY/u);
  await assert.rejects(manager.resolvePackage('homebrew.cask.widget', signal), /HOMEBREW_CASK_UNSUPPORTED/u);
  await assert.rejects(manager.inspect('homebrew.cask.widget', signal), /HOMEBREW_PACKAGE_ID_UNCONFIRMED/u);
  assert.equal(calls, 0);
});

test('Local device port routes only supported desktop platforms to Homebrew', async () => {
  const runHomebrew = async args => args[0] === '--version'
    ? { code: 0, stdout: 'Homebrew 5.0.0' }
    : { code: 0, stdout: json() };
  const mac = createLocalDevicePort({ platform: 'darwin', runHomebrew });
  const linux = createLocalDevicePort({ platform: 'linux', runHomebrew });
  const unsupported = createLocalDevicePort({ platform: 'freebsd', runHomebrew });
  assert.equal(mac.packageManager, 'homebrew');
  assert.equal(linux.packageManager, 'homebrew');
  assert.equal(unsupported.packageManager, undefined);
  await mac.preparePackageManager(signal);
  await linux.preparePackageManager(signal);
  await assert.rejects(unsupported.preparePackageManager(signal), /LOCAL_PACKAGE_MANAGER_UNAVAILABLE/u);
});

test('Homebrew download fetches the exact formula, rechecks its version, and delivers verified cache bytes', async t => {
  const root = await temporaryRoot(t);
  const home = join(root, 'home');
  const cacheDirectory = join(root, 'homebrew-cache');
  await mkdir(home);
  await mkdir(cacheDirectory);
  const archive = join(cacheDirectory, 'widget-1.2.3.tar.gz');
  const bytes = Buffer.from('synthetic Homebrew formula archive');
  await writeFile(archive, bytes);
  const { calls, runHomebrew } = downloadRunner(cacheDirectory, [archive]);
  const port = createLocalDevicePort({ platform: 'linux', homeDirectory: home, runHomebrew });

  const receipt = await port.download('homebrew.formula.widget', '1.2.3', signal);
  assert.equal(receipt.status, 'completed');
  assert.equal(receipt.files.length, 1);
  assert.equal(receipt.files[0].size, bytes.length);
  assert.equal(receipt.files[0].sha256, createHash('sha256').update(bytes).digest('hex'));
  assert.equal(receipt.files[0].path.startsWith(join(home, 'Downloads', 'SANMAO.AI')), true);
  assert.deepEqual(calls, [
    ['info', '--json=v2', '--formula', 'homebrew/core/widget'],
    ['fetch', '--retry', '--formula', 'homebrew/core/widget'],
    ['info', '--json=v2', '--formula', 'homebrew/core/widget'],
    ['--cache'],
    ['--cache', '--formula', 'homebrew/core/widget'],
  ]);
  assert.equal(calls.some(args => args[0] === 'install'), false);
});

test('Homebrew download rejects destinations outside the supported user folders before running brew', async t => {
  const root = await temporaryRoot(t);
  const cacheDirectory = join(root, 'cache');
  await mkdir(cacheDirectory);
  const { calls, runHomebrew } = downloadRunner(cacheDirectory, []);
  const port = createLocalDevicePort({ platform: 'linux', homeDirectory: join(root, 'home'), runHomebrew });
  await assert.rejects(port.download('homebrew.formula.widget', '1.2.3', signal, 'other'), /INVALID_DESTINATION/u);
  assert.equal(calls.length, 0);
});

test('Homebrew download refuses cache directories and files outside the resolved cache root', async t => {
  const root = await temporaryRoot(t);
  const cacheDirectory = join(root, 'cache');
  await mkdir(cacheDirectory);
  const cacheSubdirectory = join(cacheDirectory, 'nested');
  await mkdir(cacheSubdirectory);
  const outsideArchive = join(root, 'outside.tar.gz');
  await writeFile(outsideArchive, 'outside');
  const managerFor = paths => createHomebrewPackageManager({
    platform: 'linux',
    runHomebrew: downloadRunner(cacheDirectory, paths).runHomebrew,
  });
  const directoryManager = managerFor([cacheSubdirectory]);
  await assert.rejects(directoryManager.download('homebrew.formula.widget', '1.2.3', signal), /HOMEBREW_CACHE_UNCONFIRMED/u);
  const outsideManager = managerFor([outsideArchive]);
  await assert.rejects(outsideManager.download('homebrew.formula.widget', '1.2.3', signal), /HOMEBREW_CACHE_UNCONFIRMED/u);
});

test('Homebrew download refuses symlinked cache files and excessive cache entries', async t => {
  const root = await temporaryRoot(t);
  const cacheDirectory = join(root, 'cache');
  await mkdir(cacheDirectory);
  const outsideArchive = join(root, 'outside.tar.gz');
  const link = join(cacheDirectory, 'linked.tar.gz');
  await writeFile(outsideArchive, 'outside');
  try {
    await symlink(outsideArchive, link, 'file');
  } catch (error) {
    if (error && typeof error === 'object' && 'code' in error && ['EPERM', 'EACCES', 'ENOTSUP', 'EINVAL'].includes(error.code)) {
      t.skip('This host does not permit creating symlinks for the boundary test');
      return;
    }
    throw error;
  }
  const manager = createHomebrewPackageManager({
    platform: 'linux',
    runHomebrew: downloadRunner(cacheDirectory, [link]).runHomebrew,
  });
  await assert.rejects(manager.download('homebrew.formula.widget', '1.2.3', signal), /HOMEBREW_CACHE_UNCONFIRMED/u);

  const tooManyPaths = Array.from({ length: LOCAL_PACKAGE_DOWNLOAD_MAX_FILES + 1 }, (_value, index) => join(cacheDirectory, 'item-' + index));
  const tooMany = createHomebrewPackageManager({
    platform: 'linux',
    runHomebrew: downloadRunner(cacheDirectory, tooManyPaths).runHomebrew,
  });
  await assert.rejects(tooMany.download('homebrew.formula.widget', '1.2.3', signal), /HOMEBREW_CACHE_UNCONFIRMED/u);
});

test('Homebrew download stops if the package version changes while fetch runs', async t => {
  const root = await temporaryRoot(t);
  const cacheDirectory = join(root, 'cache');
  await mkdir(cacheDirectory);
  const { calls, runHomebrew } = downloadRunner(cacheDirectory, [], ['1.2.3', '1.2.4']);
  const manager = createHomebrewPackageManager({ platform: 'linux', runHomebrew });
  await assert.rejects(manager.download('homebrew.formula.widget', '1.2.3', signal), /HOMEBREW_VERSION_CHANGED/u);
  assert.equal(calls.some(args => args[0] === '--cache'), false);
});