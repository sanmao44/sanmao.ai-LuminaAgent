import { findCatalogEntry, isRemoteCatalogEntry, type McpCatalogEntry, type McpRemoteCatalogEntry } from '@/lib/mcp/catalog';
import { connectRemoteCatalogEntry, type ConnectRemoteResult } from '@/lib/mcp/catalog-remote';
import { testPluginMarketplaceMcpTool } from '@/apps/api/plugin-marketplace-mcp-application';
import type { PluginCatalogEntry, PluginInstallResult } from '@/packages/contracts/plugin';

type ConnectorOutcome = { status: number; body: PluginInstallResult };
type ConnectorPorts = {
  findEntry(id: string): McpCatalogEntry | null;
  connect(entry: McpRemoteCatalogEntry, token: string): Promise<ConnectRemoteResult>;
  verify(input: { serverId: string; toolName: string; arguments: Record<string, unknown> }): Promise<{ status: number; body: Record<string, unknown> }>;
};

const productionPorts: ConnectorPorts = {
  findEntry: findCatalogEntry,
  connect: (entry, token) => connectRemoteCatalogEntry(entry, { token }),
  verify: testPluginMarketplaceMcpTool,
};

/** Connect a curated Remote MCP item, then verify the configured read-only smoke call when available. */
export function createPluginMarketplaceConnectorApplication(overrides: Partial<ConnectorPorts> = {}) {
  const ports = { ...productionPorts, ...overrides };
  return async function connectPlugin(plugin: PluginCatalogEntry, token = ''): Promise<ConnectorOutcome> {
    const empty: Omit<PluginInstallResult, 'verification'> = {
      plugin,
      installedSkills: [],
      installedCommands: [],
      installedMcpServers: [],
      skipped: [],
      warnings: [],
    };
    const connector = plugin.connector;
    if (!connector || connector.kind !== 'mcp-catalog' || connector.transport !== 'http') {
      return { status: 409, body: { ...empty, verification: { status: 'error', kind: 'handshake', ok: false, message: '这不是 SANMAO 支持的远端 MCP 连接器。' } } };
    }
    const entry = ports.findEntry(connector.catalogId);
    if (!entry || !isRemoteCatalogEntry(entry)) {
      return { status: 404, body: { ...empty, verification: { status: 'error', kind: 'handshake', ok: false, message: '找不到对应的 MCP 目录配置。' } } };
    }
    if (token.length > 4000) {
      return { status: 400, body: { ...empty, verification: { status: 'error', kind: 'handshake', ok: false, message: '凭据超过 4000 个字符。' } } };
    }

    let connection: ConnectRemoteResult;
    try {
      connection = await ports.connect(entry, token.trim());
    } catch (failure) {
      const message = failure instanceof Error ? failure.message : '连接失败。';
      const authRequired = entry.setup.requiresAuth && !token.trim();
      return {
        status: 200,
        body: {
          ...empty,
          verification: { status: authRequired ? 'auth_required' : 'error', kind: 'handshake', ok: false, message },
        },
      };
    }

    const serverId = connection.serverId || entry.id;
    if (connection.state !== 'connected') {
      return {
        status: 200,
        body: {
          ...empty,
          installedMcpServers: [serverId],
          verification: {
            status: connection.state === 'auth_required' ? 'auth_required' : 'error',
            kind: 'handshake',
            ok: false,
            message: connection.error || (connection.state === 'auth_required' ? '需要重新授权。' : '连接握手失败。'),
          },
        },
      };
    }

    const plan = entry.marketplaceVerification;
    if (!plan) {
      return {
        status: 200,
        body: {
          ...empty,
          installedMcpServers: [serverId],
          verification: { status: 'connected', kind: 'handshake', ok: true, message: 'MCP 握手与工具枚举通过；该连接器没有配置自动真实调用测试。' },
        },
      };
    }

    try {
      const tested = await ports.verify({ serverId, toolName: plan.toolName, arguments: { ...plan.arguments } });
      const ok = tested.status === 200 && tested.body.ok === true;
      const resultPreview = typeof tested.body.result === 'string' ? tested.body.result.slice(0, 1200) : undefined;
      const failure = typeof tested.body.error === 'string' ? tested.body.error : '';
      return {
        status: 200,
        body: {
          ...empty,
          installedMcpServers: [serverId],
          verification: {
            status: ok ? 'verified' : 'connected',
            kind: 'tool-call',
            ok,
            toolName: plan.toolName,
            ...(typeof tested.body.durationMs === 'number' ? { durationMs: tested.body.durationMs } : {}),
            ...(resultPreview ? { resultPreview } : {}),
            message: ok
              ? `连接成功，${plan.label}的真实只读调用通过。`
              : `MCP 握手已通过，但${plan.label}的真实调用未通过。${failure ? ` ${failure}` : ''}`.slice(0, 1400),
          },
        },
      };
    } catch (failure) {
      const message = failure instanceof Error ? failure.message : '真实只读工具调用失败。';
      return {
        status: 200,
        body: {
          ...empty,
          installedMcpServers: [serverId],
          verification: { status: 'connected', kind: 'tool-call', ok: false, toolName: plan.toolName, message: `MCP 握手已通过，但真实工具调用失败：${message}`.slice(0, 1400) },
        },
      };
    }
  };
}

export const connectPluginMarketplaceConnector = createPluginMarketplaceConnectorApplication();
