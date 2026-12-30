import { createHash } from 'node:crypto';
import { VideoRequestConflictError } from '@/packages/contracts/video-generation';
import { finishGenerationLog, startGenerationLog } from './generation-log';
import { getPublicState, getProviderWithKey, getRuntimeVideoModel, markProviderCredentialFailure } from './store';
import { persistGeneratedVideos } from './video-storage';
import { reviewStoredVideoArtifact } from './creative-review/video';
import { reviewCreativeVisualsLocally } from './creative-review/local-vision';
import { resolveFfmpeg } from './video-trim-service';
import { canRecoverVideoTaskResult, claimFailedVideoTaskRetry, claimVideoTaskSubmission, createVideoTask, findVideoTask, findVideoTaskByIdempotencyKey, releaseFailedVideoTaskRetry, resumeVideoTaskResultRecovery, updateActiveVideoTask, updateVideoTask, VIDEO_TASK_SUBMISSION_TIMEOUT_MS, type VideoTask } from './video-task-store';
import { idempotencyKey, pollJimengVideo, pollRemoteVideo, runJimengVideo, submitRemoteVideo, VideoProviderError, type VideoProviderTask } from './video-providers';
import type { GeneratedVideo, VideoGenerationInput } from './types';
import type { CreativeReviewReport } from '@/packages/contracts/creative-review';
import { getVideoModelLimits, getVideoModelLimitsForInput, VIDEO_INPUT_SAFETY_LIMITS } from './video-model-limits';
import { validateCangyuanVideoInput } from './cangyuan-video-capabilities';
import { usesCangyuanVideoProtocol } from './cangyuan-provider';
import { is65535Provider, isJimengProvider, isAgnesProvider } from './video-platform';
import { prepareVideoInputMedia } from './video-input-media';
import type { GenerationSource } from './generation-source';
import { canRetryVideoTask, isStaleVideoTask, videoTaskRuntime } from './video-task-runtime';
import { BufferedRuntimeObserver, type RuntimeObserver } from '@/packages/contracts/observability';

function cleanInput(
  input: VideoGenerationInput,
  defaultSeconds?: number,
  maxReferenceImages: number = VIDEO_INPUT_SAFETY_LIMITS.maxReferenceImages,
  maxSeconds = 60,
): VideoGenerationInput {
  const prompt = String(input.prompt || '').trim();
  const operation = input.operation === 'edit' || input.operation === 'extend' ? input.operation : 'generate';
  const requestedSeconds = Number(input.seconds);
  const fallbackSeconds = defaultSeconds === undefined
    ? undefined
    : Number.isFinite(defaultSeconds) ? Math.max(1, Math.min(maxSeconds, defaultSeconds)) : 5;
  const seconds = Number.isFinite(requestedSeconds)
    ? Math.max(1, Math.min(maxSeconds, requestedSeconds))
    : fallbackSeconds;
  const cleanString = (value: unknown) => {
    if (typeof value !== 'string') return undefined;
    const cleaned = value.trim();
    return cleaned || undefined;
  };
  const cleanList = (value: unknown, maximum: number) => Array.isArray(value)
    ? value.map(cleanString).filter((item): item is string => Boolean(item)).slice(0, maximum)
    : [];
  const firstFrame = cleanString(input.firstFrame);
  const lastFrame = cleanString(input.lastFrame);
  const singleReferenceVideo = cleanString(input.referenceVideo);
  const singleAudio = cleanString(input.audio);
  const referenceVideos = Array.isArray(input.referenceVideos)
    ? cleanList(input.referenceVideos, 10)
    : singleReferenceVideo ? [singleReferenceVideo] : [];
  const audios = Array.isArray(input.audios)
    ? cleanList(input.audios, 10)
    : singleAudio ? [singleAudio] : [];
  const normalizedReferenceVideos = referenceVideos.length
    ? referenceVideos
    : singleReferenceVideo ? [singleReferenceVideo] : [];
  const normalizedAudios = audios.length
    ? audios
    : singleAudio ? [singleAudio] : [];
  const referenceImages = cleanList(input.referenceImages, maxReferenceImages);
  return {
    prompt,
    operation,
    ...(seconds !== undefined ? { seconds } : {}),
    ...(Number.isFinite(Number(input.seed)) ? { seed: Math.round(Number(input.seed)) } : {}),
    ...(input.aspectRatio ? { aspectRatio: String(input.aspectRatio) } : {}),
    ...(input.resolution ? { resolution: String(input.resolution).trim().toLowerCase() } : {}),
    ...(firstFrame ? { firstFrame } : {}),
    ...(lastFrame ? { lastFrame } : {}),
    referenceImages,
    ...(normalizedReferenceVideos.length ? { referenceVideos: normalizedReferenceVideos, referenceVideo: normalizedReferenceVideos[0] } : {}),
    ...(normalizedAudios.length ? { audios: normalizedAudios, audio: normalizedAudios[0] } : {}),
    ...(input.videoMode ? { videoMode: input.videoMode } : {}),
    ...(Number.isFinite(Number(input.width)) ? { width: Math.round(Number(input.width)) } : {}),
    ...(Number.isFinite(Number(input.height)) ? { height: Math.round(Number(input.height)) } : {}),
    ...(Number.isFinite(Number(input.numFrames)) ? { numFrames: Math.round(Number(input.numFrames)) } : {}),
    ...(Number.isFinite(Number(input.frameRate)) ? { frameRate: Math.round(Number(input.frameRate)) } : {}),
    ...(input.videoSize ? { videoSize: input.videoSize } : {}),
    ...(Number.isFinite(Number(input.referenceVideoStartSeconds)) ? { referenceVideoStartSeconds: Number(input.referenceVideoStartSeconds) } : {}),
    ...(Number.isFinite(Number(input.referenceVideoEndSeconds)) ? { referenceVideoEndSeconds: Number(input.referenceVideoEndSeconds) } : {}),
    ...(input.requireAudio !== undefined ? { requireAudio: Boolean(input.requireAudio) } : {}),
    ...(typeof input.generateAudio === 'boolean' ? { generateAudio: input.generateAudio } : {}),
    ...(input.modelParameters && Object.keys(input.modelParameters).length ? { modelParameters: { ...input.modelParameters } } : {}),
  };
}

