import type { HyperframesRequest } from '../contracts/local-command';
import { connectorDirective } from './connector-request';
import type { VideoComposition, VideoFrameRate, VideoResolution } from '../contracts/video-composition';

const PART = '[a-zA-Z0-9][a-zA-Z0-9_-]{0,59}';
const RESERVED = /^(?:con|prn|aux|nul|com[0-9]|lpt[0-9])$/i;
const PROJECT = new RegExp(`^${PART}$`);
const OUTPUT = new RegExp(`^${PART}\\.mp4$`, 'i');
const INIT = new RegExp(`^(?:npx +)?hyperframes +init +(${PART}) +--example +blank$`, 'i');
const DIRECTORY = new RegExp(`^cd +(${PART})$`, 'i');
const RENDER = new RegExp(`^(?:npx +)?hyperframes +render +--output +(${PART}\\.mp4)$`, 'i');
const BLANK_VIDEO = new RegExp(`^(?:请|帮我)?(?:用|使用)\\s*HyperFrames\\s*(?:渲染|生成)\\s*空白模板[，, ]*(?:(?:输出|生成|保存为)\\s*)(${PART}\\.mp4)[。.!！]?$`, 'iu');

export function hasHyperframesTarget(value: unknown): value is HyperframesRequest {
  if (!value || typeof value !== 'object') return false;
  const target = value as Partial<HyperframesRequest>;
  const { project, output } = target;
  return typeof project === 'string' && PROJECT.test(project) && !RESERVED.test(project)
    && typeof output === 'string' && OUTPUT.test(output) && !RESERVED.test(output.slice(0, -4))
    && (target.resolution === undefined || target.resolution === '720p' || target.resolution === '1080p')
    && (target.fps === undefined || [24, 25, 30, 50, 60].includes(target.fps))
    && Object.keys(value).every((key) => ['project', 'output', 'composition', 'resolution', 'fps'].includes(key));
}

/** Recognize an explicit recipe without interpreting shell syntax. */
export function parseHyperframesRequest(instruction: string): HyperframesRequest | null {
  let text = instruction.trim().replace(SKILL_PREFIX, (prefix, name, bracketName) => ENGINE.test(name || bracketName || '') ? '' : prefix);
  const natural = BLANK_VIDEO.exec(text)?.[1];
  if (natural) {
    const request = { project: 'blank-video', output: natural };
    return hasHyperframesTarget(request) ? { project: request.project, output: request.output } : null;
  }
  const prefix = /^(?:(?:请|帮我)?(?:实际)?(?:执行|运行)(?:下面|以下|这些)?(?:的)?(?:命令)?)[：:]?\s*/u.exec(text);
  if (prefix) text = text.slice(prefix[0].length).replace(/^```(?:bash|shell|sh|powershell)?\s*\r?\n([\s\S]*?)\r?\n```$/i, '$1');
  const [init, cd, render, extra] = text.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  if (extra || !init || !cd || !render) return null;
  const project = INIT.exec(init)?.[1];
  const directory = DIRECTORY.exec(cd)?.[1];
  const output = RENDER.exec(render)?.[1];
  const request = { project, output };
  return project === directory && hasHyperframesTarget(request) ? { project: request.project, output: request.output } : null;
}

const SKILL_PREFIX = /^\s*(?:请)?(?:用|使用)\s*(?:「([^」\n]{1,80})」|\[([^\]\n]{1,80})\])\s*(?:技能|插件)[：:]\s*/iu;
const ENGINE = /\bhyperframes(?:-cli)?\b/iu;
const VIDEO_FORMAT = /(?:视频|短片|成片|竖轴|竖屏|横屏|\bmp4\b|\breel\b|\bvideo\b)/iu;
const VIDEO_ACTION = /(?:制作|创作|做(?:一个|一段|一支|一条|个|段)|生成|合成|渲染|导出|出片|交付|给我|\brender\b|\bcreate\b|\bmake\b)/iu;
const SOFTWARE_BUILD_REQUEST = /(?:开发|编写|搭建|构建|实现|做|写|创建)\s*(?:一个|个|一款|款)?[^。！？\n]{0,28}(?:小工具|工具|软件|应用|程序)|\b(?:develop|build|implement|write|create)\b[^.!?\n]{0,48}\b(?:tool|software|app|application|program)\b/iu;
const TOOL_PROMOTION_VIDEO = /(?:工具|软件|应用|程序)[^。！？\n]{0,8}(?:宣传|推广|介绍|广告)(?:视频|短片|片)|(?:宣传|推广|介绍|广告)(?:视频|短片|片)[^。！？\n]{0,8}(?:工具|软件|应用|程序)/iu;
const TIME = /(?:^|[^.\d])(\d{1,3}(?:\.\d+)?)\s*(?:秒|seconds?\b|s\b)/iu;
const FOLLOWUP = /^(?:有工具[，,。！!\s]+)?(?:请\s*)?(?:你\s*)?(?:自己|直接|实际|现在)?\s*(?:(?:调用|使用)(?:工具)?|继续(?:执行|渲染|做|生成)?|执行|开始|照做|按刚才(?:的要求)?做)(?:吧|它|上一条|上面的任务)?[。.!！\s]*$/u;
const PLAN_ONLY = /(?:只|仅)(?:给我)?(?:写|提供|整理|输出|需要)?[^。！？\n]{0,30}(?:分镜|方案|脚本|提示词|教程)/u;
const QUESTION = /^(?:请问\s*|请\s*)?(?:怎么|如何|为什么|什么是|能不能|有没有|是否|解释|介绍|分析|评估|how\b|what\b|why\b|can\s+(?:it|hyperframes)\b)|[?？]\s*$|(?:先|只|仅)(?:给|写|提供|整理|输出|需要)?\s*(?:我)?\s*(?:分镜|方案|脚本|提示词|教程)|(?:不要|无需|暂不|先不|别)\s*(?:制作|生成|渲染|导出|执行|调用)(?:视频|成片|工具)?/iu;

