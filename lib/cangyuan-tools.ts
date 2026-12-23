import { CANGYUAN_DEEPSEEK_OCR_MAX_BYTES, CANGYUAN_DEEPSEEK_TTS_MAX_BILLING_CHARACTERS, cangyuanDeepSeekTtsBillingCharacterCount, type CangyuanAsrResult, type CangyuanDeepSeekTool, type CangyuanOcrPurpose, type CangyuanOcrResult } from '@/packages/contracts/cangyuan-tools';
import { authHeaders, runtimeBaseUrl, type RuntimeProvider } from './providers';
import { isCangyuanProvider } from './cangyuan-provider';

export const CANGYUAN_OCR_MAX_BYTES = CANGYUAN_DEEPSEEK_OCR_MAX_BYTES;

export function cangyuanDeepSeekToolEndpoint(provider: RuntimeProvider, tool: CangyuanDeepSeekTool) {
  if (!isCangyuanProvider(provider)) throw new Error('DeepSeek Tools 需要沧元算力服务商配置。');
  const base = runtimeBaseUrl(provider)
    .replace(/^https:\/\/ai\.cangyuansuanli\.cn(?=\/|$)/i, 'https://direct-api.cangyuansuanli.cn')
    .replace(/\/+$/, '');
  return /\/v1$/i.test(base) ? base + '/tools/' + tool : base + '/v1/tools/' + tool;
}

export async function recognizeCangyuanDocument(
  provider: RuntimeProvider,
  input: { file: { name: string; mimeType: string; bytes: Uint8Array }; purpose: CangyuanOcrPurpose },
  signal?: AbortSignal,
): Promise<CangyuanOcrResult> {
  if (input.file.bytes.byteLength === 0 || input.file.bytes.byteLength > CANGYUAN_OCR_MAX_BYTES) {
    throw new Error('OCR 文件大小必须大于 0 且不超过 100 MiB。');
  }
  const form = new FormData();
  form.set('file', new Blob([Uint8Array.from(input.file.bytes)], { type: input.file.mimeType }), input.file.name);
  form.set('purpose', input.purpose);
  const response = await fetch(cangyuanDeepSeekToolEndpoint(provider, 'ocr'), {
    method: 'POST',
    headers: authHeaders(provider),
    body: form,
    ...(signal ? { signal } : {}),
    cache: 'no-store',
  });
  const raw = await response.text();
  let payload: unknown;
  try { payload = raw ? JSON.parse(raw) as unknown : null; } catch { payload = null; }
  if (!response.ok) {
    const record = payload && typeof payload === 'object' && !Array.isArray(payload) ? payload as Record<string, unknown> : {};
    const error = record.error && typeof record.error === 'object' && !Array.isArray(record.error)
      ? record.error as Record<string, unknown> : {};
    const detail = typeof error.message === 'string' ? error.message : typeof record.message === 'string' ? record.message : raw.trim().slice(0, 500);
    throw new Error('沧元 OCR 请求失败（HTTP ' + response.status + '）' + (detail ? '：' + detail : ''));
  }
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) throw new Error('沧元 OCR 返回了无法解析的响应。');
  const result = payload as Record<string, unknown>;
  if (result.object !== 'ocr.result' || typeof result.id !== 'string'
    || result.purpose !== 'text_recognition' && result.purpose !== 'rich_layout_recognition'
    || !Number.isInteger(result.page_count) || Number(result.page_count) < 0 || Number(result.page_count) > 1000
    || !Array.isArray(result.pages)) {
    throw new Error('沧元 OCR 响应缺少有效的任务编号、识别模式、页数或逐页结果。');
  }
  const pages = result.pages.flatMap((page) => {
    if (!page || typeof page !== 'object' || Array.isArray(page)) return [];
    const row = page as Record<string, unknown>;
    if (!Number.isInteger(row.index) || Number(row.index) < 0 || typeof row.text !== 'string') return [];
    return [{ index: Number(row.index), text: row.text, ...(typeof row.finish_reason === 'string' ? { finish_reason: row.finish_reason } : {}) }];
  });
  if (pages.length !== result.page_count) throw new Error('沧元 OCR 返回的逐页结果数量与 page_count 不一致。');
  return {
    id: result.id,
    object: 'ocr.result',
    purpose: result.purpose,
    page_count: Number(result.page_count),
    pages,
  };
}

