import { imageDownloadAuth, upscaleImage } from '@/lib/providers';
import { appendGenerationLog, finishGenerationLog, startGenerationLog } from '@/lib/generation-log';
import { resolveStoredImageReference } from '@/lib/image-storage';
import { persistGenerationResult } from '@/lib/generation-persistence';
import { getPublicState, getRuntimeImageModelForCapability } from '@/lib/store';
import { isTrustedAppRequest } from '@/lib/auth';
import { referenceRecordsForLog } from '@/lib/reference-images';
import { normalizeGenerationSource, type GenerationSource } from '@/lib/generation-source';
import { runUpscaleGeneration } from '@/apps/worker/task-entry';
import { isUpscaleModelId } from '@/lib/upscale-catalog';
import { beginRuntimeRequest, RuntimeDrainingError } from '@/lib/runtime-operation';

export const runtime = 'nodejs';
export const maxDuration = 1800;

export async function POST(request: Request) {
  if (!isTrustedAppRequest(request)) return Response.json({ error: '需要管理员登录。', upscaleRequestNotSubmitted: true }, { status: 401 });
  const startedAt = Date.now();
  let promptForLog = '';
  let sourceForLog: GenerationSource = 'workspace';
  let errorStatus = 502;
  let logId: string | undefined;
  let providerRequestStarted = false;
  let releaseRuntimeRequest = async () => {};
  try {
    releaseRuntimeRequest = await beginRuntimeRequest('image-upscale');
    const body = await request.json();
    sourceForLog = normalizeGenerationSource(body.source, 'workspace');
    promptForLog = String(body.prompt || '').trim() || 'Upscale this image';
    const reference = String(body.reference || '').trim();
    const referenceRecords = referenceRecordsForLog(body.referenceImages);
    if (!reference) { errorStatus = 400; throw new Error('请先选择一张需要超分的图片。'); }
    const publicState = await getPublicState();
    const resolvedReference = await resolveStoredImageReference(reference, publicState.settings.imageStoragePath);
    const requestedModel = String(body.model || 'auto').trim();
    const hasConnectedCloud = publicState.upscaleConnections.some((connection) => connection.connected);
    if (isUpscaleModelId(requestedModel) || (requestedModel === 'auto' && hasConnectedCloud)) {
      providerRequestStarted = true;
      const cloud = await runUpscaleGeneration({
        reference,
        sourceImageId: String(body.sourceImageId || '').trim() || undefined,
        requestedModel,
        scale: body.scale,
        outputFormat: body.outputFormat,
        outputQuality: body.outputQuality,
        idempotencyKey: String(body.idempotencyKey || body.taskId || '').trim() || undefined,
        logId: String(body.taskId || '').trim() || undefined,
        prompt: promptForLog,
        source: sourceForLog,
        references: referenceRecords.length ? referenceRecords : undefined,
      });
      const task = cloud.task;
      return Response.json({
        ok: true,
        taskId: task.id,
        status: task.status,
        images: task.localImageUrl ? [{ url: task.localImageUrl }] : [],
        sourceImageId: task.sourceImageId,
        model: { id: cloud.model.id, name: cloud.model.displayName, provider: cloud.model.providerName },
      }, { headers: { 'Cache-Control': 'no-store' } });
    }
    const runtime = await getRuntimeImageModelForCapability(String(body.model || 'auto'), 'upscale');
    if (!runtime) { errorStatus = 400; throw new Error('没有可用的超分模型。请重新读取模型，并启用 SeedVR2-7B 或其他带“超分”标签的模型。'); }
    const size = String(body.size || '').trim().toLowerCase();
    if (!/^\d+x\d+$/.test(size)) { errorStatus = 400; throw new Error('SeedVR2 的 size 必须是 WIDTHxHEIGHT，例如 2048x2048。'); }
    const [width, height] = size.split('x').map(Number);
    if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width <= 0 || height <= 0) { errorStatus = 400; throw new Error('目标尺寸无效，请使用正整数 WIDTHxHEIGHT。'); }
    const seed = Number.isFinite(Number(body.seed)) ? Number(body.seed) : 42;
    const colorCorrection = ['wavelet', 'none'].includes(String(body.colorCorrection || '')) ? String(body.colorCorrection) : 'wavelet';
    const resizeMethod = String(body.resizeMethod || '') === 'bicubic' ? 'bicubic' : String(body.resizeMethod || '') === 'nearest' ? 'nearest' : 'lanczos';
    const longEdge = Math.max(width, height);
    const resolution = longEdge <= 1536 ? '1K' : longEdge <= 3072 ? '2K' : '4K';
    logId = await startGenerationLog({ mode: 'upscale', source: sourceForLog, prompt: promptForLog, modelId: runtime.model.id, modelName: runtime.model.displayName, providerName: runtime.provider.name, resolution, outputSize: `${width}×${height}`, count: 1, references: referenceRecords.length ? referenceRecords : undefined }, String(body.taskId || ''));
    // Once a billable upscale request starts, a browser disconnect must not
    // abort the provider call. Keep it alive so its result can be persisted
    // and recovered from the generation log by the canvas.
    const generationLogId = logId;
    providerRequestStarted = true;
    const images = await upscaleImage(runtime.provider, runtime.model.rawId, {
      reference: resolvedReference, size, seed, colorCorrection, resizeMethod, prompt: String(body.prompt || ''),
      onTaskAccepted: async (providerTaskId) => {
        await finishGenerationLog(generationLogId, { providerTaskId }).catch(() => undefined);
      },
    });
    const providerFinishedAt = Date.now();
    const stored = await persistGenerationResult({ images, storagePath: publicState.settings.imageStoragePath, startedAt, providerFinishedAt, logId, downloadAuth: imageDownloadAuth(runtime.provider) });
    return Response.json({ ok: true, images: stored.images, storagePath: stored.path, size, seed, colorCorrection, resizeMethod, model: { id: runtime.model.id, name: runtime.model.displayName, provider: runtime.provider.name } });
  } catch (error) {
    if (error instanceof RuntimeDrainingError) {
      return Response.json({ error: error.message, retryable: true, upscaleRequestNotSubmitted: true }, { status: 409 });
    }
    const cancelled = error instanceof Error && error.message === 'GENERATION_CANCELLED';
    const message = cancelled ? '任务已取消，已停止等待服务商返回' : error instanceof Error ? error.message : '图片超分失败。';
    const failure = { status: 'error' as const, mode: 'upscale' as const, source: sourceForLog, prompt: promptForLog, durationMs: Date.now() - startedAt, error: message };
    const providerFailure = error && typeof error === 'object' ? error as {
      providerPossiblyAccepted?: unknown; providerTaskId?: unknown; providerTaskTerminalFailure?: unknown;
    } : undefined;
    const providerPossiblyAccepted = providerFailure?.providerPossiblyAccepted === true;
    const providerTerminalFailure = providerFailure?.providerTaskTerminalFailure === true && !providerPossiblyAccepted;
    const providerTaskId = typeof providerFailure?.providerTaskId === 'string' ? providerFailure.providerTaskId : undefined;
    // A lost receipt is not an upstream failure. Preserve the accepted task's identity.
    if (logId && providerPossiblyAccepted && providerTaskId) {
      await finishGenerationLog(logId, { providerTaskId }).catch(() => undefined);
    } else if (logId && !providerPossiblyAccepted) {
      await finishGenerationLog(logId, {
        ...failure,
        ...(providerTerminalFailure ? { errorCode: 'upscale_provider_failed' } : {}),
      }).catch(() => undefined);
    } else if (!logId) await appendGenerationLog(failure).catch(() => undefined);
    return Response.json({
      error: message,
      ...(!providerRequestStarted ? { upscaleRequestNotSubmitted: true } : {}),
      ...(providerTerminalFailure ? { upscaleTaskTerminal: true } : {}),
      ...(providerPossiblyAccepted ? { providerPossiblyAccepted: true } : {}),
      ...(providerTaskId ? { providerTaskId } : {}),
    }, { status: cancelled ? 499 : errorStatus });
  } finally {
    await releaseRuntimeRequest();
  }
}
