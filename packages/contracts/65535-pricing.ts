export const PLATFORM_65535_PRICING_REFRESH_INTERVAL_MS = 60 * 1000;

export type Platform65535LongContextPricing = {
  thresholdTokens: number | null;
  inputMicroPer1k: number | null;
  outputMicroPer1k: number | null;
  cachedMicroPer1k: number | null;
};

export type Platform65535PricingModel = {
  id: string;
  name: string;
  mode: string;
  inputMicroPer1k: number | null;
  outputMicroPer1k: number | null;
  cachedMicroPer1k: number | null;
  perRequestMicro: number | null;
  perSecondMicro: number | null;
  sizePrices: Record<string, number>;
  longContext: Platform65535LongContextPricing | null;
  groups: string[];
  online: boolean | null;
};

export type Platform65535PricingSnapshot = {
  fetchedAt: string;
  stale: boolean;
  refreshWarning: string | null;
  models: Platform65535PricingModel[];
};

export type Platform65535PricingSource = {
  getSnapshot(): Promise<Platform65535PricingSnapshot>;
};
