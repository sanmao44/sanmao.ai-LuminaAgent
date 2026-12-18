import { createHash, randomUUID } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import { access, mkdir, readdir, rename, rm, stat, utimes } from 'node:fs/promises';
import { constants } from 'node:fs';
import { spawn } from 'node:child_process';
import path from 'node:path';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { resolveDataProfile } from '../data-paths';
import type { OfficePdfExportProgress } from '@/packages/contracts/artifact';

const DOWNLOAD_PAGE = 'https://www.libreoffice.org/download/';
const MAX_METADATA_BYTES = 4 * 1024 * 1024;
const MAX_INSTALLER_BYTES = 1024 * 1024 * 1024;
const MIN_INSTALLER_BYTES = 1024 * 1024;
const INSTALL_TIMEOUT_MS = 15 * 60_000;
const INSTALL_LOCK_STALE_MS = 60 * 60_000;
const INSTALL_LOCK_POLL_MS = 250;

type ProgramResult = { code: number | null; stdout: string; stderr: string };
type RunProgram = (command: string, args: string[], signal: AbortSignal, timeoutMs?: number) => Promise<ProgramResult>;

type RuntimeOptions = {
  signal: AbortSignal;
  env?: NodeJS.ProcessEnv;
  platform?: NodeJS.Platform;
  arch?: NodeJS.Architecture;
  dataDir?: string;
  fetchImpl?: typeof fetch;
  runProcess?: RunProgram;
  onProgress?: (progress: OfficePdfExportProgress) => void;
};

type DownloadAsset = { url: string; version: string; archive: string };

function safeVersion(value: string) {
  return /^\d{1,3}(?:\.\d{1,3}){1,3}$/u.test(value);
}

export function libreOfficeDownloadAsset(html: string, platform = process.platform, arch = process.arch): DownloadAsset | null {
  const architecture = arch === 'arm64' ? 'aarch64' : arch === 'x64' ? 'x86_64' : '';
  if (!architecture) return null;
  const platformPath = platform === 'win32' ? `win/${architecture}`
    : platform === 'darwin' ? `mac/${architecture}`
      : platform === 'linux' ? `deb/${architecture}` : '';
  if (!platformPath) return null;
  const escapedPath = platformPath.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const match = html.match(new RegExp(`https://download\\.documentfoundation\\.org/libreoffice/stable/([\\d.]+)/${escapedPath}/([^"'\\s<>]+)`, 'iu'));
  if (!match || !safeVersion(match[1])) return null;
  const filename = match[2];
  const extension = platform === 'win32' ? '.msi' : platform === 'darwin' ? '.dmg' : '.tar.gz';
  if (!filename.toLowerCase().endsWith(extension)) return null;
  const url = new URL(filename, match[0]).toString();
  return { url, version: match[1], archive: extension };
}

async function findNamedFile(root: string, name: string, depth = 5): Promise<string | null> {
  if (depth < 0) return null;
  let entries;
  try { entries = await readdir(root, { withFileTypes: true }); } catch { return null; }
  for (const entry of entries) {
    const candidate = path.join(root, entry.name);
    if (entry.isFile() && entry.name.toLowerCase() === name.toLowerCase()) return candidate;
    if (entry.isDirectory()) {
      const nested = await findNamedFile(candidate, name, depth - 1);
      if (nested) return nested;
    }
  }
  return null;
}

async function managedExecutable(root: string, platform: NodeJS.Platform) {
  const names = platform === 'win32' ? ['soffice.com', 'soffice.exe'] : ['soffice'];
  for (const name of names) {
    const match = await findNamedFile(root, name);
    if (!match) continue;
    try {
      await access(match, platform === 'win32' ? constants.F_OK : constants.X_OK);
      if ((await stat(match)).isFile()) return match;
    } catch { /* Continue to the next package candidate. */ }
  }
  return null;
}

const runProgram: RunProgram = async (command, args, signal, timeoutMs = INSTALL_TIMEOUT_MS) => {
  signal.throwIfAborted();
  return await new Promise<{ code: number | null; stdout: string; stderr: string }>((resolve, reject) => {
    let child;
    try {
      child = spawn(command, args, { windowsHide: true, shell: false, stdio: ['ignore', 'pipe', 'pipe'] });
    } catch (error) {
      reject(error);
      return;
    }
    let stdout = '';
    let stderr = '';
    let settled = false;
    const finish = (error?: Error, code: number | null = null) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal.removeEventListener('abort', abort);
      if (error) reject(error);
      else resolve({ code, stdout, stderr });
    };
    const abort = () => {
      try { child.kill(); } catch { /* The process already exited. */ }
      finish(signal.reason instanceof Error ? signal.reason : new Error('自动安装已取消。'));
    };
    const timer = setTimeout(() => {
      try { child.kill(); } catch { /* The process already exited. */ }
      finish(new Error('自动安装步骤超时。'));
    }, timeoutMs);
    child.stdout.setEncoding('utf8').on('data', (chunk: string) => { stdout = (stdout + chunk).slice(-16_000); });
    child.stderr.setEncoding('utf8').on('data', (chunk: string) => { stderr = (stderr + chunk).slice(-16_000); });
    child.once('error', (error) => finish(error instanceof Error ? error : new Error('自动安装程序启动失败。')));
    child.once('close', (code) => finish(undefined, code));
    signal.addEventListener('abort', abort, { once: true });
    if (signal.aborted) abort();
  });
};

