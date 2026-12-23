import { createHash, randomUUID } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import { constants } from 'node:fs';
import { access, cp, copyFile, link, lstat, mkdir, readdir, realpath, rename, rm, stat, utimes } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import path from 'node:path';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { resolveLocalDataDir } from '@/lib/data-paths';
import { projectProcessEnvironment } from './project-command';

const RELEASE_URL = 'https://api.github.com/repos/astral-sh/python-build-standalone/releases/latest';
const MAX_METADATA_BYTES = 16 * 1024 * 1024;
const MIN_ARCHIVE_BYTES = 1024 * 1024;
const MAX_ARCHIVE_BYTES = 256 * 1024 * 1024;
const INSTALL_TIMEOUT_MS = 2 * 60 * 60_000;
const DOWNLOAD_TIMEOUT_MS = 60 * 60_000;
const METADATA_TIMEOUT_MS = 2 * 60_000;
const LOCK_STALE_MS = 60 * 60_000;
const LOCK_POLL_MS = 250;
const DOWNLOAD_HOSTS = new Set(['github.com', 'release-assets.githubusercontent.com']);
const TARGETS: Partial<Record<NodeJS.Platform, Partial<Record<NodeJS.Architecture, string>>>> = {
  win32: { x64: 'x86_64-pc-windows-msvc', arm64: 'aarch64-pc-windows-msvc' },
  darwin: { x64: 'x86_64-apple-darwin', arm64: 'aarch64-apple-darwin' },
};

type ProgramResult = { code: number | null; stdout: string; stderr: string };
type RunProgram = (command: string, args: string[], signal: AbortSignal, timeoutMs?: number) => Promise<ProgramResult>;
type ReleaseAsset = { name?: unknown; size?: unknown; digest?: unknown };

export type PythonToolchainAsset = { version: string; target: string; filename: string; url: string; sha256: string; size: number };
export type PythonToolchainProgress = { stage: 'downloading' | 'extracting' | 'verifying'; version: string; downloadedBytes?: number; totalBytes?: number };
export type PythonToolchainResult = { executable: string; rootDirectory: string; version: string };
export type PythonToolchainOptions = {
  signal: AbortSignal;
  requestedMinor?: string;
  dataDir?: string;
  platform?: NodeJS.Platform;
  arch?: NodeJS.Architecture;
  linuxLibc?: 'gnu' | 'musl';
  fetchImpl?: typeof fetch;
  runProcess?: RunProgram;
  onProgress?: (progress: PythonToolchainProgress) => void;
};

function versionParts(version: string) {
  const match = /^3\.(\d+)\.(\d+)$/u.exec(version);
  return match ? [3, Number(match[1]), Number(match[2])] : undefined;
}

function compareVersions(first: string, second: string) {
  const a = versionParts(first) || [];
  const b = versionParts(second) || [];
  for (let index = 0; index < 3; index += 1) if ((a[index] || 0) !== (b[index] || 0)) return (a[index] || 0) - (b[index] || 0);
  return 0;
}

function targetFor(platform: NodeJS.Platform, arch: NodeJS.Architecture, linuxLibc?: 'gnu' | 'musl') {
  if (platform === 'linux' && (arch === 'x64' || arch === 'arm64')) {
    const report = process.report?.getReport() as { header?: { glibcVersionRuntime?: string } } | undefined;
    const libc = linuxLibc || (platform === process.platform && arch === process.arch
      ? report?.header?.glibcVersionRuntime ? 'gnu' : 'musl'
      : 'gnu');
    return `${arch === 'x64' ? 'x86_64' : 'aarch64'}-unknown-linux-${libc}`;
  }
  const target = TARGETS[platform]?.[arch];
  return target;
}

