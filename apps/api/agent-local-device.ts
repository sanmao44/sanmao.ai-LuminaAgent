import { randomUUID } from 'node:crypto';
import { basename, isAbsolute, relative, resolve, sep } from 'node:path';
import { localPackageName, validLocalPackageDisplayName, validLocalPackageId, validPackageVersion } from '@/packages/agent-core/local-device-request';
import { LOCAL_FILE_DOWNLOAD_MAX_BYTES, LOCAL_PACKAGE_DOWNLOAD_MAX_BYTES, LOCAL_PACKAGE_DOWNLOAD_MAX_FILES } from '@/packages/contracts/local-device';
import type { LocalDownloadDestination, LocalDeviceBinding, LocalDevicePort, LocalDeviceRequest, LocalFileDownload, LocalPackageApproval, LocalPackageDownload, LocalPackageState } from '@/packages/contracts/local-device';
import type { AgentExecutionStepListener, AgentToolStep } from '@/packages/contracts/agent-execution-step';
import type { RuntimeObserver } from '@/packages/contracts/observability';
import type { ToolDefinition, ToolGatingContext } from '@/packages/contracts/tool';
import { ToolRuntime } from '@/packages/tool-runtime/runtime';
import { createApproval, describePendingCall, toolApprovalPolicy, type McpApprovalPolicy, type PendingToolCall } from '@/lib/agent/approval';
import type { AgentAssistantCheckpointInput } from './agent-application-contract';

const context: ToolGatingContext = { fileGeneration: false, deliveryRequest: false, skillsEnabled: false,
  imageAllowed: false, mcpAdmin: false, canvas: false, commandExecution: true };
const capability = (name: string, description: string, install = false): ToolDefinition => ({
  id: `native:${name}`, name, description, source: 'native', tags: ['command'], risk: install ? 'dangerous' : 'read',
  permissions: install ? ['process', 'network', 'fs:write'] : name === 'device_package' ? ['process', 'network'] : ['fs:read'],
  gating: gating => gating.commandExecution === true,
  schema: { type: 'object', additionalProperties: false, properties: {} },
});
const installTool = capability('device_install', '安装指定版本的应用', true);
const downloadTool = { ...capability('device_download', '下载并核对本机文件或安装包', true), risk: 'write' as const };
const inspect = capability('device_package', '核对本机安装状态与软件包版本');
const localVersion: ToolDefinition = { ...inspect, description: '读取本机登记的软件版本', permissions: ['process'] };
const packageSearch: ToolDefinition = { ...inspect, id: 'native:device_package_search', name: 'device_package_search',
  description: '在本机系统已配置的软件源中按名称查找软件包', permissions: ['process', 'network'] };
const facts = capability('device_facts', '读取本机设备信息');
const applicationInventory: ToolDefinition = { ...capability('device_applications', '读取本机已登记的桌面软件清单'), permissions: ['process'] as const };
const gib = (bytes: number) => `${(bytes / 2 ** 30).toFixed(2)} GiB`;
const incomplete = (message: string) => ({ ok: true, verificationGap: 'tool_incomplete', resultState: 'partial', message });
const packageManagerName = (port: LocalDevicePort) => port.packageManager === 'apt' ? 'APT'
  : port.packageManager === 'homebrew' ? 'Homebrew' : 'WinGet';
type Options = {
  port: LocalDevicePort;
  binding: LocalDeviceBinding;
  signal: AbortSignal;
  projectDirectory?: string;
  projectWritable?: boolean;
  approvalPolicy?: McpApprovalPolicy;
  observer?: RuntimeObserver;
  onStep?: AgentExecutionStepListener;
  checkpoint?: (completed: boolean, checkpoint: AgentAssistantCheckpointInput) => Promise<void>;
};

