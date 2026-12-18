import { parseCangyuanRoutedModelName } from './cangyuan-model-routing';

/** Public Cangyuan names that the current model catalog marks as deprecated. */
export const CANGYUAN_DEPRECATED_PUBLIC_MODELS = Object.freeze([
  'midjourney-1k',
  'midjourney-2k',
  'sd15-seedance-2.5',
  'sd24-seedance-2.5',
] as const);

const deprecatedPublicModels = new Set<string>(CANGYUAN_DEPRECATED_PUBLIC_MODELS);

export function isCangyuanDeprecatedPublicModel(modelId: string) {
  const publicModel = parseCangyuanRoutedModelName(modelId).publicModel;
  const normalized = publicModel.split(':').at(-1)?.split('/').at(-1)?.toLowerCase() || '';
  return deprecatedPublicModels.has(normalized);
}
