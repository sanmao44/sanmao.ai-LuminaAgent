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

const RELEASE_INFO_URL = 'https://api.adoptium.net/v3/info/available_releases';
const ASSET_URL = 'https://api.adoptium.net/v3/assets/latest/';
const MAX_METADATA_BYTES = 8 * 1024 * 1024;
const MIN_ARCHIVE_BYTES = 8 * 1024 * 1024;
const MAX_ARCHIVE_BYTES = 700 * 1024 * 1024;
const INSTALL_TIMEOUT_MS = 2 * 60 * 60_000;
const DOWNLOAD_TIMEOUT_MS = 60 * 60_000;
const METADATA_TIMEOUT_MS = 2 * 60_000;
const LOCK_STALE_MS = 60 * 60_000;
const LOCK_POLL_MS = 250;
const DOWNLOAD_HOSTS = new Set(['github.com', 'release-assets.githubusercontent.com', 'objects.githubusercontent.com']);
const OS_NAMES: Partial<Record<NodeJS.Platform, string>> = { win32: 'windows', darwin: 'mac', linux: 'linux' };
const ARCH_NAMES: Partial<Record<NodeJS.Architecture, string>> = { x64: 'x64', arm64: 'aarch64' };

type ProgramResult = { code: number | null; stdout: string; stderr: string };
type RunProgram = (command: string, args: string[], signal: AbortSignal, timeoutMs?: number) => Promise<ProgramResult>;
type JavaPackage = { name?: unknown; size?: unknown; checksum?: unknown; link?: unknown };
type JavaRelease = { vendor?: unknown; version?: { major?: unknown; openjdk_version?: unknown; semver?: unknown }; binary?: { architecture?: unknown; os?: unknown; image_type?: unknown; project?: unknown; jvm_impl?: unknown; heap_size?: unknown; package?: JavaPackage } };

export type JavaToolchainAsset = { featureVersion: string; version: string; os: string; architecture: string; filename: string; url: string; sha256: string; size: number; archive: 'zip' | 'tar.gz' };
export type JavaToolchainProgress = { stage: 'downloading' | 'extracting' | 'verifying'; version: string; downloadedBytes?: number; totalBytes?: number };
export type JavaToolchainResult = { executable: string; rootDirectory: string; version: string; featureVersion: string };
export type EnsureJavaToolchainOptions = { signal: AbortSignal; requestedFeatureVersion?: string; dataDir?: string; platform?: NodeJS.Platform; arch?: NodeJS.Architecture; fetchImpl?: typeof fetch; runProcess?: RunProgram; onProgress?: (progress: JavaToolchainProgress) => void };

function targetFor(platform: NodeJS.Platform, arch: NodeJS.Architecture) {
  const osName = OS_NAMES[platform];
  const architecture = ARCH_NAMES[arch];
  return osName && architecture ? { os: osName, architecture, key: osName + '-' + architecture } : null;
}
function safeVersion(value: unknown) { return typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9.+_-]{0,79}$/u.test(value) ? value : undefined; }

