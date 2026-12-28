import { createHash, randomUUID } from 'node:crypto';
import { chmod, lstat, mkdir, realpath, rm, stat, utimes, writeFile } from 'node:fs/promises';
import { lstatSync, readFileSync, realpathSync } from 'node:fs';
import { spawn } from 'node:child_process';
import path from 'node:path';
import { projectProcessEnvironment } from './project-command';

const RUSTUP_ROOT = 'https://static.rust-lang.org/rustup/dist';
const MAX_CHECKSUM_BYTES = 256;
const MIN_INSTALLER_BYTES = 1_000_000;
const MAX_INSTALLER_BYTES = 64 * 1024 * 1024;
const INSTALL_TIMEOUT_MS = 2 * 60 * 60_000;
const DOWNLOAD_TIMEOUT_MS = 60 * 60_000;
const LOCK_STALE_MS = 60 * 60_000;
const LOCK_POLL_MS = 250;

export type RustToolchainAsset = { target: string; filename: string; url: string; checksumUrl: string };
export type RustToolchainProgress = { stage: 'downloading' | 'installing' | 'verifying'; channel: string; downloadedBytes?: number; totalBytes?: number };
export type RustToolchainResult = { rootDirectory: string; channel: string; version: string };
type ProgramResult = { code: number | null; stdout: string; stderr: string };
type RunProgram = (command: string, args: string[], signal: AbortSignal, timeoutMs?: number, cwd?: string, environment?: NodeJS.ProcessEnv) => Promise<ProgramResult>;

export type EnsureRustToolchainOptions = {
  signal: AbortSignal;
  channel?: string;
  components?: readonly string[];
  targets?: readonly string[];
  dataDir?: string;
  platform?: NodeJS.Platform;
  arch?: NodeJS.Architecture;
  fetchImpl?: typeof fetch;
  runProcess?: RunProgram;
  onProgress?: (progress: RustToolchainProgress) => void;
};

function rustupTarget(platform: NodeJS.Platform, arch: NodeJS.Architecture) {
  if (platform === 'win32') {
    if (arch === 'x64') return 'x86_64-pc-windows-msvc';
    if (arch === 'arm64') return 'aarch64-pc-windows-msvc';
  }
  if (platform === 'darwin' && arch === 'arm64') return 'aarch64-apple-darwin';
  if (platform === 'darwin' && arch === 'x64') return 'x86_64-apple-darwin';
  if (platform === 'linux' && (arch === 'x64' || arch === 'arm64')) {
    const report = process.report?.getReport() as { header?: { glibcVersionRuntime?: string } } | undefined;
    const libc = platform === process.platform && arch === process.arch
      ? report?.header?.glibcVersionRuntime ? 'gnu' : 'musl'
      : 'gnu';
    return `${arch === 'x64' ? 'x86_64' : 'aarch64'}-unknown-linux-${libc}`;
  }
  return undefined;
}

/** Official rustup-init archive and checksum endpoints are derived only from host constants. */
export function selectRustupAsset(platform: NodeJS.Platform, arch: NodeJS.Architecture): RustToolchainAsset | null {
  const target = rustupTarget(platform, arch);
  if (!target) return null;
  const filename = platform === 'win32' ? 'rustup-init.exe' : 'rustup-init';
  const url = `${RUSTUP_ROOT}/${target}/${filename}`;
  return { target, filename, url, checksumUrl: `${url}.sha256` };
}

function validToolchainChannel(channel: string) {
  if (/^(?:stable|beta|nightly|1\.\d{1,3}(?:\.\d{1,3})?)$/u.test(channel)) return true;
  const dated = /^(stable|beta|nightly)-(\d{4})-(\d{2})-(\d{2})$/u.exec(channel);
  if (!dated) return false;
  const date = new Date(Date.UTC(Number(dated[2]), Number(dated[3]) - 1, Number(dated[4])));
  return date.getUTCFullYear() === Number(dated[2]) && date.getUTCMonth() === Number(dated[3]) - 1 && date.getUTCDate() === Number(dated[4]);
}

const MAX_PROJECT_TOOLCHAIN_FILE_BYTES = 64 * 1024;
const ALLOWED_RUST_TARGETS = new Set([
  'x86_64-pc-windows-msvc', 'aarch64-pc-windows-msvc', 'x86_64-apple-darwin', 'aarch64-apple-darwin',
  'x86_64-unknown-linux-gnu', 'aarch64-unknown-linux-gnu', 'x86_64-unknown-linux-musl', 'aarch64-unknown-linux-musl',
  'wasm32-unknown-unknown', 'wasm32-wasip1', 'wasm32-wasip2',
]);

