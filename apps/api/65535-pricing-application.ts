import type { Platform65535PricingSource } from '@/packages/contracts/65535-pricing';

export function createPlatform65535PricingApplication(source: Platform65535PricingSource) {
  return {
    getSnapshot: () => source.getSnapshot(),
  };
}
