import { createHash } from 'node:crypto';
import { MCP_MAX_TOOL_NAME_LENGTH, MCP_MAX_TOOLS_PER_SERVER, listMcpServers } from './store';
import { listMcpServerTools } from './client';
import type { McpTimeouts } from './client';
import type { McpRemoteTool, McpServerConfig } from './types';
import type { McpDiscoveryIssue } from '@/packages/contracts/mcp';
import { filesystemTextRangeProperties, usesFilesystemTextRange } from './filesystem-text-lines';
import { isFilesystemEditCall } from './filesystem-edit';
import { filesystemTextSearchSchema } from './filesystem-search';
import { catalogWritePolicy, catalogWriteToolProblem, findCatalogEntry } from './catalog';
import { isValidToolName, type ToolDefinition } from '@/lib/tools/registry';

/** 模型工具名保留服务命名空间；调用身份来自 MCP 元数据。 */
export const MCP_TOOL_SEPARATOR = '__';
export const MCP_TOOL_CACHE_TTL_MS = 60_000;
export const MCP_MAX_TOOL_DESCRIPTION_CHARS = 600;
export const MCP_MAX_TOOL_SCHEMA_CHARS = 12_000;
/** 一轮对话里最多下发多少个 MCP 工具，以及它们的参数结构合计多大。 */
export const MCP_MAX_TOOL_DEFINITIONS_PER_TURN = 48;
export const MCP_MAX_SCHEMA_CHARS_PER_TURN = 60_000;

export function mcpToolId(serverId: string, toolName: string) {
  const original = `${serverId}${MCP_TOOL_SEPARATOR}${toolName}`;
  if (isValidToolName(original)) return original;
  // Stored server IDs begin with a letter or digit. This namespace cannot
  // reuse an old model name, even if a service publishes the alias as a tool.
  const prefix = `_${serverId}${MCP_TOOL_SEPARATOR}`;
  const digest = createHash('sha256').update(original).digest('hex').slice(0, 16);
  const label = toolName.replaceAll('.', '-').slice(0, 64 - prefix.length - digest.length - 1);
  return `${prefix}${label}-${digest}`;
}

/**
 * 任何来源都不下发的工具。
 *
 * browser_run_code_unsafe 可以在 MCP 服务进程里跑任意 JS；PowerShell 和 Registry
 * 则提供原始系统访问。即使旧的手动连接器把这些名称放进白名单，也不能下发给模型。
 */
export const MCP_FORBIDDEN_TOOLS: ReadonlySet<string> = new Set(['browser_run_code_unsafe']);

function isForbiddenMcpTool(server: McpServerConfig, name: string) {
  if (MCP_FORBIDDEN_TOOLS.has(name)) return true;
  const serverIdentity = `${server.catalogId || ''} ${server.id} ${server.name}`.replace(/[^a-z0-9]/gi, '').toLowerCase();
  if (!serverIdentity.includes('windowsmcp') && !serverIdentity.includes('cursortouch')) return false;
  const normalized = name.replace(/[^a-z0-9]/gi, '').toLowerCase();
  return normalized.includes('powershell') || normalized.includes('registry');
}

