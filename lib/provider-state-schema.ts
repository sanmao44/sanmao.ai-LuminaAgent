import type { WebSearchApiProvider } from './types';

/** The provider repository and the startup migration gate must agree on this version. */
export const PROVIDER_STATE_SCHEMA_VERSION = 4;

export type ProviderWebSearchConfigs = Partial<Record<WebSearchApiProvider, { encryptedApiKey: string }>>;

function record(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
}

/** Move the v3 single slot without decrypting it or overwriting an existing v4 slot. */
export function normalizeProviderWebSearchConfigs(state: { webSearchConfigs?: unknown; webSearch?: unknown }) {
  const configs = record(state.webSearchConfigs);
  const legacy = record(state.webSearch);
  const result: ProviderWebSearchConfigs = {};
  for (const provider of ['anysearch', 'baidu-qianfan'] as const) {
    const current = record(configs?.[provider])?.encryptedApiKey;
    const key = typeof current === 'string' && current ? current
      : legacy?.provider === provider ? legacy.encryptedApiKey : undefined;
    if (typeof key === 'string' && key) result[provider] = { encryptedApiKey: key };
  }
  return Object.keys(result).length ? result : undefined;
}
