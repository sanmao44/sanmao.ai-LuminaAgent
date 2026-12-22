import { execFile } from 'node:child_process';
import { homedir } from 'node:os';
import { isAbsolute, join, relative, sep } from 'node:path';
import { lstat, realpath, stat } from 'node:fs/promises';
import { localPackageName, validLocalPackageId, validPackageVersion } from '@/packages/agent-core/local-device-request';
import { LOCAL_PACKAGE_DOWNLOAD_MAX_BYTES, LOCAL_PACKAGE_DOWNLOAD_MAX_FILES } from '@/packages/contracts/local-device';
import type { LocalPackageCandidate, LocalPackageLookup, LocalPackageState } from '@/packages/contracts/local-device';
import { bootstrapHomebrew, type HomebrewBootstrap } from './homebrew-bootstrap';

type HomebrewKind = 'formula' | 'cask';
type RecordValue = Record<string, unknown>;
export type HomebrewCommandResult = { code: number; stdout: string; stderr?: string };
export type HomebrewRunner = (args: string[], signal: AbortSignal, timeoutMs?: number) => Promise<HomebrewCommandResult>;
type Reference = { kind: HomebrewKind; token: string };
type PackageInfo = Reference & { packageId: string; name: string; version: string; installed: string | null };

const SEARCH_LIMIT = 50;
const TOKEN = /^[a-z0-9][a-z0-9._+@-]{0,110}$/u;
const packageIdFor = (ref: Reference) => 'homebrew.' + ref.kind + '.' + ref.token;
const tapFor = (kind: HomebrewKind) => kind === 'formula' ? 'homebrew/core' : 'homebrew/cask';
const qualified = (ref: Reference) => tapFor(ref.kind) + '/' + ref.token;
const isRecord = (value: unknown): value is RecordValue => Boolean(value && typeof value === 'object' && !Array.isArray(value));
const normalized = (value: string) => value.normalize('NFKC').toLowerCase().replace(/[^a-z0-9]+/gu, '');

function isChildPath(parent: string, child: string) {
  const path = relative(parent, child);
  return path.length > 0 && path !== '..' && !path.startsWith('..' + sep) && !isAbsolute(path);
}

