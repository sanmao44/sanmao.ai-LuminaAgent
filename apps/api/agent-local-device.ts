import { randomUUID } from 'node:crypto';
import { isAbsolute, relative, resolve, sep } from 'node:path';
import { localPackageName, validLocalPackageDisplayName, validLocalPackageId, validPackageVersion } from '@/packages/agent-core/local-device-request';
import { LOCAL_PACKAGE_DOWNLOAD_MAX_BYTES, LOCAL_PACKAGE_DOWNLOAD_MAX_FILES } from '@/packages/contracts/local-device';
import type { LocalDeviceBinding, LocalDevicePort, LocalDeviceRequest, LocalPackageApproval, LocalPackageDownload, LocalPackageState } from '@/packages/contracts/local-device';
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
const downloadTool = { ...capability('device_download', '下载并核对本机安装包', true), risk: 'write' as const };
const inspect = capability('device_package', '核对本机安装状态与软件包版本');
const localVersion: ToolDefinition = { ...inspect, description: '读取本机登记的软件版本', permissions: ['process'] };
const packageSearch: ToolDefinition = { ...inspect, id: 'native:device_package_search', name: 'device_package_search',
  description: '在本机受信任软件源中按名称查找软件包', permissions: ['process', 'network'] };
const facts = capability('device_facts', '读取本机设备信息');
const applicationInventory: ToolDefinition = { ...capability('device_applications', '读取本机已登记的桌面软件清单'), permissions: ['process'] as const };
const gib = (bytes: number) => `${(bytes / 2 ** 30).toFixed(2)} GiB`;
const incomplete = (message: string) => ({ ok: true, verificationGap: 'tool_incomplete', resultState: 'partial', message });
type Options = {
  port: LocalDevicePort;
  binding: LocalDeviceBinding;
  signal: AbortSignal;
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
  const runtime = new ToolRuntime({
    context, observer, extraTools: [tool],
    authorize: () => toolApprovalPolicy(tool.id) !== 'block' && !signal.aborted ? 'allow' : { deny: '此设备工具已停用。' },
    execute: async () => {
      const value = await action();
      receipt = { value, ok: success(value) };
      return { results: [{ role: 'tool', tool_call_id: id, content: JSON.stringify({ ok: receipt.ok }) }] };
    },
  });
  try {
    await runtime.execute({ id, function: { name: tool.name, arguments: '{}' } });
    if (!receipt) throw new Error('DEVICE_NOT_EXECUTED');
    signal.throwIfAborted();
    return receipt.value;
  } finally {
    const state = signal.aborted ? 'cancelled' : receipt?.ok ? 'succeeded' : 'failed';
    report(state);
    await checkpoint?.(true, { ...metadata, phase: 'after_tool', outcome: state === 'succeeded' ? 'completed' : 'failed' });
  }
}

