import { createHash, randomUUID } from 'node:crypto';
import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import { getPublicState } from '@/lib/store';
import { getDefaultStoragePath, inspectStoredImage } from '@/lib/image-storage';
import { getDefaultVideoStoragePath } from '@/lib/video-storage';
import { getDefaultAudioStoragePath } from '@/lib/audio-storage';
import { writeDurableMediaFile } from '@/lib/media-file-storage';
import { isTrustedAppRequest } from '@/lib/auth';
import { beginRuntimeRequest, RuntimeDrainingError } from '@/lib/runtime-operation';
import { rememberMediaRoots } from '@/lib/media-paths';

export const runtime = 'nodejs';

const MAX_IMAGE_BYTES = 100 * 1024 * 1024;
const MAX_VIDEO_BYTES = 512 * 1024 * 1024;
const MAX_AUDIO_BYTES = 512 * 1024 * 1024;

function extension(name: string, mime: string) {
  const fromName = path.extname(name).toLowerCase().replace(/[^a-z0-9.]/g, '');
  if (fromName && /^\.(mp4|webm|mov|m4v|ogv|mp3|wav|ogg|oga|m4a|aac|flac|opus)$/.test(fromName)) return fromName;
  if (mime.includes('webm')) return '.webm';
  if (mime.includes('quicktime')) return '.mov';
  if (mime === 'audio/mpeg') return '.mp3';
  if (mime === 'audio/wav' || mime === 'audio/x-wav') return '.wav';
  if (mime === 'audio/ogg' || mime === 'audio/oga') return '.ogg';
  if (mime === 'audio/mp4' || mime === 'audio/x-m4a') return '.m4a';
  if (mime === 'audio/aac') return '.aac';
  if (mime === 'audio/flac') return '.flac';
  if (mime === 'audio/opus') return '.opus';
  return mime.startsWith('video/') ? '.mp4' : '.bin';
}
export async function POST(request: Request) {
  if (!isTrustedAppRequest(request)) return Response.json({ error: '需要管理员登录。' }, { status: 401 });
  let releaseRuntimeRequest = async () => {};
  try {
    releaseRuntimeRequest = await beginRuntimeRequest('canvas-upload');
    const mime = String(request.headers.get('content-type') || 'application/octet-stream').split(';', 1)[0].toLowerCase();
    const name = decodeURIComponent(String(request.headers.get('x-file-name') || '画布素材'));
    const kind = mime.startsWith('video/') ? 'video' : mime.startsWith('audio/') ? 'audio' : mime.startsWith('image/') ? 'image' : '';
    if (!kind) return Response.json({ error: '画布只支持图片、视频和音频素材。' }, { status: 415 });
    const length = Number(request.headers.get('content-length') || 0);
    const limit = kind === 'video' || kind === 'audio' ? (kind === 'video' ? MAX_VIDEO_BYTES : MAX_AUDIO_BYTES) : MAX_IMAGE_BYTES;
    if (length > limit) return Response.json({ error: `素材超过 ${Math.round(limit / 1024 / 1024)}MB 限制。` }, { status: 413 });
    const body = Buffer.from(await request.arrayBuffer());
    if (!body.byteLength) return Response.json({ error: '素材文件为空，请重新选择文件。' }, { status: 400 });
    if (body.byteLength > limit) return Response.json({ error: `素材超过 ${Math.round(limit / 1024 / 1024)}MB 限制。` }, { status: 413 });
    const image = kind === 'image' ? await inspectStoredImage(body) : null;
    if (kind === 'image' && !image) {
      return Response.json({ error: '图片已损坏或格式不支持，请使用 PNG、JPEG、WebP、GIF、BMP、AVIF 或安全的 SVG 文件。' }, { status: 415 });
    }
    const state = await getPublicState();
    const requestedRoot = kind === 'video'
      ? path.resolve(state.settings.videoStoragePath?.trim() || getDefaultVideoStoragePath())
      : kind === 'audio'
        ? path.resolve(state.settings.audioStoragePath?.trim() || getDefaultAudioStoragePath())
        : path.resolve(state.settings.imageStoragePath?.trim() || getDefaultStoragePath());
    const defaultRoot = kind === 'video' ? getDefaultVideoStoragePath()
      : kind === 'audio' ? getDefaultAudioStoragePath() : getDefaultStoragePath();
    const roots = [...new Set([requestedRoot, path.resolve(defaultRoot)])];
    const filename = `canvas-${Date.now()}-${randomUUID()}${image ? '.' + image.extension : extension(name, mime)}`;
    let root: string | undefined;
    let storageError: unknown;
    for (const candidate of roots) {
      try {
        await mkdir(candidate, { recursive: true });
        if (path.resolve(candidate) !== path.resolve(defaultRoot)
          && !rememberMediaRoots(kind, [candidate])) {
          throw new Error('无法登记画布素材保存目录');
        }
        await writeDurableMediaFile(path.join(candidate, filename), body);
        root = candidate;
        break;
      } catch (error) { storageError = error; }
    }
    if (!root) throw new Error('画布素材无法保存到本地媒体库：' + (storageError instanceof Error ? storageError.message : '未知错误'), { cause: storageError });
    return Response.json({
      id: randomUUID(),
      kind,
      name: name || filename,
      storageKey: `${kind === 'image' ? 'images' : kind === 'video' ? 'videos' : 'audio'}/${filename}`,
      sha256: createHash('sha256').update(body).digest('hex'),
      url: kind === 'video' ? `/api/storage/video?name=${encodeURIComponent(filename)}` : kind === 'audio' ? `/api/storage/audio?name=${encodeURIComponent(filename)}` : `/api/storage/file?name=${encodeURIComponent(filename)}`,
      mime: image?.mime || mime,
      size: body.byteLength,
    });
  } catch (error) {
    if (error instanceof RuntimeDrainingError) return Response.json({ error: error.message, retryable: true }, { status: 409 });
    return Response.json({ error: error instanceof Error ? error.message : '素材上传失败' }, { status: 400 });
  } finally {
    await releaseRuntimeRequest();
  }
}
