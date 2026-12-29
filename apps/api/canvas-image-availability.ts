import { missingCanvasImageNames } from '@/lib/image-storage';
import { ensureMediaLibrary } from '@/lib/media-library';
import { getPublicState } from '@/lib/store';
import type { CanvasImageCheck, CanvasImageCheckResult } from '@/packages/contracts/canvas-image';

export async function checkCanvasImageAvailability({ names }: CanvasImageCheck): Promise<CanvasImageCheckResult> {
  await ensureMediaLibrary();
  const { settings } = await getPublicState();
  return { missing: await missingCanvasImageNames(names, settings.imageStoragePath) };
}
