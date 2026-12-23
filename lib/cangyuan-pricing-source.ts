import { CANGYUAN_PRICING_REFRESH_INTERVAL_MS } from '@/packages/contracts/cangyuan-pricing';
import type {
  CangyuanPricingListing,
  CangyuanPricingModel,
  CangyuanPricingQuote,
  CangyuanPricingSnapshot,
  CangyuanPricingTier,
} from '@/packages/contracts/cangyuan-pricing';

const CANGYUAN_PRICING_URL = 'https://ai.cangyuansuanli.cn/api/pricing';
const CACHE_TTL_MS = CANGYUAN_PRICING_REFRESH_INTERVAL_MS;

type JsonRecord = Record<string, unknown>;
type CachedSnapshot = { value: CangyuanPricingSnapshot; storedAt: number };

let cache: CachedSnapshot | null = null;
let inFlight: Promise<CangyuanPricingSnapshot> | null = null;

function record(value: unknown): JsonRecord | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? value as JsonRecord : null;
}

function stringValue(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}

function numberValue(value: unknown): number | null {
  if (typeof value !== 'number' && typeof value !== 'string') return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function sourceTimestamp(value: unknown): string | null {
  const timestamp = numberValue(value);
  if (timestamp === null || timestamp <= 0) return null;
  const milliseconds = timestamp < 10_000_000_000 ? timestamp * 1000 : timestamp;
  const date = new Date(milliseconds);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

function parseTier(value: unknown): CangyuanPricingTier | null {
  const item = record(value);
  if (!item) return null;
  const unitPrice = numberValue(item.unit_price);
  const label = stringValue(item.label);
  if (unitPrice === null || label === null) return null;
  return {
    label,
    unitPrice,
    currency: stringValue(item.currency),
    isDefault: item.is_default === true,
  };
}

function parseQuote(value: unknown): CangyuanPricingQuote | null {
  const item = record(value);
  if (!item) return null;
  const tiers = Array.isArray(item.tiers)
    ? item.tiers.map(parseTier).filter((tier): tier is CangyuanPricingTier => tier !== null)
    : [];
  return {
    billingMode: stringValue(item.billing_mode),
    billingUnit: stringValue(item.billing_unit),
    billingExpression: stringValue(item.billing_expr),
    amount: numberValue(item.input_price),
    inputPrice: numberValue(item.input_price),
    outputPrice: numberValue(item.output_price),
    cachedPrice: numberValue(item.cached_price),
    currency: stringValue(item.currency),
    tiers,
  };
}

function parseListing(value: unknown): CangyuanPricingListing | null {
  const item = record(value);
  if (!item) return null;
  return {
    code: stringValue(item.code),
    name: stringValue(item.name),
    sourceType: stringValue(item.source_type),
    description: stringValue(item.desc),
    groupRatio: numberValue(item.group_ratio),
    minimumPrice: numberValue(item.min_price),
    quote: parseQuote(item.price),
  };
}

function parseModel(value: unknown, vendors: Map<string, string>): CangyuanPricingModel | null {
  const item = record(value);
  const modelName = stringValue(item?.model_name);
  if (!item || !modelName) return null;
  const listings = Array.isArray(item.listings)
    ? item.listings.map(parseListing).filter((listing): listing is CangyuanPricingListing => listing !== null)
    : [];
  const vendorId = item.vendor_id === undefined || item.vendor_id === null ? null : String(item.vendor_id);
  const enableGroups = Array.isArray(item.enable_groups)
    ? item.enable_groups.filter((group): group is string => typeof group === 'string' && group.trim().length > 0)
    : [];
  return {
    modelName,
    description: stringValue(item.description),
    vendorName: vendorId ? vendors.get(vendorId) || null : null,
    billingMode: stringValue(item.billing_mode),
    billingUnit: stringValue(item.billing_unit),
    billingExpression: stringValue(item.billing_expr),
    modelPrice: numberValue(item.model_price),
    inputPrice: numberValue(item.input_price),
    outputPrice: numberValue(item.output_price),
    cachedPrice: numberValue(item.cached_price),
    enableGroups,
    listings,
  };
}

function parseSnapshot(value: unknown): CangyuanPricingSnapshot {
  const payload = record(value);
  if (!payload || payload.success === false || !Array.isArray(payload.data)) {
    throw new Error('Invalid Cangyuan pricing response');
  }
  const vendorNames = new Map<string, string>();
  if (Array.isArray(payload.vendors)) {
    for (const rawVendor of payload.vendors) {
      const vendor = record(rawVendor);
      if (vendor?.id === undefined || vendor.id === null) continue;
      const name = stringValue(vendor.name);
      if (name) vendorNames.set(String(vendor.id), name);
    }
  }
  const catalogMeta = record(payload.catalog_meta);
  const readState = stringValue(catalogMeta?.read_state);
  if (readState && readState !== 'ready') throw new Error('Cangyuan pricing catalog is not ready');
  return {
    pricingVersion: stringValue(payload.pricing_version),
    sourceUpdatedAt: sourceTimestamp(catalogMeta?.generated_at),
    fetchedAt: new Date().toISOString(),
    stale: false,
    refreshWarning: null,
    models: payload.data.map((item) => parseModel(item, vendorNames)).filter((model): model is CangyuanPricingModel => model !== null),
  };
}

async function fetchSnapshot(): Promise<CangyuanPricingSnapshot> {
  const response = await fetch(CANGYUAN_PRICING_URL, {
    method: 'GET',
    headers: { Accept: 'application/json' },
    cache: 'no-store',
    signal: AbortSignal.timeout(15_000),
  });
  if (!response.ok) throw new Error(`Cangyuan pricing returned HTTP ${response.status}`);
  return parseSnapshot(await response.json());
}

export async function getCangyuanPricingSnapshot(): Promise<CangyuanPricingSnapshot> {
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
          refreshWarning: error instanceof Error ? error.message : '上游价格目录暂时不可用',
        };
      }
      throw error;
    })
    .finally(() => { inFlight = null; });

  return inFlight;
}

