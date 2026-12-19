import { createHash, randomUUID } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import { access, lstat, mkdir, readdir, realpath, rename, rm, stat, utimes } from 'node:fs/promises';
import { constants } from 'node:fs';
import { spawn } from 'node:child_process';
import path from 'node:path';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { resolveLocalDataDir } from '@/lib/data-paths';
import { projectProcessEnvironment } from './project-command';

const GO_RELEASES_URL = 'https://go.dev/dl/?mode=json';
const MAX_MANIFEST_BYTES = 4 * 1024 * 1024;
const MIN_ARCHIVE_BYTES = 16 * 1024 * 1024;
const MAX_ARCHIVE_BYTES = 256 * 1024 * 1024;
const INSTALL_TIMEOUT_MS = 2 * 60 * 60_000;
const DOWNLOAD_TIMEOUT_MS = 60 * 60_000;
const METADATA_TIMEOUT_MS = 2 * 60_000;
const LOCK_STALE_MS = 60 * 60_000;
const LOCK_POLL_MS = 250;
const GO_OS: Partial<Record<NodeJS.Platform, string>> = { win32: 'windows', darwin: 'darwin', linux: 'linux' };
const GO_ARCH: Partial<Record<NodeJS.Architecture, string>> = { x64: 'amd64', arm64: 'arm64', ia32: '386', arm: 'arm' };

export type GoToolchainAsset = { version: string; filename: string; url: string; sha256: string; size: number; archive: 'zip' | 'tar.gz' };
export type GoToolchainProgress = { stage: 'downloading' | 'extracting' | 'verifying'; version: string; downloadedBytes?: number; totalBytes?: number };
export type GoToolchainResult = { executable: string; rootDirectory: string; directory: string; version: string };
type ProgramResult = { code: number | null; stdout: string; stderr: string };
type RunProgram = (command: string, args: string[], signal: AbortSignal, timeoutMs?: number) => Promise<ProgramResult>;
type GoRelease = { version?: unknown; stable?: unknown; files?: unknown };

export type EnsureGoToolchainOptions = {
  signal: AbortSignal;
  dataDir?: string;
  platform?: NodeJS.Platform;
  arch?: NodeJS.Architecture;
  fetchImpl?: typeof fetch;
  runProcess?: RunProgram;
  onProgress?: (progress: GoToolchainProgress) => void;
};

function versionParts(version: string) {
  const match = /^go(\d+)\.(\d+)(?:\.(\d+))?$/u.exec(version);
  return match ? match.slice(1).map((part) => Number(part || 0)) : undefined;
}

function compareVersions(first: string, second: string) {
  const a = versionParts(first) || [];
  const b = versionParts(second) || [];
  for (let index = 0; index < 3; index += 1) {
    if ((a[index] || 0) !== (b[index] || 0)) return (a[index] || 0) - (b[index] || 0);
  }
  return 0;
}

/** Select the newest stable official archive matching this host, never a URL from a project file. */
export function selectGoToolchainAsset(value: unknown, platform: NodeJS.Platform, arch: NodeJS.Architecture): GoToolchainAsset | null {
  const goos = GO_OS[platform];
  const goarch = GO_ARCH[arch];
  if (!goos || !goarch || !Array.isArray(value)) return null;

  const candidates: GoToolchainAsset[] = [];
  for (const rawRelease of value) {
    if (!rawRelease || typeof rawRelease !== 'object' || Array.isArray(rawRelease)) continue;
    const release = rawRelease as GoRelease;
    if (release.stable !== true || typeof release.version !== 'string' || !versionParts(release.version) || !Array.isArray(release.files)) continue;
    for (const rawFile of release.files) {
      if (!rawFile || typeof rawFile !== 'object' || Array.isArray(rawFile)) continue;
      const file = rawFile as { filename?: unknown; os?: unknown; arch?: unknown; kind?: unknown; size?: unknown; sha256?: unknown };
      const extension = platform === 'win32' ? 'zip' : 'tar.gz';
      const filename = file.filename;
      const expectedName = `${release.version}.${goos}-${goarch}.${extension}`;
      if (filename !== expectedName || file.os !== goos || file.arch !== goarch || file.kind !== 'archive') continue;
      const size = file.size;
      const sha256 = file.sha256;
      if (!Number.isSafeInteger(size) || Number(size) < MIN_ARCHIVE_BYTES || Number(size) > MAX_ARCHIVE_BYTES) continue;
      if (typeof sha256 !== 'string' || !/^[a-f\d]{64}$/iu.test(sha256)) continue;
      candidates.push({
        version: release.version,
        filename,
        url: `https://go.dev/dl/${filename}`,
        sha256: sha256.toLowerCase(),
        size: Number(size),
        archive: extension,
      });
    }
  }
  candidates.sort((a, b) => compareVersions(b.version, a.version));
  return candidates[0] || null;
}

