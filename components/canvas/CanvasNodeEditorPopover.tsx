"use client";

import WorkspaceIcon from "@/components/WorkspaceIcon";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ClipboardEvent as ReactClipboardEvent,
  type CSSProperties,
  type RefObject,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { CANVAS_Z_INDEX } from "@/lib/canvas/layers";
import { notifyCanvasNodeEditorOverlayPositionChange } from "@/components/canvas/overlay-events";
import { incomingReferences, isCanvasReadyImageSource, nodeSize } from "@/lib/canvas/model";
import { canvasImageReferencesForContinuation } from "@/lib/canvas/reference-edges";
import { resolveCanvasVideoInputs } from "@/lib/canvas/references";
import type { CanvasThreeDReferenceSlot } from "@/lib/canvas/three-d-references";
import { canvasVideoTargetHasImageReference, variantRequirementsFor } from "@/lib/canvas/node-editor";
import type {
  CanvasAudioGenerationMeta,
  CanvasAudioDraft,
  CanvasAudioTranscriptionDraft,
  CanvasAudioTranscriptionMeta,
  CanvasAudioMusicDraft,
  CanvasAudioMusicTask,
  CanvasThreeDDraft,
  CanvasThreeDTaskSnapshot,
  CanvasDocument,
  CanvasGenerationParams,
  CanvasInputRole,
  CanvasMaskState,
  CanvasNode,
  CanvasRuntimeState,
  CanvasUpscaleParams,
} from "@/lib/canvas/types";
import type { CanvasReferenceDraft, CanvasReuseDraft } from "@/lib/canvas/reuse";
import {
  projectDefaultReferenceMode,
  type GenerationReference,
  type ProjectVisualReference,
} from "@/lib/canvas/project-visual-references";
import { BUILTIN_IMAGE_PRESETS, type CustomImagePreset, type ImagePreset, visibleImagePresetPrompt } from "@/lib/creation/image-presets";
import { IMAGE_QUALITY_OPTIONS, resolveAvailableCreationModel, type CreationSettings, type VideoCreationSettings } from "@/lib/creation/settings";
import { requestPromptOptimization } from "@/lib/creation/agent";
import { canvasNodeSupportsImagePresets } from "@/lib/canvas/image-presets";
import { canvasUpscaleTaskIdentityMissing, canvasUpscaleTaskRequiresRecovery } from "@/lib/canvas/task-recovery";
import {
  canvasZoomResponsiveNodeEditorWidth,
  placeCanvasNodeEditor,
} from "@/lib/canvas/editor-layout";
import { canvasVisibleStageWidth } from "@/lib/canvas/menu-layout";
import { defaultDraftMediaLabel, nodeLabel } from "@/lib/canvas/menu-labels";
import { replaceNaturalReferenceLabels, resolveCreativeReferenceRoles } from "@/lib/creative-references";
import {
  canvasCurrentImageReferenceDefault,
  canvasImageRequestCapabilities,
  canvasImageRequestOperation,
} from "@/lib/canvas/image-reference-request";
import { modelSupportsCapabilityRequirements } from "@/lib/model-picker";
import { MAX_IMAGE_REFERENCES, type ImageRequestMode } from "@/packages/contracts/creative";
import { getVideoModelLimits, type VideoModelInputContext } from "@/lib/video-model-limits";
import type { ModelCapability } from "@/lib/types";
import { canvasMentionOption } from "@/components/canvas/mention-options";
import CanvasReferenceDraftStrip from "@/components/CanvasReferenceDraftStrip";
import CreationParameterEditor from "@/components/CreationParameterEditor";
import ModelPicker from "@/components/ModelPicker";
import OneTakeDurationPicker from "@/components/OneTakeDurationPicker";
import CanvasAudioNodePanel from "@/components/canvas/CanvasAudioNodePanel";
import { CanvasGeneratorHelp, CanvasVariantRequirementsEditor } from "@/components/canvas/CanvasVariantEditors";
import CanvasImagePresetControl, { CanvasImagePresetBadge } from "@/components/canvas/CanvasImagePresetControl";
import CanvasMaskSummary from "@/components/canvas/CanvasMaskSummary";
import CanvasNodeReferenceStrip from "@/components/canvas/CanvasNodeReferenceStrip";
import CanvasProjectReferencePreview from "@/components/canvas/CanvasProjectReferencePreview";
import CanvasUpscaleSettingsPanel from "@/components/canvas/CanvasUpscaleSettingsPanel";
import CanvasThreeDNodePanel from "@/components/canvas/CanvasThreeDNodePanel";
import ReferenceMentionEditor from "@/components/ReferenceMentionEditor";

export type CanvasNodeEditorPopoverProps = {
  smartVariantAction?: ReactNode;
  node: CanvasNode;
  document: CanvasDocument;
  stageRef: RefObject<HTMLDivElement | null>;
  runtime: CanvasRuntimeState | null;
  editorPrompt: string;
  editorParams?: CanvasGenerationParams;
  imagePresets: CustomImagePreset[];
  onImagePresetSelect: (preset: ImagePreset | CustomImagePreset) => void;
  onImagePresetClear: () => void;
  onSaveImagePreset: (preset: CustomImagePreset) => void;
  onImportImagePresets: (presets: CustomImagePreset[]) => void;
  onDeleteImagePreset: (presetId: string) => void;
  currentImageReference?: boolean;
  projectVisualReferences?: readonly ProjectVisualReference[];
  onCurrentImageReferenceChange?: (value: boolean) => void;
  maskState?: CanvasMaskState;
  onLocalEdit?: () => void;
  onLocalEditRemove?: () => void;
  onToggleEditor: (node: CanvasNode) => void;
  onGenerate: (
    node: CanvasNode,
    options?: { useCurrentImageAsReference?: boolean; presetId?: string; presetName?: string; excludedProjectReferenceAssetIds?: string[] },
  ) => void;
  onRecoverUpscale: (node: CanvasNode) => void;
  onOneTake: (node: CanvasNode, durationSeconds: number) => void;
  onNotify: (message: string, kind?: "ok" | "error") => void;
  onEditorPromptChange: (node: CanvasNode, value: string) => void;
  onEditorParamsChange: (node: CanvasNode, settings: CreationSettings) => void;
  onVideoInputModeChange: (node: CanvasNode) => void;
  onVariantRequirementsChange: (node: CanvasNode, value: string) => void;
  onReferenceReorder: (ownerId: string, draggedId: string, targetId: string) => void;
  onReferenceRemove: (ownerId: string, sourceId: string) => void;
  onReferenceDrop: (ownerId: string, sourceId: string, role: CanvasInputRole) => void;
  onAddReferenceFiles: (ownerId: string, files: File[]) => void;
  onPickFromCanvas?: (role?: CanvasInputRole) => void;
  onPickThreeDImage?: (slot: CanvasThreeDReferenceSlot) => void;
  onRestoreAutomatic: (targetId: string) => void;
  branchDraft?: CanvasReuseDraft | null;
  onDraftReferenceFiles?: (files: File[]) => void;
  onDraftReferenceRemove?: (id: string) => void;
  onDraftReferenceReorder?: (from: number, to: number) => void;
  onDraftReferenceNodeDrop?: (nodeId: string) => void;
  onDraftReferencePreview?: (reference: CanvasReferenceDraft) => void;
  onDraftReferencePaste?: () => void;
  editorContexts: CanvasNode[];
  onTextPreview: (node: CanvasNode) => void;
  mentionCandidates: CanvasNode[];
  onOutputPreview: (node: CanvasNode) => void;
  upscaleParams?: CanvasUpscaleParams;
  upscaleSourceUrl?: string;
  onUpscaleParamsChange?: (params: CanvasUpscaleParams) => void;
  onReplaceAudio: (nodeId: string, file: File, generation?: CanvasAudioGenerationMeta) => Promise<boolean>;
  onSpeechDraftChange: (nodeId: string, draft: CanvasAudioDraft) => void;
  onTranscriptionDraftChange: (nodeId: string, draft: CanvasAudioTranscriptionDraft) => void;
  onTranscriptionChange: (nodeId: string, result: CanvasAudioTranscriptionMeta) => void;
  onMusicDraftChange: (nodeId: string, draft: CanvasAudioMusicDraft) => void;
  onSoundEffectDraftChange: (nodeId: string, draft: CanvasAudioMusicDraft) => void;
  onMusicTaskChange: (nodeId: string, task: CanvasAudioMusicTask) => void;
  onAudioDurationChange: (nodeId: string, durationSeconds: number) => void;
  onThreeDDraftChange: (nodeId: string, draft: CanvasThreeDDraft) => void;
  onThreeDTaskChange: (nodeId: string, task: CanvasThreeDTaskSnapshot) => void;
  projectId?: string;
  canvasId?: string;
  resolveInputRoles: (document: CanvasDocument, targetId: string) => ReadonlyMap<string, CanvasInputRole | undefined>;
  resolveVideoCapabilities: (settings: VideoCreationSettings, runtime: CanvasRuntimeState | null) => { supportsAudio: boolean };
};