function mcpToolDescription(server: McpServerConfig, tool: McpRemoteTool, modelName: string) {
  const upstream = String(tool.description || tool.title || tool.name).trim();
  const serverIdentity = `${server.catalogId || ''} ${server.id} ${server.name}`.replace(/[^a-z0-9]/gi, '').toLowerCase();
  const isWindowsMcp = serverIdentity.includes('windowsmcp');
  const guidance = isWindowsMcp && tool.name === 'windows_click'
    ? 'FlaUI windows_click: use the ref from a fresh windows_snapshot; omit coordinates so UI Automation can use Invoke/Toggle/Selection patterns in the background. If the target exposes no supported pattern, the upstream tool may fall back to real mouse input. '
    : isWindowsMcp && tool.name === 'windows_fill'
      ? 'FlaUI windows_fill: prefer a fresh snapshot ref and ValuePattern for background entry. Some controls fall back to keyboard focus and typing; verify the returned value and do not claim background-only execution when the provider lacks UIA support. '
      : isWindowsMcp && tool.name === 'windows_launch'
        ? 'FlaUI windows_launch starts an application without moving the mouse. Confirm the new window with a fresh windows_snapshot. '
        : isWindowsMcp && tool.name === 'App'
    ? 'Windows-MCP App: for a known absolute .exe, prefer mode="launch_executable" with executable set to that file and args as a string array. The executable must exist and be a real application; never pass PowerShell, a shell command, or a relative path. .msc and .cpl files are not executable paths: launch them through C:\\Windows\\System32\\mmc.exe with the file as an argument. Device Manager example: executable="C:\\Windows\\System32\\mmc.exe", args=["C:\\Windows\\System32\\devmgmt.msc"]. Use mode="launch" with a Start Menu name only when no executable path is known. Verify with a fresh Snapshot or WaitFor before claiming success. '
    : isWindowsMcp && tool.name === 'Type'
      ? 'Windows-MCP Type requires text and either loc=[x,y] or label from a fresh Snapshot. It cannot type into the focused window without a target. Refresh Snapshot after changing windows, then choose the editor target before typing. '
      : '';
  let filesystemGuidance = '';
  if (usesFilesystemTextRange(server, tool.name)) {
    filesystemGuidance = 'Open known paths directly. Use findText with a short symbol or diagnostic to locate numbered evidence. Follow references to the next unverified file. Request independent reads of known paths in the same response and avoid repeating directory scans. Use one selection: findText, startLine + endLine (inclusive, at most 100 lines), head, or tail. ';
  } else if (server.catalogId === 'filesystem' && tool.name === 'search_text') {
    filesystemGuidance = 'Searches file contents inside authorized folders and returns path:line evidence with source excerpts. Use a literal short query; results can be partial when limits are reached. ';
  } else if (server.catalogId === 'filesystem' && tool.name === 'search_files') {
    filesystemGuidance = 'Matches file and directory paths only. Does not search file contents. ';
  } else if (isFilesystemEditCall(server, tool.name)) {
    filesystemGuidance = 'If the user says to show the diff and apply it after approval, use dryRun=false. SANMAO shows a diff with an Allow button before writing. Use dryRun=true only when the user wants a preview only. Do not ask for approval in chat or invent an undo action. ';
  }
  const remoteName = modelName.startsWith('_') ? `${tool.name}: ` : '';
  const onFailure = ' onFailure：先根据错误证据使用未尝试且已授权的替代路径；只读调用仅在瞬时故障时有限重试。不得绕过权限或重放结果不明的写操作；回执不明确时先核验。';
  const prefix = `[MCP · ${server.name}] ${remoteName}${guidance}${filesystemGuidance}`;
  const prefixLimit = Math.max(0, MCP_MAX_TOOL_DESCRIPTION_CHARS - onFailure.length);
  const boundedPrefix = prefix.slice(0, prefixLimit);
  const upstreamLimit = Math.max(0, MCP_MAX_TOOL_DESCRIPTION_CHARS - boundedPrefix.length - onFailure.length);
  return `${boundedPrefix}${upstream.slice(0, upstreamLimit)}${onFailure}`.slice(0, MCP_MAX_TOOL_DESCRIPTION_CHARS);
}

/** 注册表里的运行时 id，和模型看到的名字分开记：名字是给人看的，id 给审计用。 */
export function mcpRuntimeToolId(serverId: string, toolName: string) {
  return `mcp:${serverId}:${toolName}`;
}

export function isMcpReadOnlyTool(tool: McpRemoteTool) {
  return tool.annotations?.readOnlyHint === true;
}

