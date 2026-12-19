#!/usr/bin/env node
import { readFileSync } from 'node:fs';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';

const DEFAULT_PORTS = [
  ...Array.from({ length: 11 }, (_, index) => 3210 + index),
  ...Array.from({ length: 11 }, (_, index) => 3000 + index),
];
const MAX_IMAGE_DATA_URL_LENGTH = 18 * 1024 * 1024;
const REQUEST_TIMEOUT_MS = 15 * 60 * 1000;

const packageInfo = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
const server = new McpServer({
  name: 'sanmao-ai',
  version: String(packageInfo.version || '0.0.0'),
});

let lastKnownOrigin = '';

function localOriginFromEnvironment() {
  const configured = String(process.env.SANMAO_AGENT_URL || '').trim();
  if (!configured) return '';
  let url;
  try {
    url = new URL(configured);
  } catch {
    throw new Error('SANMAO_AGENT_URL 必须是本机 SANMAO.AI 地址。');
  }
  const host = url.hostname.toLowerCase();
  if (url.protocol !== 'http:' || !['localhost', '127.0.0.1', '::1', '[::1]'].includes(host)
    || url.username || url.password || url.pathname !== '/' || url.search || url.hash) {
    throw new Error('SANMAO_AGENT_URL 只允许指向 localhost、127.0.0.1 或 ::1。');
  }
  return url.origin;
}

