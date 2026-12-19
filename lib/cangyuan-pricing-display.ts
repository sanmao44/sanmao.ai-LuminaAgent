import type { CangyuanPricingModel, CangyuanPricingQuote } from '@/packages/contracts/cangyuan-pricing';
import type { RegistryModel } from '@/lib/types';

export type CangyuanModelPriceDisplay = {
  label: string;
  title: string;
};

type PriceableModel = Pick<RegistryModel, 'providerName' | 'rawId'>;

function normalizedName(value: string) {
  return value.trim().toLocaleLowerCase();
}

export function isCangyuanProviderModel(model: Pick<RegistryModel, 'providerName'>) {
  const providerName = normalizedName(model.providerName);
  return providerName.includes('沧元') || providerName.includes('cangyuan');
}

function amountText(value: number, currency: string | null) {
  const amount = new Intl.NumberFormat('zh-CN', { maximumSignificantDigits: 8 }).format(value);
  if (currency === 'USD') return `$${amount}`;
  if (currency === 'CNY' || currency === 'RMB') return `¥${amount}`;
  return currency ? `${amount} ${currency}` : amount;
}

function quoteAmount(quote: CangyuanPricingQuote | null) {
  if (!quote) return null;
  if (quote.amount !== null) return { amount: quote.amount, currency: quote.currency };
  if (!quote.tiers.length) return null;
  const tier = [...quote.tiers].sort((left, right) => left.unitPrice - right.unitPrice)[0];
  return { amount: tier.unitPrice, currency: tier.currency || quote.currency };
}

function quoteInputPrice(quote: CangyuanPricingQuote | null) {
  if (!quote) return null;
  const amount = quote.inputPrice ?? quote.amount;
  return amount === null ? null : { amount, currency: quote.currency };
}

function getModelBillingUnit(model: CangyuanPricingModel) {
  if (model.billingUnit) return model.billingUnit;
  const units = [...new Set(model.listings
    .map((listing) => listing.quote?.billingUnit)
    .filter((unit): unit is string => Boolean(unit)))];
  return units.length === 1 ? units[0] : null;
}

function getListingsForUnit(model: CangyuanPricingModel, unit: string) {
  return model.listings.filter((listing) => (listing.quote?.billingUnit || model.billingUnit) === unit);
}

function priceFingerprint(unit: string, quote: CangyuanPricingQuote | null) {
  if (unit === 'per_token') {
    return [quote?.inputPrice ?? quote?.amount, quote?.outputPrice, quote?.cachedPrice].join(':');
  }
  return [quote?.amount, ...(quote?.tiers.map((tier) => tier.unitPrice) || [])].join(':');
}

function startingPrice(listings: CangyuanPricingModel['listings'], unit: string) {
  const candidates = listings.flatMap((listing) => {
    const quote = listing.quote;
    const rate = unit === 'per_token' ? quoteInputPrice(quote) : quoteAmount(quote);
    if (rate) return [{ rate, listing, quote }];
    if (listing.minimumPrice !== null) {
      return [{ rate: { amount: listing.minimumPrice, currency: quote?.currency || null }, listing, quote }];
    }
    return [];
  });
  candidates.sort((left, right) => (left.listing.minimumPrice ?? left.rate.amount) - (right.listing.minimumPrice ?? right.rate.amount));
  return candidates[0] || null;
}

function unitLabel(unit: string) {
  switch (unit) {
    case 'per_second': return '按秒';
    case 'per_request': return '按次';
    case 'per_generation': return '按次';
    case 'per_image': return '按张';
    case 'per_token': return '输入/输出 Token';
    case 'per_kchar': return '按千字';
    case 'per_point': return '按点';
    default: return `按 ${unit.replace(/^per_/, '')}`;
  }
}

function unitSuffix(unit: string) {
  switch (unit) {
    case 'per_second': return '/秒';
    case 'per_request': return '/次';
    case 'per_generation': return '/次';
    case 'per_image': return '/张';
    case 'per_kchar': return '/千字';
    case 'per_point': return '/点';
    default: return '';
  }
}

