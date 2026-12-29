import { readFile } from 'node:fs/promises';
import { ensureMediaLibrary } from '@/lib/media-library';
import { getPublicState } from '@/lib/store';
import { audioContentType, getAudioStorageRoots, resolveStoredAudioFile } from '@/lib/audio-storage';
import { readMediaWithFallback } from '@/lib/media-file-storage';
import { storageReadResponse } from '../read-response';
import { isTrustedAppRequest } from '@/lib/auth';

export const runtime = 'nodejs';

export async function GET(request: Request) {
  if (!isTrustedAppRequest(request)) return new Response('Unauthorized', { status: 401 });
  // 等历史素材并入完成，避免把迁移中的临时缺口误报为素材丢失。
  await ensureMediaLibrary();
  const name = new URL(request.url).searchParams.get('name') || '';
  const state = await getPublicState();
  const roots = getAudioStorageRoots(state.settings.audioStoragePath);
  return storageReadResponse(await readMediaWithFallback(roots, name, resolveStoredAudioFile, async (file) => {
    const data = await readFile(file);
    if (!data.byteLength) return null;
    return new Response(data, { headers: { 'Content-Type': audioContentType(file), 'Accept-Ranges': 'bytes', 'Cache-Control': 'public, max-age=31536000, immutable' } });
  }));
}