function safeFailureCode(error: unknown) {
  if (!error || typeof error !== 'object') return 'GO_SETUP_FAILED';
  const code = 'code' in error ? error.code : undefined;
  return typeof code === 'string' && /^[A-Z0-9_]{2,48}$/u.test(code) ? code : 'GO_SETUP_FAILED';
}

const runProgram: RunProgram = async (command, args, signal, timeoutMs = INSTALL_TIMEOUT_MS) => {
  signal.throwIfAborted();
  return await new Promise<ProgramResult>((resolve, reject) => {
    let child;
    try {
      child = spawn(command, args, { windowsHide: true, shell: false, stdio: ['ignore', 'pipe', 'pipe'], env: projectProcessEnvironment() });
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
      try { child.kill(); } catch { /* The process may already have exited. */ }
      finish(signal.reason instanceof Error ? signal.reason : new Error('Go 工具链准备已取消。'));
    };
    const timer = setTimeout(() => {
      try { child.kill(); } catch { /* Preserve the timeout result. */ }
      finish(new Error('Go 工具链准备步骤超时。'));
    }, timeoutMs);
    child.stdout.setEncoding('utf8').on('data', (chunk: string) => { stdout = (stdout + chunk).slice(-8_000); });
    child.stderr.setEncoding('utf8').on('data', (chunk: string) => { stderr = (stderr + chunk).slice(-8_000); });
    child.once('error', (error) => finish(error instanceof Error ? error : new Error('Go 工具链准备程序启动失败。')));
    child.once('close', (code) => finish(undefined, code));
    signal.addEventListener('abort', abort, { once: true });
    if (signal.aborted) abort();
  });
};

async function ensurePrivateDirectory(dataRoot: string, segments: readonly string[]) {
  let current = dataRoot;
  await mkdir(current, { recursive: true, mode: 0o700 });
  current = await realpath(current);
  for (const segment of segments) {
    current = path.join(current, segment);
    try { await mkdir(current, { mode: 0o700 }); }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
    }
    const info = await lstat(current);
    if (!info.isDirectory() || info.isSymbolicLink()) throw new Error('Go 工具链目录包含非目录或符号链接。');
  }
  return current;
}

