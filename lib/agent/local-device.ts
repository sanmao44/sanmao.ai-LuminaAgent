import { execFile } from 'node:child_process';
import { statfs } from 'node:fs/promises';
import { arch, cpus, freemem, release, totalmem, type, uptime } from 'node:os';
import { isAbsolute, join } from 'node:path';
import { localPackageName, validPackageVersion } from '@/packages/agent-core/local-device-request';
import type { LocalDevicePort } from '@/packages/contracts/local-device';

// Select the Microsoft App Installer alias explicitly, never a project executable on PATH.
function winget(args: string[], signal: AbortSignal, timeout = 22_000): Promise<{ code: number; output: string }> {
  signal.throwIfAborted();
  const base = process.env.LOCALAPPDATA;
  if (process.platform !== 'win32' || !base || !isAbsolute(base)) throw new Error('WINGET_UNAVAILABLE');
  const executable = join(base, 'Microsoft', 'WindowsApps', 'Microsoft.DesktopAppInstaller_8wekyb3d8bbwe', 'winget.exe');
  return new Promise((resolve, reject) => {
    execFile(executable, args, { shell: false, windowsHide: true, timeout, signal, maxBuffer: 256 * 1024, encoding: 'utf8' }, (error, stdout) => {
      if (error && (error.killed || typeof error.code !== 'number')) return reject(new Error('WINGET_UNCONFIRMED'));
      resolve({ code: Number(error?.code ?? 0) >>> 0, output: stdout });
    });
  });
}

async function verifySource(signal: AbortSignal) {
  const { code, output } = await winget(['source', 'export', 'winget'], signal);
  const source = JSON.parse(output.trim());
  if (code !== 0 || source?.Name !== 'winget' || source.Arg !== 'https://cdn.winget.microsoft.com/cache'
    || source.Type !== 'Microsoft.PreIndexed.Package' || source.Identifier !== 'Microsoft.Winget.Source_8wekyb3d8bbwe') {
    throw new Error('WINGET_SOURCE_CHANGED');
  }
}

function exactArgs(packageId: string) {
  if (!localPackageName(packageId)) throw new Error('UNKNOWN_PACKAGE');
  return ['--source', 'winget', '--id', packageId, '--exact', '--disable-interactivity'];
}

// Exit 0 alone is insufficient. Refuse localized banners, truncated IDs, duplicate rows and unknown versions.
export function readExactPackageVersion(packageId: string, { code, output }: { code: number; output: string }): string | null {
  if (code === 0x8a150014) return null;
  const rows = output.split(/[\r\n]+/u).map(line => line.trim().split(/\s+/u)).filter(row => row.includes(packageId));
  const version = rows[0]?.[rows[0].lastIndexOf(packageId) + 1];
  if (code !== 0 || rows.length !== 1 || !validPackageVersion(version)) throw new Error('WINGET_VERSION_UNCONFIRMED');
  return version;
}

export const localDevicePort: LocalDevicePort = {
  async disk(drive, signal) {
    signal.throwIfAborted();
    if (drive !== undefined && (!/^[A-Z]$/u.test(drive) || process.platform !== 'win32')) throw new Error('DRIVE_UNAVAILABLE');
    const root = process.platform !== 'win32' ? '/' : drive ? `${drive}:` : process.env.SystemDrive;
    if (!root || (root !== '/' && !/^[a-z]:$/iu.test(root))) throw new Error('DRIVE_UNAVAILABLE');
    const { bsize, blocks, bavail, bfree } = await statfs(root === '/' ? root : `${root}\\`);
    signal.throwIfAborted();
    return { root, total: blocks * bsize, available: bavail * bsize, free: bfree * bsize };
  },
  system() {
    const processors = cpus();
    return { cpu: processors[0]?.model.trim() || arch(), threads: processors.length, os: `${type()} ${release()} · ${arch()}`,
      uptime: uptime(), memory: totalmem(), freeMemory: freemem() };
  },
  async inspect(packageId, signal) {
    const args = exactArgs(packageId);
    await verifySource(signal);
    const installed = readExactPackageVersion(packageId, await winget(['list', ...args], signal));
    if (installed) return { installed, available: null };
    const available = readExactPackageVersion(packageId, await winget(['search', ...args], signal));
    return { installed, available };
  },
  async install(packageId, version, signal) {
    const args = exactArgs(packageId);
    if (!validPackageVersion(version)) throw new Error('INVALID_VERSION');
    await verifySource(signal);
    // No implicit license acceptance, upgrades, shell, arbitrary URLs or installer overrides.
    try {
      const { code } = await winget(['install', ...args, '--version', version, '--no-upgrade'], signal, 300_000);
      return code === 0 ? 'completed' : 'failed';
    } catch { return 'unknown'; }
  },
};
