import type { AudioIsolationPersistencePort, AudioIsolationProviderPort, AudioIsolationRequest, AudioIsolationResult } from '../../packages/contracts/audio-isolation';

export class AudioIsolationInputError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'AudioIsolationInputError';
  }
}

export class AudioIsolationUnavailableError extends Error {
  constructor(message = '所选模型不可用或不支持人声提取。') {
    super(message);
    this.name = 'AudioIsolationUnavailableError';
  }
}

type AudioIsolationApplicationPorts = {
  provider: AudioIsolationProviderPort;
  persistence: AudioIsolationPersistencePort;
  startLog: (input: {
    mode: 'audio';
    taskKind: 'media';
    mediaKind: 'audio';
    prompt: string;
    requestedModelId: string;
    format: string;
    sourceAudioName: string;
    source?: AudioIsolationRequest['source'];
  }) => Promise<string>;
  finishLog: (id: string, patch: {
    status: 'success' | 'error';
    durationMs: number;
    modelId?: string;
    modelName?: string;
    audioUrl?: string;
    audioDurationSeconds?: number;
    audioBillingMinutes?: number;
    storageError?: string;
    error?: string;
    errorCode?: 'provider_result_unconfirmed';
  }) => Promise<void>;
};

const SUPPORTED_SOURCE_EXTENSIONS = new Set(['mp3', 'wav', 'm4a', 'mp4']);

function parseRequest(input: unknown): AudioIsolationRequest & { sourceAudioName: string } {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new AudioIsolationInputError('人声提取请求格式无效。');
  const value = input as Record<string, unknown>;
  const modelId = typeof value.modelId === 'string' ? value.modelId.trim() : '';
  if (!modelId || modelId.length > 240) throw new AudioIsolationInputError('请选择有效的人声提取模型。');
  const audioUrl = typeof value.audioUrl === 'string' ? value.audioUrl.trim() : '';
  if (audioUrl.length > 4096) throw new AudioIsolationInputError('音频 URL 过长。');
  let url: URL;
  try { url = new URL(audioUrl); } catch { throw new AudioIsolationInputError('请提供可公开访问的音频 URL。'); }
  if (!['http:', 'https:'].includes(url.protocol) || !url.hostname || url.username || url.password) {
    throw new AudioIsolationInputError('音频地址必须是公开可访问且不带账号信息的 HTTP(S) URL。');
  }
  const extension = url.pathname.split('/').at(-1)?.match(/\.([a-z0-9]+)$/i)?.[1]?.toLowerCase() || '';
  if (!SUPPORTED_SOURCE_EXTENSIONS.has(extension)) throw new AudioIsolationInputError('待处理文件仅支持 MP3、WAV、M4A 或 MP4。');
  const source = value.source === 'workspace' || value.source === 'agent' || value.source === 'canvas' ? value.source : undefined;
  let sourceAudioName = url.pathname.split('/').at(-1) || 'audio';
  try { sourceAudioName = decodeURIComponent(sourceAudioName); } catch { /* Keep the URL path label. */ }
  sourceAudioName = sourceAudioName.replace(/[\u0000-\u001f]/g, '').slice(0, 180) || 'audio';
  return { modelId, audioUrl: url.toString(), ...(source ? { source } : {}), sourceAudioName };
}

function unconfirmedProviderResult(error: unknown) {
  const value = error as { name?: unknown; status?: unknown; statusCode?: unknown; message?: unknown } | null;
  const name = String(value?.name || '');
  const message = String(value?.message || error || '');
  const status = Number(value?.status ?? value?.statusCode ?? NaN);
  return name === 'AbortError' || name === 'TimeoutError' || status >= 500 && status <= 599
    || /timeout|超时|network|fetch failed|ECONNRESET|ETIMEDOUT|连接中断/i.test(message);
}

export async function isolateAudio(input: unknown, ports: AudioIsolationApplicationPorts, signal?: AbortSignal): Promise<AudioIsolationResult> {
  const request = parseRequest(input);
  const startedAt = Date.now();
  const logId = await ports.startLog({
    mode: 'audio', taskKind: 'media', mediaKind: 'audio', prompt: '人声提取',
    requestedModelId: request.modelId, format: 'audio', sourceAudioName: request.sourceAudioName,
    ...(request.source ? { source: request.source } : {}),
  });
  try {
    const result = await ports.provider.isolate(request, signal);
    if (!(result.data instanceof Uint8Array) || result.data.byteLength === 0) throw new Error('人声提取没有返回有效音频。');
    if (!/^audio\/[a-z0-9.+-]+$/i.test(result.contentType)) throw new Error('人声提取结果不是有效音频格式。');
    let storageUrl: string | undefined;
    let storageError: string | undefined;
    try { storageUrl = (await ports.persistence.persist(result.data, result.contentType)).url; }
    catch (error) { storageError = error instanceof Error ? error.message : '音频保存失败。'; }
    const output: AudioIsolationResult = { ...result, ...(storageUrl ? { storageUrl } : {}), ...(storageError ? { storageError } : {}) };
    await ports.finishLog(logId, {
      status: 'success', durationMs: Date.now() - startedAt,
      modelId: result.modelId, modelName: result.modelName,
      ...(storageUrl ? { audioUrl: storageUrl } : {}),
      ...(result.durationSeconds !== undefined ? { audioDurationSeconds: result.durationSeconds } : {}),
      ...(result.billingMinutes !== undefined ? { audioBillingMinutes: result.billingMinutes } : {}),
      ...(storageError ? { storageError } : {}),
    }).catch(() => { output.historyError = '人声提取已完成，但历史记录保存失败。'; });
    return output;
  } catch (error) {
    await ports.finishLog(logId, {
      status: 'error', durationMs: Date.now() - startedAt,
      error: error instanceof Error ? error.message : '人声提取失败。',
      ...(unconfirmedProviderResult(error) ? { errorCode: 'provider_result_unconfirmed' } : {}),
    }).catch(() => undefined);
    throw error;
  }
}
