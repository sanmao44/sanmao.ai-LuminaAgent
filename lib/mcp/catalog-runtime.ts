/**
 * 目录服务的「安装 / 启动 / 停止 / 状态」。
 *
 * 安装刻意做成一次性的、看得见进度、可以取消的动作（任务书 §35、§36）：
 * 装到项目数据目录里，不写全局 npm 前缀，不动系统环境；失败时把日志尾部原样给用户。
 */
import { spawn, type ChildProcess } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { listMcpServerTools } from './client';
import { MCP_STDIO_IDLE_TIMEOUT_MS, closeStdioServer, stdioServerStatus } from './stdio';
import type { McpProtocolNegotiation } from './protocol';
import {
  catalogBrowserBridge,
  catalogEntryBrowserMode,
  catalogEntryEnabled,
  catalogEntryBrowserExecutablePath,
  catalogServerConfig,
  catalogDataDir,
  detectSystemBrowser,
  readCatalogState,
  requireStdioCatalogEntry,
  isCatalogInstalled,
  resolveCatalogInstallRoot,
  resolveCatalogUvExecutable,
  catalogEntryAvailable,
  setCatalogEntryBrowserMode,
  setCatalogEntryBrowserExecutablePath,
  setCatalogEntryEnabled,
  clearCatalogEntryEnabled,
  type McpCatalogBrowser,
  type McpCatalogBrowserMode,
  type McpStdioCatalogEntry,
} from './catalog';
import { ensureUvPath } from './repo-installer';
import { installCatalogArchive, type CatalogArchiveInstallerDependencies } from './catalog-archive-installer';
import { ensureLinuxDesktopDependencies } from './linux-desktop-dependencies';
import type { McpBrowserExtensionBridge } from './browser-extension';
import type { McpCatalogRuntimeState, McpCatalogRuntimeSummary } from '@/packages/contracts/mcp-runtime';

export const MCP_CATALOG_INSTALL_TIMEOUT_MS = 10 * 60_000;
const MCP_CATALOG_UV_INSTALL_TIMEOUT_MS = 20 * 60_000;
const MCP_CATALOG_ARCHIVE_INSTALL_TIMEOUT_MS = 30 * 60_000;
const MCP_PLAYWRIGHT_BROWSER_INSTALL_TIMEOUT_MS = 30 * 60_000;
const LOG_TAIL_CHARS = 4000;
const NPM_MIRROR = 'https://registry.npmmirror.com';

export type { McpCatalogRuntimeState } from '@/packages/contracts/mcp-runtime';

export type McpCatalogRuntimeStatus = McpCatalogRuntimeSummary & {
  name: string;
  summary: string;
  version: string;
  installNote: string;
  installing: boolean;
  pid: number | null;
  needsBrowser: boolean;
  browser: { channel: McpCatalogBrowser | null; path: string | null };
  /** 浏览器接入方式：内置独立浏览器，或接用户日常浏览器（需要官方扩展）。 */
  browserMode: McpCatalogBrowserMode;
  /** 接日常浏览器时：接的是哪个浏览器、扩展装没装、连接码配没配；其余条目为 null。 */
  browserBridge: McpBrowserExtensionBridge | null;
  installRoot: string;
  logTail: string;
  /** 已经授权的目录（Filesystem 用），面板要靠它说明「还差一个文件夹」。 */
  roots: string[];
  /** 进程空闲多久会被回收，面板用它解释「为什么一会儿自己关了」。 */
  idleTimeoutMs: number;
  /** 和这个服务谈成的协议版本：两边不一致时面板标注一句，但不影响使用。 */
  protocol: McpProtocolNegotiation | null;
  /**
   * 正在跑的进程是不是拿旧参数起来的。
   * 启动参数里带着「接哪个浏览器」这类设置，而进程只会按启动那一刻的参数走：
   * 中途换了默认浏览器，面板会显示新浏览器，助手却在操作旧的那个，
   * 用户看到的就是「扩展明明装着，却说没装」。面板据此提示重启。
   */
  argsStale: boolean;
  /** 进程启动时接的浏览器可执行文件；系统浏览器按 channel 启动时为 null。 */
  startedBrowserPath: string | null;
};

type InstallJob = { child: ChildProcess | null; controller: AbortController; log: string; error: string | null; finished: boolean };

const installs = new Map<string, InstallJob>();

/** 两套启动参数是不是一模一样：用来判断跑着的进程是不是过期的。 */
export function sameArgs(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((value, index) => value === b[index]);
}