function cangyuanToolErrorMessage(raw: string) {
  try {
    const payload: unknown = raw ? JSON.parse(raw) as unknown : null;
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return raw.trim().slice(0, 500);
    const record = payload as Record<string, unknown>;
    const nested = record.error && typeof record.error === 'object' && !Array.isArray(record.error)
      ? record.error as Record<string, unknown> : {};
    const message = typeof nested.message === 'string' ? nested.message : typeof record.message === 'string' ? record.message : '';
    return message || raw.trim().slice(0, 500);
  } catch {
    return raw.trim().slice(0, 500);
  }
}

export async function synthesizeCangyuanDeepSeekTts(
  provider: RuntimeProvider,
  input: { text: string; voiceId?: string; format?: 'wav' | 'pcm' },
  signal?: AbortSignal,
) {
  const text = input.text.trim();
  if (!text) throw new Error('TTS 文本不能为空。');
  const billingCharacters = cangyuanDeepSeekTtsBillingCharacterCount(text);
  if (billingCharacters > CANGYUAN_DEEPSEEK_TTS_MAX_BILLING_CHARACTERS) {
    throw new Error(`TTS 最多支持 ${CANGYUAN_DEEPSEEK_TTS_MAX_BILLING_CHARACTERS} 个计费字符（ASCII 计 1，其他字符计 2）。`);
  }
  if (input.voiceId && !['stella', 'tide'].includes(input.voiceId)) throw new Error('TTS 音色只支持 stella 或 tide。');
  const format = input.format || 'wav';
  if (format !== 'wav' && format !== 'pcm') throw new Error('TTS 输出格式只支持 WAV 或 PCM。');
  const response = await fetch(cangyuanDeepSeekToolEndpoint(provider, 'tts'), {
    method: 'POST',
    headers: { ...authHeaders(provider), 'Content-Type': 'application/json', Accept: format === 'wav' ? 'audio/wav' : 'audio/pcm' },
    body: JSON.stringify({ text, ...(input.voiceId ? { voice_id: input.voiceId } : {}), format, filter_markdown: true }),
    ...(signal ? { signal } : {}),
    cache: 'no-store',
  });
  const bytes = Buffer.from(await response.arrayBuffer());
  const contentType = String(response.headers.get('content-type') || '').split(';', 1)[0].trim().toLowerCase();
  const responseText = bytes.toString('utf8');
  if (!response.ok) throw new Error(`沧元 TTS 请求失败（HTTP ${response.status}）：${cangyuanToolErrorMessage(responseText)}`);
  if (!bytes.length) throw new Error('沧元 TTS 返回了空音频。');
  if (!contentType.startsWith('audio/')) throw new Error(`沧元 TTS 返回了非音频响应：${cangyuanToolErrorMessage(responseText)}`);
  return { bytes, contentType };
}

export async function transcribeCangyuanDeepSeekAsr(
  provider: RuntimeProvider,
  input: { file: { name: string; mimeType: string; bytes: Uint8Array } },
  signal?: AbortSignal,
): Promise<CangyuanAsrResult> {
  if (!input.file.bytes.byteLength) throw new Error('ASR 音频文件不能为空。');
  const form = new FormData();
  form.set('file', new Blob([Uint8Array.from(input.file.bytes)], { type: input.file.mimeType }), input.file.name);
  const response = await fetch(cangyuanDeepSeekToolEndpoint(provider, 'asr'), {
    method: 'POST',
    headers: { ...authHeaders(provider), Accept: 'application/json' },
    body: form,
    ...(signal ? { signal } : {}),
    cache: 'no-store',
  });
  const raw = await response.text();
  if (!response.ok) throw new Error(`沧元 ASR 请求失败（HTTP ${response.status}）：${cangyuanToolErrorMessage(raw)}`);
  let value: unknown;
  try { value = raw ? JSON.parse(raw) as unknown : null; } catch { value = null; }
  if (!value || typeof value !== 'object' || Array.isArray(value) || typeof (value as Record<string, unknown>).text !== 'string') {
    throw new Error('沧元 ASR 响应缺少有效的 text 字段。');
  }
  const result = value as Record<string, unknown>;
  const durationMs = result.duration_ms;
  if (durationMs !== undefined && (typeof durationMs !== 'number' || !Number.isFinite(durationMs) || durationMs < 0)) {
    throw new Error('沧元 ASR 响应的 duration_ms 无效。');
  }
  return {
    ...(typeof result.request_id === 'string' ? { request_id: result.request_id } : {}),
    text: result.text as string,
    ...(typeof durationMs === 'number' ? { duration_ms: durationMs } : {}),
  };
}
