import { AudioIsolationInputError, AudioIsolationUnavailableError } from '@/apps/api/audio-isolation-application';
import { isolateAudioWithSelectedModel } from '@/apps/api/audio-isolation-composition';
import { isTrustedAppRequest } from '@/lib/auth';
import { beginRuntimeRequest, RuntimeDrainingError } from '@/lib/runtime-operation';

export const runtime = 'nodejs';
export const maxDuration = 900;

function encodeHeaderValue(value: string) {
  try { return encodeURIComponent(value); } catch { return ''; }
}

export async function POST(request: Request) {
  if (!isTrustedAppRequest(request)) return Response.json({ error: '需要管理员登录。' }, { status: 401 });
  if (Number(request.headers.get('content-length') || 0) > 16_000) return Response.json({ error: '人声提取请求内容过大。' }, { status: 413 });
  let releaseRuntimeRequest = async () => {};
  try {
    releaseRuntimeRequest = await beginRuntimeRequest('audio-isolation');
    let body: unknown;
    try { body = await request.json(); } catch { return Response.json({ error: '人声提取请求格式无效。' }, { status: 400 }); }
    const signal = AbortSignal.any([request.signal, AbortSignal.timeout(900_000)]);
    const result = await isolateAudioWithSelectedModel(body, signal);
    return new Response(Buffer.from(result.data), {
      headers: {
        'Content-Type': result.contentType,
        'Content-Length': String(result.data.byteLength),
        'Cache-Control': 'no-store',
        'X-Audio-Extension': result.contentType === 'audio/wav' ? 'wav' : result.contentType === 'audio/mp4' ? 'm4a' : 'mp3',
        'X-Audio-Model': encodeHeaderValue(result.modelName),
        'X-Audio-Model-Id': result.modelId,
        ...(result.storageUrl ? { 'X-Audio-Url': result.storageUrl } : {}),
        ...(result.durationSeconds !== undefined ? { 'X-Audio-Duration': String(result.durationSeconds) } : {}),
        ...(result.billingMinutes !== undefined ? { 'X-Audio-Billing-Minutes': String(result.billingMinutes) } : {}),
        ...(result.storageError ? { 'X-Audio-Storage-Error': encodeHeaderValue(result.storageError) } : {}),
        ...(result.historyError ? { 'X-Audio-History-Error': encodeHeaderValue(result.historyError) } : {}),
      },
    });
  } catch (error) {
    if (error instanceof RuntimeDrainingError) return Response.json({ error: error.message, retryable: true }, { status: 409 });
    if (error instanceof AudioIsolationInputError) return Response.json({ error: error.message }, { status: 400 });
    if (error instanceof AudioIsolationUnavailableError) return Response.json({ error: error.message }, { status: 422 });
    return Response.json({ error: error instanceof Error ? error.message : '人声提取失败。' }, { status: 502 });
  } finally {
    await releaseRuntimeRequest();
  }
}
