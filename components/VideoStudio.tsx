'use client';
import { createClientUuid } from '@/lib/client-id';

import WorkspaceIcon from "@/components/WorkspaceIcon";
import WorkspaceEmptyArt from "@/components/WorkspaceEmptyArt";
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ProviderConnection, RegistryModel, VideoGenerationInput } from '@/lib/types';
import type { JimengAccount } from '@/lib/jimeng-cli';
import SelectMenu from '@/components/SelectMenu';
import VideoDurationField from './VideoDurationField';
import EditableSuggestionField from '@/components/EditableSuggestionField';
import ModelPicker from '@/components/ModelPicker';
import ReferenceMentionEditor from '@/components/ReferenceMentionEditor';
import JimengAccountSummary from '@/components/JimengAccountSummary';
import CangyuanMediaUploadField from '@/components/cangyuan/CangyuanMediaUploadField';
import CangyuanVideoModelParameters from '@/components/cangyuan/CangyuanVideoModelParameters';
import { usesCangyuanVideoProtocol } from '@/lib/cangyuan-provider';
import { allRatios, getVideoModelLimits, getVideoModelLimitsForInput } from '@/lib/video-model-limits';
import { clearVideoStudioDraft, hasVideoStudioDraftContent, loadVideoStudioDraft, saveVideoStudioDraft } from '@/lib/video-studio-draft';
import { is65535Provider, isJimengProvider, isAgnesProvider, requiresPublicMediaRelay } from '@/lib/video-platform';
import { replaceNaturalReferenceLabels, selectCreativeReferences, type CreativeReference } from '@/lib/creative-references';
import { nearestOneTakeVideoDuration, normalizeOneTakeDuration } from '@/lib/one-take-video-duration';
import { requestPromptOptimization } from '@/lib/creation/agent';
import { AGNES_V20_DIMENSION_PRESETS, AGNES_V20_DURATION_PRESETS } from '@/lib/creation/settings';
import { videoTaskErrorPresentation, videoTaskOutputUrl, videoTaskStatus } from '@/lib/video-task-output';
import { cangyuanVideoParameterValueLabel, getCangyuanVideoAdvancedParameters, getCangyuanVideoModelSpec, getCangyuanVideoParameter } from '@/lib/cangyuan-video-model-catalog';
import type { VideoModelParameterValues } from '@/packages/contracts/video-generation';
import {
  cangyuanVideoImageDataUrlBytes,
  cangyuanVideoImageSizeError,
  CANGYUAN_VIDEO_DEFAULT_PROMPT_MAX_LENGTH,
  getCangyuanVideoModelProfile,
  getCangyuanVideoPromptMaxLength,
  isCangyuanVideoModelSelectable,
  isPublicHttpsUrl,
} from '@/lib/cangyuan-video-capabilities';

type VideoTask = {
  id: string;
  status: 'pending' | 'running' | 'done' | 'failed' | 'cancelled';
  modelId?: string;
  modelName?: string;
  operation?: string;
  input?: VideoGenerationInput;
  videoUrls?: string[];
  remoteVideoUrls?: string[];
  error?: string;
  createdAt: string;
  costUsd?: number;
};

type Props = {
  models: RegistryModel[];
  providers: ProviderConnection[];
  defaultModelId?: string | null;
  promptPrefill?: string | null;
  onPromptPrefillConsumed?: () => void;
  taskPrefill?: VideoTask | null;
  onTaskPrefillConsumed?: () => void;
  durationPrefill?: number | null;
  onDurationPrefillConsumed?: () => void;
  mediaPrefill?: { name: string; url: string; kind: 'image' }[];
  mediaPrefillToken?: number;
  onMediaPrefillConsumed?: () => void;
  agentAvailable: boolean;
  agentModelId?: string | null;
  onOpenModels: () => void;
  onOpenProviders?: () => void;
  onNotify: (message: string) => void;
};

type UploadSlot = { id?: string; name: string; url: string; kind: 'image' | 'video' | 'audio' };
type VideoOperation = 'generate' | 'edit' | 'extend';
type VideoInputMode = 'text' | 'first-frame' | 'frames' | 'reference';
type VideoInputMediaSelection = {
  firstFrame: UploadSlot | null;
  lastFrame: UploadSlot | null;
  referenceImages: UploadSlot[];
  referenceVideo: UploadSlot | null;
  referenceVideos: UploadSlot[];
  audios: UploadSlot[];
  cangyuanImageUrl: string;
  cangyuanVideoUrl: string;
  cangyuanAudioUrl: string;
};
type VideoMobilePanel = 'compose' | 'preview' | 'tasks';
type VideoTaskStatusFilter = 'all' | 'done' | 'failed';
type MediaTransportStatus = { mode: 'relay' | 'self-hosted' | 'unavailable'; relayConfigured: boolean; publicBaseConfigured: boolean; reachable?: boolean; publicUrl?: string };

export function reconcileVideoInputMode<TSelection extends VideoInputMediaSelection>(
  inputMode: VideoInputMode,
  options: readonly { value: VideoInputMode }[],
  selectedMedia: TSelection,
) {
  const isSupported = options.some((option) => option.value === inputMode);
  const hasSelectedMedia = Boolean(
    selectedMedia.firstFrame || selectedMedia.lastFrame || selectedMedia.referenceVideo
    || selectedMedia.referenceImages.length || selectedMedia.referenceVideos.length || selectedMedia.audios.length
    || selectedMedia.cangyuanImageUrl || selectedMedia.cangyuanVideoUrl || selectedMedia.cangyuanAudioUrl,
  );
  return {
    inputMode: isSupported ? inputMode : options.find((option) => option.value === 'text')?.value || options[0]?.value || 'text' as const,
    didFallback: !isSupported,
    hasSelectedMedia,
    selectedMedia,
  };
}

export function preferredVideoMediaPrefillMode(
  imageCount: number,
  capabilities: {
    supportsReferenceImages: boolean;
    supportsFirstFrameAlone: boolean;
    supportsFrames: boolean;
  },
): VideoInputMode | undefined {
  const count = Math.max(0, Math.floor(Number(imageCount) || 0));
  if (count === 0) return undefined;
  // A reference-image slot is the faithful representation of user-provided
  // images. Do not reinterpret a reference image as a first frame merely
  // because the model exposes both inputs.
  if (capabilities.supportsReferenceImages) return 'reference';
  if (count === 1 && capabilities.supportsFirstFrameAlone) return 'first-frame';
  if (count === 2 && capabilities.supportsFrames) return 'frames';
  return undefined;
}

const MAX_65535_INLINE_BYTES = 64 * 1024 * 1024;
const MAX_VIDEO_IMAGE_EDGE = 2048;
const MAX_VIDEO_IMAGE_BYTES = 4 * 1024 * 1024;
const MEBIBYTE = 1024 * 1024;

function cangyuanFileLimit(bytes?: number) {
  return bytes ? `${Math.round(bytes / MEBIBYTE)} MiB` : '';
}
function readFile(file: File) {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(reader.error || new Error('读取文件失败'));
    reader.readAsDataURL(file);
  });
}

function dataUriBytes(value: string) {
  if (!value.startsWith('data:')) return 0;
  const comma = value.indexOf(',');
  if (comma < 0) return 0;
  const payload = value.slice(comma + 1);
  return /;base64/i.test(value.slice(0, comma)) ? Math.floor(payload.replace(/\s/g, '').length * 3 / 4) : new TextEncoder().encode(decodeURIComponent(payload)).byteLength;
}

function loadImage(dataUrl: string) {
  return new Promise<HTMLImageElement>((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error('读取图片尺寸失败'));
    image.src = dataUrl;
  });
}

function canvasBlob(canvas: HTMLCanvasElement, type: string, quality?: number) {
  return new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((blob) => blob ? resolve(blob) : reject(new Error('压缩图片失败')), type, quality);
  });
}

function blobDataUrl(blob: Blob) {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(reader.error || new Error('读取压缩图片失败'));
    reader.readAsDataURL(blob);
  });
}

async function compressVideoImageDataUrl(dataUrl: string) {
  if (!dataUrl.startsWith('data:image/')) return { value: dataUrl, changed: false, originalBytes: 0, outputBytes: 0 };
  const source = await loadImage(dataUrl);
  const originalBytes = dataUriBytes(dataUrl);
  const sourceMaxEdge = Math.max(source.naturalWidth, source.naturalHeight);
  if (originalBytes <= MAX_VIDEO_IMAGE_BYTES && sourceMaxEdge <= MAX_VIDEO_IMAGE_EDGE) return { value: dataUrl, changed: false, originalBytes, outputBytes: originalBytes };

  let maxEdge = Math.min(MAX_VIDEO_IMAGE_EDGE, sourceMaxEdge);
  let quality = 0.82;
  let flatten = false;
  let output: Blob | null = null;
  for (let attempt = 0; attempt < 6; attempt += 1) {
    const scale = Math.min(1, maxEdge / sourceMaxEdge);
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(source.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(source.naturalHeight * scale));
    const context = canvas.getContext('2d', { willReadFrequently: true });
    if (!context) return { value: dataUrl, changed: false, originalBytes, outputBytes: originalBytes };
    context.clearRect(0, 0, canvas.width, canvas.height);
    context.drawImage(source, 0, 0, canvas.width, canvas.height);

    let hasTransparency = false;
    const pixels = context.getImageData(0, 0, canvas.width, canvas.height).data;
    for (let index = 3; index < pixels.length; index += 16) {
      if (pixels[index] < 255) { hasTransparency = true; break; }
    }
    if (hasTransparency && !flatten) {
      output = await canvasBlob(canvas, 'image/png');
      if (output.size <= MAX_VIDEO_IMAGE_BYTES) break;
      flatten = true;
      continue;
    }
    if (flatten) {
      context.globalCompositeOperation = 'destination-over';
      context.fillStyle = '#ffffff';
      context.fillRect(0, 0, canvas.width, canvas.height);
      context.globalCompositeOperation = 'source-over';
    }
    output = await canvasBlob(canvas, 'image/jpeg', quality);
    if (output.size <= MAX_VIDEO_IMAGE_BYTES) break;
    quality = Math.max(0.52, quality - 0.06);
    maxEdge = Math.max(1024, Math.round(maxEdge * 0.88));
  }
  if (!output) return { value: dataUrl, changed: false, originalBytes, outputBytes: originalBytes };
  return { value: await blobDataUrl(output), changed: true, originalBytes, outputBytes: output.size };
}

function formatBytes(bytes: number) {
  return bytes >= 1024 * 1024 ? `${(bytes / (1024 * 1024)).toFixed(1)} MiB` : `${Math.max(1, Math.round(bytes / 1024))} KiB`;
}

function formatTime(value: string) {
  try { return new Date(value).toLocaleString('zh-CN', { hour12: false }); } catch { return value; }
}

function statusLabel(status: VideoTask['status']) {
  return status === 'done' ? '已完成' : status === 'failed' ? '失败' : status === 'cancelled' ? '已取消' : status === 'running' ? '生成中' : '排队中';
}

function operationLabel(operation?: string) {
  return operation === 'extend' ? '扩展' : operation === 'edit' ? '编辑' : '生成';
}

function taskParameterSummary(task: VideoTask) {
  const input: Partial<VideoGenerationInput> = task.input || {};
  const isAgnesV20 = /agnes(?: video)?[- ]?v2\.0/i.test(`${task.modelName || ''} ${input.model || ''}`);
  if (isAgnesV20 && Number(input.numFrames) > 0 && Number(input.frameRate) > 0) {
    const duration = (Number(input.numFrames) / Number(input.frameRate)).toFixed(1);
    const size = Number(input.width) > 0 && Number(input.height) > 0 ? `${input.width}×${input.height}` : '默认尺寸';
    return `约 ${duration} 秒 · ${input.numFrames} 帧/${input.frameRate} FPS · ${size}`;
  }
  const duration = input.seconds ? `${input.seconds} 秒` : '默认时长';
  const ratio = input.aspectRatio || 'Auto';
  const resolution = input.resolution || input.videoSize || '默认清晰度';
  return `${duration} · ${ratio} · ${resolution}`;
}

function uploadSlot(url: string, name: string, kind: UploadSlot['kind']): UploadSlot {
  return { id: `video-ref-${Math.random().toString(36).slice(2, 10)}`, url, name, kind };
}

type VideoRestorePlan = {
  modelId: string;
  prompt: string;
  operation: VideoOperation;
  inputMode: VideoInputMode;
  seconds: number;
  ratio: string;
  resolution: string;
  firstFrame: UploadSlot | null;
  lastFrame: UploadSlot | null;
  referenceImages: UploadSlot[];
  referenceVideo: UploadSlot | null;
  referenceVideos: UploadSlot[];
  audios: UploadSlot[];
  seed: string;
  agnesWidth: number;
  agnesHeight: number;
  agnesNumFrames: number;
  agnesFrameRate: number;
  generateAudio?: boolean;
  modelParameters: VideoModelParameterValues;
  warnings: string[];
};

function cangyuanVideoParameterValues(publicModel: string, values: VideoModelParameterValues = {}): VideoModelParameterValues {
  const spec = getCangyuanVideoModelSpec(publicModel);
  if (!spec) return {};
  const parameters = getCangyuanVideoAdvancedParameters(spec);
  const allowedNames = new Set(parameters.map((parameter) => parameter.name));
  const defaults = Object.fromEntries(parameters
    .filter((parameter) => parameter.suggestedDefault !== undefined)
    .map((parameter) => [parameter.name, parameter.suggestedDefault])) as VideoModelParameterValues;
  const stored = Object.fromEntries(Object.entries(values).filter(([name]) => allowedNames.has(name))) as VideoModelParameterValues;
  return { ...defaults, ...stored };
}

function initialVideoModelParameters(modelId: string, models: RegistryModel[], providers: ProviderConnection[]): VideoModelParameterValues {
  const model = models.find((item) => item.id === modelId);
  const provider = providers.find((item) => item.id === model?.providerId);
  return usesCangyuanVideoProtocol(provider) && model
    ? cangyuanVideoParameterValues(model.rawId)
    : {};
}

function initialVideoGenerateAudio(modelId: string, models: RegistryModel[], providers: ProviderConnection[]): boolean {
  const model = models.find((item) => item.id === modelId);
  const provider = providers.find((item) => item.id === model?.providerId);
  const profile = usesCangyuanVideoProtocol(provider)
    ? getCangyuanVideoModelProfile(model?.rawId || '')
    : null;
  return profile?.generateAudioDefault ?? true;
}

