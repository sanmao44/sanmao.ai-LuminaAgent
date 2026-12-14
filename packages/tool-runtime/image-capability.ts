import type { ChatMessage } from '../contracts/chat';
import type { ToolCall, RuntimeImage, ToolRuntimeState } from './capability-state';
import type { RuntimeObserver } from '../contracts/observability';
import type { CreativeReviewEvidence, CreativeReviewReport } from '../contracts/creative-review';
import type { CreativeImageReviewer } from '../contracts/creative-review-image';
import { invokeMediaModelCandidates, isSafeMediaInputFallbackError } from '../model-runtime/media';
import type { AgentSavedImageDelivery } from '../contracts/agent-image-delivery';
import type { AgentGeneratedFile } from '../contracts/agent';
import { agentImageVerificationGap, captureAgentImageDelivery } from './image-delivery-capability';

export type ImageCapabilityPorts = {
  observer?: RuntimeObserver;
  latest?: { content?: unknown };
  requestController: AbortController;
  imageToolsAllowed: boolean;
  batchPlanContent?: string;
  isBareImageExecution: (input: string) => boolean;
  extractBatchPrompts: (content: string) => string[];
  fallbackImagePrompt: string;
  requestedImageCapability?: 'generate' | 'edit' | 'reference';
  strictImageEditReference?: boolean;
  latestRefs: readonly Record<string, unknown>[];
  trackedChatCompletion: (provider: unknown, model: string, payload: Record<string, unknown>, signal?: AbortSignal) => Promise<{ choices?: Array<{ message?: { content?: unknown } }> } | null>;
  imageCaptionVisionAvailable?: boolean;
  agentRuntime: { provider: unknown; model: { rawId: string; capabilities?: readonly string[] } };
  requestedAgentImageModelId?: string;
  getRuntimeImageGenerationModel: (id?: string | null) => Promise<{ provider: unknown; model: { id: string; rawId: string; displayName: string } } | null>;
  getRuntimeImageModelForCapability: (id: string | null | undefined, capability: string) => Promise<{ provider: unknown; model: { id: string; rawId: string; displayName: string } } | null>;
  appendGenerationLog: (log: Record<string, unknown>) => Promise<void>;
  sourceForLog: string;
  taskContext: Record<string, unknown>;
  startGenerationLog: (log: Record<string, unknown>) => Promise<string>;
  referenceRecords: readonly Record<string, unknown>[];
  getRuntimeImageModelCandidates: (id: string, capability: string) => readonly RuntimeImage[];
  editImage: (provider: unknown, model: string, input: Record<string, unknown>, signal: AbortSignal) => Promise<RuntimeImage[]>;
  generateImage: (provider: unknown, model: string, input: Record<string, unknown>, signal: AbortSignal) => Promise<RuntimeImage[]>;
  generateImageWithReferences: (provider: unknown, model: string, input: Record<string, unknown>, signal: AbortSignal) => Promise<RuntimeImage[]>;
  persistGenerationResult: (options: Record<string, unknown>) => Promise<{ images: RuntimeImage[] }>;
  reviewImageArtifact?: CreativeImageReviewer;
  localReviewEnabled?: boolean;
  requireVerifiedProjectImage?: boolean;
  deliverImageToProject?: (artifactRef: string, storagePath?: string) => Promise<AgentGeneratedFile | null>;
  onSavedImageDelivery?: (callId: string, receipt: AgentSavedImageDelivery) => void;
  imageDownloadAuth: (provider: unknown) => unknown;
  finishGenerationLog: (id: string, patch: Record<string, unknown>) => Promise<void>;
  latestInstruction?: string;
  agentRunId?: string;
  /** Canvas delivery and explicit prompt delivery use an evidence-based caption. */
  skipCaption?: boolean;
  includeGenerationPrompt?: boolean;
  imageBatchQuantityPreplanned?: boolean;
  executionPublicState: { settings: { imageStoragePath?: string } };
};

export type ImageCapabilityInput = {
  state: ToolRuntimeState & Record<string, unknown>;
  call: ToolCall;
  args: Record<string, unknown>;
  results: ChatMessage[];
  ports: ImageCapabilityPorts;
};

type ImageModelOperation = 'generate' | 'edit' | 'reference-generate';
type ImageModelCandidate = RuntimeImage & { operation: ImageModelOperation };

function imageOperationForCapability(capability: 'generate' | 'edit' | 'reference'): ImageModelOperation {
  return capability === 'reference' ? 'reference-generate' : capability;
}

function imageCandidateKey(candidate: ImageModelCandidate) {
  return `${candidate.model.id}:${candidate.operation}`;
}

