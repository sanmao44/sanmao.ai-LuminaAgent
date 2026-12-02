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
  connector?: {
    kind: 'mcp-catalog';
    catalogId: string;
    transport: 'http' | 'stdio';
    authentication?: { required: boolean; optional?: boolean; label?: string; helpUrl?: string; note?: string };
  };
};

export type PluginMarketplaceSnapshot = {
  sources: readonly { id: PluginMarketplaceSourceId; name: string; description: string; available: boolean; error?: string }[];
  plugins: readonly PluginCatalogEntry[];
  total: number;
  fetchedAt: number;
};

export type PluginInstalledComponents = {
  skills: readonly { id: string; name: string; enabled: boolean; pending: boolean; installer?: { kind?: string; detail?: string } }[];
  mcpServers: readonly { id: string; name: string; enabled: boolean; hasHeaders: boolean; catalogId?: string }[];
};

export type PluginInstallResult = {
  plugin: PluginCatalogEntry;
  installedSkills: readonly string[];
  installedCommands: readonly { name: string; trigger: string }[];
  installedMcpServers: readonly string[];
  skipped: readonly { component: PluginComponentKind; reason: string }[];
  warnings: readonly string[];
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
