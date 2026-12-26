import { execFile } from 'node:child_process';
import { constants } from 'node:fs';
import { access, copyFile, lstat, realpath } from 'node:fs/promises';
import { basename, isAbsolute, relative, resolve, sep } from 'node:path';
import { installHomebrew } from './homebrew-installer';
import { localPackageName, validLocalPackageId, validPackageVersion } from '@/packages/agent-core/local-device-request';
import type { LocalPackageLookup, LocalPackageState } from '@/packages/contracts/local-device';

export type HomebrewResult = { code: number; output: string };
export type HomebrewRunner = (args: string[], signal: AbortSignal, timeout?: number) => Promise<HomebrewResult>;
export type HomebrewInstaller = (signal: AbortSignal) => Promise<void>;
type PackageKind = 'formula' | 'cask';
type PackageIdentity = { kind: PackageKind; token: string; displayName: string };

const curatedPackages = [
  { windowsId: 'Microsoft.VisualStudioCode', kind: 'cask', token: 'visual-studio-code' },
  { windowsId: '7zip.7zip', kind: 'formula', token: 'sevenzip' },
  { windowsId: 'VideoLAN.VLC', kind: 'cask', token: 'vlc' },
  { windowsId: 'Mozilla.Firefox', kind: 'cask', token: 'firefox' },
  { windowsId: 'Google.Chrome', kind: 'cask', token: 'google-chrome' },
  { windowsId: 'Git.Git', kind: 'formula', token: 'git' },
  { windowsId: 'OBSProject.OBSStudio', kind: 'cask', token: 'obs' },
  { windowsId: 'Tencent.WeChat', kind: 'cask', token: 'wechat' },
  { windowsId: 'Tencent.QQ.NT', kind: 'cask', token: 'qq' },
] as const;

const normalize = (value: string) => value.normalize('NFKC').trim().replace(/\s+/gu, ' ').toLocaleLowerCase('en-US');
const encodedId = (kind: PackageKind, token: string) => 'brew.' + kind + '.' + token;

function parsePackageId(value: string): PackageIdentity | undefined {
  const encoded = /^brew\.(formula|cask)\.([A-Za-z0-9][A-Za-z0-9._+-]{0,100})$/u.exec(value);
  if (encoded) return { kind: encoded[1] as PackageKind, token: encoded[2].toLocaleLowerCase('en-US'), displayName: encoded[2] };
  const curated = curatedPackages.find(item => item.windowsId === value);
  if (curated) return { kind: curated.kind, token: curated.token, displayName: localPackageName(value) ?? curated.token };
  if (validLocalPackageId(value)) return { kind: 'formula', token: value.toLocaleLowerCase('en-US'), displayName: value.trim() };
  return undefined;
}

async function brewExecutable(platform: NodeJS.Platform) {
  if (platform !== 'darwin' || process.platform !== 'darwin') throw new Error('BREW_UNAVAILABLE');
  for (const candidate of ['/opt/homebrew/bin/brew', '/usr/local/bin/brew']) {
    try {
      await access(candidate, constants.X_OK);
      return candidate;
    } catch { /* Check only Homebrew's documented default prefixes. */ }
  }
  throw new Error('BREW_UNAVAILABLE');
}

export function createHomebrewRunner(platform: NodeJS.Platform): HomebrewRunner {
  return async (args, signal, timeout = 30_000) => {
    signal.throwIfAborted();
    const executable = await brewExecutable(platform);
    return new Promise((resolveResult, reject) => {
      execFile(executable, args, {
        shell: false,
        windowsHide: true,
        timeout,
        signal,
        maxBuffer: 512 * 1024,
        encoding: 'utf8',
        env: { ...process.env, LC_ALL: 'C', LANG: 'C', HOMEBREW_NO_ANALYTICS: '1', HOMEBREW_NO_AUTO_UPDATE: '1', HOMEBREW_NO_INSTALL_UPGRADE: '1' },
      }, (error, stdout, stderr) => {
        if (signal.aborted) return reject(signal.reason);
        if (error?.code === 'ENOENT') return reject(new Error('BREW_UNAVAILABLE'));
        if (error && (error.killed || typeof error.code !== 'number')) return reject(new Error('BREW_UNCONFIRMED'));
        const code = Number(error?.code ?? 0);
        resolveResult({ code, output: code === 0 ? stdout : stdout + '\n' + stderr });
      });
    });
  };
}

function isChildPath(parent: string, child: string) {
  const childPath = relative(parent, child);
  return childPath !== '' && childPath !== '..' && !childPath.startsWith('..' + sep) && !isAbsolute(childPath);
}

