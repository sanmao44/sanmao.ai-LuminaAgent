import { z } from 'zod';

const color = z.string().regex(/^#[\da-f]{6}$/i);
const point = z.number().min(-100).max(200);
const layer = z.strictObject({
  x: point, y: point, width: z.number().min(0.1).max(200), height: z.number().min(0.1).max(200),
  color,
  kind: z.enum(['rect', 'ellipse', 'path', 'text']),
  path: z.string().min(1).max(1_400).regex(/^M[\d\s.,+\-MmLlHhVvCcSsQqTtAaZz]+$/).optional(),
  text: z.string().trim().min(1).max(80).optional(),
  size: z.number().min(1).max(18).optional(),
  rotation: z.number().min(-180).max(180).optional(),
  opacity: z.number().min(0.05).max(1).optional(),
  motion: z.strictObject({
    type: z.enum(['rise', 'fold', 'fade', 'move', 'sway', 'zoom']),
    delay: z.number().min(0).max(29), seconds: z.number().min(0.15).max(30),
    x: point.optional(), y: point.optional(),
  }).optional(),
});

export const videoCompositionSchema = z.strictObject({
  aspect: z.enum(['9:16', '16:9', '1:1']),
  treatment: z.enum(['flat', 'paper']),
  subtitles: z.boolean(),
  speech: z.enum(['none', 'zh', 'en']),
  scenes: z.array(z.strictObject({
    seconds: z.number().min(1).max(30).multipleOf(0.25),
    background: z.tuple([color, color]),
    line: z.string().trim().min(1).max(100).optional(),
    layers: z.array(layer).min(1).max(64),
  })).min(1).max(6),
});

export type VideoComposition = z.infer<typeof videoCompositionSchema>;
export const videoCompositionToolSchema = z.toJSONSchema(videoCompositionSchema, { target: 'draft-7' });
export const videoDimensions = { '9:16': [720, 1280], '16:9': [1280, 720], '1:1': [960, 960] } as const;

export function validateVideoComposition(value: unknown) {
  const parsed = videoCompositionSchema.safeParse(value);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    return { error: `合成参数无效（${issue.path.join('.') || 'composition'}，${issue.code}）。` } as const;
  }
  const { scenes, speech, subtitles } = parsed.data;
  if (scenes.reduce((sum, scene) => sum + scene.seconds, 0) > 30) return { error: '短片时长上限为 30 秒。' } as const;
  if ((subtitles || speech !== 'none') && !scenes.some((scene) => scene.line)) return { error: '配音或字幕需要场景台词。' } as const;
  for (const scene of scenes) {
    for (const item of scene.layers) {
      if ((item.kind === 'path') !== Boolean(item.path) || (item.kind === 'text') !== Boolean(item.text)) {
        return { error: '路径图层须提供 path，文字图层须提供 text。' } as const;
      }
      if (item.motion && item.motion.delay + item.motion.seconds > scene.seconds + 1e-8) {
        return { error: '图层动画必须落在所属场景内。' } as const;
      }
    }
  }
  if (scenes.length === 1 && !scenes[0].layers.some((item) => item.motion)) return { error: '短片需要可见的图层运动。' } as const;
  return { data: parsed.data } as const;
}