function inputSchemaOf(tool: McpRemoteTool) {
  const schema = tool.inputSchema;
  if (schema && typeof schema === 'object' && !Array.isArray(schema)) return schema as Record<string, unknown>;
  return { type: 'object', properties: {} };
}

/**
 * 服务的 schema 是原样透传给模型的，啰嗦或恶意的服务可以靠它把上下文撑爆。
 * 超限的工具直接不下发；面板自检里会把它标出来，不会让用户以为它可用。
 */
export function isMcpToolSchemaTooLarge(tool: McpRemoteTool) {
  try {
    return JSON.stringify(inputSchemaOf(tool)).length > MCP_MAX_TOOL_SCHEMA_CHARS;
  } catch {
    return true;
  }
}

/**
 * 把 MCP 服务公布的工具翻译成注册表条目；权限由 annotations 推导，写入类默认拒绝。
 *
 * 目录条目还多一道：GitHub 这类远端连接器的写操作要逐项授权（任务书 §22），
 * 没打开的项连调用都不放行，理由会带在 blockedReason 里，让助手能直说要打开哪一项。
 */
export function mcpToolDefinitions(server: McpServerConfig, tools: readonly McpRemoteTool[], options: { dataDir?: string } = {}): ToolDefinition[] {
  // 内置连接器的工具清单以代码为准：用户配置里那份可能是旧版本写的，甚至包含代码已经排除的工具。
  // 远端连接器（GitHub 等）白名单为空，表示「不限制」，仍然沿用用户勾选的那份清单。
  const catalogWhitelist = server.catalogId ? (findCatalogEntry(server.catalogId)?.allowedTools || []) : [];
  const allowed = new Set(catalogWhitelist.length ? catalogWhitelist : server.enabledTools || []);
  const catalogEntry = server.catalogId ? findCatalogEntry(server.catalogId) : null;
  const readOnlyAllowlist = !server.allowWrite && catalogEntry?.readOnlyTools?.length
    ? new Set(catalogEntry.readOnlyTools)
    : null;
  // 写操作策略一次读盘、按需取：没有写权限分项的条目根本不会去读配置。
  let writePolicy: ReturnType<typeof catalogWritePolicy> | undefined;
  const sourceTools = server.catalogId === 'filesystem'
    && server.transport === 'stdio'
    && !tools.some((tool) => tool.name === 'search_text')
    ? [...tools, { name: 'search_text', title: 'Search authorized file contents', inputSchema: filesystemTextSearchSchema, annotations: { readOnlyHint: true } } satisfies McpRemoteTool]
    : tools;
  const selected = sourceTools
    .filter((tool) => tool.name.length <= MCP_MAX_TOOL_NAME_LENGTH && /^[A-Za-z0-9_.-]+$/.test(tool.name)
      && !isForbiddenMcpTool(server, tool.name)
      && (!allowed.size || allowed.has(tool.name))
      && (!readOnlyAllowlist || readOnlyAllowlist.has(tool.name))
      && !isMcpToolSchemaTooLarge(tool))
    .slice(0, MCP_MAX_TOOLS_PER_SERVER);
  return selected.map((tool) => {
    const readOnly = isMcpReadOnlyTool(tool) || Boolean(readOnlyAllowlist?.has(tool.name));
    let blocked = !readOnly && !server.allowWrite;
    let blockedReason = '';
    if (!readOnly) {
      if (writePolicy === undefined) writePolicy = catalogWritePolicy(server.catalogId, { dataDir: options.dataDir });
      const problem = catalogWriteToolProblem(writePolicy, tool.name, server.allowWrite);
      if (problem) {
        blocked = true;
        blockedReason = problem;
      }
    }
    const upstreamSchema = inputSchemaOf(tool);
    const properties = upstreamSchema.properties as Record<string, unknown> | undefined;
    const schema = usesFilesystemTextRange(server, tool.name)
      ? { ...upstreamSchema, properties: { ...properties, ...filesystemTextRangeProperties } }
      : isFilesystemEditCall(server, tool.name)
        ? { ...upstreamSchema, properties: { ...properties, dryRun: { type: 'boolean', description: 'Set true for a preview only. If asked to apply an edit after approval, set false so SANMAO can show the approval card.' } } }
        : upstreamSchema;
    const name = mcpToolId(server.id, tool.name);
    return {
      id: mcpRuntimeToolId(server.id, tool.name),
      name,
      description: mcpToolDescription(server, tool, name),
      schema,
      permissions: readOnly ? ['network'] : ['network', 'external:write'],
      tags: ['mcp'],
      source: 'mcp',
      // 只读工具动不了外部数据；写工具即使被放行，也是改动本机以外的东西。
      risk: readOnly ? 'read' : 'external_side_effect',
      // 服务没启用时根本不会构建这些定义，所以门控恒真；真正的拦截在权限校验里。
      gating: () => true,
      mcp: {
        serverId: server.id,
        serverName: server.name,
        toolName: tool.name,
        readOnly,
        blocked,
        ...(blockedReason ? { blockedReason } : {}),
      },
    } satisfies ToolDefinition;
  });
}

