import { getPlatform65535PricingSnapshot } from '@/lib/65535-pricing-source';
import { createPlatform65535PricingApplication } from './65535-pricing-application';

export const platform65535PricingApplication = createPlatform65535PricingApplication({
  getSnapshot: getPlatform65535PricingSnapshot,
});
