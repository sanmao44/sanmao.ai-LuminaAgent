/** Library names are immutable. Never accept arbitrary paths for recovery. */
export function isCanvasLibraryImageName(name: unknown): name is string {
  return typeof name === 'string' && /^(?:canvas-)?\d{13}-[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\.(?:png|jpe?g|webp|gif|bmp|svg|avif)$/i.test(name);
}

export function canvasLibraryImageName(url: unknown): string | undefined {
  if (typeof url !== 'string' || !url.startsWith('/api/storage/file?name=')) return;
  const name = url.slice('/api/storage/file?name='.length);
  return isCanvasLibraryImageName(name) ? name : undefined;
}

export const CANVAS_IMAGE_CHECK_LIMIT = 128;
export type CanvasImageCheck = { names: string[] };
export type CanvasImageCheckResult = { missing: string[] };