/** A capability is bound to a parsed user request, never exposed as a generic model tool. */
async function step<T>(options: Options, tool: ToolDefinition, label: string, action: () => Promise<T>,
  success: (value: T) => boolean = () => true): Promise<T> {
  const id = randomUUID();
  const { signal, observer, checkpoint, onStep } = options;
  const metadata = { toolName: tool.name, toolCallId: id, replay: 'manual' as const };
  await checkpoint?.(false, { ...metadata, phase: 'before_tool', outcome: 'not_started' });
  signal.throwIfAborted();
  const start = Date.now();
  const report = (state: AgentToolStep['state']) => onStep?.({ id, kind: 'tool', label, toolName: tool.name, state, durationMs: Date.now() - start });
  report('running');
  let receipt: { value: T; ok: boolean } | undefined;
  let executionFailure: unknown;
  const runtime = new ToolRuntime({
    context, observer, extraTools: [tool],
    authorize: () => toolApprovalPolicy(tool.id) !== 'block' && !signal.aborted ? 'allow' : { deny: '此设备工具已停用。' },
    execute: async () => {
      try {
        const value = await action();
        receipt = { value, ok: success(value) };
        return { results: [{ role: 'tool', tool_call_id: id, content: JSON.stringify({ ok: receipt.ok }) }] };
      } catch (error) {
        executionFailure = error;
        throw error;
      }
    },
  });
  try {
    await runtime.execute({ id, function: { name: tool.name, arguments: '{}' } });
    if (!receipt) throw executionFailure instanceof Error ? executionFailure : new Error('DEVICE_NOT_EXECUTED');
    signal.throwIfAborted();
    return receipt.value;
  } finally {
    const state = signal.aborted ? 'cancelled' : receipt?.ok ? 'succeeded' : 'failed';
    report(state);
    await checkpoint?.(true, { ...metadata, phase: 'after_tool', outcome: state === 'succeeded' ? 'completed' : 'failed' });
  }
}

/** Package discovery and version reads are idempotent, so one explicit package-manager timeout can be retried safely. */
async function readOnlyStep<T>(options: Options, tool: ToolDefinition, label: string, action: () => Promise<T>,
  success: (value: T) => boolean = () => true): Promise<T> {
  try {
    return await step(options, tool, label, action, success);
  } catch (error) {
    if (options.signal.aborted || !(error instanceof Error)
      || !['WINGET_UNCONFIRMED', 'APT_UNCONFIRMED', 'APT_VERSION_UNCONFIRMED', 'BREW_UNCONFIRMED'].includes(error.message)) throw error;
    try {
      return await step(options, tool, label + '（安全重试）', action, success);
    } catch (retryError) {
      if (retryError instanceof Error && ['WINGET_UNCONFIRMED', 'APT_UNCONFIRMED', 'APT_VERSION_UNCONFIRMED', 'BREW_UNCONFIRMED'].includes(retryError.message)) {
        throw new Error('PACKAGE_MANAGER_RETRY_UNCONFIRMED');
      }
      throw retryError;
    }
  }
}

function inspectPackage(options: Options, id: string, purpose: 'inspect' | 'download' | 'install', expected?: string) {
  const tool = purpose === 'inspect' ? localVersion : inspect;
  return readOnlyStep(options, tool, expected ? '复查安装后的版本' : tool.description, async () => {
    const state = await options.port.inspect(id, options.signal, purpose);
    if (state.installed !== null && !validPackageVersion(state.installed)
      || state.available !== null && !validPackageVersion(state.available)) throw new Error('INVALID_VERSION');
    return state;
  }, (state: LocalPackageState) => !expected || expected === state.installed);
}

function isVerifiedPackageDownload(result: LocalPackageDownload) {
  if (result.status !== 'completed' || !isAbsolute(result.directory) || !Array.isArray(result.files)
    || result.files.length === 0 || result.files.length > LOCAL_PACKAGE_DOWNLOAD_MAX_FILES) return false;
  const directory = resolve(result.directory);
  const paths = new Set<string>();
  let totalBytes = 0;
  return result.files.every((file) => {
    if (!isAbsolute(file.path) || !Number.isSafeInteger(file.size) || file.size <= 0 || !/^[a-f0-9]{64}$/u.test(file.sha256)) return false;
    const canonical = resolve(file.path);
    const child = relative(directory, canonical);
    if (!child || child === '..' || child.startsWith('..' + sep) || isAbsolute(child) || paths.has(canonical)) return false;
    if (file.size > LOCAL_PACKAGE_DOWNLOAD_MAX_BYTES - totalBytes) return false;
    totalBytes += file.size;
    paths.add(canonical);
    return true;
  });
}

