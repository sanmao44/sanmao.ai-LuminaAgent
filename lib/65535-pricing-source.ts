import {
  PLATFORM_65535_PRICING_REFRESH_INTERVAL_MS,
  type Platform65535LongContextPricing,
  type Platform65535PricingModel,
  type Platform65535PricingSnapshot,
} from '@/packages/contracts/65535-pricing';

const PLATFORM_65535_CATALOG_URL = 'https://my.65535.space/api/catalog';
const CACHE_TTL_MS = PLATFORM_65535_PRICING_REFRESH_INTERVAL_MS;

type JsonRecord = Record<string, unknown>;
type CachedSnapshot = { value: Platform65535PricingSnapshot; storedAt: number };

let cache: CachedSnapshot | null = null;
let inFlight: Promise<Platform65535PricingSnapshot> | null = null;

function record(value: unknown): JsonRecord | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? value as JsonRecord : null;
}

function stringValue(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}

function numberValue(value: unknown): number | null {
  if (typeof value !== 'number' && typeof value !== 'string') return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : null;
}

function parseLongContext(value: unknown): Platform65535LongContextPricing | null {
  const item = record(value);
  if (!item) return null;
  return {
    thresholdTokens: numberValue(item.threshold_tokens),
    inputMicroPer1k: numberValue(item.input_micro_per_1k),
    outputMicroPer1k: numberValue(item.output_micro_per_1k),
    cachedMicroPer1k: numberValue(item.cached_micro_per_1k),
  };
}

function parseSizePrices(value: unknown) {
  const item = record(value);
  if (!item) return {};
  return Object.fromEntries(
    Object.entries(item)
      .map(([name, amount]) => [name, numberValue(amount)] as const)
      .filter((entry): entry is readonly [string, number] => entry[1] !== null),
  );
}

function parseModel(value: unknown): Platform65535PricingModel | null {
  const item = record(value);
  const id = stringValue(item?.id);
  const name = stringValue(item?.name) || id;
  const mode = stringValue(item?.mode);
  if (!item || !id || !name || !mode) return null;
  return {
    id,
    name,
    mode,
    inputMicroPer1k: numberValue(item.input_micro_per_1k),
    outputMicroPer1k: numberValue(item.output_micro_per_1k),
    cachedMicroPer1k: numberValue(item.cached_micro_per_1k),
    perRequestMicro: numberValue(item.per_request_micro),
    perSecondMicro: numberValue(item.per_second_micro),
    sizePrices: parseSizePrices(item.size_prices),
    longContext: parseLongContext(item.long_context),
    groups: Array.isArray(item.groups)
      ? item.groups.filter((group): group is string => typeof group === 'string' && group.trim().length > 0)
      : [],
    online: typeof item.online === 'boolean' ? item.online : null,
  };
}

function parseSnapshot(value: unknown): Platform65535PricingSnapshot {
  const payload = record(value);
  if (!payload || !Array.isArray(payload.data)) throw new Error('Invalid 65535 pricing catalog response');
  const models = payload.data.map(parseModel).filter((model): model is Platform65535PricingModel => model !== null);
  if (!models.length) throw new Error('65535 pricing catalog returned no models');
  return {
    fetchedAt: new Date().toISOString(),
    stale: false,
    refreshWarning: null,
    models,
  };
}

async function fetchSnapshot(): Promise<Platform65535PricingSnapshot> {
  const response = await fetch(PLATFORM_65535_CATALOG_URL, {
    method: 'GET',
    headers: { Accept: 'application/json' },
    cache: 'no-store',
    signal: AbortSignal.timeout(15_000),
  });
  if (!response.ok) throw new Error(`65535 pricing catalog returned HTTP ${response.status}`);
  return parseSnapshot(await response.json());
}

export async function getPlatform65535PricingSnapshot(): Promise<Platform65535PricingSnapshot> {
  if (cache && Date.now() - cache.storedAt < CACHE_TTL_MS) return cache.value;
  if (inFlight) return inFlight;

  inFlight = fetchSnapshot()
    .then((value) => {
      cache = { value, storedAt: Date.now() };
      return value;
    })
    .catch((error: unknown) => {
      if (cache) {
        return {
          ...cache.value,
          stale: true,
          refreshWarning: error instanceof Error ? error.message : '65535 价格目录暂时不可用',
        };
      }
      throw error;
    })
    .finally(() => { inFlight = null; });

  return inFlight;
}
