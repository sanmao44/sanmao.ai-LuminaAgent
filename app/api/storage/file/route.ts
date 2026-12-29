import { readFile } from 'node:fs/promises';
import { getStorageRoots, inspectStoredImage, resolveStoredFile } from '@/lib/image-storage';
import { readMediaWithFallback } from '@/lib/media-file-storage';
import { storageReadResponse } from '../read-response';
import { ensureMediaLibrary } from '@/lib/media-library';
import { getPublicState } from '@/lib/store';
import { isTrustedAppRequest } from '@/lib/auth';

export const runtime = 'nodejs';

export async function GET(request: Request) {
  if (!isTrustedAppRequest(request)) return new Response('Unauthorized', { status: 401 });
  // 等历史素材并入完成，避免把迁移中的临时缺口误报为素材丢失。
  await ensureMediaLibrary();
  const url = new URL(request.url);
  const name = url.searchParams.get('name') || '';
  const state = await getPublicState();
  const roots = getStorageRoots(state.settings.imageStoragePath);
  return storageReadResponse(await readMediaWithFallback(roots, name, resolveStoredFile, async (file) => {
    const data = await readFile(file);
    const image = await inspectStoredImage(data);
    if (!image) return null;
    const type = image.mime;
    return new Response(data, { headers: {
      'Content-Type': type,
      'Cache-Control': 'public, max-age=31536000, immutable',
      'X-Content-Type-Options': 'nosniff',
      ...(type === 'image/svg+xml' ? { 'Content-Security-Policy': "sandbox; default-src 'none'; img-src data:; style-src 'unsafe-inline'" } : {}),
    } });
  }));
}
