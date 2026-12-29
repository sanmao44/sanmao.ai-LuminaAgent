import type { MediaReadResult } from '@/lib/media-file-storage';

export function storageReadResponse(result: MediaReadResult<Response>) {
  if (result.ok) return result.value;
  const headers = { 'Cache-Control': 'no-store' };
  if (result.reason === 'invalid') return new Response('Invalid file path', { status: 400, headers });
  if (result.reason === 'unavailable') {
    return new Response('Media temporarily unavailable', { status: 503, headers: { ...headers, 'Retry-After': '1' } });
  }
  return new Response('Not found', { status: 404, headers });
}