export function selectJavaToolchainAsset(value: unknown, platform: NodeJS.Platform, arch: NodeJS.Architecture, requestedFeatureVersion?: string): JavaToolchainAsset | null {
  const target = targetFor(platform, arch);
  if (!target || (requestedFeatureVersion !== undefined && !/^\d{1,3}$/u.test(requestedFeatureVersion))) return null;
  for (const raw of Array.isArray(value) ? value : [value]) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) continue;
    const release = raw as JavaRelease;
    const binary = release.binary, pkg = binary?.package, major = release.version?.major;
    const version = safeVersion(release.version?.openjdk_version) || safeVersion(release.version?.semver);
    if (release.vendor !== 'eclipse' || !binary || binary.project !== 'jdk' || binary.image_type !== 'jdk'
      || binary.jvm_impl !== 'hotspot' || binary.heap_size !== 'normal' || binary.os !== target.os || binary.architecture !== target.architecture
      || !Number.isSafeInteger(major) || Number(major) < 1
      || (requestedFeatureVersion !== undefined && String(major) !== requestedFeatureVersion)
      || !version || !pkg || typeof pkg.name !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._+-]{0,180}\.(?:zip|tar\.gz)$/u.test(pkg.name)
      || !Number.isSafeInteger(pkg.size) || Number(pkg.size) < MIN_ARCHIVE_BYTES || Number(pkg.size) > MAX_ARCHIVE_BYTES
      || typeof pkg.checksum !== 'string' || !/^[a-f\d]{64}$/iu.test(pkg.checksum) || typeof pkg.link !== 'string') continue;
    let url: URL;
    try { url = new URL(pkg.link); } catch { continue; }
    const archive = target.os === 'windows' ? 'zip' : 'tar.gz';
    if (url.protocol !== 'https:' || !DOWNLOAD_HOSTS.has(url.hostname)
      || !url.pathname.startsWith('/adoptium/temurin' + major + '-binaries/releases/download/')
      || !pkg.name.toLowerCase().endsWith('.' + archive)) continue;
    return { featureVersion: String(major), version, os: target.os, architecture: target.architecture,
      filename: pkg.name, url: url.toString(), sha256: pkg.checksum.toLowerCase(), size: Number(pkg.size), archive };
  }
  return null;
}

const runProgram: RunProgram = async (command, args, signal, timeoutMs = INSTALL_TIMEOUT_MS) => {
  signal.throwIfAborted();
  return await new Promise<ProgramResult>((resolve, reject) => {
    let child;
    try { child = spawn(command, args, { windowsHide: true, shell: false, stdio: ['ignore', 'pipe', 'pipe'], env: projectProcessEnvironment() }); }
    catch (error) { reject(error); return; }
    let stdout = '', stderr = '', settled = false;
    const finish = (error?: Error, code: number | null = null) => {
      if (settled) return;
      settled = true; clearTimeout(timer); signal.removeEventListener('abort', abort);
      if (error) reject(error); else resolve({ code, stdout, stderr });
    };
    const abort = () => { try { child.kill(); } catch { /* The process may already have exited. */ } finish(signal.reason instanceof Error ? signal.reason : new Error('Java 工具链准备已取消。')); };
    const timer = setTimeout(() => { try { child.kill(); } catch { /* Preserve the timeout result. */ } finish(new Error('Java 工具链准备步骤超时。')); }, timeoutMs);
    child.stdout.setEncoding('utf8').on('data', (chunk: string) => { stdout = (stdout + chunk).slice(-8_000); });
    child.stderr.setEncoding('utf8').on('data', (chunk: string) => { stderr = (stderr + chunk).slice(-8_000); });
    child.once('error', (error) => finish(error instanceof Error ? error : new Error('Java 工具链准备程序启动失败。')));
    child.once('close', (code) => finish(undefined, code));
    signal.addEventListener('abort', abort, { once: true }); if (signal.aborted) abort();
  });
};

async function privateDirectory(dataDir: string, segments: readonly string[]) {
  await mkdir(dataDir, { recursive: true, mode: 0o700 });
  let current = await realpath(dataDir);
  for (const segment of segments) {
    current = path.join(current, segment);
    try { await mkdir(current, { mode: 0o700 }); } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error; }
    const info = await lstat(current);
    if (!info.isDirectory() || info.isSymbolicLink()) throw new Error('Java 工具链目录包含非目录或符号链接。');
  }
  return current;
}

async function lockDirectory(root: string, signal: AbortSignal) {
  const lock = path.join(root, '.setup.lock');
  while (true) {
    signal.throwIfAborted();
    try { await mkdir(lock); break; } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
      const info = await stat(lock).catch(() => null);
      if (!info) continue;
      if (Date.now() - info.mtimeMs > LOCK_STALE_MS) await rm(lock, { recursive: true, force: true }).catch(() => undefined);
      else await new Promise((resolve) => setTimeout(resolve, LOCK_POLL_MS));
    }
  }
  const heartbeat = setInterval(() => { const now = new Date(); void utimes(lock, now, now).catch(() => undefined); }, 15_000);
  return async () => { clearInterval(heartbeat); await rm(lock, { recursive: true, force: true }).catch(() => undefined); };
}