export function selectPythonToolchainAsset(value: unknown, platform: NodeJS.Platform, arch: NodeJS.Architecture, requestedMinor?: string, linuxLibc?: 'gnu' | 'musl'): PythonToolchainAsset | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const release = value as { tag_name?: unknown; draft?: unknown; prerelease?: unknown; assets?: unknown };
  const tag = release.tag_name;
  const target = targetFor(platform, arch, linuxLibc);
  if (typeof tag !== 'string' || !/^\d{8}$/u.test(tag) || release.draft === true || release.prerelease === true || !target || !Array.isArray(release.assets)) return null;
  if (requestedMinor !== undefined && !/^\d{2}$/u.test(requestedMinor)) return null;

  const candidates: PythonToolchainAsset[] = [];
  for (const rawAsset of release.assets) {
    if (!rawAsset || typeof rawAsset !== 'object' || Array.isArray(rawAsset)) continue;
    const asset = rawAsset as ReleaseAsset;
    if (typeof asset.name !== 'string') continue;
    const match = /^cpython-(3\.\d+\.\d+)\+[^-]+-(.+)-install_only_stripped\.tar\.gz$/u.exec(asset.name);
    if (!match || match[2] !== target || (requestedMinor && match[1].split('.')[1] !== requestedMinor)) continue;
    const size = asset.size;
    const digest = asset.digest;
    if (!Number.isSafeInteger(size) || Number(size) < MIN_ARCHIVE_BYTES || Number(size) > MAX_ARCHIVE_BYTES) continue;
    if (typeof digest !== 'string' || !/^sha256:[a-f\d]{64}$/iu.test(digest)) continue;
    candidates.push({ version: match[1], target, filename: asset.name,
      url: `https://github.com/astral-sh/python-build-standalone/releases/download/${tag}/${encodeURIComponent(asset.name)}`,
      sha256: digest.slice('sha256:'.length).toLowerCase(), size: Number(size) });
  }
  candidates.sort((a, b) => compareVersions(b.version, a.version));
  return candidates[0] || null;
}

function safeFailureCode(error: unknown) {
  if (!error || typeof error !== 'object') return 'PYTHON_SETUP_FAILED';
  const code = 'code' in error ? error.code : undefined;
  return typeof code === 'string' && /^[A-Z0-9_]{2,48}$/u.test(code) ? code : 'PYTHON_SETUP_FAILED';
}

const runProgram: RunProgram = async (command, args, signal, timeoutMs = INSTALL_TIMEOUT_MS) => {
  signal.throwIfAborted();
  return await new Promise<ProgramResult>((resolve, reject) => {
    let child;
    try { child = spawn(command, args, { windowsHide: true, shell: false, stdio: ['ignore', 'pipe', 'pipe'], env: projectProcessEnvironment() }); }
    catch (error) { reject(error); return; }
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
      finish(signal.reason instanceof Error ? signal.reason : new Error('Python 运行时准备已取消。'));
    };
    const timer = setTimeout(() => {
      try { child.kill(); } catch { /* Preserve the timeout result. */ }
      finish(new Error('Python 运行时准备步骤超时。'));
    }, timeoutMs);
    child.stdout.setEncoding('utf8').on('data', (chunk: string) => { stdout = (stdout + chunk).slice(-8_000); });
    child.stderr.setEncoding('utf8').on('data', (chunk: string) => { stderr = (stderr + chunk).slice(-8_000); });
    child.once('error', (error) => finish(error instanceof Error ? error : new Error('Python 运行时准备程序启动失败。')));
    child.once('close', (code) => finish(undefined, code));
    signal.addEventListener('abort', abort, { once: true });
    if (signal.aborted) abort();
  });
};

