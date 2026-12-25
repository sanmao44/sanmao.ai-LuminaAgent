export const DEFAULT_CANVAS_OUTPAINT_PROMPT = "保持原图不变，填充白色区域。";
const LEGACY_CANVAS_OUTPAINT_PROMPT = "把扩展区域补成同一张连续画面，沿原图边缘延续场景、视角、透视、纹理与光线；交界处自然重绘融合，不要左右各拼一块独立场景。原图中央主体保持不变。";

export function canvasOutpaintPrompt(value: unknown) {
  if (typeof value !== "string" || !value.trim() || value.trim() === LEGACY_CANVAS_OUTPAINT_PROMPT) {
    return DEFAULT_CANVAS_OUTPAINT_PROMPT;
  }
  return value.trim();
}