/**
 * 每个服务的工具数有上限，但服务本身可以有 20 个：真接满时工具表能到上百个，
 * 光下发就要几十万字符。这里按配置顺序截断，超出的这轮不下发——
 * 宁可让助手说"这个服务这轮没挂上"，也不让一次对话被工具表拖垮。
 */
export function boundMcpToolPayload(definitions: readonly ToolDefinition[]) {
  const bounded: ToolDefinition[] = [];
  let schemaChars = 0;
  for (const definition of definitions) {
    if (bounded.length >= MCP_MAX_TOOL_DEFINITIONS_PER_TURN) break;
    let size = 0;
    try {
      size = JSON.stringify(definition.schema).length;
    } catch {
      continue;
    }
    if (schemaChars + size > MCP_MAX_SCHEMA_CHARS_PER_TURN) break;
    schemaChars += size;
    bounded.push(definition);
  }
  return bounded;
}

/** 按需下发的服务最多带多少个关键词：够用就好，太多等于没过滤。 */
export const MCP_LAZY_KEYWORD_LIMIT = 24;
const MCP_BROWSER_ACTION_KEYWORDS = new Set([
  '\u6253\u5f00', '\u8bbf\u95ee', '\u8fdb\u5165', '\u641c\u7d22', '\u67e5\u627e', '\u70b9\u51fb', '\u70b9\u8d5e', '\u8df3\u8f6c',
  '\u586b\u5199', '\u767b\u5f55', '\u6ce8\u518c', '\u63d0\u4ea4', '\u64ad\u653e', '\u6eda\u52a8', '\u5207\u6362', '\u9009\u4e2d', '\u53d1\u5e03', '\u8d2d\u4e70',
]);

/**
 * 「按需下发」服务的关键词表（面板里给单个服务勾选）。
 *
 * 打开后，只有这一轮的文字里提到这个服务（服务名或它公布的工具名）才会整组挂上；
 * 没打开的服务保持原样加载——用户主动接进来的服务突然不给他用才是 bug。
 * 关键词只决定「这一轮要不要加载」，不参与权限校验：多命中一个词最多多花点 token。
 */
export function lazyMcpGroupKeywords(
  servers: readonly McpServerConfig[],
  tools: readonly ToolDefinition[],
): Record<string, readonly string[]> {
  const keywords: Record<string, readonly string[]> = {};
  for (const server of servers) {
    if (server.lazy !== true) continue;
    const words = new Set<string>([server.id]);
    const catalog = server.catalogId ? findCatalogEntry(server.catalogId) : null;
    for (const keyword of catalog?.intentKeywords || []) {
      const normalized = String(keyword || '').trim().toLowerCase();
      if (normalized.length >= 2) words.add(normalized);
    }
    const collect = (value: string, minimum: number) => {
      for (const token of String(value || '').toLowerCase().split(/[^a-z0-9\u4e00-\u9fa5]+/)) {
        if (token.length >= minimum) words.add(token);
      }
    };
    collect(server.name, 2);
    for (const tool of tools) {
      if (tool.mcp?.serverId !== server.id) continue;
      collect(tool.mcp.toolName, 3);
    }
    keywords[`mcp:${server.id}`] = [...words].slice(0, MCP_LAZY_KEYWORD_LIMIT);
  }
  return keywords;
}

