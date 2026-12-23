import { listFilesystemRoots } from './filesystem-roots';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { resolveLocalDataDir } from '@/lib/data-paths';
import { findCatalogEntry, isRemoteCatalogEntry, isStdioCatalogEntry, listCatalogServers } from './catalog';
import type { McpServerConfig } from './types';
import { matchesPluginInstallation, normalizePluginOrigin, type PluginInstallationIdentity } from '@/packages/contracts/plugin';
import { resolveRemoteMcpServer } from '@/packages/contracts/mcp';
import { createMcpConfigRepository } from '@/lib/repositories/mcp-config-repository';

export const MCP_MAX_SERVERS = 20;
export const MCP_MAX_HEADERS = 12;
export const MCP_MAX_HEADER_CHARS = 2000;
export const MCP_MAX_TOOLS_PER_SERVER = 60;
export const MCP_MAX_TOOL_NAME_LENGTH = 128;

type McpStoreOptions = { dataDir?: string; /** 只有目录条目自己的连接流程能写 catalogId，接口层不接受用户传这个字段。 */ allowCatalogId?: boolean; /** 仅从本机持久配置恢复已安装的仓库元数据。 */ allowManagedRepo?: boolean; /** 插件安装器首次导入时才能设置；本地仓库配置可以恢复。 */ allowPublicRemote?: boolean; allowPluginOrigin?: boolean; /** 同一目录插件的历史发布仓库身份，仅安装器可传入。 */ pluginInstallationIdentity?: PluginInstallationIdentity; /** Filesystem 条目的授权目录；不传就用本地存的授权清单。 */ roots?: readonly string[] };

/** 服务 id 命不命中目录条目：面板据此认出「这条是官方连接器」。 */
function catalogIdOf(value: unknown, options: { allowCatalogId?: boolean } = {}) {
  if (!options.allowCatalogId) return '';
  return findCatalogEntry(value)?.id || '';
}

/** 服务配置存本地数据目录，和技能目录同级；不写进仓库，也不进前端状态。 */
export function resolveMcpStoreFile(options: McpStoreOptions = {}) {
  const dir = options.dataDir || resolveLocalDataDir();
  return path.join(dir, 'mcp', 'servers.json');
}

export function normalizeMcpServerId(value: unknown, fallback = 'server') {
  const raw = String(value ?? '').trim().toLowerCase();
  // 工具名会拼成 <serverId>__<tool>，所以 id 必须以字母数字开头，且不能含双下划线。
  const slug = raw.replace(/[^a-z0-9_-]+/g, '-').replace(/^[-_]+|[-_]+$/g, '').replace(/__+/g, '-').slice(0, 32);
  const safe = /^[a-z0-9][a-z0-9_-]*$/.test(slug) ? slug : '';
  return safe || fallback;
}

/** 云厂商的实例元数据地址：读到就等于拿到机器上的临时凭据，任何情况下都不接。 */
const MCP_BLOCKED_METADATA_HOSTS = new Set(['metadata.google.internal', 'metadata.goog', '100.100.100.200', 'fd00:ec2::254']);

/**
 * 链路本地地址（169.254.0.0/16、fe80::/10，含 IPv4 映射写法）是元数据服务的落脚点，
 * 按字面量挡掉。这里不做 DNS 解析：解析结果随时会变，校验阶段拿到的事实不可靠。
 */
function toIpv4Literal(host: string) {
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(host)) return host;
  // URL 会把 ::ffff:169.254.169.254 归一化成 ::ffff:a9fe:a9fe，这里再还原回点分四段。
  const mapped = host.match(/^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/);
  if (!mapped) return '';
  const high = parseInt(mapped[1], 16);
  const low = parseInt(mapped[2], 16);
  return `${high >> 8}.${high & 255}.${low >> 8}.${low & 255}`;
}

function isBlockedMetadataHost(hostname: string) {
  const host = hostname.trim().toLowerCase().replace(/^\[|\]$/g, '');
  if (!host) return true;
  if (MCP_BLOCKED_METADATA_HOSTS.has(host)) return true;
  if (/^169\.254\./.test(toIpv4Literal(host))) return true;
  return /^fe[89ab][0-9a-f]:/.test(host);
}

function uniqueId(base: string, used: Set<string>) {
  if (!used.has(base)) return base;
  for (let index = 2; index < 100; index += 1) {
    const candidate = `${base}-${index}`;
    if (!used.has(candidate)) return candidate;
  }
  return `${base}-${Date.now() % 1000}`;
}

