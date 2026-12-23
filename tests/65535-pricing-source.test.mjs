import assert from 'node:assert/strict';
import test from 'node:test';
import { createTsRequire } from './ts-require.mjs';

const load = createTsRequire(process.cwd());
const { getPlatform65535PricingSnapshot } = load('./lib/65535-pricing-source');
const { PLATFORM_65535_PRICING_REFRESH_INTERVAL_MS } = load('./packages/contracts/65535-pricing');
const previousFetch = globalThis.fetch;
const previousDateNow = Date.now;
test.after(() => { globalThis.fetch = previousFetch; Date.now = previousDateNow; });

test('65535 catalog parsing preserves billing fields, parameter tiers and a one-minute stale fallback', async () => {
  let fetchCount = 0;
  let shouldFailRefresh = false;
  let mockedNow = previousDateNow();
  Date.now = () => mockedNow;
  globalThis.fetch = async (url, init) => {
    fetchCount += 1;
    assert.equal(String(url), 'https://my.65535.space/api/catalog');
    assert.equal(init.cache, 'no-store');
    if (shouldFailRefresh) throw new Error('upstream unavailable');
    return Response.json({
      group: '',
      data: [{
        id: 'claude-haiku-5-5', name: 'claude-haiku-5-5', mode: 'usage',
        input_micro_per_1k: 100, output_micro_per_1k: 500, cached_micro_per_1k: 10,
        per_request_micro: 0, online: true, groups: ['Claude - Std'],
        long_context: { threshold_tokens: 100_000, input_micro_per_1k: 500, output_micro_per_1k: 2_500, cached_micro_per_1k: 50 },
      }, {
        id: 'gemini-nano-banana-3', mode: 'per_request', per_request_micro: 80_000,
        size_prices: { '1k': 80_000, '8k': 180_000 }, online: false,
      }],
    });
  };

  const first = await getPlatform65535PricingSnapshot();
  const second = await getPlatform65535PricingSnapshot();

  assert.equal(fetchCount, 1);
  assert.equal(PLATFORM_65535_PRICING_REFRESH_INTERVAL_MS, 60 * 1000);
  assert.equal(first.stale, false);
  assert.equal(first.models.length, 2);
  assert.equal(first.models[0].inputMicroPer1k, 100);
  assert.equal(first.models[0].longContext.thresholdTokens, 100_000);
  assert.deepEqual(first.models[1].sizePrices, { '1k': 80_000, '8k': 180_000 });
  assert.equal(first.models[1].online, false);
  assert.equal(second.fetchedAt, first.fetchedAt);

  mockedNow += PLATFORM_65535_PRICING_REFRESH_INTERVAL_MS + 1;
  shouldFailRefresh = true;
  const stale = await getPlatform65535PricingSnapshot();
  assert.equal(fetchCount, 2);
  assert.equal(stale.stale, true);
  assert.equal(stale.refreshWarning, 'upstream unavailable');
  assert.equal(stale.fetchedAt, first.fetchedAt);
});
