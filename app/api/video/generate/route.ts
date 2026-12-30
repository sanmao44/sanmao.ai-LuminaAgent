import { isTrustedAppRequest } from '@/lib/auth';
import { runVideoGeneration } from '@/apps/worker/task-entry';
import type { VideoGenerationInput } from '@/lib/types';
import { normalizeGenerationSource } from '@/lib/generation-source';
import { beginRuntimeRequest, RuntimeDrainingError } from '@/lib/runtime-operation';
import { parseVideoModelParameterValues, VideoRequestConflictError } from '@/packages/contracts/video-generation';

export const runtime = 'nodejs';
export const maxDuration = 1800;

function isEmptyMediaAlias(value: unknown) {
  if (value === undefined || value === null) return true;
  if (typeof value === 'string') return value.trim() === '';
  return Array.isArray(value) && value.length === 0;
}

function mediaAliasValue(raw: Record<string, unknown>, primary: string, alias: string, label: string) {
  const hasPrimary = Object.prototype.hasOwnProperty.call(raw, primary);
  const hasAlias = Object.prototype.hasOwnProperty.call(raw, alias);
  if (!hasPrimary) return raw[alias];
  if (!hasAlias) return raw[primary];
  const primaryValue = raw[primary];
  const aliasValue = raw[alias];
  if (isEmptyMediaAlias(primaryValue)) return aliasValue;
  if (isEmptyMediaAlias(aliasValue)) return primaryValue;
  if (JSON.stringify(primaryValue) === JSON.stringify(aliasValue)) return primaryValue;
  throw new Error(`视频请求的${label}字段冲突，请只保留一种字段写法。`);
}

export async function POST(request: Request) {
  if (!isTrustedAppRequest(request)) return Response.json({ error: '需要管理员登录。' }, { status: 401 });
  let releaseRuntimeRequest = async () => {};
  try {
    releaseRuntimeRequest = await beginRuntimeRequest('video-generate');
    const body = await request.json();
    const raw = body.input && typeof body.input === 'object' && !Array.isArray(body.input)
      ? body.input as Record<string, unknown>
      : body as Record<string, unknown>;
    const input = {
      prompt: String(raw.prompt || ''),
      operation: raw.operation,
      seconds: raw.seconds,
      aspectRatio: raw.aspectRatio || raw.aspect_ratio,
      resolution: raw.resolution,
      firstFrame: mediaAliasValue(raw, 'firstFrame', 'first_frame', '首帧'),
      lastFrame: mediaAliasValue(raw, 'lastFrame', 'last_frame', '尾帧'),
      referenceImages: mediaAliasValue(raw, 'referenceImages', 'reference_image_urls', '参考图片'),
      referenceVideos: mediaAliasValue(raw, 'referenceVideos', 'reference_videos', '参考视频'),
      referenceVideo: mediaAliasValue(raw, 'referenceVideo', 'video', '源视频'),
      audios: mediaAliasValue(raw, 'audios', 'audio_urls', '参考音频'),
      audio: raw.audio,
      referenceMode: raw.referenceMode === 'multiframe' || raw.referenceMode === 'multimodal' ? raw.referenceMode : undefined,
      videoMode: raw.videoMode || raw.mode,
      width: raw.width,
      height: raw.height,
      numFrames: raw.numFrames ?? raw.num_frames,
      frameRate: raw.frameRate ?? raw.frame_rate,
      videoSize: raw.videoSize ?? raw.size,
      referenceVideoStartSeconds: raw.referenceVideoStartSeconds ?? raw.start_seconds,
      referenceVideoEndSeconds: raw.referenceVideoEndSeconds ?? raw.end_seconds,
      requireAudio: raw.requireAudio ?? raw.require_audio,
      generateAudio: raw.generateAudio ?? raw.generate_audio,
      modelParameters: parseVideoModelParameterValues(raw.modelParameters ?? raw.model_parameters),
    } as VideoGenerationInput;
    const key = request.headers.get('Idempotency-Key') || String(body.idempotencyKey || '');
    const external = request.headers.get('x-sanmao-agent-connect') === 'stdio'
      ? await (await import('@/apps/api/agent-connect-models')).resolveConnectModel('video', body.model) : null;
    if (external && 'error' in external) return Response.json({ error: external.error }, { status: 403 });
    const requestScope = external ? body.requestScope : undefined;
    if (requestScope !== undefined && (typeof requestScope !== 'string' || !/^[a-f0-9]{64}$/u.test(requestScope) || !key)) {
      return Response.json({ error: '视频请求标识无效。' }, { status: 400 });
    }
    const task = await runVideoGeneration({
      modelId: external?.id ?? String(body.model || 'auto'),
      ...(external?.exact ? { exactModel: true } : {}),
      input,
      idempotencyKey: key,
      ...(requestScope ? { requestScope } : {}),
      source: normalizeGenerationSource(body.source, 'workspace'),
      ...(typeof body.projectId === 'string' && body.projectId.trim() ? { projectId: body.projectId.trim() } : {}),
      ...(typeof body.canvasId === 'string' && body.canvasId.trim() ? { canvasId: body.canvasId.trim() } : {}),
      ...(typeof body.nodeId === 'string' && body.nodeId.trim() ? { nodeId: body.nodeId.trim() } : {}),
    });
    if (task?.status === 'failed') {
      return Response.json({ ok: false, error: task.error || '视频生成失败', task }, { status: 502 });
    }
    return Response.json({ ok: true, task }, { status: 202 });
  } catch (error) {
    if (error instanceof VideoRequestConflictError) return Response.json({ error: error.message }, { status: 409 });
    if (error instanceof RuntimeDrainingError) return Response.json({ error: error.message, retryable: true }, { status: 409 });
    return Response.json({ error: error instanceof Error ? error.message : '视频生成失败' }, { status: 400 });
  } finally {
    await releaseRuntimeRequest();
  }
}