async function fetchJson(url: string, signal: AbortSignal, fetchImpl: typeof fetch) {
  const response = await fetchImpl(url, { signal: AbortSignal.any([signal, AbortSignal.timeout(METADATA_TIMEOUT_MS)]), redirect: 'follow', headers: { accept: 'application/json', 'user-agent': 'SANMAO.AI Java runtime setup' } });
  if (!response.ok || response.url && new URL(response.url).origin !== 'https://api.adoptium.net') throw new Error('读取 Eclipse Adoptium Java 发行清单失败（HTTP ' + response.status + '）。');
  if (Number(response.headers.get('content-length') || 0) > MAX_METADATA_BYTES) throw new Error('Java 官方发行清单超过大小限制。');
  const text = await response.text();
  if (Buffer.byteLength(text) > MAX_METADATA_BYTES) throw new Error('Java 官方发行清单超过大小限制。');
  try { return JSON.parse(text) as unknown; } catch { throw new Error('Java 官方发行清单格式无效。'); }
}

async function featureVersion(signal: AbortSignal, fetchImpl: typeof fetch, requested?: string) {
  const info = await fetchJson(RELEASE_INFO_URL, signal, fetchImpl) as { most_recent_lts?: unknown; available_lts_releases?: unknown };
  const lts = Array.isArray(info.available_lts_releases) ? info.available_lts_releases.filter((item): item is number => Number.isSafeInteger(item) && Number(item) > 0) : [];
  const selected = requested === undefined ? info.most_recent_lts : Number(requested);
  if (!Number.isSafeInteger(selected) || Number(selected) < 1 || Number(selected) > 999
    || (requested === undefined && !lts.includes(Number(selected)))) {
    throw new Error('Eclipse Adoptium 没有提供可用的 Java LTS 版本；没有安装其他版本。');
  }
  return String(selected);
}

async function download(asset: JavaToolchainAsset, destination: string, options: EnsureJavaToolchainOptions, fetchImpl: typeof fetch) {
  const signal = AbortSignal.any([options.signal, AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS)]);
  const response = await fetchImpl(asset.url, { signal, redirect: 'follow', headers: { 'user-agent': 'SANMAO.AI Java runtime setup' } });
  if (!response.ok || !response.body) throw new Error('下载 Java 工具链失败（HTTP ' + response.status + '）。');
  if (response.url) {
    const finalUrl = new URL(response.url);
    if (finalUrl.protocol !== 'https:' || !DOWNLOAD_HOSTS.has(finalUrl.hostname)) throw new Error('Java 官方下载重定向目标无效。');
  }
  const hash = createHash('sha256'); let size = 0, lastProgress = 0;
  const meter = new Transform({ transform(chunk: Buffer, _encoding, callback) {
    size += chunk.length;
    if (size > asset.size || size > MAX_ARCHIVE_BYTES) return callback(new Error('Java 工具链归档超过声明大小。'));
    hash.update(chunk);
    if (Date.now() - lastProgress >= 1_000 || size === asset.size) { lastProgress = Date.now(); options.onProgress?.({ stage: 'downloading', version: asset.version, downloadedBytes: size, totalBytes: asset.size }); }
    callback(null, chunk);
  } });
  const source = Readable.from((async function* () { const reader = response.body!.getReader(); try { while (true) { const item = await reader.read(); if (item.done) return; yield item.value; } } finally { reader.releaseLock(); } })());
  await pipeline(source, meter, createWriteStream(destination, { flags: 'wx' }), { signal });
  if (size !== asset.size || hash.digest('hex') !== asset.sha256) throw new Error('Java 工具链归档的大小或 SHA-256 校验失败。');
}