function validItemCount(value: unknown) {
  return Array.isArray(value) ? value.filter((item) => typeof item === 'string' && Boolean(item.trim())).length : 0;
}

function effectiveMediaCount(values: unknown, single: unknown) {
  const arrayCount = validItemCount(values);
  return arrayCount > 0 ? arrayCount : (typeof single === 'string' && Boolean(single.trim()) ? 1 : 0);
}

function videoModelInputContext(input: VideoGenerationInput) {
  return {
    hasFirstFrame: Boolean(input.firstFrame),
    hasLastFrame: Boolean(input.lastFrame),
    referenceMode: input.referenceMode,
    // The official multimodal command receives first/last frames as repeated
    // image flags too, so they count toward its image and total-input limits.
    referenceImageCount: validItemCount(input.referenceImages)
      + (input.firstFrame ? 1 : 0)
      + (input.lastFrame ? 1 : 0),
    referenceVideoCount: effectiveMediaCount(input.referenceVideos, input.referenceVideo),
    audioCount: effectiveMediaCount(input.audios, input.audio),
  };
}

function assertGenericInputLimits(input: VideoGenerationInput, limits?: ReturnType<typeof getVideoModelLimits>, includeFramesInReferenceCount = true) {
  // Cangyuan validates first/last frames separately from reference_images.
  // Some frame-capable models explicitly do not accept reference_images.
  const referenceImages = validItemCount(input.referenceImages)
    + (includeFramesInReferenceCount && input.firstFrame ? 1 : 0)
    + (includeFramesInReferenceCount && input.lastFrame ? 1 : 0);
  const referenceVideos = effectiveMediaCount(input.referenceVideos, input.referenceVideo);
  const audios = effectiveMediaCount(input.audios, input.audio);
  const maxReferenceImages = limits?.maxReferenceImages ?? VIDEO_INPUT_SAFETY_LIMITS.maxReferenceImages;
  const maxReferenceVideos = limits?.maxReferenceVideos ?? VIDEO_INPUT_SAFETY_LIMITS.maxReferenceVideos;
  const maxAudios = limits?.maxAudios ?? VIDEO_INPUT_SAFETY_LIMITS.maxAudios;
  if (referenceImages > maxReferenceImages) throw new Error(`参考图最多支持 ${maxReferenceImages} 张，请减少后再提交。`);
  if (referenceVideos > maxReferenceVideos) throw new Error(`参考视频最多支持 ${maxReferenceVideos} 个，请减少后再提交。`);
  if (audios > maxAudios) throw new Error(`音频最多支持 ${maxAudios} 段，请减少后再提交。`);
  const totalInputs = referenceImages + referenceVideos + audios;
  if (limits?.maxTotalInputs !== undefined && totalInputs > limits.maxTotalInputs) {
    throw new Error(`当前模型总输入最多 ${limits.maxTotalInputs} 个（图片、视频和音频合计），请减少素材后再提交。`);
  }
  if (limits?.requiresVisualInput && referenceImages + referenceVideos === 0) {
    throw new Error('Seedance 2.0 multimodal2video 至少需要一张图片或一个视频，不能只提交音频。');
  }
}

function isCangyuanVideoProvider(provider: Parameters<typeof usesCangyuanVideoProtocol>[0]) {
  return usesCangyuanVideoProtocol(provider);
}

async function prepareCangyuanVideoMedia(input: VideoGenerationInput): Promise<VideoGenerationInput> {
  const { preparePublicMediaUrl } = await import('./signed-media');
  const [firstFrame, lastFrame, referenceImages, referenceVideos, audios] = await Promise.all([
    input.firstFrame ? preparePublicMediaUrl(input.firstFrame, 'image') : undefined,
    input.lastFrame ? preparePublicMediaUrl(input.lastFrame, 'image') : undefined,
    Promise.all((input.referenceImages || []).map((value) => preparePublicMediaUrl(value, 'image'))),
    Promise.all((input.referenceVideos || []).map((value) => preparePublicMediaUrl(value, 'video'))),
    Promise.all((input.audios || []).map((value) => preparePublicMediaUrl(value, 'audio'))),
  ]);
  return {
    ...input,
    ...(firstFrame ? { firstFrame } : {}),
    ...(lastFrame ? { lastFrame } : {}),
    referenceImages,
    ...(referenceVideos.length ? { referenceVideos, referenceVideo: referenceVideos[0] } : {}),
    ...(audios.length ? { audios, audio: audios[0] } : {}),
  };
}

function cangyuanUnconfirmedSubmissionMessage() {
  return '沧元算力请求已发送但连接中断，无法确认任务是否创建。为避免重复计费，系统没有自动重提；请先到沧元算力控制台核实任务状态，再决定是否重新提交。';
}

function validateModelInput(input: VideoGenerationInput, rawInput: VideoGenerationInput, limits: ReturnType<typeof getVideoModelLimits>, providerLabel: '65535' | '即梦' | 'Agnes') {
  const imageCount = (input.referenceImages?.length || 0) + (input.firstFrame ? 1 : 0) + (input.lastFrame ? 1 : 0);
  if (imageCount > limits.maxReferenceImages) throw new Error(`当前${providerLabel}模型最多接收 ${limits.maxReferenceImages} 张参考图，请减少后再提交。`);
  const referenceVideos = input.referenceVideos || (input.referenceVideo ? [input.referenceVideo] : []);
  if (referenceVideos.length > limits.maxReferenceVideos) throw new Error(`当前${providerLabel}模型最多接收 ${limits.maxReferenceVideos} 个参考视频，请减少后再提交。`);
  const audios = input.audios || (input.audio ? [input.audio] : []);
  if (audios.length > limits.maxAudios) throw new Error(`当前${providerLabel}模型最多接收 ${limits.maxAudios} 段音频，请减少后再提交。`);
  const totalInputs = imageCount + referenceVideos.length + audios.length;
  if (limits.maxTotalInputs !== undefined && totalInputs > limits.maxTotalInputs) throw new Error(`当前${providerLabel}模型总输入最多 ${limits.maxTotalInputs} 个（图片、视频和音频合计），请减少素材后再提交。`);
  if (limits.requiresVisualInput && imageCount + referenceVideos.length === 0) throw new Error(`当前${providerLabel}模型的多模态视频至少需要一张图片或一个视频，不能只提交音频。`);

  const operation = input.operation || 'generate';
  const inheritsVideoSettings = operation !== 'generate' && Boolean(limits.inheritVideoSettingsFor?.includes(operation));
  const omitsAspectRatioResolution = inheritsVideoSettings || (operation !== 'generate' && Boolean(limits.omitAspectRatioResolutionFor?.includes(operation)));
  const seconds = Number(input.seconds);
  if (rawInput.seconds !== undefined && !inheritsVideoSettings) {
    if (limits.fixedSeconds && seconds !== limits.fixedSeconds) throw new Error(`当前${providerLabel}模型只支持 ${limits.fixedSeconds} 秒视频。`);
    if (limits.allowedSeconds && !limits.allowedSeconds.includes(seconds)) throw new Error(`当前${providerLabel}模型仅支持 ${limits.minSeconds}–${limits.maxSeconds} 秒视频。`);
    if (!limits.fixedSeconds && !limits.allowedSeconds && (seconds < limits.minSeconds || seconds > limits.maxSeconds)) throw new Error(`当前${providerLabel}模型仅支持 ${limits.minSeconds}–${limits.maxSeconds} 秒视频。`);
  }
  const requestedResolution = String(input.resolution || '').trim().toLowerCase();
  const allowedResolutions = limits.resolutions.map((value) => String(value).trim().toLowerCase());
  if (rawInput.resolution !== undefined && !omitsAspectRatioResolution && !allowedResolutions.includes(requestedResolution)) {
    throw new Error(`当前${providerLabel}模型仅支持 ${limits.resolutions.join('、')}。`);
  }
}

