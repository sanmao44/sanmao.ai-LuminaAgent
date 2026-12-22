import { accessSync, constants as fsConstants, lstatSync, mkdirSync, mkdtempSync, realpathSync, rmSync, statSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { StringDecoder } from 'node:string_decoder';
import { writeFileSync } from 'node:fs';
import { agentCommandTimeoutMs, type AgentCommandStep, type AgentCommandStepListener } from '@/packages/contracts/local-command';
import { resolveLocalDataDir } from '@/lib/data-paths';
import { isFixedBunDependencyRestoreCommand, isFixedCargoDependencyRestoreCommand, isFixedDotnetDependencyRestoreCommand, isFixedPnpmDependencyRestoreCommand, isFixedYarnDependencyRestoreCommand, PROJECT_NPM_DEPENDENCY_RESTORE_COMMAND, PROJECT_PYTHON_DEPENDENCY_DIRECTORY, PROJECT_PYTHON_PIP_RESTORE_OPTIONS, type AgentProjectTerminalSupervisorSpawnRequest, type AgentProjectTerminalJobOutputChannel, type AgentProjectTerminalOutputListener, type AgentProjectTerminalRequest } from '@/packages/contracts/project-terminal';
import { trustedDotnetProject } from './project-terminal-dotnet';
import { validateRustToolchainRoot } from './rust-toolchain-runtime';
import { validateBunToolchainRoot } from './bun-toolchain-runtime';
import { projectProcessEnvironment } from './project-command';
import { spawnProjectTerminalSupervisorProcess } from './project-terminal-supervisor-client';
import { canonicalProjectTerminalDirectory as localDirectory, nonSymlinkProjectTerminalDirectory as localNonSymlinkDirectory, projectTerminalEnvironment as safeEnvironment, projectTerminalPathInside as isInside, projectTerminalPathsOverlap as overlaps, projectTerminalReadonlyPaths as toolReadPaths } from './project-terminal-sandbox-policy';

const OUTPUT_LIMIT_BYTES = 64 * 1024;
type MxcSdk = typeof import('@microsoft/mxc-sdk/v1');
type MxcRuntime = Pick<MxcSdk, 'probe' | 'spawn' | 'policy'>;
type MxcProcess = Awaited<ReturnType<MxcRuntime['spawn']>>;
type SandboxProcessHandle = Pick<MxcProcess, 'standardOutput' | 'standardError' | 'warnings' | 'wait' | 'kill' | 'dispose'>;
export type ProjectTerminalSandboxStep = AgentCommandStep & { started: boolean };
export type ProjectTerminalSandboxRequest = AgentProjectTerminalRequest & {
  /** Set only by the infrastructure adapter after validating an ecosystem-specific locked restore. */
  networkProfile?: 'npm-registry' | 'pnpm-registry' | 'yarn-registry' | 'bun-registry' | 'python-pypi' | 'go-proxy' | 'cargo-crates' | 'nuget-official';
  /** Private per-project module cache supplied by the infrastructure adapter; never model-controlled. */
  goModuleCacheDirectory?: string;
  /** Verified Go installation under the SANMAO data directory; never model-controlled. */
  goToolchainRootDirectory?: string;
  /** Private per-project Cargo home under the SANMAO data directory; never model-controlled. */
  cargoCacheDirectory?: string;
  /** Private per-project NuGet package cache under the SANMAO data directory; never model-controlled. */
  dotnetPackageCacheDirectory?: string;
  /** Verified SDK installed in SANMAO's private data directory; never model-controlled. */
  dotnetToolchainRootDirectory?: string;
  /** Verified Python runtime installed in SANMAO's private data directory; never model-controlled. */
  pythonToolchainRootDirectory?: string;
  /** Verified Rustup/Cargo installation under SANMAO's private data directory; never model-controlled. */
  rustToolchainRootDirectory?: string;
  /** Verified JDK installation under SANMAO's private data directory; never model-controlled. */
  javaToolchainRootDirectory?: string;
  /** Verified Bun runtime installed in SANMAO's private data directory; never model-controlled. */
  bunToolchainRootDirectory?: string;
  /** Rustup channel validated from the authorized project's toolchain manifest. */
  rustToolchainChannel?: string;
};
export type ProjectTerminalSandboxOptions = {
  id: string;
  label: string;
  timeoutMs?: number;
  readOnly?: boolean;
  signal?: AbortSignal;
  onProgress?: AgentCommandStepListener;
  onOutput?: AgentProjectTerminalOutputListener;
  backgroundJobId?: string;
};
export type ProjectTerminalSandboxRunner = (
  input: ProjectTerminalSandboxRequest,
  options: ProjectTerminalSandboxOptions,
) => Promise<ProjectTerminalSandboxStep>;

type SandboxDependencies = {
  loadRuntime?: () => Promise<MxcRuntime>;
  spawnSupervised?: typeof spawnProjectTerminalSupervisorProcess;
  getEnvironment?: () => NodeJS.ProcessEnv;
  getNodeVersion?: () => string;
  getPlatform?: () => NodeJS.Platform;
  getDataDirectory?: () => string;
};

function isSupportedRuntime(version: string, platform: NodeJS.Platform): boolean {
  const match = /^v?(\d+)\.(\d+)\.(\d+)$/u.exec(version);
  if (!match) return false;
  const major = Number(match[1]);
  const minor = Number(match[2]);
  if (major === 24) return platform !== 'win32' || minor >= 21;
  if (major === 26) return platform !== 'win32' || minor >= 8;
  return false;
}

/** Make the application's already-installed media CLIs available to project commands. */
function bundledMediaToolDirectories(appRoot: string): string[] {
  try {
    const root = realpathSync.native(appRoot);
    const moduleApi = process.getBuiltinModule('node:module');
    if (!moduleApi) return [];
    const appRequire = moduleApi.createRequire(path.join(root, 'package.json'));
    const executableSuffix = process.platform === 'win32' ? '.exe' : '';
    const directories = new Set<string>();
    const candidates = [
      path.join(path.dirname(appRequire.resolve('ffmpeg-static')), `ffmpeg${executableSuffix}`),
      path.join(path.dirname(appRequire.resolve('ffprobe-static')), 'bin', process.platform, process.arch, `ffprobe${executableSuffix}`),
    ];
    for (const candidate of candidates) {
      try {
        const executable = realpathSync.native(candidate);
        const relative = path.relative(root, executable);
        if (!relative || relative === '..' || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) continue;
        if (!statSync(executable).isFile()) continue;
        accessSync(executable, process.platform === 'win32' ? fsConstants.F_OK : fsConstants.X_OK);
        directories.add(path.dirname(executable));
      } catch { /* An unavailable or unsupported packaged binary is not exposed. */ }
    }
    return [...directories];
  } catch { return []; }
}

function cargoHomeHasNoConfiguration(directory: string) {
  for (const name of ['config', 'config.toml', 'credentials', 'credentials.toml']) {
    try {
      lstatSync(path.join(directory, name));
      return false;
    } catch (error) {
      if (!error || typeof error !== 'object' || !('code' in error) || error.code !== 'ENOENT') return false;
    }
  }
  return true;
}

function javaRuntimeBin(root: string, platform: NodeJS.Platform) {
  const bin = localNonSymlinkDirectory(path.join(root, 'bin'));
  if (!bin) return undefined;
  const executable = path.join(bin, platform === 'win32' ? 'java.exe' : 'java');
  try {
    const metadata = lstatSync(executable);
    if (!metadata.isFile() || metadata.isSymbolicLink()) return undefined;
    accessSync(executable, platform === 'win32' ? fsConstants.F_OK : fsConstants.X_OK);
    return { bin, executable };
  } catch { return undefined; }
}

function pythonRuntimeExecutable(root: string, platform: NodeJS.Platform) {
  const candidates = platform === 'win32'
    ? [path.join(root, 'python.exe'), path.join(root, 'bin', 'python.exe')]
    : [path.join(root, 'bin', 'python3'), path.join(root, 'bin', 'python')];
  for (const candidate of candidates) {
    try {
      const metadata = lstatSync(candidate);
      if (metadata.isFile() && !metadata.isSymbolicLink()) return candidate;
    } catch { /* Continue with the remaining known layouts. */ }
  }
  return undefined;
}

function projectPythonDependencyDirectory(directory: string): { path: string; exists: boolean } | undefined {
  const project = localDirectory(directory);
  if (!project) return undefined;
  const candidate = path.join(project, PROJECT_PYTHON_DEPENDENCY_DIRECTORY);
  try {
    const metadata = lstatSync(candidate);
    if (!metadata.isDirectory() || metadata.isSymbolicLink()) return undefined;
    const canonical = localDirectory(candidate);
    return canonical && isInside(canonical, project) ? { path: canonical, exists: true } : undefined;
  } catch (error) {
    return safeFailureCode(error) === 'ENOENT' ? { path: candidate, exists: false } : undefined;
  }
}

function windowsArgument(command: string): string {
  const encoded = Buffer.from(command, 'utf16le').toString('base64');
  return `powershell.exe -NoLogo -NoProfile -NonInteractive -EncodedCommand ${encoded}`;
}

function shellArgument(command: string): string {
  return `'${command.replaceAll("'", "'\\''")}'`;
}

function sandboxCommand(command: string): string {
  return process.platform === 'win32'
    ? windowsArgument(command)
    : `/bin/sh -c ${shellArgument(command)}`;
}

function commandCapture() {
  const chunks: Buffer[] = [];
  let byteLength = 0;
  let truncated = false;
  return {
    append(chunk: Buffer | string) {
      const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      const accepted = buffer.subarray(0, Math.max(0, OUTPUT_LIMIT_BYTES - byteLength));
      if (accepted.length) chunks.push(accepted);
      byteLength += accepted.length;
      truncated ||= accepted.length < buffer.length;
    },
    read(completeLines = false) {
      const buffer = Buffer.concat(chunks, byteLength);
      const decoder = new StringDecoder('utf8');
      const text = truncated || completeLines ? decoder.write(buffer) : decoder.end(buffer);
      return { text: completeLines ? text.slice(0, text.lastIndexOf('\n') + 1) : text, truncated };
    },
  };
}

function safeFailureCode(error: unknown): string {
  if (!error || typeof error !== 'object') return 'SANDBOX_START_FAILED';
  const code = 'code' in error ? error.code : undefined;
  return typeof code === 'string' && /^[A-Z0-9_]{2,48}$/u.test(code) ? code : 'SANDBOX_START_FAILED';
}

function terminalStep(base: AgentCommandStep, started: boolean, state: AgentCommandStep['state'], fields: Partial<AgentCommandStep> = {}): ProjectTerminalSandboxStep {
  return { ...base, ...fields, started, state };
}

export function isFixedPythonDependencyRestoreCommand(command: string) {
  const options = PROJECT_PYTHON_PIP_RESTORE_OPTIONS.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&').replaceAll('/', '\\/');
  return new RegExp(`^(?:python(?:3(?:\\.\\d{1,2})?)?(?:\\.exe)?|py(?:\\.exe)?(?: -3(?:\\.\\d{1,2})?)?) ${options}$`, 'iu').test(command);
}

export function createProjectTerminalSandboxRunner(dependencies: SandboxDependencies = {}): ProjectTerminalSandboxRunner {
  const loadRuntime = dependencies.loadRuntime || (() => import('@microsoft/mxc-sdk/v1'));
  const spawnSupervised = dependencies.spawnSupervised || spawnProjectTerminalSupervisorProcess;
  const getEnvironment = dependencies.getEnvironment || projectProcessEnvironment;
  const getNodeVersion = dependencies.getNodeVersion || (() => process.version);
  const getPlatform = dependencies.getPlatform || (() => process.platform);
  const getDataDirectory = dependencies.getDataDirectory || resolveLocalDataDir;
  const mediaToolDirectories = bundledMediaToolDirectories(process.cwd());

  return async (input, options) => {
    const createdAt = performance.now();
    const timeoutMs = agentCommandTimeoutMs(options.timeoutMs);
    const displayExecutable = process.platform === 'win32' ? 'PowerShell（MXC 操作系统沙箱）' : 'POSIX Shell（MXC 操作系统沙箱）';
    const base: AgentCommandStep = {
      id: options.id,
      label: options.label,
      executable: displayExecutable,
      args: [input.command],
      directory: input.directory,
      state: 'running',
      exitCode: null,
      durationMs: 0,
      stdout: '',
      stderr: '',
      outputTruncated: false,
    };
    if (options.signal?.aborted) return terminalStep(base, false, 'cancelled');
    const fixedNpmRestoreCommand = getPlatform() === 'win32'
      ? PROJECT_NPM_DEPENDENCY_RESTORE_COMMAND.windows : PROJECT_NPM_DEPENDENCY_RESTORE_COMMAND.posix;
    if (input.networkProfile === 'npm-registry' && (input.command !== fixedNpmRestoreCommand || options.readOnly)) {
      return terminalStep(base, false, 'failed', {
        durationMs: Math.round(performance.now() - createdAt),
        error: '依赖恢复网络策略只允许固定的锁文件安装命令；没有启动进程。',
      });
    }
    if (input.networkProfile === 'pnpm-registry' && (!isFixedPnpmDependencyRestoreCommand(input.command) || options.readOnly)) {
      return terminalStep(base, false, 'failed', {
        durationMs: Math.round(performance.now() - createdAt),
        error: 'pnpm 依赖恢复网络策略只允许固定的版本锁定安装命令；没有启动进程。',
      });
    }
    if (input.networkProfile === 'yarn-registry' && (!isFixedYarnDependencyRestoreCommand(input.command) || options.readOnly)) {
      return terminalStep(base, false, 'failed', {
        durationMs: Math.round(performance.now() - createdAt),
        error: 'Yarn 依赖恢复网络策略只允许固定的 Corepack 与 Yarn 版本锁定安装命令；没有启动进程。',
      });
    }
    if (input.networkProfile === 'bun-registry' && (!isFixedBunDependencyRestoreCommand(input.command) || options.readOnly)) {
      return terminalStep(base, false, 'failed', {
        durationMs: Math.round(performance.now() - createdAt),
        error: 'Bun 依赖恢复网络策略只允许固定的冻结锁文件安装命令；没有启动进程。',
      });
    }
    if (input.networkProfile === 'python-pypi' && (!isFixedPythonDependencyRestoreCommand(input.command) || options.readOnly)) {
      return terminalStep(base, false, 'failed', {
        durationMs: Math.round(performance.now() - createdAt),
        error: 'Python 依赖恢复网络策略只允许固定的哈希校验 wheel 安装命令；没有启动进程。',
      });
    }
    const dataDirectory = localDirectory(getDataDirectory());
    const goModuleCacheDirectory = input.goModuleCacheDirectory ? localDirectory(input.goModuleCacheDirectory) : undefined;
    const goToolchainRootDirectory = input.goToolchainRootDirectory ? localNonSymlinkDirectory(input.goToolchainRootDirectory) : undefined;
    const cargoCacheDirectory = input.cargoCacheDirectory ? localDirectory(input.cargoCacheDirectory) : undefined;
    const dotnetPackageCacheDirectory = input.dotnetPackageCacheDirectory ? localDirectory(input.dotnetPackageCacheDirectory) : undefined;
    const dotnetToolchainRootDirectory = input.dotnetToolchainRootDirectory ? localNonSymlinkDirectory(input.dotnetToolchainRootDirectory) : undefined;
    const pythonToolchainRootDirectory = input.pythonToolchainRootDirectory ? localNonSymlinkDirectory(input.pythonToolchainRootDirectory) : undefined;
    const pythonRuntimePath = pythonToolchainRootDirectory ? pythonRuntimeExecutable(pythonToolchainRootDirectory, getPlatform()) : undefined;
    const javaToolchainRootDirectory = input.javaToolchainRootDirectory ? localNonSymlinkDirectory(input.javaToolchainRootDirectory) : undefined;
    const javaRuntime = javaToolchainRootDirectory ? javaRuntimeBin(javaToolchainRootDirectory, getPlatform()) : undefined;
    const bunRuntime = input.bunToolchainRootDirectory
      ? validateBunToolchainRoot(input.bunToolchainRootDirectory, getDataDirectory(), getPlatform(), process.arch) : undefined;
    const rustToolchainRootDirectory = input.rustToolchainRootDirectory
      ? await validateRustToolchainRoot(input.rustToolchainRootDirectory, getDataDirectory(), getPlatform()) : undefined;
    if (input.goModuleCacheDirectory && (!dataDirectory || !goModuleCacheDirectory || !isInside(goModuleCacheDirectory, dataDirectory))) {
      return terminalStep(base, false, 'failed', {
        durationMs: Math.round(performance.now() - createdAt),
        error: 'Go 模块缓存必须位于 SANMAO.AI 私有数据目录；命令没有启动。',
      });
    }
    if (input.goToolchainRootDirectory && (!dataDirectory || !goToolchainRootDirectory || !isInside(goToolchainRootDirectory, dataDirectory))) {
      return terminalStep(base, false, 'failed', {
        durationMs: Math.round(performance.now() - createdAt),
        error: 'Go 工具链必须位于 SANMAO.AI 私有数据目录；命令没有启动。',
      });
    }
    if (input.cargoCacheDirectory && (!dataDirectory || !cargoCacheDirectory || !isInside(cargoCacheDirectory, dataDirectory))) {
      return terminalStep(base, false, 'failed', {
        durationMs: Math.round(performance.now() - createdAt),
        error: 'Cargo 缓存必须位于 SANMAO.AI 私有数据目录；命令没有启动。',
      });
    }
    if (input.dotnetToolchainRootDirectory && (!dataDirectory || !dotnetToolchainRootDirectory || !isInside(dotnetToolchainRootDirectory, dataDirectory))) {
      return terminalStep(base, false, 'failed', {
        durationMs: Math.round(performance.now() - createdAt),
        error: '.NET 工具链必须位于 SANMAO.AI 私有数据目录；命令没有启动。',
      });
    }
    if (input.dotnetPackageCacheDirectory && (!dataDirectory || !dotnetPackageCacheDirectory || !isInside(dotnetPackageCacheDirectory, dataDirectory))) {
      return terminalStep(base, false, 'failed', {
        durationMs: Math.round(performance.now() - createdAt),
        error: 'NuGet 包缓存必须位于 SANMAO.AI 私有数据目录；命令没有启动。',
      });
    }
    if (input.pythonToolchainRootDirectory && (!dataDirectory || !pythonToolchainRootDirectory || !pythonRuntimePath
      || !isInside(pythonToolchainRootDirectory, dataDirectory))) {
      return terminalStep(base, false, 'failed', {
        durationMs: Math.round(performance.now() - createdAt),
        error: 'Python 运行时必须位于 SANMAO.AI 私有数据目录并包含有效解释器；命令没有启动。',
      });
    }
    if (input.javaToolchainRootDirectory && (!dataDirectory || !javaToolchainRootDirectory || !javaRuntime
      || !isInside(javaToolchainRootDirectory, dataDirectory))) {
      return terminalStep(base, false, 'failed', {
        durationMs: Math.round(performance.now() - createdAt),
        error: 'Java JDK 必须位于 SANMAO.AI 私有数据目录并包含有效 java 可执行文件；命令没有启动。',
      });
    }
    if (input.bunToolchainRootDirectory && (!dataDirectory || !bunRuntime || !isInside(bunRuntime.rootDirectory, dataDirectory))) {
      return terminalStep(base, false, 'failed', {
        durationMs: Math.round(performance.now() - createdAt),
        error: 'Bun 运行时必须位于 SANMAO.AI 私有数据目录并通过入口校验；命令没有启动。',
      });
    }
    if (input.rustToolchainRootDirectory && (!dataDirectory || !rustToolchainRootDirectory
      || !isInside(rustToolchainRootDirectory, dataDirectory))) {
      return terminalStep(base, false, 'failed', {
        durationMs: Math.round(performance.now() - createdAt),
        error: 'Rust 工具链必须位于 SANMAO.AI 私有数据目录并通过入口校验；命令没有启动。',
      });
    }
    if (input.networkProfile === 'go-proxy'
      && (input.command !== 'go mod download' || !goModuleCacheDirectory || options.readOnly)) {
      return terminalStep(base, false, 'failed', {
        durationMs: Math.round(performance.now() - createdAt),
        error: 'Go 网络恢复仅允许已锁定项目执行固定的 go mod download 命令；没有启动进程。',
      });
    }
    if (input.networkProfile === 'cargo-crates'
      && (!isFixedCargoDependencyRestoreCommand(input.command) || !cargoCacheDirectory || !cargoHomeHasNoConfiguration(cargoCacheDirectory) || options.readOnly)) {
      return terminalStep(base, false, 'failed', {
        durationMs: Math.round(performance.now() - createdAt),
        error: 'Rust 依赖恢复仅允许固定的 Cargo 锁文件下载命令；没有启动进程。',
      });
    }
    if (input.networkProfile === 'nuget-official'
      && (!isFixedDotnetDependencyRestoreCommand(input.command) || !dotnetPackageCacheDirectory
        || !trustedDotnetProject(input.directory) || options.readOnly)) {
      return terminalStep(base, false, 'failed', {
        durationMs: Math.round(performance.now() - createdAt),
        error: 'NuGet 网络恢复仅允许单项目、完整哈希锁文件及官方源的固定 locked restore；没有启动进程。',
      });
    }
    const pythonDependencies = projectPythonDependencyDirectory(input.directory);
    if (input.networkProfile === 'python-pypi' && !pythonDependencies) {
      return terminalStep(base, false, 'failed', {
        durationMs: Math.round(performance.now() - createdAt),
        error: 'Python 依赖恢复目录必须是项目内的普通目录；没有启动进程。',
      });
    }
    if (!isSupportedRuntime(getNodeVersion(), getPlatform())) {
      const requirement = getPlatform() === 'win32'
        ? 'Windows requires Node.js 24.21.0+ or 26.8.0+'
        : 'macOS and Linux require Node.js 24.x or 26.x';
      return terminalStep(base, false, 'failed', {
        durationMs: Math.round(performance.now() - createdAt),
        error: `Project terminal sandbox unavailable: ${requirement}. The command was not started and no host-shell fallback was used.`,
      });
    }

    let tempDirectory: string | undefined;
    let processHandle: SandboxProcessHandle | undefined;
    let settled = false;
    let cancelled = false;
    let progressTimer: ReturnType<typeof setTimeout> | undefined;
    let previousOutput = '';
    const stdout = commandCapture();
    const stderr = commandCapture();
    const stdoutDecoder = new StringDecoder('utf8');
    const stderrDecoder = new StringDecoder('utf8');
    const publishStreamOutput = (channel: AgentProjectTerminalJobOutputChannel, text: string) => {
      if (!text || !options.onOutput) return;
      try { options.onOutput(channel, text); } catch { /* Output observation must not change command execution. */ }
    };
    const publishOutput = () => {
      progressTimer = undefined;
      if (!processHandle || cancelled || !options.onProgress) return;
      const out = stdout.read(true);
      const err = stderr.read(true);
      const signature = out.text + '\0' + err.text + out.truncated + err.truncated;
      if (signature === previousOutput || (!out.text && !err.text)) return;
      previousOutput = signature;
      options.onProgress({
        ...base,
        started: true,
        durationMs: Math.round(performance.now() - createdAt),
        stdout: out.text,
        stderr: err.text,
        outputTruncated: out.truncated || err.truncated,
      });
    };
    const scheduleOutput = () => {
      if (options.onProgress && !progressTimer) progressTimer = setTimeout(publishOutput, 250);
    };
    const abort = () => {
      cancelled = true;
      try { processHandle?.kill(); } catch { /* Completion is still checked through wait(). */ }
    };

    try {
      tempDirectory = realpathSync.native(mkdtempSync(path.join(os.tmpdir(), 'sanmao-agent-sandbox-')));
      const environment = safeEnvironment(getEnvironment(), tempDirectory);
      if (mediaToolDirectories.length) {
        environment.PATH = [...mediaToolDirectories, environment.PATH || ''].filter(Boolean).join(path.delimiter);
      }
      if (dotnetToolchainRootDirectory) {
        const executable = path.join(dotnetToolchainRootDirectory, process.platform === 'win32' ? 'dotnet.exe' : 'dotnet');
        const executableInfo = lstatSync(executable);
        if (!executableInfo.isFile() || executableInfo.isSymbolicLink()) throw new Error('SANMAO 私有 .NET SDK 可执行文件无效。');
        environment.DOTNET_ROOT = dotnetToolchainRootDirectory;
        environment.PATH = [dotnetToolchainRootDirectory, environment.PATH || ''].filter(Boolean).join(path.delimiter);
      }
      if (pythonToolchainRootDirectory && pythonRuntimePath) {
        environment.PYTHONHOME = pythonToolchainRootDirectory;
        environment.PATH = [path.dirname(pythonRuntimePath), environment.PATH || ''].filter(Boolean).join(path.delimiter);
      }
      if (javaToolchainRootDirectory && javaRuntime) {
        environment.JAVA_HOME = javaToolchainRootDirectory;
        environment.PATH = [javaRuntime.bin, environment.PATH || ''].filter(Boolean).join(path.delimiter);
      }
      if (bunRuntime) environment.PATH = [bunRuntime.rootDirectory, environment.PATH || ''].filter(Boolean).join(path.delimiter);
      if (rustToolchainRootDirectory) {
        const cargoHome = path.join(rustToolchainRootDirectory, 'cargo');
        const rustupHome = path.join(rustToolchainRootDirectory, 'rustup');
        const rustBinDirectory = path.join(cargoHome, 'bin');
        const commandCargoHome = cargoCacheDirectory || path.join(tempDirectory, 'cargo-home');
        if (!cargoCacheDirectory) mkdirSync(commandCargoHome, { recursive: true });
        environment.CARGO_HOME = commandCargoHome;
        environment.RUSTUP_HOME = rustupHome;
        environment.RUSTUP_TOOLCHAIN = input.rustToolchainChannel || 'stable';
        environment.RUSTUP_DIST_SERVER = 'https://static.rust-lang.org';
        environment.RUSTUP_UPDATE_ROOT = 'https://static.rust-lang.org/rustup';
        environment.PATH = [rustBinDirectory, environment.PATH || ''].filter(Boolean).join(path.delimiter);
      }
      if (dotnetPackageCacheDirectory) {
        environment.NUGET_PACKAGES = dotnetPackageCacheDirectory;
        environment.DOTNET_CLI_HOME = path.join(tempDirectory, 'dotnet-cli-home');
        environment.DOTNET_CLI_TELEMETRY_OPTOUT = '1';
        environment.DOTNET_SKIP_FIRST_TIME_EXPERIENCE = '1';
        environment.DOTNET_NOLOGO = '1';
        environment.HOME = tempDirectory;
        environment.USERPROFILE = tempDirectory;
        environment.APPDATA = tempDirectory;
        environment.LOCALAPPDATA = tempDirectory;
        if (input.networkProfile === 'nuget-official') {
          const nugetConfigFile = path.join(tempDirectory, 'NuGet.Config');
          writeFileSync(nugetConfigFile, '<?xml version="1.0" encoding="utf-8"?>\n<configuration><packageSources><clear /><add key="nuget.org" value="https://api.nuget.org/v3/index.json" protocolVersion="3" /></packageSources></configuration>\n', { flag: 'wx' });
          environment.NUGET_CONFIGFILE = nugetConfigFile;
        }
      }
      if (cargoCacheDirectory) {
        environment.CARGO_HOME = cargoCacheDirectory;
        environment.CARGO_REGISTRIES_CRATES_IO_PROTOCOL = 'sparse';
        environment.CARGO_NET_OFFLINE = input.networkProfile === 'cargo-crates' ? 'false' : 'true';
      }
      if (goModuleCacheDirectory || goToolchainRootDirectory) {
        environment.GOENV = 'off';
        environment.GOWORK = 'off';
        environment.GOTOOLCHAIN = 'local';
        environment.GOPROXY = input.networkProfile === 'go-proxy' ? 'https://proxy.golang.org' : 'off';
        environment.GOSUMDB = input.networkProfile === 'go-proxy' ? 'sum.golang.org' : 'off';
        environment.GOPRIVATE = '';
        environment.GONOPROXY = '';
        environment.GONOSUMDB = '';
        if (goModuleCacheDirectory) environment.GOMODCACHE = goModuleCacheDirectory;
        environment.GOCACHE = path.join(tempDirectory, 'go-build-cache');
        environment.HOME = tempDirectory;
        environment.USERPROFILE = tempDirectory;
        environment.APPDATA = tempDirectory;
        environment.LOCALAPPDATA = tempDirectory;
        if (goToolchainRootDirectory) {
          const goBinDirectory = localNonSymlinkDirectory(path.join(goToolchainRootDirectory, 'bin'));
          if (!goBinDirectory) throw new Error('Go 工具链的 bin 目录无法安全访问。');
          environment.GOROOT = goToolchainRootDirectory;
          environment.PATH = [goBinDirectory, environment.PATH || ''].filter(Boolean).join(path.delimiter);
        }
      }
      if (input.networkProfile === 'npm-registry' || input.networkProfile === 'pnpm-registry' || input.networkProfile === 'yarn-registry' || input.networkProfile === 'bun-registry') {
        const emptyUserNpmConfig = path.join(tempDirectory, 'empty-user.npmrc');
        const emptyGlobalNpmConfig = path.join(tempDirectory, 'empty-global.npmrc');
        writeFileSync(emptyUserNpmConfig, '', { flag: 'wx' });
        writeFileSync(emptyGlobalNpmConfig, '', { flag: 'wx' });
        environment.NPM_CONFIG_CACHE = path.join(tempDirectory, 'npm-cache');
        environment.NPM_CONFIG_REGISTRY = 'https://registry.npmjs.org/';
        environment.NPM_CONFIG_IGNORE_SCRIPTS = 'true';
        environment.NPM_CONFIG_AUDIT = 'false';
        environment.NPM_CONFIG_FUND = 'false';
        environment.NPM_CONFIG_FETCH_RETRIES = '1';
        environment.NPM_CONFIG_USERCONFIG = emptyUserNpmConfig;
        environment.NPM_CONFIG_GLOBALCONFIG = emptyGlobalNpmConfig;
        environment.npm_config_registry = 'https://registry.npmjs.org/';
        environment.npm_config_userconfig = emptyUserNpmConfig;
        environment.npm_config_globalconfig = emptyGlobalNpmConfig;
      }
      if (input.networkProfile === 'bun-registry') {
        environment.HOME = tempDirectory;
        environment.USERPROFILE = tempDirectory;
        environment.APPDATA = tempDirectory;
        environment.XDG_CONFIG_HOME = tempDirectory;
        environment.BUN_INSTALL_CACHE_DIR = path.join(tempDirectory, 'bun-cache');
      }
      if (input.networkProfile === 'pnpm-registry') {
        environment.PNPM_CONFIG_HOME = tempDirectory;
        environment.PNPM_CONFIG_REGISTRY = 'https://registry.npmjs.org/';
        environment.PNPM_CONFIG_STORE_DIR = path.join(tempDirectory, 'pnpm-store');
        environment.PNPM_CONFIG_IGNORE_SCRIPTS = 'true';
        environment.PNPM_CONFIG_IGNORE_PNPMFILE = 'true';
        environment.npm_config_store_dir = path.join(tempDirectory, 'pnpm-store');
        environment.pnpm_config_store_dir = path.join(tempDirectory, 'pnpm-store');
        environment.pnpm_config_registry = 'https://registry.npmjs.org/';
        environment.pnpm_config_ignore_scripts = 'true';
        environment.pnpm_config_ignore_pnpmfile = 'true';
      }
      if (input.networkProfile === 'yarn-registry') {
        environment.COREPACK_HOME = path.join(tempDirectory, 'corepack-home');
        environment.COREPACK_ENV_FILE = '0';
        environment.COREPACK_ENABLE_PROJECT_SPEC = '1';
        environment.COREPACK_ENABLE_AUTO_PIN = '0';
        environment.COREPACK_ENABLE_STRICT = '1';
        environment.COREPACK_DEFAULT_TO_LATEST = '0';
        environment.COREPACK_ON_UNVERIFIED_DOWNLOAD = 'error';
        environment.COREPACK_ENABLE_DOWNLOAD_PROMPT = '0';
        environment.COREPACK_NPM_REGISTRY = 'https://registry.npmjs.org/';
        // Berry PnP embeds its cache location in .pnp.cjs; keep installed packages
        // in the authorized project's normal Yarn cache after sandbox cleanup.
        environment.LOCALAPPDATA = tempDirectory;
        environment.YARN_CACHE_FOLDER = path.join(tempDirectory, 'yarn-cache');
        environment.YARN_GLOBAL_FOLDER = path.join(tempDirectory, 'yarn-global');
        environment.YARN_ENABLE_GLOBAL_CACHE = 'true';
        environment.YARN_NODE_LINKER = 'node-modules';
        environment.YARN_ENABLE_SCRIPTS = 'false';
        environment.YARN_NPM_REGISTRY_SERVER = 'https://registry.npmjs.org';
        environment.yarn_enable_global_cache = 'true';
        environment.yarn_global_folder = path.join(tempDirectory, 'yarn-global');
        environment.yarn_node_linker = 'node-modules';
        environment.yarn_enable_scripts = 'false';
        environment.yarn_npm_registry_server = 'https://registry.npmjs.org';
      }
      if (input.networkProfile === 'python-pypi') {
        environment.PIP_CONFIG_FILE = getPlatform() === 'win32' ? 'NUL' : '/dev/null';
        environment.PIP_CACHE_DIR = path.join(tempDirectory, 'pip-cache');
        environment.PIP_INDEX_URL = 'https://pypi.org/simple/';
        environment.PIP_NO_INPUT = '1';
        environment.PIP_DISABLE_PIP_VERSION_CHECK = '1';
        environment.PIP_ONLY_BINARY = ':all:';
        environment.PIP_TARGET = pythonDependencies?.path || '';
        environment.PYTHONPATH = pythonDependencies?.path || '';
      } else if (pythonDependencies?.exists) {
        environment.PYTHONPATH = pythonDependencies.path;
      }
      if (options.readOnly && overlaps(input.directory, tempDirectory)) {
        throw new Error('Read-only project overlaps the sandbox temporary directory.');
      }
      const writablePaths = options.readOnly
        ? [tempDirectory]
        : [input.directory, tempDirectory, ...(goModuleCacheDirectory ? [goModuleCacheDirectory] : []), ...(cargoCacheDirectory ? [cargoCacheDirectory] : []), ...(dotnetPackageCacheDirectory ? [dotnetPackageCacheDirectory] : [])];
      const runtime = await loadRuntime();
      const discovered = runtime.policy.filesystem.getAvailableToolsPolicy(
        environment,
        process.platform === 'win32' ? { containerType: 'processcontainer' } : undefined,
      );
      const readonlyCandidates = options.readOnly
        ? [...discovered.readonlyPaths, ...mediaToolDirectories, input.directory, ...(goModuleCacheDirectory ? [goModuleCacheDirectory] : []), ...(goToolchainRootDirectory ? [goToolchainRootDirectory] : []), ...(cargoCacheDirectory ? [cargoCacheDirectory] : []), ...(dotnetPackageCacheDirectory ? [dotnetPackageCacheDirectory] : []), ...(dotnetToolchainRootDirectory ? [dotnetToolchainRootDirectory] : []), ...(pythonToolchainRootDirectory ? [pythonToolchainRootDirectory] : []), ...(rustToolchainRootDirectory ? [rustToolchainRootDirectory] : []), ...(javaToolchainRootDirectory ? [javaToolchainRootDirectory] : []), ...(bunRuntime ? [bunRuntime.rootDirectory] : [])]
        : [...discovered.readonlyPaths, ...mediaToolDirectories, ...(goToolchainRootDirectory ? [goToolchainRootDirectory] : []), ...(dotnetToolchainRootDirectory ? [dotnetToolchainRootDirectory] : []), ...(pythonToolchainRootDirectory ? [pythonToolchainRootDirectory] : []), ...(rustToolchainRootDirectory ? [rustToolchainRootDirectory] : []), ...(javaToolchainRootDirectory ? [javaToolchainRootDirectory] : []), ...(bunRuntime ? [bunRuntime.rootDirectory] : [])];
      const readonlyPaths = toolReadPaths(readonlyCandidates, writablePaths);
      const request: Parameters<MxcRuntime['spawn']>[0] = {
        containment: { type: 'process' },
        command: sandboxCommand(input.networkProfile === 'nuget-official'
          ? input.command + (process.platform === 'win32'
            ? ' --configfile "$env:NUGET_CONFIGFILE" --packages "$env:NUGET_PACKAGES"'
            : ' --configfile "$NUGET_CONFIGFILE" --packages "$NUGET_PACKAGES"')
          : input.command),
        workingDirectory: input.directory,
        timeoutMs,
        environment,
        inheritDefaultEnvironment: false,
        filesystem: { readwritePaths: writablePaths, readonlyPaths },
        network: {
          // MXC exposes port-based egress rules. The two fixed restore profiles
          // additionally pin the command, index, config and lock/hash sources.
          egress: input.networkProfile
            ? { default: 'deny', allow: [{ ports: [
              { protocol: 'tcp', port: 443 },
              { protocol: 'tcp', port: 53 },
              { protocol: 'udp', port: 53 },
            ] }] }
            : { default: 'deny' },
          ingress: { default: 'deny', hostLoopback: 'deny' },
        },
        ui: { disable: process.platform !== 'win32', clipboard: 'none', allowInputInjection: false },
      };
      const preflight = options.backgroundJobId ? undefined : await runtime.probe(request);
      if (preflight && (!preflight.tier || preflight.error || (preflight.warnings?.length ?? 0) > 0)) {
        const reason = preflight.warnings?.length ? 'POLICY_WARNING' : 'SANDBOX_UNAVAILABLE';
        const error = '操作系统沙箱未能验证（' + reason + '）；命令没有启动，也不会退回普通 Shell。';
        const result = terminalStep(base, false, 'failed', { error, durationMs: Math.round(performance.now() - createdAt) });
        return result;
      }
      if (options.signal?.aborted) return terminalStep(base, false, 'cancelled');

      options.signal?.addEventListener('abort', abort, { once: true });
      if (options.signal?.aborted) abort();
      processHandle = options.backgroundJobId
        ? await spawnSupervised({
          id: options.backgroundJobId,
          request: { kind: 'sandbox', request: request as AgentProjectTerminalSupervisorSpawnRequest },
          retainUntilAck: true,
          dataDirectory: getDataDirectory(),
          root: process.cwd(),
        })
        : await runtime.spawn(request);
      processHandle.standardOutput?.on('data', (chunk: Buffer | string) => {
        const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
        publishStreamOutput('stdout', stdoutDecoder.write(buffer));
        stdout.append(buffer);
        scheduleOutput();
      });
      processHandle.standardError?.on('data', (chunk: Buffer | string) => {
        const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
        publishStreamOutput('stderr', stderrDecoder.write(buffer));
        stderr.append(buffer);
        scheduleOutput();
      });
      if (cancelled) abort();
      options.onProgress?.({ ...base, started: true });

      if (processHandle.warnings.length > 0) {
        processHandle.kill();
        await processHandle.wait();
        settled = true;
        const result = terminalStep(base, true, 'failed', {
          exitCode: null,
          durationMs: Math.round(performance.now() - createdAt),
          stdout: stdout.read().text,
          stderr: stderr.read().text,
          outputTruncated: stdout.read().truncated || stderr.read().truncated,
          error: '沙箱执行期间报告了隔离策略警告，命令已终止；请重试或更换受支持的运行环境。',
        });
        return result;
      }

      const waitResult = await processHandle.wait();
      settled = true;
      const timedOut = waitResult.timedOut;
      const wasCancelled = cancelled || options.signal?.aborted === true;
      const state: AgentCommandStep['state'] = timedOut ? 'timed_out'
        : wasCancelled ? 'cancelled'
          : waitResult.exitCode === 0 ? 'succeeded' : 'failed';
      const out = stdout.read();
      const err = stderr.read();
      const error = timedOut ? '命令超时并已由操作系统沙箱终止。'
        : wasCancelled ? '命令已取消并已由操作系统沙箱终止。'
          : undefined;
      const result = terminalStep(base, true, state, {
        exitCode: timedOut || wasCancelled ? null : waitResult.exitCode,
        durationMs: Math.round(performance.now() - createdAt),
        stdout: out.text,
        stderr: err.text,
        outputTruncated: out.truncated || err.truncated,
        ...(error ? { error } : {}),
      });
      return result;
    } catch (error) {
      if (processHandle && !settled) {
        try {
          processHandle.kill();
          await processHandle.wait();
          settled = true;
        } catch { /* Preserve unknown state and the temporary files if cleanup is unconfirmed. */ }
      }
      const result = terminalStep(base, Boolean(processHandle), processHandle && !settled ? 'unknown' : 'failed', {
        exitCode: null,
        durationMs: Math.round(performance.now() - createdAt),
        stdout: stdout.read().text,
        stderr: stderr.read().text,
        outputTruncated: stdout.read().truncated || stderr.read().truncated,
        error: processHandle && !settled
          ? '沙箱进程结束状态无法确认；没有退回普通 Shell，请核对后再运行。'
          : `安全沙箱启动或执行失败（${safeFailureCode(error)}）；没有退回普通 Shell。`,
      });
      return result;
    } finally {
      publishStreamOutput('stdout', stdoutDecoder.end());
      publishStreamOutput('stderr', stderrDecoder.end());
      options.signal?.removeEventListener('abort', abort);
      clearTimeout(progressTimer);
      try { processHandle?.dispose(); } catch { /* Preserve the command result. */ }
      if (tempDirectory && (!processHandle || settled)) {
        try { rmSync(tempDirectory, { recursive: true, force: true }); } catch { /* The workspace remains safely outside the project. */ }
      }
    }
  };
}

export const runProjectTerminalCommandInSandbox = createProjectTerminalSandboxRunner();
