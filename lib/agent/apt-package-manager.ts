import { execFile } from 'node:child_process';
import { localPackageName, validLocalPackageId, validPackageVersion } from '@/packages/agent-core/local-device-request';
import type { LocalPackageLookup, LocalPackageState } from '@/packages/contracts/local-device';

export type AptCommand = 'apt-cache' | 'apt-get';
export type AptResult = { code: number; output: string };
export type AptRunner = (command: AptCommand, args: string[], signal: AbortSignal, timeout?: number, cwd?: string) => Promise<AptResult>;

const curatedAptPackages = [
  { windowsId: 'Microsoft.VisualStudioCode', id: 'code' },
  { windowsId: '7zip.7zip', id: '7zip' },
  { windowsId: 'VideoLAN.VLC', id: 'vlc' },
  { windowsId: 'Mozilla.Firefox', id: 'firefox' },
  { windowsId: 'Google.Chrome', id: 'google-chrome-stable' },
  { windowsId: 'Git.Git', id: 'git' },
  { windowsId: 'OBSProject.OBSStudio', id: 'obs-studio' },
] as const;

const normalize = (value: string) => value.normalize('NFKC').trim().replace(/\s+/gu, ' ').toLocaleLowerCase('en-US');

export function createAptRunner(platform: NodeJS.Platform): AptRunner {
  return (command, args, signal, timeout = 30_000, cwd) => {
    signal.throwIfAborted();
    if (platform !== 'linux' || process.platform !== 'linux') throw new Error('APT_UNAVAILABLE');
    const elevate = command === 'apt-get' && args[0] === 'install'
      && typeof process.geteuid === 'function' && process.geteuid() !== 0;
    const executable = elevate ? '/usr/bin/sudo' : command === 'apt-cache' ? '/usr/bin/apt-cache' : '/usr/bin/apt-get';
    const commandArgs = elevate ? ['-n', '/usr/bin/apt-get', ...args] : args;
    return new Promise((resolve, reject) => {
      execFile(executable, commandArgs, {
        shell: false,
        windowsHide: true,
        timeout,
        signal,
        ...(cwd ? { cwd } : {}),
        maxBuffer: 256 * 1024,
        encoding: 'utf8',
        env: { ...process.env, LC_ALL: 'C', LANG: 'C', DEBIAN_FRONTEND: 'noninteractive' },
      }, (error, stdout, stderr) => {
        if (signal.aborted) return reject(signal.reason);
        if (error?.code === 'ENOENT') return reject(new Error(elevate ? 'APT_ELEVATION_UNAVAILABLE' : 'APT_UNAVAILABLE'));
        if (error && (error.killed || typeof error.code !== 'number')) return reject(new Error('APT_UNCONFIRMED'));
        const code = Number(error?.code ?? 0);
        const output = code === 0 ? stdout : `${stdout}\n${stderr}`;
        if (elevate && /password is required|a terminal is required|not in the sudoers|not allowed to execute/iu.test(output)) {
          return reject(new Error('APT_PRIVILEGE_REQUIRED'));
        }
        resolve({ code, output });
      });
    });
  };
}

export function aptPackageIdFor(value: string) {
  const curated = curatedAptPackages.find(item => item.windowsId === value);
  if (curated) return curated.id;
  if (!validLocalPackageId(value)) throw new Error('INVALID_PACKAGE_ID');
  return value.toLocaleLowerCase('en-US');
}