function parseTomlStringArray(value: string) {
  if (!/^\[\s*(?:(?:"[A-Za-z0-9._-]+"\s*,\s*)*"[A-Za-z0-9._-]+"\s*,?)?\s*\]$/u.test(value)) return undefined;
  return [...value.matchAll(/"([A-Za-z0-9._-]+)"/gu)].map((match) => match[1]);
}

function parseRustToolchainFile(directory: string): { channel: string; components: string[]; targets: string[] } | undefined {
  try {
    const tomlPath = path.join(directory, 'rust-toolchain.toml');
    const legacyPath = path.join(directory, 'rust-toolchain');
    let file: string;
    try { lstatSync(tomlPath); lstatSync(legacyPath); return undefined; }
    catch (error) {
      if (!error || typeof error !== 'object' || !('code' in error) || error.code !== 'ENOENT') return undefined;
    }
    let selectedPath: string;
    try { lstatSync(tomlPath); selectedPath = tomlPath; }
    catch (error) {
      if (!error || typeof error !== 'object' || !('code' in error) || error.code !== 'ENOENT') return undefined;
      selectedPath = legacyPath;
    }
    const metadata = lstatSync(selectedPath);
    if (!metadata.isFile() || metadata.isSymbolicLink() || metadata.size > MAX_PROJECT_TOOLCHAIN_FILE_BYTES) return undefined;
    const canonical = realpathSync.native(selectedPath);
    const relative = path.relative(realpathSync.native(directory), canonical);
    if (!relative || relative === '..' || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) return undefined;
    file = readFileSync(canonical, 'utf8').replace(/^\uFEFF/u, '');
    if (selectedPath === legacyPath) {
      const channel = file.trim();
      return validToolchainChannel(channel) ? { channel, components: [], targets: [] } : undefined;
    }
    const lines = file.split(/\r?\n/u).map((line) => line.replace(/\s+#.*$/u, '').trim()).filter(Boolean);
    if (lines.shift() !== '[toolchain]') return undefined;
    let channel = '';
    let components: string[] = [];
    let targets: string[] = [];
    const keys = new Set<string>();
    for (const line of lines) {
      const match = /^(channel|components|targets)\s*=\s*(.+)$/u.exec(line);
      if (!match || keys.has(match[1])) return undefined;
      keys.add(match[1]);
      if (match[1] === 'channel') {
        const value = /^"([^"]+)"$/u.exec(match[2])?.[1];
        if (!value) return undefined;
        channel = value;
      } else {
        const values = parseTomlStringArray(match[2]);
        if (!values) return undefined;
        if (match[1] === 'components') components = values;
        else targets = values;
      }
    }
    if (!channel || !validToolchainChannel(channel) || components.some((item) => !['clippy', 'rustfmt', 'rust-src', 'rust-analyzer'].includes(item))
      || targets.some((item) => !ALLOWED_RUST_TARGETS.has(item))) return undefined;
    return { channel, components: [...new Set(components)], targets: [...new Set(targets)] };
  } catch { return undefined; }
}

/** Expose a narrow, validated Rust toolchain manifest only for direct Rust commands. */
export function rustToolchainRequest(directory: string, command: string) {
  if (!/^(?:cargo(?:\.exe)?\s+|rustc(?:\.exe)?\s+|rustfmt(?:\.exe)?(?:\s|$)|clippy-driver(?:\.exe)?\s+)/iu.test(command)) return undefined;
  let project: string;
  try { project = realpathSync.native(directory); } catch { return undefined; }
  const manifestPresent = ['rust-toolchain.toml', 'rust-toolchain'].some((name) => {
    try { lstatSync(path.join(project, name)); return true; }
    catch (error) { return !error || typeof error !== 'object' || !('code' in error) || error.code !== 'ENOENT'; }
  });
  const declared = parseRustToolchainFile(project);
  if (manifestPresent && !declared) return undefined;
  const toolchain = declared || { channel: 'stable', components: [], targets: [] };
  if (/^cargo(?:\.exe)?\s+fmt(?:\s|$)/iu.test(command)) toolchain.components = [...new Set([...toolchain.components, 'rustfmt'])];
  if (/^cargo(?:\.exe)?\s+clippy(?:\s|$)/iu.test(command)) toolchain.components = [...new Set([...toolchain.components, 'clippy'])];
  if (/^rustfmt(?:\.exe)?\s/iu.test(command)) toolchain.components = [...new Set([...toolchain.components, 'rustfmt'])];
  if (/^clippy-driver(?:\.exe)?\s/iu.test(command)) toolchain.components = [...new Set([...toolchain.components, 'clippy'])];
  return toolchain;
}