function parseReference(value: string, platform: NodeJS.Platform): Reference | null {
  const match = /^homebrew\.(formula|cask)\.([a-z0-9][a-z0-9._+@-]{0,110})$/u.exec(value);
  return match && (match[1] !== 'cask' || platform !== 'linux') ? { kind: match[1] as HomebrewKind, token: match[2] } : null;
}
function readNames(record: RecordValue, kind: HomebrewKind): string[] {
  if (typeof record.name === 'string' && record.name.trim()) return [record.name.trim()];
  if (Array.isArray(record.name)) return record.name.filter((value): value is string => typeof value === 'string' && value.trim().length > 0);
  if (kind === 'formula' && typeof record.full_name === 'string') return [record.full_name.split('/').at(-1) || record.full_name];
  return [];
}
function readVersion(record: RecordValue, kind: HomebrewKind): string | null {
  const value = kind === 'formula' ? (isRecord(record.versions) ? record.versions.stable : undefined) : record.version;
  return validPackageVersion(value) ? value : null;
}
function readInstalledVersion(record: RecordValue, kind: HomebrewKind): string | null {
  if (kind === 'cask') {
    const value = record.installed;
    return value === undefined || value === null || value === '' ? null : validPackageVersion(value) ? value : null;
  }
  if (!Array.isArray(record.installed)) return null;
  const versions = [...new Set(record.installed.filter(isRecord).map(item => item.version).filter(validPackageVersion))];
  return versions.length === 1 ? versions[0] : null;
}
function parseInfo(output: string): { formulae: unknown[]; casks: unknown[] } {
  if (output.length > 8 * 1024 * 1024) throw new Error('HOMEBREW_INFO_TOO_LARGE');
  let value: unknown;
  try { value = JSON.parse(output); } catch { throw new Error('HOMEBREW_INFO_UNCONFIRMED'); }
  if (!isRecord(value) || !Array.isArray(value.formulae) || !Array.isArray(value.casks)) throw new Error('HOMEBREW_INFO_UNCONFIRMED');
  return value as { formulae: unknown[]; casks: unknown[] };
}
function infoForRecord(record: RecordValue, ref: Reference): PackageInfo {
  const token = ref.kind === 'cask' ? record.token
    : typeof record.full_name === 'string' ? record.full_name.split('/').at(-1) : record.name;
  if (record.tap !== tapFor(ref.kind) || token !== ref.token) throw new Error('HOMEBREW_SOURCE_UNCONFIRMED');
  const version = readVersion(record, ref.kind);
  const name = readNames(record, ref.kind)[0] || ref.token;
  if (!version || !validLocalPackageId(packageIdFor(ref))) throw new Error('HOMEBREW_VERSION_UNCONFIRMED');
  return { ...ref, packageId: packageIdFor(ref), name, version, installed: readInstalledVersion(record, ref.kind) };
}
function readSearch(output: string): string[] {
  if (output.length > 1024 * 1024) throw new Error('HOMEBREW_SEARCH_TOO_LARGE');
  const tokens: string[] = [];
  for (const raw of output.split(/\r?\n/u)) {
    const line = raw.trim();
    if (!line || line.startsWith('==>') || /^no (?:formulae|casks) found/iu.test(line)) continue;
    if (!TOKEN.test(line)) throw new Error('HOMEBREW_SEARCH_UNCONFIRMED');
    tokens.push(line);
  }
  return tokens;
}
function prefixes(platform: NodeJS.Platform, home: string) {
  return platform === 'darwin' ? ['/opt/homebrew', '/usr/local']
    : platform === 'linux' ? ['/home/linuxbrew/.linuxbrew', join(home, '.linuxbrew')] : [];
}
async function resolveExecutable(platform: NodeJS.Platform, home: string) {
  for (const prefixValue of prefixes(platform, home)) {
    try {
      const prefix = await realpath(prefixValue);
      const executable = join(prefixValue, 'bin', 'brew');
      const target = await realpath(executable);
      const details = await stat(target);
      const rel = relative(prefix, target);
      if (details.isFile() && (details.mode & 0o111) !== 0 && rel !== '..' && !rel.startsWith('..' + sep) && !isAbsolute(rel)) return { executable, prefix };
    } catch { /* Continue through fixed Homebrew prefixes only. */ }
  }
  throw new Error('HOMEBREW_UNAVAILABLE');
}
function systemRunner(platform: NodeJS.Platform, home: string): HomebrewRunner {
  return async (args, signal, timeoutMs = 30_000) => {
    signal.throwIfAborted();
    if (!args.length || args.some(arg => arg.length > 512 || /[\u0000\r\n]/u.test(arg))) throw new Error('HOMEBREW_ARGUMENT_INVALID');
    const { executable, prefix } = await resolveExecutable(platform, home);
    const pathValue = platform === 'darwin'
      ? [join(prefix, 'bin'), join(prefix, 'sbin'), '/usr/bin', '/bin', '/usr/sbin', '/sbin'].join(':')
      : [join(prefix, 'bin'), join(prefix, 'sbin'), '/usr/bin', '/bin'].join(':');
    const env: NodeJS.ProcessEnv = {
      NODE_ENV: 'production', HOME: home, PATH: pathValue, LANG: 'en_US.UTF-8', LC_ALL: 'en_US.UTF-8', NO_COLOR: '1',
      HOMEBREW_NO_ASK: '1', HOMEBREW_NO_ANALYTICS: '1', HOMEBREW_NO_INSTALL_UPGRADE: '1',
      HOMEBREW_NO_INSTALL_CLEANUP: '1', HOMEBREW_NO_INSTALLED_DEPENDENTS_CHECK: '1', HOMEBREW_NO_SUDO: '1',
    };
    return new Promise((resolve, reject) => {
      execFile(executable, args, { shell: false, windowsHide: true, timeout: timeoutMs, signal, maxBuffer: 8 * 1024 * 1024, encoding: 'utf8', env },
        (error, stdout, stderr) => {
          if (signal.aborted) return reject(signal.reason);
          if (error?.code === 'ENOENT') return reject(new Error('HOMEBREW_UNAVAILABLE'));
          if (error?.killed || error?.signal || error?.code === 'ETIMEDOUT') return reject(new Error('HOMEBREW_UNCONFIRMED'));
          resolve({ code: typeof error?.code === 'number' ? error.code : error ? 1 : 0, stdout, stderr });
        });
    });
  };
}