async function acquireInstallLock(root: string, signal: AbortSignal) {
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
      if (Date.now() - lockInfo.mtimeMs > LOCK_STALE_MS) await rm(lock, { recursive: true, force: true }).catch(() => undefined);
      else await new Promise((resolve) => setTimeout(resolve, LOCK_POLL_MS));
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

async function fetchManifest(fetchImpl: typeof fetch, signal: AbortSignal) {
  const requestSignal = AbortSignal.any([signal, AbortSignal.timeout(METADATA_TIMEOUT_MS)]);
  const response = await fetchImpl(GO_RELEASES_URL, { signal: requestSignal, redirect: 'follow', headers: { accept: 'application/json', 'user-agent': 'SANMAO.AI Go runtime setup' } });
  if (!response.ok) throw new Error(`读取 Go 官方版本清单失败（HTTP ${response.status}）。`);
  const contentLength = Number(response.headers.get('content-length') || 0);
  if (contentLength > MAX_MANIFEST_BYTES) throw new Error('Go 官方版本清单超过大小限制。');
  const text = await response.text();
  if (Buffer.byteLength(text) > MAX_MANIFEST_BYTES) throw new Error('Go 官方版本清单超过大小限制。');
  try { return JSON.parse(text) as unknown; }
  catch { throw new Error('Go 官方版本清单格式无效。'); }
}

function powershellArgument(script: string) {
  const encoded = Buffer.from(script, 'utf16le').toString('base64');
  return ['-NoLogo', '-NoProfile', '-NonInteractive', '-EncodedCommand', encoded];
}

async function extractArchive(archivePath: string, destination: string, platform: NodeJS.Platform, signal: AbortSignal, run: RunProgram) {
  await mkdir(destination, { recursive: true, mode: 0o700 });
  let result: ProgramResult;
  if (platform === 'win32') {
    const archive = Buffer.from(archivePath, 'utf8').toString('base64');
    const target = Buffer.from(destination, 'utf8').toString('base64');
    const script = `$ErrorActionPreference='Stop'; Add-Type -AssemblyName System.IO.Compression.FileSystem; $a=[Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${archive}')); $d=[Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${target}')); [System.IO.Compression.ZipFile]::ExtractToDirectory($a,$d)`;
    result = await run('powershell.exe', powershellArgument(script), signal, INSTALL_TIMEOUT_MS);
  } else {
    result = await run('tar', ['-xzf', archivePath, '-C', destination], signal, INSTALL_TIMEOUT_MS);
  }
  if (result.code !== 0) throw new Error(`Go 官方归档展开失败（${safeFailureCode({ code: result.code === null ? 'ARCHIVE_EXTRACT_FAILED' : `EXIT_${result.code}` })}）。`);
}

async function goExecutable(directory: string, platform: NodeJS.Platform) {
  const filename = platform === 'win32' ? 'go.exe' : 'go';
  const executable = path.join(directory, 'bin', filename);
  try {
    const metadata = await lstat(executable);
    if (!metadata.isFile() || metadata.isSymbolicLink()) return null;
    await access(executable, platform === 'win32' ? constants.F_OK : constants.X_OK);
    return executable;
  } catch { return null; }
}

async function findExtractedGoRoot(extracted: string, platform: NodeJS.Platform) {
  const nested = path.join(extracted, 'go');
  if (await goExecutable(nested, platform)) return nested;
  if (await goExecutable(extracted, platform)) return extracted;
  return null;
}

async function verifiedGoToolchain(directory: string, version: string, platform: NodeJS.Platform, run: RunProgram, signal: AbortSignal) {
  const info = await lstat(directory).catch(() => null);
  if (!info?.isDirectory() || info.isSymbolicLink()) return null;
  const executable = await goExecutable(directory, platform);
  if (!executable) return null;
  const probe = await run(executable, ['version'], signal, 15_000).catch(() => null);
  if (probe?.code !== 0 || !new RegExp(`\\b${version}\\b`, 'u').test(probe.stdout)) return null;
  return { executable, rootDirectory: directory, directory: path.join(directory, 'bin'), version };
}

async function downloadVerifiedAsset(asset: GoToolchainAsset, target: string, options: EnsureGoToolchainOptions, fetchImpl: typeof fetch) {
  const downloadSignal = AbortSignal.any([options.signal, AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS)]);
  const response = await fetchImpl(asset.url, { signal: downloadSignal, redirect: 'follow', headers: { 'user-agent': 'SANMAO.AI Go runtime setup' } });
  if (!response.ok || !response.body) throw new Error(`下载 Go 官方工具链失败（HTTP ${response.status}）。`);
  if (response.url) {
    const finalUrl = new URL(response.url);
    if (finalUrl.protocol !== 'https:' || !['go.dev', 'dl.google.com'].includes(finalUrl.hostname)) throw new Error('Go 官方下载重定向目标无效。');
  }
  const hash = createHash('sha256');
  let downloadedBytes = 0;
  let lastProgressAt = 0;
  const meter = new Transform({ transform(chunk: Buffer, _encoding, callback) {
    downloadedBytes += chunk.length;
    if (downloadedBytes > asset.size || downloadedBytes > MAX_ARCHIVE_BYTES) {
      callback(new Error('Go 工具链归档超过官方声明大小。'));
      return;
    }
    hash.update(chunk);
    const now = Date.now();
    if (now - lastProgressAt >= 1_000 || downloadedBytes === asset.size) {
      lastProgressAt = now;
      options.onProgress?.({ stage: 'downloading', version: asset.version, downloadedBytes, totalBytes: asset.size });
    }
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
    } finally { reader.releaseLock(); }
  })());
  await pipeline(source, meter, createWriteStream(target, { flags: 'wx' }), { signal: downloadSignal });
  if (downloadedBytes !== asset.size || hash.digest('hex') !== asset.sha256) throw new Error('Go 工具链归档的大小或 SHA-256 校验失败。');
}

