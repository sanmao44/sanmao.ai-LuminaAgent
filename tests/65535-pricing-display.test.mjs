import assert from 'node:assert/strict';
import test from 'node:test';
import { createTsRequire } from './ts-require.mjs';

const load = createTsRequire(process.cwd());
const { findPlatform65535PricingModel, getPlatform65535ModelPriceDisplay } = load('./lib/65535-pricing-display');

function model(overrides = {}) {
  return { providerName: '65535', providerPlatform: '65535', rawId: 'claude-haiku-5-5', ...overrides };
}

function pricing(overrides = {}) {
  return {
    id: 'claude-haiku-5-5',
    name: 'claude-haiku-5-5',
    mode: 'usage',
    inputMicroPer1k: 100,
    outputMicroPer1k: 500,
    cachedMicroPer1k: 10,
    perRequestMicro: 0,
    perSecondMicro: null,
    sizePrices: {},
    longContext: null,
    groups: ['Claude - Std'],
    online: true,
    ...overrides,
  };
}

test('65535 model lookup uses platform identity and exact public model IDs', () => {
  const record = pricing();
  const records = new Map([[record.id, record]]);
  assert.equal(findPlatform65535PricingModel(model(), records), record);
  assert.equal(findPlatform65535PricingModel(model({ providerName: 'Claude', providerPlatform: '65535-claude-code' }), records), record);
  assert.equal(findPlatform65535PricingModel(model({ rawId: 'claude-haiku-5-5-fast' }), records), undefined);
  assert.equal(findPlatform65535PricingModel(model({ providerName: 'Other provider', providerPlatform: 'openai' }), records), undefined);
  assert.equal(findPlatform65535PricingModel(model({ providerName: '65535 custom label', providerPlatform: 'openai' }), records), undefined);
});

test('usage prices are converted from micro dollars per thousand into dollars per million tokens', () => {
  assert.deepEqual(getPlatform65535ModelPriceDisplay(model(), pricing()), {
    label: '输入 $0.1 · 输出 $0.5/M Token',
    title: '65535 公开目录参考价；实际扣费可能受账号所属分组倍率影响，请以平台账号为准。缓存 $0.01/M Token。',
  });
});

test('per-request prices show a concise label and preserve size tiers in the tooltip', () => {
  const display = getPlatform65535ModelPriceDisplay(model({ rawId: 'gemini-nano-banana-3' }), pricing({
    id: 'gemini-nano-banana-3',
    mode: 'per_request',
    inputMicroPer1k: 0,
    outputMicroPer1k: 0,
    cachedMicroPer1k: 0,
    perRequestMicro: 80_000,
    sizePrices: { '1k': 80_000, '4k': 80_000, '8k': 180_000 },
  }));
  assert.equal(display.label, '按次 $0.08 起/次');
  assert.match(display.title, /8k \$0\.18/);
  assert.match(display.title, /账号所属分组倍率/);
});

test('per-second prices are supported when the directory publishes that billing mode', () => {
  const display = getPlatform65535ModelPriceDisplay(model({ rawId: 'video-model' }), pricing({
    id: 'video-model',
    mode: 'per_second',
    perSecondMicro: 45_000,
  }));
  assert.equal(display.label, '按秒 $0.045/秒');
});

test('zero or missing prices are never represented as free and stale prices are marked', () => {
  const noPrice = pricing({ inputMicroPer1k: 0, outputMicroPer1k: 0, cachedMicroPer1k: 0 });
  assert.equal(getPlatform65535ModelPriceDisplay(model(), noPrice).label, '按用量计费，价格暂缺');
  assert.match(getPlatform65535ModelPriceDisplay(model(), undefined, { catalogLoaded: true }).label, /目录未收录/);
  assert.match(getPlatform65535ModelPriceDisplay(model(), pricing(), { stale: true }).label, /缓存/);
  assert.equal(getPlatform65535ModelPriceDisplay(model({ providerPlatform: 'openai' }), pricing()), null);
});

test('parameter tier amounts are displayed without inventing their billing unit', () => {
  const display = getPlatform65535ModelPriceDisplay(model({ rawId: 'seedance-2.0-native' }), pricing({
    id: 'seedance-2.0-native',
    inputMicroPer1k: 0,
    outputMicroPer1k: 0,
    sizePrices: { 'tok:480p': 28_000, 'tok:720p': 46_000 },
  }));
  assert.equal(display.label, '参数分档 $0.028 起');
  assert.match(display.title, /计费单位未在目录字段中说明/);
});
