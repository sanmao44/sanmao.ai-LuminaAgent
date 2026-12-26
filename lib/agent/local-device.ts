import { execFile } from 'node:child_process';
import { createReadStream } from 'node:fs';
import { downloadResumable } from './resumable-download';
import { downloadLocalFile, ensureProjectDownloadsDirectory } from './local-file-download';
import { aptPackageIdFor, createAptPackageManager, createAptRunner, type AptRunner } from './apt-package-manager';
import { createHomebrewPackageManager, createHomebrewRunner, type HomebrewInstaller, type HomebrewRunner } from './homebrew-package-manager';
import { createHash, randomUUID } from 'node:crypto';
import { lstat, mkdir, readdir, realpath, rm, statfs } from 'node:fs/promises';
import { arch, cpus, freemem, homedir, release, totalmem, type, uptime } from 'node:os';
import { isAbsolute, join, parse, relative, resolve, sep } from 'node:path';
import { matchesInstalledPackage, validLocalPackageId, validPackageVersion } from '@/packages/agent-core/local-device-request';
import { LOCAL_PACKAGE_DOWNLOAD_MAX_BYTES, LOCAL_PACKAGE_DOWNLOAD_MAX_FILES } from '@/packages/contracts/local-device';
import type { LocalDevicePort, LocalInstallerDownloader, LocalPackageDownload } from '@/packages/contracts/local-device';
import type { PinnedPublicHttpsRequestFactory } from '@/lib/mcp/public-remote';

