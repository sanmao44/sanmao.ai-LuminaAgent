import { z } from 'zod';
import { hasHyperframesTarget, type HyperframesCreativeTurn } from '@/packages/agent-core/hyperframes-request';
import type { HyperframesRequest } from '@/packages/contracts/local-command';
import type { VideoComposition } from '@/packages/contracts/video-composition';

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

const videoCompositionSchema = z.strictObject({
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

export const videoCompositionToolSchema = z.toJSONSchema(videoCompositionSchema, { target: 'draft-7' });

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
  const data: VideoComposition = parsed.data;
  return { data } as const;
}

export function isHyperframesRequest(value: unknown): value is HyperframesRequest {
  return hasHyperframesTarget(value) && (value.composition === undefined || Boolean(validateVideoComposition(value.composition).data));
}

export function bindHyperframesComposition(turn: HyperframesCreativeTurn, value: unknown) {
  const parsed = validateVideoComposition(value);
  if (!parsed.data) return { error: parsed.error } as const;
  const composition = parsed.data;
  const total = composition.scenes.reduce((sum, scene) => sum + scene.seconds, 0);
  if (turn.seconds !== undefined && turn.seconds !== total) return { error: `场景时长合计须为 ${turn.seconds} 秒。` } as const;
  if (turn.aspect && turn.aspect !== composition.aspect) return { error: `画幅须为 ${turn.aspect}。` } as const;
  if (turn.sceneCount && turn.sceneCount !== composition.scenes.length) return { error: `需要 ${turn.sceneCount} 个场景。` } as const;
  if (turn.speech !== composition.speech || turn.subtitles !== composition.subtitles) return { error: '配音语言及字幕开关须遵照用户指定的要求。' } as const;
  const request = { project: 'video-composition', output: turn.output, composition };
  return isHyperframesRequest(request) ? { request } as const : { error: 'MP4 文件名不符合本地执行格式。' } as const;
}