/** 从启动参数里取某个开关后面的值（`--executable-path X`）。 */
export function argValue(args: readonly string[], flag: string): string | null {
  const index = args.indexOf(flag);
  return index >= 0 && index + 1 < args.length ? args[index + 1] : null;
}

function appendLog(entry: McpStdioCatalogEntry, chunk: string, options: { dataDir?: string }) {
  const job = installs.get(entry.id);
  if (job) job.log = (job.log + chunk).slice(-LOG_TAIL_CHARS);
  try {
    const file = resolveCatalogInstallLogFile(entry.id, options);
    mkdirSync(path.dirname(file), { recursive: true });
    appendFileSync(file, chunk, 'utf8');
  } catch {}
}

export function resolveCatalogInstallLogFile(entryId: string, options: { dataDir?: string } = {}) {
  return path.join(catalogDataDir(options), 'mcp', 'logs', `${entryId}-install.log`);
}

/**
 * 用 Node 自带的 npm CLI 安装，而不是 shell 里敲 `npm install`：
 * 不经过 shell，参数分开传，Windows 上也不会碰上 .cmd 的执行限制。
 */
export function resolveNpmCliPath(nodePath: string = process.execPath) {
  const candidate = path.join(path.dirname(nodePath), 'node_modules', 'npm', 'bin', 'npm-cli.js');
  return existsSync(candidate) ? candidate : null;
}

function looksLikeNetworkFailure(log: string) {
  return /ETIMEDOUT|ENOTFOUND|ECONNRESET|ECONNREFUSED|EAI_AGAIN|network|socket hang up|timed out/i.test(log);
}

function npmInstallArgs(entry: McpStdioCatalogEntry, installRoot: string, registry?: string) {
  return [
    'install',
    '--prefix',
    installRoot,
    `${entry.pkg}@${entry.version}`,
    '--no-audit',
    '--no-fund',
    '--loglevel=error',
    ...(registry ? ['--registry', registry] : []),
  ];
}

type UvCatalogInstallPlan = {
  installRoot: string;
  pythonPath: string;
  venvArgs: string[] | null;
  packageArgs: string[];
};

export function uvCatalogInstallPlan(entry: McpStdioCatalogEntry, options: { dataDir?: string } = {}): UvCatalogInstallPlan {
  const dataDir = catalogDataDir(options);
  const installRoot = resolveCatalogInstallRoot(entry.id, options);
  const venvRoot = path.join(installRoot, '.venv');
  const pythonPath = path.join(venvRoot, 'Scripts', 'python.exe');
  const venvExists = existsSync(venvRoot);
  const pythonExists = existsSync(pythonPath);
  return {
    installRoot,
    pythonPath,
    venvArgs: pythonExists ? null : [
      'venv',
      ...(venvExists ? ['--clear'] : []),
      '--python',
      entry.runtime?.python || '3.14',
      venvRoot,
    ],
    packageArgs: ['pip', 'install', '--python', pythonPath, `${entry.pkg}==${entry.version}`],
  };
}

type CatalogRuntimeDependencies = {
  spawnProcess?: typeof spawn;
  prepareUv?: (dataDir: string, onProgress?: (receivedBytes: number, totalBytes: number | null) => void) => Promise<unknown>;
  archive?: CatalogArchiveInstallerDependencies;
};