function normalizeHeaders(value: unknown) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
  const headers: Record<string, string> = {};
  for (const [key, header] of Object.entries(value as Record<string, unknown>).slice(0, MCP_MAX_HEADERS)) {
    const name = String(key || '').trim().toLowerCase();
    // 请求头只允许名字段，值里的换行会被下游 fetch 拒绝，直接挡在这里。
    if (!/^[a-z0-9-]{1,64}$/.test(name) || /^(host|content-length|connection)$/.test(name)) continue;
    // 空白值等于没配；顺便去掉首尾空白，免得把一个看起来配了的空凭据发出去。
    const text = String(header ?? '').trim().slice(0, MCP_MAX_HEADER_CHARS);
    if (!text || /[\r\n]/.test(text)) continue;
    headers[name] = text;
  }
  return Object.keys(headers).length ? headers : undefined;
}

function normalizeEnabledTools(value: unknown) {
  if (!Array.isArray(value)) return undefined;
  const names = value
    .map((item) => String(item ?? '').trim())
    .filter((item) => item && item.length <= MCP_MAX_TOOL_NAME_LENGTH)
    .slice(0, MCP_MAX_TOOLS_PER_SERVER);
  return names.length ? Array.from(new Set(names)) : undefined;
}

export function normalizeMcpServerUrl(value: unknown) {
  const url = String(value ?? '').trim();
  if (!/^https?:\/\//i.test(url)) throw new Error('MCP 服务地址必须是 http(s) 开头');
  if (url.length > 500) throw new Error('MCP 服务地址过长');
  // 只保留 URL 结构，避免把用户名密码这类信息塞进来当"地址"。
  try {
    const parsed = new URL(url);
    if (parsed.username || parsed.password) throw new Error('MCP 服务地址不能带用户名密码，请改用请求头');
    if (isBlockedMetadataHost(parsed.hostname)) throw new Error('MCP 服务地址不能是链路本地地址或云厂商的实例元数据地址');
    return parsed.toString();
  } catch (error) {
    const message = error instanceof Error ? error.message : '';
    if (message.includes('用户名密码') || message.includes('元数据')) throw error as Error;
    throw new Error('MCP 服务地址不是合法 URL');
  }
}

/** 校验并归一化一条服务配置；非法输入抛错，避免半截配置写进文件。 */
export function normalizeMcpServerInput(raw: unknown, options: { existingId?: string; usedIds?: Set<string>; allowCatalogId?: boolean; allowManagedRepo?: boolean; allowPublicRemote?: boolean; allowPluginOrigin?: boolean } = {}): McpServerConfig {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('MCP 服务配置必须是对象');
  const input = raw as Record<string, unknown>;
  const name = String(input.name ?? '').trim().slice(0, 60);
  if (!name) throw new Error('MCP 服务需要一个名称');
  const existingId = options.existingId ? normalizeMcpServerId(options.existingId) : '';
  const requestedId = existingId || normalizeMcpServerId(input.id || name, `server-${(options.usedIds?.size || 0) + 1}`);
  const used = options.usedIds || new Set<string>();
  const id = used.has(requestedId) ? uniqueId(requestedId, used) : requestedId;
  const headers = normalizeHeaders(input.headers);
  const enabledTools = normalizeEnabledTools(input.enabledTools);
  const catalogId = catalogIdOf(input.catalogId, options);
  const pluginOrigin = options.allowPluginOrigin ? normalizePluginOrigin(input.pluginOrigin) : undefined;
  const networkPolicy = options.allowPublicRemote && input.networkPolicy === 'public-https-only' ? 'public-https-only' as const : undefined;
  const managedRepo = options.allowManagedRepo && input.managedRepo && typeof input.managedRepo === 'object' && !Array.isArray(input.managedRepo)
    ? input.managedRepo as Record<string, unknown>
    : null;
  const managedStdio = Boolean(managedRepo);
  const transport = managedStdio && input.transport === 'stdio' ? 'stdio' as const : undefined;
  const command = managedStdio && typeof input.command === 'string' && path.isAbsolute(input.command) ? input.command : undefined;
  const args = managedStdio && Array.isArray(input.args) && input.args.every((item) => typeof item === 'string') ? input.args.map(String) : undefined;
  const cwd = managedStdio && typeof input.cwd === 'string' && path.isAbsolute(input.cwd) ? input.cwd : undefined;
  if (managedStdio && (!transport || !command || !args || !cwd || !existsSync(command))) throw new Error('本地 MCP 配置不完整');
  if (managedStdio && cwd && !existsSync(cwd)) throw new Error('本地 MCP 项目目录不存在');
  return {
    id,
    name,
    url: transport === 'stdio' ? `stdio://${id}` : normalizeMcpServerUrl(input.url),
    ...(networkPolicy ? { networkPolicy } : {}),
    enabled: input.enabled === undefined ? true : Boolean(input.enabled),
    allowWrite: Boolean(input.allowWrite),
    ...(headers ? { headers } : {}),
    ...(enabledTools ? { enabledTools } : {}),
    ...(input.lazy === true ? { lazy: true } : {}),
    ...(catalogId ? { catalogId } : {}),
    ...(pluginOrigin ? { pluginOrigin } : {}),
    ...(transport ? { transport, command, args, cwd } : {}),
    ...(managedRepo ? { managedRepo: {
      owner: String(managedRepo?.owner || '').slice(0, 100),
      repo: String(managedRepo?.repo || '').slice(0, 100),
      ref: String(managedRepo?.ref || '').slice(0, 200),
      url: String(managedRepo?.url || '').slice(0, 500),
      ...(managedRepo?.kind === 'node' || managedRepo?.kind === 'python' ? { kind: managedRepo.kind } : {}),
      ...(typeof managedRepo?.packageName === 'string' ? { packageName: managedRepo.packageName.slice(0, 200) } : {}),
      ...(typeof managedRepo?.packageVersion === 'string' ? { packageVersion: managedRepo.packageVersion.slice(0, 80) } : {}),
      ...(typeof managedRepo?.commit === 'string' ? { commit: managedRepo.commit.slice(0, 64) } : {}),
      ...(typeof managedRepo?.archiveSha256 === 'string' ? { archiveSha256: managedRepo.archiveSha256.slice(0, 64) } : {}),
      ...(Number.isFinite(Number(managedRepo?.installedAt)) ? { installedAt: Number(managedRepo.installedAt) } : {}),
      ...(Number.isFinite(Number(managedRepo?.lastCheckedAt)) ? { lastCheckedAt: Number(managedRepo.lastCheckedAt) } : {}),
      ...(Number.isFinite(Number(managedRepo?.lastUpdatedAt)) ? { lastUpdatedAt: Number(managedRepo.lastUpdatedAt) } : {}),
      ...(typeof managedRepo?.lastUpdateError === 'string' ? { lastUpdateError: managedRepo.lastUpdateError.slice(0, 500) } : {}),
      ...(typeof managedRepo?.autoUpdate === 'boolean' ? { autoUpdate: managedRepo.autoUpdate } : {}),
    } } : {}),
  };
}

/** 对外（前端/日志）返回的配置：请求头只留键名，值不回传。 */
export function redactMcpServer(config: McpServerConfig) {
  return {
    id: config.id,
    name: config.name,
    url: config.url,
    enabled: config.enabled,
    allowWrite: config.allowWrite,
    headerNames: Object.keys(config.headers || {}),
    hasHeaders: Boolean(Object.keys(config.headers || {}).length),
    enabledTools: config.enabledTools || [],
    lazy: config.lazy === true,
    /** 官方连接器 id：面板用它把条目和普通服务区分开（不是凭据，可以外传）。 */
    catalogId: config.catalogId || '',
    ...(config.pluginOrigin ? { pluginOrigin: config.pluginOrigin } : {}),
    managedRepo: config.managedRepo ? {
      owner: config.managedRepo.owner,
      repo: config.managedRepo.repo,
      ref: config.managedRepo.ref,
      kind: config.managedRepo.kind,
      packageName: config.managedRepo.packageName,
      packageVersion: config.managedRepo.packageVersion,
      commit: config.managedRepo.commit,
      installedAt: config.managedRepo.installedAt,
      lastCheckedAt: config.managedRepo.lastCheckedAt,
      lastUpdatedAt: config.managedRepo.lastUpdatedAt,
      lastUpdateError: config.managedRepo.lastUpdateError,
      autoUpdate: config.managedRepo.autoUpdate !== false,
    } : undefined,
  };
}

export function listMcpServers(options: McpStoreOptions = {}): McpServerConfig[] {
  // 授权目录只有一份（lib/mcp/filesystem-roots.ts）：这里补默认值，调用方不必各自记得传，
  // 否则漏传一次就等于「Filesystem 服务静默消失」，很难查。
  const roots = options.roots ?? listFilesystemRoots({ dataDir: options.dataDir });
  // 内置连接器的命令、参数和工具白名单由代码维护（lib/mcp/catalog.ts）。用户配置里如果留着同名旧副本，
  // 两边会同时生效：参数按旧的来、白名单也可能对不上代码（早期版本写进去的 browser_run_code_unsafe
  // 就是这么漏出来的）。这里按目录条目 id 认领：属于内置连接器的 id 只认代码这一份。
  const userServers = readUserMcpServers(options)
    .filter((server) => !isBuiltinStdioServerId(server.id)
      && !isBuiltinStdioServerId(server.catalogId)
      && !isLegacyWindowsMcpServer(server));
  // 同一个 id 只保留第一条：用户配置里的旧副本可能和目录条目重名。
  const seen = new Set<string>();
  const merged = [...userServers, ...listCatalogServers({ ...options, roots })].filter((server) => {
    if (seen.has(server.id)) return false;
    seen.add(server.id);
    return true;
  });
  return merged.slice(0, MCP_MAX_SERVERS);
}

/**
 * 这个 id 是不是内置的「本机」条目（stdio）：它的命令、参数和工具白名单全部由代码维护。
 *
 * 远端连接器（GitHub / Context7）不算在内——它们的地址、请求头和凭据本来就存在 servers.json 里，
 * 跟着一起丢掉的话，用户刚连上的 GitHub 会在下一次 listMcpServers 时凭空消失。
 */
function isBuiltinStdioServerId(value: unknown) {
  const entry = findCatalogEntry(value);
  return Boolean(entry && isStdioCatalogEntry(entry));
}

/** Keep the early hand-configured Windows-MCP copy from starting beside the curated connector. */
function isLegacyWindowsMcpServer(server: Pick<McpServerConfig, 'id' | 'catalogId' | 'name'>) {
  if (server.catalogId) return false;
  const id = String(server.id || '').replace(/[^a-z0-9]/gi, '').toLowerCase();
  const name = String(server.name || '').replace(/[^a-z0-9]/gi, '').toLowerCase();
  return id === 'cursortouchwindowsmcp' && (name === '' || name === 'windowsmcp');
}

/**
 * 用户自己配的服务（remote http）。
 * 目录服务（stdio）不在这份文件里，见 lib/mcp/catalog.ts：命令来自代码，不来自用户输入。
 */
function readUserMcpServers(options: McpStoreOptions = {}): McpServerConfig[] {
  const servers = createMcpConfigRepository<McpServerConfig>({ dataDir: options.dataDir }).list();
  return servers
      .map((item: unknown) => {
        try {
          // 读自己的配置文件时可以带回 catalogId：写入侧（app/api/mcp）不接受这个字段，
          // 所以只有目录条目自己的连接流程（lib/mcp/catalog-remote.ts）能写进来。
      return normalizeMcpServerInput(item, { existingId: (item as { id?: string })?.id, allowCatalogId: true, allowManagedRepo: true, allowPublicRemote: true, allowPluginOrigin: true });
        } catch {
          return null;
        }
      })
      .filter((item: McpServerConfig | null): item is McpServerConfig => Boolean(item))
      .slice(0, MCP_MAX_SERVERS);
}

export function saveMcpServers(servers: readonly McpServerConfig[], options: McpStoreOptions = {}) {
  return createMcpConfigRepository<McpServerConfig>({ dataDir: options.dataDir }).save(servers.slice(0, MCP_MAX_SERVERS));
}

export function upsertMcpServer(input: unknown, options: McpStoreOptions = {}) {
  const servers = listMcpServers(options);
  const raw = input && typeof input === 'object' && !Array.isArray(input) ? input as Record<string, unknown> : {};
  const id = String(raw.id || '').trim();
  const pluginOrigin = options.allowPluginOrigin ? normalizePluginOrigin(raw.pluginOrigin) : undefined;
  let index = id ? servers.findIndex((server) => server.id === normalizeMcpServerId(id)) : -1;
  const identity = options.pluginInstallationIdentity;
  let attachPluginOrigin = false;
  function samePluginComponent(server: McpServerConfig) {
    return Boolean(pluginOrigin?.componentId && server.pluginOrigin?.componentId === pluginOrigin.componentId
      && (identity ? matchesPluginInstallation(server.pluginOrigin, identity, pluginOrigin.pluginId) : server.pluginOrigin.key === pluginOrigin.key));
  }
  if (index < 0 && pluginOrigin?.componentId) {
    const exactIndex = servers.findIndex((server) => server.pluginOrigin?.key === identity?.key && samePluginComponent(server));
    const componentIndex = exactIndex >= 0 ? exactIndex : servers.findIndex(samePluginComponent);
    if (componentIndex >= 0) {
      const requestedUrl = normalizeMcpServerUrl(raw.url);
      if (servers[componentIndex].url !== requestedUrl) {
        throw new Error(`插件 MCP「${servers[componentIndex].name}」的地址与已保存版本不同；为避免误覆盖凭据或重复接入，请先在 MCP 面板检查该连接。`);
      }
      index = componentIndex;
    } else if (!id && typeof raw.catalogId === 'string') {
      const entry = options.allowCatalogId ? findCatalogEntry(raw.catalogId) : null;
      if (isRemoteCatalogEntry(entry) && normalizeMcpServerUrl(raw.url) === new URL(entry.url).href) {
        const existing = resolveRemoteMcpServer(servers, entry.id, new URL(entry.url).href);
        if (existing && !existing.pluginOrigin) {
          index = servers.indexOf(existing);
          attachPluginOrigin = true;
        }
      }
    }
  }
  const usedIds = new Set(servers.filter((_server, position) => position !== index).map((server) => server.id));
  if (index < 0 && servers.length >= MCP_MAX_SERVERS) throw new Error(`最多添加 ${MCP_MAX_SERVERS} 个 MCP 服务`);
  const next = normalizeMcpServerInput(input, { existingId: index >= 0 ? servers[index].id : '', usedIds, allowCatalogId: options.allowCatalogId === true, allowPublicRemote: options.allowPublicRemote === true, allowPluginOrigin: options.allowPluginOrigin === true });
  const existing = index >= 0 ? servers[index] : null;
  const merged: McpServerConfig = existing ? { ...existing, ...next, id: existing.id } : next;
  if (existing && (attachPluginOrigin || samePluginComponent(existing))) {
    // Reinstalling a plugin refreshes descriptive metadata, never a user's MCP authorization or credentials.
    if (merged.pluginOrigin && existing.pluginOrigin) merged.pluginOrigin.key = existing.pluginOrigin.key;
    if (attachPluginOrigin || existing.catalogId) merged.name = existing.name;
    merged.enabled = existing.enabled;
    merged.allowWrite = existing.allowWrite;
    if (existing.headers) merged.headers = existing.headers;
    if (existing.enabledTools) merged.enabledTools = existing.enabledTools;
    if (existing.lazy) merged.lazy = true;
    else delete merged.lazy;
  }
  const updated = existing ? servers.map((server, position) => (position === index ? merged : server)) : [...servers, merged];
  saveMcpServers(updated, options);
  return merged;
}
export function removeMcpServer(id: unknown, options: McpStoreOptions = {}) {
  const target = normalizeMcpServerId(id);
  const servers = listMcpServers(options);
  const updated = servers.filter((server) => server.id !== target);
  if (updated.length === servers.length) return false;
  saveMcpServers(updated, options);
  return true;
}

export function patchMcpServer(id: unknown, patch: { enabled?: boolean; allowWrite?: boolean; enabledTools?: unknown; lazy?: boolean; autoUpdate?: boolean }, options: McpStoreOptions = {}) {
  const target = normalizeMcpServerId(id);
  const servers = listMcpServers(options);
  const index = servers.findIndex((server) => server.id === target);
  if (index < 0) return null;
  const current = servers[index];
  const next: McpServerConfig = { ...current };
  if (typeof patch.enabled === 'boolean') next.enabled = patch.enabled;
  if (typeof patch.allowWrite === 'boolean') next.allowWrite = patch.allowWrite;
  if (patch.enabledTools !== undefined) {
    const enabledTools = normalizeEnabledTools(patch.enabledTools);
    if (enabledTools) next.enabledTools = enabledTools;
    else delete next.enabledTools;
  }
  if (typeof patch.lazy === 'boolean') {
    if (patch.lazy) next.lazy = true;
    else delete next.lazy;
  }
  if (typeof patch.autoUpdate === 'boolean' && next.managedRepo) {
    next.managedRepo = { ...next.managedRepo, autoUpdate: patch.autoUpdate };
  }
  const updated = next;
  saveMcpServers(servers.map((server, position) => (position === index ? updated : server)), options);
  return updated;
}
