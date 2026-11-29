import { isAdminRequest } from '@/lib/auth';
import { callMcpTool, listMcpServerTools } from '@/lib/mcp/client';
import { listMcpServers, normalizeMcpServerId } from '@/lib/mcp/store';
import { recordMcpCall, summarizeMcpAuditText } from '@/lib/mcp/audit';
import { mcpToolDefinitions } from '@/lib/mcp/tools';

export const runtime = 'nodejs';
const MAX_TEST_ARGUMENTS_BYTES = 24 * 1024;
const MCP_TEST_TIMEOUT_MS = 20_000;

function object(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

function decode(value: string) {
  try { return decodeURIComponent(value); } catch { return value; }
}

/** Explicit, opt-in tool test. Only tools the live server marks read-only are eligible. */
export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  if (!isAdminRequest(request)) return Response.json({ error: '需要管理员登录。' }, { status: 401 });
  const contentLength = Number(request.headers.get('content-length') || 0);
  if (contentLength > MAX_TEST_ARGUMENTS_BYTES) return Response.json({ error: '工具测试参数超过 24KB。' }, { status: 413 });

  let body: Record<string, unknown>;
  try {
    body = object(await request.json()) || {};
  } catch {
    return Response.json({ error: '工具测试参数不是有效 JSON。' }, { status: 400 });
  }
  const toolName = typeof body.toolName === 'string' ? body.toolName.trim() : '';
  const args = object(body.arguments);
  if (!toolName || toolName.length > 128 || !args) return Response.json({ error: '请提供工具名称和 JSON 对象参数。' }, { status: 400 });
  if (Buffer.byteLength(JSON.stringify(args), 'utf8') > MAX_TEST_ARGUMENTS_BYTES) return Response.json({ error: '工具测试参数超过 24KB。' }, { status: 413 });

  const { id } = await context.params;
  const targetId = normalizeMcpServerId(decode(id));
  const server = listMcpServers().find((item) => item.id === targetId);
  if (!server) return Response.json({ error: 'MCP 服务不存在。' }, { status: 404 });
  if (server.transport === 'stdio') return Response.json({ error: '插件市场只测试 Remote MCP；本机连接器请在 MCP 管理面板验证。' }, { status: 409 });

  const startedAt = Date.now();
  const signal = AbortSignal.timeout(MCP_TEST_TIMEOUT_MS);
  try {
    const advertised = await listMcpServerTools(server, { signal, retry: false, timeouts: { list: MCP_TEST_TIMEOUT_MS, init: MCP_TEST_TIMEOUT_MS } });
    const tool = advertised.find((item) => item.name === toolName);
    if (!tool) return Response.json({ error: '该工具不在服务端本次返回的工具清单中；请重新连接并核对工具名。' }, { status: 409 });
    // Match the exact production allowlist/policy mapping, and do not elevate an annotation inferred locally.
    const runtimeTool = mcpToolDefinitions(server, advertised).find((item) => item.mcp?.toolName === toolName);
    if (tool.annotations?.readOnlyHint !== true || runtimeTool?.mcp?.readOnly !== true || runtimeTool.mcp.blocked) {
      return Response.json({ error: '只允许测试服务端明确标记为只读、且当前接入配置允许使用的工具。' }, { status: 409 });
    }

    const result = await callMcpTool(server, toolName, args, { signal, retry: false, timeouts: { call: MCP_TEST_TIMEOUT_MS } });
    const durationMs = Date.now() - startedAt;
    recordMcpCall({ serverId: server.id, serverName: server.name, tool: toolName, risk: 'read', allowed: true, decision: 'call', ok: !result.isError, durationMs, summary: summarizeMcpAuditText(result.text) });
    return Response.json({ ok: !result.isError, readOnlyHint: true, toolName, durationMs, result: result.text.slice(0, 8_000), ...(result.isError ? { error: result.text.slice(0, 1200) } : {}) }, { status: result.isError ? 502 : 200 });
  } catch (error) {
    const durationMs = Date.now() - startedAt;
    const message = error instanceof Error ? error.message : 'MCP 工具调用失败。';
    recordMcpCall({ serverId: server.id, serverName: server.name, tool: toolName, risk: 'read', allowed: true, decision: 'call', ok: false, durationMs, summary: summarizeMcpAuditText(message) });
    return Response.json({ error: message }, { status: 502 });
  }
}