function safeFailureCode(error: unknown) {
  if (!error || typeof error !== 'object') return 'RUST_SETUP_FAILED';
  const code = 'code' in error ? error.code : undefined;
  return typeof code === 'string' && /^[A-Z0-9_]{2,48}$/u.test(code) ? code : 'RUST_SETUP_FAILED';
}

const runProgram: RunProgram = async (command, args, signal, timeoutMs = INSTALL_TIMEOUT_MS, cwd, environment) => {
  signal.throwIfAborted();
  return await new Promise<ProgramResult>((resolve, reject) => {
    let child;
    try { child = spawn(command, args, { cwd, windowsHide: true, shell: false, stdio: ['ignore', 'pipe', 'pipe'], env: environment || projectProcessEnvironment() }); }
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
      try { child.kill(); } catch { /* The process may already be gone. */ }
      finish(signal.reason instanceof Error ? signal.reason : new Error('Rust 运行时准备已取消。'));
    };
    const timer = setTimeout(() => {
      try { child.kill(); } catch { /* Preserve the timeout result. */ }
      finish(new Error('Rust 运行时准备步骤超时。'));
    }, timeoutMs);
    child.stdout.setEncoding('utf8').on('data', (chunk: string) => { stdout = (stdout + chunk).slice(-8_000); });
    child.stderr.setEncoding('utf8').on('data', (chunk: string) => { stderr = (stderr + chunk).slice(-8_000); });
    child.once('error', (error) => finish(error instanceof Error ? error : new Error('Rust 运行时准备程序启动失败。')));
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
    if (!info.isDirectory() || info.isSymbolicLink()) throw new Error('Rust 运行时目录包含非目录或符号链接。');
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

async function fetchBounded(fetchImpl: typeof fetch, url: string, signal: AbortSignal, limit: number, label: string) {
  const response = await fetchImpl(url, { signal, redirect: 'error', cache: 'no-store', headers: { 'user-agent': 'SANMAO.AI Rust runtime setup' } });
  if (!response.ok || !response.body) throw new Error(`${label}失败（HTTP ${response.status}）。`);
  const contentLength = Number(response.headers.get('content-length') || 0);
  if (contentLength > limit) throw new Error(`${label}超过大小限制。`);
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  while (true) {
    signal.throwIfAborted();
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > limit) { await reader.cancel().catch(() => undefined); throw new Error(`${label}超过大小限制。`); }
    chunks.push(value);
  }
  return Buffer.concat(chunks.map((chunk) => Buffer.from(chunk)), size);
}

function privateEnvironment(rootDirectory: string) {
  const home = path.join(rootDirectory, 'home');
  const cargoHome = path.join(rootDirectory, 'cargo');
  const rustupHome = path.join(rootDirectory, 'rustup');
  const bin = path.join(cargoHome, 'bin');
  const base = projectProcessEnvironment();
  const environment: NodeJS.ProcessEnv = {
    ...base,
    CARGO_HOME: cargoHome,
    RUSTUP_HOME: rustupHome,
    RUSTUP_DIST_SERVER: 'https://static.rust-lang.org',
    RUSTUP_UPDATE_ROOT: 'https://static.rust-lang.org/rustup',
    RUSTUP_INIT_SKIP_PATH_CHECK: '1',
    HOME: home,
    USERPROFILE: home,
    APPDATA: path.join(home, 'AppData', 'Roaming'),
    LOCALAPPDATA: path.join(home, 'AppData', 'Local'),
    PATH: [bin, base.PATH || ''].filter(Boolean).join(path.delimiter),
  };
  return environment;
}

function executable(rootDirectory: string, name: string, platform: NodeJS.Platform) {
  const candidate = path.join(rootDirectory, 'cargo', 'bin', `${name}${platform === 'win32' ? '.exe' : ''}`);
  return candidate;
}

async function regularExecutable(file: string) {
  try { const metadata = await lstat(file); return metadata.isFile() && !metadata.isSymbolicLink(); }
  catch { return false; }
}

export async function findRustToolchainRoot(dataDirectory: string, platform: NodeJS.Platform = process.platform, arch: NodeJS.Architecture = process.arch) {
  const asset = selectRustupAsset(platform, arch);
  if (!asset) return undefined;
  try {
    const dataRoot = await realpath(dataDirectory);
    const candidate = path.join(dataRoot, 'agent', 'toolchains', 'rust', asset.target);
    const root = await realpath(candidate);
    const relative = path.relative(dataRoot, root);
    if (relative === '..' || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) return undefined;
    const metadata = await lstat(candidate);
    if (!metadata.isDirectory() || metadata.isSymbolicLink()) return undefined;
    const proxies = await Promise.all(['rustup', 'cargo', 'rustc'].map((name) => regularExecutable(executable(root, name, platform))));
    if (proxies.some((exists) => !exists)) return undefined;
    const rustupHome = path.join(root, 'rustup');
    const rustupInfo = await lstat(rustupHome);
    return rustupInfo.isDirectory() && !rustupInfo.isSymbolicLink() ? root : undefined;
  } catch { return undefined; }
}

function validateComponents(components: readonly string[] = []) {
  const allowed = new Set(['clippy', 'rustfmt', 'rust-src', 'rust-analyzer']);
  if (components.length > 8 || components.some((component) => !allowed.has(component))) throw new Error('rust-toolchain.toml 含不受支持的 Rust 组件，未自动安装。');
  return [...new Set(components)];
}

function validateTargets(targets: readonly string[] = []) {
  if (targets.length > 16 || targets.some((target) => !/^[A-Za-z0-9_]+(?:-[A-Za-z0-9_]+){2,3}$/u.test(target))) {
    throw new Error('rust-toolchain.toml 的目标列表无效，未自动安装。');
  }
  return [...new Set(targets)];
}

async function installToolchain(rootDirectory: string, asset: RustToolchainAsset, channel: string, components: readonly string[], targets: readonly string[], options: EnsureRustToolchainOptions, fetchImpl: typeof fetch, run: RunProgram) {
  await ensurePrivateDirectory(rootDirectory, ['home', 'cargo', 'rustup']);
  const rustupPath = executable(rootDirectory, 'rustup', options.platform || process.platform);
  const cargoPath = executable(rootDirectory, 'cargo', options.platform || process.platform);
  const rustcPath = executable(rootDirectory, 'rustc', options.platform || process.platform);
  const environment = privateEnvironment(rootDirectory);
  if (!await regularExecutable(rustupPath)) {
    options.onProgress?.({ stage: 'downloading', channel });
    const checksumBytes = await fetchBounded(fetchImpl, asset.checksumUrl, AbortSignal.any([options.signal, AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS)]), MAX_CHECKSUM_BYTES, '读取 Rustup SHA-256 校验值');
    const checksumText = checksumBytes.toString('utf8').trim();
    const checksum = /^([a-f\d]{64})(?:\s+\*?rustup-init(?:\.exe)?)?$/iu.exec(checksumText)?.[1]?.toLowerCase();
    if (!checksum) throw new Error('Rustup 官方 SHA-256 校验值格式无效。');
    const installerBytes = await fetchBounded(fetchImpl, asset.url, AbortSignal.any([options.signal, AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS)]), MAX_INSTALLER_BYTES, '下载 Rustup 安装程序');
    if (installerBytes.byteLength < MIN_INSTALLER_BYTES) throw new Error('Rustup 安装程序长度异常。');
    const actualHash = createHash('sha256').update(installerBytes).digest('hex');
    if (actualHash !== checksum) throw new Error('Rustup 安装程序 SHA-256 校验失败。');
    const installerPath = path.join(rootDirectory, `.rustup-init-${randomUUID()}${(options.platform || process.platform) === 'win32' ? '.exe' : ''}`);
    try {
      await writeFile(installerPath, installerBytes, { flag: 'wx', mode: 0o700 });
      if ((options.platform || process.platform) !== 'win32') await chmod(installerPath, 0o700);
      options.signal.throwIfAborted();
      options.onProgress?.({ stage: 'installing', channel });
      const initialized = await run(installerPath, ['-y', '--no-modify-path', '--profile', 'minimal', '--default-toolchain', 'none', '--default-host', asset.target], options.signal, INSTALL_TIMEOUT_MS, rootDirectory, environment);
      if (initialized.code !== 0) throw new Error(`Rustup 初始化失败：${(initialized.stderr || initialized.stdout).trim().slice(-600) || '安装程序退出码非零'}`);
    } finally { await rm(installerPath, { force: true }).catch(() => undefined); }
  }

  options.signal.throwIfAborted();
  const missingProxies = await Promise.all([rustupPath, cargoPath, rustcPath].map(async (file) => await regularExecutable(file) ? undefined : path.basename(file)));
  if (missingProxies.some(Boolean)) throw new Error(`SANMAO 私有 Rust 安装缺少工具入口：${missingProxies.filter(Boolean).join('、')}。`);
  options.onProgress?.({ stage: 'installing', channel });
  const existingToolchain = await run(rustupPath, ['run', channel, 'rustc', '--version'], options.signal, 30_000, rootDirectory, environment);
  if (existingToolchain.code !== 0) {
    const installArgs = ['toolchain', 'install', channel, '--profile', 'minimal'];
    for (const component of components) installArgs.push('--component', component);
    for (const target of targets) installArgs.push('--target', target);
    const installed = await run(rustupPath, installArgs, options.signal, INSTALL_TIMEOUT_MS, rootDirectory, environment);
    if (installed.code !== 0) throw new Error(`Rust ${channel} 工具链准备失败：${(installed.stderr || installed.stdout).trim().slice(-600) || 'rustup 退出码非零'}`);
  } else {
    if (components.length) {
      const added = await run(rustupPath, ['component', 'add', '--toolchain', channel, ...components], options.signal, INSTALL_TIMEOUT_MS, rootDirectory, environment);
      if (added.code !== 0) throw new Error(`Rust ${channel} 组件准备失败：${(added.stderr || added.stdout).trim().slice(-600) || 'rustup 退出码非零'}`);
    }
    if (targets.length) {
      const added = await run(rustupPath, ['target', 'add', '--toolchain', channel, ...targets], options.signal, INSTALL_TIMEOUT_MS, rootDirectory, environment);
      if (added.code !== 0) throw new Error(`Rust ${channel} 交叉编译目标准备失败：${(added.stderr || added.stdout).trim().slice(-600) || 'rustup 退出码非零'}`);
    }
  }

  options.signal.throwIfAborted();
  options.onProgress?.({ stage: 'verifying', channel });
  const [rustc, cargo] = await Promise.all([
    run(rustcPath, ['--version'], options.signal, 30_000, rootDirectory, environment),
    run(cargoPath, ['--version'], options.signal, 30_000, rootDirectory, environment),
  ]);
  const version = /^rustc\s+(\S+)/u.exec(rustc.stdout.trim())?.[1];
  if (rustc.code !== 0 || !version || cargo.code !== 0 || !/^cargo\s+\S+/u.test(cargo.stdout.trim())) {
    throw new Error(`Rust ${channel} 工具链核验失败：${(rustc.stderr || cargo.stderr || rustc.stdout || cargo.stdout).trim().slice(-600) || '未取得 rustc/cargo 版本回执'}`);
  }
  return { rootDirectory, channel, version };
}