function parseAptPolicy(packageId: string, result: AptResult): LocalPackageState {
  if (result.code !== 0) throw new Error('APT_VERSION_UNCONFIRMED');
  const lines = result.output.split(/\r?\n/u);
  if (lines[0]?.trim() !== `${packageId}:`) throw new Error('APT_VERSION_UNCONFIRMED');
  const installedLines = lines.filter(line => /^\s*Installed:\s*/u.test(line));
  const candidateLines = lines.filter(line => /^\s*Candidate:\s*/u.test(line));
  if (installedLines.length !== 1 || candidateLines.length !== 1) throw new Error('APT_VERSION_UNCONFIRMED');
  const installedText = installedLines[0].replace(/^\s*Installed:\s*/u, '').trim();
  const candidateText = candidateLines[0].replace(/^\s*Candidate:\s*/u, '').trim();
  const installed = installedText === '(none)' ? null : installedText;
  const available = candidateText === '(none)' ? null : candidateText;
  if (installed !== null && !validPackageVersion(installed) || available !== null && !validPackageVersion(available)) {
    throw new Error('APT_VERSION_UNCONFIRMED');
  }
  return { installed, available };
}

function resolveIdentity(query: string) {
  const normalized = normalize(query);
  const curated = curatedAptPackages.find(item => {
    const name = localPackageName(item.windowsId);
    return name !== undefined && normalize(name) === normalized;
  });
  if (curated) return { packageId: curated.id, name: localPackageName(curated.windowsId) ?? curated.id };
  if (validLocalPackageId(query)) return { packageId: query.toLocaleLowerCase('en-US'), name: query.trim() };
  return null;
}

export function createAptPackageManager(dependencies: { platform: NodeJS.Platform; runApt?: AptRunner }) {
  const run = dependencies.runApt ?? createAptRunner(dependencies.platform);
  const ensureLinux = () => {
    if (dependencies.platform !== 'linux') throw new Error('APT_UNAVAILABLE');
  };
  const readPolicy = async (packageId: string, signal: AbortSignal) => {
    ensureLinux();
    if (!validLocalPackageId(packageId)) throw new Error('INVALID_PACKAGE_ID');
    const result = await run('apt-cache', ['policy', packageId], signal);
    if (result.code === 0 && /^N:\s+Unable to locate package\s+/mu.test(result.output)) return { installed: null, available: null };
    return parseAptPolicy(packageId, result);
  };

  return {
    async prepare(signal: AbortSignal) {
      ensureLinux();
      for (const command of ['apt-cache', 'apt-get'] as const) {
        const result = await run(command, ['--version'], signal);
        if (result.code !== 0) throw new Error('APT_UNAVAILABLE');
      }
    },
    async resolvePackage(query: string, signal: AbortSignal): Promise<LocalPackageLookup> {
      ensureLinux();
      if (typeof query !== 'string' || query.trim().length < 2 || query.length > 80
        || /[\p{Cc}\p{Cf}`'"“”《》<>/\\;|&]/u.test(query)) throw new Error('INVALID_PACKAGE_QUERY');
      const identity = resolveIdentity(query);
      if (!identity) return { matches: [], complete: true };
      const state = await readPolicy(identity.packageId, signal);
      return state.available
        ? { matches: [{ packageId: identity.packageId, name: identity.name }], complete: true }
        : { matches: [], complete: true };
    },
    async inspect(packageId: string, signal: AbortSignal, purpose: 'inspect' | 'install' | 'download' = 'inspect'): Promise<LocalPackageState> {
      ensureLinux();
      const id = aptPackageIdFor(packageId);
      const state = await readPolicy(id, signal);
      return purpose === 'inspect' ? { installed: state.installed, available: null } : state;
    },
    async install(packageId: string, version: string, signal: AbortSignal): Promise<'completed' | 'failed' | 'unknown'> {
      ensureLinux();
      if (!validPackageVersion(version)) throw new Error('INVALID_VERSION');
      const id = aptPackageIdFor(packageId);
      try {
        const { code } = await run('apt-get', ['install', '--assume-yes', '--no-install-recommends', '--no-upgrade', '--no-remove', `${id}=${version}`], signal, 300_000);
        return code === 0 ? 'completed' : 'failed';
      } catch (error) {
        if (signal.aborted) throw error;
        if (error instanceof Error && ['APT_PRIVILEGE_REQUIRED', 'APT_ELEVATION_UNAVAILABLE'].includes(error.message)) throw error;
        return 'unknown';
      }
    },
  };
}
