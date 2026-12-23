import { createCangyuanPricingApplication } from './cangyuan-pricing-application';
import { getCangyuanPricingSnapshot } from '@/lib/cangyuan-pricing-source';

export const cangyuanPricingApplication = createCangyuanPricingApplication({
  getSnapshot: getCangyuanPricingSnapshot,
});
