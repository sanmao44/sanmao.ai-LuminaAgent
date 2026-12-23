import type { CangyuanPricingSource } from '@/packages/contracts/cangyuan-pricing';

export function createCangyuanPricingApplication(source: CangyuanPricingSource) {
  return {
    getSnapshot: () => source.getSnapshot(),
  };
}