async function ensurePrivateDirectory(dataRoot: string, segments: readonly string[]) {
  await mkdir(dataRoot, { recursive: true, mode: 0o700 });
  let current = await realpath(dataRoot);
  for (const segment of segments) {
    current = path.join(current, segment);
    try { await mkdir(current, { mode: 0o700 }); }
    catch (error) { if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error; }
    const info = await lstat(current);
    if (!info.isDirectory() || info.isSymbolicLink()) throw new Error('Python 运行时目录包含非目录或符号链接。');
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

async function fetchRelease(fetchImpl: typeof fetch, signal: AbortSignal) {
  const requestSignal = AbortSignal.any([signal, AbortSignal.timeout(METADATA_TIMEOUT_MS)]);
  const response = await fetchImpl(RELEASE_URL, { signal: requestSignal, redirect: 'follow', headers: {
    accept: 'application/vnd.github+json', 'x-github-api-version': '2022-11-28', 'user-agent': 'SANMAO.AI Python runtime setup',
  } });
  if (!response.ok) throw new Error(`读取 Python 稳定运行时清单失败（HTTP ${response.status}）。`);
  const contentLength = Number(response.headers.get('content-length') || 0);
  if (contentLength > MAX_METADATA_BYTES) throw new Error('Python 官方发行清单超过大小限制。');
  const text = await response.text();
  if (Buffer.byteLength(text) > MAX_METADATA_BYTES) throw new Error('Python 官方发行清单超过大小限制。');
  try { return JSON.parse(text) as unknown; }
  catch { throw new Error('Python 官方发行清单格式无效。'); }
}

async function downloadVerifiedAsset(asset: PythonToolchainAsset, target: string, options: PythonToolchainOptions, fetchImpl: typeof fetch) {
  const downloadSignal = AbortSignal.any([options.signal, AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS)]);
  const response = await fetchImpl(asset.url, { signal: downloadSignal, redirect: 'follow', headers: { 'user-agent': 'SANMAO.AI Python runtime setup' } });
  if (!response.ok || !response.body) throw new Error(`下载 Python 运行时失败（HTTP ${response.status}）。`);
  if (response.url) {
    const finalUrl = new URL(response.url);
    if (finalUrl.protocol !== 'https:' || !DOWNLOAD_HOSTS.has(finalUrl.hostname)) throw new Error('Python 官方下载重定向目标无效。');
  }
  const hash = createHash('sha256');
  let downloadedBytes = 0;
  let lastProgressAt = 0;
  const meter = new Transform({ transform(chunk: Buffer, _encoding, callback) {
    downloadedBytes += chunk.length;
    if (downloadedBytes > asset.size || downloadedBytes > MAX_ARCHIVE_BYTES) { callback(new Error('Python 运行时归档超过声明大小。')); return; }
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
    try { while (true) { const item = await reader.read(); if (item.done) return; yield item.value; } }
    finally { reader.releaseLock(); }
  })());
  await pipeline(source, meter, createWriteStream(target, { flags: 'wx' }), { signal: downloadSignal });
  if (downloadedBytes !== asset.size || hash.digest('hex') !== asset.sha256) throw new Error('Python 运行时归档的大小或 SHA-256 校验失败。');
}

function pythonExecutableCandidates(root: string, platform: NodeJS.Platform, version: string) {
  const minor = version.split('.').slice(0, 2).join('.');
  return platform === 'win32'
    ? [path.join(root, 'python.exe'), path.join(root, 'bin', 'python.exe')]
    : [path.join(root, 'bin', `python${minor}`), path.join(root, 'bin', 'python3'), path.join(root, 'bin', 'python')];
}

async function pythonExecutable(root: string, platform: NodeJS.Platform, version: string) {
  for (const executable of pythonExecutableCandidates(root, platform, version)) {
    try {
      const metadata = await lstat(executable);
      if (!metadata.isFile() || metadata.isSymbolicLink()) continue;
      await access(executable, platform === 'win32' ? constants.F_OK : constants.X_OK);
      return executable;
    } catch { /* Try the next known standalone layout. */ }
  }
  return null;
}

async function addAlias(source: string, alias: string) {
  try { await lstat(alias); return; }
  catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
  try { await link(source, alias); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'EEXIST') return;
    await copyFile(source, alias, constants.COPYFILE_EXCL);
  }
}

async function ensureCommandAliases(root: string, executable: string, platform: NodeJS.Platform, version: string) {
  const minor = version.split('.').slice(0, 2).join('.');
  if (platform === 'win32') {
    await addAlias(executable, path.join(root, 'python3.exe'));
    await addAlias(executable, path.join(root, `python${minor}.exe`));
    return;
  }
  const bin = path.dirname(executable);
  await addAlias(executable, path.join(bin, 'python'));
  await addAlias(executable, path.join(bin, 'python3'));
}

async function verifiedPythonToolchain(directory: string, version: string, platform: NodeJS.Platform, run: RunProgram, signal: AbortSignal) {
  const info = await lstat(directory).catch(() => null);
  if (!info?.isDirectory() || info.isSymbolicLink() || !versionParts(version)) return null;
  const executable = await pythonExecutable(directory, platform, version);
  if (!executable) return null;
  const probe = await run(executable, ['--version'], signal, 15_000).catch(() => null);
  if (probe?.code !== 0 || !new RegExp(`\\bPython ${version.replaceAll('.', '\\.')}\\b`, 'u').test(`${probe.stdout}\n${probe.stderr}`)) return null;
  return { executable, rootDirectory: directory, version };
}

type HostPythonRuntime = { executable: string; rootDirectory: string; version: string };

function pythonProbeScript() {
  return "import sys; print(sys.executable); print(f'{sys.version_info.major}.{sys.version_info.minor}.{sys.version_info.micro}')";
}

