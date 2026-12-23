import type { AudioTranscriptionRequest } from '@/packages/contracts/audio-transcription';
import { authHeaders, runtimeBaseUrl, type RuntimeProvider } from './providers';
import { isCangyuanProvider } from './cangyuan-provider';
import { parseCangyuanRoutedModelName } from '../packages/contracts/cangyuan-model-routing';
import { isCangyuanFileOnlyTranscriptionModel } from '../packages/contracts/audio-transcription';
import { cangyuanDeepSeekToolForModel } from '../packages/contracts/cangyuan-tools';
import { transcribeCangyuanDeepSeekAsr } from './cangyuan-tools';
import { requestCangyuanAudioTask } from './cangyuan-audio-task-provider';

export type AudioTranscriptionRuntime = {
  model: { id: string; rawId: string; displayName: string };
  provider: RuntimeProvider;
};

function transcriptionEndpoint(provider: RuntimeProvider) {
  const base = runtimeBaseUrl(provider).replace(/\/+$/, '');
  return /\/v1$/i.test(base) ? `${base}/audio/transcriptions` : `${base}/v1/audio/transcriptions`;
}

function errorMessage(payload: unknown) {
  if (!payload || typeof payload !== 'object') return '';
  const error = (payload as Record<string, unknown>).error;
  if (typeof error === 'string') return error;
  if (error && typeof error === 'object') {
    const message = (error as Record<string, unknown>).message;
    if (typeof message === 'string') return message;
  }
  return '';
}

function responseText(payload: unknown) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return '';
  const value = payload as Record<string, unknown>;
  if (typeof value.text === 'string') return value.text;
  if (typeof value.transcript === 'string') return value.transcript;
  if (Array.isArray(value.data)) {
    const text = value.data.flatMap((item) => {
      if (!item || typeof item !== 'object' || Array.isArray(item)) return [];
      const itemText = (item as Record<string, unknown>).text;
      return typeof itemText === 'string' && itemText.trim() ? [itemText.trim()] : [];
    });
    if (text.length) return text.join(' ');
  }
  if (Array.isArray(value.segments)) {
    return value.segments.map((segment) => segment && typeof segment === 'object' && typeof (segment as Record<string, unknown>).text === 'string'
      ? (segment as Record<string, string>).text : '').filter(Boolean).join(' ');
  }
  return '';
}

function responseSegments(payload: unknown) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return undefined;
  const value = payload as Record<string, unknown>;
  const metadata = value.metadata && typeof value.metadata === 'object' && !Array.isArray(value.metadata)
    ? value.metadata as Record<string, unknown>
    : {};
  const data = Array.isArray(value.data) ? value.data : [];
  const nestedMetadata = data.flatMap((item) => {
    if (!item || typeof item !== 'object' || Array.isArray(item)) return [];
    const itemMetadata = (item as Record<string, unknown>).metadata;
    return itemMetadata && typeof itemMetadata === 'object' && !Array.isArray(itemMetadata)
      ? [itemMetadata as Record<string, unknown>] : [];
  });
  const candidates = [value.segments, metadata.segments, metadata.words, ...nestedMetadata.flatMap((item) => [item.segments, item.words])];
  for (const candidate of candidates) {
    if (!Array.isArray(candidate)) continue;
    const segments = candidate.flatMap((segment) => {
      if (!segment || typeof segment !== 'object' || Array.isArray(segment)) return [];
      const item = segment as Record<string, unknown>;
      const start = Number(item.start);
      const end = Number(item.end);
      if (!Number.isFinite(start) || !Number.isFinite(end) || end < start || typeof item.text !== 'string') return [];
      return [{ start, end, text: item.text }];
    });
    if (segments.length) return segments;
  }
  return undefined;
}

function parseJson(value: string): unknown {
  try { return value ? JSON.parse(value) as unknown : null; } catch { return null; }
}

