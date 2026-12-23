import { createHash, randomUUID } from 'node:crypto';
import { accessSync, constants as fsConstants, lstatSync, realpathSync } from 'node:fs';
import { chmod, lstat, mkdir, open, readdir, rename, rm, stat, writeFile } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import path from 'node:path';
import { unzipSync } from 'fflate';
import { projectProcessEnvironment } from './project-command';

const BUN_RELEASE_API = 'https://api.github.com/repos/oven-sh/bun/releases';
const MAX_METADATA_BYTES = 4 * 1024 * 1024;
const MAX_ARCHIVE_BYTES = 256 * 1024 * 1024;
const MAX_EXTRACTED_BINARY_BYTES = 384 * 1024 * 1024;
const DOWNLOAD_TIMEOUT_MS = 30 * 60_000;
const VERIFY_TIMEOUT_MS = 20_000;
const LOCK_STALE_MS = 2 * 60 * 60_000;
const LOCK_HEARTBEAT_MS = 60_000;
const LOCK_POLL_MS = 250;

const BUN_OS: Partial<Record<NodeJS.Platform, string>> = { win32: 'windows', darwin: 'darwin', linux: 'linux' };
const BUN_ARCH: Partial<Record<NodeJS.Architecture, string>> = { x64: 'x64', arm64: 'aarch64' };

export type BunToolchainAsset = {
  version: string;
  filename: string;
  url: string;
  sha256: string;
  size: number;
};
export type BunToolchainProgress = {
  stage: 'downloading' | 'extracting' | 'verifying';
  version: string;
  downloadedBytes?: number;
  totalBytes?: number;
};
export type BunToolchainResult = { executable: string; rootDirectory: string; version: string };

type ProgramResult = { code: number | null; stdout: string; stderr: string };
type RunProgram = (command: string, args: string[], signal: AbortSignal, timeoutMs?: number) => Promise<ProgramResult>;
type ReleaseAsset = { name?: unknown; browser_download_url?: unknown; size?: unknown; digest?: unknown };
type ReleaseMetadata = { tag_name?: unknown; prerelease?: unknown; assets?: unknown };

export type EnsureBunToolchainOptions = {
  signal: AbortSignal;
  dataDir: string;
  platform?: NodeJS.Platform;
  arch?: NodeJS.Architecture;
  requestedVersion?: string;
  fetchImpl?: typeof fetch;
  runProcess?: RunProgram;
  onProgress?: (progress: BunToolchainProgress) => void;
};

function versionParts(version: string) {
  const match = /^(\d{1,3})\.(\d{1,3})\.(\d{1,4})$/u.exec(version);
  return match ? match.slice(1).map(Number) : undefined;
}

function compareVersions(first: string, second: string) {
  const a = versionParts(first) || [];
  const b = versionParts(second) || [];
  for (let index = 0; index < 3; index += 1) {
    if ((a[index] || 0) !== (b[index] || 0)) return (a[index] || 0) - (b[index] || 0);
  }
  return 0;
}

/** Select a target-specific stable Bun archive only from the official release API. */
export function selectBunToolchainAsset(
  value: unknown,
  platform: NodeJS.Platform,
  arch: NodeJS.Architecture,
  requestedVersion?: string,
): BunToolchainAsset | null {
  const osName = BUN_OS[platform];
  const archName = BUN_ARCH[arch];
  if (!osName || !archName) return null;
  if (requestedVersion && !versionParts(requestedVersion)) return null;
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const release = value as ReleaseMetadata;
  const tag = release.tag_name;
  const versionMatch = typeof tag === 'string' ? /^bun-v(\d{1,3}\.\d{1,3}\.\d{1,4})$/u.exec(tag) : null;
  if (!versionMatch || release.prerelease === true || (requestedVersion && versionMatch[1] !== requestedVersion)
    || !Array.isArray(release.assets)) return null;

  const suffix = archName === 'x64' ? '-x64-baseline.zip' : '-aarch64.zip';
  const filename = 'bun-' + osName + suffix;
  const candidates = release.assets.filter((asset): asset is ReleaseAsset => Boolean(asset && typeof asset === 'object' && !Array.isArray(asset)))
    .filter((asset) => asset.name === filename);
  if (candidates.length !== 1) return null;
  const asset = candidates[0];
  const size = asset.size;
  const digest = typeof asset.digest === 'string' ? /^sha256:([a-f\d]{64})$/iu.exec(asset.digest) : null;
  const expectedUrl = 'https://github.com/oven-sh/bun/releases/download/' + tag + '/' + filename;
  if (!Number.isSafeInteger(size) || Number(size) < 8 * 1024 * 1024 || Number(size) > MAX_ARCHIVE_BYTES
    || !digest || asset.browser_download_url !== expectedUrl) return null;
  return { version: versionMatch[1], filename, url: expectedUrl, sha256: digest[1].toLowerCase(), size: Number(size) };
}

