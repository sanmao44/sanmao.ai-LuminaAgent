export type PluginMarketplaceSourceId = 'codex-official' | 'codex-community' | 'claude-official' | 'doubao-compatible' | 'sanmao-mcp';
export type PluginManifestFormat = 'codex' | 'claude' | 'portable' | 'mcp' | 'unknown';
export type PluginComponentKind = 'skills' | 'remote-mcp' | 'host-app' | 'local-runtime' | 'hooks' | 'agents' | 'commands';

export type PluginSourceDescriptor = {
  kind: 'github' | 'url' | 'local' | 'command' | 'unknown';
  url?: string;
  owner?: string;
  repo?: string;
  ref?: string;
  path?: string;
  sha?: string;
};

/** Stable, non-secret provenance shared by every installed component from one plugin. */
export type PluginOrigin = {
  /** SHA-256 identity of the marketplace source (or uploaded archive), independent of display name. */
  key: string;
  pluginId: string;
  marketplace: PluginMarketplaceSourceId;
  name: string;
  format: PluginManifestFormat;
  /** Stable path/name of a skill, command, or MCP declared by the plugin. */
  componentId?: string;
  sourceUrl?: string;
  author?: string;
  description?: string;
  /** Only the platform's same-origin plugin artwork route is retained. */
  iconUrl?: string;
};

const PLUGIN_MARKETPLACES: readonly PluginMarketplaceSourceId[] = ['codex-official', 'codex-community', 'claude-official', 'doubao-compatible', 'sanmao-mcp'];
const PLUGIN_FORMATS: readonly PluginManifestFormat[] = ['codex', 'claude', 'portable', 'mcp', 'unknown'];

function pluginText(value: unknown, limit: number) {
  return typeof value === 'string'
    ? value.replace(/[\u0000-\u001f\u007f]/gu, ' ').replace(/\s+/gu, ' ').trim().slice(0, limit)
    : '';
}

/** Validate persisted/user-originated plugin metadata before it reaches API or UI projections. */
export function normalizePluginOrigin(value: unknown): PluginOrigin | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
  const input = value as Record<string, unknown>;
  const key = typeof input.key === 'string' && /^[a-f0-9]{64}$/iu.test(input.key) ? input.key.toLowerCase() : '';
  const pluginId = pluginText(input.pluginId, 240);
  const marketplace = PLUGIN_MARKETPLACES.includes(input.marketplace as PluginMarketplaceSourceId) ? input.marketplace as PluginMarketplaceSourceId : null;
  const format = PLUGIN_FORMATS.includes(input.format as PluginManifestFormat) ? input.format as PluginManifestFormat : null;
  const name = pluginText(input.name, 120);
  if (!key || !pluginId || !marketplace || !format || !name) return undefined;

  let sourceUrl = '';
  const rawSourceUrl = pluginText(input.sourceUrl, 500);
  if (rawSourceUrl) {
    try {
      const url = new URL(rawSourceUrl);
      if (url.protocol === 'https:' || url.protocol === 'http:') {
        url.username = '';
        url.password = '';
        url.search = '';
        url.hash = '';
        sourceUrl = url.toString();
      }
    } catch { /* Invalid source metadata is omitted. */ }
  }

  const componentId = pluginText(input.componentId, 500);
  const author = pluginText(input.author, 120);
  const description = pluginText(input.description, 700);
  const iconUrl = pluginText(input.iconUrl, 500);
  return {
    key,
    pluginId,
    marketplace,
    name,
    format,
    ...(componentId ? { componentId } : {}),
    ...(sourceUrl ? { sourceUrl } : {}),
    ...(author ? { author } : {}),
    ...(description ? { description } : {}),
    ...(iconUrl.startsWith('/api/plugins/icon?') && !iconUrl.startsWith('//') ? { iconUrl } : {}),
  };
}

export type PluginInstallationIdentity = {
  key: string;
  legacyPublisherKey?: string;
};

export function matchesPluginInstallation(origin: PluginOrigin | undefined, identity: PluginInstallationIdentity, pluginId: string) {
  return Boolean(origin && (origin.key === identity.key
    || (origin.key === identity.legacyPublisherKey && origin.pluginId === pluginId)));
}

export type PluginCatalogEntry = {
  id: string;
  name: string;
  displayName: string;
  description: string;
  category: string;
  /** Same-origin endpoint for vetted official plugin or connector artwork. */
  iconUrl?: string;
  marketplace: PluginMarketplaceSourceId;
  format: PluginManifestFormat;
  source: PluginSourceDescriptor;
  repositoryUrl?: string;
  homepage?: string;
  author?: string;
  version?: string;
  license?: string;
  authenticationRequired?: boolean;
  capabilities: readonly PluginComponentKind[];
  supportedCapabilities: readonly PluginComponentKind[];
  unsupportedCapabilities: readonly PluginComponentKind[];
  installable: boolean;
  installationIdentity?: PluginInstallationIdentity;
  connector?: {
    kind: 'mcp-catalog';
    catalogId: string;
    transport: 'http' | 'stdio';
    endpoint?: string;
    authentication?: { required: boolean; optional?: boolean; headerName?: string; label?: string; helpUrl?: string; note?: string };
  };
};

export type PluginMarketplaceSnapshot = {
  sources: readonly { id: PluginMarketplaceSourceId; name: string; description: string; available: boolean; error?: string }[];
  plugins: readonly PluginCatalogEntry[];
  total: number;
  fetchedAt: number;
};

export type PluginInstalledComponents = {
  skills: readonly {
    id: string;
    name: string;
    enabled: boolean;
    pending: boolean;
    source?: 'local' | 'url' | 'github' | 'zip' | 'agent';
    sourceUrl?: string;
    pluginOrigin?: PluginOrigin;
    installer?: { kind?: string; detail?: string };
  }[];
  mcpServers: readonly { id: string; name: string; url: string; enabled: boolean; headerNames?: readonly string[]; catalogId?: string; pluginOrigin?: PluginOrigin }[];
};

export type PluginInstallResult = {
  plugin: PluginCatalogEntry;
  installedSkills: readonly string[];
  installedCommands: readonly { name: string; trigger: string }[];
  installedMcpServers: readonly string[];
  skipped: readonly { component: PluginComponentKind; reason: string }[];
  warnings: readonly string[];
  incomplete?: boolean;
  verification?: {
    status: 'verified' | 'connected' | 'auth_required' | 'error';
    kind: 'tool-call' | 'handshake';
    ok: boolean;
    message: string;
    toolName?: string;
    durationMs?: number;
    resultPreview?: string;
  };
};