function transcriptionMetadata(payload: unknown) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return {};
  const value = payload as Record<string, unknown>;
  const metadata = value.metadata && typeof value.metadata === 'object' && !Array.isArray(value.metadata)
    ? value.metadata as Record<string, unknown> : {};
  return { ...metadata, ...value };
}

export async function transcribeOpenAiCompatibleAudio(
  runtime: AudioTranscriptionRuntime,
  input: AudioTranscriptionRequest,
  signal?: AbortSignal,
) {
  const cangyuan = isCangyuanProvider(runtime.provider);
  const publicModel = parseCangyuanRoutedModelName(runtime.model.rawId.split(':').at(-1)?.split('/').at(-1) || '').publicModel.toLowerCase();
  const isDeepSeekToolsAsr = cangyuan && cangyuanDeepSeekToolForModel(publicModel) === 'asr';
  const isMuseAsr = cangyuan && publicModel === 'muse-asr';
  const isGeminiStt = cangyuan && (publicModel === 'gemini-stt' || isCangyuanFileOnlyTranscriptionModel(publicModel));
  const isFileOnlyGeminiTranscription = cangyuan && isCangyuanFileOnlyTranscriptionModel(publicModel);
  if (isDeepSeekToolsAsr) {
    const result = await transcribeCangyuanDeepSeekAsr(runtime.provider, { file: input.file }, signal);
    return {
      text: result.text,
      modelId: runtime.model.id,
      modelName: runtime.model.displayName,
    };
  }
  const form = new FormData();
  form.set('model', runtime.model.rawId);
  form.set('file', new Blob([Uint8Array.from(input.file.bytes)], { type: input.file.mimeType }), input.file.name);
  if (input.language && !isFileOnlyGeminiTranscription) form.set('language', input.language);
  if (input.prompt && !isGeminiStt) form.set('prompt', input.prompt);
  if (!isFileOnlyGeminiTranscription) form.set('response_format', input.responseFormat || (isGeminiStt ? 'json' : 'verbose_json'));
  if (!isGeminiStt) form.set('temperature', String(input.temperature ?? 0));

  let payload: unknown;
  let raw = '';
  if (isMuseAsr) {
    const result = await requestCangyuanAudioTask({
      endpoint: transcriptionEndpoint(runtime.provider),
      headers: authHeaders(runtime.provider),
      body: form,
      ...(signal ? { signal } : {}),
      operation: 'transcription',
    });
    if (result.kind === 'task') payload = result.task;
    else {
      raw = result.data.toString('utf8');
      payload = parseJson(raw);
    }
  } else {
    const response = await fetch(transcriptionEndpoint(runtime.provider), {
      method: 'POST',
      headers: authHeaders(runtime.provider),
      body: form,
      ...(signal ? { signal } : {}),
    });
    raw = await response.text();
    payload = parseJson(raw);
    if (!response.ok) {
      const detail = errorMessage(payload) || raw.trim().slice(0, 1000);
      throw new Error(`语音转写服务请求失败（HTTP ${response.status}）${detail ? `：${detail}` : ''}`);
    }
  }

  const expectsJson = isFileOnlyGeminiTranscription
    || (input.responseFormat || (isGeminiStt ? 'json' : 'verbose_json')) !== 'text';
  const text = !expectsJson && payload === null ? raw : responseText(payload);
  if (payload === null && expectsJson) {
    throw new Error('语音转写服务返回格式无法解析，请切换为“纯文本”或重试。');
  }
  const metadata = transcriptionMetadata(payload);
  const language = typeof metadata.language === 'string' ? metadata.language : input.language;
  const responseFormat = input.responseFormat || (isGeminiStt ? 'json' : 'verbose_json');
  const segments = isFileOnlyGeminiTranscription || responseFormat === 'verbose_json' ? responseSegments(payload) : undefined;
  const normalizedText = text || segments?.map((segment) => segment.text).join(' ') || '';
  return {
    text: normalizedText,
    modelId: runtime.model.id,
    modelName: runtime.model.displayName,
    ...(language ? { language } : {}),
    ...(segments ? { segments } : {}),
  };
}