function buildVideoRestorePlan(task: VideoTask, models: RegistryModel[], providers: ProviderConnection[], defaultModelId?: string | null): VideoRestorePlan {
  const input: Partial<VideoGenerationInput> = task.input || {};
  const requestedModelId = task.modelId || input.model;
  const targetModel = requestedModelId && requestedModelId !== 'auto' ? models.find((model) => model.id === requestedModelId) : undefined;
  const defaultModel = defaultModelId ? models.find((model) => model.id === defaultModelId) : undefined;
  const modelForLimits = targetModel || defaultModel || models[0];
  const modelId = targetModel?.id || defaultModel?.id || 'auto';
  const provider = providers.find((item) => item.id === modelForLimits?.providerId);
  const usesAgnes = isAgnesProvider(provider) || modelForLimits?.rawId?.toLowerCase().startsWith('agnes-');
  const usesAgnesV20 = usesAgnes && /agnes-video-v2\.0/i.test(modelForLimits?.rawId || '');
  const usesAgnes25 = usesAgnes && /agnes-video-2\.5/i.test(modelForLimits?.rawId || '');
  const usesAgnesFlash = usesAgnes && /agnes-video-2\.5-flash/i.test(modelForLimits?.rawId || '');
  const capabilities = modelForLimits?.capabilities || [];
  const can = (name: string) => capabilities.includes(name as never);
  const uses65535Policy = is65535Provider(provider);
  const usesJimengCli = isJimengProvider(provider);
  const cangyuanProfile = usesCangyuanVideoProtocol(provider)
    ? getCangyuanVideoModelProfile(modelForLimits?.rawId || '')
    : null;
  const usesCangyuan = usesCangyuanVideoProtocol(provider);
  const supportsEdit = usesCangyuan ? Boolean(cangyuanProfile?.supportsEdit) : can('video-edit');
  const supportsExtend = usesCangyuan ? Boolean(cangyuanProfile?.supportsExtend) : can('video-extend');
  const supportsFirst = usesCangyuan
    ? Boolean(cangyuanProfile?.supportsFirstFrame)
    : can('video-first-frame') || uses65535Policy;
  const supportsFirstAlone = usesCangyuan
    ? Boolean(cangyuanProfile?.supportsFirstFrame && cangyuanProfile.allowsFirstFrameWithoutLastFrame !== false)
    : supportsFirst;
  const supportsFrames = usesCangyuan
    ? Boolean(cangyuanProfile?.supportsFirstLastFrames && cangyuanProfile.supportsFirstFrame && cangyuanProfile.supportsLastFrame)
    : supportsFirst;
  const supportsReference = usesCangyuan
    ? Boolean(cangyuanProfile?.supportsReferenceImages || cangyuanProfile?.supportsReferenceVideos || cangyuanProfile?.supportsReferenceAudios)
    : can('video-reference') || uses65535Policy;
  const supportsAudio = usesCangyuan
    ? Boolean(cangyuanProfile?.supportsReferenceAudios)
    : !usesAgnesV20 && (can('video-audio') || uses65535Policy);
  const warnings: string[] = [];

  if (requestedModelId && requestedModelId !== 'auto' && !targetModel) warnings.push('历史模型已不可用，已切换到当前默认模型');

  let operation = (input.operation || task.operation || 'generate') as VideoOperation;
  if (operation !== 'generate' && operation !== 'edit' && operation !== 'extend') operation = 'generate';
  if (operation === 'edit' && !supportsEdit) {
    operation = 'generate';
    warnings.push('当前模型不支持视频编辑，已切换为生成视频');
  }
  if (operation === 'extend' && !supportsExtend) {
    operation = 'generate';
    warnings.push('当前模型不支持视频扩展，已切换为生成视频');
  }

  const cleanUrl = (value: unknown) => typeof value === 'string' ? value.trim() : '';
  const firstUrl = cleanUrl(input.firstFrame);
  const lastUrl = cleanUrl(input.lastFrame);
  const sourceReferenceUrls = Array.isArray(input.referenceImages)
    ? input.referenceImages.map(cleanUrl).filter(Boolean)
    : [];
  let inputMode: VideoInputMode = 'text';
  let firstFrame: UploadSlot | null = null;
  let lastFrame: UploadSlot | null = null;
  let referenceImages: UploadSlot[] = [];
  let referenceVideos: UploadSlot[] = [];

  if (firstUrl && lastUrl) {
    if (supportsFrames) {
      inputMode = 'frames';
      firstFrame = uploadSlot(firstUrl, '首帧', 'image');
      lastFrame = uploadSlot(lastUrl, '尾帧', 'image');
    } else if (supportsReference) {
      inputMode = 'reference';
      const maxReferenceImages = getVideoModelLimits(modelForLimits, provider).maxReferenceImages;
      referenceImages = [uploadSlot(firstUrl, '参考图 1', 'image'), uploadSlot(lastUrl, '参考图 2', 'image')].slice(0, maxReferenceImages);
      warnings.push('当前模型不支持首尾帧，已改用参考图');
      if (maxReferenceImages < 2) warnings.push(`参考图已按当前模型限制保留前 ${maxReferenceImages} 张`);
    } else {
      warnings.push('当前模型不支持图片输入，已切换为纯文本');
    }
  } else if (firstUrl) {
    if (usesCangyuan && supportsFirstAlone) {
      inputMode = 'first-frame';
      firstFrame = uploadSlot(firstUrl, '首帧', 'image');
    } else if (!usesCangyuan && supportsFirst) {
      inputMode = 'first-frame';
      firstFrame = uploadSlot(firstUrl, '首帧', 'image');
    } else if (supportsReference) {
      inputMode = 'reference';
      referenceImages = [uploadSlot(firstUrl, '参考图 1', 'image')];
      warnings.push('当前模型不支持首帧，已改用参考图');
    } else {
      warnings.push('当前模型不支持图片输入，已切换为纯文本');
    }
  } else if (sourceReferenceUrls.length) {
    if (supportsReference) {
      inputMode = 'reference';
      const maxReferenceImages = getVideoModelLimits(modelForLimits, provider).maxReferenceImages;
      referenceImages = sourceReferenceUrls.slice(0, maxReferenceImages).map((url, index) => uploadSlot(url, `参考图 ${index + 1}`, 'image'));
      if (sourceReferenceUrls.length > referenceImages.length) warnings.push(`参考图已按当前模型限制保留前 ${referenceImages.length} 张`);
    } else if (supportsFirst) {
      if (sourceReferenceUrls.length > 2) warnings.push('当前模型不支持多张参考图，已保留首尾两张');
      inputMode = sourceReferenceUrls.length > 1 ? 'frames' : 'first-frame';
      firstFrame = uploadSlot(sourceReferenceUrls[0], '首帧', 'image');
      lastFrame = sourceReferenceUrls[1] ? uploadSlot(sourceReferenceUrls[sourceReferenceUrls.length - 1], '尾帧', 'image') : null;
      if (!lastFrame) warnings.push('当前模型不支持参考图，已改用首帧');
      else warnings.push('当前模型不支持参考图，已改用首尾帧');
    } else {
      warnings.push('当前模型不支持图片输入，已切换为纯文本');
    }
  }

  const inputReferenceVideo = cleanUrl(input.referenceVideo)
    || (Array.isArray(input.referenceVideos) ? input.referenceVideos.map(cleanUrl).find(Boolean) || '' : '');
  const referenceVideo = inputReferenceVideo && (operation !== 'generate' || (usesAgnes25 && !usesAgnesFlash && inputMode === 'reference')) ? uploadSlot(inputReferenceVideo, '参考视频', 'video') : null;
  if (usesCangyuanVideoProtocol(provider)) {
    const cangyuanVideoUrls = input.referenceVideos?.length
      ? input.referenceVideos.map(cleanUrl).filter(Boolean)
      : inputReferenceVideo ? [inputReferenceVideo] : [];
    referenceVideos = cangyuanVideoUrls.map((url, index) => uploadSlot(url, `参考视频 ${index + 1}`, 'video'));
  }
  if (inputReferenceVideo && !referenceVideo) warnings.push('当前操作不使用参考视频，已清除该素材');

  const sourceAudioUrls = Array.isArray(input.audios) && input.audios.length
    ? input.audios.map(cleanUrl).filter(Boolean)
    : cleanUrl(input.audio) ? [cleanUrl(input.audio)] : [];
  let audios: UploadSlot[] = [];
  if (sourceAudioUrls.length && supportsAudio) {
    const maxAudios = getVideoModelLimits(modelForLimits, provider).maxAudios;
    audios = sourceAudioUrls.slice(0, maxAudios).map((url, index) => uploadSlot(url, `音频 ${index + 1}`, 'audio'));
    if (sourceAudioUrls.length > audios.length) warnings.push(`音频已按当前模型限制保留前 ${audios.length} 段`);
  } else if (sourceAudioUrls.length) {
    warnings.push('当前模型不支持音频输入，已清除音频素材');
  }

  if (usesCangyuanVideoProtocol(provider) && (referenceVideos.length || audios.length)) inputMode = 'reference';

  const baseLimits = getVideoModelLimits(modelForLimits, provider);
  const limits = getVideoModelLimitsForInput(modelForLimits, provider, {
    hasFirstFrame: Boolean(firstFrame),
    hasLastFrame: Boolean(lastFrame),
    referenceImageCount: inputMode === 'reference' ? referenceImages.length : 0,
    referenceVideoCount: referenceVideo ? 1 : 0,
    audioCount: audios.length,
  });
  const durationValues = limits.fixedSeconds ? [limits.fixedSeconds] : limits.allowedSeconds || [1, 3, 5, 8, 10, 15, 30, 60];
  const requestedSeconds = Number(input.seconds || 5);
  const seconds = durationValues.includes(requestedSeconds) && requestedSeconds >= limits.minSeconds && requestedSeconds <= limits.maxSeconds
    ? requestedSeconds
    : durationValues.find((value) => value >= limits.minSeconds && value <= limits.maxSeconds) || limits.minSeconds;
  if (input.seconds !== undefined && seconds !== requestedSeconds) warnings.push(`时长已调整为当前模型支持的 ${seconds} 秒`);

  const requestedRatio = usesCangyuanVideoProtocol(provider)
    ? typeof input.aspectRatio === 'string' && input.aspectRatio.trim() ? input.aspectRatio : '16:9'
    : limits.aspectRatioSource === 'first-reference'
      ? 'auto'
      : typeof input.aspectRatio === 'string' && allRatios.includes(input.aspectRatio) ? input.aspectRatio : '16:9';
  if (input.aspectRatio && requestedRatio !== input.aspectRatio) warnings.push('比例已调整为当前支持的选项');
  const requestedResolution = typeof input.resolution === 'string'
    ? input.resolution
    : typeof input.videoSize === 'string'
      ? input.videoSize
      : '720p';
  const resolution = usesCangyuanVideoProtocol(provider)
    ? requestedResolution
    : limits.resolutions.find((value) => value.toLowerCase() === requestedResolution.trim().toLowerCase()) || limits.resolutions[0] || '720p';
  if (input.resolution && resolution.toLowerCase() !== input.resolution.trim().toLowerCase()) warnings.push(`分辨率已调整为 ${resolution}`);

  return {
    modelId,
    prompt: typeof input.prompt === 'string' ? input.prompt : '',
    operation,
    inputMode,
    seconds,
    ratio: requestedRatio,
    resolution,
    firstFrame,
    lastFrame,
    referenceImages,
    referenceVideo,
    referenceVideos,
    audios,
    seed: Number.isInteger(Number(input.seed)) ? String(input.seed) : '',
    agnesWidth: usesAgnesV20 && Number.isInteger(Number(input.width)) && Number(input.width) > 0 ? Number(input.width) : 1152,
    agnesHeight: usesAgnesV20 && Number.isInteger(Number(input.height)) && Number(input.height) > 0 ? Number(input.height) : 768,
    agnesNumFrames: usesAgnesV20 && Number.isInteger(Number(input.numFrames)) && Number(input.numFrames) >= 1 && Number(input.numFrames) <= 441 && (Number(input.numFrames) - 1) % 8 === 0 ? Number(input.numFrames) : 81,
    agnesFrameRate: usesAgnesV20 && Number.isInteger(Number(input.frameRate)) && Number(input.frameRate) >= 1 && Number(input.frameRate) <= 60 ? Number(input.frameRate) : 24,
    generateAudio: input.generateAudio,
    modelParameters: usesCangyuan ? cangyuanVideoParameterValues(modelForLimits?.rawId || '', input.modelParameters) : {},
    warnings,
  };
}

