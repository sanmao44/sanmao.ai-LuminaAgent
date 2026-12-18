export const CANGYUAN_PRICING_REFRESH_INTERVAL_MS = 5 * 60 * 1000;

export type CangyuanPricingTier = {
  label: string;
  unitPrice: number;
  currency: string | null;
  isDefault: boolean;
};

export type CangyuanPricingQuote = {
  billingMode: string | null;
  billingUnit: string | null;
  billingExpression: string | null;
  amount: number | null;
  currency: string | null;
  tiers: CangyuanPricingTier[];
};

export type CangyuanPricingListing = {
  code: string | null;
  name: string | null;
  sourceType: string | null;
  description: string | null;
  groupRatio: number | null;
  quote: CangyuanPricingQuote | null;
};

export type CangyuanPricingModel = {
  modelName: string;
  description: string | null;
  vendorName: string | null;
  billingMode: string | null;
  billingUnit: string | null;
  billingExpression: string | null;
  modelPrice: number | null;
  enableGroups: string[];
  listings: CangyuanPricingListing[];
};

export type CangyuanPricingSnapshot = {
  pricingVersion: string | null;
  sourceUpdatedAt: string | null;
  fetchedAt: string;
  stale: boolean;
  refreshWarning: string | null;
  models: CangyuanPricingModel[];
};

export type CangyuanPricingSource = {
  getSnapshot(): Promise<CangyuanPricingSnapshot>;
};