// Select the Microsoft App Installer alias explicitly, never a project executable on PATH.
function winget(args: string[], signal: AbortSignal, timeout = 22_000, platform: NodeJS.Platform = process.platform): Promise<{ code: number; output: string }> {
  signal.throwIfAborted();
  const base = process.env.LOCALAPPDATA;
  if (platform !== 'win32' || !base || !isAbsolute(base)) throw new Error('WINGET_UNAVAILABLE');
  const executable = join(base, 'Microsoft', 'WindowsApps', 'Microsoft.DesktopAppInstaller_8wekyb3d8bbwe', 'winget.exe');
  return new Promise((resolve, reject) => {
    execFile(executable, args, { shell: false, windowsHide: true, timeout, signal, maxBuffer: 256 * 1024, encoding: 'utf8' }, (error, stdout, stderr) => {
      if (error?.code === 'ENOENT') return reject(new Error('WINGET_UNAVAILABLE'));
      if (error && (error.killed || typeof error.code !== 'number')) return reject(new Error('WINGET_UNCONFIRMED'));
      const code = Number(error?.code ?? 0) >>> 0;
      resolve({ code, output: code === 0 ? stdout : `${stdout}\n${stderr}` });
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
export type WingetRepairRunner = (signal: AbortSignal) => Promise<void>;
const WINGET_REPAIR_SCRIPT = [
  "$ErrorActionPreference = 'Stop'",
  'Install-PackageProvider -Name NuGet -Force -Scope CurrentUser | Out-Null',
  'Install-Module -Name Microsoft.WinGet.Client -Force -Repository PSGallery -Scope CurrentUser | Out-Null',
  'Import-Module Microsoft.WinGet.Client -Force',
  'Repair-WinGetPackageManager -Force -Latest | Out-Null',
].join('\n');

function repairWingetPackageManager(signal: AbortSignal, platform: NodeJS.Platform) {
  signal.throwIfAborted();
  const windowsRoot = process.env.SystemRoot || process.env.WINDIR;
  if (platform !== 'win32' || !windowsRoot || !isAbsolute(windowsRoot)) throw new Error('WINGET_REPAIR_FAILED');
  const executable = join(windowsRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  return new Promise<void>((resolve, reject) => {
    execFile(executable, ['-NoProfile', '-NonInteractive', '-Command', WINGET_REPAIR_SCRIPT], {
      shell: false, windowsHide: true, timeout: 300_000, signal, maxBuffer: 256 * 1024, encoding: 'utf8',
    }, (error) => {
      if (signal.aborted) return reject(signal.reason);
      if (error) return reject(new Error(error.killed ? 'WINGET_REPAIR_UNCONFIRMED' : 'WINGET_REPAIR_FAILED'));
      resolve();
    });
  });
}

// Fixed, read-only scripts. No prompt content or package names enter the command.
const windowsQueries = {
  desktop: 'ConvertTo-Json -InputObject ([Environment]::GetFolderPath([Environment+SpecialFolder]::DesktopDirectory)) -Compress',
  inventory: [
    "$suffix = '\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall'",
    "$roots = @(('HKLM:' + $suffix), 'HKLM:\\Software\\WOW6432Node\\Microsoft\\Windows\\CurrentVersion\\Uninstall', ('HKCU:' + $suffix))",
    '$read = 0',
    '$items = @(foreach ($root in $roots) {',
    '  if (!(Test-Path -LiteralPath $root)) { continue }',
    '  $read++',
    '  foreach ($key in Get-ChildItem -LiteralPath $root) {',
    "    $name = $key.GetValue('DisplayName')",
    "    if (!$name -or $key.GetValue('SystemComponent') -eq 1 -or $key.GetValue('ParentKeyName') -or $key.GetValue('ReleaseType') -match 'Update|Hotfix') { continue }",
    "    [PSCustomObject]@{ name = [string]$name; version = [string]$key.GetValue('DisplayVersion') }",
    '  }',
    '})',
    "if (!$read) { throw 'APPLICATION_INVENTORY_UNAVAILABLE' }",
    'ConvertTo-Json -InputObject $items -Compress',
  ].join('\n'),
};
type WindowsQuery = (query: keyof typeof windowsQueries, signal: AbortSignal) => Promise<unknown>;
type LocalDeviceDependencies = {
  platform?: NodeJS.Platform;
  homeDirectory?: string;
  runWinget?: WingetRunner;
  runApt?: AptRunner;
  runBrew?: HomebrewRunner;
  installHomebrew?: HomebrewInstaller;
  repairWingetPackageManager?: WingetRepairRunner;
  readWindows?: WindowsQuery;
  useResumableDownload?: boolean;
  resumableDownload?: LocalInstallerDownloader;
  requestPublicHttps?: PinnedPublicHttpsRequestFactory;
};

const readWindows: WindowsQuery = async (query, signal) => {
  signal.throwIfAborted();
  const windowsRoot = process.env.SystemRoot || process.env.WINDIR;
  if (process.platform !== 'win32' || !windowsRoot || !isAbsolute(windowsRoot)) throw new Error('WINDOWS_UNAVAILABLE');
  const executable = join(windowsRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  const script = "$ErrorActionPreference = 'Stop'\n[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)\n" + windowsQueries[query];
  const output = await new Promise<string>((done, reject) => {
    execFile(executable, ['-NoProfile', '-NonInteractive', '-Command', script], {
      shell: false, windowsHide: true, timeout: 10_000, signal, maxBuffer: 2 * 1024 * 1024, encoding: 'utf8',
    }, (error, stdout) => error ? reject(new Error('WINDOWS_QUERY_UNCONFIRMED')) : done(stdout));
  });
  return JSON.parse(output.trim());
};

async function installedApplications(query: WindowsQuery, signal: AbortSignal) {
  signal.throwIfAborted();
  const items = await query('inventory', signal);
  signal.throwIfAborted();
  if (!Array.isArray(items)) throw new Error('APPLICATION_INVENTORY_UNAVAILABLE');
  return items.map((item: unknown) => {
    if (!item || typeof item !== 'object' || !('name' in item) || typeof item.name !== 'string'
      || !('version' in item) || typeof item.version !== 'string') throw new Error('INVALID_APPLICATION_RECORD');
    const name = item.name.replace(/[\p{Cc}\p{Cf}\s]+/gu, ' ').trim();
    if (!name) throw new Error('INVALID_APPLICATION_NAME');
    return { name, version: item.version.trim() };
  });
}

async function resolveDesktopDirectory(signal: AbortSignal, query: WindowsQuery) {
  const desktop = await query('desktop', signal);
  if (typeof desktop !== 'string' || !isAbsolute(desktop) || /^[\\/]{2}/u.test(desktop)
    || (sep === '\\' && !/^[a-z]:[\\/]/iu.test(desktop)) || resolve(desktop) === parse(resolve(desktop)).root) {
    throw new Error('DESKTOP_LOCATION_UNAVAILABLE');
  }
  const details = await lstat(desktop);
  if (!details.isDirectory() || details.isSymbolicLink() || relative(resolve(desktop), await realpath(desktop))) throw new Error('DESKTOP_LOCATION_UNSAFE');
  return desktop;
}

async function resolveLocalDesktopDirectory(homeDirectory: string) {
  if (!isAbsolute(homeDirectory)) throw new Error('DESKTOP_LOCATION_UNAVAILABLE');
  const home = await realpath(homeDirectory);
  for (const candidate of [join(home, 'Desktop'), join(home, '桌面')]) {
    try {
      const details = await lstat(candidate);
      const resolved = await realpath(candidate);
      if (details.isDirectory() && !details.isSymbolicLink() && isChildPath(home, resolved)) return resolved;
    } catch (error) {
      if (error && typeof error === 'object' && 'code' in error && error.code === 'ENOENT') continue;
      throw error;
    }
  }
  throw new Error('DESKTOP_LOCATION_UNAVAILABLE');
}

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

/** Remove only a fresh, adapter-created staging directory after a confirmed failure. */
async function removeFailedDownloadDirectory(directory: string) {
  try {
    const parent = await realpath(parse(directory).dir);
    const details = await lstat(directory);
    if (!details.isDirectory() || details.isSymbolicLink()) return false;
    const resolved = await realpath(directory);
    if (!isChildPath(parent, resolved)) return false;
    await rm(resolved, { recursive: true, force: false, maxRetries: 2, retryDelay: 100 });
    return true;
  } catch {
    return false;
  }
}

async function createDownloadDirectory(
  homeDirectory: string,
  packageId: string,
  version: string,
  destination: 'downloads' | 'desktop' | 'project',
  signal: AbortSignal,
  query: WindowsQuery,
  stable = false,
  projectDirectory?: string,
  desktopDirectory?: string,
) {
  if (!isAbsolute(homeDirectory)) throw new Error('DOWNLOAD_HOME_UNAVAILABLE');
  const baseDirectory = destination === 'desktop'
    ? desktopDirectory ?? await resolveDesktopDirectory(signal, query)
    : destination === 'project' ? await ensureProjectDownloadsDirectory(projectDirectory) : join(homeDirectory, 'Downloads');
  if (destination === 'downloads') await mkdir(baseDirectory, { recursive: true });
  const realBaseDirectory = await realpath(baseDirectory);
  const applicationRoot = join(realBaseDirectory, 'SANMAO.AI');
  try { await mkdir(applicationRoot); }
  catch (error) {
    if (!error || typeof error !== 'object' || !('code' in error) || error.code !== 'EEXIST') throw error;
  }
  const rootDetails = await lstat(applicationRoot);
  if (!rootDetails.isDirectory() || rootDetails.isSymbolicLink()) throw new Error('DOWNLOAD_ROOT_UNSAFE');
  const root = await realpath(applicationRoot);
  if (!isChildPath(realBaseDirectory, root)) throw new Error('DOWNLOAD_ROOT_UNSAFE');
  const safeId = packageId.replace(/[^A-Za-z0-9._-]/gu, '_');
  const safeVersion = version.replace(/[^A-Za-z0-9._+-]/gu, '_');
  const directory = join(root, safeId + '_' + safeVersion + (stable ? '_resumable' : '_' + randomUUID()));
  if (stable) await mkdir(directory, { recursive: true });
  else await mkdir(directory);
  const resolved = await realpath(directory);
  if (!isChildPath(root, resolved)) throw new Error('DOWNLOAD_DIRECTORY_UNSAFE');
  return resolved;
}


function exactArgs(packageId: string) {
  if (!validLocalPackageId(packageId)) throw new Error('INVALID_PACKAGE_ID');
  return ['--source', 'winget', '--id', packageId, '--exact', '--disable-interactivity'];
}

const normalizedPackageName = (name: string) => name.normalize('NFKC').trim().replace(/\s+/gu, ' ').toLocaleLowerCase('en-US');
const packageSearchLimit = 50;

/** Fail closed if WinGet changes its table shape or localizes the column headers. */
function readWingetSearchRows({ code, output }: { code: number; output: string }) {
  if (code !== 0) {
    const localeFlagRejected = /(?:unknown|unrecognized|not recognized|unsupported|not supported|invalid|不支持|不受支持|无法识别|无效)[\s\S]{0,120}--output-locale|--output-locale[\s\S]{0,120}(?:unknown|unrecognized|not recognized|unsupported|not supported|invalid|不支持|不受支持|无法识别|无效)/iu.test(output);
    throw new Error(localeFlagRejected ? 'WINGET_OUTPUT_LOCALE_UNSUPPORTED' : 'WINGET_SEARCH_FAILED');
  }
  const lines = output.split(/\r?\n/u);
  const headerIndex = lines.findIndex(line => /^\s*Name\s+Id\s+Version(?:\s+|$)/iu.test(line));
  if (headerIndex < 0) {
    if (/no package found matching input criteria|没有找到匹配的软件包|找不到匹配的软件包/iu.test(output)) return { rows: [], complete: true };
    throw new Error('WINGET_SEARCH_UNCONFIRMED');
  }
  const header = lines[headerIndex];
  const idStart = header.search(/\bId\b/iu);
  if (idStart < 1 || !/^\s*-{3,}/u.test(lines[headerIndex + 1] ?? '')) throw new Error('WINGET_SEARCH_UNCONFIRMED');
  const rows: Array<{ name: string; packageId: string }> = [];
  for (const line of lines.slice(headerIndex + 2)) {
    if (!line.trim()) continue;
    const name = line.slice(0, idStart).trim();
    const idField = /^([A-Za-z0-9][A-Za-z0-9._-]+)\s+([^\s]+)/u.exec(line.slice(idStart).trimStart());
    const packageId = idField?.[1];
    if (!name || !validLocalPackageId(packageId)) throw new Error('WINGET_SEARCH_UNCONFIRMED');
    rows.push({ name, packageId });
  }
  return { rows, complete: rows.length < packageSearchLimit };
}

export function readWingetPackageNameMatches(query: string, result: { code: number; output: string }) {
  const search = readWingetSearchRows(result);
  const matches = search.rows.filter(row => normalizedPackageName(row.name) === normalizedPackageName(query))
    .map(row => ({ packageId: row.packageId, name: row.name.slice(0, 160) }));
  return { matches: matches.slice(0, 5), complete: search.complete };
}

export function readWingetPackageIdMatches(query: string, result: { code: number; output: string }) {
  const search = readWingetSearchRows(result);
  const matches = search.rows.filter(row => row.packageId.toLocaleLowerCase('en-US') === query.toLocaleLowerCase('en-US'))
    .map(row => ({ packageId: row.packageId, name: row.name.slice(0, 160) }));
  return { matches: matches.slice(0, 5), complete: search.complete };
}

// Exit 0 alone is insufficient. Refuse localized banners, truncated IDs, duplicate rows and unknown versions.
export function readExactPackageVersion(packageId: string, { code, output }: { code: number; output: string }): string | null {
  if (code === 0x8a150014) return null;
  const rows = output.split(/[\r\n]+/u).map(line => line.trim().split(/\s+/u)).filter(row => row.includes(packageId));
  const version = rows[0]?.[rows[0].lastIndexOf(packageId) + 1];
  if (code !== 0 || rows.length !== 1 || !validPackageVersion(version)) throw new Error('WINGET_VERSION_UNCONFIRMED');
  return version;
}

export function readWingetInstallerMetadata(output: string) {
  const urls = [...output.matchAll(/^\s*Installer Url:\s*(https:\/\/\S+)\s*$/gimu)].map(match => match[1]);
  const hashes = [...output.matchAll(/^\s*Installer SHA256:\s*([a-f0-9]{64})\s*$/gimu)].map(match => match[1]);
  if (urls.length !== 1 || hashes.length !== 1) throw new Error('WINGET_INSTALLER_METADATA_UNCONFIRMED');
  const url = urls[0];
  let parsed: URL;
  try { parsed = new URL(url); } catch { throw new Error('WINGET_INSTALLER_METADATA_UNCONFIRMED'); }
  if (parsed.protocol !== 'https:' || parsed.username || parsed.password) throw new Error('WINGET_INSTALLER_METADATA_UNCONFIRMED');
  let rawName: string;
  try { rawName = decodeURIComponent(parsed.pathname.split('/').pop() || '').trim(); }
  catch { throw new Error('WINGET_INSTALLER_METADATA_UNCONFIRMED'); }
  const filename = rawName.replace(/[^\w.-]+/gu, '_').replace(/^\.+/u, '');
  if (!filename || filename.length > 180) throw new Error('WINGET_INSTALLER_METADATA_UNCONFIRMED');
  return { url, sha256: hashes[0].toLowerCase(), filename };
}

/** Read one exact package version from the English WinGet `show` output. */
export function readWingetPackageVersion(packageId: string, output: string) {
  if (!validLocalPackageId(packageId)) throw new Error('WINGET_VERSION_UNCONFIRMED');
  const escapedId = packageId.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
  if (!new RegExp(`\\[${escapedId}\\]`, 'u').test(output)) throw new Error('WINGET_VERSION_UNCONFIRMED');
  const versions = [...output.matchAll(/^\s*Version:\s*([^\s]+)\s*$/gimu)].map(match => match[1]);
  if (versions.length !== 1 || !validPackageVersion(versions[0])) throw new Error('WINGET_VERSION_UNCONFIRMED');
  return versions[0];
}

function manifestInstallerDownloader(runWinget: WingetRunner): LocalInstallerDownloader {
  return async (packageId, version, directory, signal) => {
    const result = await runWinget([
      'show', '--source', 'winget', '--id', packageId, '--exact', '--version', version,
      '--architecture', 'x64', '--disable-interactivity', '--output-locale', 'en-US',
    ], signal, 30_000);
    if (result.code !== 0) throw new Error('WINGET_INSTALLER_METADATA_UNCONFIRMED');
    const metadata = readWingetInstallerMetadata(result.output);
    const receipt = await downloadResumable({
      url: metadata.url,
      destination: join(directory, metadata.filename),
      expectedSha256: metadata.sha256,
      maxBytes: LOCAL_PACKAGE_DOWNLOAD_MAX_BYTES,
      signal,
    });
    return { path: receipt.path, size: receipt.size, sha256: receipt.sha256 };
  };
}
export function createLocalDevicePort(dependencies: LocalDeviceDependencies = {}): LocalDevicePort {
  const platform = dependencies.platform || process.platform;
  const homeDirectory = dependencies.homeDirectory || homedir();
  const runWinget: WingetRunner = dependencies.runWinget || ((args, signal, timeout) => winget(args, signal, timeout, platform));
  const runApt = dependencies.runApt ?? createAptRunner(platform);
  const apt = createAptPackageManager({ platform, runApt });
  const runBrew = dependencies.runBrew ?? createHomebrewRunner(platform);
  const homebrew = createHomebrewPackageManager({ platform, runBrew, installHomebrew: dependencies.installHomebrew });
  const repairWinget = dependencies.repairWingetPackageManager || ((signal) => repairWingetPackageManager(signal, platform));
  const query = dependencies.readWindows || readWindows;
  const checkSource = (signal: AbortSignal) => verifySource(signal, runWinget);
  const resumableDownload = dependencies.resumableDownload
    || (dependencies.useResumableDownload ? manifestInstallerDownloader(runWinget) : undefined);

  return {
    packageManager: platform === 'win32' ? 'winget' : platform === 'linux' ? 'apt' : platform === 'darwin' ? 'homebrew' : undefined,
    async applications(signal) {
      if (platform !== 'win32') throw new Error('APPLICATION_INVENTORY_UNAVAILABLE');
      const names = new Map<string, string>();
      for (const { name } of await installedApplications(query, signal)) {
        const key = name.normalize('NFKC').toLowerCase();
        if (!names.has(key)) names.set(key, name);
      }
      return [...names.values()].sort((a, b) => a.localeCompare(b, 'zh-CN'));
    },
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
    async preparePackageManager(signal) {
      if (platform === 'linux') return apt.prepare(signal);
      if (platform === 'darwin') return homebrew.prepare(signal);
      if (platform !== 'win32') throw new Error('WINGET_UNAVAILABLE');
      try {
        await checkSource(signal);
      } catch (error) {
        signal.throwIfAborted();
        if (!(error instanceof Error) || error.message !== 'WINGET_UNAVAILABLE') throw error;
        await repairWinget(signal);
        signal.throwIfAborted();
        await checkSource(signal);
      }
    },
    async resolvePackage(query, signal) {
      if (platform === 'linux') return apt.resolvePackage(query, signal);
      if (platform === 'darwin') return homebrew.resolvePackage(query, signal);
      if (platform !== 'win32') throw new Error('WINGET_UNAVAILABLE');
      if (typeof query !== 'string' || query.trim().length < 2 || query.length > 80 || /[\p{Cc}\p{Cf}`'"“”《》<>/\\;|&]/u.test(query)) {
        throw new Error('INVALID_PACKAGE_QUERY');
      }
      await checkSource(signal);
      const byId = validLocalPackageId(query) && query.includes('.');
      const args = byId
        ? ['search', '--id', query, '--exact', '--source', 'winget', '--count', String(packageSearchLimit), '--disable-interactivity', '--output-locale', 'en-US']
        : ['search', '--name', query, '--source', 'winget', '--count', String(packageSearchLimit), '--disable-interactivity', '--output-locale', 'en-US'];
      const result = await runWinget(args, signal);
      return byId ? readWingetPackageIdMatches(query, result) : readWingetPackageNameMatches(query, result);
    },
    async inspect(packageId, signal, purpose = 'inspect') {
      if (platform === 'linux') return apt.inspect(packageId, signal, purpose);
      if (platform === 'darwin') return homebrew.inspect(packageId, signal, purpose);
      const args = exactArgs(packageId);
      if (purpose === 'inspect') {
        if (platform !== 'win32') throw new Error('APPLICATION_INVENTORY_UNAVAILABLE');
        const entries = (await installedApplications(query, signal)).filter(item => matchesInstalledPackage(packageId, item.name));
        const versions = new Set(entries.map(item => item.version));
        if (versions.size > 1 || entries.length && !validPackageVersion(entries[0].version)) throw new Error('LOCAL_VERSION_UNCONFIRMED');
        return { installed: entries[0]?.version ?? null, available: null };
      }
      if (purpose !== 'download' && purpose !== 'install') throw new Error('INVALID_PACKAGE_ACTION');
      await checkSource(signal);
      const installed = purpose === 'install' ? readExactPackageVersion(packageId, await runWinget(['list', ...args], signal)) : null;
      if (installed) return { installed, available: null };
      const available = readExactPackageVersion(packageId, await runWinget(['search', ...args], signal));
      return { installed, available };
    },
    async install(packageId, version, signal) {
      if (platform === 'linux') return apt.install(packageId, version, signal);
      if (platform === 'darwin') return homebrew.install(packageId, version, signal);
      const args = exactArgs(packageId);
      if (!validPackageVersion(version)) throw new Error('INVALID_VERSION');
      await checkSource(signal);
      try {
        const { code } = await runWinget(['install', ...args, '--version', version, '--no-upgrade'], signal, 300_000);
        return code === 0 ? 'completed' : 'failed';
      } catch { return 'unknown'; }
    },
    async download(packageId, version, signal, destination = 'downloads', projectDirectory?: string): Promise<LocalPackageDownload> {
      if (platform === 'linux') {
        if (version !== undefined && !validPackageVersion(version)) throw new Error('INVALID_VERSION');
        if (destination !== 'downloads' && destination !== 'desktop' && destination !== 'project') throw new Error('INVALID_DESTINATION');
        const id = aptPackageIdFor(packageId);
        const state = await apt.inspect(id, signal, 'download');
        const resolvedVersion = version ?? state.available;
        if (!resolvedVersion || state.available !== resolvedVersion) return { status: 'failed', directory: '', files: [] };
        const desktopDirectory = destination === 'desktop' ? await resolveLocalDesktopDirectory(homeDirectory) : undefined;
        const directory = await createDownloadDirectory(homeDirectory, id, resolvedVersion, destination, signal, query,
          false, projectDirectory, desktopDirectory);
        let status: LocalPackageDownload['status'] = 'unknown';
        let retryable = false;
        try {
          const result = await runApt('apt-get', ['download', `${id}=${resolvedVersion}`], signal, 300_000, directory);
          status = result.code === 0 ? 'completed' : 'failed';
          retryable = result.code !== 0;
        } catch (error) {
          if (signal.aborted) throw error;
        }
        const files = await listDownloadedFiles(directory, signal).catch(error => {
          if (signal.aborted) throw error;
          return [];
        });
        if (status === 'completed' && (files.length !== 1 || !/\.deb$/iu.test(files[0]?.path ?? ''))) status = 'unknown';
        const cleanup = retryable
          ? await removeFailedDownloadDirectory(directory) ? 'removed' as const : 'failed' as const
          : undefined;
        return { status, directory, files, ...(retryable ? { retryable: true } : {}), ...(cleanup ? { cleanup } : {}) };
      }
      if (platform === 'darwin') {
        if (version !== undefined && !validPackageVersion(version)) throw new Error('INVALID_VERSION');
        if (destination !== 'downloads' && destination !== 'desktop' && destination !== 'project') throw new Error('INVALID_DESTINATION');
        const state = await homebrew.inspect(packageId, signal, 'download');
        const resolvedVersion = version ?? state.available;
        if (!resolvedVersion || state.available !== resolvedVersion) return { status: 'failed', directory: '', files: [] };
        const desktopDirectory = destination === 'desktop' ? join(homeDirectory, 'Desktop') : undefined;
        const directory = await createDownloadDirectory(homeDirectory, packageId, resolvedVersion, destination, signal,
          query, false, projectDirectory, desktopDirectory);
        try {
          const expected = await homebrew.downloadCaskInstaller(packageId, resolvedVersion, directory, signal);
          const files = await listDownloadedFiles(directory, signal);
          if (files.length !== 1 || files[0].size !== expected.size || files[0].sha256 !== expected.sha256) {
            const cleaned = await removeFailedDownloadDirectory(directory);
            return { status: 'failed', directory: cleaned ? '' : directory, files: cleaned ? [] : files,
              ...(cleaned ? { cleanup: 'removed' as const } : { cleanup: 'failed' as const }) };
          }
          return { status: 'completed', directory, files };
        } catch (error) {
          if (signal.aborted) throw error;
          const files = await listDownloadedFiles(directory, signal).catch(() => []);
          if (error instanceof Error && error.message === 'BREW_FORMULA_NO_INSTALLER') {
            return { status: 'failed', directory, files };
          }
          return { status: 'unknown', directory, files };
        }
      }
      const args = exactArgs(packageId);
      if (platform !== 'win32' || version !== undefined && !validPackageVersion(version)) {
        throw new Error(platform === 'win32' ? 'INVALID_VERSION' : 'WINGET_UNAVAILABLE');
      }
      if (destination !== 'downloads' && destination !== 'desktop' && destination !== 'project') throw new Error('INVALID_DESTINATION');
      if (destination === 'project') await ensureProjectDownloadsDirectory(projectDirectory);
      await checkSource(signal);
      let resolvedVersion = version;
      if (!resolvedVersion && resumableDownload) {
        // Avoid handing a current-version download to WinGet's opaque 5-minute
        // process. The exact package identity and official installer metadata
        // let the resumable adapter provide progress, hash verification and
        // restart safety instead.
        try {
          const shown = await runWinget([
            'show', '--source', 'winget', '--id', packageId, '--exact',
            '--disable-interactivity', '--output-locale', 'en-US',
          ], signal, 30_000);
          if (shown.code === 0) resolvedVersion = readWingetPackageVersion(packageId, shown.output);
        } catch (error) {
          if (signal.aborted) throw error;
          // Metadata discovery is a safe read-only probe. If the source does
          // not expose a parseable record, keep the opaque WinGet fallback
          // rather than claiming that the package cannot be downloaded.
        }
      }
      if (resumableDownload && resolvedVersion) {
        const directory = await createDownloadDirectory(homeDirectory, packageId, resolvedVersion, destination, signal, query, true, projectDirectory);
        try {
          const receipt = await resumableDownload(packageId, resolvedVersion, directory, signal);
          return { status: 'completed', directory, files: [{ path: receipt.path, size: receipt.size, sha256: receipt.sha256 }] };
        } catch (error) {
          if (signal.aborted) throw error;
          const files = await listDownloadedFiles(directory, signal).catch(() => []);
          return { status: 'unknown', directory, files };
        }
      }
      const directory = await createDownloadDirectory(homeDirectory, packageId, version ?? 'latest', destination, signal, query, false, projectDirectory);
      let status: LocalPackageDownload['status'] = 'unknown';
      let retryable = false;
      try {
        const { code } = await runWinget(['download', ...args, ...(version ? ['--version', version] : []), '--download-directory', directory], signal, 300_000);
        status = code === 0 ? 'completed' : 'failed';
        retryable = code !== 0;
      } catch (error) {
        if (signal.aborted) throw error;
      }
      const files = await listDownloadedFiles(directory, signal).catch((error: unknown) => {
        if (signal.aborted) throw error;
        return [];
      });
      if (!files.length && status === 'completed') status = 'failed';
      const cleanup = retryable
        ? await removeFailedDownloadDirectory(directory) ? 'removed' as const : 'failed' as const
        : undefined;
      return { status, directory, files, ...(retryable ? { retryable: true } : {}), ...(cleanup ? { cleanup } : {}) };
    },
    async downloadFile(url, signal, destination = 'downloads', projectDirectory?: string) {
      if (destination !== 'downloads' && destination !== 'desktop' && destination !== 'project') throw new Error('INVALID_DESTINATION');
      const desktopDirectory = destination === 'desktop'
        ? platform === 'win32' ? await resolveDesktopDirectory(signal, query) : join(homeDirectory, 'Desktop')
        : undefined;
      return downloadLocalFile({ url, homeDirectory, destination, ...(desktopDirectory ? { desktopDirectory } : {}), signal,
        ...(projectDirectory ? { projectDirectory } : {}),
        ...(dependencies.requestPublicHttps ? { requestPublicHttps: dependencies.requestPublicHttps } : {}) });
    },
  };
}

export const localDevicePort = createLocalDevicePort({ useResumableDownload: true });