async function acquireInstallLock(root: string, signal: AbortSignal) {
  await mkdir(root, { recursive: true });
  const lock = path.join(root, '.setup.lock');
  while (true) {
    signal.throwIfAborted();
    try {
      await mkdir(lock);
      break;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
      const lockInfo = await stat(lock).catch(() => null);
      if (!lockInfo) continue;
      if (Date.now() - lockInfo.mtimeMs > INSTALL_LOCK_STALE_MS) {
        await rm(lock, { recursive: true, force: true }).catch(() => undefined);
      } else {
        await new Promise((resolve) => setTimeout(resolve, INSTALL_LOCK_POLL_MS));
      }
    }
  }
  const heartbeat = setInterval(() => {
    const now = new Date();
    void utimes(lock, now, now).catch(() => undefined);
  }, 15_000);
  return async () => {
    clearInterval(heartbeat);
    await rm(lock, { recursive: true, force: true }).catch(() => undefined);
  };
}

async function fetchText(url: string, fetchImpl: typeof fetch, signal: AbortSignal) {
  const response = await fetchImpl(url, { signal, redirect: 'follow', headers: { 'user-agent': 'SANMAO.AI runtime setup' } });
  if (!response.ok) throw new Error(`下载官方组件信息失败（HTTP ${response.status}）。`);
  const contentLength = Number(response.headers.get('content-length') || 0);
  if (contentLength > MAX_METADATA_BYTES) throw new Error('官方组件信息超出大小限制。');
  const text = await response.text();
  if (Buffer.byteLength(text) > MAX_METADATA_BYTES) throw new Error('官方组件信息超出大小限制。');
  return text;
}

async function downloadVerifiedAsset(asset: DownloadAsset, target: string, options: RuntimeOptions, fetchImpl: typeof fetch) {
  const mirrorPage = await fetchText(`${asset.url}.mirrorlist`, fetchImpl, options.signal);
  const checksum = /<span class="mirrorbrain-label">\s*<a\b[^>]*>\s*SHA-256 Hash\s*<\/a>\s*:\s*<\/span>\s*<tt>([a-f\d]{64})<\/tt>/iu.exec(mirrorPage)?.[1]?.toLowerCase();
  const declaredBytes = /<span class="mirrorbrain-label">Size:<\/span>\s*[^()]*\(([\d,]+)\s+bytes\)/iu.exec(mirrorPage)?.[1]?.replaceAll(',', '');
  const expectedSize = Number(declaredBytes || 0);
  if (!checksum || !Number.isSafeInteger(expectedSize) || expectedSize < MIN_INSTALLER_BYTES || expectedSize > MAX_INSTALLER_BYTES) {
    throw new Error('未能核验 LibreOffice 官方安装包信息。');
  }
  const response = await fetchImpl(asset.url, { signal: options.signal, redirect: 'follow', headers: { 'user-agent': 'SANMAO.AI runtime setup' } });
  if (!response.ok || !response.body) throw new Error(`下载 LibreOffice 官方安装包失败（HTTP ${response.status}）。`);
  const hash = createHash('sha256');
  let downloadedBytes = 0;
  const meter = new Transform({ transform(chunk: Buffer, _encoding, callback) {
    downloadedBytes += chunk.length;
    if (downloadedBytes > expectedSize || downloadedBytes > MAX_INSTALLER_BYTES) {
      callback(new Error('LibreOffice 安装包超过官方声明大小。'));
      return;
    }
    hash.update(chunk);
    options.onProgress?.({ stage: 'downloading', downloadedBytes, totalBytes: expectedSize });
    callback(null, chunk);
  } });
  const source = Readable.from((async function* () {
    const reader = response.body!.getReader();
    try {
      while (true) {
        const item = await reader.read();
        if (item.done) return;
        yield item.value;
      }
    } finally {
      reader.releaseLock();
    }
  })());
  await pipeline(source, meter, createWriteStream(target, { flags: 'wx' }), { signal: options.signal });
  if (downloadedBytes !== expectedSize || hash.digest('hex') !== checksum) throw new Error('LibreOffice 安装包的 SHA-256 校验失败。');
}

