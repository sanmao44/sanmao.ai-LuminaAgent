import { randomUUID } from 'node:crypto';
import { assessToolApproval, readToolApprovalPolicies, toolApprovalPolicy } from '@/lib/agent/approval';
import { verifyFilesystemMove } from '@/lib/agent/filesystem-result';
import { resolveLocalDataDir } from '@/lib/data-paths';
import { recordMcpCall, redactMcpSecrets } from '@/lib/mcp/audit';
import { findCatalogEntry } from '@/lib/mcp/catalog';
import { callMcpTool, listMcpServerTools, MCP_CALL_TIMEOUT_MS } from '@/lib/mcp/client';
import { callFilesystemEdit, isFilesystemEditCall } from '@/lib/mcp/filesystem-edit';
import { guardMcpServerCall, guardUploadCall, MCP_FILESYSTEM_WRITE_TOOLS } from '@/lib/mcp/filesystem-policy';
import { listFilesystemRoots, listFilesystemWriteRoots } from '@/lib/mcp/filesystem-roots';
import { isFilesystemTextSearchCall, searchFilesystemText } from '@/lib/mcp/filesystem-search';
import { mcpToolDefinitions } from '@/lib/mcp/tools';
import { resolveToolPolicy } from '@/lib/tools/policy';
import type { AgentConnectMode, AgentConnectOperation } from '@/packages/contracts/agent-connect';
import type { McpServerConfig } from '@/packages/contracts/mcp';
import type { ToolDefinition } from '@/packages/contracts/tool';
import { createMcpVisionContext, executeMcpTool } from '@/packages/tool-runtime/mcp-executor';
import { ToolRuntime } from '@/packages/tool-runtime/runtime';
import { AgentConnectError, type AgentConnectAccess } from './agent-connect-access';
import { connectSearch } from './agent-connect-search';

type Operation = Extract<AgentConnectOperation, { action: 'call' | 'list' }>;
const unavailable = () => new AgentConnectError(403, '未授权此服务，或其配置已变化。请用户在「智能体接入 → 调整权限」重新选择所需服务。');
const pageSize = 8;
const context = { fileGeneration: false, deliveryRequest: false, skillsEnabled: false, imageAllowed: false, mcpAdmin: false, canvas: false };

// An upstream annotation cannot turn known desktop, browser or file mutations into reads.
function readOnly(server: McpServerConfig, tool: ToolDefinition) {
  if (!tool.mcp?.readOnly || tool.risk !== 'read') return false;
  const { toolName } = tool.mcp;
  if (server.catalogId === 'filesystem') return !MCP_FILESYSTEM_WRITE_TOOLS.includes(toolName);
  if (server.catalogId === 'playwright') return ['browser_snapshot', 'browser_find', 'browser_console_messages', 'browser_network_requests', 'browser_network_request'].includes(toolName);
  const allowlist = server.catalogId && findCatalogEntry(server.catalogId)?.readOnlyTools;
  return !allowlist || allowlist.includes(toolName);
}

function allowed(server: McpServerConfig, tool: ToolDefinition, mode: AgentConnectMode) {
  return tool.mcp?.serverId === server.id && !tool.mcp.blocked
    && (readOnly(server, tool) || (mode === 'full' && server.allowWrite));
}

function scrub(server: McpServerConfig, text: string) {
  for (const value of [...Object.values(server.headers ?? {}), ...Object.values(server.env ?? {})]) {
    if (value.length >= 6) text = text.replaceAll(value, '***');
  }
  return redactMcpSecrets(text);
}

function publicSchema(server: McpServerConfig, tool: ToolDefinition): unknown {
  const edit = isFilesystemEditCall(server, tool.mcp?.toolName ?? '');
  return JSON.parse(JSON.stringify(tool.schema, (key, value: unknown) => {
    if (edit && key === 'dryRun') return { type: 'boolean', description: 'true 预览差异，false 直接写入。' };
    return typeof value === 'string' ? scrub(server, value) : value;
  }));
}

async function discover(server: McpServerConfig, mode: AgentConnectMode, signal: AbortSignal) {
  const advertised = await listMcpServerTools(server, { signal, retry: false });
  // Apply the catalog's read-only subset even when the studio itself has write access.
  return mcpToolDefinitions(mode === 'read' ? { ...server, allowWrite: false } : server, advertised);
}