export default function VideoStudio({ models, providers, defaultModelId, promptPrefill, onPromptPrefillConsumed, taskPrefill, onTaskPrefillConsumed, durationPrefill, onDurationPrefillConsumed, mediaPrefill, mediaPrefillToken, onMediaPrefillConsumed, agentAvailable, agentModelId, onOpenModels, onOpenProviders, onNotify }: Props) {
  const explicitPrefillAtMount = useRef(Boolean(promptPrefill?.trim() || taskPrefill || durationPrefill !== undefined && durationPrefill !== null || mediaPrefillToken && mediaPrefill?.length));
  const appliedMediaPrefillToken = useRef<number | null>(null);
  const [prompt, setPrompt] = useState('');
  const [promptExpanded, setPromptExpanded] = useState(false);
  const [promptOptimizing, setPromptOptimizing] = useState(false);
  const [promptBeforeOptimization, setPromptBeforeOptimization] = useState<string | null>(null);
  const [modelId, setModelId] = useState(defaultModelId || 'auto');
  const [operation, setOperation] = useState<VideoOperation>('generate');
  const [inputMode, setInputMode] = useState<VideoInputMode>('text');
  const [inputModeFallbackNotice, setInputModeFallbackNotice] = useState('');
  const [seconds, setSeconds] = useState(5);
  const [ratio, setRatio] = useState('16:9');
  const [resolution, setResolution] = useState('720p');
  const [cangyuanSeed, setCangyuanSeed] = useState('');
  const [cangyuanGenerateAudio, setCangyuanGenerateAudio] = useState(() => initialVideoGenerateAudio(defaultModelId || 'auto', models, providers));
  const [modelParameters, setModelParameters] = useState<VideoModelParameterValues>(() => initialVideoModelParameters(defaultModelId || 'auto', models, providers));
  const [agnesWidth, setAgnesWidth] = useState(1152);
  const [agnesHeight, setAgnesHeight] = useState(768);
  const [agnesNumFrames, setAgnesNumFrames] = useState(81);
  const [agnesFrameRate, setAgnesFrameRate] = useState(24);
  const [draftReady, setDraftReady] = useState(false);
  const draftInteractionStarted = useRef(false);
  const [draftStatus, setDraftStatus] = useState<'idle' | 'saved' | 'error'>('idle');
  const [draftHadMedia, setDraftHadMedia] = useState(false);
  const [draftNoticeVisible, setDraftNoticeVisible] = useState(false);
  const [firstFrame, setFirstFrame] = useState<UploadSlot | null>(null);
  const [lastFrame, setLastFrame] = useState<UploadSlot | null>(null);
  const [referenceImages, setReferenceImages] = useState<UploadSlot[]>([]);
  const [referenceVideo, setReferenceVideo] = useState<UploadSlot | null>(null);
  const [referenceVideos, setReferenceVideos] = useState<UploadSlot[]>([]);
  const [audios, setAudios] = useState<UploadSlot[]>([]);
  const [cangyuanImageUrl, setCangyuanImageUrl] = useState('');
  const [cangyuanVideoUrl, setCangyuanVideoUrl] = useState('');
  const [cangyuanAudioUrl, setCangyuanAudioUrl] = useState('');
  const [cangyuanUploads, setCangyuanUploads] = useState<Record<string, boolean>>({});
  const hasSelectedVideoMedia = Boolean(firstFrame || lastFrame || referenceImages.length || referenceVideo || referenceVideos.length || audios.length || cangyuanImageUrl || cangyuanVideoUrl || cangyuanAudioUrl);
  const [previewImage, setPreviewImage] = useState<UploadSlot | null>(null);
  const [tasks, setTasks] = useState<VideoTask[]>([]);
  const [taskStatusFilter, setTaskStatusFilter] = useState<VideoTaskStatusFilter>('all');
  const [selectedTaskId, setSelectedTaskId] = useState<string | null>(null);
  const [taskDetail, setTaskDetail] = useState<VideoTask | null>(null);
  const [restoreCandidate, setRestoreCandidate] = useState<VideoTask | null>(null);
  const [mobilePanel, setMobilePanel] = useState<VideoMobilePanel>('compose');
  const [busy, setBusy] = useState(false);
  const submissionInProgress = useRef(false);
  const [mediaStatus, setMediaStatus] = useState<MediaTransportStatus | null>(null);
  const [mediaStatusBusy, setMediaStatusBusy] = useState(false);
  const [jimengAccount, setJimengAccount] = useState<JimengAccount | null>(null);
  const [jimengAccountCheckedAt, setJimengAccountCheckedAt] = useState('');
  const [jimengAccountError, setJimengAccountError] = useState('');
  const [jimengAccountBusy, setJimengAccountBusy] = useState(false);
  const handleCangyuanUploadingChange = useCallback((fieldId: string, uploading: boolean) => {
    setCangyuanUploads((current) => current[fieldId] === uploading ? current : { ...current, [fieldId]: uploading });
  }, []);
  const cangyuanUploadInProgress = Object.values(cangyuanUploads).some(Boolean);
  const inputRefs = useRef<Record<string, HTMLInputElement | null>>({});
  const promptRef = useRef<HTMLDivElement | null>(null);
  const promptExpandedRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!previewImage) return;
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setPreviewImage(null);
    };
    window.addEventListener('keydown', closeOnEscape);
    return () => window.removeEventListener('keydown', closeOnEscape);
  }, [previewImage]);

  useEffect(() => {
    if (!promptExpanded) return;
    const previousBodyOverflow = document.body.style.overflow;
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setPromptExpanded(false);
    };
    document.body.style.overflow = 'hidden';
    window.addEventListener('keydown', closeOnEscape);
    window.setTimeout(() => promptExpandedRef.current?.focus(), 0);
    return () => {
      document.body.style.overflow = previousBodyOverflow;
      window.removeEventListener('keydown', closeOnEscape);
    };
  }, [promptExpanded]);

  useEffect(() => {
    if (!taskDetail) return;
    const previousHtmlOverflow = document.documentElement.style.overflow;
    const previousBodyOverflow = document.body.style.overflow;
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setTaskDetail(null);
    };
    document.documentElement.style.overflow = 'hidden';
    document.body.style.overflow = 'hidden';
    window.addEventListener('keydown', closeOnEscape);
    return () => {
      document.documentElement.style.overflow = previousHtmlOverflow;
      document.body.style.overflow = previousBodyOverflow;
      window.removeEventListener('keydown', closeOnEscape);
    };
  }, [taskDetail]);

  useEffect(() => {
    if (!restoreCandidate) return;
    const previousHtmlOverflow = document.documentElement.style.overflow;
    const previousBodyOverflow = document.body.style.overflow;
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setRestoreCandidate(null);
    };
    document.documentElement.style.overflow = 'hidden';
    document.body.style.overflow = 'hidden';
    window.addEventListener('keydown', closeOnEscape);
    return () => {
      document.documentElement.style.overflow = previousHtmlOverflow;
      document.body.style.overflow = previousBodyOverflow;
      window.removeEventListener('keydown', closeOnEscape);
    };
  }, [restoreCandidate]);

  function closePromptEditor() {
    setPromptExpanded(false);
    window.setTimeout(() => promptRef.current?.focus(), 0);
  }

  const filteredTasks = tasks.filter((task) => taskStatusFilter === 'all' || videoTaskStatus(task) === taskStatusFilter);
  const taskStatusCounts = {
    all: tasks.length,
    done: tasks.filter((task) => videoTaskStatus(task) === 'done').length,
    failed: tasks.filter((task) => videoTaskStatus(task) === 'failed').length,
  };

  async function optimizePrompt() {
    const original = prompt;
    if (!original.trim()) return onNotify('请先在提示词框写下想优化的内容');
    if (!agentAvailable) return onNotify('还没有可用对话模型，请先去模型库启用');
    if (promptOptimizing) return;
    const promptMaxLength = selectedVideoPromptMaxLength(modelId, defaultModelId, models, providers);
    setPromptOptimizing(true);
    try {
      const optimized = await requestPromptOptimization(
        original,
        [],
        agentModelId || undefined,
        'polish_text',
      );
      setPromptBeforeOptimization(original);
      setPrompt(optimized.slice(0, promptMaxLength));
      window.setTimeout(() => (promptExpanded ? promptExpandedRef.current : promptRef.current)?.focus(), 0);
      onNotify('已完成 AI 优化，可继续修改；也可以撤销');
    } catch (error) {
      onNotify(error instanceof Error ? error.message : 'AI 优化失败');
    } finally {
      setPromptOptimizing(false);
    }
  }

  function undoPromptOptimization() {
    if (promptBeforeOptimization === null) return;
    setPrompt(promptBeforeOptimization);
    setPromptBeforeOptimization(null);
    window.setTimeout(() => (promptExpanded ? promptExpandedRef.current : promptRef.current)?.focus(), 0);
    onNotify('已撤销 AI 优化');
  }

  useEffect(() => {
    const next = promptPrefill?.trim();
    if (!next) return;
    setPromptBeforeOptimization(null);
    setPrompt((current) => {
      const existing = current.trimEnd();
      return existing ? `${existing}\n${next}` : next;
    });
    onPromptPrefillConsumed?.();
    window.setTimeout(() => promptRef.current?.focus(), 0);
  }, [promptPrefill]);

  const selectedModel = models.find((model) => model.id === modelId) || models.find((model) => model.id === defaultModelId) || models[0];
  const selectedProvider = providers.find((provider) => provider.id === selectedModel?.providerId);
  const promptMaxLength = selectedVideoPromptMaxLength(modelId, defaultModelId, models, providers);
  const defaultModel = models.find((model) => model.id === defaultModelId);
  const defaultProvider = providers.find((provider) => provider.id === defaultModel?.providerId);
  const videoPickerModels = useMemo(() => {
    const cangyuanProviderIds = new Set(providers
      .filter((provider) => usesCangyuanVideoProtocol(provider))
      .map((provider) => provider.id));
    return models.filter((model) => !cangyuanProviderIds.has(model.providerId) || isCangyuanVideoModelSelectable(model.rawId));
  }, [models, providers]);
  const jimengProvider = useMemo(() => providers.find((provider) => provider.platform === 'jimeng-cli' || provider.videoTransport === 'jimeng-cli'), [providers]);

  async function refreshJimengAccount() {
    if (!jimengProvider || jimengAccountBusy) return;
    setJimengAccountBusy(true);
    setJimengAccountError('');
    try {
      const response = await fetch('/api/providers/jimeng', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'refresh-account' }) });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || '读取即梦账户信息失败，请稍后重试。');
      setJimengAccount(data.account || null);
      setJimengAccountCheckedAt(data.accountCheckedAt || new Date().toISOString());
      setJimengAccountError(data.accountError || '');
    } catch (error) {
      setJimengAccount(null);
      setJimengAccountError(error instanceof Error ? error.message : '读取即梦账户信息失败，请稍后重试。');
    } finally { setJimengAccountBusy(false); }
  }

  useEffect(() => {
    if (!jimengProvider) {
      setJimengAccount(null);
      setJimengAccountCheckedAt('');
      setJimengAccountError('');
      return;
    }
    void refreshJimengAccount();
  }, [jimengProvider?.id]);

  const nativeTask = selectedProvider?.videoTransport === 'native-task' || selectedProvider?.platform === '65535';
  const uses65535Policy = is65535Provider(selectedProvider);
  const usesCangyuan = usesCangyuanVideoProtocol(selectedProvider);
  const cangyuanProfile = usesCangyuan && selectedModel && isCangyuanVideoModelSelectable(selectedModel.rawId)
    ? getCangyuanVideoModelProfile(selectedModel.rawId)
    : null;
  const cangyuanSpec = usesCangyuan && cangyuanProfile && selectedModel
    ? getCangyuanVideoModelSpec(selectedModel.rawId)
    : null;
  const usesJimengCli = isJimengProvider(selectedProvider);
  const usesAgnes = isAgnesProvider(selectedProvider) || selectedModel?.rawId?.toLowerCase().startsWith('agnes-');
  const usesAgnesV20 = usesAgnes && /agnes-video-v2\.0/i.test(selectedModel?.rawId || '');
  const usesAgnes25 = usesAgnes && /agnes-video-2\.5/i.test(selectedModel?.rawId || '');
  const usesAgnesFlash = usesAgnes && /agnes-video-2\.5-flash/i.test(selectedModel?.rawId || '');
  const usesMediaRelay = requiresPublicMediaRelay(selectedProvider, {
    hasVideoModel: selectedModel?.kind === 'video' || selectedModel?.capabilities?.includes('video-generate'),
  });
  const supportsReferenceMentions = !usesJimengCli;

  async function refreshMediaStatus() {
    if (mediaStatusBusy) return;
    setMediaStatusBusy(true);
    try {
      const response = await fetch('/api/relay/status', { cache: 'no-store' });
      const data = await response.json().catch(() => ({}));
      if (!response.ok || !['relay', 'self-hosted', 'unavailable'].includes(data.mode)) throw new Error('status unavailable');
      setMediaStatus(data as MediaTransportStatus);
    } catch {
      setMediaStatus({ mode: 'unavailable', relayConfigured: false, publicBaseConfigured: false });
    } finally { setMediaStatusBusy(false); }
  }

  useEffect(() => {
    if (!usesMediaRelay) {
      setMediaStatus(null);
      return;
    }
    void refreshMediaStatus();
    const timer = window.setInterval(() => void refreshMediaStatus(), 15_000);
    return () => window.clearInterval(timer);
  }, [usesMediaRelay, selectedProvider?.id]);

  const baseModelLimits = useMemo(() => getVideoModelLimits(selectedModel, selectedProvider), [selectedModel?.rawId, selectedModel?.displayName, selectedProvider?.platform, selectedProvider?.videoTransport, selectedProvider?.baseUrl, selectedProvider?.videoBaseUrl]);
  const modelLimits = useMemo(() => getVideoModelLimitsForInput(selectedModel, selectedProvider, {
    hasFirstFrame: Boolean(firstFrame),
    hasLastFrame: Boolean(lastFrame),
    referenceImageCount: inputMode === 'reference' ? referenceImages.length : 0,
    referenceVideoCount: referenceVideo ? 1 : 0,
    audioCount: audios.length,
  }), [
    baseModelLimits,
    selectedModel?.rawId,
    selectedModel?.displayName,
    selectedProvider?.platform,
    selectedProvider?.videoTransport,
    selectedProvider?.baseUrl,
    selectedProvider?.videoBaseUrl,
    firstFrame,
    lastFrame,
    inputMode,
    referenceImages.length,
    referenceVideo,
    audios.length,
  ]);
  const usesJimengMultiframe = modelLimits.durationScope === 'total' || modelLimits.durationScope === 'per-transition';
  const capabilities = selectedModel?.capabilities || [];
  const can = (name: string) => capabilities.includes(name as never);
  const supportsEdit = usesCangyuan ? Boolean(cangyuanProfile?.supportsEdit) : can('video-edit');
  const supportsExtend = usesCangyuan ? Boolean(cangyuanProfile?.supportsExtend) : can('video-extend');
  // A plain video-generate capability only proves that the model can generate
  // video. It does not prove that any particular media input is accepted.
  // Input controls must be backed by an explicit capability or the verified
  // Cangyuan model catalog; otherwise media could be silently submitted as
  // text-only generation.
  const supportsFirst = usesCangyuan
    ? Boolean(cangyuanProfile?.supportsFirstFrame)
    : can('video-first-frame') || uses65535Policy;
  const supportsFirstAlone = usesCangyuan
    ? Boolean(cangyuanProfile?.supportsFirstFrame && cangyuanProfile.allowsFirstFrameWithoutLastFrame !== false)
    : supportsFirst;
  const supportsFrames = usesCangyuan
    ? Boolean(cangyuanProfile?.supportsFirstLastFrames && cangyuanProfile.supportsFirstFrame && cangyuanProfile.supportsLastFrame)
    : supportsFirst;
  const supportsReferenceImages = usesCangyuan
    ? Boolean(cangyuanProfile?.supportsReferenceImages)
    : can('video-reference') || uses65535Policy;
  const supportsReferenceVideos = usesCangyuan && Boolean(cangyuanProfile?.supportsReferenceVideos);
  const supportsReferenceAudios = usesCangyuan && Boolean(cangyuanProfile?.supportsReferenceAudios);
  const supportsReference = usesCangyuan
    ? supportsReferenceImages || supportsReferenceVideos || supportsReferenceAudios
    : supportsReferenceImages;
  const referenceCandidates = useMemo<CreativeReference[]>(() => [
    ...(firstFrame ? [{ id: firstFrame.id || 'video-first-frame', kind: 'image' as const, name: firstFrame.name, url: firstFrame.url }] : []),
    ...(lastFrame ? [{ id: lastFrame.id || 'video-last-frame', kind: 'image' as const, name: lastFrame.name, url: lastFrame.url }] : []),
    ...referenceImages.map((item, index) => ({ id: item.id || `video-image-${index + 1}`, kind: 'image' as const, name: item.name, url: item.url })),
    ...referenceVideos.map((item, index) => ({ id: item.id || `video-reference-video-${index + 1}`, kind: 'video' as const, name: item.name, url: item.url })),
    ...(referenceVideo ? [{ id: referenceVideo.id || 'video-reference-video', kind: 'video' as const, name: referenceVideo.name, url: referenceVideo.url }] : []),
  ], [firstFrame, lastFrame, referenceImages, referenceVideos, referenceVideo]);
  // 65535's documented native task schema currently has no audio input field.
  // Only expose audio there when the model metadata explicitly advertises it;
  // other compatible providers keep the existing flexible control.
  const supportsAudio = usesCangyuan
    ? supportsReferenceAudios
    : !usesAgnesV20 && (can('video-audio') || uses65535Policy);
  const operationOptions = [{ value: 'generate' as const, label: '生成视频', description: '根据提示词和画面输入生成视频' }, ...(supportsEdit ? [{ value: 'edit' as const, label: '视频编辑', description: '参考已有视频进行修改' }] : []), ...(supportsExtend ? [{ value: 'extend' as const, label: '视频扩展', description: '延续已有视频的镜头' }] : [])];
  const showOperationField = operationOptions.length > 1;
  const inputModeOptions = useMemo(() => [
    ...(!usesCangyuan || cangyuanProfile && cangyuanProfile.allowsNoReferences !== false && !cangyuanProfile.requiresReferenceImage
      ? [{ value: 'text' as const, label: '纯文本 · 不使用图片', description: '从提示词直接生成' }] : []),
    ...(!usesCangyuan && supportsFirst ? [
      { value: 'first-frame' as const, label: '首帧 · 控制开场画面', description: '上传一张开场参考图' },
      { value: 'frames' as const, label: uses65535Policy ? '双参考图 · 控制起止' : '首尾帧 · 约束镜头起止', description: uses65535Policy ? '65535 将首帧和尾帧按两张参考图提交' : '上传首帧和尾帧' },
    ] : []),
    ...(usesCangyuan && supportsFirstAlone ? [
      { value: 'first-frame' as const, label: '首帧', description: '仅上传一张首帧；具体规则依当前型号文档' },
    ] : []),
    ...(usesCangyuan && supportsFrames ? [
      { value: 'frames' as const, label: '首尾帧', description: '上传公网 HTTPS 首帧和尾帧；组合规则依当前型号文档' },
    ] : []),
    ...(supportsReference ? [{
      value: 'reference' as const,
      label: usesCangyuan ? '参考素材' : '参考图 · 保持主体风格',
      description: usesCangyuan
        ? `支持${[supportsReferenceImages ? `图片（本站上限 ${modelLimits.maxReferenceImages} 张）` : '', supportsReferenceVideos ? `视频（本站上限 ${modelLimits.maxReferenceVideos} 个）` : '', supportsReferenceAudios ? `音频（本站上限 ${modelLimits.maxAudios} 段）` : ''].filter(Boolean).join('、')}`
        : `最多添加 ${modelLimits.maxReferenceImages} 张参考图`,
    }] : []),
  ], [cangyuanProfile, modelLimits.maxAudios, modelLimits.maxReferenceImages, modelLimits.maxReferenceVideos, supportsFirst, supportsFirstAlone, supportsFrames, supportsReference, supportsReferenceAudios, supportsReferenceImages, supportsReferenceVideos, uses65535Policy, usesCangyuan]);
  const durationOptions = useMemo(() => {
    const values = modelLimits.fixedSeconds
      ? [modelLimits.fixedSeconds]
      : modelLimits.allowedSeconds || Array.from(
        { length: Math.max(0, modelLimits.maxSeconds - modelLimits.minSeconds + 1) },
        (_, index) => modelLimits.minSeconds + index,
      );
    const excluded = cangyuanProfile?.unsupportedSecondsByResolution?.[resolution.toLowerCase()] || [];
    return values.filter((value) => value >= modelLimits.minSeconds && value <= modelLimits.maxSeconds && !excluded.includes(value)).map((value) => ({ value, label: `${value} 秒` }));
  }, [modelLimits, cangyuanProfile, resolution]);
  const ratioOptions = (usesCangyuan && cangyuanProfile ? cangyuanProfile.suggestedAspectRatios : allRatios).map((value) => ({ value, label: value === 'auto' ? '自动' : value, description: value === 'auto' ? '模型自选 / 跟随首帧' : value.includes(':') ? (value.split(':')[0] === value.split(':')[1] ? '方形' : Number(value.split(':')[0]) > Number(value.split(':')[1]) ? '横屏' : '竖屏') : '模型自选' }));
  const resolutionOptions = modelLimits.resolutions.map((value) => ({ value, label: value, description: value === '480p' ? '快速生成' : value === '1080p' ? '高清' : '推荐' }));
  const cangyuanAspectEnum = cangyuanSpec && getCangyuanVideoParameter(cangyuanSpec, 'aspect_ratio')?.enum;
  const cangyuanAspectOptions = Array.isArray(cangyuanAspectEnum) ? cangyuanAspectEnum.map(String) : cangyuanAspectEnum ? [String(cangyuanAspectEnum)] : [];
  const cangyuanResolutions = (cangyuanProfile?.allowedResolutions || cangyuanProfile?.suggestedResolutions || [])
    .filter((value) => !cangyuanProfile?.unsupportedResolutions?.includes(value.toLowerCase()));
  const cangyuanResolutionValue = cangyuanResolutions.find((value) => value.toLowerCase() === resolution.toLowerCase()) || resolution;
  const selectedAgnesV20Duration = AGNES_V20_DURATION_PRESETS.find((preset) => preset.frames === agnesNumFrames && preset.frameRate === agnesFrameRate);
  const selectedAgnesV20Dimensions = AGNES_V20_DIMENSION_PRESETS.find((preset) => preset.width === agnesWidth && preset.height === agnesHeight);

  useEffect(() => {
    if (durationPrefill === undefined || durationPrefill === null) return;
    const requested = normalizeOneTakeDuration(durationPrefill);
    if (usesAgnesV20) {
      const preset = AGNES_V20_DURATION_PRESETS.reduce((closest, candidate) => {
        const closestSeconds = closest.frames / closest.frameRate;
        const candidateSeconds = candidate.frames / candidate.frameRate;
        return Math.abs(candidateSeconds - requested) < Math.abs(closestSeconds - requested) ? candidate : closest;
      });
      const applied = Math.round(preset.frames / preset.frameRate);
      setAgnesNumFrames(preset.frames);
      setAgnesFrameRate(preset.frameRate);
      if (applied !== requested) onNotify(`当前模型按帧控制时长，已调整为约 ${applied} 秒`);
    } else {
      const applied = nearestOneTakeVideoDuration(requested, modelLimits);
      setSeconds(applied);
      if (applied !== requested) onNotify(`当前模型不支持 ${requested} 秒，已调整为 ${applied} 秒`);
    }
    onDurationPrefillConsumed?.();
  }, [durationOptions, durationPrefill, modelLimits.minSeconds, onDurationPrefillConsumed, onNotify, usesAgnesV20]);

  function applyAgnesV20Duration(preset: typeof AGNES_V20_DURATION_PRESETS[number]) {
    setAgnesNumFrames(preset.frames);
    setAgnesFrameRate(preset.frameRate);
  }

  function applyAgnesV20Dimensions(preset: typeof AGNES_V20_DIMENSION_PRESETS[number]) {
    setAgnesWidth(preset.width);
    setAgnesHeight(preset.height);
  }

  function handleVideoModelChange(nextModelId: string) {
    setModelId(nextModelId);
    setModelParameters(initialVideoModelParameters(nextModelId, models, providers));
    setCangyuanSeed('');
    setCangyuanGenerateAudio(initialVideoGenerateAudio(nextModelId, models, providers));
  }

  useEffect(() => { if (defaultModelId && modelId === 'auto') setModelId(defaultModelId); }, [defaultModelId, modelId]);

  useEffect(() => {
    if (operation === 'edit' && !supportsEdit) setOperation('generate');
    if (operation === 'extend' && !supportsExtend) setOperation('generate');
  }, [operation, supportsEdit, supportsExtend]);

  useEffect(() => {
    const selection: VideoInputMediaSelection = {
      firstFrame,
      lastFrame,
      referenceImages,
      referenceVideo,
      referenceVideos,
      audios,
      cangyuanImageUrl,
      cangyuanVideoUrl,
      cangyuanAudioUrl,
    };
    const reconciliation = reconcileVideoInputMode(inputMode, inputModeOptions, selection);
    if (!reconciliation.didFallback) return;
    setInputMode(reconciliation.inputMode);
    const modeLabel = inputModeOptions.find((option) => option.value === reconciliation.inputMode)?.label || '可用输入方式';
    setInputModeFallbackNotice(`当前型号不支持原输入方式，已切换到${modeLabel}。${reconciliation.hasSelectedMedia ? '之前选择的素材已保留；请确认当前模式使用的素材后再生成。' : ''}`);
  }, [inputMode, inputModeOptions, firstFrame, lastFrame, referenceImages, referenceVideo, referenceVideos, audios, cangyuanImageUrl, cangyuanVideoUrl, cangyuanAudioUrl]);

  useEffect(() => {
    if (!durationOptions.some((option) => option.value === seconds)) setSeconds(durationOptions[0]?.value || modelLimits.minSeconds);
    if (usesCangyuan && cangyuanProfile) {
      if (cangyuanProfile.supportsResolution && (cangyuanProfile.unsupportedResolutions?.includes(resolution.toLowerCase())
        || cangyuanProfile.allowedResolutions && !cangyuanProfile.allowedResolutions.some((value) => value.toLowerCase() === resolution.toLowerCase()))) {
        setResolution(cangyuanResolutions[0] || cangyuanProfile.resolutionDefault || '720p');
      }
      if (cangyuanAspectOptions.length && !cangyuanAspectOptions.includes(ratio)) setRatio(cangyuanAspectOptions[0]);
    } else if (!modelLimits.resolutions.includes(resolution)) setResolution(modelLimits.resolutions[0] || '720p');
  }, [durationOptions, modelLimits, resolution, seconds, usesCangyuan, cangyuanProfile, ratio]);

  useEffect(() => {
    if (modelLimits.aspectRatioSource === 'first-reference' && ratio !== 'auto') setRatio('auto');
  }, [modelLimits.aspectRatioSource, ratio]);

  // Consume reference images pushed from the record view without changing
  // their meaning. A model that exposes both reference-image and first-frame
  // fields must receive these images through reference_image_urls.
  useEffect(() => {
    if (!mediaPrefillToken || !mediaPrefill?.length || appliedMediaPrefillToken.current === mediaPrefillToken) return;
    // Wait for the model library to arrive. Applying a text fallback while the
    // model is still loading was the source of the old silent t2v downgrade.
    if (!selectedModel && !models.length) return;
    setDraftHadMedia(false);
    setDraftNoticeVisible(false);
    const images = mediaPrefill.filter((item) => item.kind === 'image');
    if (!images.length) {
      appliedMediaPrefillToken.current = mediaPrefillToken;
      onMediaPrefillConsumed?.();
      return;
    }
    const prefillMode = preferredVideoMediaPrefillMode(images.length, {
      supportsReferenceImages,
      supportsFirstFrameAlone: supportsFirstAlone,
      supportsFrames,
    });
    const applyFirstFrame = (list: UploadSlot[]) => {
      setInputMode('first-frame');
      setFirstFrame(list[0] || null);
      setLastFrame(null);
      setReferenceImages(list.length > 1 ? list.slice(1) : []);
    };
    const applyFrames = (list: UploadSlot[]) => {
      setInputMode('frames');
      setFirstFrame(list[0] || null);
      setLastFrame(list[1] || null);
      setReferenceImages(list.length > 2 ? list.slice(2) : []);
    };
    const applyReference = (list: UploadSlot[]) => {
      setInputMode('reference');
      // Keep the complete selection. Quantity limits are enforced before
      // submission, never by silently dropping the user's remaining images.
      setReferenceImages(list);
      setFirstFrame(null);
      setLastFrame(null);
    };

    if (prefillMode === 'reference') {
      applyReference(images);
    } else if (prefillMode === 'first-frame') {
      applyFirstFrame(images);
    } else if (prefillMode === 'frames') {
      applyFrames(images);
    } else {
      // Preserve the images so the user can switch models or remove them. Do
      // not clear them and then submit a misleading text-only request.
      setFirstFrame(null);
      setLastFrame(null);
      setReferenceImages(images);
      const fallbackMode = inputModeOptions.some((option) => option.value === 'reference') ? 'reference' : 'text';
      setInputMode(fallbackMode);
      onNotify('当前模型未明确声明可用的图片输入，素材已保留；请切换到支持参考图或首帧的模型后再生成。');
    }
    appliedMediaPrefillToken.current = mediaPrefillToken;
    onMediaPrefillConsumed?.();
  }, [inputModeOptions, mediaPrefill, mediaPrefillToken, modelLimits.maxReferenceImages, models.length, onMediaPrefillConsumed, onNotify, selectedModel, supportsFirstAlone, supportsFrames, supportsReferenceImages]);

  async function refreshTasks() {
    try {
      const response = await fetch('/api/video/tasks?limit=30', { cache: 'no-store' });
      const data = await response.json();
      if (response.ok && Array.isArray(data.tasks)) setTasks(data.tasks);
    } catch {}
  }

  useEffect(() => {
    void refreshTasks();
    const timer = window.setInterval(() => void refreshTasks(), 3500);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    if (!tasks.some((task) => ['pending', 'running'].includes(videoTaskStatus(task)))) return;
    const timer = window.setTimeout(() => void refreshTasks(), 2200);
    return () => window.clearTimeout(timer);
  }, [tasks]);

  useEffect(() => {
    setSelectedTaskId((current) => {
      if (current && tasks.some((task) => task.id === current)) return current;
      return tasks.find((task) => videoTaskStatus(task) === 'done' && videoTaskOutputUrl(task))?.id || tasks[0]?.id || null;
    });
  }, [tasks]);

  async function selectFile(key: string, onChange: (slot: UploadSlot | null) => void, kind: UploadSlot['kind']) {
    const input = inputRefs.current[key];
    if (!input?.files?.[0]) return;
    try {
      const file = input.files[0];
      if (usesCangyuan && kind === 'image' && cangyuanProfile) {
        const sizeError = cangyuanVideoImageSizeError(cangyuanProfile.publicModel, file.size);
        if (sizeError) {
          onNotify(`${file.name}：${sizeError}`);
          input.value = '';
          return;
        }
      }
      onChange({ name: file.name, url: await readFile(file), kind });
    } catch (error) { onNotify(error instanceof Error ? error.message : '读取文件失败'); }
    input.value = '';
  }

  async function addReferences(files: FileList | null) {
    if (!files?.length) return;
    const next = [...referenceImages];
    for (const file of Array.from(files).slice(0, Math.max(0, modelLimits.maxReferenceImages - next.length))) {
      if (!file.type.startsWith('image/')) continue;
      if (usesCangyuan && cangyuanProfile) {
        const sizeError = cangyuanVideoImageSizeError(cangyuanProfile.publicModel, file.size);
        if (sizeError) {
          onNotify(`${file.name}：${sizeError}`);
          continue;
        }
      }
      next.push({ name: file.name, url: await readFile(file), kind: 'image' });
    }
    setReferenceImages(next);
  }

  async function addAudios(files: FileList | null) {
    if (!files?.length) return;
    const next = [...audios];
    for (const file of Array.from(files).slice(0, Math.max(0, modelLimits.maxAudios - next.length))) {
      if (!file.type.startsWith('audio/')) continue;
      next.push({ name: file.name, url: await readFile(file), kind: 'audio' });
    }
    setAudios(next);
  }

  function reorderReferences(from: number, to: number) {
    setReferenceImages((old) => {
      if (from === to || from < 0 || to < 0 || from >= old.length || to >= old.length) return old;
      const next = [...old];
      const [moved] = next.splice(from, 1);
      next.splice(to, 0, moved);
      return next;
    });
  }

  function moveReference(index: number, direction: -1 | 1) {
    reorderReferences(index, index + direction);
  }

  function clearReferences() {
    setReferenceImages([]);
    setPrompt((value) => value.replace(/@[0-9]+\s*/g, '').replace(/[ \t]{2,}/g, ' '));
  }

  function clearSelectedMedia() {
    setFirstFrame(null);
    setLastFrame(null);
    setReferenceImages([]);
    setReferenceVideo(null);
    setReferenceVideos([]);
    setAudios([]);
    setCangyuanImageUrl('');
    setCangyuanVideoUrl('');
    setCangyuanAudioUrl('');
    setInputModeFallbackNotice('');
  }

  function addCangyuanUrl(kind: 'image' | 'video' | 'audio') {
    const value = (kind === 'image' ? cangyuanImageUrl : kind === 'video' ? cangyuanVideoUrl : cangyuanAudioUrl).trim();
    if (!isPublicHttpsUrl(value)) return onNotify('沧元算力参考素材必须使用公网 HTTPS URL；本地文件和内网地址不可用。');
    const supportsKind = kind === 'image' ? cangyuanProfile?.supportsReferenceImages : kind === 'video' ? cangyuanProfile?.supportsReferenceVideos : cangyuanProfile?.supportsReferenceAudios;
    if (!supportsKind) return onNotify(`当前沧元型号不支持参考${kind === 'image' ? '图片' : kind === 'video' ? '视频' : '音频'}。`);
    const count = kind === 'image' ? referenceImages.length : kind === 'video' ? referenceVideos.length : audios.length;
    const localLimit = kind === 'image' ? modelLimits.maxReferenceImages : kind === 'video' ? modelLimits.maxReferenceVideos : modelLimits.maxAudios;
    const providerLimit = kind === 'image' ? cangyuanProfile?.maxReferenceImages : kind === 'video' ? cangyuanProfile?.maxReferenceVideos : cangyuanProfile?.maxReferenceAudios;
    const category = kind === 'image' ? '图片' : kind === 'video' ? '视频' : '音频';
    if (providerLimit !== undefined && count >= providerLimit) return onNotify(`供应商文档说明当前型号最多接收 ${providerLimit} 个参考${category}。`);
    if (count >= localLimit) return onNotify(`已达到本站对当前型号设置的参考${category}安全上限（${localLimit} 个）。`);
    const totalCount = referenceImages.length + referenceVideos.length + audios.length;
    if (cangyuanProfile?.maxTotalInputs !== undefined && totalCount >= cangyuanProfile.maxTotalInputs) return onNotify(`当前型号最多接收 ${cangyuanProfile.maxTotalInputs} 项参考素材。`);
    if (kind === 'image') {
      setReferenceImages((old) => [...old, uploadSlot(value, `参考图 ${old.length + 1}`, 'image')]);
      setCangyuanImageUrl('');
    } else if (kind === 'video') {
      setReferenceVideos((old) => [...old, uploadSlot(value, `参考视频 ${old.length + 1}`, 'video')]);
      setCangyuanVideoUrl('');
    } else {
      setAudios((old) => [...old, uploadSlot(value, `参考音频 ${old.length + 1}`, 'audio')]);
      setCangyuanAudioUrl('');
    }
  }

  function hasDraft() {
    return hasVideoStudioDraftContent({
      prompt,
      modelId,
      operation,
      inputMode,
      seconds,
      ratio,
      resolution,
      agnesWidth,
      agnesHeight,
      agnesNumFrames,
      agnesFrameRate,
      seed: cangyuanSeed,
      generateAudio: cangyuanGenerateAudio,
      modelParameters,
      hasUnpersistedMedia: Boolean(firstFrame || lastFrame || referenceImages.length || referenceVideo || referenceVideos.length || audios.length || draftHadMedia),
    }, defaultModelId || 'auto');
  }

  function restoreTask(task: VideoTask, confirmed = false) {
    if (!task.input) return onNotify('这条任务没有保存完整参数，无法恢复');
    if (hasDraft() && !confirmed) {
      setRestoreCandidate(task);
      return;
    }

    const plan = buildVideoRestorePlan(task, models, providers, defaultModelId);
    setPrompt(plan.prompt);
    setPromptBeforeOptimization(null);
    setModelId(plan.modelId);
    setModelParameters(plan.modelParameters);
    setCangyuanGenerateAudio(plan.generateAudio ?? initialVideoGenerateAudio(plan.modelId, models, providers));
    setOperation(plan.operation);
    setInputMode(plan.inputMode);
    setSeconds(plan.seconds);
    setRatio(plan.ratio);
    setResolution(plan.resolution);
    setFirstFrame(plan.firstFrame);
    setLastFrame(plan.lastFrame);
    setReferenceImages(plan.referenceImages);
    setReferenceVideo(plan.referenceVideo);
    setReferenceVideos(plan.referenceVideos);
    setAudios(plan.audios);
    setCangyuanSeed(plan.seed);
    setAgnesWidth(plan.agnesWidth);
    setAgnesHeight(plan.agnesHeight);
    setAgnesNumFrames(plan.agnesNumFrames);
    setAgnesFrameRate(plan.agnesFrameRate);
    setDraftHadMedia(false);
    setDraftNoticeVisible(false);
    setPreviewImage(null);
    setTasks((current) => current.some((item) => item.id === task.id) ? current : [task, ...current].slice(0, 30));
    setSelectedTaskId(task.id);
    onNotify(plan.warnings.length ? `已恢复参数；${plan.warnings.join('；')}` : '已恢复这条任务的全部参数');
  }

  function confirmRestoreTask() {
    const task = restoreCandidate;
    setRestoreCandidate(null);
    if (task) restoreTask(task, true);
  }

  useEffect(() => {
    if (!taskPrefill) return;
    restoreTask(taskPrefill);
    onTaskPrefillConsumed?.();
  }, [taskPrefill]);

  useEffect(() => {
    const draft = explicitPrefillAtMount.current ? null : loadVideoStudioDraft();
    if (draft) {
      setPrompt(draft.prompt);
      setModelId(draft.modelId);
      const draftModel = models.find((item) => item.id === draft.modelId);
      const draftProvider = providers.find((item) => item.id === draftModel?.providerId);
      setModelParameters(usesCangyuanVideoProtocol(draftProvider) && draftModel
        ? cangyuanVideoParameterValues(draftModel.rawId, draft.modelParameters)
        : {});
      setCangyuanGenerateAudio(draft.generateAudio ?? initialVideoGenerateAudio(draft.modelId, models, providers));
      setOperation(draft.operation);
      setInputMode('text');
      setSeconds(draft.seconds);
      setRatio(draft.ratio);
      setResolution(draft.resolution);
      setAgnesWidth(draft.agnesWidth);
      setAgnesHeight(draft.agnesHeight);
      setAgnesNumFrames(draft.agnesNumFrames);
      setAgnesFrameRate(draft.agnesFrameRate);
      setCangyuanSeed(draft.seed === undefined ? '' : String(draft.seed));
      setDraftHadMedia(draft.hasUnpersistedMedia);
      setDraftNoticeVisible(draft.hasUnpersistedMedia);
    }
    setDraftReady(true);
  }, []);

  useEffect(() => {
    if (!draftReady) return;
    if (explicitPrefillAtMount.current && !draftInteractionStarted.current) return;
    const hasMedia = Boolean(firstFrame || lastFrame || referenceImages.length || referenceVideo || referenceVideos.length || audios.length);
    const hasMediaIntent = hasMedia || inputMode !== 'text' || draftHadMedia;
    const hasContent = Boolean(
      prompt.trim()
      || modelId !== (defaultModelId || 'auto')
      || operation !== 'generate'
      || inputMode !== 'text'
      || seconds !== 5
      || ratio !== '16:9'
      || resolution !== '720p'
      || agnesWidth !== 1152
      || agnesHeight !== 768
      || agnesNumFrames !== 81
      || agnesFrameRate !== 24
      || cangyuanSeed !== ''
      || !cangyuanGenerateAudio
      || Object.keys(modelParameters).length > 0
      || hasMediaIntent
      || draftHadMedia,
    );
    if (!hasContent) {
      clearVideoStudioDraft();
      setDraftStatus('idle');
      return;
    }

    const saved = saveVideoStudioDraft({
      prompt,
      modelId,
      operation,
      inputMode,
      seconds,
      ratio,
      resolution,
      agnesWidth,
      agnesHeight,
      agnesNumFrames,
      agnesFrameRate,
      seed: cangyuanSeed,
      generateAudio: cangyuanGenerateAudio,
      modelParameters,
      hasUnpersistedMedia: hasMediaIntent,
    });
    setDraftStatus(saved ? 'saved' : 'error');
  }, [draftReady, prompt, modelId, operation, inputMode, seconds, ratio, resolution, agnesWidth, agnesHeight, agnesNumFrames, agnesFrameRate, cangyuanSeed, cangyuanGenerateAudio, modelParameters, firstFrame, lastFrame, referenceImages, referenceVideo, referenceVideos, audios, draftHadMedia, defaultModelId]);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (submissionInProgress.current) return;
    if (cangyuanUploadInProgress) return onNotify('请等待参考素材上传完成后再生成。');
    if (!prompt.trim()) return onNotify('请先输入视频提示词');
    if (prompt.length > promptMaxLength) return onNotify(`当前型号的提示词最多 ${promptMaxLength} 个字符，请精简后再生成。`);
    if (!models.length) return onNotify('请先在模型库启用一个视频模型');
    if (usesCangyuan && (!cangyuanProfile || !cangyuanSpec)) return onNotify('该沧元视频型号缺少完整的官方参数说明，无法安全提交；请在模型列表中选择已核实的型号。');
    const hasSelectedMedia = Boolean(firstFrame || lastFrame || referenceImages.length || referenceVideo || referenceVideos.length || audios.length);
    if (inputMode === 'text' && hasSelectedMedia) return onNotify('已添加参考素材，但当前是文生视频模式；为避免素材被忽略，请切换到参考图、首帧或首尾帧模式。');
    if (inputMode === 'first-frame' && (lastFrame || referenceImages.length || referenceVideos.length || audios.length)) return onNotify('当前首帧模式无法完整使用已选素材，请切换到参考素材模式，或移除多余素材。');
    if (inputMode === 'frames' && (referenceImages.length || referenceVideos.length || audios.length)) return onNotify('当前首尾帧模式无法完整使用已选素材，请切换到参考素材模式，或移除多余素材。');
    if (inputMode === 'reference' && (firstFrame || lastFrame)) return onNotify('当前参考素材模式无法同时使用首帧/尾帧字段，请移除首尾帧或切换回对应模式。');
    if (!usesCangyuan) {
      if (inputMode === 'first-frame' && !supportsFirstAlone) return onNotify('当前模型未明确声明支持首帧输入，已阻止提交以避免按文生视频发送。');
      if (inputMode === 'frames' && !supportsFrames) return onNotify('当前模型未明确声明支持首尾帧输入，已阻止提交以避免丢失图片。');
      if (inputMode === 'reference' && referenceImages.length && !supportsReferenceImages) return onNotify('当前模型未明确声明支持参考图片，已阻止提交以避免按文生视频发送。');
      if (inputMode === 'reference' && referenceVideos.length && !can('video-reference')) return onNotify('当前模型未明确声明支持参考视频，已阻止提交以避免丢失视频素材。');
      if (audios.length && !supportsAudio) return onNotify('当前模型未明确声明支持参考音频，已阻止提交以避免丢失音频素材。');
    }
    if (inputMode === 'first-frame' && !firstFrame) return onNotify('请先添加首帧图片');
    if (inputMode === 'frames' && (!firstFrame || !lastFrame)) return onNotify(`${uses65535Policy ? '双参考图' : '首尾帧'}模式请先添加首帧和尾帧图片`);
    if (inputMode === 'reference' && !referenceImages.length && !referenceVideos.length && !referenceVideo && !audios.length) return onNotify('参考素材模式请先添加图片、视频或音频素材');
    if (inputMode === 'reference' && referenceImages.length > modelLimits.maxReferenceImages) return onNotify(`当前模型最多接收 ${modelLimits.maxReferenceImages} 张参考图`);
    if ((inputMode === 'reference' || !usesCangyuan) && audios.length > modelLimits.maxAudios) return onNotify(`当前模型最多接收 ${modelLimits.maxAudios} 段音频`);
    if (usesAgnesV20 && (!Number.isInteger(agnesNumFrames) || agnesNumFrames < 1 || agnesNumFrames > 441 || (agnesNumFrames - 1) % 8 !== 0)) return onNotify('Agnes V2.0 帧数必须不超过 441 且满足 8n + 1');
    if (usesAgnesV20 && (!Number.isInteger(agnesWidth) || !Number.isInteger(agnesHeight) || agnesWidth < 64 || agnesHeight < 64 || agnesWidth > 3840 || agnesHeight > 3840 || agnesWidth % 64 !== 0 || agnesHeight % 64 !== 0)) return onNotify('Agnes V2.0 宽度和高度必须是 64 的倍数，范围为 64–3840');
    if (usesAgnesV20 && (!Number.isInteger(agnesFrameRate) || agnesFrameRate < 1 || agnesFrameRate > 60)) return onNotify('Agnes V2.0 帧率必须在 1–60 之间');
    if (uses65535Policy && audios.length && !can('video-audio')) return onNotify('当前 65535 视频模型未声明音频输入，已自动阻止提交；移除音频即可继续生成。');
    if (usesCangyuan && !cangyuanProfile && inputMode !== 'text') return onNotify('该沧元型号尚未核实参考素材能力，请改用文生视频。');
    if (usesCangyuan && cangyuanProfile) {
      const localImages = [
        ...(['first-frame', 'frames'].includes(inputMode) ? [firstFrame?.url] : []),
        ...(inputMode === 'frames' ? [lastFrame?.url] : []),
        ...(inputMode === 'reference' ? referenceImages.map((item) => item.url) : []),
      ]
        .filter((value): value is string => Boolean(value));
      for (const value of localImages) {
        const byteLength = cangyuanVideoImageDataUrlBytes(value);
        if (byteLength === null) continue;
        const sizeError = cangyuanVideoImageSizeError(cangyuanProfile.publicModel, byteLength);
        if (sizeError) return onNotify(sizeError);
      }
      if (cangyuanProfile.supportsDuration && !durationOptions.some((option) => option.value === seconds)) return onNotify(`请选择当前清晰度支持的时长（${cangyuanProfile.minSeconds}–${cangyuanProfile.maxSeconds} 秒）。`);
      if (cangyuanProfile.supportsAspectRatio && !ratio.trim()) return onNotify('画面比例不能为空。');
      if (cangyuanProfile.supportsResolution && !resolution.trim()) return onNotify('画面清晰度不能为空。');
      if (cangyuanProfile.supportsSeed && cangyuanSeed.trim()) {
        const seed = Number(cangyuanSeed);
        if (!Number.isSafeInteger(seed)) return onNotify('随机种子必须是安全整数。');
        if (cangyuanProfile.seedMin !== undefined && seed < cangyuanProfile.seedMin) return onNotify(`随机种子不能小于 ${cangyuanProfile.seedMin}。`);
        if (cangyuanProfile.seedMax !== undefined && seed > cangyuanProfile.seedMax) return onNotify(`随机种子不能大于 ${cangyuanProfile.seedMax}。`);
      }
      if (inputMode === 'first-frame') {
        if (!cangyuanProfile.supportsFirstFrame || !supportsFirstAlone) return onNotify('当前沧元型号不支持单独使用首帧。');
        if (!firstFrame) return onNotify('请上传首帧图片。');
        if (!isPublicHttpsUrl(firstFrame.url)) return onNotify('首帧图片必须使用公网 HTTPS URL。');
      }
      if (inputMode === 'frames') {
        if (!supportsFrames) return onNotify('当前沧元型号不支持首尾帧输入。');
        if (!firstFrame || !lastFrame) return onNotify('沧元算力首帧和尾帧必须成对提供。');
        if (![firstFrame.url, lastFrame.url].every(isPublicHttpsUrl)) return onNotify('首帧和尾帧必须使用公网 HTTPS URL。');
      }
      if (inputMode === 'reference') {
        if (!referenceImages.length && !referenceVideos.length && !audios.length) return onNotify('请至少添加一项参考素材。');
        if (referenceImages.length > modelLimits.maxReferenceImages || referenceVideos.length > modelLimits.maxReferenceVideos || audios.length > modelLimits.maxAudios) return onNotify('参考素材数量超过本站对当前型号设置的安全上限。');
        if (cangyuanProfile.maxReferenceImages !== undefined && referenceImages.length > cangyuanProfile.maxReferenceImages || cangyuanProfile.maxReferenceVideos !== undefined && referenceVideos.length > cangyuanProfile.maxReferenceVideos || cangyuanProfile.maxReferenceAudios !== undefined && audios.length > cangyuanProfile.maxReferenceAudios) return onNotify('参考素材数量超过当前型号的供应商文档上限。');
        if (cangyuanProfile.maxTotalInputs !== undefined && referenceImages.length + referenceVideos.length + audios.length > cangyuanProfile.maxTotalInputs) return onNotify(`参考素材总数不能超过 ${cangyuanProfile.maxTotalInputs} 项。`);
        if (referenceImages.length && !cangyuanProfile.supportsReferenceImages || referenceVideos.length && !cangyuanProfile.supportsReferenceVideos || audios.length && !cangyuanProfile.supportsReferenceAudios) return onNotify('当前沧元型号不支持已添加的某类参考素材。');
        if (cangyuanProfile.requiresImageWithVideoOrAudio && (referenceVideos.length || audios.length) && !referenceImages.length) return onNotify('当前型号使用参考视频或音频时，必须至少再提供一张参考图。');
        if (![...referenceImages, ...referenceVideos, ...audios].every((item) => isPublicHttpsUrl(item.url))) return onNotify('参考图片、视频和音频必须使用公网 HTTPS URL。');
      }
      if (inputMode === 'text' && (cangyuanProfile.allowsNoReferences === false || cangyuanProfile.requiresReferenceImage)) return onNotify('当前型号必须提供参考素材，请先选择合适的输入方式并上传素材。');
    }
    const naturalReferenceReplacement = replaceNaturalReferenceLabels(prompt, referenceCandidates);
    const referenceSelection = selectCreativeReferences(naturalReferenceReplacement.value, referenceCandidates);
    if (referenceSelection.invalidNumbers.length) return onNotify(`提示词中的引用编号无效：${referenceSelection.invalidNumbers.map((number) => `@${number}`).join('、')}`);
    const selectedReferences = referenceSelection.references;
    const usesSelectedReferences = (id?: string) => !referenceSelection.hasMentions || Boolean(id && selectedReferences.some((reference) => reference.id === id));
    const selectedFirstFrame = firstFrame && (usesCangyuan || usesSelectedReferences(firstFrame.id)) ? firstFrame : null;
    const selectedLastFrame = lastFrame && (usesCangyuan || usesSelectedReferences(lastFrame.id)) ? lastFrame : null;
    const selectedReferenceImages = referenceImages.filter((item) => usesSelectedReferences(item.id));
    const selectedReferenceVideos = referenceCandidates.filter((reference) => reference.kind === 'video'
      && (!referenceSelection.hasMentions || selectedReferences.some((item) => item.id === reference.id))
      && (!usesCangyuan || referenceVideos.some((item) => item.id === reference.id)));
    const submittedPrompt = naturalReferenceReplacement.value;
    submissionInProgress.current = true;
    setBusy(true);
    try {
      const inheritsVideoSettings = operation !== 'generate' && (modelLimits.inheritVideoSettingsFor?.includes(operation) || false);
      const omitsAspectRatio = modelLimits.aspectRatioSource === 'first-reference'
        || inheritsVideoSettings
        || (operation !== 'generate' && (modelLimits.omitAspectRatioResolutionFor?.includes(operation) || false));
      const omitsResolution = inheritsVideoSettings || (operation !== 'generate' && (modelLimits.omitAspectRatioResolutionFor?.includes(operation) || false));
      const input: VideoGenerationInput = {
        prompt: submittedPrompt,
        operation,
        ...(!usesAgnesV20 && (!usesCangyuan || cangyuanProfile?.supportsDuration) && !inheritsVideoSettings ? { seconds } : {}),
        ...(!usesAgnesV20 && (!usesCangyuan || cangyuanProfile?.supportsAspectRatio) && !omitsAspectRatio ? { aspectRatio: ratio } : {}),
        ...(!usesAgnesV20 && (!usesCangyuan || cangyuanProfile?.supportsResolution) && !omitsResolution ? { resolution } : {}),
        firstFrame: (inputMode === 'first-frame' || inputMode === 'frames') ? selectedFirstFrame?.url : undefined,
        lastFrame: inputMode === 'frames' ? selectedLastFrame?.url : undefined,
        referenceImages: inputMode === 'reference' ? selectedReferenceImages.map((item) => item.url).filter((value): value is string => Boolean(value)) : [],
        referenceVideos: (inputMode === 'reference' || operation !== 'generate') ? selectedReferenceVideos.map((item) => item.url).filter((value): value is string => Boolean(value)) : [],
        referenceVideo: usesCangyuan ? undefined : usesAgnes
          ? (!usesAgnesV20 && !usesAgnesFlash && inputMode === 'reference' ? selectedReferenceVideos[0]?.url : undefined)
          : (inputMode === 'reference' || operation !== 'generate') ? selectedReferenceVideos[0]?.url || (!referenceSelection.hasMentions ? referenceVideo?.url : undefined) : undefined,
        audios: usesCangyuan ? (inputMode === 'reference' ? audios.map((item) => item.url) : []) : usesAgnes ? (usesAgnes25 && inputMode === 'reference' ? audios.map((item) => item.url) : []) : audios.map((item) => item.url),
        audio: usesCangyuan ? undefined : usesAgnes ? (usesAgnes25 && inputMode === 'reference' ? audios[0]?.url : undefined) : audios[0]?.url,
        ...(usesCangyuan && cangyuanProfile ? {
          ...(cangyuanProfile.supportsSeed && cangyuanSeed.trim() ? { seed: Number(cangyuanSeed) } : {}),
          ...(cangyuanProfile.supportsGenerateAudio ? { generateAudio: cangyuanGenerateAudio } : {}),
          ...(Object.keys(modelParameters).length ? { modelParameters } : {}),
        } : {}),
        ...(usesAgnes && !usesAgnesV20 ? { videoMode: inputMode === 'text' ? 'text' as const : inputMode === 'reference' ? 'reference' as const : 'keyframe' as const } : {}),
        ...(usesAgnesV20 ? { width: agnesWidth, height: agnesHeight, numFrames: agnesNumFrames, frameRate: agnesFrameRate } : {}),
        ...(usesAgnes25 ? { videoSize: resolution.toUpperCase() as '720P' | '960P' | '2K' } : {}),
      };
      const [compressedFirstFrame, compressedLastFrame, compressedReferences] = await Promise.all([
        input.firstFrame ? compressVideoImageDataUrl(input.firstFrame) : null,
        input.lastFrame ? compressVideoImageDataUrl(input.lastFrame) : null,
        Promise.all((input.referenceImages || []).map((value) => compressVideoImageDataUrl(value))),
      ]);
      const compressedInput: VideoGenerationInput = {
        ...input,
        firstFrame: compressedFirstFrame?.value,
        lastFrame: compressedLastFrame?.value,
        referenceImages: compressedReferences.map((result) => result.value),
      };
      const hasLocalRelayImage = usesMediaRelay && [compressedInput.firstFrame, compressedInput.lastFrame, ...(compressedInput.referenceImages || [])]
        .some((value) => Boolean(value && (/^data:image\//i.test(value) || /^\/(?:api\/)?storage\//i.test(value))));
      const compressionResults = [compressedFirstFrame, compressedLastFrame, ...compressedReferences].filter((result): result is NonNullable<typeof result> => Boolean(result));
      const compressedCount = compressionResults.filter((result) => result.changed).length;
      if (compressedCount) onNotify(`已自动压缩 ${compressedCount} 张视频参考图，保留原图比例后提交`);
      if (hasLocalRelayImage) onNotify('正在安全准备本地图片，完成后会自动清理临时副本…');
      if (nativeTask) {
        const localMedia = [compressedInput.firstFrame, compressedInput.lastFrame, ...(compressedInput.referenceImages || []), ...(compressedInput.referenceVideos || []), compressedInput.referenceVideo, ...(compressedInput.audios || [])].filter((value): value is string => Boolean(value));
        const inlineBytes = localMedia.reduce((total, value) => total + dataUriBytes(value), 0);
        if (inlineBytes > MAX_65535_INLINE_BYTES) throw new Error(`${uses65535Policy ? '65535 原生接口' : '当前原生异步接口'}的本地素材请求不能超过 64 MiB（当前约 ${formatBytes(inlineBytes)}）。请换用更小的视频/图片；已阻止提交，不会扣费。`);
      }
      const response = await fetch('/api/video/generate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Idempotency-Key': createClientUuid() },
        body: JSON.stringify({ model: modelId, ...compressedInput }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok && !data.task) throw new Error(data.error || '提交视频任务失败');
      if (data.task) {
        setTasks((old) => [data.task, ...old.filter((task) => task.id !== data.task.id)]);
        setSelectedTaskId(data.task.id);
      }
      onNotify('视频任务已提交，完成后会自动保存到本地');
    } catch (error) { onNotify(error instanceof Error ? error.message : '视频生成失败'); }
    finally { submissionInProgress.current = false; setBusy(false); }
  }

  const selectedTask = useMemo(() => tasks.find((task) => task.id === selectedTaskId) || null, [selectedTaskId, tasks]);
  const previewTask = selectedTask && videoTaskStatus(selectedTask) === 'done' && videoTaskOutputUrl(selectedTask) ? selectedTask : null;
  const selectedTaskError = videoTaskErrorPresentation(selectedTask?.error, {
    hasRemoteOutput: Boolean(selectedTask?.remoteVideoUrls?.length),
    isTracking: Boolean(selectedTask && ['pending', 'running'].includes(videoTaskStatus(selectedTask))),
  });
  const taskDetailError = videoTaskErrorPresentation(taskDetail?.error, {
    localArchiveFailed: Boolean(taskDetail && videoTaskStatus(taskDetail) === 'done'),
    isTracking: Boolean(taskDetail && ['pending', 'running'].includes(videoTaskStatus(taskDetail))),
  });

  async function saveTaskLocally(task: VideoTask) {
    try {
      const response = await fetch(`/api/video/tasks/${task.id}`, { method: 'POST' });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) onNotify(data.error || '再次保存失败');
      else { onNotify('已再次保存视频'); void refreshTasks(); }
    } catch (error) { onNotify(error instanceof Error ? error.message : '再次保存失败'); }
  }

  const hero = <div className="video-studio-hero">
    <div className="video-hero-copy">
      <h1>视频工作台</h1>
      <p>支持 65535、OpenAI 兼容接口和即梦 CLI。完成后自动下载到本地。</p>
    </div>
  </div>;

  return <section className="video-studio-page">
    {!models.length ? <>
      {hero}
      <div className="video-empty-state">
        <WorkspaceEmptyArt kind="video" /><h2>还没有可用的视频模型</h2>
        <p>在模型库中勾选要使用的视频模型。</p>
        <button className="video-primary-button" type="button" onClick={onOpenModels}>去模型库选择</button>
      </div>
    </> : <>
      <div className="video-mobile-tabs" role="tablist" aria-label="视频工作台视图">
        {([['compose', '创建'], ['preview', '预览'], ['tasks', '任务']] as const).map(([panel, label]) => <button key={panel} type="button" role="tab" aria-selected={mobilePanel === panel} className={mobilePanel === panel ? 'active' : ''} onClick={() => setMobilePanel(panel)}>{label}{panel === 'tasks' && tasks.length > 0 ? <small>{tasks.length}</small> : null}</button>)}
      </div>
      <div className="video-studio-grid">
      <div className={`video-compose-column ${mobilePanel === 'compose' ? 'is-active' : ''}`}>
        <div className="video-compose-context">
          {hero}
          {jimengProvider && <JimengAccountSummary account={jimengAccount} checkedAt={jimengAccountCheckedAt} error={jimengAccountError} loading={jimengAccountBusy} onRefresh={() => void refreshJimengAccount()} />}
        </div>
         <form className="video-compose-card" onSubmit={submit} onPointerDownCapture={() => { draftInteractionStarted.current = true; }} onKeyDownCapture={() => { draftInteractionStarted.current = true; }} onChangeCapture={() => { draftInteractionStarted.current = true; }}>
        <div className="video-compose-scroll">
           <div className="video-card-heading"><div><span>创作参数</span><small>先写画面，再补充镜头输入</small></div><span className={`video-live-pill ${usesAgnes && !selectedProvider?.credentialVerifiedAt ? 'needs-verification' : ''}`}>{usesAgnes ? selectedProvider?.credentialVerifiedAt ? 'Agnes Key 已验证' : 'Agnes Key 待验证' : '已连接'}</span></div>
          <div className="video-field video-prompt-field"><div className="video-prompt-heading"><span>提示词</span><div className="video-prompt-heading-actions">{prompt && <button type="button" className="video-prompt-optimize" title={agentAvailable ? '使用 AI 优化提示词' : '请先在模型库启用对话模型'} aria-label="AI 优化提示词" aria-busy={promptOptimizing} disabled={!agentAvailable || promptOptimizing} onClick={() => void optimizePrompt()}><span aria-hidden="true"><WorkspaceIcon name="agent" size={16} /></span><span>{promptOptimizing ? '优化中…' : 'AI 优化'}</span></button>}{promptBeforeOptimization !== null && <button type="button" className="video-prompt-undo" title="撤销 AI 优化" aria-label="撤销 AI 优化" disabled={promptOptimizing} onClick={undoPromptOptimization}><span aria-hidden="true"><WorkspaceIcon name="undo" size={16} /></span><span>撤销</span></button>}<button type="button" className="video-prompt-expand" title="放大编辑提示词" aria-label="放大编辑提示词" aria-expanded={promptExpanded} onClick={() => setPromptExpanded(true)}><span aria-hidden="true"><WorkspaceIcon name="full" size={16} /></span><span>放大编辑</span></button>{prompt && <button type="button" className="video-prompt-clear" title="一键清空提示词" aria-label="一键清空提示词" onClick={() => { setPrompt(''); setPromptBeforeOptimization(null); window.setTimeout(() => promptRef.current?.focus(), 0); }}>清空文本</button>}</div></div><ReferenceMentionEditor
            ref={promptRef}
            value={prompt}
            references={supportsReferenceMentions ? referenceCandidates : []}
            className="video-prompt-mention-editor"
            menuClassName="video-reference-mention-menu"
            ariaLabel="视频提示词"
            readOnly={promptExpanded}
            placeholder={usesJimengCli ? '描述主体、动作、镜头运动、光线和风格… 参考图会直接提交给即梦 CLI' : '描述主体、动作、镜头运动、光线和风格… 输入 @ 可引用图片、视频或文本'}
            onChange={(value) => { setPrompt(value.slice(0, promptMaxLength)); setPromptBeforeOptimization(null); }}
            transformPastedText={(value) => replaceNaturalReferenceLabels(value, referenceCandidates).value}
          /><div className="video-prompt-meta"><small>{prompt.length}/{promptMaxLength}</small><small className="video-draft-status" data-state={draftStatus} role="status" aria-live="polite">{!draftReady ? '正在检查草稿…' : draftStatus === 'saved' ? '已自动保存' : draftStatus === 'error' ? '保存失败，请保持当前页面' : '自动保存至本会话'}</small></div></div>
          {draftNoticeVisible && <div className="video-draft-notice" role="status"><span>已恢复提示词和参数；上次的图片、视频或音频附件未保存，请按需重新添加。</span><button type="button" onClick={() => { setDraftHadMedia(false); setDraftNoticeVisible(false); }}>知道了</button></div>}
          <div className={`video-creation-selects ${showOperationField ? '' : 'without-operation'}`}>
            <label className="video-field video-model-field">
              <span>视频模型</span>
              <ModelPicker
                models={videoPickerModels}
                value={modelId}
                onChange={handleVideoModelChange}
                capability="video-generate"
                defaultProviderId={defaultProvider?.id}
                defaultProviderName={defaultProvider?.name}
                defaultModelId={defaultModelId}
                placeholder="选择视频模型"
              />
            </label>
            {showOperationField && <label className="video-field"><span>操作类型</span><SelectMenu value={operation} onChange={setOperation} options={operationOptions} ariaLabel="操作类型" /></label>}
          {inputModeOptions.length > 1 && <label className="video-field video-input-mode-field"><span>生成方式</span><SelectMenu value={inputMode} onChange={(value) => {
            setInputMode(value);
            setInputModeFallbackNotice('');
            // Changing the mode must not delete already selected media. The
            // submit guard explains incompatible combinations instead of
            // silently turning an image/video request into text generation.
          }} options={inputModeOptions.map((option) => ({ ...option, label: option.value === 'text' ? '文生视频' : option.value === 'first-frame' ? (usesCangyuan ? '首帧' : '图生视频 · 首帧') : option.value === 'frames' ? (uses65535Policy ? '图生视频 · 双参考图' : '图生视频 · 首尾帧') : usesCangyuan ? '参考素材' : '参考图生视频' }))} ariaLabel="生成方式" /></label>}
          </div>
          {inputModeFallbackNotice && <div className="video-model-notice warning" role="status">
            <strong>输入方式已调整</strong>
            <span>{inputModeFallbackNotice}</span>
            {hasSelectedVideoMedia && <div className="video-media-relay-actions"><button type="button" onClick={clearSelectedMedia}>清除已保留素材</button></div>}
          </div>}
          <section className="video-parameter-settings" aria-label="视频生成设置">
          {!usesAgnesV20 && !usesCangyuan && <div className="video-option-segment"><span>{usesJimengMultiframe ? '转场参数' : '基础参数'}</span><div><label>{modelLimits.durationScope === 'per-transition' ? '每段转场时长' : modelLimits.durationScope === 'total' ? '总时长' : '时长'}<SelectMenu value={seconds} onChange={setSeconds} options={durationOptions} ariaLabel={modelLimits.durationScope === 'per-transition' ? '每段转场时长' : '视频时长'} /></label><label>比例<SelectMenu value={modelLimits.aspectRatioSource === 'first-reference' ? 'auto' : ratio} onChange={setRatio} disabled={modelLimits.aspectRatioSource === 'first-reference'} options={ratioOptions} ariaLabel="视频比例" /></label><label>分辨率<SelectMenu value={resolution} onChange={setResolution} options={resolutionOptions} ariaLabel="视频分辨率" /></label></div></div>}
          {usesCangyuan && cangyuanProfile && <div className="video-option-segment cangyuan-video-parameters"><span>基础设置</span><div>
            {cangyuanProfile.supportsDuration && <label>时长<VideoDurationField value={seconds} onChange={setSeconds} values={durationOptions.map((option) => option.value)} ariaLabel="视频时长" /></label>}
            {cangyuanProfile.supportsAspectRatio && <label>画面比例{cangyuanAspectOptions.length
              ? <SelectMenu value={ratio} options={cangyuanAspectOptions.map((value) => ({ value, label: cangyuanVideoParameterValueLabel('aspect_ratio', value) }))} ariaLabel="视频比例" onChange={setRatio} />
              : <EditableSuggestionField value={ratio} options={cangyuanProfile.suggestedAspectRatios} optionLabel={(value) => cangyuanVideoParameterValueLabel('aspect_ratio', value)} ariaLabel="视频比例" placeholder="例如 16:9" onChange={setRatio} />}</label>}
            {cangyuanProfile.supportsResolution && <label>画面清晰度{cangyuanProfile.allowedResolutions?.length
              ? <SelectMenu value={cangyuanResolutionValue} options={cangyuanResolutions.map((value) => ({ value, label: cangyuanVideoParameterValueLabel('resolution', value) }))} ariaLabel="视频分辨率" onChange={setResolution} />
              : <EditableSuggestionField value={cangyuanResolutionValue} options={cangyuanResolutions} optionLabel={(value) => cangyuanVideoParameterValueLabel('resolution', value)} ariaLabel="视频分辨率" placeholder="例如 720p" onChange={setResolution} />}</label>}
            {cangyuanProfile.supportsSeed && <label>随机种子（可选）<input aria-label="视频随机种子" type="number" min={cangyuanProfile.seedMin} max={cangyuanProfile.seedMax} step={1} value={cangyuanSeed} onChange={(event) => setCangyuanSeed(event.target.value)} placeholder="留空使用随机种子" /></label>}
            {cangyuanProfile.supportsGenerateAudio && <label className="video-cangyuan-audio-field"><span>生成原生音频</span><input aria-label="生成原生音频" type="checkbox" checked={cangyuanGenerateAudio} onChange={(event) => setCangyuanGenerateAudio(event.target.checked)} /></label>}
          </div></div>}
          {cangyuanSpec && <CangyuanVideoModelParameters spec={cangyuanSpec} values={modelParameters} onChange={setModelParameters} />}
         {usesAgnesV20 && <div className="video-option-segment video-v20-parameter-panel">
          <div className="video-v20-heading"><span>V2.0 专属参数</span><small>旧版接口用帧数控制时长，不能直接填写秒数。</small></div>
          <div className="video-v20-preset-group">
           <span>快速选时长</span>
           <div className="video-v20-preset-list" role="group" aria-label="Agnes V2.0 时长预设">
            {AGNES_V20_DURATION_PRESETS.map((preset) => <button key={preset.frames} type="button" className={selectedAgnesV20Duration?.frames === preset.frames ? 'selected' : ''} onClick={() => applyAgnesV20Duration(preset)}><b>{preset.label}</b><small>{preset.frames} 帧 / {preset.frameRate} FPS</small></button>)}
           </div>
          </div>
          <div className="video-v20-preset-group">
           <span>快速选画幅</span>
           <div className="video-v20-preset-list" role="group" aria-label="Agnes V2.0 画幅预设">
            {AGNES_V20_DIMENSION_PRESETS.map((preset) => <button key={preset.label} type="button" className={selectedAgnesV20Dimensions?.width === preset.width && selectedAgnesV20Dimensions?.height === preset.height ? 'selected' : ''} onClick={() => applyAgnesV20Dimensions(preset)}><b>{preset.label}</b><small>{preset.width} × {preset.height}</small></button>)}
           </div>
          </div>
          <div className="video-v20-advanced-label"><span>高级自定义</span><small>宽高须为 64 的倍数；帧数须满足 8n + 1。</small></div>
          <div className="video-v20-advanced-fields">
           <label>宽度（px）<input aria-label="宽度" type="number" min={64} max={3840} step={64} value={agnesWidth} onChange={(event) => setAgnesWidth(Math.max(64, Math.min(3840, Math.round((Number(event.target.value) || 64) / 64) * 64)))} /></label>
           <label>高度（px）<input aria-label="高度" type="number" min={64} max={3840} step={64} value={agnesHeight} onChange={(event) => setAgnesHeight(Math.max(64, Math.min(3840, Math.round((Number(event.target.value) || 64) / 64) * 64)))} /></label>
           <label>帧数（8n+1）<input aria-label="帧数" type="number" min={1} max={441} step={8} value={agnesNumFrames} onChange={(event) => setAgnesNumFrames(Math.max(1, Math.min(441, Math.round((Number(event.target.value) || 1) / 8) * 8 + 1)))} /></label>
           <label>帧率（FPS）<input aria-label="帧率" type="number" min={1} max={60} step={1} value={agnesFrameRate} onChange={(event) => setAgnesFrameRate(Math.max(1, Math.min(60, Number(event.target.value) || 1)))} /></label>
          </div>
          <small className="video-model-parameter-help">预计时长约 {((Math.max(1, agnesNumFrames)) / Math.max(1, agnesFrameRate)).toFixed(1)} 秒（按官方 num_frames ÷ frame_rate 估算）</small>
         </div>}
          {usesCangyuan && <div className={`video-model-notice${cangyuanProfile && cangyuanSpec ? '' : ' warning'}`}><strong>{cangyuanProfile && cangyuanSpec ? '使用说明' : '型号暂不可用'}</strong><span>{cangyuanProfile && cangyuanSpec ? `${modelLimits.notes.join('；')}。上传文件大小和未公开数量的安全上限属于本站中转设置。` : '该型号缺少完整的官方参数说明，已从可选模型中隐藏并禁止提交。请选择已核实的沧元视频型号。'}</span></div>}
         {modelLimits.notes.length > 0 && !usesCangyuan && <div className="video-model-notice"><strong>当前模型限制</strong><span>{modelLimits.notes.join(' · ')}{usesAgnes25 && inputMode === 'reference' ? ' · 提示词中的素材请使用 <Picture N>、<Audio N>、<Video N>' : ''}</span></div>}
         {usesMediaRelay && inputMode !== 'text' && <div className={`video-model-notice video-media-relay-notice ${mediaStatus?.mode === 'unavailable' ? 'warning' : ''}`}>
           <div><strong>{mediaStatus?.mode === 'relay' ? '本地图片会自动安全处理' : mediaStatus?.mode === 'self-hosted' ? '本地图片已配置安全访问' : mediaStatus?.relayConfigured ? '自动图片中转暂不可达' : '正在检查图片处理服务'}</strong>
           <span>{mediaStatus?.mode === 'relay' ? '上传图片只会短暂保存，约 30 分钟后自动失效；公网图片不会重复上传。' : mediaStatus?.mode === 'self-hosted' ? '当前使用已配置的自托管媒体地址，提交前会自动生成临时访问链接。' : mediaStatus?.relayConfigured ? '后台正在重建临时通道，恢复后无需重启；也可以点击重新检查。' : '普通用户无需配置地址；如果检查失败，请稍后点击重试，或联系管理员。'}</span></div>
          <div className="video-media-relay-actions"><button type="button" onClick={() => void refreshMediaStatus()} disabled={mediaStatusBusy}>{mediaStatusBusy ? '检查中…' : '重新检查'}</button>{mediaStatus?.mode === 'unavailable' && onOpenProviders && <button type="button" onClick={onOpenProviders}>高级设置</button>}</div>
         </div>}
        {nativeTask && <div className="video-model-notice"><strong>{uses65535Policy ? '本地素材已自动处理' : '原生任务素材处理'}</strong><span>{uses65535Policy ? '65535 仅接受 first_frame 或 reference；首尾帧会按两张参考图提交。本地视频在 64 MiB 内会自动直传，超过限制时会在提交前拦截，不会扣费。' : '本地素材会按当前原生异步接口的要求处理；超出接口安全上限时会在提交前拦截，不会扣费。'}</span></div>}
        {operation !== 'generate' && modelLimits.inheritVideoSettingsFor?.includes(operation) && <div className="video-model-notice warning"><strong>参数沿用原视频</strong><span>当前操作不会使用自定义时长、比例和分辨率，输出将继承输入视频设置。</span></div>}
        {operation !== 'generate' && !modelLimits.inheritVideoSettingsFor?.includes(operation) && modelLimits.omitAspectRatioResolutionFor?.includes(operation) && <div className="video-model-notice warning"><strong>比例与分辨率沿用原视频</strong><span>当前续写操作不提交自定义比例和分辨率，仅使用续写时长。</span></div>}
          </section>
        <div className="video-input-heading"><span>画面与素材</span><small>模型不支持的输入会自动收起</small></div>
          <div className="video-upload-grid">
          {usesCangyuan && cangyuanProfile && inputMode === 'first-frame' && <div className="video-cangyuan-frames">
            <CangyuanMediaUploadField fieldId="cangyuan-first-frame" kind="image" label="首帧图片" value={firstFrame?.url || ''} onChange={(url) => setFirstFrame(url ? { id: 'cangyuan-first-frame', name: '首帧', url, kind: 'image' } : null)} onUploadingChange={handleCangyuanUploadingChange} maxFileBytes={cangyuanProfile.maxReferenceImageFileBytes} note={`${cangyuanProfile.maxReferenceImageFileBytes ? `当前型号单张图片上限 ${cangyuanFileLimit(cangyuanProfile.maxReferenceImageFileBytes)}；` : ''}单独使用首帧的规则依当前型号文档。`} />
          </div>}
          {usesCangyuan && cangyuanProfile && inputMode === 'frames' && <div className="video-cangyuan-frames">
            <CangyuanMediaUploadField fieldId="cangyuan-first-frame" kind="image" label="首帧图片" value={firstFrame?.url || ''} onChange={(url) => setFirstFrame(url ? { id: 'cangyuan-first-frame', name: '首帧', url, kind: 'image' } : null)} onUploadingChange={handleCangyuanUploadingChange} maxFileBytes={cangyuanProfile.maxReferenceImageFileBytes} note={`${cangyuanProfile.maxReferenceImageFileBytes ? `当前型号单张图片上限 ${cangyuanFileLimit(cangyuanProfile.maxReferenceImageFileBytes)}；` : ''}首尾帧需成对提交。`} />
            <CangyuanMediaUploadField fieldId="cangyuan-last-frame" kind="image" label="尾帧图片" value={lastFrame?.url || ''} onChange={(url) => setLastFrame(url ? { id: 'cangyuan-last-frame', name: '尾帧', url, kind: 'image' } : null)} onUploadingChange={handleCangyuanUploadingChange} maxFileBytes={cangyuanProfile.maxReferenceImageFileBytes} note={`${cangyuanProfile.maxReferenceImageFileBytes ? `当前型号单张图片上限 ${cangyuanFileLimit(cangyuanProfile.maxReferenceImageFileBytes)}；` : ''}首尾帧需成对提交。`} />
          </div>}
          {!usesCangyuan && (inputMode === 'first-frame' || inputMode === 'frames') && <UploadSlot label="首帧" value={firstFrame} onClick={() => inputRefs.current.first?.click()} onRemove={() => setFirstFrame(null)} onPreview={setPreviewImage} inputRef={(node) => { inputRefs.current.first = node; }} accept="image/*" onChange={() => void selectFile('first', setFirstFrame, 'image')} />}
          {!usesCangyuan && inputMode === 'frames' && <UploadSlot label="尾帧" value={lastFrame} onClick={() => inputRefs.current.last?.click()} onRemove={() => setLastFrame(null)} onPreview={setPreviewImage} inputRef={(node) => { inputRefs.current.last = node; }} accept="image/*" onChange={() => void selectFile('last', setLastFrame, 'image')} />}
          {!usesCangyuan && inputMode === 'reference' && <ReferenceImageTray items={referenceImages} maxItems={modelLimits.maxReferenceImages} onAdd={addReferences} onRemove={(index) => setReferenceImages((old) => old.filter((_, itemIndex) => itemIndex !== index))} onClear={clearReferences} onMove={moveReference} onReorder={reorderReferences} onPreview={setPreviewImage} inputRef={(node) => { inputRefs.current.refs = node; }} />}
          {usesCangyuan && cangyuanProfile && inputMode === 'reference' && <div className="video-cangyuan-reference-fields">
            {supportsReferenceImages && <>
              <div className="video-cangyuan-upload-row">
                <CangyuanMediaUploadField fieldId="cangyuan-reference-image" kind="image" label="参考图片" value={cangyuanImageUrl} onChange={setCangyuanImageUrl} onUploadingChange={handleCangyuanUploadingChange} maxFileBytes={cangyuanProfile.maxReferenceImageFileBytes} disabled={referenceImages.length >= modelLimits.maxReferenceImages} note={`${cangyuanProfile.maxReferenceImages === undefined ? `本站安全上限 ${modelLimits.maxReferenceImages} 张` : `供应商文档上限 ${cangyuanProfile.maxReferenceImages} 张`}${cangyuanProfile.maxReferenceImageFileBytes ? `；单张文件上限 ${cangyuanFileLimit(cangyuanProfile.maxReferenceImageFileBytes)}` : ''}。`} />
                <button type="button" className="video-cangyuan-add-button" disabled={!cangyuanImageUrl || referenceImages.length >= modelLimits.maxReferenceImages || cangyuanUploadInProgress} onClick={() => addCangyuanUrl('image')}>添加图片</button>
              </div>
              {referenceImages.map((item, index) => <div className="video-cangyuan-reference-item" key={item.id || item.url}><span>图片 {index + 1}</span><a href={item.url} title={item.url} target="_blank" rel="noreferrer">{item.name || '参考图片'}</a><button type="button" aria-label={`移除参考图片 ${index + 1}`} onClick={() => setReferenceImages((old) => old.filter((_, itemIndex) => itemIndex !== index))}>移除</button></div>)}
            </>}
            {supportsReferenceVideos && <>
              <div className="video-cangyuan-upload-row">
                <CangyuanMediaUploadField fieldId="cangyuan-reference-video" kind="video" label="参考视频" value={cangyuanVideoUrl} onChange={setCangyuanVideoUrl} onUploadingChange={handleCangyuanUploadingChange} maxFileBytes={cangyuanProfile.maxReferenceVideoFileBytes} disabled={referenceVideos.length >= modelLimits.maxReferenceVideos} note={`${cangyuanProfile.maxReferenceVideos === undefined ? `本站安全上限 ${modelLimits.maxReferenceVideos} 个` : `供应商文档上限 ${cangyuanProfile.maxReferenceVideos} 个`}${cangyuanProfile.maxReferenceVideoFileBytes ? `；供应商单段文件上限 ${cangyuanFileLimit(cangyuanProfile.maxReferenceVideoFileBytes)}` : ''}${cangyuanProfile.minReferenceVideoSeconds !== undefined ? `；每段 ${cangyuanProfile.minReferenceVideoSeconds}–${cangyuanProfile.maxReferenceVideoSeconds} 秒${cangyuanProfile.maxTotalReferenceVideoSeconds ? `，累计不超过 ${cangyuanProfile.maxTotalReferenceVideoSeconds} 秒` : ''}` : ''}。`} />
                <button type="button" className="video-cangyuan-add-button" disabled={!cangyuanVideoUrl || referenceVideos.length >= modelLimits.maxReferenceVideos || cangyuanUploadInProgress} onClick={() => addCangyuanUrl('video')}>添加视频</button>
              </div>
              {referenceVideos.map((item, index) => <div className="video-cangyuan-reference-item" key={item.id || item.url}><span>视频 {index + 1}</span><a href={item.url} title={item.url} target="_blank" rel="noreferrer">{item.name || '参考视频'}</a><button type="button" aria-label={`移除参考视频 ${index + 1}`} onClick={() => setReferenceVideos((old) => old.filter((_, itemIndex) => itemIndex !== index))}>移除</button></div>)}
            </>}
            {supportsReferenceAudios && <>
              <div className="video-cangyuan-upload-row">
                <CangyuanMediaUploadField fieldId="cangyuan-reference-audio" kind="audio" label="参考音频" value={cangyuanAudioUrl} onChange={setCangyuanAudioUrl} onUploadingChange={handleCangyuanUploadingChange} maxFileBytes={cangyuanProfile.maxReferenceAudioFileBytes} disabled={audios.length >= modelLimits.maxAudios} note={`${cangyuanProfile.maxReferenceAudios === undefined ? `本站安全上限 ${modelLimits.maxAudios} 段` : `供应商文档上限 ${cangyuanProfile.maxReferenceAudios} 段`}${cangyuanProfile.maxReferenceAudioFileBytes ? `；单段文件上限 ${cangyuanFileLimit(cangyuanProfile.maxReferenceAudioFileBytes)}` : ''}${cangyuanProfile.maxReferenceAudioSeconds ? `；时长不超过 ${cangyuanProfile.maxReferenceAudioSeconds} 秒` : ''}。`} />
                <button type="button" className="video-cangyuan-add-button" disabled={!cangyuanAudioUrl || audios.length >= modelLimits.maxAudios || cangyuanUploadInProgress} onClick={() => addCangyuanUrl('audio')}>添加音频</button>
              </div>
              {audios.map((item, index) => <div className="video-cangyuan-reference-item" key={item.id || item.url}><span>音频 {index + 1}</span><a href={item.url} title={item.url} target="_blank" rel="noreferrer">{item.name || '参考音频'}</a><button type="button" aria-label={`移除参考音频 ${index + 1}`} onClick={() => setAudios((old) => old.filter((_, itemIndex) => itemIndex !== index))}>移除</button></div>)}
            </>}
            <small>参考素材必须能被公网 HTTPS 访问；本站安全上限和文件上传大小不代表供应商上限。</small>
          </div>}
           {((operation === 'edit' || operation === 'extend') || (usesAgnes25 && !usesAgnesFlash && inputMode === 'reference')) && <UploadSlot label="参考视频" value={referenceVideo} onClick={() => inputRefs.current.video?.click()} onRemove={() => setReferenceVideo(null)} onPreview={setPreviewImage} inputRef={(node) => { inputRefs.current.video = node; }} accept="video/*" onChange={() => void selectFile('video', setReferenceVideo, 'video')} />}
          {supportsAudio && !usesCangyuan && <AudioUploadTray items={audios} maxItems={modelLimits.maxAudios} onAdd={addAudios} onRemove={(index) => setAudios((old) => old.filter((_, itemIndex) => itemIndex !== index))} inputRef={(node) => { inputRefs.current.audio = node; }} />}
          </div>
        </div>
        <button className="video-primary-button video-submit" type="submit" disabled={busy || cangyuanUploadInProgress || (usesCangyuan && (!cangyuanProfile || !cangyuanSpec))}><span>{busy ? '提交中…' : cangyuanUploadInProgress ? '上传参考素材…' : usesCangyuan && (!cangyuanProfile || !cangyuanSpec) ? '参数说明未完善' : '开始生成视频'}</span><WorkspaceIcon name="upRight" size={18} /></button>
        </form>
      </div>
      <aside className={`video-preview-column ${mobilePanel === 'preview' || mobilePanel === 'tasks' ? 'is-active' : ''}`}>
        <div className={`video-preview-card ${mobilePanel === 'preview' ? 'mobile-panel-visible' : ''}`}>
          <div className="video-card-heading"><div><span>预览与任务</span><small>{selectedTask ? `${selectedTask.modelName || '自动模型'} · ${statusLabel(videoTaskStatus(selectedTask))}` : tasks.length ? `${tasks.length} 个本地任务` : '生成后会显示在这里'}</small></div><button className="video-quiet-button" type="button" onClick={() => void refreshTasks()}>刷新</button></div>
          {previewTask ? <video className="video-preview-player" src={videoTaskOutputUrl(previewTask)} controls playsInline /> : <div className={`video-preview-empty ${selectedTask ? `video-preview-${videoTaskStatus(selectedTask)}` : ''}`}>{selectedTask ? <div className="video-play-orb"><WorkspaceIcon size={28} name={videoTaskStatus(selectedTask) === 'failed' ? 'failed' : videoTaskStatus(selectedTask) === 'cancelled' ? 'cancelled' : ['pending', 'running'].includes(videoTaskStatus(selectedTask)) ? 'waiting' : 'video'} /></div> : <WorkspaceEmptyArt kind="video" />}<span>{selectedTask && videoTaskStatus(selectedTask) === 'failed' ? '视频任务失败' : selectedTask && videoTaskStatus(selectedTask) === 'cancelled' ? '这条任务已停止跟踪' : selectedTask && ['pending', 'running'].includes(videoTaskStatus(selectedTask)) ? '正在等待服务商完成…' : selectedTask ? '任务已完成，但没有可预览的视频' : '完成的视频会自动出现在这里'}</span><small>{selectedTaskError?.summary || (selectedTask ? '可点击“恢复参数”继续创作' : '支持下载与再次生成')}</small></div>}
        </div>
        <div className={`video-task-list ${mobilePanel === 'tasks' ? 'mobile-panel-visible' : ''}`}>
          <div className="video-task-list-heading"><div><span>最近任务</span><small>选择任务查看预览</small></div><div className="video-task-status-filter" role="group" aria-label="筛选视频任务状态">{([['all', '全部'], ['done', '成功'], ['failed', '失败']] as const).map(([value, label]) => <button key={value} type="button" data-status={value} className={taskStatusFilter === value ? 'active' : ''} aria-pressed={taskStatusFilter === value} onClick={() => setTaskStatusFilter(value)}>{label}<b>{taskStatusCounts[value]}</b></button>)}</div></div>
          <div className="video-task-list-scroll">
            {filteredTasks.length ? filteredTasks.slice(0, 8).map((task) => {
              const selected = task.id === selectedTaskId;
              const thumbnailUrl = videoTaskOutputUrl(task);
              const status = videoTaskStatus(task);
              return <article className={`video-task-card ${status} ${selected ? 'selected' : ''}`} key={task.id} role="button" tabIndex={0} aria-pressed={selected} onClick={() => setSelectedTaskId(task.id)} onKeyDown={(event) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); setSelectedTaskId(task.id); } }}>
                {(status === 'pending' || status === 'running') && <span className="video-task-scan" aria-hidden="true" />}
                {thumbnailUrl ? <div className="video-task-thumbnail" aria-hidden="true"><video src={thumbnailUrl} muted playsInline preload="metadata" /><span><WorkspaceIcon name="play" size={16} /></span></div> : <div className={`video-task-thumbnail video-task-thumbnail-placeholder ${status}`} aria-hidden="true"><span><WorkspaceIcon name={status === 'failed' ? 'failed' : status === 'done' ? 'video' : status === 'cancelled' ? 'cancelled' : 'waiting'} size={18} /></span></div>}
                <div className="video-task-card-content">
                  <div className="video-task-meta"><span className="video-status-pill">{statusLabel(status)}</span><time>{formatTime(task.createdAt)}</time></div>
                  <div className="video-task-copy"><div className="video-task-title-row"><strong>{task.input?.prompt || '未命名视频任务'}</strong><button type="button" className="video-task-detail" onClick={(event) => { event.stopPropagation(); setTaskDetail(task); }}>详情</button></div><div className="video-task-details"><small>{task.modelName || '自动模型'} · {operationLabel(task.operation)}</small><small className="video-task-param-summary">{taskParameterSummary(task)}</small></div></div>
                   {status === 'done' ? <>{task.error && <p className="video-task-error">{videoTaskErrorPresentation(task.error, { hasRemoteOutput: Boolean(task.remoteVideoUrls?.length), localArchiveFailed: true })?.summary}</p>}<div className="video-task-actions" onPointerDown={(event) => event.stopPropagation()} onClick={(event) => event.stopPropagation()} onKeyDown={(event) => event.stopPropagation()}><button type="button" className="video-task-restore" title="恢复这条任务的生成参数" aria-label="恢复这条任务的生成参数" onClick={() => restoreTask(task)}><span className="video-action-icon" aria-hidden="true"><WorkspaceIcon name="undo" size={15} /></span><span>恢复参数</span></button>{thumbnailUrl && <a className="video-task-download" href={thumbnailUrl} download target="_blank" rel="noreferrer" title="下载已保存的视频" aria-label="下载已保存的视频"><span className="video-action-icon" aria-hidden="true"><WorkspaceIcon name="download" size={15} /></span></a>}{task.error && task.remoteVideoUrls?.length ? <button type="button" title="再次保存本地视频" aria-label="再次保存本地视频" onClick={() => void saveTaskLocally(task)}><span className="video-action-icon" aria-hidden="true"><WorkspaceIcon name="retry" size={15} /></span><span>再次保存</span></button> : null}</div></> : status === 'failed' ? <><p className="video-task-error">{videoTaskErrorPresentation(task.error)?.summary || '视频生成失败，可恢复参数后重新提交'}</p><div className="video-task-actions" onPointerDown={(event) => event.stopPropagation()} onClick={(event) => event.stopPropagation()} onKeyDown={(event) => event.stopPropagation()}><button type="button" className="video-task-restore" title="恢复这条失败任务的生成参数" aria-label="恢复这条失败任务的生成参数" onClick={() => restoreTask(task)}><span className="video-action-icon" aria-hidden="true"><WorkspaceIcon name="undo" size={15} /></span><span>恢复参数</span></button></div></> : status === 'cancelled' ? <><small className="video-task-waiting">已停止跟踪这条任务，服务商可能仍在生成。</small><div className="video-task-actions" onPointerDown={(event) => event.stopPropagation()} onClick={(event) => event.stopPropagation()} onKeyDown={(event) => event.stopPropagation()}><button type="button" className="video-task-restore" title="恢复这条任务的生成参数" aria-label="恢复这条任务的生成参数" onClick={() => restoreTask(task)}><span className="video-action-icon" aria-hidden="true"><WorkspaceIcon name="undo" size={15} /></span><span>恢复参数</span></button></div></> : <small className="video-task-waiting">正在等待服务商完成…</small>}
                   {status === 'pending' && task.error && <p className="video-task-error video-task-retry-notice">{videoTaskErrorPresentation(task.error, { isTracking: true })?.summary}</p>}
                </div>
              </article>;
            }) : <div className="video-task-list-empty">还没有视频任务</div>}
          </div>
        </div>
      </aside>
      </div></>}
    {promptExpanded && <div className="video-prompt-dialog" role="dialog" aria-modal="true" aria-labelledby="video-prompt-dialog-title" onMouseDown={(event) => { if (event.target === event.currentTarget) closePromptEditor(); }}><div className="video-prompt-dialog-inner"><div className="video-prompt-dialog-head"><div><span>提示词编辑</span><strong id="video-prompt-dialog-title">最大化编辑</strong></div><div className="video-prompt-heading-actions"><span className="video-prompt-dialog-count">{prompt.length}/{promptMaxLength}</span>{prompt && <button type="button" className="video-prompt-optimize" title={agentAvailable ? '使用 AI 优化提示词' : '请先在模型库启用对话模型'} aria-label="AI 优化提示词" aria-busy={promptOptimizing} disabled={!agentAvailable || promptOptimizing} onClick={() => void optimizePrompt()}><span aria-hidden="true"><WorkspaceIcon name="agent" size={16} /></span><span>{promptOptimizing ? '优化中…' : 'AI 优化'}</span></button>}{promptBeforeOptimization !== null && <button type="button" className="video-prompt-undo" title="撤销 AI 优化" aria-label="撤销 AI 优化" disabled={promptOptimizing} onClick={undoPromptOptimization}><span aria-hidden="true"><WorkspaceIcon name="undo" size={16} /></span><span>撤销</span></button>}{prompt && <button type="button" className="video-prompt-clear" title="一键清空提示词" aria-label="一键清空提示词" onClick={() => { setPrompt(''); setPromptBeforeOptimization(null); window.setTimeout(() => promptExpandedRef.current?.focus(), 0); }}>清空文本</button>}<button type="button" className="video-media-dialog-close" aria-label="关闭提示词编辑" onClick={closePromptEditor}><WorkspaceIcon name="close" size={16} /></button></div></div><ReferenceMentionEditor
      ref={promptExpandedRef}
      value={prompt}
      references={supportsReferenceMentions ? referenceCandidates : []}
      className="video-prompt-dialog-editor"
      menuClassName="video-reference-mention-menu"
      ariaLabel="最大化编辑视频提示词"
      placeholder={usesJimengCli ? '描述主体、动作、镜头运动、光线和风格… 参考图会直接提交给即梦 CLI' : '描述主体、动作、镜头运动、光线和风格… 输入 @ 可引用图片、视频或文本'}
      onChange={(value) => { setPrompt(value.slice(0, promptMaxLength)); setPromptBeforeOptimization(null); }}
      transformPastedText={(value) => replaceNaturalReferenceLabels(value, referenceCandidates).value}
    /><div className="video-prompt-dialog-foot"><small>支持换行和 @ 引用素材，关闭后内容会保留在原提示词框中。</small><button type="button" className="video-primary-button" onClick={closePromptEditor}>完成编辑</button></div></div></div>}
    {previewImage && <div className="video-media-dialog" role="dialog" aria-modal="true" aria-label={previewImage.kind === 'video' ? '查看参考视频' : '查看参考图'} onClick={() => setPreviewImage(null)}><div className="video-media-dialog-inner" onClick={(event) => event.stopPropagation()}><button type="button" className="video-media-dialog-close" aria-label="关闭预览" onClick={() => setPreviewImage(null)}><WorkspaceIcon name="close" size={16} /></button>{previewImage.kind === 'video' ? <video src={previewImage.url} controls playsInline autoPlay /> : <img src={previewImage.url} alt={previewImage.name} />}<span>{previewImage.name}</span></div></div>}
    {restoreCandidate && <div className="video-task-dialog video-restore-confirm-dialog" role="dialog" aria-modal="true" aria-label="确认恢复视频参数" onClick={() => setRestoreCandidate(null)}><div className="video-task-dialog-inner" onClick={(event) => event.stopPropagation()}><div className="video-task-dialog-head"><div><span>确认恢复</span><strong>不会自动生成</strong></div><button type="button" className="video-media-dialog-close" aria-label="取消恢复" onClick={() => setRestoreCandidate(null)}><WorkspaceIcon name="close" size={16} /></button></div><div className="video-task-dialog-content"><p className="video-restore-confirm-copy">恢复这条历史任务会替换左侧当前草稿，但不会自动提交或扣费。</p><div className="video-restore-confirm-actions"><button type="button" className="video-quiet-button" onClick={() => setRestoreCandidate(null)}>取消</button><button type="button" className="video-primary-button" onClick={confirmRestoreTask}>继续恢复</button></div></div></div></div>}
    {taskDetail && <div className="video-task-dialog" role="dialog" aria-modal="true" aria-label="任务详情" onClick={() => setTaskDetail(null)}><div className="video-task-dialog-inner" onClick={(event) => event.stopPropagation()}><div className="video-task-dialog-head"><div><span>任务详情</span><strong>{statusLabel(videoTaskStatus(taskDetail))}</strong></div><button type="button" className="video-media-dialog-close" aria-label="关闭任务详情" onClick={() => setTaskDetail(null)}><WorkspaceIcon name="close" size={16} /></button></div><div className="video-task-dialog-content"><label>提示词<pre>{taskDetail.input?.prompt || '未命名视频任务'}</pre></label><div className="video-task-dialog-meta"><span>模型<b>{taskDetail.modelName || '自动模型'}</b></span><span>操作<b>{operationLabel(taskDetail.operation)}</b></span><span>参数<b>{taskParameterSummary(taskDetail)}</b></span></div>{taskDetailError && <div className="video-task-error-detail"><p className="video-task-error">{taskDetailError.summary}</p><details><summary>查看技术详情</summary><pre>{taskDetailError.detail}</pre></details></div>}</div></div></div>}
  </section>;
}

