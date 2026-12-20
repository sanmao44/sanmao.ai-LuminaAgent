import { readFile } from 'node:fs/promises';
import { ensureMediaLibrary } from '@/lib/media-library';
import { getPublicState } from '@/lib/store';
import { audioContentType, resolveStoredAudioFileWithFallback } from '@/lib/audio-storage';
import { isTrustedAppRequest } from '@/lib/auth';

export const runtime = 'nodejs';

export async function GET(request: Request) {
  if (!isTrustedAppRequest(request)) return new Response('Unauthorized', { status: 401 });
  // 等历史素材并入完成，避免把迁移中的临时缺口误报为素材丢失。
  await ensureMediaLibrary();
  const name = new URL(request.url).searchParams.get('name') || '';
  const state = await getPublicState();
  const file = resolveStoredAudioFileWithFallback(state.settings.audioStoragePath || '', name);
  if (!file) return new Response('Invalid file path', { status: 400 });
  try {
    const data = await readFile(file);
    return new Response(data, { headers: { 'Content-Type': audioContentType(file), 'Accept-Ranges': 'bytes', 'Cache-Control': 'public, max-age=31536000, immutable' } });
  } catch { return new Response('Not found', { status: 404 }); }
}
