import type { PluginOrigin } from './plugin';

export type McpServerTransport = 'http' | 'stdio';

export type McpServerConfig = {
  id: string;
  name: string;
  url: string;
  transport?: McpServerTransport;
  enabled: boolean;
  allowWrite: boolean;
  headers?: Record<string, string>;
  enabledTools?: string[];
  lazy?: boolean;
  command?: string;
  args?: string[];
  env?: Record<string, string>;
  cwd?: string;
  catalogId?: string;
  pluginOrigin?: PluginOrigin;
  managedRepo?: { owner: string; repo: string; ref: string; url: string };
};

/** Resolve a curated HTTP connector without confusing a custom service that happens to share its ID. */
export function resolveRemoteMcpServer<T extends Pick<McpServerConfig, 'id' | 'url' | 'catalogId'>>(
  servers: readonly T[], catalogId: string, endpoint: string,
): T | undefined {
  const matches = (server: T) => {
    if (server.url === endpoint) return true;
    try { return new URL(server.url).href === endpoint; } catch { return false; }
  };
  return servers.find((server) => server.id === catalogId && matches(server))
    ?? servers.find((server) => server.catalogId === catalogId && matches(server));
}

export type McpToolMeta = {
  serverId: string;
  serverName: string;
  toolName: string;
  readOnly: boolean;
  blocked: boolean;
  blockedReason?: string;
};

export type McpCallResult = {
  isError: boolean;
  text: string;
  errorCode?: 'FILESYSTEM_INVALID_TEXT_RANGE';
  fileTextEvidence?: false;
};

/** Internal record for one reviewed edit to an authorized local file. */
export type FilesystemEditApproval = {
  target: string;
  baseSha256: string;
  resultSha256: string;
  diff: string;
};

/** Server-only reverse changes for one committed edit. Offsets use the original JS string units. */
export type FilesystemEditUndo = Omit<FilesystemEditApproval, 'diff'> & {
  changes: Array<{ offset: number; removed: string; insertedLength: number }>;
};