function selectedVideoPromptMaxLength(modelId: string, defaultModelId: string | null | undefined, models: RegistryModel[], providers: ProviderConnection[]) {
  const model = models.find((item) => item.id === modelId) || models.find((item) => item.id === defaultModelId);
  const provider = providers.find((item) => item.id === model?.providerId);
  if (!usesCangyuanVideoProtocol(provider) || !model || !isCangyuanVideoModelSelectable(model.rawId)) return 6000;
  return getCangyuanVideoPromptMaxLength(model.rawId) ?? CANGYUAN_VIDEO_DEFAULT_PROMPT_MAX_LENGTH;
}

function ReferenceImageTray({ items, maxItems, onAdd, onRemove, onClear, onMove, onReorder, onPreview, inputRef }: { items: UploadSlot[]; maxItems: number; onAdd: (files: FileList | null) => void; onRemove: (index: number) => void; onClear: () => void; onMove: (index: number, direction: -1 | 1) => void; onReorder: (from: number, to: number) => void; onPreview: (item: UploadSlot) => void; inputRef: (node: HTMLInputElement | null) => void }) {
  const [dragIndex, setDragIndex] = useState<number | null>(null);
  return <div className="video-reference-tray">
    <div className="video-reference-tray-head"><div className="video-reference-tray-title"><strong>参考图</strong><small>{items.length}/{maxItems} · 点击查看，拖动或用箭头排序</small></div><div className="video-reference-tray-actions" aria-label="参考图操作"><label className={`video-reference-add ${items.length >= maxItems ? 'disabled' : ''}`}><input ref={inputRef} type="file" accept="image/*" multiple disabled={items.length >= maxItems} onChange={(event) => { onAdd(event.target.files); event.currentTarget.value = ''; }} /><span>{items.length >= maxItems ? '已达到上限' : <><WorkspaceIcon name="plus" size={14} /> {items.length ? '继续添加' : '添加图片'}</>}</span></label>{items.length > 0 && <button type="button" className="video-reference-clear" onClick={onClear}>清除全部</button>}</div></div>
    {items.length ? <div className="video-reference-grid">{items.map((item, index) => <div className={`video-reference-item ${dragIndex === index ? 'dragging' : ''}`} key={`${item.name}-${index}`} draggable onDragStart={() => setDragIndex(index)} onDragEnd={() => setDragIndex(null)} onDragOver={(event) => event.preventDefault()} onDrop={() => { if (dragIndex !== null) onReorder(dragIndex, index); setDragIndex(null); }}><button type="button" className="video-reference-preview" onClick={() => onPreview(item)} aria-label={`查看第 ${index + 1} 张参考图`}><img src={item.url} alt="" /><b>{index + 1}</b><span>{item.name}</span></button><div className="video-reference-actions"><button type="button" onClick={() => onMove(index, -1)} disabled={index === 0} aria-label="向前移动"><WorkspaceIcon name="leftArrow" size={15} /></button><button type="button" onClick={() => onMove(index, 1)} disabled={index === items.length - 1} aria-label="向后移动"><WorkspaceIcon name="rightArrow" size={15} /></button><button type="button" onClick={() => onRemove(index)} aria-label={`删除第 ${index + 1} 张参考图`}><WorkspaceIcon name="close" size={16} /></button></div></div>)}</div> : <label className="video-reference-empty"><input type="file" accept="image/*" multiple onChange={(event) => { onAdd(event.target.files); event.currentTarget.value = ''; }} /><span><WorkspaceIcon name="plus" size={18} /></span><strong>添加参考图</strong><small>支持多选，最多 {maxItems} 张</small></label>}
  </div>;
}