function creativeReviewEvidence(report: CreativeReviewReport) {
  return [...report.capability.evidence, ...report.safety.evidence];
}

function hasCreativeReviewFailure(report: CreativeReviewReport) {
  return creativeReviewEvidence(report).some((item) => item.status === 'fail');
}

type ConfirmedCreativeReviewFindings = {
  artifactRef: string;
  mediaKind: CreativeReviewReport['mediaKind'];
  findings: CreativeReviewEvidence[];
};

/** Give the model only actionable evidence while retaining the full report for the UI and internal log. */
function projectConfirmedCreativeReview(report: CreativeReviewReport): ConfirmedCreativeReviewFindings {
  return {
    artifactRef: report.artifactRef,
    mediaKind: report.mediaKind,
    findings: creativeReviewEvidence(report).filter((item) => item.status === 'fail'),
  };
}

function parseRequestedImageQuantity(instruction: string) {
  const number = '(\\d{1,2}|[零一二两三四五六七八九十]{1,3})';
  const explicit = [...instruction.matchAll(new RegExp('(?:共|一共|总共|总计|合计|需要|我想要|我要|(?:请|帮我|麻烦|给我)?(?:生成|制作|绘制|出图|生图|画)(?:给我|一组|一套)?)\\s*' + number + '\\s*张', 'gu'))];
  const initial = instruction.match(new RegExp('^\\s*' + number + '\\s*张', 'u'));
  const raw = explicit.at(-1)?.[1] || initial?.[1];
  if (!raw) return null;
  const digits: Record<string, number> = { 零: 0, 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 };
  const quantity = /^\d+$/.test(raw)
    ? Number(raw)
    : raw === '十'
      ? 10
      : raw.startsWith('十')
        ? 10 + (digits[raw.slice(1)] || 0)
        : raw.includes('十')
          ? (digits[raw[0]] || 0) * 10 + (digits[raw.slice(2)] || 0)
          : digits[raw];
  return Number.isInteger(quantity) && quantity > 0 && quantity <= 20 ? quantity : null;
}

function requestedImageViews(instruction: string) {
  const views: Array<{ key: string; label: string }> = [];
  const viewPattern = /正面|正视|前视|front(?:\s+view)?|侧面|侧视|侧向|侧身|side(?:\s+view)?|背面|背视|后视|背影|后方|back(?:\s+view)?/giu;
  const labels: Record<string, { key: string; label: string }> = {
    正面: { key: 'front', label: '正面视角' }, 正视: { key: 'front', label: '正面视角' }, 前视: { key: 'front', label: '正面视角' }, front: { key: 'front', label: '正面视角' },
    侧面: { key: 'side', label: '侧面视角' }, 侧视: { key: 'side', label: '侧面视角' }, 侧向: { key: 'side', label: '侧面视角' }, 侧身: { key: 'side', label: '侧面视角' }, side: { key: 'side', label: '侧面视角' },
    背面: { key: 'back', label: '背面视角' }, 背视: { key: 'back', label: '背面视角' }, 后视: { key: 'back', label: '背面视角' }, 背影: { key: 'back', label: '背面视角' }, 后方: { key: 'back', label: '背面视角' }, back: { key: 'back', label: '背面视角' },
  };
  for (const match of instruction.matchAll(viewPattern)) {
    const view = labels[match[0].toLocaleLowerCase()];
    if (view && !views.some((item) => item.key === view.key)) views.push(view);
  }
  return views;
}

