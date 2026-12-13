import type { PluginOrigin } from './plugin';

export type McpServerTransport = 'http' | 'stdio';

/** Safe diagnostics for a capability listing. No upstream text or connection details. */
export type McpDiscoveryIssue = {
  serverId: string;
  reason: 'auth' | 'endpoint' | 'timeout' | 'unavailable' | 'empty' | 'filtered';
};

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
  /** Server-only pixels. Never serialize into a tool receipt, audit or checkpoint. */
  images?: McpImageContent[];
  imageRejections?: number;
  errorCode?: 'FILESYSTEM_INVALID_TEXT_RANGE';
  fileTextEvidence?: false;
  /** Only the local adapter may attest an unabridged read or an applied edit. */
  fileTextSha256?: string;
  editVerified?: true;
  editBaseSha256?: string;
};

export const MCP_IMAGE_LIMITS = { maxImages: 4, maxImageBytes: 2 * 1024 * 1024, maxTotalBytes: 3 * 1024 * 1024 } as const;
export type McpImageMimeType = 'image/png' | 'image/jpeg' | 'image/webp' | 'image/gif';
export type McpImageContent = { mimeType: McpImageMimeType; data: string; byteLength: number };
export type McpImageInputStatus = {
  status: 'pending_model_input' | 'skipped_model_unsupported' | 'skipped_tool_failed' | 'rejected';
  count: number;
  rejected: number;
};

/** Bound encoded size before decoding; verify MIME against the binary signature. */
export function validateMcpImage(value: unknown): McpImageContent | null {
  if (!value || typeof value !== 'object') return null;
  const { mimeType, data } = value as Record<string, unknown>;
  if (!['image/png', 'image/jpeg', 'image/webp', 'image/gif'].includes(String(mimeType)) || typeof data !== 'string') return null;
  if (!data.length || data.length > 4 * Math.ceil(MCP_IMAGE_LIMITS.maxImageBytes / 3) || data.length % 4 !== 0
    || !/^[A-Za-z0-9+/]+={0,2}$/.test(data)) return null;
  const byteLength = data.length / 4 * 3 - (data.endsWith('==') ? 2 : data.endsWith('=') ? 1 : 0);
  if (byteLength > MCP_IMAGE_LIMITS.maxImageBytes) return null;
  let header: string;
  try { header = atob(data.slice(0, 24)); } catch { return null; }
  const matches = mimeType === 'image/png' ? header.startsWith('\x89PNG\r\n\x1a\n')
    : mimeType === 'image/jpeg' ? header.startsWith('\xff\xd8\xff')
    : mimeType === 'image/gif' ? /^GIF8[79]a/.test(header)
    : header.startsWith('RIFF') && header.slice(8, 12) === 'WEBP';
  return matches ? { mimeType: mimeType as McpImageMimeType, data, byteLength } : null;
}

/** Also protects failure messages when a transport echoes binary input. */
export function redactMcpBinaryText(text: string, images: readonly { data?: unknown }[] = []): string {
  for (const image of images) if (typeof image.data === 'string' && image.data) text = text.replaceAll(image.data, '（图片二进制已隐藏）');
  return text.replace(/data:[^\s"'<>;,]+;base64,[A-Za-z0-9+/=]*/gi, '（图片二进制已隐藏）')
    .replace(/(?:iVBORw0KGgo|\/9j\/|R0lGOD|UklGR)[A-Za-z0-9+/]{12,}={0,2}/g, '（图片二进制已隐藏）');
}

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
