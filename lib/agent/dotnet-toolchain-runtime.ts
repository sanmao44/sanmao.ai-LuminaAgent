import { createHash, randomUUID } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import { constants } from 'node:fs';
import { access, lstat, mkdir, readdir, realpath, rename, rm, stat, utimes } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import path from 'node:path';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { resolveLocalDataDir } from '@/lib/data-paths';
import { projectProcessEnvironment } from './project-command';

const RELEASE_INDEX_URL = 'https://dotnetcli.blob.core.windows.net/dotnet/release-metadata/releases-index.json';
const MAX_METADATA_BYTES = 16 * 1024 * 1024;
const MAX_ARCHIVE_BYTES = 700 * 1024 * 1024;
const INSTALL_TIMEOUT_MS = 2 * 60 * 60_000;
const DOWNLOAD_TIMEOUT_MS = 60 * 60_000;
const METADATA_TIMEOUT_MS = 2 * 60_000;
const LOCK_STALE_MS = 60 * 60_000;
const LOCK_POLL_MS = 250;
const TRUSTED_DOWNLOAD_HOSTS = new Set([
  'dotnetcli.blob.core.windows.net', 'builds.dotnet.microsoft.com',
  'dotnetcli.azureedge.net', 'download.visualstudio.microsoft.com',
]);
const RIDS: Partial<Record<NodeJS.Platform, Partial<Record<NodeJS.Architecture, string>>>> = {
  win32: { x64: 'win-x64', arm64: 'win-arm64' },
  darwin: { x64: 'osx-x64', arm64: 'osx-arm64' },
  linux: { x64: 'linux-x64', arm64: 'linux-arm64' },
};

type ProgramResult = { code: number | null; stdout: string; stderr: string };
type RunProgram = (command: string, args: string[], signal: AbortSignal, timeoutMs?: number, cwd?: string) => Promise<ProgramResult>;
type Channel = { 'channel-version'?: unknown; 'latest-sdk'?: unknown; 'release-type'?: unknown; 'support-phase'?: unknown; 'releases.json'?: unknown };
type DotnetFile = { name?: unknown; rid?: unknown; url?: unknown; hash?: unknown };
type DotnetRelease = { sdk?: { version?: unknown; files?: unknown } };

export type DotnetToolchainAsset = { version: string; rid: string; filename: string; url: string; sha512: string; archive: 'zip' | 'tar.gz' };
export type DotnetToolchainProgress = { stage: 'downloading' | 'extracting' | 'verifying'; version: string; downloadedBytes?: number; totalBytes?: number };
export type DotnetToolchainResult = { executable: string; rootDirectory: string; version: string };
export type EnsureDotnetToolchainOptions = {
  signal: AbortSignal;
  sdkVersion?: string;
  dataDir?: string;
  platform?: NodeJS.Platform;
  arch?: NodeJS.Architecture;
  fetchImpl?: typeof fetch;
  runProcess?: RunProgram;
  onProgress?: (progress: DotnetToolchainProgress) => void;
};

function versionParts(version: string) {
  const match = /^(\d+)\.(\d+)\.(\d+)$/u.exec(version);
  return match ? match.slice(1).map(Number) : undefined;
}
function compareVersions(first: string, second: string) {
  const a = versionParts(first) || [];
  const b = versionParts(second) || [];
  for (let index = 0; index < 3; index += 1) if ((a[index] || 0) !== (b[index] || 0)) return (a[index] || 0) - (b[index] || 0);
  return 0;
}

export function dotnetRuntimeIdentifier(platform: NodeJS.Platform, arch: NodeJS.Architecture) {
  return RIDS[platform]?.[arch] || null;
}

function trustedMetadataUrl(value: unknown) {
  if (typeof value !== 'string') return undefined;
  try {
    const url = new URL(value);
    if (url.protocol !== 'https:' || !TRUSTED_DOWNLOAD_HOSTS.has(url.hostname)
      || !url.pathname.startsWith('/dotnet/release-metadata/')) return undefined;
    return url.toString();
  } catch { return undefined; }
}

