import assert from 'node:assert/strict';
import test from 'node:test';
import { createTsRequire } from './ts-require.mjs';

const load = createTsRequire(process.cwd());
const { getCangyuanPricingSnapshot } = load('./lib/cangyuan-pricing-source');
const { CANGYUAN_PRICING_REFRESH_INTERVAL_MS } = load('./packages/contracts/cangyuan-pricing');
const previousFetch = globalThis.fetch;
const previousDateNow = Date.now;
test.after(() => { globalThis.fetch = previousFetch; Date.now = previousDateNow; });

test('pricing snapshot preserves billing modes, formulas, currencies and source timestamps while caching polls', async () => {
  let fetchCount = 0;
  let shouldFailRefresh = false;
  let mockedNow = previousDateNow();
  Date.now = () => mockedNow;
  globalThis.fetch = async (url, init) => {
    fetchCount += 1;
    assert.equal(String(url), 'https://ai.cangyuansuanli.cn/api/pricing');
    assert.equal(init.cache, 'no-store');
    if (shouldFailRefresh) throw new Error('upstream unavailable');
    return Response.json({
      success: true,
      pricing_version: 'price-version-1',
      catalog_meta: { generated_at: 1_797_612_097, read_state: 'ready' },
      vendors: [{ id: 8, name: 'DeepSeek' }],
      data: [{
        model_name: 'kling-4.5-s', description: 'Video billing', vendor_id: 8,
        billing_mode: 'tiered_expr', billing_unit: 'per_second', billing_expr: 'tier("480p", vs * 0.22)',
        model_price: 0.22, enable_groups: ['VIDEO'],
        listings: [{
          code: 'ID1', name: 'Official relay', source_type: 'provider', desc: 'official', group_ratio: 0.45, min_price: 0.099,
          price: { billing_mode: 'per_second', billing_unit: 'per_second', billing_expr: 'tier("480p", vs * 0.099)', input_price: 0.099, cached_price: 0.0099, currency: 'USD', tiers: [] },
        }],
      }, {
        model_name: 'gemini-4-argon', billing_unit: 'per_token', model_price: 0,
        listings: [{
          code: 'ID2', name: 'Token relay', min_price: 3.36,
          price: { billing_mode: 'ratio', billing_unit: 'per_token', input_price: 3.36, output_price: 16.8, cached_price: 0.168, currency: 'USD' },
        }],
      }],
    });
  };

  const first = await getCangyuanPricingSnapshot();
  const second = await getCangyuanPricingSnapshot();

  assert.equal(fetchCount, 1);
  assert.equal(CANGYUAN_PRICING_REFRESH_INTERVAL_MS, 60 * 1000);
  assert.equal(first.pricingVersion, 'price-version-1');
  assert.equal(first.sourceUpdatedAt, '2026-12-18T16:41:37.000Z');
  assert.equal(first.stale, false);
  assert.equal(first.models[0].vendorName, 'DeepSeek');
  assert.equal(first.models[0].billingUnit, 'per_second');
  assert.equal(first.models[0].billingExpression, 'tier("480p", vs * 0.22)');
  assert.equal(first.models[0].listings[0].quote.amount, 0.099);
  assert.equal(first.models[0].listings[0].quote.inputPrice, 0.099);
  assert.equal(first.models[0].listings[0].quote.outputPrice, null);
  assert.equal(first.models[0].listings[0].quote.cachedPrice, 0.0099);
  assert.equal(first.models[0].listings[0].quote.currency, 'USD');
  assert.equal(first.models[0].listings[0].groupRatio, 0.45);
  assert.equal(first.models[0].listings[0].minimumPrice, 0.099);
  assert.equal(first.models[1].listings[0].quote.inputPrice, 3.36);
  assert.equal(first.models[1].listings[0].quote.outputPrice, 16.8);
  assert.equal(first.models[1].listings[0].quote.cachedPrice, 0.168);
  assert.equal(second.fetchedAt, first.fetchedAt);

  mockedNow += CANGYUAN_PRICING_REFRESH_INTERVAL_MS + 1;
  shouldFailRefresh = true;
  const stale = await getCangyuanPricingSnapshot();
  assert.equal(fetchCount, 2);
  assert.equal(stale.stale, true);
  assert.equal(stale.refreshWarning, 'upstream unavailable');
  assert.equal(stale.fetchedAt, first.fetchedAt);
});