/** Install only the checksum-verified official Go distribution under SANMAO's per-user data directory. */
export async function ensureGoToolchain(options: EnsureGoToolchainOptions): Promise<GoToolchainResult> {
  const platform = options.platform || process.platform;
  const arch = options.arch || process.arch;
  const dataDir = options.dataDir || resolveLocalDataDir();
  const root = await ensurePrivateDirectory(dataDir, ['agent', 'toolchains', 'go', `${GO_OS[platform] || platform}-${GO_ARCH[arch] || arch}`]);
  const run = options.runProcess || runProgram;
  const releaseLock = await acquireInstallLock(root, options.signal);
  try {
    const installedEntries = await readdir(root, { withFileTypes: true });
    const installedVersions = installedEntries
      .filter((entry) => entry.isDirectory() && !entry.isSymbolicLink() && versionParts(entry.name))
      .map((entry) => entry.name)
      .sort((a, b) => compareVersions(b, a));
    for (const version of installedVersions) {
      const installed = await verifiedGoToolchain(path.join(root, version), version, platform, run, options.signal);
      if (installed) return installed;
    }

    const fetchImpl = options.fetchImpl || fetch;
    const releases = await fetchManifest(fetchImpl, options.signal);
    const asset = selectGoToolchainAsset(releases, platform, arch);
    if (!asset) throw new Error('Go 官方清单中没有当前系统与架构的稳定工具链。');
    const installTarget = path.join(root, asset.version);
    const cached = await verifiedGoToolchain(installTarget, asset.version, platform, run, options.signal);
    if (cached) return cached;

    const staging = path.join(root, `.setup-${randomUUID()}`);
    const archivePath = path.join(staging, `go.${asset.archive}`);
    const extracted = path.join(staging, 'extracted');
    await mkdir(staging, { mode: 0o700 });
    try {
      options.signal.throwIfAborted();
      await downloadVerifiedAsset(asset, archivePath, options, fetchImpl);
      options.signal.throwIfAborted();
      options.onProgress?.({ stage: 'extracting', version: asset.version });
      await extractArchive(archivePath, extracted, platform, options.signal, run);
      options.signal.throwIfAborted();
      const extractedRoot = await findExtractedGoRoot(extracted, platform);
      if (!extractedRoot) throw new Error('Go 安装归档中没有预期的可执行文件。');
      options.onProgress?.({ stage: 'verifying', version: asset.version });
      const staged = await verifiedGoToolchain(extractedRoot, asset.version, platform, run, options.signal);
      if (!staged) throw new Error('Go 工具链安装后未通过 go version 启动核验。');
      await rm(installTarget, { recursive: true, force: true });
      await rename(extractedRoot, installTarget);
      const installed = await verifiedGoToolchain(installTarget, asset.version, platform, run, options.signal);
      if (!installed) throw new Error('Go 工具链原子安装后无法启动。');
      return installed;
    } finally {
      await rm(staging, { recursive: true, force: true, maxRetries: 2 }).catch(() => undefined);
    }
  } finally { await releaseLock(); }
}
