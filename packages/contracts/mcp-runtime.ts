export const MCP_CATALOG_RUNTIME_STATES = ['unavailable', 'not_installed', 'installing', 'installed', 'running', 'error'] as const;
export type McpCatalogRuntimeState = typeof MCP_CATALOG_RUNTIME_STATES[number];

/** Small, stable runtime projection shared by tool APIs and client controls. */
export type McpCatalogRuntimeSummary = {
  id: string;
  state: McpCatalogRuntimeState;
  installed: boolean;
  enabled: boolean;
  running: boolean;
  argsStale: boolean;
  error: string | null;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isRuntimeSummary(value: unknown): value is McpCatalogRuntimeSummary {
  return isRecord(value)
    && typeof value.id === 'string'
    && MCP_CATALOG_RUNTIME_STATES.includes(value.state as McpCatalogRuntimeState)
    && typeof value.installed === 'boolean'
    && typeof value.enabled === 'boolean'
    && typeof value.running === 'boolean'
    && typeof value.argsStale === 'boolean'
    && (typeof value.error === 'string' || value.error === null);
}

/** Read either the catalog snapshot shape or a single runtime action result. */
export function findMcpCatalogRuntimeSummary(payload: unknown, id: string): McpCatalogRuntimeSummary | null {
  if (!isRecord(payload)) return null;
  const candidates = [
    ...(Array.isArray(payload.runtimes) ? payload.runtimes : []),
    payload.runtime,
  ];
  const match = candidates.find((candidate) => isRecord(candidate) && candidate.id === id);
  return isRuntimeSummary(match) ? match : null;
}