/** Select MCP connectors before initiating their potentially slow tool discovery. */
export function mcpServersForTurn(
  servers: readonly McpServerConfig[],
  userText: string | undefined,
  priorityServerIds: readonly string[] = [],
  options: { prefilterCatalogCandidates?: boolean; discoverUnmatchedLazy?: boolean } = {},
): McpServerConfig[] {
  const text = String(userText || '').toLowerCase();
  const priority = new Set(priorityServerIds.map((id) => String(id || '').trim()).filter(Boolean));
  const enabled = servers.filter((server) => server.enabled);
  const matchesTurn = (server: McpServerConfig) => {
    if (!text) return false;
    const catalog = server.catalogId ? findCatalogEntry(server.catalogId) : null;
    // Browser actions are too generic to route by themselves. The route-level
    // browser classifier supplies Playwright through priorityServerIds instead.
    const catalogKeywords = server.catalogId === 'playwright'
      ? (catalog?.intentKeywords || []).filter((keyword) => !MCP_BROWSER_ACTION_KEYWORDS.has(String(keyword || '').trim()))
      : (catalog?.intentKeywords || []);
    const keywords = [server.id, server.name, ...catalogKeywords, ...(server.enabledTools || [])]
      .map((value) => String(value || '').trim().toLowerCase())
      .filter((value) => value.length >= 2);
    return keywords.some((keyword) => text.includes(keyword));
  };
  const matchedCatalogIds = options.prefilterCatalogCandidates
    ? new Set(enabled.filter((server) => server.catalogId && matchesTurn(server)).map((server) => server.id))
    : new Set<string>();
  const hasCatalogCandidates = matchedCatalogIds.size > 0;
  const connectorAlreadyIdentified = priority.size > 0 || enabled.some(matchesTurn);
  return enabled.filter((server) => {
    if (priority.has(server.id)) return true;
    if (server.lazy === true) {
      if (matchesTurn(server)) return true;
      // A routed MCP action may describe a tool by its purpose. Inspect
      // the actual capabilities when no connector was identified by name.
      return options.discoverUnmatchedLazy === true && !connectorAlreadyIdentified
        && !['playwright', 'filesystem', 'windows-mcp'].includes(server.catalogId || server.id);
    }
    // When the request identifies a curated connector, avoid initializing
    // unrelated curated services. Keep custom connectors and retain the old
    // broad fallback when no catalog candidate can be identified.
    if (options.prefilterCatalogCandidates && hasCatalogCandidates && server.catalogId) {
      return matchedCatalogIds.has(server.id);
    }
    return true;
  });
}

type McpToolCacheEntry = { at: number; signature: string; tools: ToolDefinition[] };
const toolCache = new Map<string, McpToolCacheEntry>();

function toolCacheKey(server: McpServerConfig, dataDir?: string) {
  // Account, permissions, enabled tools and endpoint must all match the cached listing.
  return createHash('sha256').update(JSON.stringify([dataDir, server])).digest('hex');
}

type McpLoadOptions = {
  onReconnect?: () => void;
  servers?: readonly McpServerConfig[];
  /** 本轮优先保留的服务 id；用于避免关键服务被全局工具预算截断。 */
  priorityServerIds?: readonly string[];
  fetchImpl?: typeof fetch;
  now?: () => number;
  timeouts?: McpTimeouts;
  signal?: AbortSignal;
  cache?: boolean;
  dataDir?: string;
  /** Filesystem 条目的授权目录；不传就用本地存的授权清单（见 lib/mcp/store.ts）。 */
  roots?: readonly string[];
};