const runProgram: RunProgram = async (command, args, signal, timeoutMs = VERIFY_TIMEOUT_MS) => {
  signal.throwIfAborted();
  return await new Promise<ProgramResult>((resolve, reject) => {
    let child: ReturnType<typeof spawn>;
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
      finish(signal.reason instanceof Error ? signal.reason : new Error('Bun 运行时校验已取消。'));
    };
    const timer = setTimeout(() => {
      try { child.kill(); } catch { /* The process may already have exited. */ }
      finish(new Error('Bun 运行时版本校验超时。'));
    }, timeoutMs);
    signal.addEventListener('abort', abort, { once: true });
    child.stdout?.on('data', (chunk: Buffer | string) => { stdout = (stdout + String(chunk)).slice(0, 4_096); });
    child.stderr?.on('data', (chunk: Buffer | string) => { stderr = (stderr + String(chunk)).slice(0, 4_096); });
    child.once('error', (error) => finish(error));
    child.once('close', (code) => finish(undefined, code));
    if (signal.aborted) abort();
  });
};

async function readBounded(response: Response, maxBytes: number, signal: AbortSignal, onBytes?: (read: number) => void) {
  if (!response.ok) throw new Error('官方 Bun 下载返回 HTTP ' + response.status + '。');
  const declared = Number(response.headers.get('content-length'));
  if (Number.isFinite(declared) && declared > maxBytes) throw new Error('官方 Bun 下载大小超过上限。');
  if (!response.body) throw new Error('官方 Bun 下载没有返回内容。');
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      signal.throwIfAborted();
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel();
        throw new Error('官方 Bun 下载大小超过上限。');
      }
      chunks.push(value);
      onBytes?.(total);
    }
  } finally {
    reader.releaseLock();
  }
  return Buffer.concat(chunks.map((chunk) => Buffer.from(chunk)), total);
}

async function fetchRelease(options: EnsureBunToolchainOptions, fetchImpl: typeof fetch) {
  const url = options.requestedVersion
    ? BUN_RELEASE_API + '/tags/bun-v' + options.requestedVersion
    : BUN_RELEASE_API + '/latest';
  const signal = AbortSignal.any([options.signal, AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS)]);
  const response = await fetchImpl(url, {
    headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'SANMAO.AI-private-toolchain' },
    signal,
  });
  const data = await readBounded(response, MAX_METADATA_BYTES, signal);
  try { return JSON.parse(data.toString('utf8')) as unknown; }
  catch { throw new Error('官方 Bun 发布元数据不是有效 JSON。'); }
}

async function fetchArchive(asset: BunToolchainAsset, options: EnsureBunToolchainOptions, fetchImpl: typeof fetch) {
  const signal = AbortSignal.any([options.signal, AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS)]);
  const response = await fetchImpl(asset.url, { signal });
  const archive = await readBounded(response, MAX_ARCHIVE_BYTES, signal, (downloadedBytes) => {
    options.onProgress?.({ stage: 'downloading', version: asset.version, downloadedBytes, totalBytes: asset.size });
  });
  if (archive.length !== asset.size) throw new Error('Bun 压缩包大小与官方发布元数据不符。');
  const digest = createHash('sha256').update(archive).digest('hex');
  if (digest !== asset.sha256) throw new Error('Bun 压缩包 SHA-256 校验失败；未展开或安装。');
  return archive;
}

function executableName(platform: NodeJS.Platform) {
  return platform === 'win32' ? 'bun.exe' : 'bun';
}

function toolchainParent(dataDir: string, platform: NodeJS.Platform, arch: NodeJS.Architecture) {
  if (!BUN_OS[platform] || !BUN_ARCH[arch]) throw new Error('当前系统或处理器架构没有受支持的 Bun 运行时。');
  return path.join(path.resolve(dataDir), 'agent', 'toolchains', 'bun', platform + '-' + arch);
}

function normalizeForPlatform(value: string, platform: NodeJS.Platform) {
  return platform === 'win32' ? value.toLowerCase() : value;
}

