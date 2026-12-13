import { execFile } from 'node:child_process';
import { createReadStream } from 'node:fs';
import { createHash, randomUUID } from 'node:crypto';
import { lstat, mkdir, readdir, realpath, statfs } from 'node:fs/promises';
import { arch, cpus, freemem, homedir, release, totalmem, type, uptime } from 'node:os';
import { isAbsolute, join, relative, sep } from 'node:path';
import { localPackageName, validPackageVersion } from '@/packages/agent-core/local-device-request';
import { LOCAL_PACKAGE_DOWNLOAD_MAX_BYTES, LOCAL_PACKAGE_DOWNLOAD_MAX_FILES } from '@/packages/contracts/local-device';
import type { LocalDevicePort, LocalPackageDownload } from '@/packages/contracts/local-device';

// Select the Microsoft App Installer alias explicitly, never a project executable on PATH.
function winget(args: string[], signal: AbortSignal, timeout = 22_000, platform: NodeJS.Platform = process.platform): Promise<{ code: number; output: string }> {
  signal.throwIfAborted();
  const base = process.env.LOCALAPPDATA;
  if (platform !== 'win32' || !base || !isAbsolute(base)) throw new Error('WINGET_UNAVAILABLE');
  const executable = join(base, 'Microsoft', 'WindowsApps', 'Microsoft.DesktopAppInstaller_8wekyb3d8bbwe', 'winget.exe');
  return new Promise((resolve, reject) => {
    execFile(executable, args, { shell: false, windowsHide: true, timeout, signal, maxBuffer: 256 * 1024, encoding: 'utf8' }, (error, stdout) => {
      if (error && (error.killed || typeof error.code !== 'number')) return reject(new Error('WINGET_UNCONFIRMED'));
      resolve({ code: Number(error?.code ?? 0) >>> 0, output: stdout });
    });
  });
}

async function verifySource(signal: AbortSignal, runWinget: WingetRunner) {
  const { code, output } = await runWinget(['source', 'export', 'winget'], signal);
  const source = JSON.parse(output.trim());
  if (code !== 0 || source?.Name !== 'winget' || source.Arg !== 'https://cdn.winget.microsoft.com/cache'
    || source.Type !== 'Microsoft.PreIndexed.Package' || source.Identifier !== 'Microsoft.Winget.Source_8wekyb3d8bbwe') {
    throw new Error('WINGET_SOURCE_CHANGED');
  }
}

export type WingetRunner = (args: string[], signal: AbortSignal, timeout?: number) => Promise<{ code: number; output: string }>;
type LocalDeviceDependencies = { platform?: NodeJS.Platform; homeDirectory?: string; runWinget?: WingetRunner };

function isChildPath(parent: string, child: string) {
  const path = relative(parent, child);
  return path.length > 0 && path !== '..' && !path.startsWith('..' + sep) && !isAbsolute(path);
}

async function digestFile(file: string, signal: AbortSignal) {
  const digest = createHash('sha256');
  for await (const chunk of createReadStream(file, { signal })) digest.update(chunk);
  return digest.digest('hex');
}

async function listDownloadedFiles(root: string, signal: AbortSignal) {
  const files: Array<{ path: string; size: number; sha256: string }> = [];
  let totalBytes = 0;
  const visit = async (directory: string, depth: number): Promise<void> => {
    signal.throwIfAborted();
    if (depth > 8) throw new Error('DOWNLOAD_DIRECTORY_TOO_DEEP');
    const entries = await readdir(directory, { withFileTypes: true });
    for (const entry of entries) {
      signal.throwIfAborted();
      const file = join(directory, entry.name);
      const details = await lstat(file);
      if (details.isSymbolicLink()) throw new Error('DOWNLOAD_SYMLINK_UNEXPECTED');
      if (details.isDirectory()) {
        await visit(file, depth + 1);
        continue;
      }
      if (!details.isFile()) throw new Error('DOWNLOAD_ENTRY_UNEXPECTED');
      if (details.size <= 0) continue;
      if (!Number.isSafeInteger(details.size) || details.size > LOCAL_PACKAGE_DOWNLOAD_MAX_BYTES - totalBytes) throw new Error('DOWNLOAD_SIZE_LIMIT');
      totalBytes += details.size;
      files.push({ path: file, size: details.size, sha256: await digestFile(file, signal) });
      if (files.length > LOCAL_PACKAGE_DOWNLOAD_MAX_FILES) throw new Error('DOWNLOAD_FILE_LIMIT');
    }
  };
  await visit(root, 0);
  return files;
}

