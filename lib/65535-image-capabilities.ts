/** Model-specific controls exposed by the 65535 image playground. */
export const BANANA3_IMAGE_RESOLUTIONS = ["1K", "2K", "4K", "8K"] as const;
export const BANANA3_SVG_MAX_DIMENSION = 2048;
export const GPT_IMAGE_2_N_RESOLUTIONS = ["1K", "2K"] as const;
export function is65535Banana3Model(rawModelId: string) {
  return /^gemini-nano-banana-3$/i.test(String(rawModelId || '').trim());
}

/** The 65535 -n variant is an agent workflow, not an n/quality/4K parameter variant. */
export function is65535GptImage2NModel(rawModelId: string) {
  return /^gpt-image-2-n$/i.test(String(rawModelId || '').trim());
}

/** The playground exposes planning complexity only for the GPT Image 2.6 family. */
export function is65535ImageComplexityModel(rawModelId: string) {
  return /^gpt-image-2\.6(?:$|[-_.])/i.test(String(rawModelId || '').trim());
}
