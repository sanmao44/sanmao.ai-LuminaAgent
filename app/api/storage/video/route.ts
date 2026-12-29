import { open, readFile, stat } from 'node:fs/promises';
import { isTrustedAppRequest } from '@/lib/auth';
import { ensureMediaLibrary } from '@/lib/media-library';
import { getPublicState } from '@/lib/store';
import { getVideoStorageRoots, resolveStoredVideoFile } from '@/lib/video-storage';
import { readMediaWithFallback } from '@/lib/media-file-storage';
import { storageReadResponse } from '../read-response';

export const runtime = 'nodejs';

function contentType(file: string) {
  const lower = file.toLowerCase();
  return lower.endsWith('.webm') ? 'video/webm' : lower.endsWith('.mov') ? 'video/quicktime' : lower.endsWith('.ogv') ? 'video/ogg' : 'video/mp4';
}

export async function GET(request: Request) {
  if (!isTrustedAppRequest(request)) return new Response('Unauthorized', { status: 401 });
  // 等历史素材并入完成，避免把迁移中的临时缺口误报为素材丢失。
  await ensureMediaLibrary();
  const name = new URL(request.url).searchParams.get('name') || '';
  const state = await getPublicState();
  const roots = getVideoStorageRoots(state.settings.videoStoragePath);
  return storageReadResponse(await readMediaWithFallback(roots, name, resolveStoredVideoFile, async (file) => {
    const metadata = await stat(file);
    if (!metadata.isFile() || !metadata.size) return null;
    const range = request.headers.get('range');
    const headers = {
      'Content-Type': contentType(file),
      'Accept-Ranges': 'bytes',
      'Cache-Control': 'public, max-age=31536000, immutable',
    };
    if (!range) {
      const data = await readFile(file);
      if (!data.byteLength) return null;
      return new Response(data, { headers: { ...headers, 'Content-Length': String(metadata.size) } });
    }
    const match = range.match(/^bytes=(\d*)-(\d*)$/i);
    if (!match || (!match[1] && !match[2])) {
      return new Response(null, { status: 416, headers: { ...headers, 'Content-Range': `bytes */${metadata.size}` } });
    }
    const suffixLength = !match[1] ? Number(match[2]) : 0;
    if (!match[1] && (!Number.isSafeInteger(suffixLength) || suffixLength <= 0)) {
      return new Response(null, { status: 416, headers: { ...headers, 'Content-Range': `bytes */${metadata.size}` } });
    }
    const start = suffixLength
      ? Math.max(0, metadata.size - suffixLength)
      : Number(match[1]);
    const requestedEnd = match[1] && match[2] ? Number(match[2]) : metadata.size - 1;
    const end = Math.min(metadata.size - 1, requestedEnd);
    if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || start > end || start >= metadata.size) {
      return new Response(null, { status: 416, headers: { ...headers, 'Content-Range': `bytes */${metadata.size}` } });
    }
    const length = end - start + 1;
    const handle = await open(file, 'r');
    try {
      const data = Buffer.allocUnsafe(length);
      const { bytesRead } = await handle.read(data, 0, length, start);
      if (!bytesRead) return null;
      return new Response(data.subarray(0, bytesRead), {
        status: 206,
        headers: {
          ...headers,
          'Content-Length': String(bytesRead),
          'Content-Range': `bytes ${start}-${start + bytesRead - 1}/${metadata.size}`,
        },
      });
    } finally {
      await handle.close();
    }
  }));
}