function selectChannel(value: unknown, sdkVersion?: string): { version: string; latestSdk?: string; releasesUrl: string } | null {
  if (!Array.isArray(value)) return null;
  const channels = value.flatMap((raw): Array<{ version: string; latestSdk?: string; releasesUrl: string; support: string }> => {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return [];
    const channel = raw as Channel;
    const version = channel['channel-version'];
    const latestSdk = channel['latest-sdk'];
    const releasesUrl = trustedMetadataUrl(channel['releases.json']);
    if (typeof version !== 'string' || !/^\d+\.\d+$/u.test(version) || !releasesUrl) return [];
    return [{ version, latestSdk: typeof latestSdk === 'string' && versionParts(latestSdk) ? latestSdk : undefined,
      releasesUrl, support: `${String(channel['release-type'] || '').toLowerCase()}:${String(channel['support-phase'] || '').toLowerCase()}` }];
  });
  if (sdkVersion) {
    const parts = versionParts(sdkVersion);
    if (!parts) return null;
    const channel = channels.find((item) => item.version === `${parts[0]}.${parts[1]}`);
    return channel ? { version: channel.version, releasesUrl: channel.releasesUrl } : null;
  }
  const supported = channels.filter((item) => ['lts:active', 'lts:maintenance', 'sts:active', 'sts:maintenance'].includes(item.support))
    .filter((item) => item.latestSdk)
    .sort((a, b) => compareVersions(`${b.version}.0`, `${a.version}.0`));
  const selected = supported[0];
  return selected ? { version: selected.version, latestSdk: selected.latestSdk, releasesUrl: selected.releasesUrl } : null;
}

/** Select an SDK archive only when its version, RID, URL and SHA-512 match official release metadata. */
export function selectDotnetSdkAsset(value: unknown, version: string, platform: NodeJS.Platform, arch: NodeJS.Architecture): DotnetToolchainAsset | null {
  const rid = dotnetRuntimeIdentifier(platform, arch);
  const expectedVersion = versionParts(version);
  if (!rid || !expectedVersion || !value || typeof value !== 'object' || Array.isArray(value)) return null;
  const releases = (value as { releases?: unknown }).releases;
  if (!Array.isArray(releases)) return null;
  for (const rawRelease of releases) {
    if (!rawRelease || typeof rawRelease !== 'object' || Array.isArray(rawRelease)) continue;
    const release = rawRelease as DotnetRelease;
    const sdk = release.sdk;
    if (!sdk || sdk.version !== version || !Array.isArray(sdk.files)) continue;
    for (const rawFile of sdk.files) {
      if (!rawFile || typeof rawFile !== 'object' || Array.isArray(rawFile)) continue;
      const file = rawFile as DotnetFile;
      const filename = file.name;
      const archive = platform === 'win32' ? 'zip' : 'tar.gz';
      if (file.rid !== rid || typeof filename !== 'string' || filename !== `dotnet-sdk-${rid}.${archive}`
        || typeof file.url !== 'string' || typeof file.hash !== 'string' || !/^[a-f\d]{128}$/iu.test(file.hash)) continue;
      let url: URL;
      try { url = new URL(file.url); } catch { continue; }
      if (url.protocol !== 'https:' || !TRUSTED_DOWNLOAD_HOSTS.has(url.hostname)) continue;
      return { version, rid, filename, url: url.toString(), sha512: file.hash.toLowerCase(), archive };
    }
  }
  return null;
}

function trustedDownloadUrl(value: string) {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && TRUSTED_DOWNLOAD_HOSTS.has(url.hostname);
  } catch { return false; }
}

async function runProgram(command: string, args: string[], signal: AbortSignal, timeoutMs = INSTALL_TIMEOUT_MS, cwd?: string): Promise<ProgramResult> {
  signal.throwIfAborted();
  return await new Promise<ProgramResult>((resolve, reject) => {
    const child = spawn(command, args, { cwd, windowsHide: true, shell: false, stdio: ['ignore', 'pipe', 'pipe'], env: projectProcessEnvironment() });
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
      finish(signal.reason instanceof Error ? signal.reason : new Error('.NET SDK 准备已取消。'));
    };
    const timer = setTimeout(() => {
      try { child.kill(); } catch { /* Preserve the timeout result. */ }
      finish(new Error('.NET SDK 准备步骤超时。'));
    }, timeoutMs);
    child.stdout.setEncoding('utf8').on('data', (chunk: string) => { stdout = (stdout + chunk).slice(-8_000); });
    child.stderr.setEncoding('utf8').on('data', (chunk: string) => { stderr = (stderr + chunk).slice(-8_000); });
    child.once('error', (error) => finish(error instanceof Error ? error : new Error('.NET SDK 准备程序启动失败。')));
    child.once('close', (code) => finish(undefined, code));
    signal.addEventListener('abort', abort, { once: true });
    if (signal.aborted) abort();
  });
}

