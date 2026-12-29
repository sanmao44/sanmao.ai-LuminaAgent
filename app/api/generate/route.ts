import { editImage, generateImage, imageDownloadAuth, imageMimeFromBytes, is65535Provider, isProviderEndpointNotFound, ProviderImageFormatError } from '@/lib/providers';
import { getPublicState, getRuntimeImageModelCandidates, getRuntimeImageModelForCapabilities, getRuntimeImageModelForCapability, markProviderCredentialFailure } from '@/lib/store';
import { appendGenerationLog, finishGenerationLog, startGenerationLog } from '@/lib/generation-log';
import { persistGenerationResult } from '@/lib/generation-persistence';
import { buildAnglePayload, compileAngleTargetPrompt, effectiveAngle, generationCamera, normalizeAngleState, readViewpointOptions, VIEWPOINT_LIMITS } from '@/lib/angle-control';
import { renderAngleOutput } from '@/lib/angle-image';
import type { GeneratedImage } from '@/lib/types';
import { isTrustedAppRequest } from '@/lib/auth';
import { referenceRecordsForLog } from '@/lib/reference-images';
import { MAX_IMAGE_REFERENCES, parseImageModelParameters, type CanvasImageIntentPreview, type ImageEditMaskPayload, type ImageOutputFormat, type ImageRequestMode, type ImageRequestOperation, type ImageTask } from '@/packages/contracts/creative';
import { resolveCanvasImageRequestIntent } from '@/apps/api/image-intent-composition';
import { normalizeGenerationSource, type GenerationSource } from '@/lib/generation-source';
import { enforceLocalEditMask } from '@/lib/local-edit-composite';
import { beginRuntimeRequest, RuntimeDrainingError } from '@/lib/runtime-operation';
import { normalizeStarApiLandscapeImages, normalizeStarApiLandscapePrompt } from '@/lib/image-orientation';
import { invokeMediaModelCandidates } from '@/packages/model-runtime/media';
import { getCangyuanImageModelProfile } from '@/lib/cangyuan-image-capabilities';
import { BANANA3_IMAGE_RESOLUTIONS, BANANA3_SVG_MAX_DIMENSION, GPT_IMAGE_2_N_RESOLUTIONS, is65535Banana3Model, is65535GptImage2NModel, is65535ImageComplexityModel } from '@/lib/65535-image-capabilities';
import { compose65535LayeredImage } from '@/lib/65535-image-layer-results';

export const runtime = 'nodejs';
export const maxDuration = 1800;

const runImageModelCandidates = invokeMediaModelCandidates;

function isCanvasImageIntentPreview(value: unknown): value is CanvasImageIntentPreview {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const preview = value as Record<string, unknown>;
  return (
    (preview.operation === 'generate' || preview.operation === 'edit' || preview.operation === 'reference-generate') &&
    (preview.classifierStatus === undefined || preview.classifierStatus === 'used' || preview.classifierStatus === 'fallback' || preview.classifierStatus === 'unavailable') &&
    (preview.classifierModelId === undefined || typeof preview.classifierModelId === 'string') &&
    (preview.classifierMs === undefined || (typeof preview.classifierMs === 'number' && Number.isFinite(preview.classifierMs) && preview.classifierMs >= 0))
  );
}

function readCameraNumber(value: unknown, field: string) {
  if (value === undefined) return undefined;
  if (typeof value !== 'number' || !Number.isFinite(value)) throw new Error(`${field} must be a finite number`);
  return value;
}

function readCamera(value: unknown, label = 'camera') {
  if (value === undefined || value === null) return undefined;
  if (typeof value !== 'object' || Array.isArray(value)) throw new Error(`${label} must be an object`);
  const raw = value as Record<string, unknown>;
  const modelId = raw.modelId === undefined ? undefined : String(raw.modelId);
  if (raw.modelId !== undefined && !modelId) throw new Error(`${label}.modelId must not be empty`);
  const viewpoint = readViewpointOptions(raw.viewpoint);
  if (viewpoint) {
    for (const [key, [min, max]] of Object.entries(VIEWPOINT_LIMITS)) {
      const number = readCameraNumber(raw[key], `${label}.${key}`);
      if (number !== undefined && (number < min || number > max)) throw new Error(`${label}.${key} must be between ${min} and ${max}`);
    }
    if (raw.compositionLock !== undefined && typeof raw.compositionLock !== 'boolean') throw new Error(`${label}.compositionLock must be boolean`);
    if (raw.subjectYaw !== undefined) throw new Error('subjectYaw is only supported for legacy camera requests');
  }
  return normalizeAngleState({
    yaw: readCameraNumber(raw.yaw, `${label}.yaw`),
    pitch: readCameraNumber(raw.pitch, `${label}.pitch`),
    roll: readCameraNumber(raw.roll, `${label}.roll`),
    subjectYaw: readCameraNumber(raw.subjectYaw, `${label}.subjectYaw`),
    focal: readCameraNumber(raw.focal, `${label}.focal`),
    distance: readCameraNumber(raw.distance, `${label}.distance`),
    frameX: readCameraNumber(raw.frameX, `${label}.frameX`),
    frameY: readCameraNumber(raw.frameY, `${label}.frameY`),
    compositionLock: raw.compositionLock === undefined ? undefined : Boolean(raw.compositionLock),
    modelId,
    viewpoint,
  });
}