function hostPythonRoot(executable: string, platform: NodeJS.Platform) {
  const resolved = path.resolve(executable.trim());
  const lower = resolved.toLowerCase();
  if (!resolved || lower.includes(path.sep + 'windowsapps' + path.sep)) return null;
  const root = platform === 'win32' ? path.dirname(resolved) : path.dirname(path.dirname(resolved));
  if (!root || root === path.parse(root).root) return null;
  return { executable: resolved, rootDirectory: root };
}

async function discoverHostPython(platform: NodeJS.Platform, requestedMinor: string | undefined, signal: AbortSignal, run: RunProgram): Promise<HostPythonRuntime | null> {
  const commands = platform === 'win32' ? ['py', 'python'] : ['python3', 'python'];
  for (const command of commands) {
    const result = await run(command, ['-c', pythonProbeScript()], signal, 15_000).catch(() => null);
    if (!result || result.code !== 0) continue;
    const probeOutput = result.stdout.replace(/(?:\/r\/n|\\\\r\\\\n)/gu, '\n');
    const lines = probeOutput.split(/\r?\n/u).map((line) => line.trim()).filter(Boolean);
    const executable = lines[0];
    const version = lines[1];
    if (!executable || !versionParts(version)) continue;
    if (requestedMinor && version.split('.')[1] !== requestedMinor) continue;
    const location = hostPythonRoot(executable, platform);
    if (!location) continue;
    const metadata = await lstat(location.executable).catch(() => null);
    if (!metadata?.isFile() || metadata.isSymbolicLink()) continue;
    return { ...location, version };
  }
  return null;
}

async function adoptHostPythonRuntime(host: HostPythonRuntime, installTarget: string, staging: string, platform: NodeJS.Platform, signal: AbortSignal, run: RunProgram, onProgress: PythonToolchainOptions['onProgress']) {
  const extractedRoot = path.join(staging, 'python');
  await mkdir(staging, { recursive: true, mode: 0o700 });
  onProgress?.({ stage: 'extracting', version: host.version });
  await cp(host.rootDirectory, extractedRoot, { recursive: true, force: false, errorOnExist: true });
  signal.throwIfAborted();
  const stagedExecutable = await pythonExecutable(extractedRoot, platform, host.version);
  if (!stagedExecutable) throw new Error('本机 Python 运行时复制后没有找到可执行文件。');
  await ensureCommandAliases(extractedRoot, stagedExecutable, platform, host.version);
  onProgress?.({ stage: 'verifying', version: host.version });
  if (!await verifiedPythonToolchain(extractedRoot, host.version, platform, run, signal)) throw new Error('本机 Python 运行时复制后未通过启动核验。');
  await rm(installTarget, { recursive: true, force: true });
  await rename(extractedRoot, installTarget);
  const installed = await verifiedPythonToolchain(installTarget, host.version, platform, run, signal);
  if (!installed) throw new Error('本机 Python 运行时安装后无法启动。');
  return installed;
}
async function extractArchive(archivePath: string, destination: string, signal: AbortSignal, run: RunProgram) {
  await mkdir(destination, { recursive: true, mode: 0o700 });
  const result = await run('tar', ['-xzf', archivePath, '-C', destination], signal, INSTALL_TIMEOUT_MS);
  if (result.code !== 0) throw new Error(`Python 运行时归档展开失败（${safeFailureCode({ code: result.code === null ? 'ARCHIVE_EXTRACT_FAILED' : `EXIT_${result.code}` })}）。`);
}

async function existingRoot(dataDir: string, target: string) {
  try {
    const dataRoot = await realpath(dataDir);
    const root = path.join(dataRoot, 'agent', 'toolchains', 'python', target);
    const info = await lstat(root);
    const canonical = await realpath(root);
    const relative = path.relative(dataRoot, canonical);
    if (!info.isDirectory() || info.isSymbolicLink() || relative === '..' || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) return null;
    return { dataRoot, root: canonical };
  } catch { return null; }
}

