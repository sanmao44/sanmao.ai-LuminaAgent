import type { ImageRequestMode, ImageRequestOperation } from '@/packages/contracts/creative';

export type CanvasImageIntentResolution = {
  operation: ImageRequestOperation;
  classifierStatus?: 'used' | 'fallback' | 'unavailable';
  classifierModelId?: string;
  classifierMs?: number;
};

/**
 * Direct Canvas node actions have their operation from the node controls:
 * masks mean edit, connected images mean reference generation, and no images
 * mean generation. Agent panels own semantic intent classification.
 */
export function resolveCanvasImageIntent(input: {
  requestedMode: ImageRequestMode;
  imageReferenceCount: number;
  hasMask: boolean;
}): CanvasImageIntentResolution {
  if (input.requestedMode !== 'auto') return { operation: input.requestedMode };
  if (input.hasMask) return { operation: 'edit' };
  if (input.imageReferenceCount > 0) return { operation: 'reference-generate' };
  return { operation: 'generate' };
}