async function checkPlatform(origin, timeoutMs = 700) {
  try {
    const response = await fetch(new URL('/api/health', origin), {
      cache: 'no-store',
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!response.ok) return '';
    const health = await response.json();
    return health?.service === 'sanmao-ai-studio' ? origin : '';
  } catch {
    return '';
  }
}

async function resolvePlatformOrigin() {
  const configuredOrigin = localOriginFromEnvironment();
  if (configuredOrigin) {
    const configuredHealth = await checkPlatform(configuredOrigin);
    if (configuredHealth) return configuredHealth;
    throw new Error('无法连接 SANMAO_AGENT_URL 指定的本机 SANMAO.AI。请先启动平台并检查端口。');
  }

  if (lastKnownOrigin) {
    const knownHealth = await checkPlatform(lastKnownOrigin, 500);
    if (knownHealth) return knownHealth;
  }

  const configuredPort = Number(process.env.SANMAO_AGENT_PORT || 0);
  const ports = [...new Set([
    ...(Number.isInteger(configuredPort) && configuredPort >= 1024 && configuredPort <= 65535 ? [configuredPort] : []),
    ...DEFAULT_PORTS,
  ])];
  const origins = await Promise.all(ports.map((port) => checkPlatform('http://127.0.0.1:' + port)));
  const found = origins.find(Boolean);
  if (!found) {
    throw new Error('未找到正在运行的 SANMAO.AI。请先启动平台；默认端口范围为 3210–3220。');
  }
  lastKnownOrigin = found;
  return found;
}

function messageText(error) {
  const message = error instanceof Error ? error.message : String(error || '未知错误');
  if (/TimeoutError|AbortError|timed out|timeout/i.test(message)) {
    return '等待平台响应超时，生成结果状态未确认。请先查看 SANMAO.AI 生成记录，再决定是否重试，避免重复提交。';
  }
  return message;
}

async function requestJson(origin, pathname, body) {
  let response;
  try {
    response = await fetch(new URL(pathname, origin), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
  } catch (error) {
    throw new Error(messageText(error));
  }

  const raw = await response.text();
  let payload;
  try { payload = raw ? JSON.parse(raw) : {}; } catch { payload = { error: raw.slice(0, 1200) }; }
  if (!response.ok) {
    const detail = typeof payload?.error === 'string' ? payload.error : 'SANMAO.AI 请求失败。';
    throw new Error('SANMAO.AI 返回 HTTP ' + response.status + '：' + detail);
  }
  return payload;
}

function textResult(value) {
  return { content: [{ type: 'text', text: typeof value === 'string' ? value : JSON.stringify(value, null, 2) }] };
}

function registerTool(name, config, handler) {
  server.registerTool(name, config, async (args) => {
    try {
      return textResult(await handler(args));
    } catch (error) {
      return { content: [{ type: 'text', text: messageText(error) }], isError: true };
    }
  });
}

function normalizeStoredImageReference(value, origin) {
  const reference = String(value || '').trim();
  if (reference.startsWith('data:image/')) {
    if (reference.length > MAX_IMAGE_DATA_URL_LENGTH
      || !/^data:image\/(?:png|jpeg|webp|gif);base64,[A-Za-z0-9+/=\r\n]+$/i.test(reference)) {
      throw new Error('参考图必须是小于限制的 PNG、JPEG、WebP 或 GIF Base64 图片。');
    }
    return reference;
  }

  let url;
  try { url = new URL(reference, origin); } catch {
    throw new Error('参考图必须来自 SANMAO.AI 媒体库或是有效图片数据。');
  }
  const base = new URL(origin);
  if (url.origin !== base.origin || !/^\/api\/storage\/(?:file|image|images)(?:\/|$)/.test(url.pathname)) {
    throw new Error('为保护本机服务，参考图只接受 SANMAO.AI 媒体库地址或图片数据。');
  }
  return url.toString();
}

function absolutizeResultUrl(value, origin) {
  const raw = String(value || '').trim();
  if (!raw) return '';
  try { return new URL(raw, origin).toString(); } catch { return raw; }
}

registerTool('sanmao_platform_status', {
  title: '检查 SANMAO.AI 连接',
  description: '检查本机 SANMAO.AI 是否运行，并返回平台版本及当前由平台自动路由的媒体能力。',
  inputSchema: {},
  annotations: { readOnlyHint: true, destructiveHint: false },
}, async () => {
  const origin = await resolvePlatformOrigin();
  const response = await fetch(new URL('/api/health', origin), {
    cache: 'no-store',
    signal: AbortSignal.timeout(3000),
  });
  const health = await response.json();
  if (!response.ok || health?.service !== 'sanmao-ai-studio') {
    throw new Error('SANMAO.AI 健康检查失败。');
  }
  return {
    connected: true,
    version: health.version,
    capabilities: ['图片生成与改图', '视频生成与任务查询', '文字配音'],
    modelSelection: '由 SANMAO.AI 自动选择当前可用模型',
  };
});

registerTool('sanmao_generate_image', {
  title: '生成或编辑图片',
  description: '使用 SANMAO.AI 当前自动选择的图片模型生成图片；可选传入一张 SANMAO.AI 媒体库图片或图片数据进行编辑。调用可能产生服务商费用。',
  inputSchema: {
    prompt: z.string().trim().min(1).max(10000).describe('图片描述或编辑要求'),
    count: z.number().int().min(1).max(4).optional().describe('生成数量，默认 1'),
    referenceImage: z.string().max(MAX_IMAGE_DATA_URL_LENGTH).optional().describe('可选的 SANMAO.AI 媒体库图片地址或图片 Base64 Data URL'),
  },
  annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true },
}, async ({ prompt, count, referenceImage }) => {
  const origin = await resolvePlatformOrigin();
  const reference = referenceImage ? normalizeStoredImageReference(referenceImage, origin) : '';
  const payload = await requestJson(origin, '/api/generate', {
    prompt,
    model: 'auto',
    source: 'agent',
    ...(count ? { count } : {}),
    imageOperation: reference ? 'edit' : 'generate',
    ...(reference ? { references: [reference] } : {}),
  });
  const images = Array.isArray(payload.images)
    ? payload.images.map((image) => ({
        ...image,
        url: absolutizeResultUrl(image?.url, origin),
      }))
    : [];
  return { ...payload, images };
});

registerTool('sanmao_generate_video', {
  title: '生成视频',
  description: '通过 SANMAO.AI 当前自动选择的视频模型提交生成任务。返回任务 ID 后可用 sanmao_get_video_task 查询进度。调用可能产生服务商费用。',
  inputSchema: {
    prompt: z.string().trim().min(1).max(10000).describe('视频内容描述'),
    seconds: z.number().int().min(1).max(30).optional().describe('期望时长秒数，实际可用范围由当前平台模型决定'),
    aspectRatio: z.string().trim().max(20).optional().describe('期望宽高比，例如 16:9 或 9:16'),
    referenceImage: z.string().max(MAX_IMAGE_DATA_URL_LENGTH).optional().describe('可选的 SANMAO.AI 媒体库图片地址或图片 Base64 Data URL'),
  },
  annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true },
}, async ({ prompt, seconds, aspectRatio, referenceImage }) => {
  const origin = await resolvePlatformOrigin();
  const reference = referenceImage ? normalizeStoredImageReference(referenceImage, origin) : '';
  return requestJson(origin, '/api/video/generate', {
    model: 'auto',
    source: 'agent',
    idempotencyKey: crypto.randomUUID(),
    input: {
      prompt,
      ...(seconds ? { seconds } : {}),
      ...(aspectRatio ? { aspectRatio } : {}),
      ...(reference ? { referenceImages: [reference], videoMode: 'reference' } : {}),
    },
  });
});