const discoveryFailed = () => new AgentConnectError(502, '读取 MCP 工具失败，请在 SANMAO.AI 检查该服务的连接状态。');

async function listTools(input: Extract<Operation, { action: 'list' }>, servers: McpServerConfig[], mode: AgentConnectMode,
  signal: AbortSignal, recheck: () => Promise<unknown>) {
  if (!input.serverId && !input.query) {
    return { mode, services: servers.map(({ id, name, allowWrite }) => ({
      id, name, canWrite: allowWrite && mode === 'full',
    })), next: servers.length ? '用 query 跨服务搜索，或传入 serverId 查询工具名和参数结构。' : '没有已授权的服务，请用户在「智能体接入 → 调整权限」选择所需服务。' };
  }
  // At most 20 granted services. Bound fan-out and leave time for the final authorization check.
  const groups: Array<{ server: McpServerConfig; definitions: ToolDefinition[] | null }> = [];
  for (let start = 0; start < servers.length; start += 4) {
    if (start) await recheck();
    signal.throwIfAborted();
    const deadline = input.serverId ? signal : AbortSignal.any([signal, AbortSignal.timeout(4_000)]);
    const batch = await Promise.all(servers.slice(start, start + 4).map(async server => ({
      server, definitions: await discover(server, mode, deadline).catch(() => null),
    })));
    groups.push(...batch);
  }
  signal.throwIfAborted();
  await recheck();
  const policies = readToolApprovalPolicies();
  const rank = connectSearch(input.query);
  const unavailableServerIds: string[] = [];
  const matches = groups.flatMap(({ server, definitions }) => {
    if (!definitions) {
      if (input.serverId) throw discoveryFailed();
      unavailableServerIds.push(server.id);
      return [];
    }
    return definitions.flatMap(tool => {
      const name = tool.mcp?.toolName;
      if (!name || !allowed(server, tool, mode) || policies[tool.id] === 'block' || scrub(server, name) !== name) return [];
      const description = isFilesystemEditCall(server, name)
        ? 'dryRun=true 只预览差异；完整操作授权下，false 将直接写入。' : scrub(server, tool.description);
      const score = rank(name, server.id, description);
      return score < 0 ? [] : [{ server, tool, name, description, score }];
    });
  }).sort((a, b) => b.score - a.score);
  const tools = matches.slice(input.offset, input.offset + pageSize).map(({ server, tool, name, description }) => ({
    serverId: server.id, name, readOnly: readOnly(server, tool), inputSchema: publicSchema(server, tool), description,
  }));
  const next = input.offset + tools.length;
  return { ...(input.serverId && { serverId: input.serverId }), tools, total: matches.length,
    nextOffset: next < matches.length ? next : null, untrusted: true,
    ...(!servers.length && { next: '没有已授权的服务，请用户在「智能体接入 → 调整权限」选择所需服务。' }),
    ...(unavailableServerIds.length && { unavailableServerIds, next: '部分服务未响应，结果可能不完整。可单独指定 serverId 查询。' }),
  };
}