function dataUrlBuffer(url: string) {
  const match = url.match(/^data:([^;,]+)?(;base64)?,([\s\S]*)$/);
  if (!match) return null;
  return match[2] ? Buffer.from(match[3], 'base64') : Buffer.from(decodeURIComponent(match[3]), 'utf8');
}

function invalidProviderImageError() {
  return new ProviderImageFormatError('服务商已返回生图结果，但内容不是可解码的图片。请检查服务商返回的 image_url/b64_json 是否指向真实的 PNG、JPEG 或 WebP 文件；任务可能已经提交，请先核对服务商后台状态后再重试。');
}

function ensureProviderImageBuffer(buffer: Buffer) {
  if (!buffer.byteLength || !imageMimeFromBytes(buffer)) throw invalidProviderImageError();
  return buffer;
}

async function saveProviderImageTaskMetadata(logId: string | undefined, metadata: GeneratedImage['providerTaskMetadata']) {
  if (!logId || !metadata) return;
  const patch = {
    ...(metadata.costUsd !== undefined ? { costUsd: metadata.costUsd } : {}),
    ...(metadata.imageSizeTier ? { imageSizeTier: metadata.imageSizeTier, resolution: metadata.imageSizeTier } : {}),
    ...(metadata.size ? { outputSize: metadata.size } : {}),
    ...(metadata.expiresAt ? { imageExpiresAt: metadata.expiresAt } : {}),
  };
  if (Object.keys(patch).length) await finishGenerationLog(logId, patch).catch(() => undefined);
}

async function generatedImageBuffer(url: string, signal?: AbortSignal) {
  const embedded = dataUrlBuffer(url);
  if (embedded) return ensureProviderImageBuffer(embedded);
  if (url.startsWith('data:')) throw invalidProviderImageError();
  const response = await fetch(url, { signal, cache: 'no-store' });
  if (!response.ok) throw new Error(`Unable to read generated image for roll correction: HTTP ${response.status}`);
  return ensureProviderImageBuffer(Buffer.from(await response.arrayBuffer()));
}

async function normalizeAngleOutputSize(images: GeneratedImage[], width: number, height: number, roll: number, signal?: AbortSignal): Promise<GeneratedImage[]> {
  const targetWidth = Math.max(1, Math.round(width));
  const targetHeight = Math.max(1, Math.round(height));
  return Promise.all(images.map(async (image) => {
    const input = await generatedImageBuffer(image.url, signal);
    let output: Buffer;
    try {
      output = await renderAngleOutput(input, targetWidth, targetHeight, roll);
    } catch {
      throw invalidProviderImageError();
    }
    return { ...image, url: `data:image/png;base64,${output.toString('base64')}` };
  }));
}