function AudioUploadTray({ items, maxItems, onAdd, onRemove, inputRef }: { items: UploadSlot[]; maxItems: number; onAdd: (files: FileList | null) => void; onRemove: (index: number) => void; inputRef: (node: HTMLInputElement | null) => void }) {
  return <div className="video-audio-tray">
    <label className={`video-audio-add ${items.length >= maxItems ? 'disabled' : ''}`}>
      <input ref={inputRef} type="file" accept="audio/*" multiple disabled={items.length >= maxItems} onChange={(event) => { onAdd(event.target.files); event.currentTarget.value = ''; }} />
      <span className="video-upload-plus"><WorkspaceIcon name="audio" size={17} /></span><strong>{items.length >= maxItems ? '音频已达到上限' : '添加音频'}</strong><small>{items.length}/{maxItems} 段 · 支持多选</small>
    </label>
    {items.length > 0 && <div className="video-audio-list">{items.map((item, index) => <div className="video-audio-item" key={`${item.name}-${index}`}><span className="video-file-icon"><WorkspaceIcon name="audio" size={17} /></span><span title={item.name}>{item.name}</span><button type="button" onClick={() => onRemove(index)} aria-label={`删除第 ${index + 1} 段音频`}><WorkspaceIcon name="close" size={16} /></button></div>)}</div>}
  </div>;
}