async function createDownloadDirectory(homeDirectory: string, packageId: string, version: string) {
  if (!isAbsolute(homeDirectory)) throw new Error('DOWNLOAD_HOME_UNAVAILABLE');
  const downloads = join(homeDirectory, 'Downloads');
  await mkdir(downloads, { recursive: true });
  const realDownloads = await realpath(downloads);
  const applicationRoot = join(realDownloads, 'SANMAO.AI');
  try { await mkdir(applicationRoot); }
  catch (error) {
    if (!error || typeof error !== 'object' || !('code' in error) || error.code !== 'EEXIST') throw error;
  }
  const rootDetails = await lstat(applicationRoot);
  if (!rootDetails.isDirectory() || rootDetails.isSymbolicLink()) throw new Error('DOWNLOAD_ROOT_UNSAFE');
  const root = await realpath(applicationRoot);
  if (!isChildPath(realDownloads, root)) throw new Error('DOWNLOAD_ROOT_UNSAFE');
  const safeId = packageId.replace(/[^A-Za-z0-9._-]/gu, '_');
  const directory = join(root, safeId + '_' + version + '_' + randomUUID());
  await mkdir(directory);
  const resolved = await realpath(directory);
  if (!isChildPath(root, resolved)) throw new Error('DOWNLOAD_DIRECTORY_UNSAFE');
  return resolved;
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

export function createLocalDevicePort(dependencies: LocalDeviceDependencies = {}): LocalDevicePort {
  const platform = dependencies.platform || process.platform;
  const homeDirectory = dependencies.homeDirectory || homedir();
  const runWinget: WingetRunner = dependencies.runWinget || ((args, signal, timeout) => winget(args, signal, timeout, platform));
  const checkSource = (signal: AbortSignal) => verifySource(signal, runWinget);

  return {
    async disk(drive, signal) {
      signal.throwIfAborted();
      if (drive !== undefined && (!/^[A-Z]$/u.test(drive) || platform !== 'win32')) throw new Error('DRIVE_UNAVAILABLE');
      const root = platform !== 'win32' ? '/' : drive ? drive + ':' : process.env.SystemDrive;
      if (!root || (root !== '/' && !/^[a-z]:$/iu.test(root))) throw new Error('DRIVE_UNAVAILABLE');
      const { bsize, blocks, bavail, bfree } = await statfs(root === '/' ? root : root + '\\');
      signal.throwIfAborted();
      return { root, total: blocks * bsize, available: bavail * bsize, free: bfree * bsize };
    },
    system() {
      const processors = cpus();
      return { cpu: processors[0]?.model.trim() || arch(), threads: processors.length, os: [type(), release()].join(' ') + ' · ' + arch(),
        uptime: uptime(), memory: totalmem(), freeMemory: freemem() };
    },
    async inspect(packageId, signal, includeAvailable = false) {
      const args = exactArgs(packageId);
      await checkSource(signal);
      const installed = readExactPackageVersion(packageId, await runWinget(['list', ...args], signal));
      if (installed && !includeAvailable) return { installed, available: null };
      const available = readExactPackageVersion(packageId, await runWinget(['search', ...args], signal));
      return { installed, available };
    },
    async install(packageId, version, signal) {
      const args = exactArgs(packageId);
      if (!validPackageVersion(version)) throw new Error('INVALID_VERSION');
      await checkSource(signal);
      try {
        const { code } = await runWinget(['install', ...args, '--version', version, '--no-upgrade'], signal, 300_000);
        return code === 0 ? 'completed' : 'failed';
      } catch { return 'unknown'; }
    },
    async download(packageId, version, signal): Promise<LocalPackageDownload> {
      const args = exactArgs(packageId);
      if (platform !== 'win32' || !validPackageVersion(version)) throw new Error(platform === 'win32' ? 'INVALID_VERSION' : 'WINGET_UNAVAILABLE');
      await checkSource(signal);
      const directory = await createDownloadDirectory(homeDirectory, packageId, version);
      let status: LocalPackageDownload['status'] = 'unknown';
      try {
        const { code } = await runWinget(['download', ...args, '--version', version, '--download-directory', directory], signal, 300_000);
        status = code === 0 ? 'completed' : 'failed';
      } catch (error) {
        if (signal.aborted) throw error;
      }
      const files = await listDownloadedFiles(directory, signal).catch((error: unknown) => {
        if (signal.aborted) throw error;
        return [];
      });
      if (!files.length && status === 'completed') status = 'failed';
      return { status, directory, files };
    },
  };
}

export const localDevicePort = createLocalDevicePort();