export type HyperframesCreativeTurn = {
  kind: 'composition'; instruction: string; skill?: { id?: string; name: string };
  output: string; aspect?: VideoComposition['aspect']; seconds?: number; sceneCount?: number;
  resolution?: VideoResolution; fps?: VideoFrameRate; speech: VideoComposition['speech']; subtitles: boolean;
};

type TurnMessage = { role: 'user' | 'assistant'; content: string };

function creativeTurn(text: string, skillId?: string): HyperframesCreativeTurn | null {
  if (connectorDirective(text)?.explicit || /(?:不要|别|禁止)\s*(?:用|使用|做|调用)|(?:视频|动画|短片)(?:的)?(?:提示词|脚本|分镜|文案|方案|教程)(?:[。！.!]|$)/u.test(text)) return null;
  const prefix = SKILL_PREFIX.exec(text);
  const skillName = prefix?.[1] || prefix?.[2] || skillId || '';
  const instruction = (prefix ? text.slice(prefix[0].length) : text).trim();
  // Route only when the action and video deliverable appear in the same instruction clause.
  // Pasted scripts often mention short films and scene directions without requesting a video render.
  const hasVideoRequest = instruction.split(/[\n。！？!?；;]+/u)
    .some((clause) => VIDEO_ACTION.test(clause) && VIDEO_FORMAT.test(clause));
  const isSoftwareBuildRequest = SOFTWARE_BUILD_REQUEST.test(instruction) && !TOOL_PROMOTION_VIDEO.test(instruction);
  const secondsMatch = TIME.exec(instruction);
  if (QUESTION.test(instruction) || PLAN_ONLY.test(instruction)
    || (isSoftwareBuildRequest && !(skillName && secondsMatch && VIDEO_FORMAT.test(instruction)))
    || (!hasVideoRequest && !(skillName && secondsMatch && VIDEO_FORMAT.test(instruction)))) return null;
  const aspect = /9\s*[:：]\s*16|竖(?:轴|屏|版)|\bvertical\b|\bportrait\b/iu.test(instruction) ? '9:16'
    : /16\s*[:：]\s*9|横(?:屏|版)|\blandscape\b/iu.test(instruction) ? '16:9'
      : /1\s*[:：]\s*1|正方形|\bsquare\b/iu.test(instruction) ? '1:1' : undefined;
  const file = /(?:^|[\s“"「`：:，,])([\w-]+\.mp4)\b/iu.exec(instruction)?.[1];
  const count = /(?:^|[^\d])(\d{1,2}|[一二三四五六七八九十])\s*段(?:式|动画|画面|分镜)/u.exec(instruction)?.[1];
  const resolution: VideoResolution | undefined = /\b1080\s*p\b|全高清|\bFHD\b/iu.test(instruction) ? '1080p'
    : /\b720\s*p\b|高清\b/iu.test(instruction) ? '720p' : undefined;
  const fpsMatch = /(?:^|[^\d])(24|25|30|50|60)\s*(?:fps|帧(?:\s*\/\s*秒|每秒)?)/iu.exec(instruction);
  const fps = fpsMatch ? Number(fpsMatch[1]) as VideoFrameRate : undefined;
  const speech = !/(?:无|不要|不需要|不用|关闭|取消|不含)\s*(?:任何)?\s*(?:配音|旁白|语音)|\bno\s+voiceover\b/iu.test(instruction)
    && /(?:配音|旁白|语音合成|语音生成|\btts\b|\bvoiceover\b|\bnarrat(?:e|ion)\b)/iu.test(instruction);
  const subtitles = !/(?:无|不要|不需要|不用|关闭|取消|不加|不含)\s*(?:任何)?\s*字幕|\bno\s+(?:captions|subtitles)\b/iu.test(instruction)
    && /字幕|\bcaptions?\b|\bsubtitles?\b/iu.test(instruction);
  return {
    kind: 'composition', instruction, ...(skillName ? { skill: { id: skillId, name: skillName } } : {}),
    output: file || 'sanmao-video.mp4', aspect, seconds: secondsMatch ? Number(secondsMatch[1]) : undefined,
    sceneCount: count ? (Number(count) || '一二三四五六七八九十'.indexOf(count) + 1) : undefined,
    resolution, fps,
    speech: speech ? /英文(?:配音|旁白)|\benglish\b/iu.test(instruction) || !/[\u3400-\u9fff]/u.test(instruction) ? 'en' : 'zh' : 'none', subtitles,
  };
}

export function selectHyperframesTurn(instruction: string, messages: readonly TurnMessage[], skillId?: string) {
  const prefix = SKILL_PREFIX.exec(instruction.trim());
  const selectedEngine = ENGINE.test(skillId || '') || ENGINE.test(prefix?.[1] || prefix?.[2] || '');
  const blank = parseHyperframesRequest(instruction);
  if (blank && (!skillId || selectedEngine)) return { kind: 'recipe', request: blank } as const;
  const explicit = creativeTurn(instruction, skillId);
  if (explicit || skillId || !FOLLOWUP.test(instruction.trim())) return explicit;
  const recentUsers = messages.filter((message) => message.role === 'user').slice(-4, -1).reverse();
  for (const message of recentUsers) {
    const previous = message.content.trim();
    if (FOLLOWUP.test(previous)) continue;
    if (connectorDirective(previous)) return null;
    const recipe = parseHyperframesRequest(previous);
    return recipe ? { kind: 'recipe', request: recipe } as const : creativeTurn(previous);
  }
  return null;
}