function validateAgnesInput(input: VideoGenerationInput, rawInput: VideoGenerationInput, modelId: string) {
  const lower = modelId.toLowerCase();
  if (/agnes-video-v2\.0/.test(lower)) {
    if (input.referenceVideos?.length || input.referenceVideo || input.audios?.length || input.audio) throw new Error('Agnes Video V2.0 不接受参考视频或音频输入。');
    if (input.videoMode && !['text', 'keyframe', 'reference'].includes(input.videoMode)) throw new Error('Agnes Video V2.0 的视频模式无效。');
    const hasFirstFrame = Boolean(input.firstFrame);
    const hasLastFrame = Boolean(input.lastFrame);
    const hasImages = Boolean(input.referenceImages?.length);
    if (input.videoMode === 'text' && (hasFirstFrame || hasLastFrame || hasImages)) throw new Error('Agnes Video V2.0 文生视频模式不允许图片输入。');
    if (input.videoMode === 'reference' && (hasFirstFrame || hasLastFrame)) throw new Error('Agnes Video V2.0 参考图模式不允许首帧或尾帧输入。');
    if (input.videoMode === 'reference' && !hasImages) throw new Error('Agnes Video V2.0 参考图模式至少需要一张参考图片。');
    if ((input.videoMode === 'keyframe' || hasLastFrame) && (!hasFirstFrame || !hasLastFrame)) throw new Error('Agnes Video V2.0 关键帧模式需要首帧和尾帧两张图片；单张图片请使用首帧模式。');
    if (input.videoMode === 'keyframe' && hasImages) throw new Error('Agnes Video V2.0 关键帧模式不允许同时传入参考图片。');
    const frames = Number(input.numFrames ?? 81);
    const rate = Number(input.frameRate ?? 24);
    const width = Number(input.width ?? 1152);
    const height = Number(input.height ?? 768);
    if (!Number.isInteger(width) || !Number.isInteger(height) || width < 64 || height < 64 || width > 3840 || height > 3840 || width % 64 !== 0 || height % 64 !== 0) throw new Error('Agnes Video V2.0 的宽度和高度必须是 64 的倍数，范围为 64–3840。');
    if (!Number.isInteger(frames) || frames > 441 || frames < 1 || (frames - 1) % 8 !== 0) throw new Error('Agnes Video V2.0 的帧数必须不超过 441 且满足 8n + 1。');
    if (!Number.isInteger(rate) || rate < 1 || rate > 60) throw new Error('Agnes Video V2.0 的帧率必须在 1–60 之间。');
    return;
  }
  const flash = /agnes-video-2\.5-flash/.test(lower);
  const mode = input.videoMode || (input.firstFrame || input.lastFrame ? 'keyframe' : input.referenceImages?.length || input.referenceVideo || input.audios?.length ? 'reference' : 'text');
  if (!['text', 'keyframe', 'reference'].includes(mode)) throw new Error('Agnes 视频 mode 必须为 text、keyframe 或 reference。');
  if (Number(input.seconds) < 4 || Number(input.seconds) > 12) throw new Error('Agnes Video 2.5 系列仅支持 4–12 秒。');
  const hasFirstFrame = Boolean(input.firstFrame);
  const hasLastFrame = Boolean(input.lastFrame);
  const hasImages = Boolean(input.referenceImages?.length);
  const hasVideos = Boolean(input.referenceVideos?.length || input.referenceVideo);
  const hasAudios = Boolean(input.audios?.length || input.audio);
  if (mode === 'text' && (hasFirstFrame || hasLastFrame || hasImages || hasVideos || hasAudios)) throw new Error('Agnes text 模式不允许首尾帧、参考图片、参考视频或音频输入。');
  if (mode === 'keyframe' && !hasFirstFrame && !hasLastFrame) throw new Error('Agnes keyframe 模式至少需要首帧或尾帧。');
  if (mode === 'keyframe' && (hasImages || hasVideos || hasAudios)) throw new Error('Agnes keyframe 模式不允许参考图片、参考视频或音频输入。');
  if (mode === 'reference' && (hasFirstFrame || hasLastFrame)) throw new Error('Agnes reference 模式不允许首帧或尾帧。');
  if (mode === 'reference' && !hasImages && !hasVideos && !hasAudios) throw new Error('Agnes reference 模式至少需要图片、视频或音频参考输入。');
  if (flash && (input.referenceImages?.length || 0) > 5) throw new Error('Agnes Video 2.5 Flash 最多接收 5 张参考图片。');
  if (flash && (input.referenceVideos?.length || input.referenceVideo)) throw new Error('Agnes Video 2.5 Flash 不支持参考视频。');
  if (!flash && input.resolution && !['720P', '960P', '2K'].includes(String(input.resolution).toUpperCase())) throw new Error('Agnes Video 2.5 仅支持 720P、960P、2K。');
}