export async function POST(request: Request) {
  if (!isTrustedAppRequest(request)) return Response.json({ error: '需要管理员登录。' }, { status: 401 });
  let promptForLog = '';
  let aspectRatioForLog = '自动';
  let resolutionForLog: string | undefined;
  let outputSizeForLog: string | undefined;
  let modeForLog: 'generate' | 'edit' = 'generate';
  let operationForLog: ImageRequestOperation = 'generate';
  let sourceForLog: GenerationSource = 'workspace';
  let presetIdForLog: string | undefined;
  let presetNameForLog: string | undefined;
  let logId: string | undefined;
  let runtimeProviderId = '';
  let storagePath = '';
  let providerImages: GeneratedImage[] = [];
  let deliverableImages: GeneratedImage[] | undefined;
  let requestedImageTask: ImageTask | undefined;
  let requiresLayeredComposite = false;
  let layerCompositionAttempted = false;
  let providerImageTaskMetadata: GeneratedImage['providerTaskMetadata'];
  let providerIdempotencyKey: string | undefined;
  let providerFinishedAt = 0;
  let localMaskSubmitted = false;
  let usedGenerationFallback = false;
  let downloadAuthForResult: ReturnType<typeof imageDownloadAuth> | undefined;
  const startedAt = Date.now();
  const requestController = new AbortController();
  const abortFromClient = () => requestController.abort(request.signal.reason || new Error('GENERATION_CANCELLED'));
  let releaseRuntimeRequest = async () => {};
  if (request.signal.aborted) requestController.abort(request.signal.reason || new Error('GENERATION_CANCELLED'));
  else request.signal.addEventListener('abort', abortFromClient, { once: true });
  try {
    releaseRuntimeRequest = await beginRuntimeRequest('image-generate');
    const body = await request.json();
    const parsedImageParameters = parseImageModelParameters(body);
    if (!parsedImageParameters.ok) return Response.json({ error: parsedImageParameters.error }, { status: 400 });
    const rawMarkupImage = parsedImageParameters.value.markupImage || '';
    sourceForLog = normalizeGenerationSource(body.source, 'workspace');
    const prompt = String(body.prompt || '').trim();
    const presetId = typeof body.presetId === 'string' ? body.presetId.trim().slice(0, 100) : undefined;
    const presetName = typeof body.presetName === 'string' ? body.presetName.trim().slice(0, 100) : undefined;
    presetIdForLog = presetId;
    presetNameForLog = presetName;
    let camera;
    let cameraStart;
    try {
      camera = readCamera(body.camera);
      cameraStart = readCamera(body.cameraStart, 'cameraStart');
    }
    catch (error) { return Response.json({ error: error instanceof Error ? error.message : 'Invalid camera parameters' }, { status: 400 }); }
    const angleNote = typeof body.angleNote === 'string' ? body.angleNote : camera?.viewpoint ? prompt : '';
    const hasAngleGuide = camera?.viewpoint
      ? camera.viewpoint.guide && camera.viewpoint.changeView
      : body.angleGuide === true;
    if (camera?.viewpoint && (body.width !== undefined || body.height !== undefined)) {
      if (![body.width, body.height].every(value => typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= 8192)) {
        return Response.json({ error: '输出宽高必须是 1 到 8192 之间的整数。' }, { status: 400 });
      }
    }
    const angleOutput = camera && Number(body.width) > 0 && Number(body.height) > 0
      ? { aspectRatio: String(body.aspectRatio || '自动'), width: Number(body.width), height: Number(body.height) }
      : undefined;
    const cameraPayload = camera ? buildAnglePayload(camera, undefined, cameraStart, angleOutput) : undefined;
    if (camera && hasAngleGuide && !angleOutput) return Response.json({ error: '构图导引必须提供有效的输出宽高。' }, { status: 400 });
    const baseGenerationPrompt = camera
      ? compileAngleTargetPrompt(angleNote, camera, { hasGuideReference: hasAngleGuide, output: angleOutput, cameraStart })
      : prompt;
    const external = request.headers.get('x-sanmao-agent-connect') === 'stdio'
      ? await (await import('@/apps/api/agent-connect-models')).resolveConnectModel('image', body.model) : null;
    if (external && 'error' in external) return Response.json({ error: external.error }, { status: 403 });
    const requestedModelId = external?.id ?? String(body.model || 'auto');
    const selectedGenerationRuntime = requestedModelId !== 'auto'
      ? await getRuntimeImageModelForCapability(requestedModelId, 'generate')
      : null;
    const selectedCangyuanImageProfile = selectedGenerationRuntime?.provider.platform === 'cangyuan'
      ? getCangyuanImageModelProfile(selectedGenerationRuntime.model.rawId)
      : null;
    requestedImageTask = parsedImageParameters.value.imageTask;
    const selectedIs65535 = Boolean(selectedGenerationRuntime && is65535Provider(selectedGenerationRuntime.provider));
    const selectedBanana3 = Boolean(selectedIs65535 && is65535Banana3Model(selectedGenerationRuntime?.model.rawId || ''));
    requiresLayeredComposite = Boolean(requestedImageTask && selectedBanana3);
    if (requestedImageTask && (requestedModelId === 'auto' || !selectedBanana3)) {
      return Response.json({ error: 'Banana 3 分层模式需要显式选择 65535 的 gemini-nano-banana-3 模型。' }, { status: 400 });
    }
    if (requestedImageTask && Number(body.count || 1) !== 1) {
      return Response.json({ error: 'Banana 3 分层模式一次只能生成一组图层。' }, { status: 400 });
    }
    if (selectedBanana3 && !requestedImageTask && Number(body.count || 1) > 4) {
      return Response.json({ error: 'Banana 3 单次最多生成 4 张图片。' }, { status: 400 });
    }
    if (selectedBanana3) {
      const resolution = String(parsedImageParameters.value.resolution || body.resolution || '').trim().toUpperCase();
      if (resolution && !['自动', 'AUTO'].includes(resolution)
        && !BANANA3_IMAGE_RESOLUTIONS.includes(resolution as (typeof BANANA3_IMAGE_RESOLUTIONS)[number])) {
        return Response.json({ error: 'Banana 3 只支持 1K、2K、4K 或 8K 分辨率。' }, { status: 400 });
      }
      if (requestedImageTask === 'SVG_LAYERING'
        && ((resolution && !['自动', 'AUTO', '1K', '2K'].includes(resolution))
          || (body.sizeMode === 'custom' && Math.max(Number(body.width || 0), Number(body.height || 0)) > BANANA3_SVG_MAX_DIMENSION))) {
        return Response.json({ error: 'SVG 分层最高支持 2K；自定义尺寸的宽和高都不能超过 2048。' }, { status: 400 });
      }
    }
    if (parsedImageParameters.value.complexity && requestedModelId !== 'auto'
      && !(selectedIs65535 && is65535ImageComplexityModel(selectedGenerationRuntime?.model.rawId || ''))
      && !(selectedGenerationRuntime?.provider.platform === 'cangyuan'
        && getCangyuanImageModelProfile(selectedGenerationRuntime.model.rawId)?.advancedParameters?.includes('complexity'))) {
      return Response.json({ error: '当前选择的图片模型不支持规划复杂度。' }, { status: 400 });
    }
    const promptlessImageRequest = Boolean(
      selectedCangyuanImageProfile?.cangyuanImageTask?.startsWith('topaz-')
      || (selectedCangyuanImageProfile?.supportsUpscaleTask && parsedImageParameters.value.task === 'UPSCALE'),
    );
    if (!baseGenerationPrompt && !promptlessImageRequest) return Response.json({ error: '请输入生图描述。' }, { status: 400 });
    if (body.references !== undefined && !Array.isArray(body.references)) {
      return Response.json({ error: '参考图数据格式无效，请重新添加参考图后再提交。' }, { status: 400 });
    }
    const rawReferences = Array.isArray(body.references) ? body.references : [];
    if (rawReferences.some((value: unknown) => typeof value !== 'string' || !value.trim())) {
      return Response.json({ error: '参考图数据格式无效，请重新添加参考图后再提交。' }, { status: 400 });
    }
    const references: string[] = rawReferences.map((value: string) => value.trim());
    if (references.length > MAX_IMAGE_REFERENCES) {
      return Response.json({ error: `图片参考最多 ${MAX_IMAGE_REFERENCES} 张，请移除多余参考后再提交。` }, { status: 400 });
    }
    if (requestedImageTask && references.length > 1) {
      return Response.json({ error: 'Banana 3 分层模式最多接受一张参考图。' }, { status: 400 });
    }
    if (camera?.viewpoint && references.length !== (hasAngleGuide ? 2 : 1)) return Response.json({ error: hasAngleGuide ? '请提交原始参考图和一张构图导引，原图必须排在第一张。' : '请提交一张原始参考图。' }, { status: 400 });
    const rawEditMasks: ImageEditMaskPayload = {
      ...(typeof body.mask === 'string' ? { mask: body.mask.trim() } : {}),
      ...(typeof body.preservationMask === 'string' ? { preservationMask: body.preservationMask.trim() } : {}),
    };
    const rawMask = rawEditMasks.mask || '';
    localMaskSubmitted = rawMask.startsWith('data:image/png');
    const rawPreservationMask = rawEditMasks.preservationMask || '';
    const rawMoveGuide = typeof body.moveGuide === 'string' ? body.moveGuide.trim() : '';
    const rawMoveSourceMask = typeof body.moveSourceMask === 'string' ? body.moveSourceMask.trim() : '';
    const requestedImageOperation = body.imageOperation;
    if (requestedImageOperation !== undefined && requestedImageOperation !== 'generate' && requestedImageOperation !== 'edit' && requestedImageOperation !== 'reference-generate' && requestedImageOperation !== 'auto') {
      return Response.json({ error: '图片操作必须是 generate、edit、reference-generate 或 auto。' }, { status: 400 });
    }
    if (promptlessImageRequest && requestedImageOperation !== undefined && requestedImageOperation !== 'generate' && requestedImageOperation !== 'auto') {
      return Response.json({ error: '当前图片处理任务必须使用生图操作。' }, { status: 400 });
    }
    const requestedMode: ImageRequestMode = requestedImageTask
      ? 'generate'
      : promptlessImageRequest
      ? 'generate'
      : requestedImageOperation || (camera || rawMask || rawPreservationMask || rawMoveGuide || rawMarkupImage ? 'edit' : 'auto');
    if (requestedMode === 'generate' && (rawMask || rawPreservationMask || rawMoveGuide || rawMarkupImage)) {
      return Response.json({ error: '蒙版、移动引导和透明标记图只能用于改图操作。' }, { status: 400 });
    }
    const mask = rawMask.startsWith('data:image/png') ? rawMask : undefined;
    const preservationMask = rawPreservationMask.startsWith('data:image/png') ? rawPreservationMask : undefined;
    const moveGuide = rawMoveGuide.startsWith('data:image/') ? rawMoveGuide : undefined;
    const moveSourceMask = rawMoveSourceMask.startsWith('data:image/png') ? rawMoveSourceMask : undefined;
    if (rawMask && !mask) return Response.json({ error: '局部编辑范围必须是 PNG 格式。' }, { status: 400 });
    if (rawPreservationMask && !preservationMask) return Response.json({ error: '原图保护蒙版必须是 PNG 格式。' }, { status: 400 });
    if (preservationMask && !mask) return Response.json({ error: '原图保护蒙版必须与服务商编辑蒙版同时提交。' }, { status: 400 });
    if (mask && !references.length) return Response.json({ error: '使用局部编辑前请先添加一张参考图。' }, { status: 400 });
    if (rawMoveGuide && !moveGuide) return Response.json({ error: '移动引导图必须是图片数据。' }, { status: 400 });
    if (rawMoveSourceMask && !moveSourceMask) return Response.json({ error: '移动原位置范围必须是 PNG 图片。' }, { status: 400 });
    if (moveGuide && (!mask || !references.length)) return Response.json({ error: '移动引导图需要同时提交原图和局部编辑范围。' }, { status: 400 });
    if (moveSourceMask && !mask) return Response.json({ error: '移动原位置范围需要同时提交局部编辑范围。' }, { status: 400 });
    if (requestedMode === 'reference-generate' && (mask || preservationMask || moveGuide || camera || rawMarkupImage)) {
      return Response.json({ error: '参考图生成不能同时提供局部编辑、透明标记图或角度控制。' }, { status: 400 });
    }
    const submittedIntentPreview = sourceForLog !== 'canvas'
      && isCanvasImageIntentPreview(body.imageIntentPreview)
      && body.imageIntentPreview.operation === requestedMode
      ? body.imageIntentPreview
      : undefined;
    const intentResolution: CanvasImageIntentPreview = requestedMode === 'auto'
      ? await resolveCanvasImageRequestIntent({
          requestedMode: 'auto',
          imageReferenceCount: references.length,
          hasMask: Boolean(mask || moveGuide || camera || rawMarkupImage),
        })
      : {
          operation: requestedMode,
          ...(submittedIntentPreview?.classifierStatus ? { classifierStatus: submittedIntentPreview.classifierStatus } : {}),
          ...(submittedIntentPreview?.classifierModelId ? { classifierModelId: submittedIntentPreview.classifierModelId } : {}),
          ...(submittedIntentPreview?.classifierMs !== undefined ? { classifierMs: submittedIntentPreview.classifierMs } : {}),
        };
    const imageOperation = intentResolution.operation;
    if (camera && imageOperation !== 'edit') {
      return Response.json({ error: '角度控制只能用于改图操作。' }, { status: 400 });
    }
    if (imageOperation === 'reference-generate' && !references.length) {
      return Response.json({ error: '参考图生成至少需要一张图片参考。' }, { status: 400 });
    }
    if (imageOperation === 'edit' && !references.length) {
      return Response.json({ error: '改图操作至少需要一张图片参考。' }, { status: 400 });
    }
    if (rawMarkupImage && mask) {
      return Response.json({ error: '透明标记图不能与蒙版同时使用。' }, { status: 400 });
    }
    const hasEditInput = imageOperation === 'edit';
    const requiredModelCapabilities = imageOperation === 'reference-generate'
      ? ['generate', 'reference'] as const
      : imageOperation === 'edit'
        ? ['edit'] as const
        : ['generate'] as const;
    let runtime = imageOperation === 'reference-generate'
      ? await getRuntimeImageModelForCapabilities(requestedModelId, requiredModelCapabilities)
      : promptlessImageRequest && selectedGenerationRuntime
        ? selectedGenerationRuntime
        : await getRuntimeImageModelForCapability(requestedModelId, hasEditInput ? 'edit' : 'generate');
    if (!runtime || (external?.exact && runtime.model.id !== external.id)) {
      const error = imageOperation === 'reference-generate'
        ? requestedModelId !== 'auto'
          ? '当前选中的图片模型不支持参考图生成，请选择同时具有 generate 和 reference 能力的模型。'
          : '没有可用的参考图生成模型，请在模型库启用同时具有 generate 和 reference 能力的模型。'
        : hasEditInput
          ? requestedModelId !== 'auto'
            ? '当前选中的图片模型不支持改图，请选择具有 edit 能力的模型。'
            : '没有可用的改图模型，请启用带 edit 能力的图片模型。'
          : requestedModelId !== 'auto'
            ? '当前选中的图片模型不可用或不支持生图。'
            : '没有可用的生图模型。请先到“模型库”勾选一个图片模型。';
      return Response.json({ error }, { status: 400 });
    }
    const runtimeIs65535 = is65535Provider(runtime.provider);
    const runtimeIs65535GptImage2N = runtimeIs65535 && is65535GptImage2NModel(runtime.model.rawId);
    if (runtimeIs65535GptImage2N) {
      const requestedResolution = String(parsedImageParameters.value.resolution || body.resolution || '').trim().toUpperCase();
      if (requestedResolution && !['AUTO', '自动'].includes(requestedResolution)
        && !GPT_IMAGE_2_N_RESOLUTIONS.includes(requestedResolution as (typeof GPT_IMAGE_2_N_RESOLUTIONS)[number])) {
        return Response.json({ error: '65535 gpt-image-2-n 不支持原生 4K，请选择 1K 或 2K。' }, { status: 400 });
      }
      if (Number(body.count || 1) !== 1) {
        return Response.json({ error: '65535 gpt-image-2-n 不支持数量参数；请在提示词中说明需要生成几张图片。' }, { status: 400 });
      }
    }
    const runtimeSupportsComplexity = (runtimeIs65535 && is65535ImageComplexityModel(runtime.model.rawId))
      || (runtime.provider.platform === 'cangyuan'
        && getCangyuanImageModelProfile(runtime.model.rawId)?.advancedParameters?.includes('complexity') === true);
    if (parsedImageParameters.value.complexity && !runtimeSupportsComplexity) {
      return Response.json({ error: '当前选择的图片模型不支持规划复杂度。' }, { status: 400 });
    }
    if (rawMarkupImage && runtime.provider.platform !== 'cangyuan') {
      return Response.json({ error: '透明标记图仅支持已确认兼容的沧元图片型号。' }, { status: 400 });
    }
    runtimeProviderId = runtime.provider.id;
    const sizeMode: 'system' | 'custom' | undefined = body.sizeMode === 'custom' ? 'custom' : body.sizeMode === 'system' ? 'system' : undefined;
    const generationPrompt = normalizeStarApiLandscapePrompt(runtime.provider, runtime.model.rawId, baseGenerationPrompt, {
      aspectRatio: String(body.aspectRatio || '自动'),
      width: Number(body.width || 0),
      height: Number(body.height || 0),
      sizeMode,
    });
    promptForLog = generationPrompt;
    const submittedReferenceRecords = Array.isArray(body.referenceImages) ? body.referenceImages : [];
    const referenceRecords = references.map((_, index) => {
      const record = referenceRecordsForLog([submittedReferenceRecords[index]])[0];
      return {
        kind: 'image' as const,
        name: record?.name || `参考图 ${index + 1}`,
        url: record?.url || '',
        ...(record?.id ? { id: record.id } : {}),
      };
    });
    if (camera && hasAngleGuide && references.length !== 2) return Response.json({ error: '角度控制台必须按顺序提交两张参考图：原始参考和构图导引。' }, { status: 400 });
    // Canvas continuation is intentionally allowed to degrade to a fresh
    // generation when the selected gateway has no edit route at all. Keep
    // this opt-in and narrow: masks or multiple references must still fail
    // instead of silently dropping edit semantics.
    const allowGenerationFallbackOnEdit404 = body.source === 'canvas'
      && body.fallbackToGenerationOnEdit404 === true
      && references.length === 1
      && !mask
      && !moveGuide;
    const providerReferences = moveGuide ? [moveGuide, ...references.slice(1)] : references;
    const requestedOutputFormat = String(body.outputFormat || '').toLowerCase();
    const outputFormat: ImageOutputFormat = requestedImageTask === 'SVG_LAYERING'
      ? 'svg'
      : requestedImageTask === 'RASTER_LAYERING'
        ? 'png'
        : ['png', 'jpeg', 'webp'].includes(requestedOutputFormat)
          || (runtime.provider.platform === 'cangyuan' && ['gif', 'svg'].includes(requestedOutputFormat))
          ? requestedOutputFormat as ImageOutputFormat
          : 'png';
    const responseFormat = ['url', 'b64_json'].includes(String(body.responseFormat || '').toLowerCase()) ? String(body.responseFormat).toLowerCase() as 'url' | 'b64_json' : undefined;
    const requestedBackground = String(body.background || '').toLowerCase();
    const background = ['transparent', 'opaque'].includes(requestedBackground)
      || (runtime.provider.platform === 'cangyuan' && requestedBackground === 'auto')
      ? requestedBackground as 'transparent' | 'opaque' | 'auto'
      : undefined;
    const input = {
      prompt: generationPrompt,
      aspectRatio: String(body.aspectRatio || '自动'),
      count: runtimeIs65535GptImage2N ? 1 : Number(body.count || 1),
      width: Number(body.width || 0),
      height: Number(body.height || 0),
      sizeMode,
      ...(runtime.provider.platform === 'cangyuan' ? parsedImageParameters.value : {}),
      ...(runtimeIs65535 && selectedBanana3 && requestedImageTask ? { imageTask: requestedImageTask } : {}),
      ...(runtimeIs65535 && is65535Banana3Model(runtime.model.rawId) && parsedImageParameters.value.thinkingLevel
        ? { thinkingLevel: parsedImageParameters.value.thinkingLevel } : {}),
      ...(runtimeIs65535 && is65535Banana3Model(runtime.model.rawId) && parsedImageParameters.value.includeThoughts !== undefined
        ? { includeThoughts: parsedImageParameters.value.includeThoughts } : {}),
      ...(runtimeIs65535 && is65535ImageComplexityModel(runtime.model.rawId)
        && parsedImageParameters.value.complexity ? { complexity: parsedImageParameters.value.complexity } : {}),
      quality: String(body.quality || '自动'),
      ...(runtime.provider.platform !== 'cangyuan'
        && (['1K', '2K', '3K', '4K'].includes(String(body.resolution || '').toUpperCase())
          || (runtimeIs65535 && is65535Banana3Model(runtime.model.rawId) && String(body.resolution || '').toUpperCase() === '8K'))
        ? { resolution: String(body.resolution).toUpperCase() }
        : {}),
      outputFormat,
      responseFormat,
      background,
      ...(references.length ? { references } : {}),
    };
    aspectRatioForLog = input.aspectRatio;
    resolutionForLog = input.resolution;
    outputSizeForLog = input.width && input.height ? `${input.width}×${input.height}` : undefined;
    operationForLog = imageOperation;
    modeForLog = imageOperation === 'edit' ? 'edit' : 'generate';
    logId = await startGenerationLog({
      mode: modeForLog,
      operation: operationForLog,
      ...(intentResolution.classifierStatus ? { intentClassifierStatus: intentResolution.classifierStatus } : {}),
      ...(intentResolution.classifierModelId ? { intentClassifierModelId: intentResolution.classifierModelId } : {}),
      ...(intentResolution.classifierMs !== undefined ? { intentClassifierMs: intentResolution.classifierMs } : {}),
      source: sourceForLog,
      prompt: generationPrompt,
      presetId,
      presetName,
      modelId: runtime.model.id,
      modelName: runtime.model.displayName,
      providerName: runtime.provider.name,
      providerPlatform: runtimeIs65535 ? '65535' : runtime.provider.platform,
      ...(requestedImageTask ? { imageTask: requestedImageTask } : {}),
      aspectRatio: aspectRatioForLog,
      resolution: resolutionForLog,
      outputSize: outputSizeForLog,
      outputFormat,
      ...(input.tier ? { tier: input.tier } : {}),
      ...(input.series ? { series: input.series } : {}),
      count: input.count,
      angle: cameraPayload,
      references: referenceRecords.length ? referenceRecords : undefined,
    }, String(body.taskId || ''));
    if (runtimeIs65535) {
      providerIdempotencyKey = `sanmao-image-${logId}`;
      await finishGenerationLog(logId, { idempotencyKey: providerIdempotencyKey }).catch(() => undefined);
    }
    storagePath = (await getPublicState()).settings.imageStoragePath || '';
    downloadAuthForResult = imageDownloadAuth(runtime.provider);
    providerImages = await runImageModelCandidates(
      runtime,
      // A pinned external selection must never charge another model, even after a clear rejection.
      async () => external?.exact ? [] : getRuntimeImageModelCandidates('auto', requiredModelCapabilities),
      async (candidate) => {
        runtime = candidate;
        runtimeProviderId = candidate.provider.id;
        downloadAuthForResult = imageDownloadAuth(candidate.provider);
        requiresLayeredComposite = Boolean(requestedImageTask
          && is65535Provider(candidate.provider)
          && is65535Banana3Model(candidate.model.rawId));
        if (imageOperation !== 'edit') return generateImage(candidate.provider, candidate.model.rawId, input, requestController.signal, { idempotencyKey: providerIdempotencyKey });
        try {
          return await editImage(candidate.provider, candidate.model.rawId, { ...input, references: providerReferences, mask, fidelity: camera?.viewpoint ? 'high' : camera ? 'low' : body.fidelity === 'low' ? 'low' : 'high' }, requestController.signal);
        } catch (error) {
          if (!allowGenerationFallbackOnEdit404 || !isProviderEndpointNotFound(error)) throw error;
          usedGenerationFallback = true;
          operationForLog = 'generate';
          modeForLog = 'generate';
          return generateImage(candidate.provider, candidate.model.rawId, input, requestController.signal, { idempotencyKey: providerIdempotencyKey });
        }
      },
      { allowFallbackBeforeProviderSubmission: requestedModelId === 'auto' },
    );
    providerImageTaskMetadata = providerImages.find((image) => image.providerTaskMetadata)?.providerTaskMetadata;
    if (usedGenerationFallback && logId) {
      await finishGenerationLog(logId, { mode: modeForLog, operation: operationForLog }).catch(() => undefined);
    }
    const maskSafeImages = mask
      ? await enforceLocalEditMask(providerImages, moveGuide || references[0], preservationMask || mask, {
        storagePath,
        signal: requestController.signal,
        ...(moveSourceMask ? {
          moveSourceMaskReference: moveSourceMask,
          moveSourceOriginalReference: references[0],
        } : {}),
      })
      : providerImages;
    const orientationSafeImages = await normalizeStarApiLandscapeImages(runtime.provider, runtime.model.rawId, input, maskSafeImages, requestController.signal);
    const normalizedImages = camera && angleOutput
      ? await normalizeAngleOutputSize(orientationSafeImages, angleOutput.width, angleOutput.height, effectiveAngle(generationCamera(camera).roll), requestController.signal)
      : orientationSafeImages;
    if (requestController.signal.aborted && !normalizedImages.length) throw requestController.signal.reason || new Error('GENERATION_CANCELLED');
    providerFinishedAt = Date.now();
    let generatedImages = normalizedImages;
    if (requestedImageTask) {
      requiresLayeredComposite = is65535Provider(runtime.provider)
        && is65535Banana3Model(runtime.model.rawId);
      if (!requiresLayeredComposite) throw new Error('当前服务商没有返回 Banana 3 分层结果，已停止散开发图层。');
      layerCompositionAttempted = true;
      generatedImages = [await compose65535LayeredImage(normalizedImages, requestedImageTask, downloadAuthForResult)];
    }
    deliverableImages = generatedImages;
    const stored = await persistGenerationResult({ images: generatedImages, storagePath, startedAt, providerFinishedAt, logId, downloadAuth: downloadAuthForResult });
    await saveProviderImageTaskMetadata(logId, providerImageTaskMetadata);
    return Response.json({ ok: true, images: stored.images, mode: usedGenerationFallback ? 'generate-fallback' : imageOperation === 'edit' ? 'reference' : 'generate', operation: usedGenerationFallback ? 'generate' : imageOperation, ...(usedGenerationFallback ? { warning: '当前服务商不支持图片修改接口，已按普通生图生成新图。' } : {}), model: { id: runtime.model.id, name: runtime.model.displayName, provider: runtime.provider.name }, camera: cameraPayload, storagePath: stored.path });
  } catch (error) {
    if (error instanceof RuntimeDrainingError) {
      return Response.json({ error: error.message, retryable: true }, { status: 409 });
    }
    const upstreamStatus = Number((error as Error & { providerStatus?: number; status?: number }).providerStatus || (error as Error & { status?: number }).status || 0);
    if (runtimeProviderId && (upstreamStatus === 401 || upstreamStatus === 403)) await markProviderCredentialFailure(runtimeProviderId).catch(() => undefined);
    if (!localMaskSubmitted && providerImages.some((image) => Boolean(String(image.url || '').trim()))) {
      if (requestedImageTask) {
        if (requiresLayeredComposite) {
          if (!deliverableImages && !layerCompositionAttempted) {
            layerCompositionAttempted = true;
            try {
              deliverableImages = [await compose65535LayeredImage(providerImages, requestedImageTask, downloadAuthForResult)];
            } catch (compositionError) {
              error = compositionError;
            }
          }
          if (deliverableImages?.length) {
            let providerResult: Awaited<ReturnType<typeof persistGenerationResult>> | undefined;
            try {
              providerResult = await persistGenerationResult({
                images: deliverableImages,
                storagePath,
                startedAt,
                providerFinishedAt: providerFinishedAt || Date.now(),
                logId,
                downloadAuth: downloadAuthForResult,
              });
            } catch (persistenceError) { error = persistenceError; }
            if (providerResult) {
              await saveProviderImageTaskMetadata(logId, providerImageTaskMetadata);
              return Response.json({
                ok: true,
                images: providerResult.images,
                storagePath: providerResult.path,
                mode: usedGenerationFallback ? 'generate-fallback' : operationForLog === 'edit' ? 'reference' : 'generate',
                operation: operationForLog,
                ...(usedGenerationFallback ? { warning: '分层图片已合并为单个预览节点。' } : {}),
              });
          }
        }
        }
      } else {
        const postProcessError = error instanceof Error ? error.message : '图片后处理失败';
        let providerResult: Awaited<ReturnType<typeof persistGenerationResult>> | undefined;
        try {
          providerResult = await persistGenerationResult({
            images: providerImages,
            storagePath,
            startedAt,
            providerFinishedAt: providerFinishedAt || Date.now(),
            logId,
            downloadAuth: downloadAuthForResult,
          });
        } catch (persistenceError) { error = persistenceError; }
        if (providerResult) {
          await saveProviderImageTaskMetadata(logId, providerImageTaskMetadata);
          return Response.json({
            ok: true,
            images: providerResult.images,
            storagePath: providerResult.path,
            mode: usedGenerationFallback ? 'generate-fallback' : operationForLog === 'edit' ? 'reference' : 'generate',
            operation: operationForLog,
            ...(usedGenerationFallback ? { warning: '分层图片已合并为单个预览节点。' } : { warning: '图片已生成，但本地后处理未完成：' + postProcessError }),
          });
        }
      }
    }
    const cancelled = requestController.signal.aborted || (error instanceof Error && error.message === 'GENERATION_CANCELLED');
    const providerPossiblyAccepted = !cancelled && Boolean((error as { providerPossiblyAccepted?: boolean; providerAcceptedTask?: boolean } | null)?.providerPossiblyAccepted || (error as { providerAcceptedTask?: boolean } | null)?.providerAcceptedTask);
    const providerTaskId = String((error as { providerTaskId?: unknown } | null)?.providerTaskId || '').trim() || undefined;
    const errorMessage = error instanceof Error ? error.message : requestedImageTask ? '分层结果合成失败，已阻止图层散落到画布。' : '生图失败';
    const localEditFailure = localMaskSubmitted && providerImages.some((image) => Boolean(String(image.url || '').trim()));
    const pendingMessage = upstreamStatus === 402 && providerTaskId
      ? `服务商任务已接收，但查询返回余额不足（HTTP 402）。补足余额后请用任务编号 ${providerTaskId} 查询结果，不要重新提交。`
      : '服务商已接收任务，正在生成，请勿重复提交。';
    const failure = { status: providerPossiblyAccepted ? 'pending' as const : 'error' as const, mode: modeForLog, operation: operationForLog, source: sourceForLog, prompt: promptForLog, presetId: presetIdForLog, presetName: presetNameForLog, aspectRatio: aspectRatioForLog, resolution: resolutionForLog, outputSize: outputSizeForLog, durationMs: Date.now() - startedAt, error: providerPossiblyAccepted ? pendingMessage : cancelled ? '任务已取消，已停止等待服务商返回' : localEditFailure ? `局部编辑后处理失败，未返回未受蒙版约束的图片：${errorMessage}` : errorMessage, ...(providerTaskId ? { providerTaskId } : {}) };
    if (logId) await finishGenerationLog(logId, failure).catch(() => undefined); else await appendGenerationLog(failure).catch(() => undefined);
    if (providerPossiblyAccepted) return Response.json({ pending: true, taskId: logId, ...(providerTaskId ? { providerTaskId } : {}), message: failure.error }, { status: 202 });
    return Response.json({ error: failure.error }, { status: cancelled ? 499 : 502 });
  } finally {
    await releaseRuntimeRequest();
    request.signal.removeEventListener('abort', abortFromClient);
  }
}