function readInfo(kind: PackageKind, token: string, result: HomebrewResult): Record<string, unknown> | undefined {
  if (result.code !== 0) {
    const marker = kind === 'formula' ? 'No available formula with the name' : 'No available cask with the name';
    if (result.output.includes(marker) && result.output.toLocaleLowerCase('en-US').includes(token.toLocaleLowerCase('en-US'))) return undefined;
    throw new Error('BREW_UNCONFIRMED');
  }
  let payload: unknown;
  try { payload = JSON.parse(result.output); } catch { throw new Error('BREW_UNCONFIRMED'); }
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) throw new Error('BREW_UNCONFIRMED');
  const key = kind === 'formula' ? 'formulae' : 'casks';
  const entries = (payload as Record<string, unknown>)[key];
  if (!Array.isArray(entries)) throw new Error('BREW_UNCONFIRMED');
  const matches = entries.filter((entry): entry is Record<string, unknown> => {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return false;
    const name = kind === 'formula' ? entry.name : entry.token;
    return typeof name === 'string' && name.toLocaleLowerCase('en-US') === token.toLocaleLowerCase('en-US');
  });
  if (matches.length > 1) throw new Error('BREW_UNCONFIRMED');
  if (!matches.length) return undefined;
  const entry = matches[0];
  const tap = entry.tap;
  if (tap !== (kind === 'formula' ? 'homebrew/core' : 'homebrew/cask')) throw new Error('BREW_UNTRUSTED_SOURCE');
  return entry;
}

function packageState(kind: PackageKind, entry: Record<string, unknown>, purpose: 'inspect' | 'install' | 'download'): LocalPackageState {
  let installedVersions: string[] = [];
  let availableValue: unknown;
  if (kind === 'formula') {
    const installed = entry.installed;
    if (!Array.isArray(installed) || installed.some(item => !item || typeof item !== 'object' || Array.isArray(item)
      || typeof (item as Record<string, unknown>).version !== 'string')) throw new Error('BREW_UNCONFIRMED');
    installedVersions = installed.map(item => (item as Record<string, string>).version);
    const versions = entry.versions;
    if (!versions || typeof versions !== 'object' || Array.isArray(versions)) throw new Error('BREW_UNCONFIRMED');
    availableValue = (versions as Record<string, unknown>).stable;
  } else {
    const installed = entry.installed;
    if (installed !== null && installed !== undefined && typeof installed !== 'string') throw new Error('BREW_UNCONFIRMED');
    if (typeof installed === 'string') installedVersions = [installed];
    availableValue = entry.version;
  }
  const uniqueInstalled = [...new Set(installedVersions)];
  if (uniqueInstalled.length > 1 || uniqueInstalled.some(version => !validPackageVersion(version))) throw new Error('BREW_UNCONFIRMED');
  const installed = uniqueInstalled[0] ?? null;
  if (purpose === 'inspect') return { installed, available: null };
  const available = validPackageVersion(availableValue) ? availableValue : null;
  return { installed, available };
}

function queryIdentity(query: string): PackageIdentity | undefined {
  const normalized = normalize(query);
  const curated = curatedPackages.find(item => {
    const name = localPackageName(item.windowsId) ?? item.token;
    return item.windowsId.toLocaleLowerCase('en-US') === normalized || normalize(name) === normalized || normalize(item.token) === normalized;
  });
  if (curated) return { kind: curated.kind, token: curated.token, displayName: localPackageName(curated.windowsId) ?? curated.token };
  const encoded = parsePackageId(query);
  if (query.startsWith('brew.') && encoded) return encoded;
  return undefined;
}