function isRetryableAgnesPollError(error: unknown) {
  if (!(error instanceof VideoProviderError)) return false;
  return error.status === undefined || error.status === 429 || error.status >= 500;
}

function isNativeTaskProvider(provider: { videoTransport?: string; platform?: string }) {
  return provider.videoTransport === 'native-task' || provider.platform === '65535';
}

function dataUriBytes(value: string) {
  if (!value.startsWith('data:')) return 0;
  const comma = value.indexOf(',');
  if (comma < 0) return 0;
  const payload = value.slice(comma + 1);
  return /;base64/i.test(value.slice(0, comma)) ? Math.floor(payload.replace(/\s/g, '').length * 3 / 4) : Buffer.byteLength(decodeURIComponent(payload), 'utf8');
}

function inlineMediaBytes(input: VideoGenerationInput) {
  const referenceVideos = input.referenceVideos?.length ? input.referenceVideos : input.referenceVideo ? [input.referenceVideo] : [];
  const audios = input.audios?.length ? input.audios : input.audio ? [input.audio] : [];
  return [input.firstFrame, input.lastFrame, ...(input.referenceImages || []), ...referenceVideos, ...audios]
    .filter((value): value is string => Boolean(value))
    .reduce((total, value) => total + dataUriBytes(value), 0);
}

async function callSubmit(runtime: NonNullable<Awaited<ReturnType<typeof getRuntimeVideoModel>>>, input: VideoGenerationInput, key: string) {
  return isJimengProvider(runtime.provider)
    ? runJimengVideo(runtime.provider, runtime.model.rawId, input)
    : submitRemoteVideo(runtime.provider, runtime.model.rawId, input, key);
}

async function callPoll(provider: Awaited<ReturnType<typeof getProviderWithKey>>, taskId: string, rawModelId?: string) {
  if (!provider) throw new VideoProviderError('视频服务商不存在');
  return isJimengProvider(provider) ? pollJimengVideo(provider, taskId) : pollRemoteVideo(provider, taskId, undefined, rawModelId);
}

async function applyProviderUpdate(id: string, patch: Partial<VideoTask>) {
  return await updateActiveVideoTask(id, patch) || await findVideoTask(id);
}

const videoReviewControllers = new Map<string, AbortController>();

async function persistResult(task: VideoTask, result: VideoProviderTask) {
  const state = await getPublicState();
  const shouldNormalizeAspect = /agnes-video-2\.5/i.test(task.providerModel || '');
  let stored: Awaited<ReturnType<typeof persistGeneratedVideos>>;
  try {
    stored = await persistGeneratedVideos(result.videos, state.settings.videoStoragePath, shouldNormalizeAspect ? { aspectRatio: task.input.aspectRatio } : undefined);
  } catch (error) {
    stored = {
      videos: [],
      path: state.settings.videoStoragePath || '',
      storageError: `本地视频保存失败：${error instanceof Error ? error.message : '未知错误'}`,
    };
  }
  const remoteVideoUrls = result.videos.map((video) => video.url);
  // A provider result is still deliverable when local archiving fails. Keep
  // the remote URL in the primary result field so every consumer can render it
  // without having to know which storage path succeeded.
  const videoUrls = stored.videos.length
    ? stored.videos.map((video) => video.url)
    : remoteVideoUrls;
  let ffmpegPath = '';
  if (stored.videos.length) {
    try { ffmpegPath = (await resolveFfmpeg()).command; } catch { /* A missing decoder is recorded as unknown by the reviewer. */ }
  }
  const reviewController = new AbortController();
  videoReviewControllers.set(task.id, reviewController);
  let creativeReview: CreativeReviewReport[];
  try {
    creativeReview = await Promise.all(result.videos.map((video, index) => reviewStoredVideoArtifact({
      artifactRef: task.id + ':' + String(index + 1),
      storedRef: stored.videos[index]?.url || video.url,
      storagePath: stored.path,
      brief: task.input.prompt,
      expectedAspectRatio: task.input.aspectRatio,
      expectedDurationSeconds: task.input.seconds,
      visualReviewer: reviewCreativeVisualsLocally,
      signal: reviewController.signal,
      ffmpegPath,
    })));
  } finally {
    if (videoReviewControllers.get(task.id) === reviewController) videoReviewControllers.delete(task.id);
  }
  const completedAt = new Date().toISOString();
  const updated = await updateActiveVideoTask(task.id, {
    status: 'done',
    errorCode: undefined,
    ...(result.providerTaskId || task.providerTaskId ? { providerTaskId: result.providerTaskId || task.providerTaskId } : {}),
    videoUrls,
    remoteVideoUrls,
    localVideoPaths: stored.videos.map((video) => video.localPath).filter((item): item is string => Boolean(item)),
    creativeReview,
    // A provider can finish successfully even when the local download fails.
    // Keep the task usable with its remote URL and expose the recoverable
    // storage error so the UI can offer "再次保存".
    error: stored.storageError || '',
    costUsd: result.costUsd,
    providerProgress: result.progress ?? task.providerProgress,
    ...(result.usage || task.providerUsage ? { providerUsage: result.usage || task.providerUsage } : {}),
    completedAt,
    nextPollAt: undefined,
  });
  if (!updated) return findVideoTask(task.id);
  await finishGenerationLog(task.id, {
    status: 'success',
    error: '',
    errorCode: '',
    durationMs: Date.now() - new Date(task.createdAt).getTime(),
    providerDurationMs: Date.now() - new Date(task.startedAt || task.createdAt).getTime(),
    videoUrls,
    videoPath: stored.videos.find((video) => video.localPath)?.localPath,
    storageError: stored.storageError,
    providerTaskId: task.providerTaskId,
    costUsd: result.costUsd,
    ...(result.usage?.completionTokens !== undefined ? { completionTokens: result.usage.completionTokens } : {}),
    ...(result.usage?.totalTokens !== undefined ? { totalTokens: result.usage.totalTokens } : {}),
  }).catch(() => undefined);
  return updated;
}