function inspectPackage(options: Options, id: string, purpose: 'inspect' | 'download' | 'install', expected?: string) {
  const tool = purpose === 'inspect' ? localVersion : inspect;
  return step(options, tool, expected ? '复查安装后的版本' : tool.description, async () => {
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

function readableSize(size: number) {
  if (size < 1024) return size + ' B';
  const units = ['KiB', 'MiB', 'GiB'];
  let value = size;
  let unit = -1;
  while (value >= 1024 && unit < units.length - 1) { value /= 1024; unit += 1; }
  return value.toFixed(2) + ' ' + units[unit];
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
  const packageManagerName = options.port.packageManager === 'homebrew' ? 'Homebrew' : 'WinGet';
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
    const { action } = request;
    const manager = packageManagerName;
    if (options.port.packageManager === 'homebrew' && options.port.preparePackageManager) {
      const canPrepareForPackageAction = (action === 'install' || action === 'download') && options.approvalPolicy === 'full'
        && toolApprovalPolicy(action === 'install' ? installTool.id : downloadTool.id) !== 'block'
        && (!('packageQuery' in request) || toolApprovalPolicy(packageSearch.id) !== 'block' && Boolean(options.port.resolvePackage));
      await step(options, canPrepareForPackageAction ? action === 'install' ? installTool : downloadTool : packageSearch,
        canPrepareForPackageAction ? '检查并准备 Homebrew' : '检查本机 Homebrew',
        () => options.port.preparePackageManager!(options.signal, { installIfMissing: canPrepareForPackageAction }));
    }
    let packageId: string;
    let name: string | undefined;
    if ('packageQuery' in request) {
      if (toolApprovalPolicy(packageSearch.id) === 'block' || !options.port.resolvePackage) {
        return incomplete('软件包发现能力不可用或已停用，未继续安装或下载。');
      }
      const lookup = await step(options, packageSearch, '在本机受信任软件源中查找“' + request.packageQuery + '”',
        () => options.port.resolvePackage!(request.packageQuery, options.signal));
      if (!lookup || typeof lookup.complete !== 'boolean' || !Array.isArray(lookup.matches) || lookup.matches.length > 50
        || lookup.matches.some(candidate => !validLocalPackageId(candidate?.packageId) || !validLocalPackageDisplayName(candidate?.name)
          || candidate?.exactMatch !== undefined && typeof candidate.exactMatch !== 'boolean')) {
        return incomplete('软件源返回的软件包身份信息不完整，无法安全核对；未执行安装或下载。');
      }
      if (!lookup.complete) return incomplete('软件源搜索结果达到安全上限，无法确认唯一软件包；未执行安装或下载。请补充更完整的软件名称。');
      const candidates = lookup.matches;
      if (candidates.some(candidate => candidate.exactMatch === false)) {
        const detail = '只找到名称相近的候选项，请核对并回复一个精确包 ID 后继续：\n'
          + candidates.slice(0, 5).map(candidate => '- ' + candidate.name + ' (' + candidate.packageId + ')').join('\n');
        return incomplete(detail + ' 未执行安装或下载。');
      }
      if (candidates.length !== 1) {
        const detail = candidates.length
          ? '找到多个候选软件包，请回复其中一个精确包 ID 后继续：\n' + candidates.slice(0, 5).map(candidate => '- ' + candidate.name + ' (' + candidate.packageId + ')').join('\n')
          : '受信任软件源中没有找到匹配的软件包。';
        return incomplete(detail + ' 未执行安装或下载。');
      }
      packageId = candidates[0].packageId;
      name = candidates[0].name;
    } else {
      packageId = request.packageId;
      name = localPackageName(packageId);
    }
    if (!validLocalPackageId(packageId) || !name || action === 'install' && toolApprovalPolicy(installTool.id) === 'block'
      || action === 'download' && toolApprovalPolicy(downloadTool.id) === 'block') {
      return incomplete(action === 'download' ? '本机下载策略不允许此次操作，未下载。' : '本机安装策略不允许此次操作，未执行安装。');
    }
    if (toolApprovalPolicy(inspect.id) === 'block') return incomplete('本机软件版本检查已停用，未执行操作。');
    if (options.approvalPolicy === 'full' && options.port.packageManager !== 'homebrew' && options.port.preparePackageManager) {
      const tool = action === 'install' ? installTool : downloadTool;
      await step(options, tool, `检查并准备本机 ${manager} 包管理器`, () => options.port.preparePackageManager!(options.signal));
    }
    const { installed, available } = await inspectPackage(options, packageId, action);
    if (action !== 'download' && installed) return { ok: true, message: '已核实本机已安装 ' + name + ' ' + installed + '，没有重复安装或升级。' };
    if (action === 'inspect') return { ok: true, message: '本机软件登记中未找到与 ' + name + ' 完全匹配的条目。' };
    if (!available) return incomplete(action === 'download' ? '没有核实可用的精确版本，未开始下载。' : '没有核实可用的精确版本，未安装。');
    if (action === 'download') {
      const receipt = await step(options, downloadTool, '下载并校验 ' + name + ' ' + available, () => options.port.download(packageId, available, options.signal, request.destination), isVerifiedPackageDownload);
      if (!isVerifiedPackageDownload(receipt)) {
        return incomplete(receipt.directory && isAbsolute(receipt.directory)
          ? '下载结果未通过完整性核验；部分文件保留在 ' + receipt.directory + '，未将其报告为可用安装包。'
          : '下载结果未通过完整性核验，未将其报告为可用安装包。');
      }
      const entries = receipt.files.slice(0, 8).map(file => '- ' + file.path + '（' + readableSize(file.size) + '，SHA-256 ' + file.sha256 + '）');
      const more = receipt.files.length > entries.length ? '\n另有 ' + (receipt.files.length - entries.length) + ' 个文件。' : '';
      return { ok: true, message: '已下载并核对 ' + name + ' ' + available + '。文件保存在：' + receipt.directory + '\n' + entries.join('\n') + more, downloadedFiles: receipt.files };
    }
    if (options.approvalPolicy === 'full') {
      return executeDeviceInstall({ packageId, version: available, binding: options.binding, displayName: name }, options);
    }
    const pending: PendingToolCall = { callId: randomUUID(), name: installTool.name, toolId: installTool.id, toolName: '安装应用',
      serverId: 'native', serverName: '本机 · ' + manager, args: {}, readOnly: false, risk: 'dangerous',
      reason: '只允许本次指定版本的安装，不会自动升级其他软件。',
      deviceInstall: { packageId, version: available, binding: options.binding, displayName: name } };
    options.signal.throwIfAborted();
    const approval = createApproval({ assistantRunId: options.runId, provider: '', model: '', messages: [],
      assistant: { content: null, tool_calls: [] }, executed: [], pending: [pending], gating: context });
    const message = '已核对软件来源和本机状态。确认后将下载并安装 ' + name + ' ' + available + '。';
    return { ok: true, needsApproval: true, message, approval: { id: approval.id, expiresAt: approval.expiresAt, message, calls: [describePendingCall(pending)] } };
  } catch (error) {
    options.signal.throwIfAborted();
    const code = error instanceof Error ? error.message : '';
    if (request.kind === 'package' && code === 'HOMEBREW_BOOTSTRAP_PRIVILEGE_REQUIRED') {
      const actionLabel = request.action === 'download' ? '下载' : '安装';
      return incomplete('已尝试准备 Homebrew，但系统没有提供所需的管理员权限；未继续' + actionLabel + '目标软件。请先在系统中授权管理员权限后重试。');
    }
    if (request.kind === 'package' && code === 'HOMEBREW_BOOTSTRAP_UNSUPPORTED') {
      return incomplete('当前系统或架构不受 Homebrew 自动安装器支持；未继续安装目标软件。');
    }
    if (request.kind === 'package' && code === 'HOMEBREW_UNAVAILABLE') {
      const canPrepare = options.approvalPolicy === 'full' && (request.action === 'install' || request.action === 'download');
      const actionLabel = request.action === 'download' ? '下载' : '安装';
      return incomplete(canPrepare
        ? `Homebrew 未能准备就绪；未继续${actionLabel}目标软件。请检查网络、系统架构和安装器权限后重试。`
        : '本机未检测到 Homebrew。只有完全访问下明确要求的软件安装或下载任务会自动尝试准备包管理器；当前未安装系统组件。');
    }
    if (request.kind === 'package' && code === 'HOMEBREW_CASK_UNSUPPORTED') {
      return incomplete('Linux 本机只支持 Homebrew Formula，Cask 仅支持 macOS；未执行安装。');
    }
    if (request.kind === 'package' && code.startsWith('HOMEBREW_')) {
      return incomplete('Homebrew 未能核实软件来源、版本或安装结果；未把操作报告为成功。请检查本机 Homebrew 与网络状态。');
    }
    if (request.kind === 'package' && ['WINGET_UNAVAILABLE', 'WINGET_REPAIR_FAILED', 'WINGET_REPAIR_UNCONFIRMED'].includes(code)) {
      const action = request.action === 'download' ? '下载' : '安装';
      return incomplete(options.approvalPolicy === 'full'
        ? `WinGet 尚未就绪，自动修复或来源核验未完成；未继续${action}。`
        : `WinGet 尚未就绪，未继续${action}。`);
    }
    return incomplete(request.kind === 'applications'
      ? '未能读取本机已登记的桌面软件列表，请检查本机注册表访问权限。'
      : request.kind === 'package' && request.action === 'inspect' ? '未能从本机软件登记中确认安装版本。'
      : request.kind === 'package' && request.action === 'download'
        ? '未能核实软件来源或本机下载目录；没有确认安装包已下载。请检查本机软件源与网络。'
        : request.kind === 'package' ? `未能核实本机安装状态或 ${packageManagerName} 来源。未执行安装，请检查本机软件源与网络。`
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
  } catch {
    return { ok: false, verificationGap: 'unconfirmed', message: attempted ? '安装回执未确认，请检查本机应用列表，未自动重试。' : '未能完成安装前检查，未执行安装。' };
  }
}