async function javaHome(root: string, platform: NodeJS.Platform) {
  const filename = platform === 'win32' ? 'java.exe' : 'java';
  const homes = [root, path.join(root, 'Contents', 'Home')];
  for (const entry of await readdir(root, { withFileTypes: true }).catch(() => [])) if (entry.isDirectory() && !entry.isSymbolicLink()) {
    homes.push(path.join(root, entry.name), path.join(root, entry.name, 'Contents', 'Home'));
  }
  for (const home of homes) {
    const bin = path.join(home, 'bin'), executable = path.join(bin, filename);
    try {
      const [homeInfo, binInfo, executableInfo] = await Promise.all([lstat(home), lstat(bin), lstat(executable)]);
      if (!homeInfo.isDirectory() || homeInfo.isSymbolicLink() || !binInfo.isDirectory() || binInfo.isSymbolicLink() || !executableInfo.isFile() || executableInfo.isSymbolicLink()) continue;
      await access(executable, platform === 'win32' ? constants.F_OK : constants.X_OK);
      return { home, bin, executable };
    } catch { /* Try another known JDK archive layout. */ }
  }
  return null;
}

function observedFeatureVersion(text: string) {
  const legacy = /\bversion\s+"1\.(\d{1,2})\./iu.exec(text);
  if (legacy) return String(Number(legacy[1]));
  const match = /\bversion\s+"?(\d{1,3})(?:\.\d+)?/iu.exec(text) || /\bopenjdk\s+(\d{1,3})(?:\.\d+)?/iu.exec(text);
  return match ? String(Number(match[1])) : undefined;
}

async function verify(home: string, version: string, major: string, platform: NodeJS.Platform, run: RunProgram, signal: AbortSignal): Promise<JavaToolchainResult | null> {
  const info = await lstat(home).catch(() => null);
  if (!info?.isDirectory() || info.isSymbolicLink()) return null;
  const paths = await javaHome(home, platform);
  if (!paths || paths.home !== home) return null;
  const result = await run(paths.executable, ['-version'], signal, 20_000).catch(() => null);
  if (result?.code !== 0 || observedFeatureVersion((result.stdout || '') + '\n' + (result.stderr || '')) !== major) return null;
  return { executable: paths.executable, rootDirectory: home, version, featureVersion: major };
}

function installRoot(dataDir: string, platform: NodeJS.Platform, arch: NodeJS.Architecture) {
  const target = targetFor(platform, arch);
  return target ? path.join(dataDir, 'agent', 'toolchains', 'java', target.key) : null;
}

export async function findJavaToolchain(options: Omit<EnsureJavaToolchainOptions, 'onProgress' | 'fetchImpl' | 'signal'> & { signal?: AbortSignal } = {}): Promise<JavaToolchainResult | null> {
  const platform = options.platform || process.platform, arch = options.arch || process.arch;
  const root = installRoot(options.dataDir || resolveLocalDataDir(), platform, arch);
  if (!root) return null;
  const entries = await readdir(root, { withFileTypes: true }).catch(() => []);
  const candidates = entries.filter((entry) => entry.isDirectory() && !entry.isSymbolicLink()).map((entry) => entry.name)
    .flatMap((name) => { const match = /^(\d{1,3})-(.{1,80})$/u.exec(name); return match && (options.requestedFeatureVersion === undefined || match[1] === options.requestedFeatureVersion) ? [{ major: match[1], version: match[2], home: path.join(root, name) }] : []; })
    .sort((a, b) => Number(b.major) - Number(a.major) || b.version.localeCompare(a.version, undefined, { numeric: true }));
  const run = options.runProcess || runProgram, signal = options.signal || new AbortController().signal;
  for (const item of candidates) { const found = await verify(item.home, item.version, item.major, platform, run, signal); if (found) return found; }
  return null;
}