/** Install a checksum-verified rustup toolchain under SANMAO's private data directory. */
export async function ensureRustToolchain(options: EnsureRustToolchainOptions): Promise<RustToolchainResult> {
  const platform = options.platform || process.platform;
  const arch = options.arch || process.arch;
  const asset = selectRustupAsset(platform, arch);
  const channel = options.channel || 'stable';
  if (!asset) throw new Error(`当前平台暂不支持自动准备 Rust 工具链（${platform}/${arch}）。`);
  if (!validToolchainChannel(channel)) throw new Error('项目 Rust 工具链版本不是受支持的固定 channel 或版本号。');
  const components = validateComponents(options.components);
  const targets = validateTargets(options.targets);
  const dataRoot = options.dataDir || path.join(/*turbopackIgnore: true*/ process.cwd(), '.data');
  const rootDirectory = await ensurePrivateDirectory(dataRoot, ['agent', 'toolchains', 'rust', asset.target]);
  const releaseLock = await acquireInstallLock(rootDirectory, options.signal);
  try {
    options.signal.throwIfAborted();
    const result = await installToolchain(rootDirectory, asset, channel, components, targets, { ...options, platform, arch }, options.fetchImpl || fetch, options.runProcess || runProgram);
    return result;
  } finally { await releaseLock(); }
}

/** Read an authorized toolchain root only after resolving it to a real private directory. */
export async function validateRustToolchainRoot(rootDirectory: string, dataDirectory: string, platform: NodeJS.Platform = process.platform) {
  try {
    const dataRoot = await realpath(dataDirectory);
    const root = await realpath(rootDirectory);
    const relative = path.relative(dataRoot, root);
    if (relative === '..' || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) return undefined;
    const info = await lstat(rootDirectory);
    if (!info.isDirectory() || info.isSymbolicLink()) return undefined;
    const proxies = await Promise.all(['rustup', 'cargo', 'rustc'].map((name) => regularExecutable(executable(root, name, platform))));
    if (proxies.some((exists) => !exists)) return undefined;
    const rustupHome = path.join(root, 'rustup');
    const rustupInfo = await lstat(rustupHome);
    if (!rustupInfo.isDirectory() || rustupInfo.isSymbolicLink()) return undefined;
    return root;
  } catch { return undefined; }
}