async function extractDebPackages(archivePath: string, target: string, staging: string, signal: AbortSignal, run: RunProgram) {
  await mkdir(staging, { recursive: true });
  const unpack = await run(process.platform === 'win32' ? 'tar.exe' : 'tar', ['-xzf', archivePath, '-C', staging], signal);
  if (unpack.code !== 0) throw new Error('LibreOffice Linux 安装包解压失败。');
  const packages: string[] = [];
  const walk = async (directory: string) => {
    for (const entry of await readdir(directory, { withFileTypes: true })) {
      const candidate = path.join(directory, entry.name);
      if (entry.isDirectory()) await walk(candidate);
      else if (entry.isFile() && entry.name.endsWith('.deb')) packages.push(candidate);
    }
  };
  await walk(staging);
  if (!packages.length) throw new Error('LibreOffice Linux 安装包内没有可安装的组件。');
  await mkdir(target, { recursive: true });
  for (const packagePath of packages) {
    signal.throwIfAborted();
    const extracted = await run('dpkg-deb', ['-x', packagePath, target], signal);
    if (extracted.code !== 0) throw new Error('系统缺少自动展开 Debian 软件包所需的组件。');
  }
}

async function installMacArchive(archivePath: string, target: string, staging: string, signal: AbortSignal, run: RunProgram) {
  const mountPath = path.join(staging, 'mounted');
  await mkdir(mountPath, { recursive: true });
  const mounted = await run('hdiutil', ['attach', '-readonly', '-nobrowse', '-mountpoint', mountPath, archivePath], signal);
  if (mounted.code !== 0) throw new Error('LibreOffice macOS 安装包无法挂载。');
  try {
    const app = (await readdir(mountPath, { withFileTypes: true })).find((entry) => entry.isDirectory() && entry.name.endsWith('.app'));
    if (!app) throw new Error('LibreOffice macOS 安装包内容无效。');
    const copied = await run('ditto', [path.join(mountPath, app.name), target], signal);
    if (copied.code !== 0) throw new Error('LibreOffice macOS 应用复制失败。');
  } finally {
    await run('hdiutil', ['detach', '-quiet', mountPath], signal).catch(() => undefined);
  }
}

async function installWindowsArchive(archivePath: string, target: string, signal: AbortSignal, run: RunProgram) {
  const installer = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'msiexec.exe');
  const result = await run(installer, ['/a', archivePath, '/qn', `TARGETDIR=${target}`], signal);
  if (result.code !== 0) throw new Error(`LibreOffice 自动展开失败（安装程序退出码 ${result.code ?? 'unknown'}）。`);
}

/** Install the official LibreOffice build into the current user's SANMAO data directory. */
export async function ensureLibreOfficeExecutable(options: RuntimeOptions) {
  const platform = options.platform || process.platform;
  const arch = options.arch || process.arch;
  const env = options.env || process.env;
  const dataDir = options.dataDir || resolveDataProfile(process.cwd(), env).dataDir;
  const root = path.join(dataDir, 'tools', 'libreoffice');
  const run = options.runProcess || runProgram;
  const releaseLock = await acquireInstallLock(root, options.signal);
  try {
    const existing = await managedExecutable(root, platform);
    if (existing) {
      const probe = await run(existing, ['--version'], options.signal, 15_000);
      if (probe.code === 0 && /LibreOffice\s+[\d.]+/iu.test(probe.stdout)) return existing;
    }

    const fetchImpl = options.fetchImpl || fetch;
    const html = await fetchText(DOWNLOAD_PAGE, fetchImpl, options.signal);
    const asset = libreOfficeDownloadAsset(html, platform, arch);
    if (!asset) throw new Error('此系统暂时没有可自动安装的 LibreOffice 官方构建。');

    const installTarget = path.join(root, asset.version);
    const staging = path.join(root, `.setup-${randomUUID()}`);
    const stagedInstall = path.join(staging, 'install');
    const archivePath = path.join(staging, `libreoffice${asset.archive}`);
    await mkdir(staging, { recursive: true });
    try {
      options.signal.throwIfAborted();
      await downloadVerifiedAsset(asset, archivePath, options, fetchImpl);
      options.signal.throwIfAborted();
      options.onProgress?.({ stage: 'installing' });
      if (platform === 'win32') await installWindowsArchive(archivePath, stagedInstall, options.signal, run);
      else if (platform === 'darwin') await installMacArchive(archivePath, stagedInstall, staging, options.signal, run);
      else if (platform === 'linux') await extractDebPackages(archivePath, stagedInstall, path.join(staging, 'packages'), options.signal, run);
      else throw new Error('当前系统不支持 LibreOffice 自动安装。');

      const installedExecutable = await managedExecutable(stagedInstall, platform);
      if (!installedExecutable) throw new Error('LibreOffice 自动安装后没有找到可运行程序。');
      const versionProbe = await run(installedExecutable, ['--version'], options.signal, 15_000);
      if (versionProbe.code !== 0 || !/LibreOffice\s+[\d.]+/iu.test(versionProbe.stdout)) {
        throw new Error('LibreOffice 自动安装后未通过启动核验。');
      }
      await rm(installTarget, { recursive: true, force: true });
      await rename(stagedInstall, installTarget);
      const executable = await managedExecutable(installTarget, platform);
      if (!executable) throw new Error('LibreOffice 安装完成后无法定位程序。');
      return executable;
    } finally {
      await rm(staging, { recursive: true, force: true, maxRetries: 2 }).catch(() => undefined);
    }
  } finally {
    await releaseLock();
  }
}