export function normalizeImagePromptBatch(input: { args: Record<string, unknown>; latestInstruction: string; batchPlanContent?: string; fallbackImagePrompt: string; isBareImageExecution: (value: string) => boolean; extractBatchPrompts: (value: string) => string[]; honorRequestedQuantity?: boolean }) {
  const { args, latestInstruction, batchPlanContent, fallbackImagePrompt, isBareImageExecution, extractBatchPrompts } = input;
  const requestedPrompts = Array.isArray(args.prompts) ? args.prompts.map((value: unknown) => String(value || '').trim()).filter(Boolean).slice(0, 20) : [];
  const deterministicBatchPrompts = batchPlanContent && (isBareImageExecution(latestInstruction) || /(?:套图|详情图|批量生图|批量出图|一套图|一组图|系列图|多张图|组图)/i.test(latestInstruction)) ? extractBatchPrompts(batchPlanContent) : [];
  const modelPrompts = deterministicBatchPrompts.length ? deterministicBatchPrompts : requestedPrompts;
  const quantity = input.honorRequestedQuantity === false ? null : parseRequestedImageQuantity(latestInstruction);
  const views = quantity ? requestedImageViews(latestInstruction) : [];
  const onePrompt = modelPrompts[0] || String(args.prompt || '').trim() || fallbackImagePrompt;
  // A clear user-specified count outranks a model's single-image count. Splitting
  // it into count=1 prompt jobs also works with providers that ignore count > 1.
  const quantityPrompts = quantity
    ? quantity === 1
      ? [onePrompt]
      : views.length === quantity
        ? views.map((view, index) => (modelPrompts[index] || onePrompt) + '\n\n独立图片视角：' + view.label + '。只呈现此角度的一张完整图片；保持同一主体、参考图中的身份特征和整体风格，不得把多个视角拼在同一张图内。')
        : modelPrompts.length >= quantity
          ? modelPrompts.slice(0, quantity)
          : Array.from({ length: quantity }, (_unused, index) => {
            const itemPrompt = modelPrompts[index] || onePrompt;
            return index < modelPrompts.length
              ? itemPrompt
              : itemPrompt + '\n\n请单独生成同主题的第 ' + (index + 1) + ' 张图片；与同批其他图片保持主体和整体风格一致，同时呈现不同构图或视觉细节，禁止拼图或把多张图片合成一张。';
          })
    : [];
  const effectiveRequestedPrompts = quantityPrompts.length ? quantityPrompts : modelPrompts;
  const prompts = effectiveRequestedPrompts.length ? effectiveRequestedPrompts : [!args.prompt || isBareImageExecution(String(args.prompt)) ? fallbackImagePrompt : String(args.prompt)];
  return { requestedPrompts, effectiveRequestedPrompts, prompts, prompt: prompts[0], requestedQuantity: quantity, count: effectiveRequestedPrompts.length ? 1 : Math.max(1, Math.min(8, Number(args.count || 1))) };
}