export async function saveVideoTaskLocally(id: string) {
  const task = await findVideoTask(id);
  if (!task) return null;
  const remoteVideoUrls = task.remoteVideoUrls?.length
    ? task.remoteVideoUrls
    : (task.videoUrls || []).filter((url) => /^https?:\/\//i.test(url));
  if (!remoteVideoUrls.length) throw new Error('该任务没有可保存的远程视频地址');
  const shouldNormalizeAspect = /agnes-video-2\.5/i.test(task.providerModel || '');
  const stored = await persistGeneratedVideos(remoteVideoUrls.map((url) => ({ url })), (await getPublicState()).settings.videoStoragePath, shouldNormalizeAspect ? { aspectRatio: task.input.aspectRatio } : undefined);
  return updateVideoTask(id, {
    ...(stored.storageError ? {
      error: stored.storageError,
    } : {
      videoUrls: stored.videos.map((video) => video.url),
      localVideoPaths: stored.videos.map((video) => video.localPath),
      error: undefined,
    }),
  });
}

async function failTask(task: VideoTask, error: unknown, code?: string, providerResponse?: unknown, accepted?: VideoProviderTask) {
  const message = error instanceof Error ? error.message : String(error || '视频任务失败');
  const updated = await updateActiveVideoTask(task.id, {
    status: 'failed', error: message, errorCode: code,
    ...(providerResponse !== undefined ? { providerResponse } : {}),
    ...(accepted?.providerTaskId ? { providerTaskId: accepted.providerTaskId } : {}),
    ...(accepted?.videoId ? { videoId: accepted.videoId } : {}),
    ...(accepted?.model ? { providerModel: accepted.model } : {}),
    completedAt: new Date().toISOString(), nextPollAt: undefined,
  });
  if (!updated) return findVideoTask(task.id);
  await finishGenerationLog(task.id, { status: 'error', durationMs: Date.now() - new Date(task.createdAt).getTime(), error: message, errorCode: code }).catch(() => undefined);
  return updated;
}

function failUnconfirmedVideoSubmission(task: VideoTask, error?: unknown) {
  const providerError = error instanceof VideoProviderError ? error : undefined;
  const message = providerError?.code === 'AGNES_VIDEO_ID_MISSING'
    ? '服务商已返回响应，但响应中没有可查询的任务编号。为避免重复计费，平台已停止自动重新提交；请先核对服务商任务记录。'
    : providerError?.status
      ? `视频服务商返回 HTTP ${providerError.status}，但提交结果无法确认。为避免重复计费，平台已停止自动重新提交；请先核对服务商任务记录。`
      : '视频提交后连接中断，无法确认服务商是否已接收任务。为避免重复计费，平台已停止自动重新提交；请先核对服务商任务记录。';
  const providerResponse = providerError?.providerResponse;
  return failTask(task, message, 'VIDEO_SUBMISSION_UNCONFIRMED', providerResponse);
}

function isRetryableVideoProviderError(error: unknown) {
  const providerError = error instanceof VideoProviderError ? error : undefined;
  const status = providerError?.status;
  if (status === 408 || status === 425 || status === 429 || (status !== undefined && status >= 500)) return true;
  const message = error instanceof Error ? error.message : String(error || '');
  return /timeout|timed out|network|fetch failed|connection|ECONNRESET|ETIMEDOUT|EAI_AGAIN/i.test(message);
}

function videoErrorCode(error: unknown) {
  if (!error || typeof error !== 'object') return undefined;
  const code = (error as { code?: unknown }).code;
  return typeof code === 'string' ? code : undefined;
}

function isRetryableVideoSubmissionFailure(error: unknown) {
  // Agnes explicitly rejects queue-full requests before creating a task; retry
  // the same platform task with backoff instead of marking it unconfirmed.
  if (videoErrorCode(error) === 'AGNES_VIDEO_QUEUE_FULL') return true;
  // Missing relay configuration cannot recover through another submission.
  if (videoErrorCode(error) === 'AGNES_MEDIA_RELAY_REQUIRED') return false;
  const message = error instanceof Error ? error.message : String(error || '');
  return /队列已满|queue\s*(?:is\s*)?full|限流|rate limit|too many requests|稍后再试|稍后重试/i.test(message);
}

function retryableVideoErrorMessage(error: unknown) {
  const message = error instanceof Error ? error.message : String(error || '视频服务商暂时不可用，请稍后重试');
  return /任务已保留，将自动重试/.test(message) ? message : `${message}（任务已保留，将自动重试）`;
}

function submissionRetryDelayMs(task: Pick<VideoTask, 'pollCount'>, error: unknown) {
  const providerError = error instanceof VideoProviderError ? error : undefined;
  const attempt = Math.min(4, Math.max(0, Number(task.pollCount) || 0));
  if (providerError?.code === 'AGNES_VIDEO_QUEUE_FULL') {
    return Math.min(15 * 60_000, Math.max(60_000, providerError.retryAfterMs || 60_000 * (2 ** attempt)));
  }
  if (providerError?.retryAfterMs && Number.isFinite(providerError.retryAfterMs)) {
    return Math.min(15 * 60_000, Math.max(30_000, providerError.retryAfterMs));
  }
  return Math.min(5 * 60_000, 30_000 * (2 ** attempt));
}

async function keepVideoSubmissionPending(task: VideoTask, error: unknown, providerStatus?: string, providerResponse?: unknown) {
  const providerError = error instanceof VideoProviderError ? error : undefined;
  return applyProviderUpdate(task.id, {
    status: 'pending',
    pollCount: task.pollCount + 1,
    nextPollAt: Date.now() + submissionRetryDelayMs(task, error),
    providerStatus: providerStatus || (providerError?.status ? `HTTP ${providerError.status}` : 'submission_retry'),
    errorCode: 'VIDEO_SUBMISSION_RETRY',
    error: retryableVideoErrorMessage(error),
    ...(providerResponse !== undefined ? { providerResponse } : providerError?.providerResponse !== undefined ? { providerResponse: providerError.providerResponse } : {}),
    completedAt: undefined,
  });
}

export async function createVideoGeneration(options: { modelId?: string; exactModel?: boolean; input: VideoGenerationInput; idempotencyKey?: string; requestScope?: string; source?: GenerationSource; retryOf?: string; projectId?: string; canvasId?: string; nodeId?: string }) {
  const key = options.idempotencyKey?.trim() || idempotencyKey();
  // Bind the original, unprepared input, not provider URLs or transformed reference media.
  const requestFingerprint = options.requestScope ? createHash('sha256')
    .update(JSON.stringify([options.requestScope, key, options.modelId, options.exactModel, options.input])).digest('hex') : undefined;
  function reuse(task: VideoTask) {
    if (task.requestFingerprint !== requestFingerprint) throw new VideoRequestConflictError();
    return task;
  }
  if (requestFingerprint) {
    const existing = await findVideoTaskByIdempotencyKey(key);
    if (existing) return reuse(existing);
  }
  const runtime = await getRuntimeVideoModel(options.modelId || 'auto');
  if (options.exactModel && runtime?.model.id !== options.modelId) throw new Error('指定的视频模型不可用，未改用其他模型。');
  if (!runtime) throw new Error('没有可用的视频模型。请先在模型库启用并发布视频模型。');
  const cangyuanVideo = isCangyuanVideoProvider(runtime.provider);
  if (cangyuanVideo) validateCangyuanVideoInput(runtime.model.rawId, options.input, { requirePublicMedia: false });
  const baseModelLimits = getVideoModelLimits(runtime.model, runtime.provider);
  const requestedModelLimits = getVideoModelLimitsForInput(runtime.model, runtime.provider, videoModelInputContext(options.input));
  assertGenericInputLimits(options.input, requestedModelLimits, !cangyuanVideo);
  const cleanedInput = cleanInput(
    options.input,
    cangyuanVideo ? undefined : baseModelLimits.fixedSeconds || 5,
    requestedModelLimits.maxReferenceImages,
    cangyuanVideo ? requestedModelLimits.maxSeconds : 60,
  );
  const preparedMediaInput = await prepareVideoInputMedia(cleanedInput, {
    // Agnes 2.5 gives reference media a strong composition prior.  Put the
    // source on the requested canvas before submission so a landscape source
    // cannot silently override an explicit portrait request.
    aspectRatio: (isAgnesProvider(runtime.provider) || runtime.provider.videoTransport === 'agnes-videos') && /agnes-video-2\.5/i.test(runtime.model.rawId)
      ? cleanedInput.aspectRatio
      : undefined,
  });
  const input = cangyuanVideo ? await prepareCangyuanVideoMedia(preparedMediaInput) : preparedMediaInput;
  if (cangyuanVideo) validateCangyuanVideoInput(runtime.model.rawId, input);
  const modelLimits = getVideoModelLimitsForInput(runtime.model, runtime.provider, videoModelInputContext(input));
  if (!input.prompt) throw new Error('请输入视频提示词');
  if (is65535Provider(runtime.provider) || isJimengProvider(runtime.provider)) validateModelInput(input, options.input, modelLimits, isJimengProvider(runtime.provider) ? '即梦' : '65535');
  if (isAgnesProvider(runtime.provider) || runtime.provider.videoTransport === 'agnes-videos') validateAgnesInput(input, options.input, runtime.model.rawId);
  if (isNativeTaskProvider(runtime.provider)) {
    if (is65535Provider(runtime.provider) && input.audios?.length && !runtime.model.capabilities.includes('video-audio')) throw new Error('当前 65535 视频模型未声明音频输入，请移除音频后再提交。');
    const inlineBytes = inlineMediaBytes(input);
    if (inlineBytes > 64 * 1024 * 1024) throw new Error(`65535 原生接口的本地素材请求不能超过 64 MiB（当前约 ${(inlineBytes / (1024 * 1024)).toFixed(1)} MiB）。请换用更小的素材；任务尚未提交，不会扣费。`);
  }
  if (!requestFingerprint) {
    const existing = await findVideoTaskByIdempotencyKey(key);
    if (existing) return reuse(existing);
  }
  const created = await createVideoTask({
    providerId: runtime.provider.id,
    modelId: runtime.model.id,
    ...(options.exactModel ? { exactModel: true } : {}),
    modelName: runtime.model.displayName,
    operation: input.operation || 'generate',
    source: options.source || 'workspace',
    status: 'pending',
    errorCode: 'VIDEO_SUBMISSION_IN_PROGRESS',
    nextPollAt: Date.now() + VIDEO_TASK_SUBMISSION_TIMEOUT_MS,
    idempotencyKey: key,
    ...(requestFingerprint ? { requestFingerprint } : {}),
    input,
    ...(options.projectId ? { projectId: options.projectId } : {}),
    ...(options.canvasId ? { canvasId: options.canvasId } : {}),
    ...(options.nodeId ? { nodeId: options.nodeId } : {}),
    ...(options.retryOf ? { retryOf: options.retryOf } : {}),
  });
  if (!created.created) return reuse(created.task);
  const task = created.task;
  await startGenerationLog({ mode: 'video', mediaKind: 'video', source: task.source || 'workspace', prompt: input.prompt, modelId: runtime.model.id, modelName: runtime.model.displayName, providerName: runtime.provider.name, operation: input.operation || 'generate', idempotencyKey: key, ...(task.projectId ? { projectId: task.projectId } : {}), ...(task.canvasId ? { canvasId: task.canvasId } : {}), ...(task.nodeId ? { nodeId: task.nodeId } : {}) }, task.id);
  try {
    const result = await callSubmit(runtime, input, key);
    if (result.status === 'done' && result.videos.length) return persistResult({ ...task, providerTaskId: result.providerTaskId, videoId: result.videoId, providerModel: result.model || runtime.model.rawId }, result);
    if (result.status === 'failed') {
      if (isRetryableVideoSubmissionFailure(result.error)) return keepVideoSubmissionPending(task, result.error, result.providerStatus, result.raw);
      return failTask(task, result.error || '视频任务失败', result.errorCode || 'VIDEO_PROVIDER_FAILED', result.raw);
    }
    if (result.status === 'done') return failTask(task, '服务商已完成任务，但没有返回可下载的视频地址', 'VIDEO_RESULT_MISSING', result.raw, result);
    const pollInterval = isAgnesProvider(runtime.provider) ? 1500 : isCangyuanVideoProvider(runtime.provider) ? 5000 : 2000;
    const updated = await applyProviderUpdate(task.id, { status: result.status === 'running' ? 'running' : 'pending', errorCode: undefined, providerTaskId: result.providerTaskId, videoId: result.videoId, providerModel: result.model || runtime.model.rawId, providerStatus: result.providerStatus, providerProgress: result.progress, ...(result.usage ? { providerUsage: result.usage } : {}), providerResponse: result.raw, startedAt: new Date().toISOString(), nextPollAt: Date.now() + pollInterval, costUsd: result.costUsd });
    return updated;
  } catch (error) {
    const upstreamStatus = Number((error as VideoProviderError & { status?: number }).status || 0);
    if (isAgnesProvider(runtime.provider) && (upstreamStatus === 401 || upstreamStatus === 403)) await markProviderCredentialFailure(runtime.provider.id).catch(() => undefined);
    if (error instanceof VideoProviderError && error.possiblyAccepted) {
      if (isCangyuanVideoProvider(runtime.provider)) {
        return failTask(task, cangyuanUnconfirmedSubmissionMessage(), 'CANGYUAN_SUBMISSION_UNCONFIRMED');
      }
      return failUnconfirmedVideoSubmission(task, error);
    }
    if (isRetryableVideoProviderError(error) || isRetryableVideoSubmissionFailure(error)) {
      return keepVideoSubmissionPending(task, error);
    }
    return failTask(task, error, videoErrorCode(error));
  }
}

/**
 * 同一个任务会被多个入口同时轮询（画布、生成记录列表、克隆出片管线）。
 * 并发轮询各自拿着「还没到下次轮询时间」的旧快照往下走，结果是同一个视频被下载好几遍、
 * 在媒体库里存成多份重复文件。这里做单飞：同一个 id 同时只跑一次，其余调用共享它的结果。
 */
const refreshingVideoTasks = new Map<string, Promise<VideoTask | null>>();

export async function refreshVideoTask(id: string) {
  return refreshVideoTaskWithObserver(id, new BufferedRuntimeObserver(16));
}

export async function refreshVideoTaskWithObserver(id: string, observer?: RuntimeObserver) {
  const inFlight = refreshingVideoTasks.get(id);
  if (inFlight) return inFlight;
  const operationId = `video-task-${id}`;
  const startedAt = Date.now();
  void observer?.emit({ operationId, kind: 'task', phase: 'started', at: startedAt, identity: 'video' });
  const running = refreshVideoTaskOnce(id)
    .then((result) => {
      void observer?.emit({ operationId, kind: 'task', phase: 'completed', at: Date.now(), durationMs: Date.now() - startedAt, status: result?.status, identity: 'video' });
      return result;
    })
    .catch((error) => {
      void observer?.emit({ operationId, kind: 'task', phase: 'failed', at: Date.now(), durationMs: Date.now() - startedAt, status: 'failed', identity: 'video', errorClass: error instanceof Error ? error.name : 'UnknownError' });
      throw error;
    })
    .finally(() => refreshingVideoTasks.delete(id));
  refreshingVideoTasks.set(id, running);
  return running;
}

async function refreshVideoTaskOnce(id: string) {
  let task = await findVideoTask(id);
  if (!task) return null;
  if (canRecoverVideoTaskResult(task)) task = await resumeVideoTaskResultRecovery(id) || await findVideoTask(id);
  if (!task) return null;
  if (!videoTaskRuntime.isActive(task.status)) return task;
  if (isStaleVideoTask(task)) {
    return failTask(task, '任务超时或服务中断，未收到服务商完成回执', 'VIDEO_TASK_TIMEOUT');
  }
  // Submission retries use the same task and idempotency key. Respect the
  // persisted backoff before attempting another upstream POST, otherwise the
  // UI polling interval would turn a full provider queue into a retry storm.
  if (task.nextPollAt && task.nextPollAt > Date.now()) return task;
  if (!task.providerTaskId) {
    // Initial submission and retry claims live in the Repository, so a
    // background Worker or a separately loaded HTTP module cannot POST twice.
    if (task.errorCode !== 'VIDEO_SUBMISSION_RETRY') return failUnconfirmedVideoSubmission(task);
    const runtime = await getRuntimeVideoModel(task.modelId);
    if (task.exactModel && runtime?.model.id !== task.modelId) return failTask(task, '指定的视频模型不可用，未改用其他模型。', 'MODEL_UNAVAILABLE');
    if (!runtime) return failTask(task, '视频服务商配置已删除', 'PROVIDER_NOT_FOUND');
    const claimed = await claimVideoTaskSubmission(id);
    if (!claimed) return findVideoTask(id);
    try {
      const result = await callSubmit(runtime, task.input, task.idempotencyKey);
      if (result.status === 'done' && result.videos.length) {
        return persistResult({ ...task, providerTaskId: result.providerTaskId, videoId: result.videoId, providerModel: result.model || runtime.model.rawId }, result);
      }
      if (result.status === 'failed') {
        if (isRetryableVideoSubmissionFailure(result.error)) return keepVideoSubmissionPending(task, result.error, result.providerStatus, result.raw);
        return failTask(task, result.error || '视频任务失败', result.errorCode || 'VIDEO_PROVIDER_FAILED', result.raw);
      }
      if (result.status === 'done') return failTask(task, result.error || '服务商已完成任务，但没有返回可下载的视频地址', result.errorCode || 'VIDEO_RESULT_MISSING', result.raw, result);
      return applyProviderUpdate(id, {
        status: result.status === 'running' ? 'running' : 'pending',
        providerTaskId: result.providerTaskId,
        videoId: result.videoId,
        providerModel: result.model || runtime.model.rawId,
        providerStatus: result.providerStatus,
        providerProgress: result.progress,
        ...(result.usage ? { providerUsage: result.usage } : {}),
        providerResponse: result.raw,
        startedAt: task.startedAt || new Date().toISOString(),
        nextPollAt: Date.now() + 2000,
        costUsd: result.costUsd,
        error: undefined,
        errorCode: undefined,
      });
    } catch (error) {
      if (error instanceof VideoProviderError && error.possiblyAccepted) {
        return isCangyuanVideoProvider(runtime.provider)
          ? failTask(task, cangyuanUnconfirmedSubmissionMessage(), 'CANGYUAN_SUBMISSION_UNCONFIRMED')
          : failUnconfirmedVideoSubmission(task, error);
      }
      if (isRetryableVideoSubmissionFailure(error)) return keepVideoSubmissionPending(task, error);
      if (isRetryableVideoProviderError(error)) {
        const providerError = error as VideoProviderError;
        return applyProviderUpdate(id, {
          status: task.status,
          nextPollAt: Date.now() + 15_000,
          providerStatus: providerError.status ? `HTTP ${providerError.status}` : 'submission_pending',
          errorCode: 'VIDEO_SUBMISSION_RETRY',
          error: undefined,
        });
      }
      return failTask(task, error, videoErrorCode(error));
    }
  }
  const provider = await getProviderWithKey(task.providerId);
  if (!provider) return failTask(task, '视频服务商配置已删除', 'PROVIDER_NOT_FOUND');
  try {
    const result = await callPoll(provider, task.videoId || task.providerTaskId, task.providerModel);
    if (result.status === 'done' && result.videos.length) return persistResult(task, result);
    if (result.status === 'done') return failTask(task, result.error || '服务商已完成任务，但没有返回可下载的视频地址', result.errorCode || 'VIDEO_RESULT_MISSING', result.raw);
    if (result.status === 'failed') return failTask(task, result.error || '视频任务失败', result.errorCode || 'VIDEO_PROVIDER_FAILED', result.raw);
    const pollCount = task.pollCount + 1;
    const interval = isCangyuanVideoProvider(provider) ? 5000 : isAgnesProvider(provider) ? Math.round(1000 + Math.random() * 1000) : Math.min(5000, 2000 + Math.max(0, pollCount - 2) * 500);
    return applyProviderUpdate(id, { status: result.status, providerStatus: result.providerStatus, providerProgress: result.progress, ...(result.usage ? { providerUsage: result.usage } : {}), providerResponse: result.raw, pollCount, nextPollAt: Date.now() + interval });
  } catch (error) {
    if (isRetryableVideoProviderError(error) || (isAgnesProvider(provider) && isRetryableAgnesPollError(error))) {
      const pollCount = task.pollCount + 1;
      const providerError = error as VideoProviderError;
      const baseDelay = providerError.status === 429 && providerError.retryAfterMs
        ? providerError.retryAfterMs
        : Math.min(60_000, 2000 * 2 ** Math.min(5, pollCount - 1));
      const backoff = Math.round(baseDelay * (0.8 + Math.random() * 0.4));
      return applyProviderUpdate(id, { status: task.status, pollCount, nextPollAt: Date.now() + backoff, providerStatus: providerError.status ? `HTTP ${providerError.status}` : 'network_error', error: undefined });
    }
    const upstreamStatus = Number((error as VideoProviderError & { status?: number }).status || 0);
    if (isAgnesProvider(provider) && (upstreamStatus === 401 || upstreamStatus === 403)) await markProviderCredentialFailure(provider.id).catch(() => undefined);
    return failTask(task, error, error instanceof VideoProviderError ? error.code : typeof (error as any)?.code === 'string' ? (error as any).code : undefined);
  }
}

/**
 * 用户主动取消：本地标记为已取消并停止轮询。
 * 多数视频服务商没有撤销接口，远端任务可能仍在生成并计费，所以界面要如实说明“已停止跟踪”。
 */
export async function cancelVideoTask(id: string) {
  const task = await findVideoTask(id);
  if (!task) return null;
  if (!videoTaskRuntime.canCancel(task.status)) return task;
  const cancelledAt = new Date().toISOString();
  videoReviewControllers.get(id)?.abort();
  const updated = await updateVideoTask(id, { status: 'cancelled', cancelledAt, completedAt: cancelledAt, nextPollAt: undefined });
  await finishGenerationLog(id, { status: 'error', durationMs: Date.now() - new Date(task.createdAt).getTime(), error: '用户已取消', errorCode: 'CANCELLED' }).catch(() => undefined);
  return updated;
}

/** Query failures first recover the existing provider task; confirmed failures may generate anew. */
const retryingVideoTasks = new Map<string, Promise<VideoTask | null>>();

export async function retryVideoTask(id: string) {
  const inFlight = retryingVideoTasks.get(id);
  if (inFlight) return inFlight;
  const running = retryVideoTaskOnce(id).finally(() => retryingVideoTasks.delete(id));
  retryingVideoTasks.set(id, running);
  return running;
}

async function retryVideoTaskOnce(id: string) {
  const task = await findVideoTask(id);
  if (!task) return null;
  if (canRecoverVideoTaskResult(task)) return refreshVideoTask(id);
  if (/(?:^|_)SUBMISSION_UNCONFIRMED$/.test(task.errorCode || '')) throw new Error('服务商提交结果未确认，请先核对原任务记录；平台未重新提交，以避免重复计费。');
  if (!canRetryVideoTask(task.status)) throw new Error('视频还在生成中，先取消才能重试。');
  const claim = await claimFailedVideoTaskRetry(id, Date.now(), { manualRetry: true });
  if (!claim.claimed) {
    if (claim.task) return claim.task;
    if (claim.reason === 'not_found') return null;
    throw new Error('该任务正在重试或状态已变化，请稍后查看生成记录，已避免重复提交。');
  }
  try {
    return await createVideoGeneration({
      ...(claim.task.exactModel ? { exactModel: true } : {}),
      modelId: claim.task.modelId, input: claim.task.input, source: claim.task.source, retryOf: claim.task.id,
      ...(claim.task.projectId ? { projectId: claim.task.projectId } : {}),
      ...(claim.task.canvasId ? { canvasId: claim.task.canvasId } : {}),
      ...(claim.task.nodeId ? { nodeId: claim.task.nodeId } : {}),
      idempotencyKey: `manual-video-retry:${id}:${claim.retryAttempt}`,
    });
  } finally {
    await releaseFailedVideoTaskRetry(id, claim.claimedAt);
  }
}

/** Batch retries require a Worker-claimed failed snapshot and use a stable attempt key. */
export async function retryFailedVideoTask(task: VideoTask, idempotencyKey: string) {
  if (canRecoverVideoTaskResult(task)) return refreshVideoTask(task.id);
  if (/(?:^|_)SUBMISSION_UNCONFIRMED$/.test(task.errorCode || '')) throw new Error('服务商提交结果未确认，未自动重新提交，以避免重复计费。');
  return createVideoGeneration({
    modelId: task.modelId,
    ...(task.exactModel ? { exactModel: true } : {}),
    input: task.input,
    source: task.source,
    retryOf: task.id,
    ...(task.projectId ? { projectId: task.projectId } : {}),
    ...(task.canvasId ? { canvasId: task.canvasId } : {}),
    ...(task.nodeId ? { nodeId: task.nodeId } : {}),
    idempotencyKey,
  });
}