/** Recheck that an installed Bun root is the expected private, non-symlinked runtime. */
export function validateBunToolchainRoot(
  rootDirectory: string,
  dataDir: string,
  platform: NodeJS.Platform = process.platform,
  arch: NodeJS.Architecture = process.arch,
) {
  try {
    const version = path.basename(path.resolve(rootDirectory));
    if (!versionParts(version)) return null;
    const expected = path.join(toolchainParent(dataDir, platform, arch), version);
    const root = path.resolve(rootDirectory);
    if (normalizeForPlatform(root, platform) !== normalizeForPlatform(expected, platform)) return null;
    const binary = path.join(root, executableName(platform));
    const rootStat = lstatSync(root);
    const binaryStat = lstatSync(binary);
    if (!rootStat.isDirectory() || rootStat.isSymbolicLink() || !binaryStat.isFile() || binaryStat.isSymbolicLink()) return null;
    if (normalizeForPlatform(realpathSync.native(root), platform) !== normalizeForPlatform(root, platform)
      || normalizeForPlatform(realpathSync.native(binary), platform) !== normalizeForPlatform(binary, platform)) return null;
    accessSync(binary, platform === 'win32' ? fsConstants.F_OK : fsConstants.X_OK);
    return { rootDirectory: root, executable: binary, version };
  } catch { return null; }
}

async function verifiedRuntime(
  rootDirectory: string,
  version: string,
  dataDir: string,
  platform: NodeJS.Platform,
  arch: NodeJS.Architecture,
  signal: AbortSignal,
  runProcess: RunProgram,
): Promise<BunToolchainResult | null> {
  const safe = validateBunToolchainRoot(rootDirectory, dataDir, platform, arch);
  if (!safe || safe.version !== version) return null;
  try {
    const result = await runProcess(safe.executable, ['--version'], signal);
    if (result.code !== 0 || result.stdout.trim() !== version) return null;
    return safe;
  } catch (error) {
    if (signal.aborted) throw error;
    return null;
  }
}

export async function findBunToolchain(options: {
  dataDir: string;
  platform?: NodeJS.Platform;
  arch?: NodeJS.Architecture;
  requestedVersion?: string;
  signal?: AbortSignal;
  runProcess?: RunProgram;
}): Promise<BunToolchainResult | null> {
  const platform = options.platform || process.platform;
  const arch = options.arch || process.arch;
  let parent: string;
  try { parent = toolchainParent(options.dataDir, platform, arch); }
  catch { return null; }
  if (options.requestedVersion && !versionParts(options.requestedVersion)) return null;
  let versions: string[];
  if (options.requestedVersion) versions = [options.requestedVersion];
  else {
    try {
      const entries = await readdir(parent, { withFileTypes: true });
      versions = entries.filter((entry) => entry.isDirectory() && versionParts(entry.name)).map((entry) => entry.name);
      versions.sort((first, second) => compareVersions(second, first));
    } catch { return null; }
  }
  const signal = options.signal || new AbortController().signal;
  const runProcess = options.runProcess || runProgram;
  for (const version of versions) {
    const found = await verifiedRuntime(path.join(parent, version), version, options.dataDir, platform, arch, signal, runProcess);
    if (found) return found;
  }
  return null;
}

async function acquireLock(
  lockPath: string,
  options: EnsureBunToolchainOptions,
  runProcess: RunProgram,
  parent: string,
  version: string,
) {
  for (;;) {
    options.signal.throwIfAborted();
    try { return await open(lockPath, 'wx', 0o600); }
    catch (error) {
      if (!error || typeof error !== 'object' || !('code' in error) || error.code !== 'EEXIST') throw error;
      const cached = await verifiedRuntime(path.join(parent, version), version, options.dataDir, options.platform || process.platform,
        options.arch || process.arch, options.signal, runProcess);
      if (cached) return null;
      try {
        const info = await stat(lockPath);
        if (Date.now() - info.mtimeMs > LOCK_STALE_MS) await rm(lockPath, { force: true });
      } catch { /* The other installer may have released the lock. */ }
      await new Promise<void>((resolve, reject) => {
        let timer: ReturnType<typeof setTimeout>;
        const abort = () => {
          clearTimeout(timer);
          options.signal.removeEventListener('abort', abort);
          reject(options.signal.reason instanceof Error ? options.signal.reason : new Error('Bun 运行时准备已取消。'));
        };
        timer = setTimeout(() => {
          options.signal.removeEventListener('abort', abort);
          resolve();
        }, LOCK_POLL_MS);
        options.signal.addEventListener('abort', abort, { once: true });
        if (options.signal.aborted) abort();
      });
    }
  }
}