export async function executeImageCapability(input: ImageCapabilityInput): Promise<{ results: ChatMessage[] }> {
  const { state, call, args, results } = input;
  if (!input.ports?.imageToolsAllowed) return { results };
  const {
    observer, latest, requestController, imageToolsAllowed, batchPlanContent,
    isBareImageExecution, extractBatchPrompts, fallbackImagePrompt, requestedImageCapability, strictImageEditReference, latestRefs,
    trackedChatCompletion, imageCaptionVisionAvailable, agentRuntime, requestedAgentImageModelId, getRuntimeImageGenerationModel,
    getRuntimeImageModelForCapability, appendGenerationLog, sourceForLog, taskContext, startGenerationLog,
    referenceRecords, getRuntimeImageModelCandidates, editImage, generateImage, generateImageWithReferences,
    persistGenerationResult, imageDownloadAuth, finishGenerationLog, reviewImageArtifact, localReviewEnabled, deliverImageToProject, onSavedImageDelivery, latestInstruction, agentRunId, skipCaption, includeGenerationPrompt, imageBatchQuantityPreplanned, executionPublicState,
  } = input.ports;
  let { generated, preparedCaption, batchItems, generations } = state;
      const startedAt = Date.now();
      const promptBatch = normalizeImagePromptBatch({ args, latestInstruction: latestInstruction || '', batchPlanContent, fallbackImagePrompt, isBareImageExecution, extractBatchPrompts, honorRequestedQuantity: !imageBatchQuantityPreplanned });
      const { effectiveRequestedPrompts, prompts, prompt, count } = promptBatch;
      const aspectRatio = String(
        latestInstruction?.match(/\b(?:1:1|2:3|3:2|3:4|4:3|9:16|16:9|21:9)\b/g)?.at(-1)
          || fallbackImagePrompt.match(/\b(?:1:1|2:3|3:2|3:4|4:3|9:16|16:9|21:9)\b/g)?.at(-1)
          || args.aspectRatio
          || '自动',
      );
      // Reference generation is a distinct operation; its provider adapter
      // chooses the correct native image-input contract without changing task semantics.
      const requestedMode = requestedImageCapability
        ? requestedImageCapability === 'edit' ? 'edit' : 'generate'
        : call.function?.name === 'image_edit' ? 'edit' : 'generate';
      if (latestRefs.some((reference: { kind?: string }) => reference.kind === 'video')) {
        results.push({ role: 'tool', tool_call_id: call.id, content: JSON.stringify({ ok: false, error: '图片模型不能接收视频引用；请改用视频生成输入或移除视频引用。' }) });
        return { results };
      }
      // Model selection is controlled by the client/system settings. Never let
      // the language model override the configured default through tool args.
      const requestedImageModelId = requestedAgentImageModelId;
      const requestedCapability = requestedImageCapability || (requestedMode === 'edit' ? 'edit' : 'generate');
      const imageReferences = latestRefs.flatMap((reference) =>
        reference.kind === 'image' && typeof reference.url === 'string' ? [reference.url] : []);
      const hasImageReferences = imageReferences.length > 0;
      // An edit cannot be performed without source pixels. Keep the task moving
      // with a clearly labeled text-to-image result instead of returning a
      // tool error or pretending the original image was edited.
      const requiredImageCapability = requestedCapability !== 'generate' && !hasImageReferences
        ? 'generate'
        : requestedCapability;
      const requestedOperation = requestedCapability === 'reference'
        ? 'reference-generate'
        : requestedCapability;
      const strategyCapabilities: Array<'edit' | 'reference' | 'generate'> = requiredImageCapability === 'edit'
        ? strictImageEditReference ? ['edit', 'reference'] : ['edit', 'reference', 'generate']
        : requiredImageCapability === 'reference' ? ['reference', 'generate'] : ['generate'];
      let imageRuntime: ImageModelCandidate | null = null;
      for (const capability of strategyCapabilities) {
        const runtime = capability === 'generate'
          ? await getRuntimeImageGenerationModel(requestedImageModelId)
          : await getRuntimeImageModelForCapability(requestedImageModelId, capability);
        if (runtime) {
          imageRuntime = { ...runtime, operation: imageOperationForCapability(capability) };
          break;
        }
        if (requestedImageModelId !== 'auto') {
          const automatic = capability === 'generate'
            ? await getRuntimeImageGenerationModel('auto')
            : await getRuntimeImageModelForCapability('auto', capability);
          if (automatic) {
            imageRuntime = { ...automatic, operation: imageOperationForCapability(capability) };
            break;
          }
        }
      }
      if (!imageRuntime) {
        const diagnosis = strictImageEditReference
          ? '无法读取上一张图片或当前没有兼容的图片编辑模型；为避免误生成另一张无关图片，本轮未生成。请重新附上要修改的图片后重试。'
          : '当前模型库没有可用的图片生成或图片处理模型。请检查图片模型是否已启用、已发布，所属服务商是否可用。';
        await appendGenerationLog({ status: 'error', mode: requestedMode, operation: requiredImageCapability, source: sourceForLog, prompt, aspectRatio, count, durationMs: Date.now() - startedAt, error: '没有可用的图片模型', ...taskContext }).catch(() => undefined);
        results.push({ role: 'tool', tool_call_id: call.id, content: JSON.stringify({ ok: false, error: diagnosis, diagnosis }) });
        return { results };
      }
      let operation: ImageModelOperation = imageRuntime.operation;
      let mode: 'generate' | 'edit' = operation === 'edit' ? 'edit' : 'generate';
      let selectedImageRuntime: ImageModelCandidate = imageRuntime;
      const mediaLogId = await startGenerationLog({
        mode,
        operation,
        taskKind: 'media',
        source: sourceForLog,
        prompt,
        aspectRatio,
        modelId: selectedImageRuntime.model.id,
        modelName: selectedImageRuntime.model.displayName,
        providerName: String((selectedImageRuntime.provider as { name?: unknown }).name || ''),
        count,
        ...taskContext,
      }).catch(() => null);
      let imageReferenceRejected = false;
      try {
        const images: RuntimeImage[] = [];
        const batchId = effectiveRequestedPrompts.length > 1 ? `agent-batch-${Date.now()}-${Math.random().toString(36).slice(2, 8)}` : undefined;
        const initialRuntime = imageRuntime;
        const runPrompt = async (itemPrompt: string, promptIndex: number) => {
          let itemRuntime = initialRuntime;
          const providerOperationId = `${agentRunId || 'agent-request'}-image-${promptIndex + 1}`;
          const providerStartedAt = Date.now();
          void observer?.emit({ operationId: providerOperationId, kind: 'provider', phase: 'started', at: providerStartedAt, identity: String((initialRuntime.provider as { name?: unknown }).name || 'image') });
          try {
            const itemImages = await invokeMediaModelCandidates(
              initialRuntime,
              async () => {
                const fallbacks: ImageModelCandidate[] = [];
                const seen = new Set<string>([imageCandidateKey(initialRuntime)]);
                for (const capability of strategyCapabilities) {
                  const candidates = await getRuntimeImageModelCandidates(requestedAgentImageModelId || 'auto', capability);
                  for (const candidate of candidates) {
                    if (candidate.model.capabilities && !candidate.model.capabilities.includes(capability)) continue;
                    const planned = { ...candidate, operation: imageOperationForCapability(capability) };
                    const key = imageCandidateKey(planned);
                    if (seen.has(key)) continue;
                    seen.add(key);
                    fallbacks.push(planned);
                  }
                }
                return fallbacks;
              },
              async (candidate: typeof initialRuntime) => {
                itemRuntime = candidate;
                const candidateImages = candidate.operation === 'edit'
                  ? editImage(candidate.provider, candidate.model.rawId, { prompt: itemPrompt, aspectRatio, count, references: imageReferences, fidelity: 'high' }, requestController.signal)
                  : candidate.operation === 'reference-generate'
                    ? generateImageWithReferences(candidate.provider, candidate.model.rawId, { prompt: itemPrompt, aspectRatio, count, references: imageReferences }, requestController.signal)
                    : generateImage(candidate.provider, candidate.model.rawId, {
                      prompt: itemPrompt,
                      aspectRatio,
                      count,
                      references: requestedCapability === 'generate' ? imageReferences : [],
                    }, requestController.signal);
                const images = await candidateImages;
                if (!images.length) {
                  throw Object.assign(new Error('图片模型没有返回可交付图片'), { mediaModelNoOutput: true });
                }
                return images;
              },
              { allowFallbackBeforeProviderSubmission: true, candidateKey: imageCandidateKey },
            );
            void observer?.emit({ operationId: providerOperationId, kind: 'provider', phase: 'completed', at: Date.now(), durationMs: Date.now() - providerStartedAt, status: 'completed', identity: String((itemRuntime.provider as { name?: unknown }).name || 'image') });
            return itemImages.map((image: RuntimeImage) => ({
              ...image,
              itemRuntime,
              ...(batchId ? { batchId, batchIndex: promptIndex, batchTotal: prompts.length, batchPrompt: itemPrompt } : {}),
            }));
          } catch (error) {
            void observer?.emit({ operationId: providerOperationId, kind: 'provider', phase: 'failed', at: Date.now(), durationMs: Date.now() - providerStartedAt, status: 'failed', identity: String((itemRuntime.provider as { name?: unknown }).name || 'image'), errorClass: error instanceof Error ? error.name : 'UnknownError' });
            throw error;
          }
        };
        const resultsByPrompt: RuntimeImage[][] = Array.from({ length: prompts.length }, () => []);
        let nextPromptIndex = 0;
        const worker = async () => {
          while (true) {
            const promptIndex = nextPromptIndex;
            nextPromptIndex += 1;
            if (promptIndex >= prompts.length) return;
            try {
              resultsByPrompt[promptIndex] = await runPrompt(prompts[promptIndex], promptIndex);
              batchItems.push({
                batchId: batchId || `agent-single-${Date.now()}`,
                index: promptIndex,
                total: prompts.length,
                prompt: prompts[promptIndex],
                status: 'succeeded',
                imageCount: resultsByPrompt[promptIndex].length,
              });
            } catch (error) {
              if (strictImageEditReference && isSafeMediaInputFallbackError(error)) imageReferenceRejected = true;
              if ((error as { providerPossiblyAccepted?: boolean; providerAcceptedTask?: boolean } | null)?.providerPossiblyAccepted
                || (error as { providerAcceptedTask?: boolean } | null)?.providerAcceptedTask) throw error;
              resultsByPrompt[promptIndex] = [];
              batchItems.push({
                batchId: batchId || `agent-single-${Date.now()}`,
                index: promptIndex,
                total: prompts.length,
                prompt: prompts[promptIndex],
                status: 'failed',
                error: error instanceof Error ? error.message : '图片生成失败',
              });
            }
          }
        };
        try {
          await Promise.all(Array.from({ length: Math.min(2, prompts.length) }, () => worker()));
        } catch (error) {
          if ((error as { providerPossiblyAccepted?: boolean; providerAcceptedTask?: boolean } | null)?.providerPossiblyAccepted
            || (error as { providerAcceptedTask?: boolean } | null)?.providerAcceptedTask) {
            const pendingTaskId = String((error as { providerTaskId?: unknown }).providerTaskId || '') || undefined;
            const unconfirmedPatch = { status: 'error' as const, mode: mode as 'generate' | 'edit', operation, taskKind: 'media' as const, source: sourceForLog, prompt, aspectRatio, modelId: selectedImageRuntime.model.id, modelName: selectedImageRuntime.model.displayName, providerName: String((selectedImageRuntime.provider as { name?: unknown }).name || ''), count, durationMs: Date.now() - startedAt, errorCode: 'provider_result_unconfirmed', error: '图片生成结果未核验；服务商可能已接收，但没有返回可交付图片。为避免重复计费，本轮没有自动重试。', ...(pendingTaskId ? { providerTaskId: pendingTaskId } : {}), ...taskContext };
            if (mediaLogId) await finishGenerationLog(mediaLogId, unconfirmedPatch).catch(() => undefined);
            else await appendGenerationLog(unconfirmedPatch).catch(() => undefined);
          }
          throw error;
        }
        images.push(...resultsByPrompt.flat());
        if (!images.length) {
          const details = batchItems
            .filter((item) => item.status === 'failed' && item.error)
            .sort((a, b) => Number(a.index) - Number(b.index))
            .map((item) => `${Number(item.index) + 1}：${String(item.error)}`)
            .join('；');
          throw Object.assign(new Error(details
            ? `图片服务未返回可交付结果：${details}`
            : '图片服务没有返回图片，本轮未生成成功'), {
            imageReferenceRejected: strictImageEditReference && imageReferenceRejected,
          });
        }
        const successfulRuntime = images.find((image) => image.itemRuntime)?.itemRuntime;
        if (successfulRuntime) {
          selectedImageRuntime = successfulRuntime as ImageModelCandidate;
          operation = selectedImageRuntime.operation;
          mode = operation === 'edit' ? 'edit' : 'generate';
        }
        if (skipCaption || includeGenerationPrompt) {
          const usedRequestedOperation = operation === requestedOperation;
          const status = usedRequestedOperation
            ? '图片已按当前请求生成。'
            : operation === 'reference-generate'
              ? '已自动切换到参考图生成模型，基于所选图片生成了新图。'
              : operation === 'generate'
                ? !hasImageReferences && requestedOperation === 'edit'
                  ? '本轮没有可用的原图素材，已按描述生成新图；该结果不是对原图的直接编辑。'
                  : '当前没有可用的图片编辑接口，已自动切换到生图模型生成新图；该结果不是对原图的直接编辑。'
                : '已自动切换到兼容的图片模型完成处理。';
          const usedPrompts = prompts.filter((_prompt, index) => resultsByPrompt[index].length > 0);
          preparedCaption = Promise.resolve(includeGenerationPrompt && usedPrompts.length
            ? [status, '实际使用的图片提示词', ...usedPrompts].join('\n\n')
            : status);
        }
        if (requestController.signal.aborted && !images.length) throw requestController.signal.reason || new Error('AGENT_CANCELLED');
        const providerFinishedAt = Date.now();
        const stored = await persistGenerationResult({
          images,
          storagePath: executionPublicState.settings.imageStoragePath,
          startedAt,
          providerFinishedAt,
          downloadAuth: imageDownloadAuth(selectedImageRuntime.provider),
          ...(mediaLogId ? { logId: mediaLogId } : { log: { mode, operation, taskKind: 'media' as const, source: sourceForLog, prompt, aspectRatio, modelId: selectedImageRuntime.model.id, modelName: selectedImageRuntime.model.displayName, providerName: String((selectedImageRuntime.provider as { name?: unknown }).name || ''), count, references: referenceRecords.length ? referenceRecords : undefined, ...taskContext } }),
        });
        if (!stored.images.length) throw new Error('图片结果未能保存，本轮没有可交付的图片');
        if (!preparedCaption && !skipCaption && !includeGenerationPrompt) {
          // The UI continues from the last image in a multi-image assistant
          // message, so suggestions must describe that same image.
          const savedImageUrl = String(stored.images.at(-1)?.url || '').trim();
          const canInspectImage = imageCaptionVisionAvailable
            ?? (agentRuntime.model.capabilities?.includes('vision') === true);
          const captionText = `用户意图：${String(latest?.content || '').slice(0, 1200)}\n已确认的图片提示词：${prompt.slice(0, 4000)}`;
          const unavailableCaption = canInspectImage
            ? '图片已保存。图片视觉分析暂时失败，因此没有生成基于图片内容的延展方向。'
            : '图片已保存。当前没有可用的视觉模型，未生成基于图片内容的延展方向。';
          if (!canInspectImage || !savedImageUrl) {
            preparedCaption = Promise.resolve(unavailableCaption);
          } else {
            const captionContent = [
              { type: 'text' as const, text: `${captionText}\n\n请先观察这张已生成图片，再完成下面任务。` },
              { type: 'image_url' as const, image_url: { url: savedImageUrl } },
            ];
            preparedCaption = trackedChatCompletion(agentRuntime.provider, agentRuntime.model.rawId, {
            messages: [
              { role: 'system', content: '你正在为一张刚生成的图片提供后续编辑建议。必须实际查看随消息提供的图片，再写一段简短中文创作说明。末尾添加“下一版可尝试方向”小标题，并用 1.、2.、3. 的有序列表列出恰好 3 个互不重复、具体且可直接用于基于当前图片继续修改的方向。三条分别针对不同的可见特征，例如主体动作或细节、构图或镜头、环境或光影；不要套用固定模板，不要假装看到了图中不可见的内容。使用自然、精炼的 Markdown。' },
              { role: 'user', content: captionContent },
            ],
            tool_choice: 'none',
            }, requestController.signal)
              .then((result: { choices?: Array<{ message?: { content?: unknown } }> } | null) => String(result?.choices?.[0]?.message?.content || '').trim() || unavailableCaption)
              .catch((error: unknown) => {
                if (requestController.signal.aborted) throw requestController.signal.reason || error;
                return unavailableCaption;
              });
          }
        }
        const generatedImageOutputs: Array<Record<string, unknown>> = stored.images.map((image: RuntimeImage, index: number) => {
          const itemRuntime = images[index]?.itemRuntime || selectedImageRuntime;
          return {
            ...image,
            modelId: itemRuntime.model.id,
            modelName: itemRuntime.model.displayName,
            providerName: String((itemRuntime.provider as { name?: unknown }).name || ''),
            ...(batchId ? {
              batchId,
              batchIndex: images[index]?.batchIndex,
              batchTotal: prompts.length,
              batchPrompt: images[index]?.batchPrompt || prompt,
              batchStatus: 'succeeded',
            } : {}),
          };
        });
        generated.push(...generatedImageOutputs);
        generations.push({ prompt, aspectRatio, modelId: selectedImageRuntime.model.id, modelName: selectedImageRuntime.model.displayName, providerName: String((selectedImageRuntime.provider as { name?: unknown }).name || ''), mode });
        // The original saved image remains untouched; an accepted local ratio correction is a separate derived artifact.
        const reviewSingleImageLocally = localReviewEnabled === true && stored.images.length === 1 && prompts.length === 1 && count === 1;
        const creativeReviews = reviewImageArtifact
          ? await Promise.all(stored.images.map((image, index) => reviewImageArtifact({
            artifactRef: String(image?.url || ''),
            expectedAspectRatio: aspectRatio,
            storagePath: executionPublicState.settings.imageStoragePath,
            brief: String(latestInstruction || '').slice(0, 4000),
            generationPrompt: String(images[index]?.batchPrompt || prompt).slice(0, 4000),
            autoCorrectAspectRatio: true,
            signal: requestController.signal,
            ...(reviewSingleImageLocally ? { localReview: {
              edit: requestedCapability === 'edit',
              ...(operation === 'edit' && imageReferences.length === 1 ? { editReference: imageReferences[0] } : {}),
            } } : {}),
          })))
          : [];
        creativeReviews.forEach((report, index) => {
          if (!generatedImageOutputs[index]) return;
          const hasCorrection = report.capability.evidence.some((item) => item.dimension === 'aspect_ratio_correction' && item.status === 'pass');
          if (reviewSingleImageLocally || hasCreativeReviewFailure(report) || hasCorrection) generatedImageOutputs[index].creativeReview = report;
          const correction = report.capability.evidence.find((item) => item.dimension === 'aspect_ratio_correction' && item.status === 'pass');
          if (correction && report.artifactRef !== String(stored.images[index]?.url || '')) {
            generatedImageOutputs[index].url = report.artifactRef;
          }
        });
        requestController.signal.throwIfAborted();
        const candidateOnly = input.ports.requireVerifiedProjectImage && reviewSingleImageLocally
          && agentImageVerificationGap(String(generatedImageOutputs[0].url || ''), creativeReviews[0]);
        const projectFiles = deliverImageToProject && !candidateOnly
          ? await Promise.all(generatedImageOutputs.map((image) => deliverImageToProject(String(image.url || ''), executionPublicState.settings.imageStoragePath)))
          : [];
        for (const file of projectFiles) if (file) state.generatedFiles.push(file);
        if (reviewSingleImageLocally && preparedCaption && creativeReviews.some(hasCreativeReviewFailure)) {
          const captionPromise = preparedCaption as Promise<string>;
          preparedCaption = captionPromise.then((caption: string) => `${caption}\n\n已保存图片，但自检发现问题，不能标为验收通过；请查看实测证据。本轮未重新生成。`);
        }
        if (mediaLogId && creativeReviews.length) {
          const logged = await finishGenerationLog(mediaLogId, {
            creativeReview: creativeReviews,
            imageUrls: generatedImageOutputs.map((image) => String(image.url || '')).filter(Boolean),
          }).then(() => true, () => false);
          if (logged && onSavedImageDelivery && call.id && prompts.length === 1 && count === 1 && creativeReviews.length === 1 && generatedImageOutputs.length === 1) {
            const output = generatedImageOutputs[0];
            const receipt = captureAgentImageDelivery({
              report: creativeReviews[0], artifactRef: String(output.url || ''), generationTaskId: mediaLogId,
              projectFile: projectFiles[0] || undefined,
              modelId: String(output.modelId || ''), modelName: String(output.modelName || ''), providerName: String(output.providerName || ''),
            });
            if (receipt) onSavedImageDelivery(call.id, receipt);
          }
        }
        // Return the verified corrected ref only when the adapter recorded its explicit correction evidence.
        const storedRefs = generatedImageOutputs.map((image) => String(image.url || '')).filter(Boolean);
        // The full report remains available to the validator-backed UI and internal log.
        // Only the model-facing tool result gets a failure-only projection.
        const confirmedCreativeReviewFindings = creativeReviews
          .filter(hasCreativeReviewFailure)
          .map(projectConfirmedCreativeReview);
        const confirmedCreativeReviewCorrections = creativeReviews.flatMap((report) => {
          const correction = report.capability.evidence.find((item) => item.dimension === 'aspect_ratio_correction' && item.status === 'pass');
          return correction ? [{ artifactRef: report.artifactRef, correction }] : [];
        });
        results.push({
          role: 'tool',
          tool_call_id: call.id,
          content: JSON.stringify({
            ok: true,
            count: images.length,
            ...(batchItems.length ? { batchItems: batchItems.filter((item) => !batchId || item.batchId === batchId).sort((a, b) => Number(a.index) - Number(b.index)) } : {}),
            model: selectedImageRuntime.model.displayName,
            mode,
            ...(storedRefs.length
              ? {
                images: storedRefs.map((ref: string) => ({ ref })),
                ...(confirmedCreativeReviewFindings.length ? { creativeReviewFindings: confirmedCreativeReviewFindings } : {}),
                ...(confirmedCreativeReviewCorrections.length ? { creativeReviewCorrections: confirmedCreativeReviewCorrections } : {}),
                instruction: '要把这些图放进 Word/PPT 时，把 ref 原样传给 document_generate 或 presentation_generate，不要自己编 ref。',
              }
              : {}),
          }),
        });
      } catch (error) {
        const possiblyAccepted = Boolean((error as { providerPossiblyAccepted?: boolean; providerAcceptedTask?: boolean } | null)?.providerPossiblyAccepted || (error as { providerAcceptedTask?: boolean } | null)?.providerAcceptedTask);
        const pendingProviderTaskId = possiblyAccepted
          ? String((error as { providerTaskId?: unknown } | null)?.providerTaskId || '').trim()
          : '';
        if (requestController.signal.aborted && !possiblyAccepted) {
          if (requestController.signal.aborted) throw requestController.signal.reason || error;
        }
        const providerError = error instanceof Error ? error.message : '图片工具失败';
        const referenceUnreadable = strictImageEditReference
          && ((error as { imageReferenceRejected?: unknown } | null)?.imageReferenceRejected === true
            || isSafeMediaInputFallbackError(error));
        const message = possiblyAccepted
          ? '图片生成结果未核验：' + providerError + '。服务商可能已接收任务；为避免重复计费，本轮没有自动重试。'
          : referenceUnreadable
            ? '上一张图片无法读取或格式不受支持；本轮没有退化成无参考生图。请重新附上要修改的图片后重试。'
            : providerError;
        const failurePatch = { status: 'error' as const, mode: mode as 'generate' | 'edit', operation, taskKind: 'media' as const, source: sourceForLog, prompt, aspectRatio, modelId: selectedImageRuntime.model.id, modelName: selectedImageRuntime.model.displayName, providerName: String((selectedImageRuntime.provider as { name?: unknown }).name || ''), count, durationMs: Date.now() - startedAt, error: message, ...(possiblyAccepted ? { errorCode: 'provider_result_unconfirmed' } : {}), ...(pendingProviderTaskId ? { providerTaskId: pendingProviderTaskId } : {}), ...taskContext };
        if (mediaLogId) await finishGenerationLog(mediaLogId, failurePatch).catch(() => undefined);
        else await appendGenerationLog(failurePatch).catch(() => undefined);
        // The media log is the durable task record that the Canvas recovery
        // endpoint can query. Keep it separate from the Agent run id carried
        // in taskContext: those ids represent different lifecycles.
        results.push({ role: 'tool', tool_call_id: call.id, content: JSON.stringify({
          ok: false,
          pending: false,
          error: message,
          ...(possiblyAccepted ? { errorCode: 'provider_result_unconfirmed' } : {}),
          ...(possiblyAccepted && mediaLogId ? {
            generationTaskId: mediaLogId,
            mediaLogId,
          } : {}),
          ...(pendingProviderTaskId ? { providerTaskId: pendingProviderTaskId } : {}),
          ...(batchItems.length ? { batchItems } : {}),
        }) });
      }

  Object.assign(state, { generated, preparedCaption, batchItems, generations });
  return { results };
}
