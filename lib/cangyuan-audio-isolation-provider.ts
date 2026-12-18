import { authHeaders, runtimeBaseUrl, type RuntimeProvider } from './providers';
import type { AudioIsolationProviderResult, AudioIsolationRequest } from '../packages/contracts/audio-isolation';

type AudioIsolationRuntime = {
  model: { id: string; rawId: string; displayName: string };
  provider: RuntimeProvider;
};

function endpoint(provider: RuntimeProvider) {
  let base = runtimeBaseUrl(provider).replace(/\/+$/, '');
  if (/^(?:https?:\/\/)?ai\.cangyuansuanli\.cn(?:\/|$)/i.test(base)) {
    base = base.replace(/^https:\/\/ai\.cangyuansuanli\.cn(?=\/|$)/i, 'https://direct-api.cangyuansuanli.cn');
  }
  return /\/v1$/i.test(base) ? `${base}/audio/speech` : `${base}/v1/audio/speech`;
}

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

function contentTypeForUrl(url: URL, header: string) {
  const contentType = header.split(';', 1)[0].trim().toLowerCase();
  if (contentType.startsWith('audio/')) return contentType === 'audio/x-wav' ? 'audio/wav' : contentType;
  const extension = url.pathname.split('/').at(-1)?.match(/\.([a-z0-9]+)$/i)?.[1]?.toLowerCase();
  if (extension === 'wav') return 'audio/wav';
  if (extension === 'm4a' || extension === 'mp4') return 'audio/mp4';
  return 'audio/mpeg';
}

function errorMessage(payload: unknown, fallback: string) {
  const error = record(record(payload).error);
  return typeof error.message === 'string' && error.message.trim() ? error.message.trim() : fallback;
}

export async function isolateCangyuanAudio(runtime: AudioIsolationRuntime, input: AudioIsolationRequest, signal?: AbortSignal): Promise<AudioIsolationProviderResult> {
  let response: Response;
  try {
    response = await fetch(endpoint(runtime.provider), {
      method: 'POST',
      headers: { ...authHeaders(runtime.provider), 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: runtime.model.rawId, audio_url: input.audioUrl }),
      ...(signal ? { signal } : {}),
    });
  } catch (error) {
    throw error;
  }

  const responseText = await response.text();
  let payload: unknown;
  try { payload = JSON.parse(responseText) as unknown; } catch { payload = undefined; }
  if (!response.ok) throw new Error(errorMessage(payload, `人声提取接口请求失败（HTTP ${response.status}）。`));
  const result = record(payload);
  const audioUrl = typeof result.audio_url === 'string' ? result.audio_url.trim() : '';
  if (!audioUrl) throw new Error(errorMessage(payload, '人声提取接口没有返回 audio_url。'));
  let outputUrl: URL;
  try { outputUrl = new URL(audioUrl); } catch { throw new Error('人声提取接口返回的音频地址无效。'); }
  if (!['http:', 'https:'].includes(outputUrl.protocol) || outputUrl.username || outputUrl.password) {
    throw new Error('人声提取接口返回的音频地址无效。');
  }

  const download = await fetch(outputUrl, { ...(signal ? { signal } : {}), redirect: 'error' });
  if (!download.ok) throw new Error(`下载人声提取结果失败（HTTP ${download.status}）。`);
  const data = new Uint8Array(await download.arrayBuffer());
  if (data.byteLength === 0) throw new Error('人声提取结果为空。');
  const metadata = record(result.metadata);
  const usage = record(result.usage);
  const durationSeconds = Number(metadata.duration);
  const billingMinutes = Number(usage.minutes);
  return {
    data,
    contentType: contentTypeForUrl(outputUrl, download.headers.get('content-type') || ''),
    modelId: runtime.model.id,
    modelName: runtime.model.displayName,
    ...(Number.isFinite(durationSeconds) && durationSeconds >= 0 ? { durationSeconds } : {}),
    ...(Number.isFinite(billingMinutes) && billingMinutes >= 0 ? { billingMinutes } : {}),
  };
}