export function createHomebrewPackageManager(dependencies: { platform: NodeJS.Platform; runBrew?: HomebrewRunner; installHomebrew?: HomebrewInstaller }) {
  const run = dependencies.runBrew ?? createHomebrewRunner(dependencies.platform);
  const install = dependencies.installHomebrew ?? ((signal: AbortSignal) => installHomebrew(dependencies.platform, signal));
  const ensureMac = () => { if (dependencies.platform !== 'darwin') throw new Error('BREW_UNAVAILABLE'); };
  const readDetails = async (identity: PackageIdentity, signal: AbortSignal, purpose: 'inspect' | 'install' | 'download') => {
    ensureMac();
    const result = await run(['info', '--json=v2', '--' + identity.kind, identity.token], signal, 120_000);
    const entry = readInfo(identity.kind, identity.token, result);
    return { entry, state: entry ? packageState(identity.kind, entry, purpose) : { installed: null, available: null } };
  };
  const read = async (identity: PackageIdentity, signal: AbortSignal, purpose: 'inspect' | 'install' | 'download') =>
    (await readDetails(identity, signal, purpose)).state;

  return {
    async prepare(signal: AbortSignal) {
      ensureMac();
      let version: HomebrewResult;
      try {
        version = await run(['--version'], signal);
      } catch (error) {
        if (signal.aborted) throw error;
        if (!(error instanceof Error) || error.message !== 'BREW_UNAVAILABLE') throw error;
        await install(signal);
        signal.throwIfAborted();
        try { version = await run(['--version'], signal); } catch { throw new Error('BREW_INSTALL_UNCONFIRMED'); }
      }
      if (version.code !== 0 || !/^Homebrew\s+[\d.]+/mu.test(version.output)) throw new Error('BREW_UNAVAILABLE');
      const update = await run(['update', '--quiet'], signal, 300_000);
      if (update.code !== 0) throw new Error('BREW_UPDATE_FAILED');
    },
    async resolvePackage(query: string, signal: AbortSignal): Promise<LocalPackageLookup> {
      ensureMac();
      if (typeof query !== 'string' || query.trim().length < 2 || query.length > 120
        || /[\p{Cc}\p{Cf}'"“”《》<>/\\;|&]/u.test(query) || query.includes(String.fromCharCode(96))) throw new Error('INVALID_PACKAGE_QUERY');
      const known = queryIdentity(query);
      const token = query.trim().toLocaleLowerCase('en-US').replace(/\s+/gu, '-');
      if (!known && !validLocalPackageId(token)) return { matches: [], complete: true };
      const identities = known ? [known] : [
        { kind: 'formula' as const, token, displayName: query.trim() },
        { kind: 'cask' as const, token, displayName: query.trim() },
      ];
      const matches: LocalPackageLookup['matches'] = [];
      for (const identity of identities) {
        const state = await read(identity, signal, 'install');
        if (state.available) matches.push({ packageId: encodedId(identity.kind, identity.token),
          name: identities.length === 1 ? identity.displayName : identity.displayName + ' (' + identity.kind + ')' });
      }
      return { matches, complete: true };
    },
    async inspect(packageId: string, signal: AbortSignal, purpose: 'inspect' | 'install' | 'download' = 'inspect'): Promise<LocalPackageState> {
      ensureMac();
      const identity = parsePackageId(packageId);
      if (!identity) throw new Error('INVALID_PACKAGE_ID');
      return read(identity, signal, purpose);
    },
    async install(packageId: string, version: string, signal: AbortSignal): Promise<'completed' | 'failed' | 'unknown'> {
      ensureMac();
      if (!validPackageVersion(version)) throw new Error('INVALID_VERSION');
      const identity = parsePackageId(packageId);
      if (!identity) throw new Error('INVALID_PACKAGE_ID');
      try {
        const current = await read(identity, signal, 'install');
        if (current.installed) return 'failed';
        if (current.available !== version) throw new Error('BREW_VERSION_CHANGED');
        const result = await run(['install', '--' + identity.kind, identity.token], signal, 300_000);
        return result.code === 0 ? 'completed' : 'failed';
      } catch (error) {
        if (signal.aborted) throw error;
        if (error instanceof Error && ['BREW_VERSION_CHANGED', 'BREW_UNTRUSTED_SOURCE'].includes(error.message)) throw error;
        return 'unknown';
      }
    },
    async downloadCaskInstaller(packageId: string, version: string, directory: string, signal: AbortSignal) {
      ensureMac();
      if (!validPackageVersion(version)) throw new Error('INVALID_VERSION');
      const identity = parsePackageId(packageId);
      if (!identity || identity.kind !== 'cask') throw new Error('BREW_FORMULA_NO_INSTALLER');
      if (!isAbsolute(directory)) throw new Error('DOWNLOAD_DIRECTORY_UNSAFE');
      const { entry, state } = await readDetails(identity, signal, 'download');
      if (state.available !== version) throw new Error('BREW_VERSION_CHANGED');
      if (!entry || typeof entry.sha256 !== 'string' || !/^[a-f0-9]{64}$/iu.test(entry.sha256)) throw new Error('BREW_CASK_NO_SHA');
      const expectedSha256 = entry.sha256.toLocaleLowerCase('en-US');
      const fetched = await run(['fetch', '--cask', '--force', '--quiet', identity.token], signal, 300_000);
      if (fetched.code !== 0) throw new Error('BREW_FETCH_FAILED');
      const [cacheResult, artifactResult] = await Promise.all([
        run(['--cache'], signal),
        run(['--cache', '--cask', identity.token], signal),
      ]);
      if (cacheResult.code !== 0 || artifactResult.code !== 0) throw new Error('BREW_CACHE_UNCONFIRMED');
      const cachePath = cacheResult.output.trim();
      const artifactPath = artifactResult.output.trim();
      if (!isAbsolute(cachePath) || !isAbsolute(artifactPath) || cachePath.includes('\n') || artifactPath.includes('\n')) {
        throw new Error('BREW_CACHE_UNCONFIRMED');
      }
      const cache = await realpath(cachePath);
      const source = await realpath(artifactPath);
      if (!isChildPath(cache, source)) throw new Error('BREW_CACHE_UNCONFIRMED');
      const sourceDetails = await lstat(artifactPath);
      if (!sourceDetails.isFile() || sourceDetails.isSymbolicLink() || sourceDetails.size <= 0
        || sourceDetails.size > 2 * 1024 * 1024 * 1024) throw new Error('BREW_CACHE_UNCONFIRMED');
      const fileName = basename(source);
      if (!fileName || fileName.length > 180 || /[\p{Cc}\p{Cf}]/u.test(fileName)) throw new Error('BREW_CACHE_UNCONFIRMED');
      const target = resolve(directory, fileName);
      if (!isChildPath(resolve(directory), target)) throw new Error('DOWNLOAD_DIRECTORY_UNSAFE');
      await copyFile(source, target, constants.COPYFILE_EXCL);
      return { path: target, size: sourceDetails.size, sha256: expectedSha256 };
    },
  };
}