registerTool('sanmao_get_video_task', {
  title: '查询视频任务',
  description: '根据 SANMAO.AI 视频任务 ID 查询当前生成状态与结果地址。',
  inputSchema: {
    taskId: z.string().trim().min(1).max(200).describe('生成视频时返回的任务 ID'),
  },
  annotations: { readOnlyHint: true, destructiveHint: false },
}, async ({ taskId }) => {
  const origin = await resolvePlatformOrigin();
  const response = await fetch(new URL('/api/video/tasks/' + encodeURIComponent(taskId), origin), {
    cache: 'no-store',
    signal: AbortSignal.timeout(30_000),
  });
  const raw = await response.text();
  let payload;
  try { payload = raw ? JSON.parse(raw) : {}; } catch { payload = { error: raw.slice(0, 1200) }; }
  if (!response.ok) {
    throw new Error(typeof payload?.error === 'string' ? payload.error : '查询视频任务失败。');
  }
  if (payload?.task && typeof payload.task === 'object') {
    const task = payload.task;
    if (task.videoUrl) task.videoUrl = absolutizeResultUrl(task.videoUrl, origin);
    if (task.url) task.url = absolutizeResultUrl(task.url, origin);
  }
  return payload;
});

registerTool('sanmao_synthesize_speech', {
  title: '生成配音',
  description: '使用 SANMAO.AI 当前可用的默认配音模型把文本转换成音频。调用可能产生服务商费用。',
  inputSchema: {
    text: z.string().trim().min(1).max(10000).describe('需要转换成语音的文本'),
    voice: z.string().trim().max(100).optional().describe('可选音色名称'),
    speed: z.number().min(0.25).max(4).optional().describe('可选语速'),
    format: z.enum(['mp3', 'mp3_hq', 'wav', 'opus', 'aac', 'flac', 'pcm']).optional().describe('可选输出格式'),
  },
  annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true },
}, async ({ text, voice, speed, format }) => {
  const origin = await resolvePlatformOrigin();
  let response;
  try {
    response = await fetch(new URL('/api/audio/speech', origin), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        text,
        modelId: 'auto',
        source: 'agent',
        ...(voice ? { voice } : {}),
        ...(speed !== undefined ? { speed } : {}),
        ...(format ? { format } : {}),
      }),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
  } catch (error) {
    throw new Error(messageText(error));
  }
  if (!response.ok) {
    const raw = await response.text();
    let payload;
    try { payload = raw ? JSON.parse(raw) : {}; } catch { payload = { error: raw.slice(0, 1200) }; }
    throw new Error('SANMAO.AI 返回 HTTP ' + response.status + '：' + String(payload?.error || '配音生成失败。'));
  }
  await response.arrayBuffer();
  const audioUrl = absolutizeResultUrl(response.headers.get('X-Audio-Url'), origin);
  return {
    ok: true,
    audioUrl,
    contentType: response.headers.get('Content-Type') || '',
    model: decodeURIComponent(response.headers.get('X-Audio-Model') || ''),
    logId: response.headers.get('X-Audio-Log-Id') || '',
    message: audioUrl ? '配音生成完成。' : '配音生成完成，但平台没有返回媒体库链接。',
  };
});

const transport = new StdioServerTransport(process.stdin, process.stdout, { maxBufferSize: 24 * 1024 * 1024 });
await server.connect(transport);