function isVerifiedLocalFileDownload(result: LocalFileDownload) {
  return isAbsolute(result.path) && result.path.length <= 4_096 && !/[\p{Cc}\p{Cf}]/u.test(result.path)
    && Number.isSafeInteger(result.size) && result.size > 0 && result.size <= LOCAL_FILE_DOWNLOAD_MAX_BYTES
    && /^[a-f0-9]{64}$/u.test(result.sha256);
}

function readableSize(size: number) {
  if (size < 1024) return size + ' B';
  const units = ['KiB', 'MiB', 'GiB'];
  let value = size;
  let unit = -1;
  while (value >= 1024 && unit < units.length - 1) { value /= 1024; unit += 1; }
  return value.toFixed(2) + ' ' + units[unit];
}

function localDownloadFiles(files: readonly { path: string; size: number }[]) {
  return files.map((file) => ({
    name: basename(file.path),
    mimeType: 'application/octet-stream',
    size: file.size,
    downloadUrl: '/api/agent/download?path=' + encodeURIComponent(file.path),
    streamDownload: true,
  }));
}

function downloadDestination(requested: LocalDownloadDestination | undefined, options: Options): LocalDownloadDestination | undefined {
  if (requested) return requested;
  if (!options.projectDirectory) return 'downloads';
  return options.projectWritable ? 'project' : undefined;
}

function packageDownloadDestination(requested: LocalDownloadDestination | undefined, options: Options): LocalDownloadDestination {
  // Keep the selected writable project as the default installer destination.
  // A read-only project must not block a normal device download.
  return requested || (options.projectDirectory && options.projectWritable ? 'project' : 'downloads');
}