async function ensurePrivateDirectory(dataRoot: string, segments: readonly string[]) {
  await mkdir(dataRoot, { recursive: true, mode: 0o700 });
  let current = await realpath(dataRoot);
  for (const segment of segments) {
    current = path.join(current, segment);
    try { await mkdir(current, { mode: 0o700 }); }
    catch (error) { if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error; }
    const info = await lstat(current);
    if (!info.isDirectory() || info.isSymbolicLink()) throw new Error('.NET 工具链目录包含非目录或符号链接。');
  }
  return current;
}

async function acquireInstallLock(root: string, signal: AbortSignal) {
  const lock = path.join(root, '.setup.lock');
  while (true) {
    signal.throwIfAborted();
    try { await mkdir(lock); break; }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
      const lockInfo = await stat(lock).catch(() => null);
      if (!lockInfo) continue;
      if (Date.now() - lockInfo.mtimeMs > LOCK_STALE_MS) await rm(lock, { recursive: true, force: true }).catch(() => undefined);
      else await new Promise((resolve) => setTimeout(resolve, LOCK_POLL_MS));
    }
  }
  const heartbeat = setInterval(() => { const now = new Date(); void utimes(lock, now, now).catch(() => undefined); }, 15_000);
  return async () => { clearInterval(heartbeat); await rm(lock, { recursive: true, force: true }).catch(() => undefined); };
}

async function readJson(fetchImpl: typeof fetch, url: string, signal: AbortSignal) {
  const requestSignal = AbortSignal.any([signal, AbortSignal.timeout(METADATA_TIMEOUT_MS)]);
  const response = await fetchImpl(url, { signal: requestSignal, redirect: 'follow', headers: { accept: 'application/json', 'user-agent': 'SANMAO.AI .NET runtime setup' } });
  if (!response.ok) throw new Error(`读取 Microsoft 官方 .NET 版本清单失败（HTTP ${response.status}）。`);
  if (response.url && !trustedMetadataUrl(response.url)) throw new Error('Microsoft 官方 .NET 元数据重定向目标无效。');
  const size = Number(response.headers.get('content-length') || 0);
  if (size > MAX_METADATA_BYTES) throw new Error('Microsoft 官方 .NET 版本清单超过大小限制。');
  const text = await response.text();
  if (Buffer.byteLength(text) > MAX_METADATA_BYTES) throw new Error('Microsoft 官方 .NET 版本清单超过大小限制。');
  try { return JSON.parse(text) as unknown; }
  catch { throw new Error('Microsoft 官方 .NET 版本清单格式无效。'); }
}

function powershellArgument(script: string) {
  return ['-NoLogo', '-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64')];
}

async function extractArchive(archivePath: string, destination: string, platform: NodeJS.Platform, signal: AbortSignal, run: RunProgram) {
  await mkdir(destination, { recursive: true, mode: 0o700 });
  let result: ProgramResult;
  if (platform === 'win32') {
    const archive = Buffer.from(archivePath, 'utf8').toString('base64');
    const target = Buffer.from(destination, 'utf8').toString('base64');
    const script = `$ErrorActionPreference='Stop'; Add-Type -AssemblyName System.IO.Compression.FileSystem; $a=[Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${archive}')); $d=[Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${target}')); [System.IO.Compression.ZipFile]::ExtractToDirectory($a,$d)`;
    result = await run('powershell.exe', powershellArgument(script), signal, INSTALL_TIMEOUT_MS);
  } else result = await run('tar', ['-xzf', archivePath, '-C', destination], signal, INSTALL_TIMEOUT_MS);
  if (result.code !== 0) throw new Error(`Microsoft 官方 .NET SDK 归档展开失败（退出码 ${String(result.code)}）。`);
}

