import { parseCangyuanRoutedModelName } from './cangyuan-model-routing';

export const CANGYUAN_DEEPSEEK_TOOL_MODELS = Object.freeze({
  search: 'deepseek-tools-search',
  fetch: 'deepseek-tools-fetch',
  ocr: 'deepseek-tools-ocr',
  tts: 'deepseek-tools-tts',
  asr: 'deepseek-tools-asr',
} as const);

export type CangyuanDeepSeekTool = keyof typeof CANGYUAN_DEEPSEEK_TOOL_MODELS;
export type CangyuanOcrPurpose = 'text_recognition' | 'rich_layout_recognition';
export const CANGYUAN_DEEPSEEK_OCR_MAX_BYTES = 100 * 1024 * 1024;

export type CangyuanOcrInput = {
  providerId: string;
  file: { name: string; mimeType: string; bytes: Uint8Array };
  purpose: CangyuanOcrPurpose;
};

const toolByPublicModel = new Map<string, CangyuanDeepSeekTool>(
  Object.entries(CANGYUAN_DEEPSEEK_TOOL_MODELS).map(([tool, model]) => [model, tool as CangyuanDeepSeekTool]),
);

/** Resolve only the five Cangyuan DeepSeek tool aliases; these are endpoint IDs, not chat models. */
export function cangyuanDeepSeekToolForModel(modelId: string): CangyuanDeepSeekTool | null {
  const parsed = parseCangyuanRoutedModelName(String(modelId || '').trim());
  const publicModel = parsed.publicModel.split('/').at(-1)?.toLowerCase() || '';
  return toolByPublicModel.get(publicModel) || null;
}

export function isCangyuanOcrPurpose(value: unknown): value is CangyuanOcrPurpose {
  return value === 'text_recognition' || value === 'rich_layout_recognition';
}

export type CangyuanOcrPage = {
  index: number;
  text: string;
  finish_reason?: string;
};

export type CangyuanOcrResult = {
  id: string;
  object: 'ocr.result';
  purpose: CangyuanOcrPurpose;
  page_count: number;
  pages: CangyuanOcrPage[];
};

export const CANGYUAN_DEEPSEEK_TTS_MAX_BILLING_CHARACTERS = 10_000;

/** Cangyuan counts ASCII as one billing character and every other code point as two. */
export function cangyuanDeepSeekTtsBillingCharacterCount(value: string) {
  return Array.from(value).reduce((total, character) => total + (character.charCodeAt(0) <= 0x7f ? 1 : 2), 0);
}

/** Truncate user input without splitting Unicode code points or exceeding the provider's weighted limit. */
export function truncateCangyuanDeepSeekTtsText(value: string, maxBillingCharacters = CANGYUAN_DEEPSEEK_TTS_MAX_BILLING_CHARACTERS) {
  let total = 0;
  let result = '';
  for (const character of value) {
    const cost = character.charCodeAt(0) <= 0x7f ? 1 : 2;
    if (total + cost > maxBillingCharacters) break;
    result += character;
    total += cost;
  }
  return result;
}

export type CangyuanAsrResult = {
  request_id?: string;
  text: string;
  duration_ms?: number;
};