async function diskFact(drive: string | undefined, options: Options) {
  const { root, available, total, free } = await options.port.disk(drive, options.signal);
  if (![available, total, free].every(Number.isSafeInteger) || total <= 0 || available < 0 || available > free || free > total
    || (drive && root !== `${drive}:`)) throw new Error('DISK_UNCONFIRMED');
  return `本机 ${root} 可用空间 **${gib(available)}**（${(available / total * 100).toFixed(1)}%）。已用 ${gib(total - free)}，总容量 ${gib(total)}。`;
}
function deviceFacts(request: Extract<LocalDeviceRequest, { kind: 'system' }>, options: Options) {
  const info = options.port.system();
  const details = {
    os: `系统 ${info.os}`, cpu: `处理器 ${info.cpu}，${info.threads} 个逻辑核心`,
    memory: `物理内存 ${gib(info.memory)}，当前空闲 ${gib(info.freeMemory)}`,
    uptime: `本次开机已运行 ${Math.floor(info.uptime / 3600)} 小时 ${Math.floor(info.uptime / 60) % 60} 分钟`,
  };
  return request.detail === 'all' ? Object.values(details).join('  \n') : details[request.detail];
}
export async function runDeviceTurn(request: LocalDeviceRequest, options: Options & { runId: string }): Promise<Record<string, unknown>> {
  try {
    if (request.kind === 'disk') {
      const drives = request.drives ?? [request.drive];
      if (request.drives && request.drive || drives.length === 0 || drives.length > 26
        || drives.some(drive => drive !== undefined && !/^[A-Z]$/u.test(drive))
        || new Set(drives).size !== drives.length) return incomplete('盘符请求无效，未读取本机磁盘。');
      const readings: string[] = [];
      for (const drive of drives) {
        readings.push(await step(options, facts, `读取并核对 ${drive ? `${drive}:` : '系统盘'} 容量`, () => diskFact(drive, options)));
      }
      return { ok: true, message: readings.join('\n') };
    }
    if (request.kind === 'system') {
      const message = await step(options, facts, facts.description, async () => deviceFacts(request, options));
      return { ok: true, message };
    }
    if (request.kind === 'applications') {
      if (toolApprovalPolicy(applicationInventory.id) === 'block') return incomplete('本机软件清单读取已停用，未读取设备。');
      const names = await step(options, applicationInventory, applicationInventory.description, async () => {
        const items = await options.port.applications(options.signal);
        if (!Array.isArray(items) || !items.every(item => typeof item === 'string' && item.trim())) throw new Error('INVALID_INVENTORY');
        return items;
      });
      const summary = '本机已登记的桌面软件共 ' + names.length + ' 项';
      const scope = '按 Windows 卸载登记名称去重，未登记的便携软件不计入。';
      if (request.detail !== 'list' || !names.length) return { ok: true, message: summary + '。' + scope };
      const visible = names.slice(0, 40).map(name => '- `' + name.replace(/[\p{Cc}\p{Cf}\x60]/gu, ' ').trim().slice(0, 160) + '`');
      const omitted = names.length > visible.length ? '\n另有 ' + (names.length - visible.length) + ' 项未展开。' : '';
      return { ok: true, message: summary + '。' + scope + '\n' + visible.join('\n') + omitted };
    }
    if (request.kind === 'file') {
      if (toolApprovalPolicy(downloadTool.id) === 'block') return incomplete('本机文件下载策略不允许此次操作，未下载。');
      const destination = downloadDestination(request.destination, options);
      if (!destination) return incomplete('当前项目文件夹为只读，文件未下载到其他位置。请启用该项目的写入权限，或明确指定下载到本机下载目录/桌面。');
      const receipt = await step(options, downloadTool, '下载用户提供的文件并核对本机落盘结果',
        () => options.port.downloadFile(request.url, options.signal, destination, options.projectDirectory), isVerifiedLocalFileDownload);
      if (!isVerifiedLocalFileDownload(receipt)) return incomplete('文件下载回执未通过落盘核验；未报告下载完成。');
      return { ok: true, message: `已下载并核对 ${basename(receipt.path)}（${readableSize(receipt.size)}，SHA-256 ${receipt.sha256}）。保存位置：${receipt.path}`,
        files: localDownloadFiles([receipt]),
        downloadedFiles: [{ path: receipt.path, size: receipt.size, sha256: receipt.sha256 }] };
    }
    const { action } = request;
    const manager = packageManagerName(options.port);
    let packageId: string;
    let name: string | undefined;
    let packageQuery: string | undefined;
    if ('packageQuery' in request) {
      if (toolApprovalPolicy(packageSearch.id) === 'block' || !options.port.resolvePackage) {
        return incomplete('软件包发现能力不可用或已停用，未继续安装或下载。');
      }
      packageQuery = request.packageQuery;
      packageId = '';
    } else {
      packageId = request.packageId;
      name = localPackageName(packageId);
    }
    if (!packageId && packageQuery === undefined || !name && packageQuery === undefined
      || action === 'install' && toolApprovalPolicy(installTool.id) === 'block'
      || action === 'download' && toolApprovalPolicy(downloadTool.id) === 'block') {
      return incomplete(action === 'download' ? '本机下载策略不允许此次操作，未下载。' : '本机安装策略不允许此次操作，未执行安装。');
    }
    if (toolApprovalPolicy(inspect.id) === 'block') return incomplete('本机软件版本检查已停用，未执行操作。');
    if (options.approvalPolicy === 'full' && options.port.preparePackageManager) {
      const tool = action === 'install' ? installTool : downloadTool;
      await step(options, tool, `检查并准备本机 ${manager} 包管理器`, () => options.port.preparePackageManager!(options.signal));
    }
    if (packageQuery !== undefined) {
      const query = packageQuery;
      const lookup = await readOnlyStep(options, packageSearch, `在本机 ${manager} 软件源中查找“${query}”`,
        () => options.port.resolvePackage!(query, options.signal));
      if (!lookup || typeof lookup.complete !== 'boolean' || !Array.isArray(lookup.matches) || lookup.matches.length > 50
        || lookup.matches.some(candidate => !validLocalPackageId(candidate?.packageId) || !validLocalPackageDisplayName(candidate?.name))) {
        return incomplete(`${manager} 返回的软件包身份信息不完整，无法安全核对；未执行安装或下载。`);
      }
      if (!lookup.complete) return incomplete(`${manager} 搜索结果达到安全上限，无法确认唯一软件包；未执行安装或下载。请补充更完整的软件名称。`);
      const candidates = lookup.matches;
      if (candidates.length !== 1) {
        const detail = candidates.length
          ? '找到多个同名软件包，请回复其中一个精确包 ID 后继续：\n' + candidates.slice(0, 5).map(candidate => '- ' + candidate.name + ' (' + candidate.packageId + ')').join('\n')
          : `本机 ${manager} 软件源中没有找到名称完全匹配的软件包。`;
        return incomplete(detail + ' 未执行安装或下载。');
      }
      packageId = candidates[0].packageId;
      name = candidates[0].name;
    } else if (action === 'install' && name && options.port.resolvePackage
      && toolApprovalPolicy(packageSearch.id) !== 'block') {
      // Curated IDs can become stale while their public product name remains stable.
      // Rebind them before an install. Download uses the exact curated ID directly.
      const currentName = name;
      const pinnedId = packageId;
      const lookup = await readOnlyStep(options, packageSearch, `复核“${currentName}”在本机 ${manager} 软件源中的身份`,
        () => options.port.resolvePackage!(currentName, options.signal));
      if (!lookup || typeof lookup.complete !== 'boolean' || !Array.isArray(lookup.matches) || lookup.matches.length > 50
        || lookup.matches.some(candidate => !validLocalPackageId(candidate?.packageId) || !validLocalPackageDisplayName(candidate?.name))) {
        return incomplete(`${manager} 返回的软件包身份信息不完整，无法安全核对；未执行安装或下载。`);
      }
      if (!lookup.complete) return incomplete(`${manager} 搜索结果达到安全上限，无法确认唯一软件包；未执行安装或下载。`);
      if (lookup.matches.length === 1) {
        packageId = lookup.matches[0].packageId;
        name = lookup.matches[0].name;
      } else if (lookup.matches.length > 1) {
        const pinned = lookup.matches.find(candidate => candidate.packageId.toLowerCase() === pinnedId.toLowerCase());
        if (pinned) name = pinned.name;
        else return incomplete(`${manager} 源返回多个可能的软件包，无法核对原产品身份；未执行安装或下载。`);
      }
    }
    if (action === 'download') {
      const destination = packageDownloadDestination(request.destination, options);
      const download = (label: string) => step(options, downloadTool, label,
        () => options.port.download(packageId, undefined, options.signal, destination, options.projectDirectory), isVerifiedPackageDownload);
      let receipt = await download(`从已核验的 ${manager} 源下载 ${name} 当前版本`);
      let retried = false;
      if (receipt.status === 'failed' && receipt.retryable === true && receipt.cleanup === 'removed') {
        retried = true;
        receipt = await download('下载失败且临时文件已清理，正在安全重试 ' + name);
      }
      if (!isVerifiedPackageDownload(receipt)) {
        if (receipt.status === 'unknown') return incomplete(receipt.directory && isAbsolute(receipt.directory)
          ? '下载状态无法确认，未自动重试；部分文件可能保留在 ' + receipt.directory + '。核对该目录后再重试，避免重复下载。'
          : '下载状态无法确认，未自动重试，避免重复下载。');
        if (receipt.retryable === true && receipt.cleanup === 'removed') return incomplete('同一软件包重试后仍未通过完整性核验；不完整下载文件已清理，未将其报告为可用安装包。');
        if (receipt.retryable === true && receipt.cleanup === 'failed') return incomplete(receipt.directory && isAbsolute(receipt.directory)
          ? `${manager} 明确失败，未能确认清理临时文件；为避免重复下载未重试。请检查 ${receipt.directory}。`
          : `${manager} 明确失败，未能确认清理临时文件；为避免重复下载未重试。`);
        const prefix = retried ? '自动重试后仍未通过完整性核验' : '下载未通过完整性核验';
        return incomplete(receipt.directory && isAbsolute(receipt.directory)
          ? prefix + '；文件保留在 ' + receipt.directory + '，未将其报告为可用安装包。'
          : prefix + '，未将其报告为可用安装包。');
      }
      const entries = receipt.files.slice(0, 8).map(file => '- ' + file.path + '（' + readableSize(file.size) + '，SHA-256 ' + file.sha256 + '）');
      const more = receipt.files.length > entries.length ? '\n另有 ' + (receipt.files.length - entries.length) + ' 个文件。' : '';
      return { ok: true, message: `已下载并核对 ${name} 当前版本（来源：已核验的 ${manager} 源）。文件保存在：${receipt.directory}\n${entries.join('\n')}${more}`,
        files: localDownloadFiles(receipt.files),
        downloadedFiles: receipt.files };
    }
    const { installed, available } = await inspectPackage(options, packageId, action);
    if (installed) return { ok: true, message: '已核实本机已安装 ' + name + ' ' + installed + '，没有重复安装或升级。' };
    if (action === 'inspect') return { ok: true, message: '本机已登记的软件中未找到与 ' + name + ' 完全匹配的条目。' };
    if (!available) return incomplete('没有核实可用的精确版本，未安装。');
    if (options.approvalPolicy === 'full') {
      return executeDeviceInstall({ packageId, version: available, binding: options.binding, displayName: name }, options);
    }
    const pending: PendingToolCall = { callId: randomUUID(), name: installTool.name, toolId: installTool.id, toolName: '安装应用',
      serverId: 'native', serverName: '本机 · ' + manager, args: {}, readOnly: false, risk: 'dangerous',
      reason: options.port.packageManager === 'homebrew'
        ? '只安装目标应用；Homebrew 还可能安装或更新它所需的依赖。'
        : '只允许本次指定版本的安装，不会自动升级其他软件。',
      deviceInstall: { packageId, version: available, binding: options.binding, displayName: name } };
    options.signal.throwIfAborted();
    const approval = createApproval({ assistantRunId: options.runId, provider: '', model: '', messages: [],
      assistant: { content: null, tool_calls: [] }, executed: [], pending: [pending], gating: context });
    const message = '已核对软件来源和本机状态。确认后将下载并安装 ' + name + ' ' + available + '。';
    return { ok: true, needsApproval: true, message, approval: { id: approval.id, expiresAt: approval.expiresAt, message, calls: [describePendingCall(pending)] } };
  } catch (error) {
    options.signal.throwIfAborted();
    if (request.kind === 'package' && error instanceof Error && ['WINGET_RETRY_UNCONFIRMED', 'PACKAGE_MANAGER_RETRY_UNCONFIRMED'].includes(error.message)) {
      const action = request.action === 'download' ? '下载' : '安装';
      return incomplete(`${packageManagerName(options.port)} 包发现或版本检查连续两次没有返回明确结果；安全重试已完成，仍未${action}`
        + '。任务记录已保留，网络或软件源恢复后可以继续。');
    }
    if (request.kind === 'package' && ['WINGET_UNAVAILABLE', 'WINGET_REPAIR_FAILED', 'WINGET_REPAIR_UNCONFIRMED',
      'APT_UNAVAILABLE', 'BREW_UNAVAILABLE', 'BREW_UPDATE_FAILED', 'BREW_INSTALL_DOWNLOAD_FAILED', 'BREW_INSTALLER_INVALID',
      'BREW_INSTALL_FAILED', 'BREW_INSTALL_UNCONFIRMED', 'BREW_PRIVILEGE_REQUIRED'].includes(
      error instanceof Error ? error.message : '',
    )) {
      const action = request.action === 'download' ? '下载' : '安装';
      const manager = packageManagerName(options.port);
      return incomplete(options.approvalPolicy === 'full'
        ? `${manager} 尚未就绪，自动修复或来源核验未完成；未继续${action}。`
        : `${manager} 尚未就绪，未继续${action}。`);
    }
    return incomplete(request.kind === 'applications'
      ? '未能读取本机已登记的桌面软件列表，请检查本机注册表访问权限。'
      : request.kind === 'file' ? '通用文件下载未完成，未将文件报告为已保存。请检查链接是否为可直接访问的 HTTPS 文件地址，或检查本机网络和下载目录权限。'
      : request.kind === 'package' && request.action === 'inspect' ? '未能从本机软件登记中确认安装版本。'
      : request.kind === 'package' && request.action === 'download'
        ? `未能核实软件来源或本机下载目录；没有确认安装包已下载。请检查 ${packageManagerName(options.port)} 与网络。`
        : request.kind === 'package' ? `未能核实本机安装状态或 ${packageManagerName(options.port)} 软件源。未执行安装，请检查包管理器与网络。`
          : '未能读取指定设备信息，请检查盘符和本机访问权限。');
  }
}