function runUvCommand(
  entry: McpStdioCatalogEntry,
  args: readonly string[],
  installRoot: string,
  options: { dataDir?: string },
  spawnProcess: typeof spawn,
  label: string,
): Promise<void> {
  const uv = resolveCatalogUvExecutable(catalogDataDir(options));
  return new Promise<void>((resolve, reject) => {
    const child = spawnProcess(uv, [...args], {
      shell: false,
      windowsHide: true,
      cwd: installRoot,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    const job = installs.get(entry.id);
    if (job) job.child = child;
    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', (chunk: string) => appendLog(entry, chunk, options));
    child.stderr.on('data', (chunk: string) => appendLog(entry, chunk, options));
    let settled = false;
    const finish = (error?: Error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (error) reject(error);
      else resolve();
    };
    const timer = setTimeout(() => {
      try { child.kill(); } catch {}
      finish(new Error(`${label}超时（20 分钟），请检查网络后重试`));
    }, MCP_CATALOG_UV_INSTALL_TIMEOUT_MS);
    timer.unref?.();
    child.on('error', (error) => finish(new Error(`${label}：${error.message}`)));
    child.on('exit', (code) => code === 0
      ? finish()
      : finish(new Error(`${label}（退出码 ${code ?? 'null'}）`)));
  });
}

async function runUvCatalogInstall(
  entry: McpStdioCatalogEntry,
  options: { dataDir?: string },
  spawnProcess: typeof spawn,
): Promise<void> {
  const plan = uvCatalogInstallPlan(entry, options);
  mkdirSync(plan.installRoot, { recursive: true });
  if (plan.venvArgs) {
    appendLog(entry, plan.venvArgs.includes('--clear')
      ? '[安装器] 检测到未完成的 Python 环境，正在清理并重建。\n'
      : '[安装器] 正在创建 Python 环境。\n', options);
    await runUvCommand(entry, plan.venvArgs, plan.installRoot, options, spawnProcess, 'uv 环境创建失败');
  } else {
    appendLog(entry, '[安装器] 复用已有 Python 环境，继续安装固定版本包。\n', options);
  }
  await runUvCommand(entry, plan.packageArgs, plan.installRoot, options, spawnProcess, 'uv 包安装失败');
  if (!isCatalogInstalled(entry, options)) {
    throw new Error('uv 包安装完成，但没有找到 Windows-MCP 启动文件');
  }
}

function runNpmInstall(
  entry: McpStdioCatalogEntry,
  options: { dataDir?: string },
  registry?: string,
): Promise<void> {
  const installRoot = resolveCatalogInstallRoot(entry.id, options);
  mkdirSync(installRoot, { recursive: true });
  const npmCli = resolveNpmCliPath();
  if (!npmCli) {
    return Promise.reject(new Error('这台机器上找不到 npm，无法自动安装本地服务'));
  }
  return new Promise<void>((resolve, reject) => {
    const child = spawn(process.execPath, [npmCli, ...npmInstallArgs(entry, installRoot, registry)], {
      shell: false,
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
      cwd: installRoot,
      env: { ...process.env, npm_config_yes: 'true' },
    });
    const job = installs.get(entry.id);
    if (job) job.child = child;
    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', (chunk: string) => appendLog(entry, chunk, options));
    child.stderr.on('data', (chunk: string) => appendLog(entry, chunk, options));
    const timer = setTimeout(() => {
      try {
        child.kill();
      } catch {}
      reject(new Error('安装超时（10 分钟），请检查网络后重试'));
    }, MCP_CATALOG_INSTALL_TIMEOUT_MS);
    timer.unref?.();
    child.on('error', (error) => {
      clearTimeout(timer);
      reject(new Error(`安装失败：${error.message}`));
    });
    child.on('exit', (code) => {
      clearTimeout(timer);
      if (code === 0 && isCatalogInstalled(entry, options)) resolve();
      else reject(new Error(`安装失败（退出码 ${code ?? 'null'}）：${installs.get(entry.id)?.log.trim().slice(-600) || '没有更多信息'}`));
    });
  });
}

/**
 * 安装目录服务。幂等：装好了就直接返回，不会重复下载。
 * 首次失败且看起来是网络问题时，用国内镜像再试一次——项目启动器也是这个策略。
 */
export async function installCatalogServer(
  id: unknown,
  options: { dataDir?: string; signal?: AbortSignal } = {},
  dependencies: CatalogRuntimeDependencies = {},
): Promise<McpCatalogRuntimeStatus> {
  const entry = requireStdioCatalogEntry(id);
  options.signal?.throwIfAborted();
  if (isCatalogInstalled(entry, options)) return catalogRuntimeStatus(entry.id, options);
  const current = installs.get(entry.id);
  if (current && !current.finished) throw new Error('这个服务正在安装中，请稍候');
  const controller = new AbortController();
  installs.set(entry.id, { child: null, controller, log: '', error: null, finished: false });
  const abortInstallation = () => {
    controller.abort(options.signal?.reason instanceof Error ? options.signal.reason : new Error('安装已取消'));
    try { installs.get(entry.id)?.child?.kill(); } catch {}
  };
  options.signal?.addEventListener('abort', abortInstallation, { once: true });
  if (options.signal?.aborted) abortInstallation();
  // 旧的本地 MCP 进程可能在 Windows 上持有可执行文件；替换运行目录前先收掉它，
  // 但保留用户的启用设置，后续正常启动流程会使用新可执行文件。
  closeStdioServer(entry.id);
  let failure: Error | null = null;
  let archiveTimer: ReturnType<typeof setTimeout> | null = null;
  try {
    if (entry.installMode === 'optional-archive') {
      if (!catalogEntryAvailable(entry)) throw new Error('这个桌面控制运行包不适用于当前 Windows 架构');
      appendLog(entry, entry.id === 'windows-mcp'
        ? '[安装器] 正在下载并校验 Windows UI Automation 运行包；断线后可续传。\n'
        : '[安装器] 正在下载并校验桌面控制运行包；断线后可续传。\n', options);
      let lastProgressBytes = 0;
      const reportProgress = (receivedBytes: number, totalBytes: number) => {
        if (receivedBytes - lastProgressBytes < 2 * 1024 * 1024 && receivedBytes !== totalBytes) return;
        lastProgressBytes = receivedBytes;
        appendLog(entry, `[安装器] 运行包下载进度：${(receivedBytes / (1024 * 1024)).toFixed(1)} / ${(totalBytes / (1024 * 1024)).toFixed(1)} MB\n`, options);
      };
      archiveTimer = setTimeout(() => controller.abort(new Error('桌面控制运行包安装超过 30 分钟，请检查网络后重试')), MCP_CATALOG_ARCHIVE_INSTALL_TIMEOUT_MS);
      archiveTimer.unref?.();
      await installCatalogArchive(entry, { dataDir: catalogDataDir(options), signal: controller.signal, onProgress: reportProgress }, dependencies.archive);
      appendLog(entry, '[安装器] 下载校验和安装完成。\n', options);
    } else if (entry.installMode === 'optional-uv') {
      if (!catalogEntryAvailable(entry)) throw new Error('这个 Windows MCP 只适用于 Windows');
      const dataDir = catalogDataDir(options);
      appendLog(entry, '[安装器] 正在准备受校验的 uv 运行时；首次下载期间会持续记录进度。\n', options);
      let lastProgressBytes = 0;
      const reportProgress = (receivedBytes: number, totalBytes: number | null) => {
        if (receivedBytes - lastProgressBytes < 1024 * 1024 && receivedBytes !== totalBytes) return;
        lastProgressBytes = receivedBytes;
        const received = (receivedBytes / (1024 * 1024)).toFixed(1);
        const total = totalBytes === null ? '未知' : `${(totalBytes / (1024 * 1024)).toFixed(1)} MB`;
        appendLog(entry, `[安装器] uv 运行时下载进度：${received} / ${total}\n`, options);
      };
      await (dependencies.prepareUv || ((root, onProgress) => ensureUvPath(root, undefined, { preferBundled: true, onProgress })))(dataDir, reportProgress);
      await runUvCatalogInstall(entry, options, dependencies.spawnProcess || spawn);
    } else {
      await runNpmInstall(entry, options);
    }
  } catch (error) {
    failure = error instanceof Error ? error : new Error('安装失败');
    const log = installs.get(entry.id)?.log || '';
    if (entry.installMode === 'optional-npm' && looksLikeNetworkFailure(log) && !log.includes(NPM_MIRROR)) {
      appendLog(entry, `\n[安装器] 直连 npm 源失败，改用镜像 ${NPM_MIRROR} 重试一次\n`, options);
      try {
        await runNpmInstall(entry, options, NPM_MIRROR);
        failure = null;
      } catch (retryError) {
        failure = retryError instanceof Error ? retryError : failure;
      }
    }
  } finally {
    options.signal?.removeEventListener('abort', abortInstallation);
    if (archiveTimer) clearTimeout(archiveTimer);
    const job = installs.get(entry.id);
    if (job) {
      job.finished = true;
      job.child = null;
      job.error = failure ? failure.message : null;
    }
  }
  if (failure) throw failure;
  return catalogRuntimeStatus(entry.id, options);
}

/** 取消进行中的安装；已经下完的部分留在目录里，下次安装会接着覆盖。 */
export function cancelCatalogInstall(id: unknown) {
  const entry = requireStdioCatalogEntry(id);
  if (!entry) return false;
  const job = installs.get(entry.id);
  if (!job || job.finished) return false;
  try {
    job.child?.kill();
  } catch {}
  job.controller.abort(new Error('安装已取消'));
  job.finished = true;
  job.error = '安装已取消';
  return true;
}

type CatalogRuntimeStatusDependencies = {
  stdioStatus?: typeof stdioServerStatus;
};

export function catalogRuntimeStatus(
  id: unknown,
  options: { dataDir?: string; roots?: readonly string[] } = {},
  dependencies: CatalogRuntimeStatusDependencies = {},
): McpCatalogRuntimeStatus {
  const entry = requireStdioCatalogEntry(id);
  const job = installs.get(entry.id);
  const installed = isCatalogInstalled(entry, options);
  const enabled = catalogEntryEnabled(entry.id, options);
  const server = (dependencies.stdioStatus ?? stdioServerStatus)(entry.id);
  const browser = detectSystemBrowser();
  const browserMode = catalogEntryBrowserMode(entry.id, options);
  const installing = Boolean(job && !job.finished);
  const error = job?.error ?? null;
  // 进程只按启动那一刻的参数走：拿现在的设置再算一遍，就能看出它是不是过期的。
  // 取现在的参数失败（比如手填的浏览器路径刚被删掉）不该让状态整个拿不到，退化成「不过期」。
  let currentArgs: string[] = [];
  try {
    currentArgs = catalogServerConfig(entry, { ...options, enabled, browser, browserMode }).args || [];
  } catch {
    currentArgs = [];
  }
  const state: McpCatalogRuntimeState = !catalogEntryAvailable(entry)
    ? 'unavailable'
    : installing
    ? 'installing'
    : error && (!installed || (entry.id === 'computer-use' && process.platform === 'linux'))
      ? 'error'
    : server.running
        ? 'running'
        : installed
          ? 'installed'
          : 'not_installed';
  return {
    id: entry.id,
    name: entry.name,
    summary: entry.summary,
    version: entry.version,
    installNote: entry.installNote,
    state,
    installed,
    installing,
    running: server.running,
    pid: server.pid,
    enabled,
    needsBrowser: entry.needsBrowser,
    browser,
    browserMode,
    browserBridge: catalogBrowserBridge(entry, options),
    installRoot: resolveCatalogInstallRoot(entry.id, options),
    logTail: (job?.log || '').slice(-LOG_TAIL_CHARS),
    error,
    roots: [...(options.roots ?? [])],
    idleTimeoutMs: MCP_STDIO_IDLE_TIMEOUT_MS,
    protocol: server.protocol,
    argsStale: server.running && currentArgs.length > 0 && !sameArgs(server.args, currentArgs),
    startedBrowserPath: argValue(server.args, '--executable-path'),
  };
}

/**
 * 打开服务：先落开关，再把进程拉起来并列出工具。
 * 列工具失败不影响开关状态，但会把原因带回去（比如系统里没有可用的浏览器）。
 */
export async function startCatalogServer(
  id: unknown,
  options: { dataDir?: string; roots?: readonly string[]; signal?: AbortSignal } = {},
  dependencies: CatalogServerStartDependencies = {},
): Promise<McpCatalogRuntimeStatus> {
  options.signal?.throwIfAborted();
  const entry = requireStdioCatalogEntry(id);
  const platform = dependencies.platform ?? process.platform;
  if (!(dependencies.isAvailable ?? catalogEntryAvailable)(entry)) throw new Error('这个服务不适用于当前系统');
  if (!(dependencies.isInstalled ?? isCatalogInstalled)(entry, options)) throw new Error('这个服务还没安装完成');
  if (entry.id === 'computer-use' && platform === 'linux' && !(dependencies.isRunning ?? ((serverId) => stdioServerStatus(serverId).running))(entry.id)) {
    const activeJob = installs.get(entry.id);
    if (activeJob && !activeJob.finished) throw new Error('Linux 桌面依赖检查或安装正在进行，请稍候');
    const repairJob: InstallJob = { child: null, controller: new AbortController(), log: '', error: null, finished: false };
    installs.set(entry.id, repairJob);
    const abortRepair = () => repairJob.controller.abort(
      options.signal?.reason instanceof Error ? options.signal.reason : new Error('Linux 桌面依赖检查已取消'),
    );
    options.signal?.addEventListener('abort', abortRepair, { once: true });
    if (options.signal?.aborted) abortRepair();
    try {
      await (dependencies.repairLinuxDesktop || ensureLinuxDesktopDependencies)(
        { signal: repairJob.controller.signal, onLog: (message) => appendLog(entry, message, options) },
      );
    } catch (error) {
      repairJob.error = error instanceof Error ? error.message : 'Linux 桌面依赖检查失败';
      throw error;
    } finally {
      options.signal?.removeEventListener('abort', abortRepair);
      repairJob.finished = true;
      repairJob.child = null;
    }
  }
  const browser = detectSystemBrowser();
  const browserMode = catalogEntryBrowserMode(entry.id, options);
  const configuredBrowserExecutablePath = catalogEntryBrowserExecutablePath(entry.id, options);
  if (browserMode === 'extension') {
    if (!entry.browserExtension) throw new Error(`${entry.name}没有「接日常浏览器」这种用法`);
    const bridge = catalogBrowserBridge(entry, options);
    if (bridge && !bridge.executablePath) {
      throw new Error('没找到能接的浏览器：装一个 Chromium 系浏览器（Chrome、Edge、Brave…），或在面板里手填它的可执行文件路径');
    }
    // 扩展装没装已经有确定结论时先拦下来：否则要等第一次调用白等两分钟才报错。
    if (bridge && bridge.extensionInstalled === false) {
      throw new Error(`在「${bridge.browserName}」里没找到 Playwright Extension（查的是 ${bridge.userDataDir}）：先在它的扩展页装好并启用，或者把浏览器路径改成装了扩展的那个`);
    }
  } else if (entry.needsBrowser && !browser.channel && !configuredBrowserExecutablePath) {
    throw new Error('没有找到可用的浏览器：请先安装 Google Chrome 或 Microsoft Edge，再回来打开这个服务');
  }
  // 没有授权目录时服务会打印用法后直接退出：与其让用户看到一段 stderr，不如在这里说清楚缺什么。
  const roots = [...(options.roots ?? [])];
  if (entry.requiresRoots && !roots.length) {
    throw new Error('这个服务需要至少一个授权文件夹：先在面板里添加要开放的目录，再回来打开');
  }
  setCatalogEntryEnabled(entry.id, true, options);
  const config = catalogServerConfig(entry, { ...options, enabled: true, browser, browserMode, roots });
  try {
    await (dependencies.listTools ?? listMcpServerTools)(config, { timeouts: { list: 20_000 }, signal: options.signal });
    options.signal?.throwIfAborted();
  } catch (error) {
    setCatalogEntryEnabled(entry.id, false, options);
    const message = error instanceof Error ? error.message : '启动失败';
    const job = installs.get(entry.id);
    if (job) job.error = message;
    throw new Error(`${entry.name}启动失败：${message}`);
  }
  return catalogRuntimeStatus(entry.id, options);
}

export type AgentDesktopRuntimePreparation =
  | { state: 'ready'; installedNow: boolean; catalogId: string }
  | { state: 'unsupported'; reason: string };

export type AgentBrowserRuntimePreparation =
  | { state: 'ready'; installedNow: boolean; browserInstalledNow: boolean; catalogId: 'playwright' }
  | { state: 'disabled'; reason: string }
  | { state: 'unsupported'; reason: string };

type CatalogServerStartDependencies = {
  platform?: string;
  isAvailable?: (entry: McpStdioCatalogEntry) => boolean;
  isInstalled?: (entry: McpStdioCatalogEntry, options: { dataDir?: string }) => boolean;
  isRunning?: (id: string) => boolean;
  repairLinuxDesktop?: typeof ensureLinuxDesktopDependencies;
  listTools?: typeof listMcpServerTools;
};

type AgentDesktopRuntimePreparationDependencies = {
  platform: NodeJS.Platform;
  isAvailable: (entry: McpStdioCatalogEntry) => boolean;
  isInstalled: (entry: McpStdioCatalogEntry, options: { dataDir?: string }) => boolean;
  install: (id: string, options: { dataDir?: string; signal?: AbortSignal }) => Promise<unknown>;
  start: (id: string, options: { dataDir?: string; signal?: AbortSignal }) => Promise<unknown>;
};

type AgentBrowserRuntimePreparationDependencies = {
  platform: NodeJS.Platform;
  isAvailable: (entry: McpStdioCatalogEntry) => boolean;
  isInstalled: (entry: McpStdioCatalogEntry, options: { dataDir?: string }) => boolean;
  install: (id: string, options: { dataDir?: string; signal?: AbortSignal }) => Promise<unknown>;
  start: (id: string, options: { dataDir?: string; signal?: AbortSignal }) => Promise<unknown>;
  detectBrowser: (platform?: string) => { channel: McpCatalogBrowser | null; path: string | null };
  installBrowser: (options: { dataDir?: string; signal?: AbortSignal }) => Promise<string>;
};

async function installPlaywrightManagedChromium(options: { dataDir?: string; signal?: AbortSignal } = {}) {
  const entry = requireStdioCatalogEntry('playwright');
  const installRoot = resolveCatalogInstallRoot(entry.id, options);
  const cliCandidates = [
    path.join(installRoot, 'node_modules', 'playwright', 'cli.js'),
    path.join(installRoot, 'node_modules', '@playwright', 'mcp', 'node_modules', 'playwright', 'cli.js'),
  ];
  const playwrightCli = cliCandidates.find((candidate) => existsSync(candidate));
  if (!playwrightCli) throw new Error('Playwright MCP 已安装，但缺少随包提供的浏览器安装器');
  const browserRoot = path.join(catalogDataDir(options), 'browser', 'browsers');
  mkdirSync(browserRoot, { recursive: true });
  const env = { ...process.env, PLAYWRIGHT_BROWSERS_PATH: browserRoot };

  const run = (args: string[], label: string, recordLog = true) => new Promise<string>((resolve, reject) => {
    options.signal?.throwIfAborted();
    const child = spawn(process.execPath, args, {
      shell: false,
      windowsHide: true,
      cwd: installRoot,
      env,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    let settled = false;
    const finish = (error?: Error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      options.signal?.removeEventListener('abort', abort);
      if (error) reject(error);
      else resolve(stdout);
    };
    const abort = () => {
      try { child.kill(); } catch {}
      finish(options.signal?.reason instanceof Error ? options.signal.reason : new Error('浏览器运行时安装已取消'));
    };
    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', (chunk: string) => {
      stdout = (stdout + chunk).slice(-12_000);
      if (recordLog) appendLog(entry, chunk, options);
    });
    child.stderr.on('data', (chunk: string) => {
      stderr = (stderr + chunk).slice(-12_000);
      if (recordLog) appendLog(entry, chunk, options);
    });
    const timer = setTimeout(() => {
      try { child.kill(); } catch {}
      finish(new Error(`${label}超时（30 分钟），请检查网络后重试`));
    }, MCP_PLAYWRIGHT_BROWSER_INSTALL_TIMEOUT_MS);
    timer.unref?.();
    options.signal?.addEventListener('abort', abort, { once: true });
    if (options.signal?.aborted) abort();
    child.on('error', (error) => finish(new Error(`${label}：${error.message}`)));
    child.on('exit', (code) => code === 0
      ? finish()
      : finish(new Error(`${label}（退出码 ${code ?? 'null'}）：${(stderr || stdout).trim().slice(-800) || '没有更多信息'}`)));
  });

  appendLog(entry, '[安装器] 没检测到可用的系统浏览器，正在把 Chromium 安装到 SANMAO.AI 数据目录。\n', options);
  await run([playwrightCli, 'install', 'chromium'], 'Chromium 安装失败');
  options.signal?.throwIfAborted();
  const resolveScript = "const { createRequire } = require('node:module'); const local = createRequire(process.argv[1]); process.stdout.write(local('playwright').chromium.executablePath());";
  const executablePath = path.resolve((await run(['-e', resolveScript, playwrightCli], 'Chromium 路径读取失败', false)).trim());
  const relative = path.relative(browserRoot, executablePath);
  if (!relative || relative.startsWith('..') || path.isAbsolute(relative) || !existsSync(executablePath)) {
    throw new Error('Chromium 安装后没有找到数据目录内的浏览器可执行文件');
  }
  return executablePath;
}

/** Prepare browser automation only for explicit browser tasks, before MCP discovery. */
export async function prepareAgentBrowserRuntime(
  options: { dataDir?: string; signal?: AbortSignal } = {},
  dependencies: Partial<AgentBrowserRuntimePreparationDependencies> = {},
): Promise<AgentBrowserRuntimePreparation> {
  const platform = dependencies.platform ?? process.platform;
  const entry = requireStdioCatalogEntry('playwright');
  const runtimeOptions = { ...(options.dataDir ? { dataDir: options.dataDir } : {}) };
  const saved = readCatalogState(runtimeOptions)[entry.id];
  if (saved?.enabled === false) {
    return { state: 'disabled', reason: '浏览器控制已在 MCP 设置中关闭；本轮没有重新启用它。' };
  }
  const isAvailable = dependencies.isAvailable ?? ((candidate) => catalogEntryAvailable(candidate, platform));
  if (!isAvailable(entry)) return { state: 'unsupported', reason: `当前系统 ${platform} 没有可用的 Playwright 浏览器运行包。` };
  options.signal?.throwIfAborted();

  const isInstalled = dependencies.isInstalled ?? isCatalogInstalled;
  const installedNow = !isInstalled(entry, runtimeOptions);
  if (installedNow) await (dependencies.install ?? installCatalogServer)(entry.id, { ...runtimeOptions, ...(options.signal ? { signal: options.signal } : {}) });
  options.signal?.throwIfAborted();

  // Default extension mode requires a separate browser extension. Automatic browser tasks use an
  // isolated managed profile unless the user deliberately configured extension mode.
  if (!saved?.browserMode) setCatalogEntryBrowserMode(entry.id, 'managed', runtimeOptions);
  const browserMode = catalogEntryBrowserMode(entry.id, runtimeOptions);
  const detectedBrowser = (dependencies.detectBrowser ?? detectSystemBrowser)(platform);
  const configuredExecutable = catalogEntryBrowserExecutablePath(entry.id, runtimeOptions);
  let browserInstalledNow = false;
  if (browserMode === 'managed' && !detectedBrowser.channel && !configuredExecutable) {
    const executablePath = await (dependencies.installBrowser ?? installPlaywrightManagedChromium)(
      { ...runtimeOptions, ...(options.signal ? { signal: options.signal } : {}) },
    );
    setCatalogEntryBrowserExecutablePath(entry.id, executablePath, runtimeOptions);
    browserInstalledNow = true;
  }
  options.signal?.throwIfAborted();
  try {
    await (dependencies.start ?? startCatalogServer)(entry.id, { ...runtimeOptions, ...(options.signal ? { signal: options.signal } : {}) });
  } catch (error) {
    // startCatalogServer disables a failed service. Undo only the implicit default so a transient
    // failure can be retried on the next explicit browser task; keep a user's saved disable intact.
    if (saved?.enabled !== true) clearCatalogEntryEnabled(entry.id, runtimeOptions);
    throw error;
  }
  return { state: 'ready', installedNow, browserInstalledNow, catalogId: 'playwright' };
}

/** Prepare local desktop automation only when an Agent turn explicitly needs it. */
export async function prepareAgentDesktopRuntime(
  options: { dataDir?: string; signal?: AbortSignal } = {},
  dependencies: Partial<AgentDesktopRuntimePreparationDependencies> = {},
): Promise<AgentDesktopRuntimePreparation> {
  const platform = dependencies.platform ?? process.platform;
  const catalogId = platform === 'win32' ? 'windows-mcp' : ['linux', 'darwin'].includes(platform) ? 'computer-use' : null;
  if (!catalogId) return { state: 'unsupported', reason: `当前系统是 ${platform}，SANMAO.AI 尚未接入该系统的原生窗口控制适配器。` };
  const entry = requireStdioCatalogEntry(catalogId);
  const isAvailable = dependencies.isAvailable ?? catalogEntryAvailable;
  if (!isAvailable(entry)) {
    return { state: 'unsupported', reason: platform === 'linux'
      ? '当前 Linux 架构暂时没有可校验的桌面控制运行包。'
      : platform === 'darwin'
        ? 'macOS 桌面控制运行组件未随 SANMAO.AI 应用包安装；请重新安装包含桌面运行组件的应用版本。'
        : '当前 Windows 设备架构没有可用的桌面控制运行包。' };
  }
  options.signal?.throwIfAborted();
  const runtimeOptions = { ...(options.dataDir ? { dataDir: options.dataDir } : {}) };
  const isInstalled = dependencies.isInstalled ?? isCatalogInstalled;
  const installedNow = !isInstalled(entry, runtimeOptions);
  if (installedNow) {
    const install = dependencies.install ?? installCatalogServer;
    await install(entry.id, { ...runtimeOptions, ...(options.signal ? { signal: options.signal } : {}) });
  }
  options.signal?.throwIfAborted();
  const start = dependencies.start ?? startCatalogServer;
  await start(entry.id, { ...runtimeOptions, ...(options.signal ? { signal: options.signal } : {}) });
  return { state: 'ready', installedNow, catalogId: entry.id };
}

/** 关掉服务：先落开关，再收进程，避免「开关说关了、进程还在跑」。 */
export function stopCatalogServer(id: unknown, options: { dataDir?: string } = {}) {
  const entry = requireStdioCatalogEntry(id);
  setCatalogEntryEnabled(entry.id, false, options);
  closeStdioServer(entry.id);
  return catalogRuntimeStatus(entry.id, options);
}