export async function ensureBunToolchain(options: EnsureBunToolchainOptions): Promise<BunToolchainResult> {
  const platform = options.platform || process.platform;
  const arch = options.arch || process.arch;
  if (options.requestedVersion && !versionParts(options.requestedVersion)) throw new Error('项目固定的 Bun 版本格式无效。');
  const findOptions = {
    dataDir: options.dataDir,
    platform,
    arch,
    requestedVersion: options.requestedVersion,
    signal: options.signal,
    ...(options.runProcess ? { runProcess: options.runProcess } : {}),
  };
  const cached = await findBunToolchain(findOptions);
  if (cached) return cached;

  const fetchImpl = options.fetchImpl || fetch;
  const release = await fetchRelease(options, fetchImpl);
  const asset = selectBunToolchainAsset(release, platform, arch, options.requestedVersion);
  if (!asset) throw new Error('Bun 官方发布中没有可校验的当前平台稳定版本；未下载运行时。');
  const runProcess = options.runProcess || runProgram;
  const parent = toolchainParent(options.dataDir, platform, arch);
  const rootDirectory = path.join(parent, asset.version);
  const installed = await verifiedRuntime(rootDirectory, asset.version, options.dataDir, platform, arch, options.signal, runProcess);
  if (installed) return installed;
  await mkdir(parent, { recursive: true });
  const lockPath = path.join(parent, '.' + asset.version + '.lock');
  const lock = await acquireLock(lockPath, options, runProcess, parent, asset.version);
  if (!lock) {
    const ready = await verifiedRuntime(rootDirectory, asset.version, options.dataDir, platform, arch, options.signal, runProcess);
    if (ready) return ready;
    throw new Error('Bun 并发准备任务没有留下可核验的运行时。');
  }

  const lockController = new AbortController();
  const installSignal = AbortSignal.any([options.signal, lockController.signal]);
  const installOptions = { ...options, signal: installSignal };
  const heartbeat = setInterval(() => {
    void lock.utimes(new Date(), new Date()).catch(() => {
      lockController.abort(new Error('Bun 运行时准备锁续期失败；已停止安装以避免并发写入。'));
    });
  }, LOCK_HEARTBEAT_MS);
  const temporaryDirectory = path.join(parent, '.' + asset.version + '.tmp-' + randomUUID());
  try {
    const afterLock = await verifiedRuntime(rootDirectory, asset.version, options.dataDir, platform, arch, installSignal, runProcess);
    if (afterLock) return afterLock;
    installSignal.throwIfAborted();
    options.onProgress?.({ stage: 'downloading', version: asset.version, totalBytes: asset.size });
    const archive = await fetchArchive(asset, installOptions, fetchImpl);
    options.onProgress?.({ stage: 'extracting', version: asset.version });
    const entries = unzipSync(archive);
    const names = Object.keys(entries);
    if (names.length > 128) throw new Error('Bun 压缩包条目数量超过上限。');
    const binaryName = executableName(platform);
    const binaries = names.filter((name) => path.posix.basename(name.replaceAll('\\', '/')) === binaryName);
    if (binaries.length !== 1) throw new Error('Bun 压缩包中没有唯一的预期可执行文件。');
    const binary = entries[binaries[0]];
    if (!binary || binary.byteLength < 8 * 1024 * 1024 || binary.byteLength > MAX_EXTRACTED_BINARY_BYTES) {
      throw new Error('Bun 可执行文件大小异常；未安装运行时。');
    }
    installSignal.throwIfAborted();
    await mkdir(temporaryDirectory, { recursive: false });
    const executable = path.join(temporaryDirectory, binaryName);
    await writeFile(executable, binary, { flag: 'wx', mode: 0o700 });
    if (platform !== 'win32') await chmod(executable, 0o700);
    options.onProgress?.({ stage: 'verifying', version: asset.version });
    const verification = await runProcess(executable, ['--version'], installSignal);
    if (verification.code !== 0 || verification.stdout.trim() !== asset.version) {
      throw new Error('下载后的 Bun 版本与官方发布标签不一致；未安装运行时。');
    }
    installSignal.throwIfAborted();
    await rename(temporaryDirectory, rootDirectory);
    const ready = await verifiedRuntime(rootDirectory, asset.version, options.dataDir, platform, arch, installSignal, runProcess);
    if (!ready) throw new Error('安装后的 Bun 私有运行时未通过复核。');
    return ready;
  } finally {
    clearInterval(heartbeat);
    await rm(temporaryDirectory, { recursive: true, force: true }).catch(() => undefined);
    await lock.close().catch(() => undefined);
    await rm(lockPath, { force: true }).catch(() => undefined);
  }
}