export async function executeDeviceInstall(request: LocalPackageApproval, options: Options): Promise<Record<string, unknown>> {
  const { packageId, version } = request;
  const name = localPackageName(packageId) ?? request.displayName;
  if (!validLocalPackageId(packageId) || !validLocalPackageDisplayName(name) || !validPackageVersion(version)
    || request.binding?.origin !== options.binding.origin || request.binding.owner !== options.binding.owner
    || toolApprovalPolicy(installTool.id) === 'block') return { ok: false, message: '授权或软件包信息已变化，未执行安装。' };
  let attempted = false;
  try {
    const before = await inspectPackage(options, packageId, 'install');
    if (before.installed) return { ok: true, message: `已核实 ${name} ${before.installed} 已安装，未重复安装。` };
    if (before.available !== version) return { ok: false, message: '可用版本已变更，原确认作废，未执行安装。' };
    const receipt = await step(options, installTool, `安装 ${name} ${version}`, async () => {
      attempted = true;
      const outcome = await options.port.install(packageId, version, options.signal);
      const after = await inspectPackage(options, packageId, 'install', version);
      return { outcome, after };
    }, result => result.after.installed === version);
    if (receipt.after.installed === version) {
      const note = receipt.outcome === 'completed' ? '' : '（安装器回执异常，但本机版本已核实）';
      return { ok: true, message: `安装完成${note}。已从本机重新读取并核实 ${name} ${version}。` };
    }
    return { ok: false, verificationGap: 'unconfirmed', message: `安装结果未通过核验。${receipt.after.installed ? `实际检测到 ${name} ${receipt.after.installed}。` : '暂未检测到对应版本。'}请先检查本机状态，未重复安装。` };
  } catch (error) {
    if (error instanceof Error && error.message === 'APT_PRIVILEGE_REQUIRED') {
      return { ok: false, verificationGap: 'unconfirmed', message: `本机包安装需要系统管理员授权。未完成安装，也未自动重复执行；请在 Linux 系统授权后重新运行。` };
    }
    if (error instanceof Error && error.message === 'APT_ELEVATION_UNAVAILABLE') {
      return { ok: false, verificationGap: 'unconfirmed', message: '本机没有可用的非交互管理员授权程序，未完成安装，也未自动重复执行。' };
    }
    return { ok: false, verificationGap: 'unconfirmed', message: attempted ? '安装回执未确认，请检查本机应用列表，未自动重试。' : '未能完成安装前检查，未执行安装。' };
  }
}