export function getCangyuanModelPriceDisplay(
  model: PriceableModel,
  pricingModel: CangyuanPricingModel | undefined,
  stale = false,
): CangyuanModelPriceDisplay | null {
  if (!isCangyuanProviderModel(model)) return null;

  const staleNote = stale ? '价格刷新失败，当前显示上次成功读取的价格。' : '';
  const createDisplay = (label: string, title: string) => ({
    label: stale ? `${label} · 缓存` : label,
    title: stale ? `${title} ${staleNote}` : title,
  });
  if (!pricingModel) {
    return { label: '价格待同步', title: `价格目录尚未返回此模型的计费信息。${staleNote}` };
  }

  const unit = getModelBillingUnit(pricingModel);
  if (!unit) {
    return createDisplay(
      pricingModel.billingExpression ? '按公式计费' : '价格暂缺',
      `来源没有提供可识别的计费单位。${pricingModel.billingExpression ? ` 官方公式：${pricingModel.billingExpression}` : ''}`,
    );
  }

  const listings = getListingsForUnit(pricingModel, unit);
  const distinctPrices = new Set(listings.map((listing) => `${priceFingerprint(unit, listing.quote)}:${listing.minimumPrice ?? ''}`));
  const hasStartingPrice = distinctPrices.size > 1
    || listings.some((listing) => (listing.quote?.tiers.length || 0) > 1)
    || Boolean(pricingModel.billingExpression)
    || listings.some((listing) => Boolean(listing.quote?.billingExpression));
  const starting = startingPrice(listings, unit);
  const suffix = hasStartingPrice ? ' 起' : '';
  const currencyMissing = starting && !starting.rate.currency ? '（币种未标）' : '';

  if (unit === 'per_token') {
    const quote = starting?.quote;
    const inputRate = quoteInputPrice(quote)
      || (pricingModel.inputPrice === null ? null : { amount: pricingModel.inputPrice, currency: null });
    const outputPrice = quote?.outputPrice ?? pricingModel.outputPrice;
    const outputFormula = quote?.billingExpression || pricingModel.billingExpression;
    const rates = inputRate && outputPrice !== null
      ? `输入 ${amountText(inputRate.amount, inputRate.currency)} · 输出 ${amountText(outputPrice, quote?.currency || inputRate.currency)}${suffix} /M Token`
      : inputRate
        ? `输入 ${amountText(inputRate.amount, inputRate.currency)} · 输出${outputFormula ? '按公式' : '价未列'}${suffix} /M Token`
        : '按输入/输出 Token 计费';
    return createDisplay(rates, `按输入与输出 Token 用量计费；线路和计费公式可能影响实际价格。${currencyMissing}`);
  }

  const rate = starting?.rate
    || (pricingModel.modelPrice !== null && pricingModel.modelPrice > 0 ? { amount: pricingModel.modelPrice, currency: null } : null);
  if (rate) {
    return createDisplay(
      `${unitLabel(unit)} ${amountText(rate.amount, rate.currency)}${suffix}${unitSuffix(unit)}`,
      `价格来自沧元算力公开价目；不同线路或计费参数可能影响实际费用。${!rate.currency ? '来源未提供币种。' : ''}`,
    );
  }

  return createDisplay(
    pricingModel.billingExpression ? `${unitLabel(unit)}·公式` : `${unitLabel(unit)}计费`,
    `价格目录未提供结构化单价。${pricingModel.billingExpression ? ` 官方公式：${pricingModel.billingExpression}` : ''}`,
  );
}

export function findCangyuanPricingModel(model: PriceableModel, pricingByName: ReadonlyMap<string, CangyuanPricingModel>) {
  if (!isCangyuanProviderModel(model)) return undefined;
  return pricingByName.get(normalizedName(model.rawId));
}