async function verifiedToolchain(directory: string, version: string, platform: NodeJS.Platform, run: RunProgram, signal: AbortSignal) {
  const info = await lstat(directory).catch(() => null);
  if (!info?.isDirectory() || info.isSymbolicLink()) return null;
  const executable = path.join(directory, platform === 'win32' ? 'dotnet.exe' : 'dotnet');
  try {
    const executableInfo = await lstat(executable);
    if (!executableInfo.isFile() || executableInfo.isSymbolicLink()) return null;
    await access(executable, platform === 'win32' ? constants.F_OK : constants.X_OK);
  } catch { return null; }
  const probe = await run(executable, ['--version'], signal, 30_000, directory).catch(() => null);
  if (probe?.code !== 0 || probe.stdout.trim() !== version) return null;
  return { executable, rootDirectory: directory, version };
}

async function downloadVerifiedAsset(asset: DotnetToolchainAsset, target: string, options: EnsureDotnetToolchainOptions, fetchImpl: typeof fetch) {
  const downloadSignal = AbortSignal.any([options.signal, AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS)]);
  const response = await fetchImpl(asset.url, { signal: downloadSignal, redirect: 'follow', headers: { 'user-agent': 'SANMAO.AI .NET runtime setup' } });
  if (!response.ok || !response.body) throw new Error(`下载 Microsoft 官方 .NET SDK 失败（HTTP ${response.status}）。`);
  if (response.url && !trustedDownloadUrl(response.url)) throw new Error('Microsoft 官方 .NET 下载重定向目标无效。');
  const contentLength = Number(response.headers.get('content-length') || 0);
  if (contentLength > MAX_ARCHIVE_BYTES) throw new Error('Microsoft 官方 .NET SDK 归档超过大小限制。');
  const hash = createHash('sha512');
  let downloadedBytes = 0;
  let lastProgressAt = 0;
  const meter = new Transform({ transform(chunk: Buffer, _encoding, callback) {
    downloadedBytes += chunk.length;
    if (downloadedBytes > MAX_ARCHIVE_BYTES) { callback(new Error('.NET SDK 归档超过大小限制。')); return; }
    hash.update(chunk);
    const now = Date.now();
    if (now - lastProgressAt >= 1_000 || (contentLength > 0 && downloadedBytes === contentLength)) {
      lastProgressAt = now;
      options.onProgress?.({ stage: 'downloading', version: asset.version, downloadedBytes, ...(contentLength > 0 ? { totalBytes: contentLength } : {}) });
    }
    callback(null, chunk);
  } });
  const source = Readable.from((async function* () {
    const reader = response.body!.getReader();
    try { while (true) { const item = await reader.read(); if (item.done) return; yield item.value; } }
    finally { reader.releaseLock(); }
  })());
  await pipeline(source, meter, createWriteStream(target, { flags: 'wx' }), { signal: downloadSignal });
  if ((contentLength > 0 && downloadedBytes !== contentLength) || hash.digest('hex') !== asset.sha512) {
    throw new Error('Microsoft 官方 .NET SDK 归档的大小或 SHA-512 校验失败。');
  }
}

/** Reuse only a previously installed official SDK; this lookup never downloads or installs. */
export async function findCachedDotnetToolchain(options: Pick<EnsureDotnetToolchainOptions, 'dataDir' | 'sdkVersion' | 'platform' | 'arch' | 'runProcess' | 'signal'>): Promise<DotnetToolchainResult | null> {
  const platform = options.platform || process.platform;
  const arch = options.arch || process.arch;
  const rid = dotnetRuntimeIdentifier(platform, arch);
  if (!rid) return null;
  const root = await ensurePrivateDirectory(options.dataDir || resolveLocalDataDir(), ['agent', 'toolchains', 'dotnet', rid]);
  const run = options.runProcess || runProgram;
  const entries = await readdir(root, { withFileTypes: true });
  const versions = entries.filter((entry) => entry.isDirectory() && !entry.isSymbolicLink() && versionParts(entry.name))
    .map((entry) => entry.name).filter((version) => !options.sdkVersion || version === options.sdkVersion)
    .sort((a, b) => compareVersions(b, a));
  for (const version of versions) {
    const installed = await verifiedToolchain(path.join(root, version), version, platform, run, options.signal || new AbortController().signal);
    if (installed) return installed;
  }
  return null;
}