export async function findPythonToolchain(options: Omit<PythonToolchainOptions, 'fetchImpl' | 'onProgress'>) {
  const platform = options.platform || process.platform;
  const arch = options.arch || process.arch;
  const target = targetFor(platform, arch, options.linuxLibc);
  if (!target) return null;
  const directory = await existingRoot(options.dataDir || resolveLocalDataDir(), target);
  if (!directory) return null;
  const entries = await readdir(directory.root, { withFileTypes: true });
  const versions = entries.filter((entry) => entry.isDirectory() && !entry.isSymbolicLink() && versionParts(entry.name)
    && (!options.requestedMinor || entry.name.split('.')[1] === options.requestedMinor))
    .map((entry) => entry.name).sort((a, b) => compareVersions(b, a));
  for (const version of versions) {
    const installed = await verifiedPythonToolchain(path.join(directory.root, version), version, platform, options.runProcess || runProgram, options.signal);
    if (installed) return installed;
  }
  return null;
}

/** Install only a stable, SHA-256 verified standalone Python build in SANMAO's private data directory. */
export async function ensurePythonToolchain(options: PythonToolchainOptions): Promise<PythonToolchainResult> {
  const platform = options.platform || process.platform;
  const arch = options.arch || process.arch;
  const target = targetFor(platform, arch, options.linuxLibc);
  if (!target) throw new Error('Python 私有运行时不支持当前系统与架构。');
  const root = await ensurePrivateDirectory(options.dataDir || resolveLocalDataDir(), ['agent', 'toolchains', 'python', target]);
  const run = options.runProcess || runProgram;
  const releaseLock = await acquireInstallLock(root, options.signal);
  try {
    const installedEntries = await readdir(root, { withFileTypes: true });
    const installedVersions = installedEntries.filter((entry) => entry.isDirectory() && !entry.isSymbolicLink() && versionParts(entry.name)
      && (!options.requestedMinor || entry.name.split('.')[1] === options.requestedMinor))
      .map((entry) => entry.name).sort((a, b) => compareVersions(b, a));
    for (const version of installedVersions) {
      const installed = await verifiedPythonToolchain(path.join(root, version), version, platform, run, options.signal);
      if (installed) return installed;
    }

    const fetchImpl = options.fetchImpl || fetch;
    {
      const host = await discoverHostPython(platform, options.requestedMinor, options.signal, run);
      if (host) {
        const staging = path.join(root, '.setup-' + randomUUID());
        try {
          const installed = await adoptHostPythonRuntime(host, path.join(root, host.version), staging, platform, options.signal, run, options.onProgress);
          return installed;
        } catch {
          await rm(staging, { recursive: true, force: true, maxRetries: 2 }).catch(() => undefined);
        }
      }
    }
    const release = await fetchRelease(fetchImpl, options.signal);
    const asset = selectPythonToolchainAsset(release, platform, arch, options.requestedMinor, options.linuxLibc);
    if (!asset) throw new Error('Python 稳定运行时清单中没有当前系统、架构和项目版本要求对应的校验包。');
    const installTarget = path.join(root, asset.version);
    const cached = await verifiedPythonToolchain(installTarget, asset.version, platform, run, options.signal);
    if (cached) return cached;

    const staging = path.join(root, `.setup-${randomUUID()}`);
    const archivePath = path.join(staging, asset.filename);
    const extracted = path.join(staging, 'extracted');
    await mkdir(staging, { mode: 0o700 });
    try {
      options.signal.throwIfAborted();
      await downloadVerifiedAsset(asset, archivePath, options, fetchImpl);
      options.signal.throwIfAborted();
      options.onProgress?.({ stage: 'extracting', version: asset.version });
      await extractArchive(archivePath, extracted, options.signal, run);
      options.signal.throwIfAborted();
      const extractedRoot = path.join(extracted, 'python');
      const stagedExecutable = await pythonExecutable(extractedRoot, platform, asset.version);
      if (!stagedExecutable) throw new Error('Python 运行时归档中没有预期的可执行文件。');
      await ensureCommandAliases(extractedRoot, stagedExecutable, platform, asset.version);
      options.onProgress?.({ stage: 'verifying', version: asset.version });
      if (!await verifiedPythonToolchain(extractedRoot, asset.version, platform, run, options.signal)) throw new Error('Python 运行时安装后未通过版本启动核验。');
      await rm(installTarget, { recursive: true, force: true });
      await rename(extractedRoot, installTarget);
      const installed = await verifiedPythonToolchain(installTarget, asset.version, platform, run, options.signal);
      if (!installed) throw new Error('Python 运行时原子安装后无法启动。');
      return installed;
    } finally { await rm(staging, { recursive: true, force: true, maxRetries: 2 }).catch(() => undefined); }
  } finally { await releaseLock(); }
}
