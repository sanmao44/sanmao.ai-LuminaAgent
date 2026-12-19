import assert from 'node:assert/strict';
import test from 'node:test';
import { createTsRequire } from './ts-require.mjs';

const load = createTsRequire(process.cwd());
const { findCangyuanPricingModel, getCangyuanModelPriceDisplay } = load('./lib/cangyuan-pricing-display');

function model(overrides = {}) {
  return { providerName: '沧元算力', rawId: 'muse-video-2.0', ...overrides };
}

function pricing(overrides = {}) {
  return {
    modelName: 'muse-video-2.0',
    description: null,
    vendorName: null,
    billingMode: 'per_second',
    billingUnit: 'per_second',
    billingExpression: null,
    modelPrice: 0.06,
    inputPrice: null,
    outputPrice: null,
    cachedPrice: null,
    enableGroups: [],
    listings: [{
      code: 'ID1',
      name: '线路 A',
      sourceType: null,
      description: null,
      groupRatio: null,
      minimumPrice: 0.06,
      quote: {
        billingMode: 'per_second',
        billingUnit: 'per_second',
        billingExpression: null,
        amount: 0.06,
        inputPrice: 0.06,
        outputPrice: null,
        cachedPrice: null,
        currency: 'USD',
        tiers: [],
      },
    }],
    ...overrides,
  };
}

test('model picker price lookup is limited to Cangyuan providers and matches exact public model names', () => {
  const records = new Map([['muse-video-2.0', pricing()]]);
  assert.equal(findCangyuanPricingModel(model(), records), records.get('muse-video-2.0'));
  assert.equal(findCangyuanPricingModel(model({ providerName: 'Other provider' }), records), undefined);
  assert.equal(findCangyuanPricingModel(model({ rawId: 'muse-video-2.0-fast' }), records), undefined);
});

test('model picker shows concise per-second prices', () => {
  assert.deepEqual(getCangyuanModelPriceDisplay(model(), pricing()), {
    label: '按秒 $0.06/秒',
    title: '价格来自沧元算力公开价目；不同线路或计费参数可能影响实际费用。',
  });
});

test('model picker shows explicit input and output token prices per million when available', () => {
  const tokenModel = model({ rawId: 'gemini-4-argon' });
  const tokenPricing = pricing({
    modelName: 'gemini-4-argon',
    billingUnit: 'per_token',
    billingMode: 'ratio',
    modelPrice: 0,
    listings: [{
      minimumPrice: 3.36,
      quote: {
        billingUnit: 'per_token', amount: 3.36, inputPrice: 3.36,
        outputPrice: 16.8, cachedPrice: 0.168, currency: 'USD', tiers: [],
      },
    }],
  });
  assert.match(getCangyuanModelPriceDisplay(tokenModel, tokenPricing).label, /^输入 \$3\.36 · 输出 \$16\.8 \/M Token$/);
});

test('model picker marks a minimum line price and never invents missing token output prices', () => {
  const multipleLines = pricing({ listings: [
    pricing().listings[0],
    { ...pricing().listings[0], minimumPrice: 0.12, quote: { ...pricing().listings[0].quote, amount: 0.12, inputPrice: 0.12 } },
  ] });
  assert.equal(getCangyuanModelPriceDisplay(model(), multipleLines).label, '按秒 $0.06 起/秒');

  const tokenPricing = pricing({
    billingUnit: 'per_token',
    billingMode: 'tiered_expr',
    billingExpression: 'p * 2 + c * 12',
    listings: [{
      minimumPrice: 0.16,
      quote: {
        billingUnit: 'per_token', billingExpression: 'p * 2 + c * 12', amount: 0.16, inputPrice: 0.16,
        outputPrice: null, cachedPrice: 0.016, currency: 'USD', tiers: [],
      },
    }],
  });
  assert.match(getCangyuanModelPriceDisplay(model({ rawId: 'gpt-5.6-terra' }), tokenPricing).label, /^输入 \$0\.16 · 输出按公式 起 \/M Token$/);
  assert.match(getCangyuanModelPriceDisplay(model(), pricing(), true).label, /· 缓存$/);

  const unspecifiedOutput = {
    ...tokenPricing,
    billingExpression: null,
    listings: [{ ...tokenPricing.listings[0], quote: { ...tokenPricing.listings[0].quote, billingExpression: null } }],
  };
  assert.match(getCangyuanModelPriceDisplay(model({ rawId: 'gpt-5.6-terra' }), unspecifiedOutput).label, /输出价未列/);
});

test('model picker labels a missing Cangyuan quote without affecting non-Cangyuan models', () => {
  assert.equal(getCangyuanModelPriceDisplay(model(), undefined).label, '价格待同步');
  assert.equal(getCangyuanModelPriceDisplay(model({ providerName: 'OpenAI' }), undefined), null);
});
