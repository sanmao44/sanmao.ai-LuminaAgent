import { persistGeneratedImages } from '@/lib/image-storage';
import { getPublicState } from '@/lib/store';
import { isTrustedAppRequest } from '@/lib/auth';
import type { GeneratedImage } from '@/lib/types';

export const runtime = 'nodejs';

function isAllowedImageReference(value: string) {
  if (value.startsWith('data:image/')) return /^data:image\/(png|jpeg|webp|gif|bmp|avif|svg\+xml);base64,[a-z0-9+/=\s]+$/i.test(value) && value.length <= 140 * 1024 * 1024;
  try {
    const url = new URL(value);
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) return false;
    const host = url.hostname.toLowerCase();
    if (host === 'localhost' || host === '::1' || host === '0.0.0.0' || host === '169.254.169.254' || host.startsWith('127.') || host.startsWith('10.') || host.startsWith('192.168.') || /^172\.(1[6-9]|2\d|3[0-1])\./.test(host)) return false;
    return value.length <= 4096;
  } catch { return false; }
}

function isAllowedImageLayerSet(value: unknown): value is NonNullable<GeneratedImage['layerSet']> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const layerSet = value as Record<string, unknown>;
  if (layerSet.task !== 'RASTER_LAYERING' && layerSet.task !== 'SVG_LAYERING') return false;
  if (!Array.isArray(layerSet.layers) || layerSet.layers.length < 1 || layerSet.layers.length > 32) return false;
  return layerSet.layers.every((value) => {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
    const layer = value as Record<string, unknown>;
    return typeof layer.id === 'string' && layer.id.length <= 200
      && typeof layer.name === 'string' && layer.name.length <= 200
      && typeof layer.url === 'string' && isAllowedImageReference(layer.url)
      && typeof layer.mimeType === 'string'
      && /^image\/(?:png|jpeg|webp|gif|bmp|avif|svg\+xml)$/i.test(layer.mimeType);
  });
}

function isAllowedGeneratedImage(value: unknown): value is GeneratedImage {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const image = value as Record<string, unknown>;
  return typeof image.url === 'string'
    && isAllowedImageReference(image.url)
    && (image.layerSet === undefined || isAllowedImageLayerSet(image.layerSet));
}

export async function POST(request: Request) {
  if (!isTrustedAppRequest(request)) return Response.json({ error: '需要管理员登录。' }, { status: 401 });
  try {
    const body = await request.json();
    const images = Array.isArray(body.images)
      ? body.images.filter(isAllowedGeneratedImage).slice(0, 16)
      : [];
    if (!images.length) return Response.json({ error: '请提供 images 数组' }, { status: 400 });
    const state = await getPublicState();
    const result = await persistGeneratedImages(images, state.settings.imageStoragePath);
    return Response.json({ ok: true, ...result });
  } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message : '图片保存失败' }, { status: 400 });
  }
}
