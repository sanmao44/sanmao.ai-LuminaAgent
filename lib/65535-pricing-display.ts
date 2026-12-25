import type { RegistryModel } from '@/lib/types';
import type { Platform65535PricingModel } from '@/packages/contracts/65535-pricing';

export type Platform65535ModelPriceDisplay = {
  label: string;
  title: string;
};

type PriceableModel = Pick<RegistryModel, 'providerName' | 'providerPlatform' | 'rawId'>;

function normalizedName(value: string) {
  return value.trim().toLocaleLowerCase();
}

export function isPlatform65535Model(model: Pick<RegistryModel, 'providerName' | 'providerPlatform'>) {
  if (model.providerPlatform !== undefined) {
    return model.providerPlatform === '65535' || model.providerPlatform === '65535-claude-code';
  }
  return normalizedName(model.providerName).includes('65535');
}

function formatUsd(value: number) {
  return new Intl.NumberFormat('en-US', { maximumSignificantDigits: 6 }).format(value);
}

function usdFromMicro(value: number) {
  return value / 1_000_000;
}

function tokenRateFromMicroPer1k(value: number) {
  return value / 1_000;
}

function priceText(value: number) {
  return `$${formatUsd(value)}`;
}

function availableSizePrices(model: Platform65535PricingModel) {
  return Object.entries(model.sizePrices).filter(([, value]) => value > 0);
}

function longContextNote(model: Platform65535PricingModel) {
  const longContext = model.longContext;
  if (!longContext || longContext.thresholdTokens === null) return '';
  const input = longContext.inputMicroPer1k === null ? null : tokenRateFromMicroPer1k(longContext.inputMicroPer1k);
  const output = longContext.outputMicroPer1k === null ? null : tokenRateFromMicroPer1k(longContext.outputMicroPer1k);
  if (input === null && output === null) return '';
  const rates = [
    input === null ? null : `输入 ${priceText(input)}`,
    output === null ? null : `输出 ${priceText(output)}`,
  ].filter((value): value is string => value !== null).join(' · ');
  return `长上下文（${longContext.thresholdTokens.toLocaleString('zh-CN')} Token 起）：${rates}/M Token。`;
}

export function findPlatform65535PricingModel(
  model: PriceableModel,
  pricingById: ReadonlyMap<string, Platform65535PricingModel>,
) {
  if (!isPlatform65535Model(model)) return undefined;
  return pricingById.get(normalizedName(model.rawId));
}

export function getPlatform65535ModelPriceDisplay(
  model: PriceableModel,
  pricingModel: Platform65535PricingModel | undefined,
  options: { stale?: boolean; catalogLoaded?: boolean } = {},
): Platform65535ModelPriceDisplay | null {
  if (!isPlatform65535Model(model)) return null;
  const staleNote = options.stale ? '价格刷新失败，显示上次成功读取的目录。' : '';
  const baseTitle = '65535 公开目录参考价；实际扣费可能受账号所属分组倍率影响，请以平台账号为准。';
  const createDisplay = (label: string, detail = '') => ({
    label: options.stale ? `${label} · 缓存` : label,
    title: [baseTitle, detail, staleNote].filter(Boolean).join(''),
  });

  if (!pricingModel) {
    return createDisplay(options.catalogLoaded ? '目录未收录' : '价格待同步');
  }

  if (pricingModel.mode === 'per_request') {
    const tiers = availableSizePrices(pricingModel);
    const amounts = tiers.map(([, amount]) => amount);
    if (pricingModel.perRequestMicro !== null && pricingModel.perRequestMicro > 0) amounts.push(pricingModel.perRequestMicro);
    const distinctAmounts = new Set(amounts);
    const startingPrice = amounts.length ? Math.min(...amounts) : null;
    if (startingPrice !== null) {
      const tiered = distinctAmounts.size > 1;
      const detail = tiers.length
        ? `参数档位：${tiers.map(([name, amount]) => `${name} ${priceText(usdFromMicro(amount))}`).join('；')}。`
        : '';
      return createDisplay(`按次 ${priceText(usdFromMicro(startingPrice))}${tiered ? ' 起' : ''}/次`, detail);
    }
    return createDisplay('按次计费');
  }

  const perSecond = pricingModel.perSecondMicro;
  if ((pricingModel.mode === 'per_second' || perSecond !== null && perSecond > 0) && perSecond !== null && perSecond > 0) {
    return createDisplay(`按秒 ${priceText(usdFromMicro(perSecond))}/秒`);
  }
  if (pricingModel.mode === 'per_second') return createDisplay('按秒计费');

  if (pricingModel.mode === 'usage') {
    const inputRate = pricingModel.inputMicroPer1k !== null && pricingModel.inputMicroPer1k > 0
      ? tokenRateFromMicroPer1k(pricingModel.inputMicroPer1k)
      : null;
    const outputRate = pricingModel.outputMicroPer1k !== null && pricingModel.outputMicroPer1k > 0
      ? tokenRateFromMicroPer1k(pricingModel.outputMicroPer1k)
      : null;
    if (inputRate !== null || outputRate !== null) {
      const inputText = inputRate === null ? '输入价未列' : `输入 ${priceText(inputRate)}`;
      const outputText = outputRate === null ? '输出价未列' : `输出 ${priceText(outputRate)}`;
      const cachedRate = pricingModel.cachedMicroPer1k !== null && pricingModel.cachedMicroPer1k > 0
        ? `缓存 ${priceText(tokenRateFromMicroPer1k(pricingModel.cachedMicroPer1k))}/M Token。`
        : '';
      return createDisplay(`${inputText} · ${outputText}/M Token`, `${longContextNote(pricingModel)}${cachedRate}`);
    }
    const tiers = availableSizePrices(pricingModel);
    if (tiers.length) {
      const start = Math.min(...tiers.map(([, amount]) => amount));
      const detail = `目录给出参数档位金额：${tiers.map(([name, amount]) => `${name} ${priceText(usdFromMicro(amount))}`).join('；')}；计费单位未在目录字段中说明。`;
      return createDisplay(`参数分档 ${priceText(usdFromMicro(start))} 起`, detail);
    }
    return createDisplay('按用量计费，价格暂缺');
  }

  if (availableSizePrices(pricingModel).length) {
    const tiers = availableSizePrices(pricingModel);
    const start = Math.min(...tiers.map(([, amount]) => amount));
    return createDisplay(
      `参数分档 ${priceText(usdFromMicro(start))} 起`,
      `目录提供参数分档价：${tiers.map(([name, amount]) => `${name} ${priceText(usdFromMicro(amount))}`).join('；')}。`,
    );
  }
  return createDisplay('价格暂缺');
}