function UploadSlot({ label, value, count, onClick, onRemove, onPreview, inputRef, accept, multiple, onChange, onFiles }: { label: string; value: UploadSlot | null; count?: number; onClick: () => void; onRemove: () => void; onPreview?: (value: UploadSlot) => void; inputRef: (node: HTMLInputElement | null) => void; accept: string; multiple?: boolean; onChange?: () => void; onFiles?: (files: FileList | null) => void }) {
  return <div className={`video-upload-slot ${value ? 'has-file' : ''}`}><input ref={inputRef} type="file" accept={accept} multiple={multiple} onChange={(event) => onFiles ? void onFiles(event.target.files) : onChange?.()} /><button type="button" className="video-upload-button" onClick={(event) => {
    if (value && onPreview) { onPreview(value); return; }
    onClick();
  }}>{value ? <>{value.kind === 'image' ? <img src={value.url} alt={value.name} title="点击查看完整图片" /> : <span className="video-file-icon"><WorkspaceIcon name={value.kind === 'video' ? 'video' : 'audio'} size={22} /></span>}<span className="video-upload-name">{count && count > 1 ? `${count} 张参考图` : value.name}</span><i onClick={(event) => { event.stopPropagation(); onRemove(); }}><WorkspaceIcon name="close" size={14} /></i></> : <><span className="video-upload-plus"><WorkspaceIcon name="plus" size={22} /></span><span>{label}</span><small>点击或拖入</small></>}</button></div>;
}
