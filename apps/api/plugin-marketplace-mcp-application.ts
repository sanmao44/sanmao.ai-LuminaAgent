import { callMcpTool, listMcpServerTools } from '@/lib/mcp/client';
import { recordMcpCall, summarizeMcpAuditText } from '@/lib/mcp/audit';
import { listMcpServers, normalizeMcpServerId } from '@/lib/mcp/store';
import { mcpToolDefinitions } from '@/lib/mcp/tools';
import type { McpServerConfig, McpRemoteTool } from '@/lib/mcp/types';
import type { McpCallResult } from '@/packages/contracts/mcp';

const MCP_TEST_TIMEOUT_MS = 20_000;

type MarketplaceTestInput = { serverId: string; toolName: string; arguments: Record<string, unknown> };
type MarketplaceTestReply = { status: number; body: Record<string, unknown> };
type MarketplaceTestPorts = {
  listServers(): McpServerConfig[];
  listTools(server: McpServerConfig, options: { signal: AbortSignal; retry: false; timeouts: { list: number; init: number } }): Promise<McpRemoteTool[]>;
  definitions(server: McpServerConfig, tools: McpRemoteTool[]): ReturnType<typeof mcpToolDefinitions>;
  call(server: McpServerConfig, toolName: string, args: Record<string, unknown>, options: { signal: AbortSignal; retry: false; timeouts: { call: number } }): Promise<McpCallResult>;
  audit(record: Parameters<typeof recordMcpCall>[0]): void;
  now(): number;
};

const productionPorts: MarketplaceTestPorts = {
  listServers: listMcpServers,
  listTools: listMcpServerTools,
  definitions: mcpToolDefinitions,
  call: callMcpTool,
  audit: recordMcpCall,
  now: Date.now,
};

/** A marketplace smoke call follows the same MCP client and tool policy as Agent runs. */
export function createPluginMarketplaceMcpApplication(overrides: Partial<MarketplaceTestPorts> = {}) {
  const ports = { ...productionPorts, ...overrides };
  return async function testReadOnlyTool(input: MarketplaceTestInput): Promise<MarketplaceTestReply> {
    const serverId = normalizeMcpServerId(input.serverId);
    const server = ports.listServers().find((item) => item.id === serverId);
    if (!server) return { status: 404, body: { error: 'MCP 服务不存在。' } };
    if (server.transport === 'stdio') {
      return { status: 409, body: { error: '插件市场只测试 Remote MCP；本机连接器请在 MCP 管理面板验证。' } };
    }

    const startedAt = ports.now();
    const signal = AbortSignal.timeout(MCP_TEST_TIMEOUT_MS);
    try {
      const advertised = await ports.listTools(server, { signal, retry: false, timeouts: { list: MCP_TEST_TIMEOUT_MS, init: MCP_TEST_TIMEOUT_MS } });
      const tool = advertised.find((item) => item.name === input.toolName);
      if (!tool) return { status: 409, body: { error: '该工具不在服务端本次返回的工具清单中；请重新连接并核对工具名。' } };
      const runtimeTool = ports.definitions(server, advertised).find((item) => item.mcp?.toolName === input.toolName);
      // Provider annotations are optional; a platform-owned catalog allowlist
      // is an equally narrow source of read-only authority.
      if (runtimeTool?.mcp?.readOnly !== true || runtimeTool.mcp.blocked) {
        return { status: 409, body: { error: '只允许测试服务端明确标记为只读、且当前接入配置允许使用的工具。' } };
      }

      const result = await ports.call(server, input.toolName, input.arguments, { signal, retry: false, timeouts: { call: MCP_TEST_TIMEOUT_MS } });
      const durationMs = ports.now() - startedAt;
      ports.audit({ serverId: server.id, serverName: server.name, tool: input.toolName, risk: 'read', allowed: true, decision: 'call', ok: !result.isError, durationMs, summary: summarizeMcpAuditText(result.text) });
      return {
        status: result.isError ? 502 : 200,
        body: {
          ok: !result.isError,
          readOnlyHint: true,
          toolName: input.toolName,
          durationMs,
          result: result.text.slice(0, 8_000),
          ...(result.isError ? { error: result.text.slice(0, 1_200) } : {}),
        },
      };
    } catch (failure) {
      const durationMs = ports.now() - startedAt;
      const message = failure instanceof Error ? failure.message : 'MCP 工具调用失败。';
      ports.audit({ serverId: server.id, serverName: server.name, tool: input.toolName, risk: 'read', allowed: true, decision: 'call', ok: false, durationMs, summary: summarizeMcpAuditText(message) });
      return { status: 502, body: { error: message } };
    }
  };
}

export const testPluginMarketplaceMcpTool = createPluginMarketplaceMcpApplication();