export async function ensureJavaToolchain(options: EnsureJavaToolchainOptions): Promise<JavaToolchainResult> {
  const platform = options.platform || process.platform, arch = options.arch || process.arch;
  const target = targetFor(platform, arch);
  if (!target) throw new Error('当前操作系统或 CPU 架构没有受支持的 Java 自动安装包。');
  if (options.requestedFeatureVersion !== undefined && !/^\d{1,3}$/u.test(options.requestedFeatureVersion)) throw new Error('项目固定的 Java 主版本格式无效。');
  const dataDir = options.dataDir || resolveLocalDataDir(), fetchImpl = options.fetchImpl || fetch, run = options.runProcess || runProgram;
  const root = await privateDirectory(dataDir, ['agent', 'toolchains', 'java', target.key]);
  const cachedRuntime = await findJavaToolchain({ signal: options.signal, dataDir, platform, arch, runProcess: run,
    ...(options.requestedFeatureVersion ? { requestedFeatureVersion: options.requestedFeatureVersion } : {}) });
  if (cachedRuntime) return cachedRuntime;
  const major = await featureVersion(options.signal, fetchImpl, options.requestedFeatureVersion);
  const assetUrl = ASSET_URL + major + '/hotspot?architecture=' + encodeURIComponent(target.architecture)
    + '&heap_size=normal&image_type=jdk&jvm_impl=hotspot&os=' + encodeURIComponent(target.os) + '&vendor=eclipse';
  const asset = selectJavaToolchainAsset(await fetchJson(assetUrl, options.signal, fetchImpl), platform, arch, major);
  if (!asset) throw new Error('Eclipse Adoptium 未发布可校验的 Java ' + major + ' 安装包。');
  const destination = path.join(root, major + '-' + asset.version);
  const cached = await verify(destination, asset.version, major, platform, run, options.signal);
  if (cached) return cached;
  if (await lstat(destination).catch(() => null)) throw new Error('缓存的 Java 安装目录无效；为保留原始文件，本轮没有覆盖它。');
  const unlock = await lockDirectory(root, options.signal);
  const temporary = path.join(root, '.install-' + randomUUID());
  try {
    const afterLock = await verify(destination, asset.version, major, platform, run, options.signal);
    if (afterLock) return afterLock;
    if (await lstat(destination).catch(() => null)) throw new Error('并行安装留下的 Java 目录未通过核验；没有覆盖现有内容。');
    await mkdir(temporary, { mode: 0o700 });
    const archive = path.join(temporary, asset.filename), extraction = path.join(temporary, 'extract');
    await mkdir(extraction, { mode: 0o700 });
    await download(asset, archive, options, fetchImpl);
    options.onProgress?.({ stage: 'extracting', version: asset.version });
    const extracted = await run('tar', ['-xf', archive, '-C', extraction], options.signal, INSTALL_TIMEOUT_MS);
    if (extracted.code !== 0) throw new Error('Java 官方归档展开失败：' + (extracted.stderr || extracted.stdout).slice(-1_000));
    let sourceHome: string | undefined;
    for (const candidate of [extraction, path.join(extraction, 'Contents', 'Home'), ...(await readdir(extraction, { withFileTypes: true })).filter((item) => item.isDirectory() && !item.isSymbolicLink()).map((item) => path.join(extraction, item.name))]) {
      const paths = await javaHome(candidate, platform);
      if (paths) { sourceHome = paths.home; break; }
    }
    if (!sourceHome) throw new Error('Java 归档中没有可核验的 JDK 可执行文件。');
    const stagedHome = path.join(temporary, 'verified-home');
    await rename(sourceHome, stagedHome);
    await rename(stagedHome, destination);
    options.onProgress?.({ stage: 'verifying', version: asset.version });
    const verified = await verify(destination, asset.version, major, platform, run, options.signal);
    if (!verified) { await rm(destination, { recursive: true, force: true }); throw new Error('Java 安装完成后版本核验失败；该安装已清理。'); }
    return verified;
  } finally { await unlock(); await rm(temporary, { recursive: true, force: true }).catch(() => undefined); }
}