export function createHomebrewPackageManager(dependencies: {
  platform?: NodeJS.Platform;
  architecture?: NodeJS.Architecture;
  homeDirectory?: string;
  runHomebrew?: HomebrewRunner;
  bootstrap?: HomebrewBootstrap;
}) {
  const platform = dependencies.platform || process.platform;
  const architecture = dependencies.architecture || process.arch;
  const home = dependencies.homeDirectory || homedir();
  const run = dependencies.runHomebrew || systemRunner(platform, home);
  const bootstrap = dependencies.bootstrap || bootstrapHomebrew;
  const checked = async (args: string[], signal: AbortSignal, timeoutMs?: number) => {
    const result = await run(args, signal, timeoutMs);
    signal.throwIfAborted();
    if (!result || !Number.isSafeInteger(result.code) || typeof result.stdout !== 'string') throw new Error('HOMEBREW_RESULT_UNCONFIRMED');
    if (result.code !== 0) throw new Error('HOMEBREW_COMMAND_FAILED');
    return result.stdout;
  };
  const lookupInfo = async (ref: Reference, signal: AbortSignal): Promise<PackageInfo> => {
    const output = await checked(['info', '--json=v2', '--' + ref.kind, qualified(ref)], signal);
    const items = (ref.kind === 'formula' ? parseInfo(output).formulae : parseInfo(output).casks).filter(isRecord);
    const exact = items.filter(record => {
      const token = ref.kind === 'cask' ? record.token
        : typeof record.full_name === 'string' ? record.full_name.split('/').at(-1) : record.name;
      return record.tap === tapFor(ref.kind) && token === ref.token;
    });
    if (exact.length !== 1) throw new Error(exact.length ? 'HOMEBREW_PACKAGE_AMBIGUOUS' : 'HOMEBREW_PACKAGE_NOT_FOUND');
    return infoForRecord(exact[0], ref);
  };
  async function resolvePackage(query: string, signal: AbortSignal): Promise<LocalPackageLookup> {
    if (typeof query !== 'string' || query.trim().length < 2 || query.length > 80
      || /^\s*-/u.test(query) || /[\p{Cc}\p{Cf}\x60'"“”《》<>/\\;|&]/u.test(query)) throw new Error('INVALID_PACKAGE_QUERY');
    const direct = parseReference(query, platform);
    if (!direct && platform === 'linux' && /^homebrew\.cask\./u.test(query)) throw new Error('HOMEBREW_CASK_UNSUPPORTED');
    if (direct) {
      const item = await lookupInfo(direct, signal);
      return { complete: true, matches: [{ packageId: item.packageId, name: item.name, exactMatch: true }] };
    }
    const terms = [...new Set([query.trim(), query.trim().replace(/\s+/gu, '-')])];
    const found = new Map<string, Reference>();
    for (const kind of (platform === 'linux' ? ['formula'] as const : ['formula', 'cask'] as const)) {
      for (const term of terms) {
        if (!term || term.length > 80) continue;
        const output = await checked(['search', '--' + kind, term], signal);
        for (const token of readSearch(output)) found.set(packageIdFor({ kind, token }), { kind, token });
        if (found.size > SEARCH_LIMIT) break;
      }
      if (found.size > SEARCH_LIMIT) break;
    }
    const key = normalized(query);
    const refs = [...found.values()].slice(0, SEARCH_LIMIT);
    const exactRefs = refs.filter(ref => normalized(ref.token) === key);
    const exactItems = await Promise.all(exactRefs.map(ref => lookupInfo(ref, signal)));
    const matches: LocalPackageCandidate[] = exactItems.length
      ? exactItems.map(item => ({ packageId: item.packageId, name: item.name, exactMatch: true }))
      : refs.slice(0, 8).map(ref => ({
        packageId: packageIdFor(ref),
        name: (ref.kind === 'cask' ? 'Homebrew cask: ' : 'Homebrew formula: ') + ref.token.replace(/[._+@-]+/gu, ' '),
        exactMatch: false,
      }));
    return { matches, complete: found.size <= SEARCH_LIMIT };
  }
  const resolveReference = async (packageId: string, signal: AbortSignal): Promise<Reference> => {
    const direct = parseReference(packageId, platform);
    if (direct) return direct;
    const label = localPackageName(packageId);
    if (!label) throw new Error('HOMEBREW_PACKAGE_ID_UNCONFIRMED');
    const lookup = await resolvePackage(label, signal);
    const exact = lookup.matches.filter(candidate => candidate.exactMatch !== false);
    if (!lookup.complete || exact.length !== 1) throw new Error('HOMEBREW_PACKAGE_AMBIGUOUS');
    const ref = parseReference(exact[0].packageId, platform);
    if (!ref) throw new Error('HOMEBREW_PACKAGE_ID_UNCONFIRMED');
    return ref;
  };
  async function inspect(packageId: string, signal: AbortSignal, purpose: 'inspect' | 'install' | 'download' = 'inspect'): Promise<LocalPackageState> {
    const ref = await resolveReference(packageId, signal);
    if (purpose === 'inspect') {
      const output = await checked(['info', '--json=v2', '--installed'], signal);
      const document = parseInfo(output);
      const items = (ref.kind === 'formula' ? document.formulae : document.casks).filter(isRecord).filter(record => {
        const token = ref.kind === 'cask' ? record.token
          : typeof record.full_name === 'string' ? record.full_name.split('/').at(-1) : record.name;
        return record.tap === tapFor(ref.kind) && token === ref.token;
      });
      if (items.length > 1) throw new Error('HOMEBREW_PACKAGE_AMBIGUOUS');
      return { installed: items.length ? infoForRecord(items[0], ref).installed : null, available: null };
    }
    if (purpose !== 'install' && purpose !== 'download') throw new Error('INVALID_PACKAGE_ACTION');
    const item = await lookupInfo(ref, signal);
    return { installed: item.installed, available: item.version };
  }
  async function download(packageId: string, version: string, signal: AbortSignal) {
    if (!validPackageVersion(version)) throw new Error('INVALID_VERSION');
    const ref = await resolveReference(packageId, signal);
    const item = await lookupInfo(ref, signal);
    if (item.version !== version) throw new Error('HOMEBREW_VERSION_CHANGED');
    await checked(['fetch', '--retry', '--' + ref.kind, qualified(ref)], signal, 600_000);
    const fetchedItem = await lookupInfo(ref, signal);
    if (fetchedItem.version !== version) throw new Error('HOMEBREW_VERSION_CHANGED');
    const cacheDirectoryValue = (await checked(['--cache'], signal)).trim();
    const cachedPaths = (await checked(['--cache', '--' + ref.kind, qualified(ref)], signal)).split(/\r?\n/u).map(value => value.trim()).filter(Boolean);
    if (!isAbsolute(cacheDirectoryValue) || cachedPaths.length === 0 || cachedPaths.length > LOCAL_PACKAGE_DOWNLOAD_MAX_FILES
      || cachedPaths.some(value => !isAbsolute(value) || value.length > 4096)) throw new Error('HOMEBREW_CACHE_UNCONFIRMED');
    const cacheDirectory = await realpath(cacheDirectoryValue);
    if (!(await stat(cacheDirectory)).isDirectory()) throw new Error('HOMEBREW_CACHE_UNCONFIRMED');
    const files: string[] = [];
    for (const candidate of [...new Set(cachedPaths)]) {
      const details = await lstat(candidate);
      if (details.isSymbolicLink() || !details.isFile() || details.size <= 0 || details.size > LOCAL_PACKAGE_DOWNLOAD_MAX_BYTES) {
        throw new Error('HOMEBREW_CACHE_UNCONFIRMED');
      }
      const file = await realpath(candidate);
      if (!isChildPath(cacheDirectory, file)) throw new Error('HOMEBREW_CACHE_UNCONFIRMED');
      files.push(file);
    }
    if (files.length === 0 || files.length > LOCAL_PACKAGE_DOWNLOAD_MAX_FILES) throw new Error('HOMEBREW_CACHE_UNCONFIRMED');
    return { cacheDirectory, files };
  }

  async function install(packageId: string, version: string, signal: AbortSignal): Promise<'completed' | 'failed' | 'unknown'> {
    if (!validPackageVersion(version)) throw new Error('INVALID_VERSION');
    const ref = await resolveReference(packageId, signal);
    let item: PackageInfo;
    try { item = await lookupInfo(ref, signal); }
    catch (error) { if (signal.aborted) throw error; return 'failed'; }
    if (item.version !== version) return 'failed';
    if (item.installed === version) return 'completed';
    const result = await run(['install', '--' + ref.kind, qualified(ref), '--no-ask'], signal, 600_000).catch(error => {
      if (signal.aborted) throw error;
      return null;
    });
    return !result ? 'unknown' : result.code === 0 ? 'completed' : 'failed';
  }
  return {
    packageManager: 'homebrew' as const,
    async prepare(signal: AbortSignal, options: { installIfMissing?: boolean } = {}) {
      const verify = async () => {
        const output = await checked(['--version'], signal);
        if (!/^Homebrew\s+\d/u.test(output.trim())) throw new Error('HOMEBREW_UNCONFIRMED');
      };
      try { await verify(); }
      catch (error) {
        if (signal.aborted || !options.installIfMissing || !(error instanceof Error) || error.message !== 'HOMEBREW_UNAVAILABLE') throw error;
        await bootstrap({ platform, architecture, signal });
        await verify();
      }
    },
    resolvePackage,
    inspect,
    install,
    download,
  };
}