function videoModelInputForDrafts(
  inputMode: VideoCreationSettings["inputMode"],
  references: readonly CanvasReferenceDraft[],
): VideoModelInputContext {
  const counts = references.reduce(
    (result, reference) => {
      if (reference.kind === "image") result.images += 1;
      if (reference.kind === "video") result.videos += 1;
      if (reference.kind === "audio") result.audios += 1;
      return result;
    },
    { images: 0, videos: 0, audios: 0 },
  );
  return {
    hasFirstFrame:
      (inputMode === "first-frame" || inputMode === "frames") &&
      counts.images > 0,
    hasLastFrame: inputMode === "frames" && counts.images > 1,
    referenceImageCount: inputMode === "reference" ? counts.images : 0,
    referenceVideoCount: inputMode === "text" ? 0 : counts.videos,
    audioCount: inputMode === "reference" ? counts.audios : 0,
  };
}

function CanvasNodeEditorPopover({
  smartVariantAction,
  node,
  document,
  stageRef,
  runtime,
  editorPrompt,
  editorParams,
  maskState,
  onLocalEdit,
  onLocalEditRemove,
  onToggleEditor,
  onGenerate,
  onRecoverUpscale,
  projectVisualReferences = [],
  onOneTake,
  onNotify,
  onEditorPromptChange,
  onEditorParamsChange,
  onVideoInputModeChange,
  onVariantRequirementsChange,
  onReferenceReorder,
  onReferenceRemove,
  onReferenceDrop,
  onAddReferenceFiles,
  onPickFromCanvas,
  onPickThreeDImage,
  onRestoreAutomatic,
  branchDraft,
  onDraftReferenceFiles,
  onDraftReferenceRemove,
  onDraftReferenceReorder,
  onDraftReferenceNodeDrop,
  onDraftReferencePreview,
  onDraftReferencePaste,
  editorContexts,
  onTextPreview,
  mentionCandidates,
  onOutputPreview,
  upscaleParams,
  upscaleSourceUrl,
  onUpscaleParamsChange,
  onReplaceAudio,
  onSpeechDraftChange,
  onTranscriptionDraftChange,
  onTranscriptionChange,
  onMusicDraftChange,
  onSoundEffectDraftChange,
  onMusicTaskChange,
  onAudioDurationChange,
  onThreeDDraftChange,
  onThreeDTaskChange,
  projectId,
  canvasId,
  imagePresets,
  onImagePresetSelect,
  onImagePresetClear,
  onSaveImagePreset,
  onImportImagePresets,
  onDeleteImagePreset,
  currentImageReference,
  onCurrentImageReferenceChange,
  resolveInputRoles,
  resolveVideoCapabilities,
}: CanvasNodeEditorPopoverProps) {
  const popoverRef = useRef<HTMLDivElement | null>(null);
  const promptRef = useRef<HTMLDivElement | null>(null);
  const [position, setPosition] = useState({
    left: 18,
    top: 86,
    placement: "bottom" as const,
  });
  const [editorWidth, setEditorWidth] = useState(0);
  const [portalRoot, setPortalRoot] = useState<HTMLElement | null>(null);
  const [isCompact, setIsCompact] = useState(false);
  const [promptExpanded, setPromptExpanded] = useState(false);
  const [promptOptimizing, setPromptOptimizing] = useState(false);
  const [promptBeforeOptimization, setPromptBeforeOptimization] = useState<string | null>(null);
  const [oneTakeDurationOpen, setOneTakeDurationOpen] = useState(false);
  const [useCurrentImageAsReference, setUseCurrentImageAsReference] = useState(
    (node.data.imageOperation?.operation === "outpaint" && !maskState?.url)
      || canvasCurrentImageReferenceDefault(currentImageReference, Boolean(maskState?.url)),
  );
  const [excludedProjectReferenceAssetIds, setExcludedProjectReferenceAssetIds] = useState<string[]>([]);
  const projectReferenceAssetKey = projectVisualReferences.map((reference) => reference.assetId).join("\n");
  useEffect(() => setExcludedProjectReferenceAssetIds([]), [node.id, projectReferenceAssetKey]);
  const [imageDockPanel, setImageDockPanel] = useState<"params" | "variant" | null>(null);
  const imageDockParamsRef = useRef<HTMLDivElement | null>(null);
  const imageDockFileRef = useRef<HTMLInputElement | null>(null);
  const data = node.data;
  const isOutpaintSource = data.imageOperation?.operation === "outpaint" && !maskState?.url;
  const audioNode = node.type === "media" && data.kind === "audio";
  const threeDNode = node.type === "media" && data.kind === "3d";
  const isUpscaleNode = node.type === "upscale";
  const isUpscaleResultDraft = isUpscaleNode
    && branchDraft?.sourceNodeId === node.id
    && isCanvasReadyImageSource(node);
  useEffect(() => {
    setPromptExpanded(false);
  }, [audioNode, node.id]);
  const isImageNode = !audioNode && !threeDNode && node.type !== "prompt" && (!isUpscaleNode || isUpscaleResultDraft) && data.kind !== "video";
  const isVariantGenerator = node.type === "generator" && data.kind === "video";
  const isDockNode = isImageNode || isVariantGenerator;
  const stackedEditor = !promptExpanded && !audioNode && !isDockNode;
  const isVideoNode = data.kind === "video";
  const isAgentNode = node.type === "prompt";
  const editorChatAvailable = Boolean(
    runtime?.models?.some(
      (model) => model.kind === "chat" && model.enabled !== false && model.published !== false,
    ),
  );
  const size = nodeSize(node);
  const upscaleTaskIdentityMissing = canvasUpscaleTaskIdentityMissing(node);
  const pending = data.status === "queued" || data.status === "running";
  const upscaleRecoveryAction = upscaleTaskIdentityMissing || canvasUpscaleTaskRequiresRecovery(node);
  const upscaleMissingInput = isUpscaleNode && !isUpscaleResultDraft && !upscaleSourceUrl;
  const editorReferences = node.type === "media" && data.kind === "image"
    ? canvasImageReferencesForContinuation(document, node.id)
    : incomingReferences(document, node.id);
  const readyOneTakeReferences = editorReferences.filter(isCanvasReadyImageSource);
  const inPlaceVideo = canvasVideoTargetHasImageReference(document, node);
  const branchReferences = branchDraft?.references || [];
  const canUseCurrentImageAsReference =
    node.type === "media" &&
    data.kind === "image" &&
    Boolean(data.url) &&
    !branchDraft;
  const variantRequirements = node.type === "generator" ? variantRequirementsFor(node) : [];
  const imageParams = isImageNode && editorParams && editorParams.kind === "image" ? editorParams : null;
  const imageQualityLabel = imageParams
    ? (IMAGE_QUALITY_OPTIONS.find((option) => option.value === imageParams.quality)?.label.replace("质量", "") || imageParams.quality)
    : "";
  const imageSizeLabel = imageParams
    ? imageParams.sizeMode === "system"
      ? imageParams.resolution
      : `${imageParams.width}×${imageParams.height}`
    : "";
  const imageParameterSummary = imageParams
    ? `${imageParams.aspect} · ${imageQualityLabel} · ${imageSizeLabel} · ${imageParams.count}张`
    : "";
  const videoEditorParams = editorParams && editorParams.kind === "video" ? editorParams : null;
  const textEditorParams = editorParams && editorParams.kind === "text" ? editorParams : null;
  const modelNameForSummary = textEditorParams
    ? (runtime?.models?.find((item) => item.id === textEditorParams.model)?.displayName || runtime?.models?.find((item) => item.id === runtime?.settings.agentModelId)?.displayName || "自动选择")
    : "";
  const webModeLabel = textEditorParams
    ? (textEditorParams.webMode === "always" ? "始终联网" : textEditorParams.webMode === "auto" ? "智能联网" : "关闭联网")
    : "";
  const videoParameterSummary = videoEditorParams
    ? `${videoEditorParams.aspect} · ${videoEditorParams.duration}s · ${videoEditorParams.resolution}`
    : "";
  const upscaleParameterSummary = upscaleParams ? `${upscaleParams.scale}倍 · ${upscaleParams.target}` : "";
  const parameterSummary = imageParams
    ? imageParameterSummary
    : (videoParameterSummary || (textEditorParams ? `${modelNameForSummary} · ${webModeLabel}` : "") || upscaleParameterSummary || "");
  const dockModelValue = imageParams?.model ?? videoEditorParams?.model ?? textEditorParams?.model;
  const dockModelDefaultId = imageParams
    ? runtime?.settings.defaultImageModelId
    : videoEditorParams
      ? runtime?.settings.defaultVideoModelId
      : runtime?.settings.agentModelId;
  const imageReferenceCandidate = (candidate: CanvasNode, index: number): CanvasReferenceDraft => {
    const option = canvasMentionOption(document, candidate, index);
    return {
      id: candidate.id,
      nodeId: candidate.id,
      kind: option.kind,
      name: option.name,
      origin: "node",
      ...(option.url ? { url: option.url } : {}),
      ...(option.text ? { text: option.text } : {}),
      ...(Number(candidate.data.nativeWidth) > 0 ? { width: Number(candidate.data.nativeWidth) } : {}),
      ...(Number(candidate.data.nativeHeight) > 0 ? { height: Number(candidate.data.nativeHeight) } : {}),
    };
  };
  const imageMentionCandidates = branchDraft
    ? branchDraft.references
    : mentionCandidates.map(imageReferenceCandidate);
  const defaultImageReferences = branchDraft
    ? branchDraft.references
    : editorReferences.map((reference) => imageReferenceCandidate(reference, mentionCandidates.indexOf(reference)));
  const imageReferenceResolution = resolveCreativeReferenceRoles(
    replaceNaturalReferenceLabels(editorPrompt, imageMentionCandidates).value,
    imageMentionCandidates,
  );
  const submittedImageReferences = imageReferenceResolution.hasMentions
    ? imageReferenceResolution.references
    : defaultImageReferences;
  const imageReferenceIds = new Set(
    submittedImageReferences
      .filter((reference) => reference.kind === "image")
      .map((reference) => reference.id),
  );
  if (canUseCurrentImageAsReference && useCurrentImageAsReference && data.url) imageReferenceIds.add(node.id);
  const imageRequestOperation = imageParams
    ? isOutpaintSource
      ? "reference-generate"
      : canvasImageRequestOperation(imageParams, {
          useCurrentImageAsReference: canUseCurrentImageAsReference ? useCurrentImageAsReference : undefined,
          imageReferenceCount: imageReferenceIds.size,
          models: runtime?.models,
        })
    : "auto";
  const imageRequiredCapabilities: ModelCapability[] = imageParams
    ? canvasImageRequestCapabilities(imageRequestOperation, imageReferenceIds.size)
    : [];
  const dockModelCapability: ModelCapability | readonly ModelCapability[] | null = imageParams
    ? imageRequiredCapabilities
    : videoEditorParams
      ? "video-generate"
      : textEditorParams
        ? "chat"
        : null;
  const selectedImageModel = imageParams?.model && imageParams.model !== "auto"
    ? runtime?.models.find((model) => model.id === imageParams.model)
    : undefined;
  const imageModelCompatibilityError = imageParams?.model && imageParams.model !== "auto" && runtime
    ? !selectedImageModel || !selectedImageModel.enabled || !selectedImageModel.published
      ? "当前选择的图片模型不可用，请切换自动或选择其他模型。"
      : !modelSupportsCapabilityRequirements(selectedImageModel, imageRequiredCapabilities)
        ? `当前选择的图片模型不支持${imageRequiredCapabilities.map((capability) => capability === "generate" ? "生图" : capability === "edit" ? "改图" : capability === "reference" ? "参考图" : capability).join("、")}能力，请切换自动或选择兼容模型。`
        : null
    : null;
  const referenceFileAccept = isUpscaleNode && !isUpscaleResultDraft
    ? "image/png,image/jpeg,image/webp,.txt,.md,.markdown,.json,.csv,.tsv,.html,.htm,.css,.js,.jsx,.ts,.tsx,.py,.java,.sql,.xml,.svg,.yaml,.yml,.sh,.ps1"
    : "image/*,video/*,audio/*,.txt,.md,.markdown,.json,.csv,.tsv,.html,.htm,.css,.js,.jsx,.ts,.tsx,.py,.java,.sql,.xml,.svg,.yaml,.yml,.sh,.ps1";
  const dockHint = isUpscaleNode && !isUpscaleResultDraft
    ? (upscaleMissingInput ? "请连接一张已完成的图片" : "连接图片后提交超分")
    : isAgentNode
      ? "Enter 生成文字 · Shift + Enter 换行"
      : inPlaceVideo
        ? "引用图片 · 生成新视频"
        : isVideoNode
          ? "右侧生成新视频"
          : isOutpaintSource
            ? "扩图填充 · 蒙版补全，主体受保护"
          : (node.type === "media" && data.kind === "image" && data.url) || isUpscaleResultDraft
            ? "当前图片作参考 · 右侧生成新图"
            : node.type === "generator"
              ? "共同提示词 + 逐条编辑、回车新增"
              : "";
  const promptPlaceholder = isAgentNode
    ? "描述画面，或输入要整理的提示词 / 文案"
    : isVideoNode
      ? "描述动作、镜头和声音"
      : "描述画面主体、环境和光线";
  const promptLabelSmall = promptExpanded
    ? "@ 引用节点 · 编辑完成后点击保存"
    : isDockNode || inPlaceVideo
      ? "@ 引用节点 · Ctrl/Cmd + Enter 生成"
      : "@ 引用节点";
  const generateLabel = pending
    ? "处理中…"
    : isUpscaleNode && !isUpscaleResultDraft
      ? "提交超分"
      : isUpscaleResultDraft
        ? "生成新图"
      : isAgentNode
        ? "生成文字"
        : inPlaceVideo
          ? "生成新视频"
          : node.type === "generator"
            ? (data.kind === "video" ? "生成新视频" : "生成新图")
            : node.type === "media" && data.kind === "image" && data.url
              ? "生成新图"
              : "生成";
  const editorActionLabel = promptExpanded ? "保存" : generateLabel;
  const blockIncompatibleImageModel = () => {
    if (!imageModelCompatibilityError) return false;
    onNotify(imageModelCompatibilityError, "error");
    return true;
  };
  const submitEditorGeneration = (options?: { useCurrentImageAsReference?: boolean; presetId?: string; presetName?: string; excludedProjectReferenceAssetIds?: string[] }) => {
    if (upscaleRecoveryAction) {
      onRecoverUpscale(node);
      return;
    }
    if (blockIncompatibleImageModel()) return;
    onGenerate(node, options);
  };
  const handleEditorAction = () => {
    if (promptExpanded) {
      setPromptBeforeOptimization(null);
      setPromptExpanded(false);
      window.setTimeout(() => promptRef.current?.focus(), 0);
      return;
    }
    if (blockIncompatibleImageModel()) return;
    if (canUseCurrentImageAsReference) {
      onGenerate(node, generationOptions);
      return;
    }
    onGenerate(node);
  };

  const upscaleRecoveryTooltip = upscaleTaskIdentityMissing ? "缺少任务编号；请核对服务商记录" : "查询已有结果，不会重复提交";
  const upscaleRecoveryButton = !promptExpanded && upscaleRecoveryAction ? (
    <button type="button" className="canvas-node-editor-generate" {...(isDockNode ? { "data-tooltip": upscaleRecoveryTooltip } : { title: upscaleRecoveryTooltip })} onClick={() => onRecoverUpscale(node)}>
      {upscaleTaskIdentityMissing ? "核对任务编号" : "检查结果"}
    </button>
  ) : null;
  // Keep Save beside the expand control even when the canvas is panned past the footer.
  const editorAction = !audioNode && !threeDNode && (promptExpanded || !isDockNode) ? (
    upscaleRecoveryButton ?? <button
      type="button"
      className="canvas-node-editor-generate"
      title={promptExpanded ? "保存编辑内容" : imageModelCompatibilityError || (upscaleMissingInput ? "请连接一张已完成的图片" : inPlaceVideo ? "生成新的结果卡片" : undefined)}
      disabled={!promptExpanded && (pending || upscaleMissingInput)} onClick={handleEditorAction}>{editorActionLabel}</button>
  ) : null;

  const hasPresetReferenceImage = canUseCurrentImageAsReference || Boolean(branchDraft?.sourceNodeId && data.url) || editorReferences.some(isCanvasReadyImageSource) || branchReferences.some((reference) => reference.kind === "image" && Boolean(reference.url));
  const supportsImagePresets = isUpscaleResultDraft || canvasNodeSupportsImagePresets(node);
  const imagePresetEnabled = supportsImagePresets && !pending;
  const chooseImagePreset = (preset: ImagePreset | CustomImagePreset) => {
    setSelectedPresetId(preset.id);
    setSelectedPresetName(preset.label);
    onImagePresetSelect(preset);
    if (imageParams && "aspectRatio" in preset && preset.aspectRatio) onEditorParamsChange(node, { ...imageParams, aspect: preset.aspectRatio });
    setImageDockPanel(null);
    onNotify(`已套用预设：${preset.label}`);
  };
  const clearImagePreset = () => {
    if (!selectedPresetId) return;
    setSelectedPresetId("");
    setSelectedPresetName("");
    onImagePresetClear();
  };
  const [selectedPresetId, setSelectedPresetId] = useState(supportsImagePresets ? (branchDraft?.presetId || node.data.generation?.presetId || "") : "");
  const [selectedPresetName, setSelectedPresetName] = useState(supportsImagePresets ? (branchDraft?.presetName || node.data.generation?.presetName || "") : "");
  const customImagePresetList = imagePresets;
  const activeImagePreset = imagePresetEnabled && supportsImagePresets
    ? [...BUILTIN_IMAGE_PRESETS, ...customImagePresetList].find((preset) => preset.id === selectedPresetId)
    : undefined;
  const visibleEditorPrompt = supportsImagePresets
    ? visibleImagePresetPrompt(editorPrompt, selectedPresetId, customImagePresetList)
    : editorPrompt;
  const generationOptions = {
    ...(canUseCurrentImageAsReference ? { useCurrentImageAsReference } : {}),
    ...(supportsImagePresets && selectedPresetId ? { presetId: selectedPresetId } : {}),
    ...(supportsImagePresets && selectedPresetName ? { presetName: selectedPresetName } : {}),
    ...(excludedProjectReferenceAssetIds.length ? { excludedProjectReferenceAssetIds } : {}),
  };
  const projectReferencePreviewKind = !branchDraft && node.type === "media" && data.kind === "image" && !maskState?.url
    ? "图片" as const
    : !branchDraft && node.type === "media" && data.kind === "video" && videoEditorParams?.operation === "generate" && videoEditorParams.inputMode === "reference"
      ? "视频" as const
      : null;
  const videoPreviewModel = videoEditorParams ? resolveAvailableCreationModel(videoEditorParams, runtime).model : null;
  const videoPreviewProvider = runtime?.providers.find((provider) => provider.id === videoPreviewModel?.providerId);
  const videoPreviewLimits = videoEditorParams
    ? getVideoModelLimits(videoPreviewModel || undefined, videoPreviewProvider)
    : undefined;
  const videoPreviewReferenceNodes = imageReferenceResolution.hasMentions
    ? imageReferenceResolution.references
        .map((reference) => mentionCandidates.find((candidate) => candidate.id === (reference.nodeId || reference.id)))
        .filter((candidate): candidate is CanvasNode => Boolean(candidate && isCanvasReadyImageSource(candidate)))
    : editorReferences;
  const videoPreviewInputs = videoEditorParams
    ? resolveCanvasVideoInputs(
        videoPreviewReferenceNodes,
        videoEditorParams.inputMode,
        resolveInputRoles(document, node.id),
        { maxReferenceImages: videoPreviewLimits?.maxReferenceImages },
      )
    : undefined;
  const videoModelInput: VideoModelInputContext | undefined = videoEditorParams
    ? branchDraft
      ? videoModelInputForDrafts(videoEditorParams.inputMode, branchReferences)
      : {
          hasFirstFrame: Boolean(videoPreviewInputs?.firstFrame),
          hasLastFrame: Boolean(videoPreviewInputs?.lastFrame),
          referenceImageCount: videoPreviewInputs?.referenceImages.length || 0,
          referenceVideoCount: videoPreviewInputs?.referenceVideos.length || 0,
          audioCount: videoPreviewInputs?.audios.length || 0,
        }
    : undefined;
  const imagePreviewReferences: GenerationReference[] = submittedImageReferences
    .filter((reference) => reference.kind === "image" && Boolean(reference.url))
    .map((reference) => ({
      id: reference.id,
      kind: "image",
      name: reference.name,
      url: reference.url || "",
    }));
  if (canUseCurrentImageAsReference && useCurrentImageAsReference && data.url) {
    imagePreviewReferences.push({
      id: node.id,
      kind: "image",
      name: String(data.name || "当前图片"),
      url: String(data.url),
    });
  }
  const videoPreviewReferences: GenerationReference[] = (videoPreviewInputs?.referenceImages || []).map((reference) => ({
    id: reference.id,
    kind: "image",
    name: String(reference.data.name || "参考素材"),
    url: String(reference.data.url || ""),
  }));
  const projectDefaultsMode = projectReferencePreviewKind === "视频"
    ? "included"
    : projectReferencePreviewKind === "图片"
      ? projectDefaultReferenceMode({
          operation: imageRequestOperation,
          imageReferenceCount: imageReferenceIds.size,
          hasMentions: imageReferenceResolution.hasMentions,
          hasMask: Boolean(imageParams?.mask || maskState?.url),
        })
      : "disabled";
  const projectDefaultsModeNote = projectReferencePreviewKind === "图片"
    ? projectDefaultsMode === "conditional"
      ? "自动模式会先判断改图或参考图生成；只有参考图生成分支会附加项目图。可取消勾选排除候选图。"
      : projectDefaultsMode === "disabled"
        ? imageReferenceResolution.hasMentions
          ? "本次使用 @ 引用，项目默认图不会附加。"
          : "当前为改图操作，项目默认图不会附加。"
        : undefined
    : undefined;
  const previewExplicitReferences = projectReferencePreviewKind === "视频"
    ? videoPreviewReferences
    : imagePreviewReferences;
  const previewReferenceLimit = projectReferencePreviewKind === "视频"
    ? videoPreviewLimits?.maxReferenceImages ?? MAX_IMAGE_REFERENCES
    : MAX_IMAGE_REFERENCES;
  const toggleProjectReferenceForRun = (assetId: string, included: boolean) => {
    setExcludedProjectReferenceAssetIds((current) => included
      ? current.filter((id) => id !== assetId)
      : current.includes(assetId) ? current : [...current, assetId]);
  };
  const draftLabel = defaultDraftMediaLabel(node);
  const editorTitle = draftLabel ? (audioNode ? "音频创作" : `生成${draftLabel}`) : nodeLabel(node);
  const editorSubtitle = node.type === "generator"
    ? (data.kind === "video" ? "视频变体 · 生成新视频" : "变体 · 生成新图")
    : node.type === "prompt"
      ? "Agent 节点"
      : data.kind === "video"
        ? "视频节点"
        : audioNode
          ? "音频素材"
          : threeDNode
            ? "三维模型"
          : isUpscaleNode && !isUpscaleResultDraft
            ? (upscaleMissingInput ? "超分节点 · 请连接一张已完成的图片" : "超分节点 · 已连接图片")
            : isOutpaintSource
              ? "扩图填充 · 蒙版补全，主体受保护"
            : (node.type === "media" && data.kind === "image" && data.url) || isUpscaleResultDraft
              ? "当前图片作参考 · 右侧生成新图"
              : "图片节点";

  useEffect(() => {
    setPromptBeforeOptimization(null);
    setSelectedPresetId(supportsImagePresets ? (branchDraft?.presetId || node.data.generation?.presetId || "") : "");
    setSelectedPresetName(supportsImagePresets ? (branchDraft?.presetName || node.data.generation?.presetName || "") : "");
  }, [branchDraft?.presetId, branchDraft?.presetName, node.data.generation?.presetId, node.data.generation?.presetName, node.id, supportsImagePresets]);

  useEffect(() => {
    setUseCurrentImageAsReference(
      isOutpaintSource || canvasCurrentImageReferenceDefault(currentImageReference, Boolean(maskState?.url)),
    );
  }, [currentImageReference, isOutpaintSource, maskState?.url, node.id]);

  async function optimizeEditorPrompt() {
    if (!visibleEditorPrompt.trim()) return;
    if (!editorChatAvailable) return onNotify("没有可用的对话模型，请先在主界面模型库启用。", "error");
    if (promptOptimizing) return;
    const original = visibleEditorPrompt;
    setPromptOptimizing(true);
    try {
      const optimized = await requestPromptOptimization(
        original,
        [],
        runtime?.settings.agentModelId || undefined,
        "polish_text",
      );
      setPromptBeforeOptimization(original);
      onEditorPromptChange(node, optimized);
      window.setTimeout(() => promptRef.current?.focus(), 0);
      onNotify("已完成 AI 优化，可继续修改；也可以撤销");
    } catch {
      onNotify("AI 优化失败", "error");
    } finally {
      setPromptOptimizing(false);
    }
  }

  function undoEditorPromptOptimization() {
    if (promptBeforeOptimization === null) return;
    onEditorPromptChange(node, promptBeforeOptimization);
    setPromptBeforeOptimization(null);
    window.setTimeout(() => promptRef.current?.focus(), 0);
  }

  function handleEditorPromptChange(value: string) {
    setPromptBeforeOptimization(null);
    onEditorPromptChange(node, value);
  }

  function handleNodePromptPaste(event: ReactClipboardEvent<HTMLDivElement>) {
    const files = Array.from(event.clipboardData.items)
      .filter((item) => item.kind === "file" && item.type.startsWith("image/"))
      .flatMap((item) => {
        const file = item.getAsFile();
        return file ? [file] : [];
      });
    if (!files.length) return;
    event.preventDefault();
    event.stopPropagation();
    onAddReferenceFiles(node.id, files);
  }

  const promptOptimizationActions = (
    <div className="canvas-node-editor-prompt-actions" aria-label="提示词操作">
      {visibleEditorPrompt.trim() && <button type="button" className="canvas-prompt-clear-action" disabled={promptOptimizing} title="清空当前节点提示词" aria-label="清空当前节点提示词" onClick={() => { handleEditorPromptChange(""); setPromptBeforeOptimization(null); window.setTimeout(() => promptRef.current?.focus(), 0); }}><span aria-hidden="true"><WorkspaceIcon name="clear" size={14} /></span><span>清空</span></button>}
      {visibleEditorPrompt.trim() && <button type="button" disabled={promptOptimizing} aria-busy={promptOptimizing} title={editorChatAvailable ? "使用 AI 优化当前提示词" : "请先在模型库启用对话模型"} onClick={() => void optimizeEditorPrompt()}><span aria-hidden="true"><WorkspaceIcon name="agent" size={15} /></span><span>{promptOptimizing ? "优化中…" : "AI 优化"}</span></button>}
      {promptBeforeOptimization !== null && <button type="button" disabled={promptOptimizing} title="撤销 AI 优化" onClick={undoEditorPromptOptimization}><span aria-hidden="true"><WorkspaceIcon name="undo" size={15} /></span><span>撤销</span></button>}
    </div>
  );

  useEffect(() => {
    setPromptExpanded(false);
    setOneTakeDurationOpen(false);
  }, [node.id]);

  useLayoutEffect(() => {
    const textarea = promptRef.current;
    if (!textarea) return;
    const syncPromptHeight = () => {
      if (promptExpanded && window.matchMedia("(min-width: 1024px)").matches) {
        // The desktop expansion fills its flex track, including the scrollable area.
        textarea.style.height = "";
        textarea.style.overflowY = "auto";
        return;
      }
      const mobile = window.matchMedia("(max-width: 720px)").matches;
      const shortViewport = window.innerHeight <= 620;
      const baseMinHeight = promptExpanded
        ? (mobile ? 180 : 220)
        : stackedEditor
          ? (mobile ? 50 : 54)
          : (mobile ? 76 : 86);
      const baseMaxHeight = promptExpanded
        ? (mobile ? 360 : 460)
        : stackedEditor
          ? (mobile ? 88 : 96)
          : (mobile ? 112 : 128);
      const isCompactPromptDock = isDockNode && !promptExpanded;
      const minHeight = isCompactPromptDock
        ? (mobile ? 56 : 64)
        : (shortViewport && !promptExpanded ? Math.min(baseMinHeight, 82) : baseMinHeight);
      const maxHeight = isCompactPromptDock
        ? (mobile ? 132 : 152)
        : (shortViewport && !promptExpanded ? Math.min(baseMaxHeight, 132) : baseMaxHeight);
      textarea.style.height = "auto";
      const contentHeight = textarea.scrollHeight;
      textarea.style.height = `${Math.min(maxHeight, Math.max(minHeight, contentHeight))}px`;
      textarea.style.overflowY = contentHeight > maxHeight ? "auto" : "hidden";
    };
    syncPromptHeight();
    const frame = window.requestAnimationFrame(syncPromptHeight);
    const observer = typeof ResizeObserver !== "undefined"
      ? new ResizeObserver(syncPromptHeight)
      : null;
    if (observer) observer.observe(textarea.parentElement || textarea);
    window.addEventListener("resize", syncPromptHeight);
    return () => {
      window.cancelAnimationFrame(frame);
      observer?.disconnect();
      window.removeEventListener("resize", syncPromptHeight);
    };
  }, [editorPrompt, isCompact, isDockNode, node.id, promptExpanded]);

  useEffect(() => {
    const handleEscape = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      if (promptExpanded) {
        event.preventDefault();
        event.stopPropagation();
        setPromptExpanded(false);
      }
    };
    window.addEventListener("keydown", handleEscape, true);
    return () => window.removeEventListener("keydown", handleEscape, true);
  }, [promptExpanded]);

  useEffect(() => {
    if (imageDockPanel !== "params") return;
    const closeOnOutsidePointer = (event: PointerEvent) => {
      const target = event.target as Node | null;
      if (target && imageDockParamsRef.current?.contains(target)) return;
      setImageDockPanel(null);
    };
    window.document.addEventListener("pointerdown", closeOnOutsidePointer, true);
    return () => window.document.removeEventListener("pointerdown", closeOnOutsidePointer, true);
  }, [imageDockPanel]);



  useLayoutEffect(() => {
    const workspace = stageRef.current?.closest<HTMLElement>(".canvas-workspace") || null;
    setPortalRoot((current) => current === workspace ? current : workspace);
  }, [stageRef]);

  const reposition = useCallback(() => {
    const stage = stageRef.current;
    if (!stage || !portalRoot) return;
    const zoom = Math.max(0.12, document.camera.zoom || 1);
    const stageWidth = stage.clientWidth;
    const nextCompact = stageWidth < 960 || zoom < 0.58;
    if (nextCompact !== isCompact) setIsCompact(nextCompact);
    const stageRect = stage.getBoundingClientRect();
    const stageHeight = stage.clientHeight;
    const visibleStage = { width: canvasVisibleStageWidth(stage), height: stageHeight };
    const nodeElement = Array.from(
      stage.querySelectorAll<HTMLElement>("[data-canvas-node-id]"),
    ).find((element) => element.dataset.canvasNodeId === node.id);
    const nodeRect = nodeElement?.getBoundingClientRect();
    const anchor = nodeRect
      ? {
          left: nodeRect.left - stageRect.left,
          top: nodeRect.top - stageRect.top,
          width: nodeRect.width,
          height: nodeRect.height,
        }
      : {
          left: node.x * zoom + document.camera.x,
          top: node.y * zoom + document.camera.y,
          width: size.w * zoom,
          height: size.h * zoom,
        };
    // Every editor mode stays centered below its node, including at the
    // viewport edges. Only the node and camera determine its anchor.
    const workspaceRect = portalRoot.getBoundingClientRect();
    const viewport = {
      width: Math.max(1, portalRoot.clientWidth),
      height: Math.max(1, portalRoot.clientHeight),
    };
    const widthProfile = audioNode
      ? { base: 520, min: 420, max: 660 }
      : threeDNode
        ? { base: 500, min: 420, max: 620 }
        : isDockNode
          ? { base: 680, min: 600, max: 760 }
          : { base: 680, min: 560, max: 760 };
    const popoverWidth = promptExpanded
      ? Math.max(1, Math.min(860, viewport.width - 32))
      : canvasZoomResponsiveNodeEditorWidth(
          visibleStage.width,
          zoom,
          widthProfile.base,
          widthProfile.min,
          widthProfile.max,
        );
    setEditorWidth((current) => current === popoverWidth ? current : popoverWidth);
    // Compact video controls can set a wider shell than the zoom profile.
    // Center the rendered border box, also after a ResizeObserver notification.
    const editorPosition = placeCanvasNodeEditor(
      anchor,
      visibleStage,
      { width: popoverRef.current?.offsetWidth || popoverWidth },
      14,
    );
    const pixelRatio = window.devicePixelRatio || 1;
    const snapToDevicePixel = (value: number) => Math.round(value * pixelRatio) / pixelRatio;
    const nextPosition = {
      left: snapToDevicePixel(editorPosition.left + stageRect.left - workspaceRect.left),
      top: snapToDevicePixel(editorPosition.top + stageRect.top - workspaceRect.top),
      placement: "bottom" as const,
    };
    setPosition((current) =>
      current.left === nextPosition.left &&
      current.top === nextPosition.top &&
      current.placement === nextPosition.placement
        ? current
        : nextPosition,
    );
  }, [audioNode, document.camera.x, document.camera.y, document.camera.zoom, isCompact, isDockNode, isImageNode, node.id, node.x, node.y, portalRoot, promptExpanded, size.h, size.w, stackedEditor, stageRef, threeDNode]);

  useLayoutEffect(() => {
    reposition();
    let frame = 0;
    const handleResize = () => {
      if (frame) window.cancelAnimationFrame(frame);
      frame = window.requestAnimationFrame(reposition);
    };
    const observer = typeof ResizeObserver !== "undefined"
      ? new ResizeObserver(handleResize)
      : null;
    if (observer) {
      if (popoverRef.current) observer.observe(popoverRef.current);
      if (stageRef.current) observer.observe(stageRef.current);
      const nodeElement = Array.from(
        stageRef.current?.querySelectorAll<HTMLElement>("[data-canvas-node-id]") || [],
      ).find((element) => element.dataset.canvasNodeId === node.id);
      if (nodeElement) observer.observe(nodeElement);
    }
    window.addEventListener("resize", handleResize);
    return () => {
      if (frame) window.cancelAnimationFrame(frame);
      observer?.disconnect();
      window.removeEventListener("resize", handleResize);
    };
  }, [reposition]);

  useLayoutEffect(() => {
    notifyCanvasNodeEditorOverlayPositionChange();
  }, [position.left, position.top]);

  return portalRoot ? createPortal(
    <div
      ref={popoverRef}
      className={`canvas-node-editor-popover canvas-node-editor-dock${isDockNode ? " is-image-dock" : ""}${isVariantGenerator ? " is-video-variant" : ""}${audioNode ? " is-audio-editor" : ""}${threeDNode ? " is-three-d-editor" : ""}${!audioNode && !threeDNode && !isDockNode ? " is-columns-node" : ""}${promptExpanded ? " is-prompt-expanded" : ""}`}
      data-placement={position.placement}
      data-density={isCompact ? "compact" : "comfortable"}
      data-node-kind={node.type === "prompt" ? "agent" : node.type === "upscale" ? "upscale" : data.kind === "video" ? "video" : data.kind === "audio" ? "audio" : data.kind === "3d" ? "3d" : "image"}
      data-prompt-expanded={promptExpanded ? "true" : "false"}
      data-node-id={node.id}
      aria-label={`${nodeLabel(node)}编辑器`}
        style={{
        left: position.left,
        top: position.top,
        width: `${editorWidth || (promptExpanded ? 860 : audioNode ? 520 : threeDNode ? 500 : 680)}px`,
        "--canvas-node-editor-width": `${editorWidth || (promptExpanded ? 860 : audioNode ? 520 : threeDNode ? 500 : 680)}px`,
      } as CSSProperties}
      onPointerDown={(event) => {
        const target = event.target as Node;
        if (imageDockPanel === "params" && !imageDockParamsRef.current?.contains(target)) {
          setImageDockPanel(null);
        }
        event.stopPropagation();
      }}
      onClick={(event) => event.stopPropagation()}
      onDoubleClick={(event) => event.stopPropagation()}
      onWheel={(event) => event.stopPropagation()}
    >
      <div className="canvas-node-editor-surface">
       <div className="canvas-node-editor-head">
        <div className="canvas-node-editor-identity">
          <div>
            <b>{editorTitle}</b>
            {(!draftLabel || isOutpaintSource) && editorSubtitle !== editorTitle && <small>{editorSubtitle}</small>}
          </div>
        </div>
        <div className="canvas-node-editor-head-actions">
          {promptExpanded && editorAction}
          {!audioNode && node.type !== "upscale" && <button
            type="button"
            className="canvas-node-editor-expand"
            title={promptExpanded ? "收回编辑" : "放大编辑"}
            {...(isDockNode ? { "data-tooltip": promptExpanded ? "收回编辑" : "放大编辑" } : {})}
            aria-label={promptExpanded ? "收回编辑" : "放大编辑"}
            aria-expanded={promptExpanded}
            onClick={(event) => {
              event.stopPropagation();
              setPromptExpanded((value) => !value);
            }}
          >
            <span aria-hidden="true"><WorkspaceIcon name={promptExpanded ? "shrink" : "full"} size={16} /></span>
           </button>}
          <button
            type="button"
            className={node.type === "upscale" && pending ? "canvas-node-editor-collapse" : undefined}
            {...(isDockNode ? { "data-tooltip": node.type === "upscale" && pending ? "收起超分面板" : "关闭节点参数" } : { title: node.type === "upscale" && pending ? "收起超分面板" : "关闭节点参数" })}
            onClick={() => onToggleEditor(node)}
            aria-label={node.type === "upscale" && pending ? "收起超分面板" : "关闭节点参数"}
          ><WorkspaceIcon name="close" size={16} /></button>
        </div>
      </div>
      <div className="canvas-node-editor-body">
         {threeDNode ? (
           <CanvasThreeDNodePanel
             nodeId={node.id}
             models={runtime?.models || []}
             draft={data.threeDDraft}
             task={data.threeDTask}
             onDraftChange={onThreeDDraftChange}
             onTaskChange={onThreeDTaskChange}
             onNotify={onNotify}
             references={editorReferences}
             onPickFromCanvas={onPickThreeDImage}
           />
         ) : audioNode ? (
           <CanvasAudioNodePanel
             node={node}
             onReplaceAudio={onReplaceAudio}
             onSpeechDraftChange={onSpeechDraftChange}
             onTranscriptionDraftChange={onTranscriptionDraftChange}
             onTranscriptionChange={onTranscriptionChange}
             onMusicDraftChange={onMusicDraftChange}
             onSoundEffectDraftChange={onSoundEffectDraftChange}
             onMusicTaskChange={onMusicTaskChange}
             onDurationChange={onAudioDurationChange}
             onNotify={onNotify}
             models={runtime?.models || []}
             providers={runtime?.providers || []}
             defaultProviderId={runtime?.settings.defaultProviderId}
             defaultProviderName={runtime?.providers.find((item) => item.id === runtime?.settings.defaultProviderId)?.name}
             defaultModelId={runtime?.settings.defaultImageModelId}
             projectId={projectId}
             canvasId={canvasId}
           />
          ) : isDockNode ? (
           <div className="canvas-node-editor-image-dock">
            <div className="canvas-node-editor-dock-chips">
              <CanvasImagePresetControl
                enabled={imagePresetEnabled}
                hasReferenceImage={hasPresetReferenceImage}
                selectedPresetId={selectedPresetId}
                imagePresets={customImagePresetList}
                onSelect={chooseImagePreset}
                onClear={clearImagePreset}
                onSave={onSaveImagePreset}
                onImport={onImportImagePresets}
                onDelete={onDeleteImagePreset}
                onNotify={onNotify}
              />
              <button type="button" className="canvas-node-editor-dock-chip" onClick={() => onPickFromCanvas ? onPickFromCanvas() : imageDockFileRef.current?.click()} aria-label="从画布选择参考素材" data-tooltip="从画布选择参考素材">
                <span aria-hidden="true"><WorkspaceIcon name="link" size={15} /></span> 参考
              </button>
              {onPickFromCanvas && <button type="button" className="canvas-node-editor-dock-chip" onClick={() => imageDockFileRef.current?.click()} aria-label="上传参考素材" data-tooltip="上传参考素材">
                <span aria-hidden="true"><WorkspaceIcon name="upload" size={15} /></span> 上传
              </button>}
              {node.type === "media" && node.data.kind === "image" && node.data.url && onLocalEdit && maskState && (
                <div className="canvas-node-editor-dock-local-edit" role="group" aria-label="局部编辑操作">
                  <button type="button" className="canvas-node-editor-dock-chip canvas-node-editor-dock-chip-edit" onClick={() => onLocalEdit()} aria-label="局部编辑" data-tooltip="局部编辑">
                    <span aria-hidden="true"><WorkspaceIcon name="edit" size={15} /></span> 局部编辑
                  </button>
                  {onLocalEditRemove && (
                    <button
                      type="button"
                      className="canvas-node-editor-dock-chip canvas-node-editor-dock-chip-remove"
                      aria-label="删除局部编辑"
                      title="删除当前局部编辑范围"
                      onClick={(event) => {
                        event.stopPropagation();
                        onLocalEditRemove();
                      }}
                    >
                      <svg viewBox="0 0 16 16" aria-hidden="true" focusable="false"><path d="m4 4 8 8m0-8-8 8" /></svg>
                    </button>
                  )}
                </div>
              )}
              {canUseCurrentImageAsReference && (
                <label className="canvas-current-image-reference-toggle">
                  <input
                    type="checkbox"
                    checked={useCurrentImageAsReference}
                    disabled={isOutpaintSource}
                    onChange={(event) => {
                      const next = event.currentTarget.checked;
                      setUseCurrentImageAsReference(next);
                      onCurrentImageReferenceChange?.(next);
                    }}
                    aria-label="当前图片作参考"
                  />
                  <span className="canvas-current-image-reference-switch" aria-hidden="true">
                    <i />
                  </span>
                  <span className="canvas-current-image-reference-copy">
                    <b>{isOutpaintSource ? "扩图底图已固定" : "当前图片作参考"}</b>
                    <small>
                      {isOutpaintSource
                        ? "原图中央主体受保护，宽幅边界带用于连续补全"
                        : useCurrentImageAsReference
                        ? "本次会把当前图片作为参考图"
                        : maskState
                          ? "已关闭，本次不应用局部编辑蒙版"
                          : "已关闭，本次不提交当前图片"}
                    </small>
                  </span>
                </label>
              )}
              {imageParams && imageReferenceIds.size > 0 && !imageParams.mask && !isOutpaintSource && (
                <label className="canvas-image-reference-mode">
                  <span>参考图用途</span>
                  <select
                    aria-label="参考图用途"
                    value={imageParams.imageRequestMode || "auto"}
                    onChange={(event) => onEditorParamsChange(node, {
                      ...imageParams,
                      imageRequestMode: event.currentTarget.value as ImageRequestMode,
                    })}
                  >
                    <option value="auto">自动（单图优先改图）</option>
                    <option value="edit">改图（保留原图主体）</option>
                    <option value="reference-generate">参考生成（允许重构）</option>
                  </select>
                </label>
              )}
              {node.type === "generator" && (
                <div className="canvas-node-editor-dock-variant-wrap">
                  <button type="button" className="canvas-node-editor-dock-chip" onClick={() => setImageDockPanel((value) => value === "variant" ? null : "variant")} aria-label="变体要求" aria-expanded={imageDockPanel === "variant"} aria-controls="canvas-node-dock-variant" data-tooltip="变体要求">
                    <span aria-hidden="true"><WorkspaceIcon name="copy" size={15} /></span> 变体
                  </button>
                  {imageDockPanel === "variant" && (
                    <div id="canvas-node-dock-variant" className="canvas-node-editor-dock-popover canvas-node-editor-dock-drawer is-variant" role="dialog" aria-label="变体要求" onPointerDown={(event) => event.stopPropagation()} onClick={(event) => event.stopPropagation()} onDoubleClick={(event) => event.stopPropagation()} onWheel={(event) => event.stopPropagation()}>
                      <div className="canvas-node-editor-dock-drawer-grip" aria-hidden="true" />
                      <div className="canvas-node-editor-dock-popover-head">
                        <div className="canvas-node-editor-dock-variant-title">
                          <b>变体要求</b>
                          <small>逐条编辑、回车新增</small>
                        </div>
                        <div className="canvas-node-editor-dock-variant-actions">
                          <span className="canvas-node-editor-dock-variant-count">{variantRequirements.length} 条</span>
                          <CanvasGeneratorHelp kind={data.kind === "video" ? "video" : "image"} />
                          {(data.variantRequirementsText ?? variantRequirements.join("\n")).trim() && <button type="button" className="canvas-prompt-clear-action" title="清空变体要求" aria-label="清空变体要求" onClick={() => onVariantRequirementsChange(node, "")}><WorkspaceIcon name="clear" size={14} /> <span>清空</span></button>}
                          <button type="button" aria-label="关闭变体" onClick={() => setImageDockPanel(null)}><WorkspaceIcon name="close" size={16} /></button>
                        </div>
                      </div>
                      <div className="canvas-node-variant-editor">
                        <CanvasVariantRequirementsEditor
                          value={data.variantRequirementsText ?? variantRequirements.join("\n")}
                          references={mentionCandidates.map((candidate, index) => canvasMentionOption(document, candidate, index))}
                          ariaLabel={`${nodeLabel(node)}变体要求`}
                          menuClassName="canvas-node-mention-menu canvas-variant-mention-menu"
                          menuPortal
                          onPasteFiles={(files) => onAddReferenceFiles(node.id, files)}
                          onChange={(value) => onVariantRequirementsChange(node, value)}
                        />
                      </div>
                    </div>
                  )}
                </div>
              )}
              {smartVariantAction}
              {dockHint && <span className="canvas-node-editor-dock-hint">{dockHint}</span>}
            </div>
            {projectReferencePreviewKind && <CanvasProjectReferencePreview
              references={projectVisualReferences}
              explicitReferences={previewExplicitReferences}
              excludedAssetIds={excludedProjectReferenceAssetIds}
              onToggle={toggleProjectReferenceForRun}
              mediaKind={projectReferencePreviewKind}
              maxReferences={previewReferenceLimit}
              projectDefaultsMode={projectDefaultsMode}
              modeNote={projectDefaultsModeNote}
            />}
            {(!isUpscaleNode || isUpscaleResultDraft) && (
            <div className="canvas-node-editor-prompt-wrap">
              <div className="canvas-node-editor-prompt-label">
                <span>{isAgentNode ? "提示词 / 文案" : "提示词"}</span>
                <small>{promptLabelSmall}</small>
                {promptOptimizationActions}
              </div>
              <ReferenceMentionEditor
                ref={promptRef}
                value={visibleEditorPrompt}
                references={mentionCandidates.map((candidate, index) => canvasMentionOption(document, candidate, index))}
                ariaLabel={`${nodeLabel(node)}提示词`}
                className="canvas-node-prompt-editor"
                menuClassName="canvas-node-mention-menu"
                menuPortal
                allowRichPaste={false}
                onPaste={handleNodePromptPaste}
                onChange={handleEditorPromptChange}
                onMentionSelect={(_candidateIndex, value) => handleEditorPromptChange(value)}
                placeholder={promptPlaceholder}
                onKeyDown={(event) => {
                  if (!promptExpanded && event.key === "Enter" && (isAgentNode ? !event.shiftKey : (event.ctrlKey || event.metaKey))) {
                    event.preventDefault();
                    submitEditorGeneration(generationOptions);
                  }
                }}
                transformPastedText={(text) => replaceNaturalReferenceLabels(
                  text,
                  mentionCandidates.map((candidate, index) => canvasMentionOption(document, candidate, index)),
                ).value}
              />
              {activeImagePreset && <CanvasImagePresetBadge preset={activeImagePreset} onClear={clearImagePreset} />}
            </div>
            )}
            {branchDraft ? (
              <CanvasReferenceDraftStrip
                references={branchReferences}
                onFiles={onDraftReferenceFiles || (() => undefined)}
                onRemove={onDraftReferenceRemove || (() => undefined)}
                onReorder={onDraftReferenceReorder || (() => undefined)}
                onNodeDrop={onDraftReferenceNodeDrop}
                onPaste={onDraftReferencePaste}
                onPickFromCanvas={onPickFromCanvas ? () => onPickFromCanvas() : undefined}
                onPreview={onDraftReferencePreview}
                emptyLabel="添加画布参考"
              />
            ) : isUpscaleNode && !isUpscaleResultDraft ? (
              <div className="canvas-upscale-input-note">
                <span>输入：{upscaleSourceUrl ? "已连接一张图片" : "未连接图片"}</span>
                {onPickFromCanvas && <button type="button" onClick={() => onPickFromCanvas()}><WorkspaceIcon name="pointer" size={15} /> 画布点选</button>}
              </div>
            ) : (
              <CanvasNodeReferenceStrip
                target={node}
                document={document}
                runtime={runtime}
                references={editorReferences}
                contexts={editorContexts}
                onReorder={onReferenceReorder}
                onRemove={onReferenceRemove}
                onDrop={onReferenceDrop}
                onAddFiles={onAddReferenceFiles}
                onPickFromCanvas={onPickFromCanvas}
                onPreview={onOutputPreview}
                onTextPreview={onTextPreview}
                onRestoreAutomatic={onRestoreAutomatic}
                resolveInputRoles={resolveInputRoles}
                resolveVideoCapabilities={resolveVideoCapabilities}
              />
            )}
            <div className="canvas-node-editor-dock-toolbar">
              <div className="canvas-node-editor-dock-tool model">
                {editorParams && dockModelCapability && (
                  <ModelPicker
                    models={runtime?.models || []}
                    value={dockModelValue ?? ""}
                    capability={dockModelCapability}
                    portalZIndex={CANVAS_Z_INDEX.modalPopover}
                    dialogPortalZIndex={CANVAS_Z_INDEX.modelDialog}
                    defaultProviderId={runtime?.settings.defaultProviderId}
                    defaultProviderName={runtime?.providers.find((item) => item.id === runtime?.settings.defaultProviderId)?.name}
                    defaultModelId={dockModelDefaultId}
                    onChange={(value) => onEditorParamsChange(node, { ...editorParams, model: value })}
                    className="canvas-node-editor-dock-model-picker"
                  />
                )}
              </div>
              <div ref={imageDockParamsRef} className="canvas-node-editor-dock-params-wrap">
                <button type="button" className="canvas-node-editor-dock-tool params" onClick={() => setImageDockPanel((value) => value === "params" ? null : "params")} aria-expanded={imageDockPanel === "params"} aria-controls="canvas-image-dock-params">
                  <b>生成参数</b>
                  <small>{parameterSummary || "参数"}</small>
                </button>
                {imageDockPanel === "params" && (
                  <div id="canvas-image-dock-params" className="canvas-node-editor-dock-popover canvas-node-editor-dock-drawer is-params" role="dialog" aria-label="生成参数" onPointerDown={(event) => event.stopPropagation()} onClick={(event) => event.stopPropagation()} onDoubleClick={(event) => event.stopPropagation()} onWheel={(event) => event.stopPropagation()}>
                    <div className="canvas-node-editor-dock-drawer-grip" aria-hidden="true" />
                    <div className="canvas-node-editor-dock-popover-head">
                      <b>生成参数</b>
                      <button type="button" aria-label="关闭参数" onClick={() => setImageDockPanel(null)}><WorkspaceIcon name="close" size={16} /></button>
                    </div>
                    <div className="canvas-node-editor-dock-drawer-body">
                    {isUpscaleNode && !isUpscaleResultDraft && upscaleParams && onUpscaleParamsChange ? (
                      <CanvasUpscaleSettingsPanel params={upscaleParams} runtime={runtime} sourceUrl={upscaleSourceUrl} portalZIndex={CANVAS_Z_INDEX.modalPopover} onChange={onUpscaleParamsChange} />
                    ) : editorParams ? (
                      <CreationParameterEditor
                        key={node.id}
                        settings={editorParams}
                        prompt={editorPrompt}
                        onPromptChange={(value) => onEditorPromptChange(node, value)}
                        runtime={runtime}
                        modelCapabilities={imageRequiredCapabilities}
                        referenceCount={branchDraft ? branchReferences.length : editorReferences.length}
                        videoModelInput={videoModelInput}
                        variant={isDockNode ? "dock" : undefined}
                        portalZIndex={CANVAS_Z_INDEX.modalPopover}
                        dialogPortalZIndex={CANVAS_Z_INDEX.modelDialog}
                        onChange={(settings) => onEditorParamsChange(node, settings)}
                        onVideoInputModeChange={() => onVideoInputModeChange(node)}
                      />
                    ) : null}
                    </div>
                    <div className="canvas-node-editor-dock-drawer-summary"><span>{parameterSummary || "参数"}</span></div>
                  </div>
                )}
              </div>
              {!promptExpanded && (upscaleRecoveryButton ?? <button type="button" className="canvas-node-editor-generate" data-tooltip={imageModelCompatibilityError || (upscaleMissingInput ? "请连接一张已完成的图片" : inPlaceVideo ? "生成新的结果卡片" : undefined)} disabled={pending || upscaleMissingInput} onClick={handleEditorAction}>{editorActionLabel}</button>)}
            </div>
            <input ref={imageDockFileRef} hidden type="file" multiple accept={referenceFileAccept} onChange={(event) => { if (event.target.files) onAddReferenceFiles(node.id, [...event.target.files]); event.currentTarget.value = ""; }} />
           </div>
          ) : <div className="canvas-node-editor-columns">
          <div className="canvas-node-editor-copy">
            {projectReferencePreviewKind && <CanvasProjectReferencePreview
              references={projectVisualReferences}
              explicitReferences={previewExplicitReferences}
              excludedAssetIds={excludedProjectReferenceAssetIds}
              onToggle={toggleProjectReferenceForRun}
              mediaKind={projectReferencePreviewKind}
              maxReferences={previewReferenceLimit}
              projectDefaultsMode={projectDefaultsMode}
              modeNote={projectDefaultsModeNote}
            />}
            <div className="canvas-node-editor-prompt-wrap">
              <div className="canvas-node-editor-prompt-label">
                <span>{node.type === "prompt" ? "Agent 任务" : "提示词"}</span>
                <small>{promptLabelSmall}</small>
                {promptOptimizationActions}
              </div>
              <ReferenceMentionEditor
                ref={promptRef}
                value={editorPrompt}
                references={mentionCandidates.map((candidate, index) => canvasMentionOption(document, candidate, index))}
                ariaLabel={`${nodeLabel(node)}提示词`}
                className="canvas-node-prompt-editor"
                menuClassName="canvas-node-mention-menu"
                menuPortal
                allowRichPaste={false}
                onPaste={handleNodePromptPaste}
                onChange={handleEditorPromptChange}
                onMentionSelect={(_candidateIndex, value) => handleEditorPromptChange(value)}
                placeholder={promptPlaceholder}
                 onKeyDown={(event) => {
                   if (!promptExpanded && event.key === "Enter" && (node.type === "prompt" ? !event.shiftKey : (event.ctrlKey || event.metaKey))) {
                     event.preventDefault();
                     submitEditorGeneration(generationOptions);
                  }
                }}
                transformPastedText={(text) => replaceNaturalReferenceLabels(
                  text,
                  mentionCandidates.map((candidate, index) => canvasMentionOption(document, candidate, index)),
                ).value}
              />
            </div>
            {isCanvasReadyImageSource(node) && onLocalEdit && maskState && (
              <CanvasMaskSummary
                mask={maskState}
                onEdit={onLocalEdit}
                onRemove={onLocalEditRemove}
              />
            )}
            {branchDraft ? (
              <CanvasReferenceDraftStrip
                references={branchReferences}
                onFiles={onDraftReferenceFiles || (() => undefined)}
                onRemove={onDraftReferenceRemove || (() => undefined)}
                onReorder={onDraftReferenceReorder || (() => undefined)}
                onNodeDrop={onDraftReferenceNodeDrop}
                onPaste={onDraftReferencePaste}
                onPickFromCanvas={onPickFromCanvas ? () => onPickFromCanvas() : undefined}
                onPreview={onDraftReferencePreview}
                emptyLabel="添加画布参考"
              />
            ) : isUpscaleNode && !isUpscaleResultDraft ? (
              <div className="canvas-upscale-input-note">
                <span>输入：{upscaleSourceUrl ? "已连接一张图片" : "未连接图片"}</span>
                {onPickFromCanvas && <button type="button" onClick={() => onPickFromCanvas()}><WorkspaceIcon name="pointer" size={15} /> 画布点选</button>}
              </div>
            ) : (
              <CanvasNodeReferenceStrip
                target={node}
                document={document}
                runtime={runtime}
                references={editorReferences}
                contexts={editorContexts}
                onReorder={onReferenceReorder}
                onRemove={onReferenceRemove}
                onDrop={onReferenceDrop}
                onAddFiles={onAddReferenceFiles}
                onPickFromCanvas={onPickFromCanvas}
                onPreview={onOutputPreview}
                onTextPreview={onTextPreview}
                onRestoreAutomatic={onRestoreAutomatic}
                resolveInputRoles={resolveInputRoles}
                resolveVideoCapabilities={resolveVideoCapabilities}
              />
            )}
          </div>
          <div className="canvas-node-editor-settings">
            {node.type === "generator" && (
              <div className="canvas-node-variant-editor">
                <div className="canvas-node-variant-editor-head">
                  <label>变体要求 <small>逐条编辑、回车新增 · {variantRequirements.length} 条</small></label>
                  <CanvasGeneratorHelp kind={data.kind === "video" ? "video" : "image"} />
                  {(data.variantRequirementsText ?? variantRequirements.join("\n")).trim() && <button type="button" className="canvas-prompt-clear-action" title="清空变体要求" aria-label="清空变体要求" onClick={() => onVariantRequirementsChange(node, "")}><WorkspaceIcon name="clear" size={14} /> <span>清空</span></button>}
                </div>
                <CanvasVariantRequirementsEditor
                  value={data.variantRequirementsText ?? variantRequirements.join("\n")}
                  references={mentionCandidates.map((candidate, index) => canvasMentionOption(document, candidate, index))}
                  ariaLabel={`${nodeLabel(node)}变体要求`}
                  menuClassName="canvas-node-mention-menu canvas-variant-mention-menu"
                  menuPortal
                  onPasteFiles={(files) => onAddReferenceFiles(node.id, files)}
                  onChange={(value) => onVariantRequirementsChange(node, value)}
              />
            </div>
            )}
            {isUpscaleNode && !isUpscaleResultDraft && upscaleParams && onUpscaleParamsChange ? (
              <CanvasUpscaleSettingsPanel params={upscaleParams} runtime={runtime} sourceUrl={upscaleSourceUrl} portalZIndex={CANVAS_Z_INDEX.modalPopover} onChange={onUpscaleParamsChange} />
            ) : editorParams && (
              <CreationParameterEditor
                key={node.id}
                settings={editorParams}
                prompt={editorPrompt}
                onPromptChange={(value) => onEditorPromptChange(node, value)}
                runtime={runtime}
                modelCapabilities={imageRequiredCapabilities}
                referenceCount={branchDraft ? branchReferences.length : editorReferences.length}
                videoModelInput={videoModelInput}
                variant="canvas-flat"
                portalZIndex={CANVAS_Z_INDEX.modalPopover}
                dialogPortalZIndex={CANVAS_Z_INDEX.modelDialog}
                onChange={(settings) => onEditorParamsChange(node, settings)}
                onVideoInputModeChange={() => onVideoInputModeChange(node)}
              />
            )}
          </div>
         </div>}
       </div>
        {!promptExpanded && editorAction && <div className="canvas-node-editor-actions">
          <span>{isUpscaleNode && !isUpscaleResultDraft ? "连接图片后提交超分" : node.type === "prompt" ? "Enter 生成文字 · Shift + Enter 换行" : inPlaceVideo ? "引用图片 · 生成新视频" : (node.type === "media" && data.kind === "image" && data.url) || isUpscaleResultDraft ? "当前图片作参考 · 右侧生成新图" : "Ctrl/Cmd + Enter 生成"}</span>
          <div className="canvas-node-editor-action-buttons">
            {isAgentNode && !promptExpanded && readyOneTakeReferences.length >= 2 && (
              <div className="one-take-duration-control canvas-agent-one-take-control">
                <button
                  type="button"
                  className="canvas-node-editor-one-take"
                  disabled={pending}
                  onClick={() => setOneTakeDurationOpen(true)}
                >
                  <WorkspaceIcon name="video" size={16} /> 一镜到底
                </button>
                <OneTakeDurationPicker
                  open={oneTakeDurationOpen}
                  busy={pending}
                  onConfirm={(duration) => {
                    setOneTakeDurationOpen(false);
                    onOneTake(node, duration);
                  }}
                  onCancel={() => setOneTakeDurationOpen(false)}
                />
              </div>
            )}
            {editorAction}
          </div>
        </div>}
      </div>
    </div>,
    portalRoot,
  ) : null;
}


export default CanvasNodeEditorPopover;