export type McpToolRuntime = { servers: McpServerConfig[]; tools: ToolDefinition[]; issues?: McpDiscoveryIssue[] };

function orderMcpServers(servers: readonly McpServerConfig[], priorityServerIds: readonly string[] = []) {
  if (!priorityServerIds.length || servers.length < 2) return [...servers];
  const priority = new Set(priorityServerIds.map((id) => String(id).trim()).filter(Boolean));
  if (!priority.size) return [...servers];
  return [...servers].sort((left, right) => Number(priority.has(right.id)) - Number(priority.has(left.id)));
}

export function clearMcpToolCache(serverId?: string) {
  if (!serverId) {
    toolCache.clear();
    return;
  }
  toolCache.delete(serverId);
}

/**
 * 拉取已启用服务的工具，best-effort：单个服务连不上或超时只跳过它，
 * 不能让 MCP 的可用性影响到普通对话。
 */
async function loadForServers(servers: readonly McpServerConfig[], options: McpLoadOptions, issues?: McpDiscoveryIssue[]): Promise<ToolDefinition[]> {
  if (!servers.length) return [];
  const now = options.now || Date.now;
  const cacheable = options.cache !== false;
  const definitions: ToolDefinition[] = [];
  const settled = await Promise.all(servers.map(async (server) => {
    const signature = toolCacheKey(server, options.dataDir);
    const cached = cacheable ? toolCache.get(server.id) : undefined;
    if (cached && cached.signature !== signature) toolCache.delete(server.id);
    if (cached && cached.signature === signature && now() - cached.at < MCP_TOOL_CACHE_TTL_MS) return cached.tools;
    try {
      const tools = await listMcpServerTools(server, { fetchImpl: options.fetchImpl, now: options.now, timeouts: options.timeouts, signal: options.signal, onReconnect: options.onReconnect });
      const built = mcpToolDefinitions(server, tools, { dataDir: options.dataDir });
      if (!built.length) issues?.push({ serverId: server.id, reason: tools.length ? 'filtered' : 'empty' });
      else if (cacheable) toolCache.set(server.id, { at: now(), signature, tools: built });
      return built;
    } catch (error) {
      options.signal?.throwIfAborted();
      const code = (error as { code?: unknown } | null)?.code;
      issues?.push({ serverId: server.id, reason: code === 'MCP_AUTH' ? 'auth' : code === 'MCP_ENDPOINT' ? 'endpoint'
        : code === 'MCP_TIMEOUT' || code === 'ETIMEDOUT' ? 'timeout' : 'unavailable' });
      return [] as ToolDefinition[];
    }
  }));
  for (const items of settled) definitions.push(...items);
  return boundMcpToolPayload(definitions);
}

/**
 * 一次把「这轮要用的服务」和「它们的工具」取回来：Agent 路由不用再读一遍配置文件，
 * 服务表和工具表也一定来自同一份快照，不会出现工具能列出、服务却找不到的错位。
 */
export async function loadMcpToolRuntime(options: McpLoadOptions = {}): Promise<McpToolRuntime> {
  const servers = (options.servers || listMcpServers({ dataDir: options.dataDir, roots: options.roots })).filter((server) => server.enabled);
  const issues: McpDiscoveryIssue[] = [];
  const tools = await loadForServers(orderMcpServers(servers, options.priorityServerIds), options, issues);
  return { servers: [...servers], tools, ...(issues.length ? { issues } : {}) };
}

export async function loadMcpToolDefinitions(options: McpLoadOptions = {}): Promise<ToolDefinition[]> {
  const servers = (options.servers || listMcpServers({ dataDir: options.dataDir, roots: options.roots })).filter((server) => server.enabled);
  return loadForServers(orderMcpServers(servers, options.priorityServerIds), options);
}