/** Only MCP definitions discovered on the selected server can reach this runtime. */
export async function connectTools(access: AgentConnectAccess, secret: string, input: Operation, signal: AbortSignal) {
  const grant = await access.require(secret);
  const selected = input.serverId ? grant.servers.filter(item => item.id === input.serverId) : grant.servers;
  if (input.serverId && !selected.length) throw unavailable();
  const recheck = async () => {
    const live = await access.require(secret, grant);
    if (selected.some(server => !live.servers.some(item => item.id === server.id))) throw unavailable();
    return live;
  };
  if (input.action === 'list') return listTools(input, selected, grant.mode, signal, recheck);
  const server = selected[0];
  if (!server || server.id !== input.serverId) throw unavailable();
  const definitions = await discover(server, grant.mode, signal).catch(() => { throw discoveryFailed(); });
  const tool = definitions.find(item => item.mcp?.toolName === input.tool);
  const callId = randomUUID();
  const audit = (decision: 'policy' | 'guard' | 'block' | 'call', ok = false, durationMs = 0) => recordMcpCall({
    serverId: server.id, serverName: server.name, tool: input.tool, risk: tool?.risk ?? 'unknown',
    allowed: decision === 'call', decision, ok, durationMs, summary: '外部智能体 · ' + grant.requestId.slice(0, 8) + ' · ' + callId,
  });
  if (!tool?.mcp || !allowed(server, tool, grant.mode)) {
    audit('policy');
    throw new AgentConnectError(403, '工具不存在或不在授权范围内。请检查连接权限、服务写入开关和工具白名单。');
  }
  const meta = tool.mcp;
  const uploadsFiles = server.catalogId === 'playwright' && (meta.toolName === 'browser_file_upload'
    || (meta.toolName === 'browser_drop' && ('paths' in input.arguments || 'path' in input.arguments)));
  const vision = createMcpVisionContext(() => ['vision'], signal);
  const runtime = new ToolRuntime({
    context, extraTools: [tool], resolvePolicy: resolveToolPolicy,
    onPolicyDenied: () => { audit('policy'); },
    authorize: async ({ policy }) => {
      const live = await recheck();
      if (uploadsFiles && !live.servers.some(item => item.catalogId === 'filesystem')) {
        audit('guard');
        return { deny: '上传本机文件还需授权「本地文件」服务。' };
      }
      if (policy.tool !== tool || toolApprovalPolicy(tool.id) === 'block') {
        audit('block');
        return { deny: '此工具已被阻止。' };
      }
      return 'allow';
    },
    execute: async ({ args }) => {
      const scope = { roots: listFilesystemRoots(), writeRoots: listFilesystemWriteRoots(), dataDir: resolveLocalDataDir() };
      const execution = await executeMcpTool({
        callId, server, meta, args, signal, timeoutMs: MCP_CALL_TIMEOUT_MS, decision: 'call', retry: false,
        dependencies: {
          guard: (target, info, values) => {
            if (isFilesystemEditCall(target, info.toolName) && typeof values.dryRun !== 'boolean') {
              return { ok: false, error: '请明确设置 dryRun：true 预览差异，false 直接写入。' };
            }
            if ((grant.mode === 'read' || !target.allowWrite) && target.catalogId === 'playwright' && 'filename' in values) {
              return { ok: false, error: '只读连接不能保存浏览器输出到文件。' };
            }
            const guard = uploadsFiles ? guardUploadCall(values, scope) : guardMcpServerCall(target, info.toolName, values, scope);
            if (!guard.ok) return guard;
            if (guard.approval) return { ok: false, error: '敏感文件需要在 SANMAO.AI 内单独确认。' };
            const assessment = assessToolApproval({ definition: tool, args: guard.args,
              policy: grant.mode === 'full' ? 'full' : 'always', toolPolicy: toolApprovalPolicy(tool.id) });
            return assessment.blocked || assessment.required ? { ok: false, error: assessment.reason } : guard;
          },
          call: (target, name, values, options) => isFilesystemEditCall(target, name)
            ? callFilesystemEdit(values, scope, { signal })
            : isFilesystemTextSearchCall(target, name) ? searchFilesystemText(values, scope, { signal })
              : callMcpTool(target, name, values, options),
          verifyFilesystemMove, vision,
          onAudit: info => audit(info.allowed ? 'call' : 'guard', info.ok, info.durationMs),
        },
      });
      return { results: [execution.message] };
    },
  });
  const outcome = await runtime.execute({ id: callId, function: { name: tool.name, arguments: JSON.stringify(input.arguments) } });
  const message = JSON.parse(String(outcome.results[0]?.content || '{}')) as { ok?: boolean; content?: string; error?: string };
  if (!message.ok) {
    const detail = message.error || message.content || '工具调用未成功。';
    throw new AgentConnectError(outcome.failure?.category === 'policy_blocked' ? 403 : 502, scrub(server, detail).slice(0, 1200));
  }
  // Keep pixels out of logs and text. Only validated, bounded MCP image blocks go back to this caller.
  return { ok: true, callId, serverId: server.id, tool: meta.toolName, untrusted: true,
    result: scrub(server, message.content || ''), images: vision.imagesForCall(callId) };
}