/** Install a checksum-verified Microsoft SDK privately; never changes system PATH or requests elevation. */
export async function ensureDotnetToolchain(options: EnsureDotnetToolchainOptions): Promise<DotnetToolchainResult> {
  const platform = options.platform || process.platform;
  const arch = options.arch || process.arch;
  const rid = dotnetRuntimeIdentifier(platform, arch);
  if (!rid) throw new Error('当前操作系统或 CPU 架构没有受支持的官方 .NET SDK 归档。');
  if (options.sdkVersion && !versionParts(options.sdkVersion)) throw new Error('global.json 指定的 .NET SDK 版本格式无效。');
  const root = await ensurePrivateDirectory(options.dataDir || resolveLocalDataDir(), ['agent', 'toolchains', 'dotnet', rid]);
  const run = options.runProcess || runProgram;
  const releaseLock = await acquireInstallLock(root, options.signal);
  try {
    const installedEntries = await readdir(root, { withFileTypes: true });
    const installedVersions = installedEntries.filter((entry) => entry.isDirectory() && !entry.isSymbolicLink() && versionParts(entry.name))
      .map((entry) => entry.name).filter((version) => !options.sdkVersion || version === options.sdkVersion)
      .sort((a, b) => compareVersions(b, a));
    for (const version of installedVersions) {
      const installed = await verifiedToolchain(path.join(root, version), version, platform, run, options.signal);
      if (installed) return installed;
    }

    const fetchImpl = options.fetchImpl || fetch;
    const index = await readJson(fetchImpl, RELEASE_INDEX_URL, options.signal);
    const channels = index && typeof index === 'object' && !Array.isArray(index) ? (index as { 'releases-index'?: unknown })['releases-index'] : undefined;
    const channel = selectChannel(channels, options.sdkVersion);
    if (!channel) throw new Error(options.sdkVersion
      ? `Microsoft 官方清单中没有 global.json 指定的 .NET ${options.sdkVersion} SDK。`
      : 'Microsoft 官方清单中没有受支持的稳定 .NET SDK。');
    const releaseManifest = await readJson(fetchImpl, channel.releasesUrl, options.signal);
    const requestedVersion = options.sdkVersion || channel.latestSdk;
    if (!requestedVersion) throw new Error('Microsoft 官方清单没有提供当前受支持渠道的最新 SDK 版本。');
    const asset = selectDotnetSdkAsset(releaseManifest, requestedVersion, platform, arch);
    if (!asset || asset.rid !== rid) throw new Error(`Microsoft 官方清单中没有 .NET ${requestedVersion} 的 ${rid} 安装包。`);

    const installTarget = path.join(root, asset.version);
    const cached = await verifiedToolchain(installTarget, asset.version, platform, run, options.signal);
    if (cached) return cached;
    const staging = path.join(root, `.setup-${randomUUID()}`);
    const archivePath = path.join(staging, `dotnet-sdk.${asset.archive}`);
    const extracted = path.join(staging, 'extracted');
    await mkdir(staging, { mode: 0o700 });
    try {
      options.signal.throwIfAborted();
      await downloadVerifiedAsset(asset, archivePath, options, fetchImpl);
      options.signal.throwIfAborted();
      options.onProgress?.({ stage: 'extracting', version: asset.version });
      await extractArchive(archivePath, extracted, platform, options.signal, run);
      options.signal.throwIfAborted();
      options.onProgress?.({ stage: 'verifying', version: asset.version });
      const staged = await verifiedToolchain(extracted, asset.version, platform, run, options.signal);
      if (!staged) throw new Error('解压后的 .NET SDK 未通过 dotnet --version 启动核验。');
      await rm(installTarget, { recursive: true, force: true });
      await rename(extracted, installTarget);
      const installed = await verifiedToolchain(installTarget, asset.version, platform, run, options.signal);
      if (!installed) throw new Error('私有 .NET SDK 安装后无法启动核验。');
      return installed;
    } finally { await rm(staging, { recursive: true, force: true, maxRetries: 2 }).catch(() => undefined); }
  } finally { await releaseLock(); }
}
