"use client";

import WorkspaceIcon from "@/components/WorkspaceIcon";
import {
  useCallback,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useId,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type CSSProperties,
  type ChangeEvent as ReactChangeEvent,
  type ClipboardEvent as ReactClipboardEvent,
  type DragEvent as ReactDragEvent,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  type RefObject,
  type ReactNode,
  type SetStateAction,
} from "react";
import { useRouter } from "next/navigation";
import { canRecoverCanvasTaskInBackground, markCanvasTaskObservationEnded, canvasUpscaleTaskIdentityMissing, canvasUpscaleTaskRequiresRecovery, canvasGenerationLogRecoveryStatus, canvasNodeCanStopTask, canvasNodeForGenerationLog, canvasNodeHasCurrentTask, canvasNodeHasTask, canvasNodeIsActivelyTrackingTask, canvasNodeTaskIds, canvasVideoTaskSnapshotExpired, canvasVideoTaskSnapshotRetryDelayMs, canvasUpscaleRecoveryStatus, mergeCanvasTaskImages, recoverCanvasTask, recoverCanvasUpscaleTask, canvasUpscaleTaskImageUrl, retainCanvasVideoTaskAfterMissingSnapshot, stopCanvasTaskTracking, canvasBackgroundTaskTargets } from "@/lib/canvas/task-recovery";
import { canvasAudioGenerationRecoveryDraft, canvasImageGenerationRecoveryDraft, createCanvasAudioRecoveryDraftNode } from "@/lib/canvas/task-context-recovery";
import { readCanvasUpscaleGenerationLog, waitForCanvasUpscaleResult } from "@/lib/canvas/upscale-result-polling";
import { retryCanvasVideoLogs, type CanvasVideoRetryResult } from "@/lib/canvas/batch-video-retry";
import { retryCanvasUpscaleLogs, type CanvasUpscaleRetryResult } from "@/lib/canvas/batch-upscale-retry";
import { applyCanvasTaskRecordRecovery, applyCanvasVideoTaskRecovery, inspectCanvasTaskRecord } from "@/lib/canvas/task-record-recovery";
import { shouldOfferCanvasTaskRecordCheck } from "@/lib/canvas/task-log-actions";
import { appendCanvasAudioTranscriptionDocument, canvasAudioSpeechHistory } from "@/lib/canvas/audio-tools";
import { replaceCanvasMediaFile, withoutCanvasMediaMask } from "@/lib/canvas/media-replacement";
import {
  addEdge,
  canvasEdgeRepresentativeId,
  alignCanvasNodes,
  arrangeCanvas,
  arrangeCanvasGroup,
  CANVAS_GROUP_INSETS,
  canConnect,
  clone,
  connectionPath,
  createEmptyMedia,
  createGenerator,
  createGroup,
  createMedia,
  createPrompt,
  createAngleNode,
  createUpscaleNode,
  createVideoEditorNode,
  detachNodesFromGroups,
  distributeCanvasNodes,
  edgeTouchesSelection,
  entityBounds,
  groupAtPoint,
  groupBounds,
  groupById,
  groupForNode,
  groupNodes,
  isCanvasEmptyContentNode,
  isCanvasReadyImageSource,
  isCanvasReferenceableNode,
  isCanvasMentionableNode,
  incomingContext,
  incomingReferences,
  isCanvasEdgeVisible,
  normalizeVariantRequirements,
  mediaCardSizeForRatio,
  upscaleCardSizeForRatio,
  nodeById,
  nodeSize,
  normalizeCanvasAngleParams,
  renameCanvasNode,
  renameCanvasGroup,
  setCanvasGroupColor,
  normalizeDocument,
  recoverInterruptedCanvasDocument,
  removeCanvasReference,
  removeEdge,
  removeNodes,
  moveNodesToGroup,
  reorderReferences,
  smartMediaSize,
  smartPrompt,
  snapshot,
  uid,
  type CanvasArrangeMode,
  type CanvasAlignment,
  type CanvasDistribution,
} from "@/lib/canvas/model";
import { applyCanvasPatch, validateCanvasPatch, type CanvasPatch } from "@/lib/canvas/patch";
import { CanvasCore } from "@/packages/canvas-core/runtime";
import { agentCheckpointTriggerId, automaticProjectCheckpointDelay, completedGeneratedTaskIds, DEFAULT_AUTO_PROJECT_CHECKPOINT_INTERVAL_MINUTES, normalizeAutoProjectCheckpointIntervalMinutes, speechCheckpointTriggerId, type AutoProjectCheckpointIntervalMinutes } from "@/lib/canvas/auto-project-checkpoint";
import {
  CANVAS_Z_INDEX,
  canvasGroupPaintZIndex,
  canvasNodePaintZIndex,
  normalizeCanvasDocumentLayers,
  reorderCanvasEntities,
  sortCanvasNodesByLayer,
  type CanvasNodeLayerAction,
} from "@/lib/canvas/layers";
import { createPortal } from "react-dom";
import {
  canAddCanvasAsset,
  canvasNodeAssetKey,
  canvasNodeAssetRecord,
  shouldRegisterCanvasAsset,
} from "@/lib/canvas/asset-library";
import type { GenerationLog } from "@/lib/generation-log";
import { taskResultSoundPlayer } from "@/lib/task-result-audio";
import { createCanvasImageArchiver, recoverCanvasImageCache } from "@/lib/canvas/image-recovery";
import {
  archiveCanvasInlineImages,
  archiveCanvasImages,
  canvasInlineImageUrls,
  replaceCanvasMediaUrls,
  canvasImageTaskOutputImages,
  canvasImageTaskOutputUrls,
  canvasVideoTaskOutputUrl,
  getCanvasAgentGeneration,
  getCanvasVideoTask,
  isMissingCanvasVideoTaskError,
  isCanvasImageWaitStopped,
  generateCanvasAgent,
  generateCanvasImage,
  stopCanvasVideoTaskTracking,
  retryCanvasVideoTask,
  retryFailedCanvasVideoTask,
  retryFailedCanvasUpscaleTask,
  canvasUpscaleCanResubmitAfterError,
  generateCanvasUpscale,
  getCanvasUpscaleTask,
  generateCanvasVideo,
  inferCanvasAgentTask,
  loadCanvasRuntime,
  preciselyTrimCanvasVideo,
  asDataUrl,
  uploadCanvasProjectPackageImages,
  uploadCanvasAsset,
  type CanvasAgentTask,
} from "@/lib/canvas/api";
import {
  canvasProjectFromDocument,
  CANVAS_STORAGE_CHANGE_EVENT,
  CANVAS_PROJECTS_KEY,
  CANVAS_PROJECT_PREFIX,
  createCanvasProject,
  deleteCanvasProject,
  describeCanvasSaveFailure,
  loadCanvasDocument,
  readCanvasProjects,
  renameCanvasProject,
  takeCanvasStorageAutomaticCheckpointCleanupCount,
} from "@/lib/canvas/storage";
import { CanvasProjectSession } from "@/lib/canvas/project-session";
import {
  CANVAS_PROJECT_PACKAGE_MAX_EMBEDDED_IMAGE_BYTES,
  CANVAS_PROJECT_PACKAGE_MAX_FILE_BYTES,
  CANVAS_PROJECT_PACKAGE_MAX_IMAGE_BYTES,
  canvasProjectPackageImageByteSize,
  canvasProjectPackageFromDocument,
  canvasProjectPackageImageUrls,
  embedCanvasProjectPackageImages,
  parseCanvasProjectPackage,
  restoreCanvasProjectPackageImages,
} from "@/lib/canvas/project-package";
import { emitWorkspaceChange, registerWorkspaceDraft } from "@/lib/workspace-events";
import { canvasSourceColorKey } from "@/lib/canvas/appearance";
import { formatCanvasAudioDuration, formatCanvasVideoDuration } from "@/lib/canvas/media";
import { downloadCanvasShareImage } from "@/lib/canvas/share";
import {
  normalizeCreationSettings,
  imageModelParametersFromSettings,
  imageModelOptions,
  imageModelIdForRequest,
  readSharedCreationSettings,
  resolveAvailableCreationModel,
  subscribeSharedCreationSettings,
  videoModelOptions,
  IMAGE_QUALITY_OPTIONS,
  writeSharedCreationSettings,
  type CreationSettings,
  type AgentCreationSettings,
  type ImageCreationSettings,
  type VideoCreationSettings,
} from "@/lib/creation/settings";
import {
  BUILTIN_IMAGE_PRESETS,
  IMAGE_PRESETS_STORAGE_KEY,
  normalizeCustomImagePresets,
  readCustomImagePresets,
  writeCustomImagePresets,
  type CustomImagePreset,
  type ImagePreset,
  resolveImagePresetPrompt,
  visibleImagePresetPrompt,
} from "@/lib/creation/image-presets";
import { canvasNodeSupportsImagePresets } from "@/lib/canvas/image-presets";
import { recordModelCall } from "@/lib/model-preferences";
import { getUpscaleCatalogModel } from "@/lib/upscale-catalog";
import {
  inferCanvasInputRole,
  preferredCanvasVideoInputModeForImageCount,
  resolveCanvasInputSemantics,
  resolveCanvasVideoInputs,
  shouldGenerateVideoInPlace,
  type CanvasVideoInputMode,
} from "@/lib/canvas/references";
import { getVideoModelLimits } from "@/lib/video-model-limits";
import { is65535Provider } from "@/lib/video-platform";
import {
  placeCanvasGroupToolbar,
  placeCanvasContextMenu,
  placeCanvasNodeToolbar,
} from "@/lib/canvas/editor-layout";
import {
  canvasGroupDownloadItems,
  createCanvasMediaZip,
  orderCanvasImageItems,
  selectedCanvasVideoDownloadItems,
  type CanvasMediaDownloadItem,
} from "@/lib/canvas/download";
import { recordCanvasImages } from "@/lib/creation/history";
import {
  compileLocalEditPrompt,
  type LocalEditAnnotation,
} from "@/lib/local-edit";
import { compiledCanvasLocalEditPrompt } from "@/lib/canvas/local-edit-prompt";
import {
  requestPromptOptimization,
  runReversePrompt,
} from "@/lib/creation/agent";
import { type AgentGeneratedImage } from "@/lib/agent-client";
import AgentOrb, { busyOrbState, type AgentOrbState } from "@/components/AgentOrb";
import CanvasAgentDock, {
  CANVAS_AGENT_DOCK_OPEN_KEY,
} from "@/components/CanvasAgentDock";
import {
  CANVAS_AGENT_DOCK_IMAGE_DRAG_TYPE,
  CANVAS_AGENT_DOCK_MAX_REFERENCES,
  buildCanvasAgentDockContext,
  canvasAgentDockNodeLabel,
  canvasAgentDockPromptAnchor,
  canvasAgentDockStatus,
  type CanvasAgentDockPlan,
  type CanvasAgentDockPlanResult,
  type CanvasAgentDockChip,
  type CanvasAgentDockReference,
} from "@/lib/canvas/agent-dock";
import {
  buildOneTakeVideoRequest,
  normalizeOneTakeDuration,
  ONE_TAKE_DEFAULT_DURATION,
} from "@/lib/one-take-video-duration";
import {
  buildCinematicDirectorRequest,
  compileCinematicVideoPrompt,
  DEFAULT_CINEMATIC_OPENING_SETTINGS,
  parseCinematicDirectorPlan,
  resolvedCinematicDuration,
  type CinematicOpeningSettings,
} from "@/lib/cinematic-shock-opening-director";
import { assetKey, registerCanvasAsset, type AssetRecord } from "@/lib/assets";
import {
  addExistingCanvasAssetToCollection,
  registerCanvasAssetInCollection,
} from "@/lib/canvas/asset-library-service";
import { CollaborationMenu, CollaborationOverlay, useCanvasCollaboration } from "./CanvasCollaboration";
import { useCanvasWorkspaceSync } from "./useCanvasWorkspaceSync";
import { createClientUuid } from "@/lib/client-id";
import { workspaceRepository } from "@/lib/repositories/workspace-repository";
import CreationParameterEditor from "@/components/CreationParameterEditor";
import OneTakeDurationPicker from "@/components/OneTakeDurationPicker";
import ModelPicker from "@/components/ModelPicker";
import CanvasReferenceDraftStrip from "@/components/CanvasReferenceDraftStrip";
import type { CanvasProcessingKind } from "@/components/canvas/CanvasProcessingIndicator";
import CanvasEdgeLayer from "@/components/canvas/CanvasEdgeLayer";
import CanvasTextLightbox from "@/components/canvas/CanvasTextLightbox";
import CanvasQuickToolbar from "@/components/canvas/CanvasQuickToolbar";
import CanvasSelectionToolbar from "@/components/canvas/CanvasSelectionToolbar";
import { appendCanvasAgentAction, projectCanvasGroupContextMenuGroups, type CanvasContextMenuGroup, type CanvasQuickAction, type CanvasQuickToolbarActions } from "@/components/canvas/CanvasContextMenu";
import { createCanvasCopyImageAction, projectCanvasImageQuickActions, projectCanvasMediaSupportingActions } from "@/lib/canvas/menu-actions";
import { canvasRightOverlayInset, canvasVisibleStageWidth } from "@/lib/canvas/menu-layout";
import { canvasVideoTargetHasImageReference, variantRequirementsFor } from "@/lib/canvas/node-editor";
import { canvasUpscaleSource, maskStateForNode, nodeStatus, progressValue, variantStatesFor } from "@/lib/canvas/node-card";
import { nodeLabel } from "@/lib/canvas/menu-labels";
import {
  canvasSmartVariantSources,
  SMART_VARIANT_MAX_WAIT_MS,
  parseSmartVariantPlan,
  smartVariantPlanningPrompt,
  type SmartVariantPlan,
} from "@/lib/canvas/smart-variant";
import { smartVariantSourceUnits } from "@/lib/canvas/model";
import { canvasPromptOrbState } from "@/components/canvas/CanvasContextMenu";
import CanvasNodeEditorPopover from "@/components/canvas/CanvasNodeEditorPopover";
import CanvasAssetCollectionPicker from "@/components/canvas/CanvasAssetCollectionPicker";
import CanvasAudioPlayer from "@/components/canvas/CanvasAudioPlayer";
import CanvasWorkspaceHeader, { type CanvasPanel } from "@/components/canvas/CanvasWorkspaceHeader";
import CanvasViewport, { CanvasWorld } from "@/components/canvas/CanvasViewport";
import CanvasViewportOverlay from "@/components/canvas/CanvasViewportOverlay";
import CanvasEmptyState from "@/components/canvas/CanvasEmptyState";
import CanvasConnectionOverlay, { type CanvasConnectionNodePicker } from "@/components/canvas/CanvasConnectionOverlay";
import CanvasMarquee, { type CanvasMarqueeHandle } from "@/components/canvas/CanvasMarquee";
import { CONNECTION_STYLE_OPTIONS } from "@/components/canvas/CanvasPanels";
import { CanvasGeneratorHelp, CanvasVariantRequirementsEditor } from "@/components/canvas/CanvasVariantEditors";
import CanvasMinimap, { CanvasFitButton } from "@/components/canvas/CanvasMinimap";
import CanvasNodeReferenceStrip from "@/components/canvas/CanvasNodeReferenceStrip";
import CanvasNodeLayer from "@/components/canvas/CanvasNodeLayer";
import CanvasDeck, { type CanvasDeckMode } from "@/components/canvas/CanvasDeck";
import CanvasSmartVariantDialog from "@/components/canvas/CanvasSmartVariantDialog";
import CanvasContextMenuLayer from "@/components/canvas/CanvasContextMenuLayer";
import CanvasPanelLayer from "@/components/canvas/CanvasPanelLayer";
import CanvasMediaNodeCard from "@/components/canvas/CanvasMediaNodeCard";
import CanvasAngleNodeCard from "@/components/canvas/CanvasAngleNodeCard";
import CanvasGeneratorNodeCard from "@/components/canvas/CanvasGeneratorNodeCard";
import CanvasAgentNodeCard from "@/components/canvas/CanvasAgentNodeCard";
import CanvasAudioNodePanel from "@/components/canvas/CanvasAudioNodePanel";
import CanvasMaskSummary from "@/components/canvas/CanvasMaskSummary";
import CanvasImagePresetControl, { CanvasImagePresetBadge } from "@/components/canvas/CanvasImagePresetControl";
import CanvasUpscaleSettingsPanel from "@/components/canvas/CanvasUpscaleSettingsPanel";
import CanvasReferenceList from "@/components/canvas/CanvasReferenceList";
import { canvasMentionOption } from "@/components/canvas/mention-options";
import CanvasReferenceMentionMenu from "@/components/canvas/CanvasReferenceMentionMenu";
import CanvasUpscaleNodeCard from "@/components/canvas/CanvasUpscaleNodeCard";
import CanvasGroupLayer from "@/components/canvas/CanvasGroupLayer";
import CanvasGroupColorPopover from "@/components/canvas/CanvasGroupColorPopover";
import CanvasGroupLabelLayer from "@/components/canvas/CanvasGroupLabelLayer";
import MediaViewer from "@/components/MediaViewer";
import ImageLayerWorkbench from "@/components/ImageLayerWorkbench";
import LocalEditEditor from "@/components/MaskEditor";
import CanvasImageEditorWorkbench, {
  type CanvasImageEditorSaveRequest,
} from "@/components/canvas/CanvasImageEditorWorkbench";
import CanvasVideoClipWorkbench from "@/components/canvas/CanvasVideoClipWorkbench";
import PanoramaWorkbench, { type PanoramaSnapshot } from "@/components/canvas/PanoramaWorkbench";
import CanvasCinematicWorkbench, {
  type OneClickCinematicVideoSelection,
} from "@/components/canvas/CanvasCinematicWorkbench";
import CanvasCloneDialog, {
  type CanvasCloneReferenceOption,
  type CanvasCloneAssetOption,
} from "@/components/canvas/CanvasCloneDialog";
import CanvasGroupComposeDialog, {
  type CanvasGroupComposeSettings,
  type CanvasGroupComposeSource,
} from "@/components/canvas/CanvasGroupComposeDialog";
import type {
  CanvasAudioGenerationMeta,
  CanvasAudioDraft,
  CanvasAudioTranscriptionDraft,
  CanvasAudioTranscriptionMeta,
  CanvasAudioMusicDraft,
  CanvasAudioMusicTask,
  CanvasThreeDDraft,
  CanvasThreeDTaskSnapshot,
  CanvasCamera,
  CanvasAngleParams,
  CanvasConnectionStyle,
  CanvasDocument,
  CanvasEdge,
  CanvasGenerationParams,
  CanvasGroup,
  CanvasImageOperationMeta,
  CanvasInputRole,
  CanvasMediaKind,
  CanvasMaskState,
  CanvasNodeData,
  CanvasNode,
  CanvasNodeCreationKind,
  CanvasProject,
  CanvasRuntimeState,
  CanvasSnapshot,
  CanvasVariantState,
  CanvasUpscaleParams,
  CanvasVideoClipState,
  CanvasVideoEditorClip,
  CanvasVideoEditorState,
} from "@/lib/canvas/types";
import { canvasThreeDTaskNodeProjection } from "@/lib/canvas/three-d-generation";
import { assignCanvasThreeDReference, type CanvasThreeDReferenceSlot } from "@/lib/canvas/three-d-references";
import {
  updateCanvasAudioDraftDocument,
  updateCanvasAudioMusicDraftDocument,
  updateCanvasAudioSoundEffectDraftDocument,
  updateCanvasAudioMusicTaskDocument,
  updateCanvasAudioTranscriptionDraftDocument,
} from "@/lib/canvas/audio-tools";
import type { AngleGenerationInput } from "@/lib/angle-control";
import type { CloneJob } from "@/lib/clone/types";
import { normalizeVideoEditorState } from "@/lib/canvas/video-editor";
import { syncCanvasVideoEditorReferences } from "@/lib/canvas/video-editor-sync";
import { canvasNodesPositionOnly } from "@/lib/canvas/document-diff";
import {
  defaultCanvasVideoInputRole,
  updateCanvasVideoMode,
  updateCanvasVideoModeAuto,
  videoParamsForCanvasNode,
} from "@/lib/canvas/video-mode";
import {
  syncCanvasEditorDraftInputModes,
  type CanvasEditorDraft,
} from "@/lib/canvas/editor-draft-sync";
import {
  normalizeCanvasVideoClipState,
  videoClipDurationSeconds,
} from "@/lib/canvas/video-clip";
import {
  attachCanvasImageReferenceEdges,
  canvasImageReferencesForContinuation,
  referenceEdgeIdsForCanvasSource,
  referenceEdgesForCanvasTarget,
  referenceNodesForCanvasEdge,
} from "@/lib/canvas/reference-edges";
import { canvasInputRolesForTarget } from "@/lib/canvas/input-roles";
import { renderCanvasVideoEditor } from "@/lib/canvas/video-export";
import {
  renderCanvasImageGrid,
  renderCanvasImageGridComposite,
  renderCanvasImageOperation,
  type CanvasImageGridCompositeOptions,
  type ImageSize,
} from "@/lib/canvas/image-operations";
import {
  canvasOutpaintAspect,
  canvasOutpaintSourceRect,
  createCanvasOutpaintFinalizer,
} from "@/lib/canvas/outpaint-result";
import { canvasOutpaintPrompt } from "@/lib/canvas/outpaint-prompt";
import {
  canvasMaskStateFromParams,
  normalizeCanvasMaskState,
  setCanvasUpscaleResultMask,
  updateCanvasMaskState,
} from "@/lib/canvas/mask";
import {
  CANVAS_MIN_FIT_ZOOM,
  CANVAS_MIN_INTERACTIVE_ZOOM,
  canvasClientToStagePoint,
  canvasFitCamera,
  canvasStageToWorldPoint,
  canvasZoomCameraAtPoint,
  canvasWorldToStagePoint,
  type CanvasViewportPoint,
} from "@/lib/canvas/viewport";
import { canvasUpscaleSize, loadImageDimensions, seedVrTargetSize } from "@/lib/canvas/upscale";
import {
  mediaViewerItemForCanvasNode,
  mediaViewerReferencesForCanvasNode,
} from "@/lib/canvas/media-viewer";
import {
  CANVAS_MAX_REFERENCES,
  addReferenceDrafts,
  canvasReuseUsesSourceImage,
  cloneReuseDraft,
  dedupeReferenceDrafts,
  removeReferenceDraft,
  reorderReferenceDrafts,
  reuseDraftFromNode,
  type CanvasReferenceDraft,
  type CanvasReuseDraft,
} from "@/lib/canvas/reuse";
import {
  createCanvasReferenceDraft,
  createCanvasReferenceRecords,
  isCanvasReferencePickerCandidate,
} from "@/lib/canvas/reference-drafts";
import {
  snapCanvasNodePositions,
  type CanvasSnapGuide,
} from "@/lib/canvas/snap";
import { canvasVideoInputError } from "@/lib/canvas/video-input-validation";
import { canvasVideoInputCapabilities } from "@/lib/canvas/video-capabilities";
import { syncCanvasVideoReferences } from "@/lib/canvas/video-reference-sync";
import { canvasHistoryMask } from "@/lib/canvas/history-mask";
import {
  canvasFileFromDataUrl,
  hasExternalFileTransfer,
  isCanvasAudioFile,
  isCanvasTextReferenceFile,
} from "@/lib/canvas/file-input";
import { canvasEdgeMidpoint } from "@/lib/canvas/edge-geometry";
import { canvasVariantBatchStatus } from "@/lib/canvas/variant-status";
import {
  applyCanvasVariantStatePatch,
  canvasVariantImageNodeData,
  canvasVideoTaskProgress,
  canvasVariantVideoTaskStatus,
  canvasVariantVideoTaskData,
  canvasVariantImageRequest,
  canvasVariantVideoRequest,
  canvasVariantVideoNodeData,
  prepareCanvasVariantBatch,
} from "@/lib/canvas/variant-batch";
import { prepareCanvasVariantGeneration } from "@/lib/canvas/variant-generation";
import { canvasAngleReference } from "@/lib/canvas/angle-reference";
import {
  CANVAS_ANGLE_OWNER_REMOVED,
  cancelDeletedCanvasAngleGenerations,
  releaseCanvasAngleGeneration,
} from "@/lib/canvas/angle-generation-lifecycle";
import {
  resolveCanvasMentionTokens,
} from "@/lib/canvas/mention-resolution";
import {
  canvasImageParamsWithoutMask,
  copyCanvasGenerationParams,
  defaultCanvasGenerationParams,
  defaultMediaParams,
} from "@/lib/canvas/generation-params";
import { findCanvasNodePlacement } from "@/lib/canvas/node-placement";
import { canvasGenerationKey } from "@/lib/canvas/generation-key";
import {
  canvasGroupShortcutAction,
  canvasGroupShortcutTarget,
} from "@/lib/canvas/group-shortcut";
import { connectCanvasNodesInDocument } from "@/lib/canvas/connection-command";
import {
  canvasEdgeColorKeysByEntityId,
  canvasEdgeGeometryKeysByEntityId,
  visibleCanvasEdgeProjection,
} from "@/lib/canvas/edge-projection";
import {
  visibleCanvasGroupProjection,
  visibleCanvasNodeProjection,
} from "@/lib/canvas/visibility";
import {
  CANVAS_CREATE_MENU_INTERACTIVE_SELECTOR,
  canvasConnectableId,
  isCanvasWheelIsolatedTarget,
  isCanvasWheelIsolatedTargetWithOptions,
  isEditableTarget,
  isNativeTextSelectionInsideInteractionIsolation,
} from "@/lib/canvas/interaction-targets";
import {
  bindCanvasPinchZoom,
  handleCanvasTrackpadPanWheel,
  panCanvasCameraByWheel,
  startCanvasMiddleButtonPan,
} from "@/components/canvas/trackpad-input";
import {
  CANVAS_ALIGNMENT_OPTIONS,
  CANVAS_ARRANGE_MODE_OPTIONS,
  CANVAS_DISTRIBUTION_OPTIONS,
  canvasArrangeModeLabel,
} from "@/lib/canvas/layout-options";
import { copyCanvasImageToClipboard } from "@/lib/canvas/clipboard";
import {
  createCanvasClipboardPayload,
  duplicateCanvasNodes,
  isCanvasClipboardPayload,
  remapCanvasNodeReferences,
  type CanvasClipboardPayload,
} from "@/lib/canvas/clipboard-payload";
import { generateLocalDepthVideo } from "@/lib/local-depth-video-browser";
import { DEFAULT_DEPTH_QUALITY, depthQualityProfile, normalizeDepthQuality, type DepthQuality } from "@/lib/canvas/depth-settings";
import { applyTheme, readStoredTheme, saveTheme, subscribeToThemeChanges } from "@/lib/theme";
import { insertReferenceMention as insertCreativeMention, referenceMentionNumbers, referenceMentionRange as creativeReferenceMentionRange, appendTextReferenceContext, replaceNaturalReferenceLabels, resolveCreativeReferenceRoles, selectCreativeReferences } from "@/lib/creative-references";
import { applyCanvasMediaNaturalSizes, type CanvasMediaNaturalSize } from "@/lib/canvas/media-natural-size";
import {
  canvasImageRequestOperation,
  prepareCanvasImageReferenceRequest,
  resolveCanvasImageIntentForSubmit,
} from "@/lib/canvas/image-reference-request";
import ReferenceMentionEditor from "@/components/ReferenceMentionEditor";
import { readWorkspaceContext, updateWorkspaceContext, type WorkspaceContext } from "@/lib/workspace-context";
import {
  appendCreativeProjectVersion,
  appendAutomaticCreativeProjectVersion,
  appendImportedCreativeProjectVersions,
  creativeProjectVersion,
  creativeProjectIdForCanvas,
  creativeProjectSnapshotsEqual,
  readCreativeProjects,
  removeCreativeProjectVersion,
  saveCreativeProjects,
  saveCreativeProjectsWithQuotaRecovery,
  updateCreativeProjectBrief,
  updateCreativeProjectReferences,
  type CreativeProject,
  type CreativeProjectVersion,
} from "@/lib/creative-projects";
import { MAX_CREATIVE_PROJECT_REFERENCE_ASSETS, type CreativeProjectBrief } from "@/packages/contracts/creative";
import type { CanvasAgentRunContext } from "@/lib/canvas/run-context";
import { CANVAS_TASK_STALE_AFTER_MS, generationLogDisplayStatus, generationLogKind, generationLogNeedsAttention, generationLogOutputUrls } from "@/lib/canvas/activity-log";
import type { CanvasActivityLog } from "@/lib/canvas/activity-log";
import { canvasProjectDraftPrompt, seedCanvasProjectIntent } from "@/lib/canvas/project-progress";
import { projectWorkflowScaffold } from "@/lib/canvas/project-workflow";
import { ensureCanvasProjectReferenceAsset, resolveCanvasProjectReferenceAssets } from "@/lib/canvas/asset-library-service";
import {
  mergeProjectVisualReferences,
  projectDefaultReferenceMode,
  projectVisualReferenceAssetId,
  type ProjectVisualReference,
} from "@/lib/canvas/project-visual-references";
import { createProvenanceEdge, provenanceDraftsForSources } from "@/lib/provenance/normalize";
import VideoEditorNode from "@/components/VideoEditorNode";
import VideoEditorWorkbench from "@/components/VideoEditorWorkbench";
import { type AngleConsoleDraft } from "@/components/AngleConsole";
import CanvasAngleWorkbench from "@/components/canvas/CanvasAngleWorkbench";

type CanvasGenerationMode = Exclude<CanvasMediaKind, "audio" | "3d">;
type Mode = CanvasGenerationMode | "text";
type ConnectionStyle = CanvasConnectionStyle;
type CanvasTheme = "light" | "dark";
type CanvasCursorTask =
  | "idle"
  | "panning"
  | "selecting"
  | "connecting"
  | "dragging"
  | "resizing"
  | "copying"
  | "referencing";
type CanvasReferencePicker = {
  targetId: string;
  mode: "connected" | "draft";
  role?: CanvasInputRole;
  threeDSlot?: CanvasThreeDReferenceSlot;
};
type Point = CanvasViewportPoint;
const CANVAS_VIDEO_MAX_WAIT_MS = 30 * 60 * 1000;
const CANVAS_CONNECTION_CANCEL_SHOW_DELAY_MS = 140;

function waitMs(milliseconds: number) {
  return new Promise<void>((resolve) => window.setTimeout(resolve, milliseconds));
}

async function rerenderCloneTimeline(jobId: string, timeline: CanvasVideoEditorState) {
  const response = await fetch(`/api/clone/jobs/${jobId}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ action: "rerender", timeline }),
  });
  const body = await response.json().catch(() => ({})) as { job?: CloneJob; error?: string };
  if (!response.ok || !body.job) throw new Error(body.error || "克隆时间轴提交失败");
  let job = body.job;
  const deadline = Date.now() + 30 * 60 * 1000;
  while (Date.now() < deadline) {
    if (job.stage === "done" && job.timeline.finalVideoUrl) return job;
    if (job.stage === "failed" || job.stage === "cancelled") throw new Error(job.error || job.message || "克隆时间轴合成失败");
    await waitMs(1500);
    const statusResponse = await fetch(`/api/clone/jobs/${jobId}`, { cache: "no-store" });
    const statusBody = await statusResponse.json().catch(() => ({})) as { job?: CloneJob; error?: string };
    if (!statusResponse.ok || !statusBody.job) throw new Error(statusBody.error || "无法读取克隆合成进度");
    job = statusBody.job;
  }
  throw new Error("克隆时间轴合成等待超时，请稍后在克隆任务中查看");
}

type Notice = { message: string; kind: "ok" | "error" };
type CanvasGenerationLog = GenerationLog;
type CanvasContextMenuState = {
  x: number;
  y: number;
  world: Point;
  menu: "node" | "group" | "create" | "tools";
  nodeId?: string;
  groupId?: string;
};
type MentionState = { start: number; end: number; query: string } | null;

type CanvasDrafts = {
  image: { prompt: string; params: ImageCreationSettings };
  video: { prompt: string; params: VideoCreationSettings };
  text: { prompt: string; params: AgentCreationSettings };
};
type CanvasDeckSource =
  | { kind: "text"; prompt: string; params: AgentCreationSettings; node: CanvasNode | null; target: CanvasNode | null }
  | { kind: "image"; prompt: string; params: ImageCreationSettings; node: CanvasNode | null; target: CanvasNode | null }
  | { kind: "video"; prompt: string; params: VideoCreationSettings; node: CanvasNode | null; target: CanvasNode | null };
type CanvasGenerationRequest = {
  nodeId?: string;
  prompt?: string;
  userPrompt?: string;
  params?: CanvasGenerationParams;
  agentTask?: CanvasAgentTask;
  durationSeconds?: number;
  referenceNodeIds?: string[];
  useCurrentImageAsReference?: boolean;
  presetId?: string;
  presetName?: string;
  excludedProjectReferenceAssetIds?: string[];
};

type Interaction =
  | {
      kind: "pan";
      pointerId: number;
      startX: number;
      startY: number;
      camera: CanvasCamera;
      changed: boolean;
      clearSelectionOnClick: boolean;
    }
  | {
      kind: "nodePress";
      pointerId: number;
      startX: number;
      startY: number;
      startTime: number;
      nodeId: string;
      nodeIds: string[];
      positions: Record<string, Point>;
      shiftKey: boolean;
      doubleClick?: boolean;
      originGroupId?: string;
      copyOnMove?: boolean;
      preserveInputConnections?: boolean;
    }
  | {
      kind: "drag";
      pointerId: number;
      startX: number;
      startY: number;
      nodeIds: string[];
      positions: Record<string, Point>;
      changed: boolean;
      snapGuides: CanvasSnapGuide[];
      originGroupId?: string;
      copyOnMove?: boolean;
      preserveInputConnections?: boolean;
    }
  | {
      kind: "resize";
      pointerId: number;
      startX: number;
      startY: number;
      nodeId: string;
      width: number;
      height: number;
      changed: boolean;
    }
  | {
      kind: "resizeGroup";
      pointerId: number;
      startX: number;
      startY: number;
      groupId: string;
      bounds: { x: number; y: number; w: number; h: number };
      origin: Point;
      nodes: Record<string, { x: number; y: number; w: number; h: number }>;
      changed: boolean;
    }
  | {
      kind: "marquee";
      pointerId: number;
      startX: number;
      startY: number;
      startStageX: number;
      startStageY: number;
      changed: boolean;
      additive: boolean;
      baseSelection: string[];
      pendingClientX: number;
      pendingClientY: number;
      frameId: number | null;
    }
  | {
      kind: "connect";
      pointerId: number;
      sourceId: string;
      sourcePort: "left" | "right";
      end: Point;
      start: Point;
    };
type ConnectionPreview = {
  sourceId: string;
  start: Point;
  end: Point;
  sourcePort: "left" | "right";
};

const CANVAS_SETTINGS_KEY = "sanmao.canvas.settings";
const CANVAS_ARRANGE_MODE_KEY = "sanmao.canvas.arrange-mode";
function clamp(value: number, min: number, max: number) {
  return Math.max(min, Math.min(max, value));
}
function formatPercent(value: number) {
  return `${Math.round(value * 100)}%`;
}

async function waitForCanvasUpscaleTask(taskId: string, requestId: string) {
  return waitForCanvasUpscaleResult(taskId, requestId, {
    readTask: (id) => getCanvasUpscaleTask(id, AbortSignal.timeout(10_000)),
    readLog: (id) => getCanvasAgentGeneration(id, AbortSignal.timeout(10_000)),
  });
}

function isGenerationPendingError(error: unknown): error is Error & { generationPending?: boolean; agentPending?: boolean; providerAcceptedTask?: boolean; providerPossiblyAccepted?: boolean; taskId?: string } {
  if (!error || typeof error !== "object") return false;
  const value = error as { generationPending?: unknown; agentPending?: unknown; providerAcceptedTask?: unknown; providerPossiblyAccepted?: unknown };
  return value.generationPending === true || value.agentPending === true || value.providerAcceptedTask === true || value.providerPossiblyAccepted === true;
}

function isCanvasBackgroundTaskError(error: unknown) {
  if (isGenerationPendingError(error)) return true;
  const responseBody = error && typeof error === "object" && "responseBody" in error
    ? (error as { responseBody?: unknown }).responseBody
    : undefined;
  if (responseBody && typeof responseBody === "object" && "providerPossiblyAccepted" in responseBody
    && (responseBody as { providerPossiblyAccepted?: unknown }).providerPossiblyAccepted === true) return true;
  const message = error instanceof Error ? error.message : String(error || "");
  return /Agent 请求超时|Agent 流式响应不完整|请求已中断|请求已取消|连接中断|后台处理中|fetch failed|failed to fetch|network(?: error)?|timeout|timed out/i.test(message);
}

export default function SuperCanvas() {
  const router = useRouter();
  const stageRef = useRef<HTMLDivElement | null>(null);
  const deckRef = useRef<HTMLDivElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const pendingFilePositionRef = useRef<Point | null>(null);
  const workflowInputRef = useRef<HTMLInputElement | null>(null);
  const openFilePicker = useCallback((position?: Point) => {
    pendingFilePositionRef.current = position || null;
    fileInputRef.current?.click();
  }, []);
  const deckPromptRef = useRef<HTMLDivElement | null>(null);
  const interactionRef = useRef<Interaction | null>(null);
  const middleButtonPanPointerIdRef = useRef<number | null>(null);
  const lastNodePressRef = useRef<{ nodeId: string; at: number } | null>(null);
  const canvasPointerDownRef = useRef<{ pointerId: number; interactive: boolean } | null>(null);
  const canvasClipboardRef = useRef<CanvasClipboardPayload | null>(null);
  const initialDocumentRef = useRef<CanvasDocument>(normalizeDocument(null));
  const canvasCoreRef = useRef(new CanvasCore<CanvasDocument>(initialDocumentRef.current));
  const canvasProjectSessionRef = useRef(new CanvasProjectSession());
  const workspaceDraftRef = useRef<ReturnType<typeof registerWorkspaceDraft> | null>(null);
  const subscribeCanvasCore = useCallback(
    (listener: () => void) => canvasCoreRef.current.subscribe(listener),
    [],
  );
  const getCanvasDocument = useCallback(
    () => canvasCoreRef.current.document(),
    [],
  );
  const getCanvasSelection = useCallback(
    () => canvasCoreRef.current.selection(),
    [],
  );
  const saveTimerRef = useRef<number | null>(null);
  const pausedCanvasSaveDocumentRef = useRef<CanvasDocument | null>(null);
  const autoCheckpointTimerRef = useRef<number | null>(null);
  const autoCheckpointQueueRef = useRef<Map<string, { projectId: string; canvasId: string; triggerIds: Set<string> }>>(new Map());
  const autoCheckpointFlushRef = useRef<() => void | Promise<void>>(() => {});
  const autoCheckpointIntervalMinutesRef = useRef<AutoProjectCheckpointIntervalMinutes>(DEFAULT_AUTO_PROJECT_CHECKPOINT_INTERVAL_MINUTES);
  const zoomFrameRef = useRef<number | null>(null);
  const pendingZoomCameraRef = useRef<CanvasCamera | null>(null);
  const zoomBusyTimerRef = useRef<number | null>(null);
  const pollTimersRef = useRef<Set<number>>(new Set());
  const pollAttemptsRef = useRef<Map<string, number>>(new Map());
  const pollStartedAtRef = useRef<Map<string, number>>(new Map());
  const runGenerationRef = useRef<
    ((request?: CanvasGenerationRequest) => Promise<void>) | null
  >(null);
  const toggleEditorRef = useRef<((node: CanvasNode) => void) | null>(null);
  const runUpscaleNodeRef = useRef<((node: CanvasNode) => Promise<void>) | null>(null);
  const mountedRef = useRef(true);
  const generationKeysRef = useRef<Set<string>>(new Set());
  const recoveryTasksRef = useRef<Set<string>>(new Set());
  const finalizeOutpaintUrls = useMemo(() => createCanvasOutpaintFinalizer(async (blob) => {
    const asset = await uploadCanvasAsset(
      new File([blob], `扩图原图保护-${uid("image")}.png`, { type: "image/png" }),
      { preservePixels: true },
    );
    return asset.url;
  }), []);
  const angleAbortControllersRef = useRef<Map<string, AbortController>>(new Map());
  const imageRequestAbortControllersRef = useRef<Map<string, {
    controller: AbortController;
    settled: Promise<void>;
  }>>(new Map());
  const agentRequestAbortControllersRef = useRef<Map<string, {
    controller: AbortController;
    settled: Promise<void>;
  }>>(new Map());
  const pendingMediaNaturalSizesRef = useRef<CanvasMediaNaturalSize[]>([]);
  const mediaNaturalSizeFrameRef = useRef<number | null>(null);
  const registeredAssetKeysRef = useRef<Set<string>>(new Set());
  const spaceHeldRef = useRef(false);
  const [ready, setReady] = useState(false);
  const [runtime, setRuntime] = useState<CanvasRuntimeState | null>(null);
  const [cancellableCanvasTaskIds, setCancellableCanvasTaskIds] = useState<ReadonlySet<string>>(() => new Set());
  const [cloneDialogOpen, setCloneDialogOpen] = useState(false);
  // 只展示已进入生成队列的后台任务。planned 是待用户确认的编辑状态，不能误报为「进行中」。
  const [cloneTask, setCloneTask] = useState<{ id: string; message: string; progress: number } | null>(null);
  const cloneRunningIdRef = useRef("");
  const [runtimeError, setRuntimeError] = useState("");
  const [projects, setProjects] = useState<CanvasProject[]>([]);
  const [creativeProjects, setCreativeProjects] = useState<CreativeProject[]>([]);
  const [projectVisualReferences, setProjectVisualReferences] = useState<ProjectVisualReference[]>([]);
  const [activeProjectId, setActiveProjectId] = useState("");
  const [workspaceContext] = useState<WorkspaceContext>(() => readWorkspaceContext());
  const projectBriefRef = useRef<CreativeProjectBrief | null>(null);
  const runTrackedCanvasImageRequest = useCallback(async (input: Parameters<typeof generateCanvasImage>[0]) => {
    const requestInput = { ...input, projectBrief: input.projectBrief ?? projectBriefRef.current };
    const taskId = String(input.taskId || "").trim();
    if (!taskId) return generateCanvasImage(requestInput);

    const controller = new AbortController();
    const signal = requestInput.signal
      ? AbortSignal.any([requestInput.signal, controller.signal])
      : controller.signal;
    let markSettled = () => {};
    const settled = new Promise<void>((resolve) => { markSettled = resolve; });
    const activeRequest = { controller, settled };
    imageRequestAbortControllersRef.current.set(taskId, activeRequest);
    setCancellableCanvasTaskIds(new Set([
      ...imageRequestAbortControllersRef.current.keys(),
      ...agentRequestAbortControllersRef.current.keys(),
    ]));
    try {
      return await generateCanvasImage({ ...requestInput, signal });
    } catch (error) {
      if (!signal.aborted) throw error;
      if (requestInput.signal?.aborted) throw error;
      const stopped = new Error(
        "已停止等待图片结果。服务商若已受理请求，仍可能继续生成或计费。",
      ) as Error & { canvasWaitStopped: true; taskId: string; generationPending?: true };
      stopped.canvasWaitStopped = true;
      stopped.taskId = taskId;
      if (isGenerationPendingError(error)) stopped.generationPending = true;
      throw stopped;
    } finally {
      markSettled();
      if (imageRequestAbortControllersRef.current.get(taskId) === activeRequest) {
        imageRequestAbortControllersRef.current.delete(taskId);
        setCancellableCanvasTaskIds(new Set([
          ...imageRequestAbortControllersRef.current.keys(),
          ...agentRequestAbortControllersRef.current.keys(),
        ]));
      }
    }
  }, []);
  const document = useSyncExternalStore(
    subscribeCanvasCore,
    getCanvasDocument,
    getCanvasDocument,
  );
  const canvasSelection = useSyncExternalStore(
    subscribeCanvasCore,
    getCanvasSelection,
    getCanvasSelection,
  );
  const selectedIds = useMemo(() => new Set(canvasSelection.nodeIds), [canvasSelection.nodeIds]);
  const canvasNodeIds = useMemo(
    () => new Set(document.nodes.map((node) => node.id)),
    [document.nodes],
  );
  const canvasTaskIds = useMemo(
    () => new Set(document.nodes.flatMap((node) => [
      ...canvasNodeTaskIds(node),
      ...(node.data.variantStates || []).flatMap((state) => state.taskIds || []),
    ].map((taskId) => String(taskId || "").trim()).filter(Boolean))),
    [document.nodes],
  );
  const selectedGroupId = canvasSelection.groupId || null;
  const selectedEdgeId = canvasSelection.edgeId || null;
  const setSelectedIds = useCallback(
    (value: Set<string> | ((current: Set<string>) => Set<string>)) => {
      const current = new Set(canvasCoreRef.current.selection().nodeIds);
      const next = typeof value === "function" ? value(current) : value;
      canvasCoreRef.current.setSelection({
        ...canvasCoreRef.current.selection(),
        nodeIds: [...next],
      });
    },
    [],
  );
  const setSelectedGroupId = useCallback((value: string | null) => {
    canvasCoreRef.current.setSelection({
      ...canvasCoreRef.current.selection(),
      groupId: value || undefined,
    });
  }, []);
  const setSelectedEdgeId = useCallback(
    (value: string | null | ((current: string | null) => string | null)) => {
      const current = canvasCoreRef.current.selection().edgeId || null;
      const next = typeof value === "function" ? value(current) : value;
      canvasCoreRef.current.setSelection({
        ...canvasCoreRef.current.selection(),
        edgeId: next || undefined,
      });
    },
    [],
  );
  const [referencePicker, setReferencePicker] = useState<CanvasReferencePicker | null>(null);
  const [referencePickerHoverNodeId, setReferencePickerHoverNodeId] = useState<string | null>(null);
  const [referencePickerFlashNodeId, setReferencePickerFlashNodeId] = useState<string | null>(null);
  const [expandedEditorId, setExpandedEditorId] = useState<string | null>(null);
  const [currentImageReferenceByNode, setCurrentImageReferenceByNode] = useState<Record<string, boolean>>({});
  const [nodeGestureActive, setNodeGestureActive] = useState(false);
  const [quickToolbarNodeId, setQuickToolbarNodeId] = useState<string | null>(
    null,
  );
  const [imageEditorNodeId, setImageEditorNodeId] = useState<string | null>(null);
  const [videoClipEditorNodeId, setVideoClipEditorNodeId] = useState<string | null>(null);
  const [videoEditorNodeId, setVideoEditorNodeId] = useState<string | null>(null);
  const [angleNodeId, setAngleNodeId] = useState<string | null>(null);
  const [angleImageNodeId, setAngleImageNodeId] = useState<string | null>(null);
  const [oneClickCinematicNodeId, setOneClickCinematicNodeId] = useState<string | null>(null);
  const [pendingClickNodeId, setPendingClickNodeId] = useState<string | null>(null);
  const [editorDrafts, setEditorDrafts] = useState<Record<string, CanvasEditorDraft>>({});
  const [customImagePresets, setCustomImagePresets] = useState<CustomImagePreset[]>(() => readCustomImagePresets());
  // History is owned by CanvasCore. React only keeps a render tick so controls
  // can project the Core history without maintaining a second state machine.
  const [, setHistoryVersion] = useState(0);
  const canvasHistory = canvasCoreRef.current.history();
  const [mode, setMode] = useState<Mode>("image");
  const [drafts, setDrafts] = useState<CanvasDrafts>({
    image: { prompt: "", params: readSharedCreationSettings("image") },
    video: { prompt: "", params: readSharedCreationSettings("video") },
    text: { prompt: "", params: readSharedCreationSettings("text") },
  });
  const [saving, setSaving] = useState(false);
  const [batchDownloading, setBatchDownloading] = useState(false);
  const [composingGroupId, setComposingGroupId] = useState<string | null>(null);
  const [composeDialogGroupId, setComposeDialogGroupId] = useState<string | null>(null);
  const [composeDialogSources, setComposeDialogSources] = useState<CanvasGroupComposeSource[]>([]);
  const [arrangeMode, setArrangeMode] = useState<CanvasArrangeMode>(() => {
    if (typeof window === "undefined") return "grid";
    try {
      const stored = window.localStorage.getItem(CANVAS_ARRANGE_MODE_KEY);
      return CANVAS_ARRANGE_MODE_OPTIONS.some((option) => option.value === stored)
        ? stored as CanvasArrangeMode
        : "grid";
    } catch {
      return "grid";
    }
  });
  const [arrangeGroupMenuOpen, setArrangeGroupMenuOpen] = useState(false);
  const [saveError, setSaveError] = useState(false);
  const { status: workspaceSyncStatus, initial: initialSync, start: startCanvasSync, retry: retrySync, continueLocally, paused: collaborationActive } = useCanvasWorkspaceSync();
  const [generationKeys, setGenerationKeys] = useState<Set<string>>(new Set());
  const [notice, setNotice] = useState<Notice | null>(null);
  const [snapGuides, setSnapGuides] = useState<CanvasSnapGuide[]>([]);
  const toggleSnap = useCallback(() => {
    setSnapEnabled((current) => !current);
    setSnapGuides([]);
    const interaction = interactionRef.current;
    if (interaction?.kind === "drag") interaction.snapGuides = [];
  }, []);
  const [contextMenu, setContextMenu] = useState<CanvasContextMenuState | null>(null);
  const [lightbox, setLightbox] = useState<{
    nodeId: string;
    compare: boolean;
  } | null>(null);
  const [lightboxReturnPanel, setLightboxReturnPanel] = useState<"activity" | null>(null);
  const [layerWorkbenchNodeId, setLayerWorkbenchNodeId] = useState<string | null>(null);
  const activityPanelScrollTopRef = useRef<number | null>(null);
  /* Agent 面板里还没落画布的图也要能看大图：复用同一个媒体预览器。 */
  const [agentDockPreview, setAgentDockPreview] = useState<{
    images: AgentGeneratedImage[];
    index: number;
  } | null>(null);
  const [panoramaNodeId, setPanoramaNodeId] = useState<string | null>(null);
  const [reuseDraft, setReuseDraft] = useState<CanvasReuseDraft | null>(null);
  const [reusePromptBeforeOptimization, setReusePromptBeforeOptimization] = useState<string | null>(null);
  const [deckPromptBeforeOptimization, setDeckPromptBeforeOptimization] = useState<string | null>(null);
  const [canvasPromptOptimizing, setCanvasPromptOptimizing] = useState(false);
  const [reverseAgentNodeId, setReverseAgentNodeId] = useState<string | null>(null);
  const [reusePreview, setReusePreview] = useState<CanvasReferenceDraft | null>(null);
  const [textLightboxNodeId, setTextLightboxNodeId] = useState<string | null>(
    null,
  );
  const [activePanel, setActivePanel] = useState<"assets" | "activity" | "settings" | "shortcuts" | null>(null);
  const [topbarCollapsed, setTopbarCollapsed] = useState(() => {
    if (typeof window === "undefined") return false;
    try { return window.localStorage.getItem("sanmao.canvas.topbar.collapsed") === "true"; } catch { return false; }
  });
  const [projectMenuOpen, setProjectMenuOpen] = useState(false);
  const [projectVersions, setProjectVersions] = useState<CreativeProjectVersion[]>([]);
  // Keep high-frequency marquee previews inside the lightweight overlay.
  const marqueeRef = useRef<CanvasMarqueeHandle>(null);
  const [connection, setConnection] = useState<ConnectionPreview | null>(null);
  const [connectionNodePicker, setConnectionNodePicker] =
    useState<CanvasConnectionNodePicker | null>(null);
  const [connectionTargetId, setConnectionTargetId] = useState<string | null>(
    null,
  );
  const [connectionCancelEdgeId, setConnectionCancelEdgeId] = useState<
    string | null
  >(null);
  const [connectionCancelPointer, setConnectionCancelPointer] =
    useState<Point | null>(null);
  const connectionHoverEdgeRef = useRef<string | null>(null);
  const connectionCancelButtonHoverRef = useRef(false);
  const connectionCancelHideTimerRef = useRef<number | null>(null);
  const connectionCancelShowTimerRef = useRef<number | null>(null);
  const connectionCancelShowEdgeRef = useRef<string | null>(null);
  const connectionCancelShowPositionRef = useRef<Point | null>(null);
  const [logs, setLogs] = useState<CanvasActivityLog[]>([]);
  const [generationLogs, setGenerationLogs] = useState<CanvasGenerationLog[]>([]);
  const [generationLogsLoading, setGenerationLogsLoading] = useState(false);
  const generationLogsRefreshRef = useRef<Promise<void> | null>(null);
  const [draggingNodeIds, setDraggingNodeIds] = useState<Set<string>>(
    new Set(),
  );
  const [deckCollapsed, setDeckCollapsed] = useState(() => {
    if (typeof window === "undefined") return false;
    try {
      return (
        window.localStorage.getItem("sanmao.canvas.deck.collapsed") === "true"
      );
    } catch {
      return false;
    }
  });
  const [editingNodeId, setEditingNodeId] = useState<string | null>(null);
  const [renamingNodeId, setRenamingNodeId] = useState<string | null>(null);
  const [renamingGroupId, setRenamingGroupId] = useState<string | null>(null);
  const [groupColorPopoverId, setGroupColorPopoverId] = useState<string | null>(null);
  const [stageSize, setStageSize] = useState({ width: 1200, height: 760 });
  const [deckHeight, setDeckHeight] = useState(0);
  const [connectionStyle, setConnectionStyle] =
    useState<ConnectionStyle>("curve");
  const [edgesVisible, setEdgesVisible] = useState(true);
  const [depthQuality, setDepthQuality] = useState<DepthQuality>(DEFAULT_DEPTH_QUALITY);
  const [autoCheckpointIntervalMinutes, setAutoCheckpointIntervalMinutes] = useState<AutoProjectCheckpointIntervalMinutes>(DEFAULT_AUTO_PROJECT_CHECKPOINT_INTERVAL_MINUTES);
  const [snapEnabled, setSnapEnabled] = useState(true);
  const [theme, setTheme] = useState<CanvasTheme>(readStoredTheme);
  const [mentionState, setMentionState] = useState<MentionState>(null);
  const [variantMentionState, setVariantMentionState] = useState<MentionState>(null);
  const [panReady, setPanReady] = useState(false);
  const [panActive, setPanActive] = useState(false);
  const [zoomBusy, setZoomBusy] = useState(false);
  const [maskNodeId, setMaskNodeId] = useState<string | null>(null);
  const [cursorTask, setCursorTask] = useState<CanvasCursorTask>("idle");
  const [assetRefresh, setAssetRefresh] = useState(0);
  const [assetLibraryCollectionId, setAssetLibraryCollectionId] =
    useState("all");
  const [assetCollectionPickerNodeId, setAssetCollectionPickerNodeId] =
    useState<string | null>(null);
  const [assetDropGroupId, setAssetDropGroupId] = useState<string | null>(
    null,
  );
  const [fileDropActive, setFileDropActive] = useState(false);
  /* 从面板拖出来的图片：和拖文件共用高亮，但提示语要说清它是“落到画布上”。 */
  const [agentDropActive, setAgentDropActive] = useState(false);

  useEffect(() => {
    const syncPresets = () => setCustomImagePresets(readCustomImagePresets());
    window.addEventListener("storage", syncPresets);
    window.addEventListener("sanmao-image-presets-change", syncPresets);
    return () => {
      window.removeEventListener("storage", syncPresets);
      window.removeEventListener("sanmao-image-presets-change", syncPresets);
    };
  }, []);

  const closeCanvasOverlayConflicts = useCallback(() => {
    setContextMenu(null);
    setProjectMenuOpen(false);
    setReusePreview(null);
    setLightbox(null);
    setLightboxReturnPanel(null);
    setPanoramaNodeId(null);
    setTextLightboxNodeId(null);
    setMaskNodeId(null);
    setVideoClipEditorNodeId(null);
    setVideoEditorNodeId(null);
    setAngleNodeId(null);
    setAngleImageNodeId(null);
    setOneClickCinematicNodeId(null);
    setAssetCollectionPickerNodeId(null);
    setActivePanel(null);
    setArrangeGroupMenuOpen(false);
    setComposeDialogGroupId(null);
    setEditingNodeId(null);
    setExpandedEditorId(null);
    setConnectionNodePicker(null);
    setConnectionTargetId(null);
    setConnection(null);
    setMentionState(null);
    setVariantMentionState(null);
  }, []);
  const openCanvasMediaViewer = useCallback(
    (nodeId: string, compare = false, returnPanel: "activity" | null = null) => {
      closeCanvasOverlayConflicts();
      setLightboxReturnPanel(returnPanel);
      setLightbox({ nodeId, compare });
    },
    [closeCanvasOverlayConflicts],
  );
  const openCanvasLayerWorkbench = useCallback((nodeId: string) => {
    const node = nodeById(canvasCoreRef.current.document(), nodeId);
    if (!node?.data.layerSet?.layers.length) return;
    setLightbox(null);
    setLayerWorkbenchNodeId(nodeId);
  }, []);
  const openCanvasTextViewer = useCallback(
    (nodeId: string) => {
      closeCanvasOverlayConflicts();
      setTextLightboxNodeId(nodeId);
    },
    [closeCanvasOverlayConflicts],
  );
  const openCanvasMaskEditor = useCallback(
    (nodeId: string) => {
      if (!isCanvasReadyImageSource(nodeById(canvasCoreRef.current.document(), nodeId))) return;
      closeCanvasOverlayConflicts();
      setMaskNodeId(nodeId);
    },
    [closeCanvasOverlayConflicts],
  );
  const openCanvasAssetPicker = useCallback(
    (nodeId: string) => {
      closeCanvasOverlayConflicts();
      setAssetCollectionPickerNodeId(nodeId);
    },
    [closeCanvasOverlayConflicts],
  );
  const openCanvasAudioPanel = useCallback(
    (nodeId: string) => {
      closeCanvasOverlayConflicts();
      setSelectedIds(new Set([nodeId]));
      setSelectedGroupId(null);
      setQuickToolbarNodeId(null);
      setExpandedEditorId(nodeId);
      setLightbox(null);
      setReuseDraft(null);
    },
    [closeCanvasOverlayConflicts],
  );
  const openCanvasVideoEditor = useCallback(
    (nodeId: string) => {
      closeCanvasOverlayConflicts();
      setSelectedIds(new Set([nodeId]));
      setSelectedGroupId(null);
      setVideoEditorNodeId(nodeId);
    },
    [closeCanvasOverlayConflicts],
  );
  const openCanvasVideoClipEditor = useCallback(
    (nodeId: string) => {
      const node = nodeById(canvasCoreRef.current.document(), nodeId);
      if (node?.type !== "media" || node.data.kind !== "video" || !node.data.url) {
        return;
      }
      closeCanvasOverlayConflicts();
      setSelectedIds(new Set([nodeId]));
      setSelectedGroupId(null);
      setQuickToolbarNodeId(null);
      setVideoClipEditorNodeId(nodeId);
    },
    [closeCanvasOverlayConflicts],
  );
  const openCanvasAngleConsole = useCallback(
    (nodeId: string) => {
      const node = nodeById(canvasCoreRef.current.document(), nodeId);
      if (!node || node.type !== "angle") return;
      closeCanvasOverlayConflicts();
      setSelectedIds(new Set([nodeId]));
      setSelectedGroupId(null);
      setQuickToolbarNodeId(null);
      setAngleNodeId(nodeId);
    },
    [closeCanvasOverlayConflicts],
  );
  const openImageAngleConsole = useCallback(
    (nodeId: string) => {
      const node = nodeById(canvasCoreRef.current.document(), nodeId);
      if (!node || !isCanvasReadyImageSource(node)) return;
      closeCanvasOverlayConflicts();
      setSelectedIds(new Set([nodeId]));
      setSelectedGroupId(null);
      setQuickToolbarNodeId(null);
      setAngleImageNodeId(nodeId);
    },
    [closeCanvasOverlayConflicts],
  );
  const closePanoramaWorkbench = useCallback(() => {
    setPanoramaNodeId(null);
  }, []);
  const closeAngleWorkbench = useCallback(() => {
    setAngleNodeId(null);
    setAngleImageNodeId(null);
  }, []);
  const openCanvasPanel = useCallback(
    (panel: CanvasPanel) => {
      closeCanvasOverlayConflicts();
      setAgentDockOpen(false);
      setActivePanel(panel);
    },
    [closeCanvasOverlayConflicts],
  );

  useEffect(() => {
    const initial = readStoredTheme();
    setTheme(initial);
    applyTheme(initial);
    return subscribeToThemeChanges(setTheme);
  }, []);

  useEffect(() => {
    if (!reuseDraft) setReusePromptBeforeOptimization(null);
  }, [reuseDraft]);

  const toggleTheme = useCallback(() => {
    const next: CanvasTheme = theme === "light" ? "dark" : "light";
    setTheme(next);
    saveTheme(next);
  }, [theme]);

  const toggleDeckCollapsed = () =>
    setDeckCollapsed((value) => {
      const next = !value;
      try {
        window.localStorage.setItem(
          "sanmao.canvas.deck.collapsed",
          String(next),
        );
      } catch {
        /* local storage is optional */
      }
      return next;
    });

  const chooseArrangeMode = useCallback((value: CanvasArrangeMode) => {
    setArrangeMode(value);
    try {
      window.localStorage.setItem(CANVAS_ARRANGE_MODE_KEY, value);
    } catch {
      /* local storage is optional */
    }
  }, []);

  useEffect(() => {
    if (!arrangeGroupMenuOpen) return;
    const closeOnOutsidePointer = (event: PointerEvent) => {
      const target = event.target instanceof Element ? event.target : null;
      if (!target?.closest(".canvas-group-arrange-control")) {
        setArrangeGroupMenuOpen(false);
      }
    };
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      setArrangeGroupMenuOpen(false);
    };
    window.document.addEventListener("pointerdown", closeOnOutsidePointer);
    window.document.addEventListener("keydown", closeOnEscape, true);
    return () => {
      window.document.removeEventListener("pointerdown", closeOnOutsidePointer);
      window.document.removeEventListener("keydown", closeOnEscape, true);
    };
  }, [arrangeGroupMenuOpen]);

  const currentProject = projects.find(
    (project) => project.id === activeProjectId,
  );
  const creativeProject = creativeProjects.find((project) => project.id === currentProject?.projectId);
  const projectBrief = creativeProject?.brief || null;
  const projectReferenceAssetIds = creativeProject?.referenceAssetIds || [];
  const projectReferenceKey = projectReferenceAssetIds.join("\n");
  projectBriefRef.current = projectBrief;
  useEffect(() => {
    let active = true;
    void resolveCanvasProjectReferenceAssets(projectReferenceAssetIds).then((references) => {
      if (active) setProjectVisualReferences(references);
    }).catch(() => {
      if (active) setProjectVisualReferences([]);
    });
    return () => { active = false; };
  }, [currentProject?.projectId, projectReferenceKey]);
  useEffect(() => {
    const projectId = currentProject?.projectId;
    setProjectVersions(projectId
      ? readCreativeProjects().find((project) => project.id === projectId)?.versions || []
      : []);
  }, [currentProject?.projectId]);
  const selectedAssetIds = useMemo(
    () => document.nodes
      .filter((node) => selectedIds.has(node.id))
      .map((node) => String(node.data.assetId || node.id).trim())
      .filter(Boolean),
    [document.nodes, selectedIds],
  );
  const agentWorkspaceContext = useMemo<WorkspaceContext>(() => ({
    ...workspaceContext,
    creativeProjectId: currentProject?.projectId || workspaceContext.creativeProjectId,
    canvasId: activeProjectId || undefined,
    selectedNodeIds: [...selectedIds],
    assetIds: selectedAssetIds,
  }), [activeProjectId, currentProject?.projectId, selectedAssetIds, selectedIds, workspaceContext]);
  useEffect(() => {
    updateWorkspaceContext({
      creativeProjectId: currentProject?.projectId || workspaceContext.creativeProjectId,
      canvasId: activeProjectId || undefined,
      selectedNodeIds: [...selectedIds],
      assetIds: selectedAssetIds,
    });
  }, [activeProjectId, currentProject?.projectId, selectedAssetIds, selectedIds, workspaceContext.creativeProjectId]);
  const selectedNodes = useMemo(
    () => document.nodes.filter((node) => selectedIds.has(node.id)),
    [document.nodes, selectedIds],
  );
  const selectedImageDownloads = useMemo(
    () =>
      orderCanvasImageItems(
        document.nodes
          .filter((node) => isCanvasReadyImageSource(node))
          .map((node) => ({
            id: node.id,
            name: node.data.name,
            url: String(node.data.url),
          })),
        selectedIds,
      ),
    [document.nodes, selectedIds],
  );
  const selectedVideoDownloads = useMemo(
    () => selectedCanvasVideoDownloadItems(document.nodes, selectedIds),
    [document.nodes, selectedIds],
  );
  const selectedSingle = selectedNodes.length === 1 ? selectedNodes[0] : null;
  const [agentDockOpen, setAgentDockOpen] = useState(() => {
    if (typeof window === "undefined") return false;
    try {
      return window.localStorage.getItem(CANVAS_AGENT_DOCK_OPEN_KEY) === "1";
    } catch {
      return false;
    }
  });
  useEffect(() => {
    try {
      window.localStorage.setItem(CANVAS_AGENT_DOCK_OPEN_KEY, agentDockOpen ? "1" : "0");
    } catch {
      /* the dock stays usable without persisted state */
    }
  }, [agentDockOpen]);
  /* 面板收起后仍可能在生成，工具栏的 Agent 按钮要能看到这件事。 */
  const [agentDockBusy, setAgentDockBusy] = useState(false);
  /* 画布上的「问 Agent」只递增这个信号，聚焦输入框交给面板自己处理。 */
  const [agentDockFocusSignal, setAgentDockFocusSignal] = useState(0);
  const [agentDockDraftPrompt, setAgentDockDraftPrompt] = useState("");
  const [agentDockDraftPromptKey, setAgentDockDraftPromptKey] = useState(0);
  const applyAgentDockOpen = useCallback(
    (open: boolean) => {
      if (open) closeCanvasOverlayConflicts();
      setAgentDockOpen(open);
    },
    [closeCanvasOverlayConflicts],
  );
  const agentDockStatus = useMemo(() => canvasAgentDockStatus(document), [document]);
  const agentDockContext = useMemo(
    () => buildCanvasAgentDockContext(document, selectedIds, currentProject?.name || "无限画布"),
    [currentProject, document, selectedIds],
  );
  const agentDockChips = useMemo<CanvasAgentDockChip[]>(
    () =>
      agentDockContext.nodeIds.slice(0, CANVAS_AGENT_DOCK_MAX_REFERENCES).flatMap((id) => {
        const node = nodeById(document, id);
        if (!node) return [];
        const kind: CanvasAgentDockChip["kind"] =
          node.data.kind === "video"
            ? "video"
            : node.data.kind === "audio"
              ? "audio"
              : node.data.kind === "image"
                ? "image"
                : "text";
        const thumb =
          (kind === "image" || kind === "video") && node.data.url ? String(node.data.url) : "";
        return [
          {
            id,
            label: canvasAgentDockNodeLabel(node),
            kind,
            ...(thumb ? { thumb } : {}),
            ...(node.data.status ? { status: node.data.status } : {}),
          },
        ];
      }),
    [agentDockContext.nodeIds, document],
  );
  const agentDockReferences = useMemo<CanvasAgentDockReference[]>(
    () =>
      agentDockContext.nodeIds
        .map((id) => nodeById(document, id))
        .filter((node): node is CanvasNode => Boolean(node))
        .map((node) => createCanvasReferenceDraft(node))
        .filter((reference): reference is CanvasReferenceDraft => Boolean(reference))
        .flatMap((reference) =>
          reference.kind === "audio"
            ? []
            : [
                {
                  id: reference.id,
                  kind: reference.kind as CanvasAgentDockReference["kind"],
                  name: reference.name,
                  ...(reference.nodeId ? { nodeId: reference.nodeId } : {}),
                  ...(reference.url ? { url: reference.url } : {}),
                  ...(reference.text ? { text: reference.text } : {}),
                  ...(reference.mimeType ? { mimeType: reference.mimeType } : {}),
                },
              ],
        )
        .slice(0, CANVAS_AGENT_DOCK_MAX_REFERENCES),
    [agentDockContext.nodeIds, document],
  );
  useEffect(() => {
    setDeckPromptBeforeOptimization(null);
  }, [mode, reuseDraft?.sourceNodeId, selectedSingle?.id]);

  const activeDeckPrompt = reuseDraft
    ? reuseDraft.prompt
    : selectedSingle?.type === "prompt"
      ? String(selectedSingle.data.agentPrompt || selectedSingle.data.text || "")
      : drafts[mode].prompt;
  const relatedConnectionEdgeIds = useMemo(
    () =>
      new Set(
        document.edges
          .filter((edge) =>
            edgeTouchesSelection(
              document,
              edge,
              selectedIds,
              selectedGroupId,
            ),
          )
          .map((edge) => canvasEdgeRepresentativeId(document, edge)),
      ),
    // edgeTouchesSelection only inspects the edge set, group membership and
    // the selection; node positions/camera never change which edges are
    // related, so avoid recomputing this on every drag/zoom frame.
    [document.edges, document.groups, selectedGroupId, selectedIds],
  );
  const visibleCanvasNodes = useMemo(
    () => sortCanvasNodesByLayer(document.nodes),
    [document.nodes],
  );
  const renderedCanvasNodes = useMemo(
    () => visibleCanvasNodeProjection(
      document,
      visibleCanvasNodes,
      stageSize,
      draggingNodeIds,
    ),
    [document.camera, document.nodes, visibleCanvasNodes, stageSize, selectedIds, draggingNodeIds],
  );
  const visibleCanvasGroups = useMemo(
    () => visibleCanvasGroupProjection(
      document,
      document.groups,
      stageSize,
      draggingNodeIds,
    ),
    [document, stageSize, selectedGroupId, selectedIds, draggingNodeIds],
  );
  // Node ids and their paint order never change when a drag/resize only rewrites
  // x/y/w/h, so derive the id set from a value-stable signature. The signature
  // string recomputes cheaply each frame but compares equal across position-only
  // updates, keeping the edge-visibility Set (and thus the whole edge filter)
  // out of the per-pointermove path while still updating on add/remove/reorder.
  const visibleCanvasNodeIdKey = useMemo(
    () => JSON.stringify(renderedCanvasNodes.map((node) => node.id)),
    [renderedCanvasNodes],
  );
  const visibleCanvasNodeIds = useMemo(
    () => new Set(JSON.parse(visibleCanvasNodeIdKey) as string[]),
    [visibleCanvasNodeIdKey],
  );
  const selectedGroup = selectedGroupId
    ? groupById(document, selectedGroupId)
    : undefined;
  const referenceNodes = useMemo(
    () => document.nodes.filter((node) => isCanvasReferenceableNode(node)),
    [document.nodes],
  );
  const canvasAssets = useMemo<AssetRecord[]>(
    () =>
      document.nodes
        .filter((node) => node.type === "media" && Boolean(node.data.url))
        .flatMap((node) => {
          const asset = canvasNodeAssetRecord(node, {
            activeProjectId,
            projectId: currentProject?.projectId,
          });
          return asset ? [asset] : [];
        }),
    [activeProjectId, currentProject?.projectId, document.nodes],
  );
  const referenceOwnerId = selectedGroupId || selectedSingle?.id;
  const mentionCandidates = useMemo(
    () =>
      selectedGroupId
        ? groupNodes(document, selectedGroupId).filter(isCanvasMentionableNode)
        : referenceOwnerId
          ? incomingContext(document, referenceOwnerId).filter(isCanvasMentionableNode)
          : document.nodes.filter(isCanvasMentionableNode),
    [document, referenceOwnerId, selectedGroupId],
  );

  const notify = useCallback((message: string, kind: Notice["kind"] = "ok") => {
    setNotice({ message, kind });
    window.setTimeout(
      () => setNotice((value) => (value?.message === message ? null : value)),
      kind === "error" ? 5200 : 2800,
    );
  }, []);
  const collaboration = useCanvasCollaboration(initialSync ? "" : activeProjectId, canvasCoreRef.current,
    workspaceSyncStatus === "synced" && !saving && !saveError, collaborationActive, retrySync, notify);
  const collaborationRef = useRef(collaboration);
  collaborationRef.current = collaboration;
  const flushAutomaticProjectCheckpoints = useCallback(async () => {
    autoCheckpointTimerRef.current = null;
    if (autoCheckpointIntervalMinutesRef.current === -1) {
      autoCheckpointQueueRef.current.clear();
      return;
    }
    let nextDelayMs: number | null = null;
    const pending = [...autoCheckpointQueueRef.current.entries()];
    for (const [key, checkpoint] of pending) {
      if (!readCanvasProjects().some((canvas) => canvas.id === checkpoint.canvasId)) {
        autoCheckpointQueueRef.current.delete(key);
        continue;
      }
      const storedProjects = readCreativeProjects();
      const project = storedProjects.find((item) => item.id === checkpoint.projectId);
      if (!project) {
        autoCheckpointQueueRef.current.delete(key);
        continue;
      }
      const now = Date.now();
      const delayMs = automaticProjectCheckpointDelay(
        project.versions || [],
        checkpoint.canvasId,
        autoCheckpointIntervalMinutesRef.current,
        now,
      );
      if (delayMs === null) {
        autoCheckpointQueueRef.current.clear();
        return;
      }
      if (delayMs > 0) {
        nextDelayMs = nextDelayMs === null ? delayMs : Math.min(nextDelayMs, delayMs);
        continue;
      }
      autoCheckpointQueueRef.current.delete(key);
      const document = canvasProjectSessionRef.current.activeId === checkpoint.canvasId
        ? canvasCoreRef.current.document()
        : loadCanvasDocument(checkpoint.canvasId);
      const next = appendAutomaticCreativeProjectVersion(storedProjects, checkpoint.projectId, {
        canvasId: checkpoint.canvasId,
        label: `自动检查点 · ${checkpoint.triggerIds.size} 项生成`,
        createdAt: now,
        brief: project.brief || null,
        referenceAssetIds: project.referenceAssetIds || [],
        snapshot: snapshot(document),
      }, [...checkpoint.triggerIds]);
      if (!next) continue;
      const saveResult = await saveCreativeProjectsWithQuotaRecovery(next);
      if (!saveResult.saved) {
        notify("自动检查点保存失败，当前画布仍可继续使用。", "error");
        continue;
      }
      if (saveResult.prunedAutomaticVersions) {
        notify(`存储空间不足，已清理 ${saveResult.prunedAutomaticVersions} 个较早的自动检查点；手动版本和每个项目最新的自动版本已保留。`, "ok");
      }
      const savedProject = saveResult.projects.find((item) => item.id === checkpoint.projectId);
      if (mountedRef.current) {
        setCreativeProjects(saveResult.projects);
        setProjectVersions(savedProject?.versions || []);
      }
      emitWorkspaceChange();
    }
    if (autoCheckpointQueueRef.current.size && nextDelayMs !== null) {
      autoCheckpointTimerRef.current = window.setTimeout(
        () => autoCheckpointFlushRef.current(),
        Math.max(1, nextDelayMs),
      );
    }
  }, [notify]);
  useEffect(() => {
    autoCheckpointFlushRef.current = flushAutomaticProjectCheckpoints;
  }, [flushAutomaticProjectCheckpoints]);
  const queueAutomaticProjectCheckpoint = useCallback((projectId: string, canvasId: string, triggerIds: readonly string[]) => {
    if (autoCheckpointIntervalMinutesRef.current === -1) return;
    const key = `${projectId}:${canvasId}`;
    const queued = autoCheckpointQueueRef.current.get(key) || { projectId, canvasId, triggerIds: new Set<string>() };
    triggerIds.forEach((triggerId) => queued.triggerIds.add(triggerId));
    autoCheckpointQueueRef.current.set(key, queued);
    if (autoCheckpointTimerRef.current !== null) window.clearTimeout(autoCheckpointTimerRef.current);
    autoCheckpointTimerRef.current = window.setTimeout(() => autoCheckpointFlushRef.current(), 900);
  }, []);
  const updateAutoCheckpointIntervalMinutes = useCallback((value: AutoProjectCheckpointIntervalMinutes) => {
    autoCheckpointIntervalMinutesRef.current = value;
    setAutoCheckpointIntervalMinutes(value);
    if (autoCheckpointTimerRef.current !== null) window.clearTimeout(autoCheckpointTimerRef.current);
    autoCheckpointTimerRef.current = null;
    if (value === -1) {
      autoCheckpointQueueRef.current.clear();
      return;
    }
    if (autoCheckpointQueueRef.current.size) {
      autoCheckpointTimerRef.current = window.setTimeout(() => autoCheckpointFlushRef.current(), 900);
    }
  }, []);
  const queueAgentProjectCheckpoint = useCallback((
    projectId: string,
    canvasId: string,
    runId: string | undefined,
    action: string,
    document: CanvasDocument,
  ) => {
    if (!projectId || !canvasId) return;
    queueAutomaticProjectCheckpoint(projectId, canvasId, [
      agentCheckpointTriggerId(runId, canvasId, action, document),
    ]);
  }, [queueAutomaticProjectCheckpoint]);
  const setDoc = useCallback((next: CanvasDocument, options: { preserveHistory?: boolean } = {}) => {
    const previous = canvasCoreRef.current.document();
    // Pan/zoom only replace the camera; the node/edge/group collections keep
    // their identities. Skip the video-reference sync and editor-draft
    // reconcile so zooming/panning stays smooth on large boards.
    if (
      next.camera !== previous.camera &&
      next.nodes === previous.nodes &&
      next.edges === previous.edges &&
      next.groups === previous.groups
    ) {
      canvasCoreRef.current.replace(next, options);
      return;
    }
    // Dragging/resizing rewrites node positions while preserving node identity,
    // data and group membership. Those fields never affect video references,
    // so skip the same heavy reconcile here too.
    if (
      next.camera === previous.camera &&
      next.edges === previous.edges &&
      next.groups === previous.groups &&
      next.nodes !== previous.nodes &&
      canvasNodesPositionOnly(previous, next)
    ) {
      canvasCoreRef.current.replace(next, options);
      return;
    }
    const normalized = normalizeCanvasDocumentLayers(
      previous,
      syncCanvasVideoEditorReferences(syncCanvasVideoReferences(next, runtime)),
    );
    const completedTaskIds = completedGeneratedTaskIds(previous, normalized);
    if (completedTaskIds.length && currentProject?.projectId && activeProjectId) {
      queueAutomaticProjectCheckpoint(currentProject.projectId, activeProjectId, completedTaskIds);
    }
    setEditorDrafts((current) => syncCanvasEditorDraftInputModes(current, normalized, runtime));
    canvasCoreRef.current.replace(normalized, options);
  }, [activeProjectId, currentProject?.projectId, queueAutomaticProjectCheckpoint, runtime]);
  const replaceDoc = useCallback((next: CanvasDocument) => {
    const normalized = syncCanvasVideoEditorReferences(syncCanvasVideoReferences(normalizeDocument(next), runtime));
    canvasCoreRef.current.replace(normalized, { clearHistory: true });
    setHistoryVersion((value) => value + 1);
  }, [runtime]);
  const focusCanvasStage = useCallback(() => {
    stageRef.current?.focus({ preventScroll: true });
  }, []);
  const updateDoc = useCallback(
    (updater: (value: CanvasDocument) => CanvasDocument) => {
      const current = canvasCoreRef.current.document();
      const next = updater(current);
      if (next === current) return;
      setDoc(next);
    },
    [setDoc],
  );
  const updateCanvasAudioDraft = useCallback((nodeId: string, draft: CanvasAudioDraft) => {
    const current = canvasCoreRef.current.document();
    const next = updateCanvasAudioDraftDocument(current, nodeId, draft);
    if (next !== current) setDoc(next, { preserveHistory: true });
  }, [setDoc]);
  const updateCanvasAudioTranscriptionDraft = useCallback((nodeId: string, draft: CanvasAudioTranscriptionDraft) => {
    const current = canvasCoreRef.current.document();
    const next = updateCanvasAudioTranscriptionDraftDocument(current, nodeId, draft);
    if (next !== current) setDoc(next, { preserveHistory: true });
  }, [setDoc]);
  const updateCanvasAudioMusicDraft = useCallback((nodeId: string, draft: CanvasAudioMusicDraft) => {
    const current = canvasCoreRef.current.document();
    const next = updateCanvasAudioMusicDraftDocument(current, nodeId, draft);
    if (next !== current) setDoc(next, { preserveHistory: true });
  }, [setDoc]);
  const updateCanvasAudioSoundEffectDraft = useCallback((nodeId: string, draft: CanvasAudioMusicDraft) => {
    const current = canvasCoreRef.current.document();
    const next = updateCanvasAudioSoundEffectDraftDocument(current, nodeId, draft);
    if (next !== current) setDoc(next, { preserveHistory: true });
  }, [setDoc]);
  const updateCanvasAudioMusicTask = useCallback((nodeId: string, task: CanvasAudioMusicTask) => {
    const current = canvasCoreRef.current.document();
    const next = updateCanvasAudioMusicTaskDocument(current, nodeId, task);
    if (next !== current) setDoc(next, { preserveHistory: true });
  }, [setDoc]);
  const updateCanvasAudioTranscription = useCallback((nodeId: string, result: CanvasAudioTranscriptionMeta) => {
    const current = canvasCoreRef.current.document();
    const next = appendCanvasAudioTranscriptionDocument(current, nodeId, result);
    if (next !== current) setDoc(next, { preserveHistory: true });
  }, [setDoc]);
  const updateCanvasThreeDDraft = useCallback((nodeId: string, draft: CanvasThreeDDraft) => {
    updateDoc((value) => ({
      ...value,
      nodes: value.nodes.map((node) => node.id === nodeId && node.type === "media" && node.data.kind === "3d"
        ? { ...node, data: { ...node.data, threeDDraft: draft, status: node.data.threeDTask ? node.data.status : "draft", statusLabel: "等待生成三维模型" } }
        : node),
    }));
  }, [updateDoc]);
  const updateCanvasThreeDTask = useCallback((nodeId: string, task: CanvasThreeDTaskSnapshot) => {
    const projection = canvasThreeDTaskNodeProjection(task);
    updateDoc((value) => ({
      ...value,
      nodes: value.nodes.map((node) => node.id === nodeId && node.type === "media" && node.data.kind === "3d"
        ? {
            ...node,
            data: {
              ...node.data,
              threeDTask: task,
              status: projection.status,
              statusLabel: projection.statusLabel,
              ...(projection.terminal ? { progress: projection.progress, processingStartedAt: undefined, taskTracking: undefined } : {}),
            },
          }
        : node),
    }));
  }, [updateDoc]);
  const commit = useCallback(
    (updater: (value: CanvasDocument) => CanvasDocument) => {
      const previous = canvasCoreRef.current.document();
      const result = canvasCoreRef.current.apply({
        id: `legacy-${Date.now().toString(36)}`,
        label: "canvas.commit",
        apply: updater,
      });
      if (!result.changed) return;
      const completedTaskIds = completedGeneratedTaskIds(previous, result.document);
      if (completedTaskIds.length && currentProject?.projectId && activeProjectId) {
        queueAutomaticProjectCheckpoint(currentProject.projectId, activeProjectId, completedTaskIds);
      }
      setHistoryVersion((value) => value + 1);
      setDoc(result.document);
    },
    [activeProjectId, currentProject?.projectId, queueAutomaticProjectCheckpoint, setDoc],
  );
  const updateVideoEditorDraft = useCallback((nodeId: string, state: CanvasVideoEditorState) => {
    const normalized = normalizeVideoEditorState(state);
    commit((value) => ({
      ...value,
      nodes: value.nodes.map((node) => node.id === nodeId && node.type === "video-editor"
        ? { ...node, data: { ...node.data, videoEditor: normalized } }
        : node),
    }));
  }, [commit]);
  const renameNode = useCallback((nodeId: string, name: string) => {
    commit((value) => renameCanvasNode(value, nodeId, name));
    setRenamingNodeId(null);
  }, [commit]);
  const renameGroup = useCallback((groupId: string, name: string) => {
    commit((value) => renameCanvasGroup(value, groupId, name));
    setRenamingGroupId(null);
  }, [commit]);
  const changeGroupColor = useCallback((groupId: string, color?: string) => {
    commit((value) => setCanvasGroupColor(value, groupId, color));
  }, [commit]);
  const requestNodeRename = useCallback((nodeId: string) => {
    setRenamingNodeId(nodeId);
    setQuickToolbarNodeId(nodeId);
  }, []);
  const requestGroupRename = useCallback((groupId: string) => {
    setRenamingGroupId(groupId);
    setQuickToolbarNodeId(null);
    setGroupColorPopoverId(null);
  }, []);
  const recordHistory = useCallback(() => {
    canvasCoreRef.current.record();
    setHistoryVersion((value) => value + 1);
  }, []);
  const addLog = useCallback(
    (message: string, target?: { taskId?: string; nodeId?: string }) => {
      const normalized = message.toLowerCase();
      const type: CanvasActivityLog["type"] = normalized.includes("agent")
        ? "agent"
        : normalized.includes("生成") || normalized.includes("任务") || normalized.includes("超分")
          ? "generation"
          : normalized.includes("资产") || normalized.includes("素材")
            ? "asset"
            : normalized.includes("导入") || normalized.includes("导出") || normalized.includes("项目") || normalized.includes("工作流")
              ? "project"
              : normalized.includes("节点") || normalized.includes("连线") || normalized.includes("对象组")
                ? "canvas"
                : "system";
      const status: CanvasActivityLog["status"] = /失败|错误|超时/.test(message) ? "error" : "ok";
      const entry: CanvasActivityLog = {
        id: `activity-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        message,
        createdAt: new Date().toISOString(),
        type,
        status,
        ...(target?.taskId?.trim() ? { taskId: target.taskId.trim() } : {}),
        ...(target?.nodeId?.trim() ? { nodeId: target.nodeId.trim() } : {}),
      };
      setLogs((items) => [entry, ...items].slice(0, 120));
    },
    [],
  );
  const captureProjectTask = useCallback((projectId?: string) => {
    const scope = canvasProjectSessionRef.current.capture({
      mounted: () => mountedRef.current,
      document: () => canvasCoreRef.current.document(),
      update: updateDoc,
      commit,
      onFailure: () => { setSaveError(true); notify(describeCanvasSaveFailure(), "error"); },
    }, projectId);
    return {
      ...scope,
      waitForPersistence: () => canvasProjectSessionRef.current.waitForPersistence(scope.projectId),
      ifActive: (action: () => void) => { if (scope.isActive()) action(); },
      placeNode: (position: Point, node: CanvasNode, extraOccupied: CanvasNode[] = []) =>
        findCanvasNodePlacement(position, node, [...scope.readDocument().nodes, ...extraOccupied]),
      // Background completion must not select nodes or close an editor in the
      // canvas the user has since opened.
      setSelectedIds: (value: Set<string>) => { if (scope.isActive()) setSelectedIds(value); },
      setSelectedGroupId: (value: string | null) => { if (scope.isActive()) setSelectedGroupId(value); },
      setReuseDraft: (value: SetStateAction<CanvasReuseDraft | null>) => { if (scope.isActive()) setReuseDraft(value); },
    };
  }, [commit, notify, setSelectedIds, setSelectedGroupId, updateDoc]);
  const openImagePanorama = useCallback(
    (nodeId: string) => {
      const node = nodeById(canvasCoreRef.current.document(), nodeId);
      if (!node || !isCanvasReadyImageSource(node)) {
        notify("请先选择一张已完成的图片。", "error");
        return;
      }
      closeCanvasOverlayConflicts();
      setSelectedIds(new Set([nodeId]));
      setSelectedGroupId(null);
      setQuickToolbarNodeId(null);
      setPanoramaNodeId(nodeId);
    },
    [closeCanvasOverlayConflicts, notify],
  );
  const openOneClickCinematic = useCallback(
    (nodeId: string) => {
      const node = nodeById(canvasCoreRef.current.document(), nodeId);
      if (!node || !isCanvasReadyImageSource(node)) {
        notify("请先准备好一张已完成的图片。", "error");
        return;
      }
      closeCanvasOverlayConflicts();
      setSelectedIds(new Set([nodeId]));
      setSelectedGroupId(null);
      setQuickToolbarNodeId(null);
      setOneClickCinematicNodeId(nodeId);
    },
    [closeCanvasOverlayConflicts, notify],
  );
  const connectCanvasNodes = useCallback(
    (
      sourceId: string,
      targetId: string,
      sourcePort: "left" | "right" = "right",
      targetPort: "left" | "right" = "left",
      requestedRole?: CanvasInputRole,
    ) => {
      const result = connectCanvasNodesInDocument(
        canvasCoreRef.current.document(),
        sourceId,
        targetId,
        sourcePort,
        targetPort,
        runtime,
        requestedRole,
      );
      if (!result.ok) {
        notify(result.reason || "连线失败。", "error");
        return false;
      }
      commit(() => result.document);
      const connectedTarget = nodeById(result.document, targetId);
      if (canvasVideoTargetHasImageReference(result.document, connectedTarget)) {
        // A connected image turns a completed video card into an in-place
        // target, even if its editor was previously opened as a reuse draft.
        setReuseDraft((current) => current?.sourceNodeId === targetId ? null : current);
      }
      addLog(
        result.videoMode
          ? `已连接图片到视频节点，已切换为 ${result.videoMode} 模式`
          : `已连接 ${sourceId} → ${targetId}`,
      );
      notify(
        result.videoMode
          ? `已连接图片，视频节点使用${result.videoMode === "reference" ? "参考图" : result.videoMode === "frames" ? "首尾帧" : "首帧"}模式`
          : "已建立节点连接",
      );
      return true;
    },
    [addLog, commit, notify, runtime],
  );
  const beginReferencePicker = useCallback(
    (targetId: string, mode: CanvasReferencePicker["mode"], role?: CanvasInputRole, threeDSlot?: CanvasThreeDReferenceSlot) => {
      const target = nodeById(canvasCoreRef.current.document(), targetId);
      const targetKind = target && (target.type === "media" || target.type === "generator")
        ? target.data.kind
        : undefined;
      const supportedTarget = Boolean(
        target && (
          target.type === "prompt" ||
          target.type === "angle" ||
          target.type === "upscale" ||
          target.type === "generator" ||
          (target.type === "media" && targetKind !== "audio")
        ),
      );
      if (!target || !supportedTarget) return;
      setReferencePicker({ targetId, mode, ...(role ? { role } : {}), ...(threeDSlot ? { threeDSlot } : {}) });
      setReferencePickerHoverNodeId(null);
      setReferencePickerFlashNodeId(null);
      setContextMenu(null);
      setConnection(null);
      setConnectionNodePicker(null);
      setConnectionTargetId(null);
      setSelectedEdgeId(null);
      setQuickToolbarNodeId(null);
      setCursorTask("referencing");
    },
    [],
  );
  const cancelReferencePicker = useCallback(() => {
    setReferencePicker(null);
    setReferencePickerHoverNodeId(null);
    setReferencePickerFlashNodeId(null);
    setCursorTask("idle");
  }, []);
  const pickReferenceNode = useCallback(
    (node: CanvasNode) => {
      const picker = referencePicker;
      if (!picker) return;
      if (node.id === picker.targetId) {
        notify("不能把当前节点作为自己的参考。", "error");
        return;
      }
      if (!isCanvasReferencePickerCandidate(node)) {
        notify("这个节点暂时不能作为参考对象。", "error");
        return;
      }
      if (picker.threeDSlot && !isCanvasReadyImageSource(node)) {
        notify("三维生成需要一张已完成的图片。", "error");
        return;
      }

      let accepted = false;
      if (picker.mode === "draft") {
        const reference = createCanvasReferenceDraft(node);
        const current = reuseDraft;
        if (!reference || !current || current.sourceNodeId !== picker.targetId) {
          notify("这个节点没有可用的参考内容。", "error");
          return;
        }
        const result = addReferenceDrafts(current.references, [reference]);
        if (!result.added.length) {
          notify(current.references.length >= 16 ? "参考图最多 16 张。" : "该节点已经在参考列表中。", "error");
          return;
        }
        setReuseDraft({ ...current, references: result.references, dirty: true });
        accepted = true;
      } else {
        accepted = connectCanvasNodes(
          node.id,
          picker.targetId,
          "right",
          "left",
          picker.role,
        );
        if (accepted && picker.threeDSlot) {
          const current = canvasCoreRef.current.document();
          const target = nodeById(current, picker.targetId);
          if (target?.data.kind === "3d") {
            const draft = target.data.threeDDraft || { prompt: "", options: {} };
            updateCanvasThreeDDraft(target.id, assignCanvasThreeDReference(
              draft,
              incomingReferences(current, target.id),
              picker.threeDSlot,
              { nodeId: node.id, url: String(node.data.url || ""), name: String(node.data.name || "画布图片") },
            ));
          }
        }
      }
      if (!accepted) return;
      setReferencePicker(null);
      setReferencePickerHoverNodeId(null);
      setReferencePickerFlashNodeId(node.id);
      setCursorTask("idle");
      window.setTimeout(() => setReferencePickerFlashNodeId((current) => current === node.id ? null : current), 520);
    },
    [connectCanvasNodes, notify, referencePicker, reuseDraft, updateCanvasThreeDDraft],
  );
  const refreshGenerationLogs = useCallback(async () => {
    if (generationLogsRefreshRef.current) return generationLogsRefreshRef.current;
    const request = (async () => {
      setGenerationLogsLoading(true);
      try {
        const pageSize = 500;
        const logs: CanvasGenerationLog[] = [];
        const seenLogIds = new Set<string>();
        let offset = 0;
        while (true) {
          const response = await fetch(`/api/generation-logs?limit=${pageSize}&offset=${offset}`, {
            cache: "no-store",
          });
          const body = (await response.json().catch(() => ({}))) as {
            logs?: CanvasGenerationLog[];
            hasMore?: boolean;
          };
          if (!response.ok) throw new Error("任务日志读取失败");
          const page = Array.isArray(body.logs) ? body.logs : [];
          const newPage = page.filter((log) => {
            const id = String(log.id || "");
            if (!id || seenLogIds.has(id)) return false;
            seenLogIds.add(id);
            return true;
          });
          logs.push(...newPage);
          if (!page.length || !newPage.length || body.hasMore === false || (body.hasMore === undefined && page.length < pageSize)) break;
          offset += page.length;
        }
        setGenerationLogs(logs);
      } catch (error) {
        notify(
          error instanceof Error ? error.message : "任务日志读取失败",
          "error",
        );
      } finally {
        setGenerationLogsLoading(false);
      }
    })();
    generationLogsRefreshRef.current = request;
    try {
      await request;
    } finally {
      if (generationLogsRefreshRef.current === request) generationLogsRefreshRef.current = null;
    }
  }, [notify]);

  useEffect(() => {
    if (!ready || activePanel !== "activity") return;
    void refreshGenerationLogs();
    const timer = window.setInterval(() => void refreshGenerationLogs(), 5000);
    return () => window.clearInterval(timer);
  }, [activePanel, ready, refreshGenerationLogs]);

  useEffect(() => {
    // 关掉「克隆出片」弹窗不等于取消：任务在后台跑，这里在画布右上角挂一枚状态胶囊给进度，
    // 并在从「跑」变成「完成 / 失败」的那一刻提示一次，免得用户不知道成片已经好了；
    // 成片要放进画布，走「双击空白处 → 创建节点 → 克隆出片」，弹窗会自动接回这条任务。
    if (!ready) return;
    let disposed = false;
    const tick = async () => {
      if (window.document.hidden) return;
      try {
        const response = await fetch("/api/clone/jobs", { cache: "no-store" });
        if (!response.ok) return;
        const body = (await response.json().catch(() => ({}))) as {
          jobs?: { id: string; stage: string; progress: number; message: string; shotCount?: number }[];
        };
        if (disposed) return;
        const jobs = Array.isArray(body.jobs) ? body.jobs : [];
        const running = jobs.find((job) => !["planned", "done", "failed", "cancelled"].includes(job.stage)) || null;
        setCloneTask(running ? { id: running.id, message: running.message || "", progress: Number(running.progress) || 0 } : null);
        const watchedId = cloneRunningIdRef.current;
        if (watchedId && watchedId !== running?.id) {
          const finished = jobs.find((job) => job.id === watchedId);
          if (finished?.stage === "done") notify(`克隆出片已完成（${finished.shotCount || 0} 个镜头），双击画布空白处打开「创建节点 → 克隆出片」即可放入画布`, "ok");
          else if (finished?.stage === "failed") notify(`克隆出片失败：${finished.message || "在「创建节点 → 克隆出片」里可继续任务"}`, "error");
          cloneRunningIdRef.current = "";
        }
        if (running) cloneRunningIdRef.current = running.id;
      } catch {
        // 读不到就等下一轮，不打扰用户。
      }
    };
    void tick();
    const timer = window.setInterval(() => void tick(), 5000);
    return () => {
      disposed = true;
      window.clearInterval(timer);
    };
  }, [notify, ready]);

  const persistCurrentCanvas = useCallback(async (leaving = false) => {
    const session = canvasProjectSessionRef.current;
    const projectId = session.activeId;
    const core = canvasCoreRef.current;
    if (leaving && !await collaborationRef.current.flush()) {
      notify("协作改动尚未同步，请检查连接后再试", "error");
      return null;
    }
    const status = await session.flush(core);
    if (status === "superseded" || session.activeId !== projectId) return null;
    const dirty = session.hasUnsavedChanges(core.document());
    if (status === "saved" && !dirty) {
      pausedCanvasSaveDocumentRef.current = null;
      setSaveError(false);
      workspaceDraftRef.current?.markSaved();
      return true;
    }
    if (dirty) workspaceDraftRef.current?.markDirty();
    if (status === "pending" || status === "saved") {
      if (leaving) notify("画布仍有新改动，保存完成后请再试。", "error");
      return null;
    }
    if (status === "conflict") pausedCanvasSaveDocumentRef.current = dirty ? core.document() : null;
    setSaveError(true);
    if (leaving) notify(describeCanvasSaveFailure(), "error");
    return false;
  }, [notify]);

  useEffect(() => {
    const draft = registerWorkspaceDraft();
    workspaceDraftRef.current = draft;
    let observed = canvasCoreRef.current.document();
    const unsubscribe = canvasCoreRef.current.subscribe(() => {
      const next = canvasCoreRef.current.document();
      if (observed === next) return;
      observed = next;
      if (canvasProjectSessionRef.current.hasUnsavedChanges(next)) draft.markDirty();
      else draft.markSaved();
    });
    const flushDraft = () => {
      const live = collaborationRef.current;
      const pending = live.pending();
      if (pending) void live.flush();
      if (!canvasProjectSessionRef.current.hasUnsavedChanges(canvasCoreRef.current.document())) return !pending;
      void persistCurrentCanvas();
      return false;
    };
    const handleBeforeUnload = (event: BeforeUnloadEvent) => {
      if (flushDraft()) return;
      event.preventDefault();
      event.returnValue = "";
    };
    const handleVisibilityChange = () => {
      if (window.document.visibilityState === "hidden") flushDraft();
    };
    window.addEventListener("beforeunload", handleBeforeUnload);
    window.addEventListener("pagehide", flushDraft);
    window.document.addEventListener("visibilitychange", handleVisibilityChange);
    return () => {
      void persistCurrentCanvas();
      window.removeEventListener("beforeunload", handleBeforeUnload);
      window.removeEventListener("pagehide", flushDraft);
      window.document.removeEventListener("visibilitychange", handleVisibilityChange);
      unsubscribe();
      draft.dispose();
      workspaceDraftRef.current = null;
    };
  }, [persistCurrentCanvas]);

  useEffect(() => {
    // React Strict Mode re-runs effects in development. Restore the mount
    // guard before the second setup so queued camera frames are not dropped.
    mountedRef.current = true;
    let cancelled = false;
    let stopWorkspaceSync = () => {};
    let removeStorageListener = () => {};
    const start = async () => {
      const restoreLocalCanvas = async (showRecoveryNotice = false) => {
        if (collaborationActive.current) return;
        const session = canvasProjectSessionRef.current;
        const storage = await session.refresh(canvasCoreRef.current.document());
        if (cancelled) return;
        setProjects(storage.projects);
        setCreativeProjects(readCreativeProjects());
        const url = new URL(window.location.href);
        const invite = url.searchParams.get("collab");
        const invited = !showRecoveryNotice && invite && storage.projects.some(project => project.id === invite)
          && (storage.document || !session.hasUnsavedChanges(canvasCoreRef.current.document()));
        if (invited) {
          url.searchParams.delete("collab");
          window.history.replaceState(window.history.state, "", url);
        }
        const loaded = invited ? session.open(invite) : storage.document;
        setActiveProjectId(session.activeId);
        const recovered = loaded ? recoverInterruptedCanvasDocument(loaded) : null;
        if (recovered) {
          const initialDocument = syncCanvasVideoEditorReferences(recovered.document);
          canvasCoreRef.current.replace(initialDocument, { clearHistory: true });
        }
        if (showRecoveryNotice && storage.migrated) notify("已将 NOVA 画布项目迁移到 SANMAO.AI");
        if (showRecoveryNotice && recovered?.recoveredCount)
          notify(`已恢复 ${recovered.recoveredCount} 个中断任务，可重新生成`);
      };
      const handleStorage = (event: StorageEvent) => {
        if (cancelled || (event.key !== null && event.key !== CANVAS_PROJECTS_KEY && !event.key.startsWith(CANVAS_PROJECT_PREFIX))) return;
        void restoreLocalCanvas(false);
      };
      const handleCanvasStorageChange = () => { void restoreLocalCanvas(false); };
      window.addEventListener("storage", handleStorage);
      window.addEventListener(CANVAS_STORAGE_CHANGE_EVENT, handleCanvasStorageChange);
      removeStorageListener = () => {
        window.removeEventListener("storage", handleStorage);
        window.removeEventListener(CANVAS_STORAGE_CHANGE_EVENT, handleCanvasStorageChange);
      };

      // Render the local canvas first. Remote workspace reconciliation is
      // intentionally detached from the route transition.
      window.setTimeout(() => {
        void (async () => {
          try {
            if (cancelled) return;
            await restoreLocalCanvas(true);
            if (cancelled) return;
            setReady(true);
            await workspaceRepository.bootstrap();
            if (cancelled) return;
            await restoreLocalCanvas(false);
            if (cancelled) return;
            stopWorkspaceSync = startCanvasSync(() => { void restoreLocalCanvas(false); });
          } catch (error) {
            if (cancelled) return;
            notify(error instanceof Error ? error.message : describeCanvasSaveFailure(), "error");
            setSaveError(true);
          }
        })();
      }, 0);
      void loadCanvasRuntime()
        .then((value) => {
          if (cancelled) return;
          setRuntime(value);
          setDrafts((current) => ({
            ...current,
            image: {
              ...current.image,
              params: readSharedCreationSettings("image", value),
            },
            video: {
              ...current.video,
              params: readSharedCreationSettings("video", value),
            },
            text: {
              ...current.text,
              params: readSharedCreationSettings("text", value),
            },
          }));
        })
        .catch((error: unknown) =>
          setRuntimeError(
            error instanceof Error ? error.message : "模型库读取失败",
          ),
        );
    };
    void start();
    return () => {
      cancelled = true;
      removeStorageListener();
      stopWorkspaceSync();
      mountedRef.current = false;
      pollTimersRef.current.forEach((timer) => window.clearTimeout(timer));
      pollTimersRef.current.clear();
      pollAttemptsRef.current.clear();
      pollStartedAtRef.current.clear();
    };
  }, [notify, startCanvasSync]);

  const archiveProjectImages = useRef<(() => void) | null>(null);
  // Runtime settings arrive after the document. Use the latest updater without
  // starting another recovery or resetting the retry queue on that render.
  const imageProjectTask = useEffectEvent((id: string) => captureProjectTask(id));

  // A browser refresh or a dropped Agent stream must not turn a still-running
  // provider task into a permanent canvas failure. Reconcile persisted task
  // ids with the server log and let the terminal result update the node.
  const reconcileBackgroundCanvasTasks = useCallback(async (onlyNodeId?: string, projectId?: string) => {
    const projectTask = captureProjectTask(projectId);
    const { updateDoc, readDocument } = projectTask;
    if (!ready || !mountedRef.current) return;
    const document = readDocument();
    const candidates = document.nodes
      .filter((node) => !onlyNodeId || node.id === onlyNodeId)
      .flatMap((node) => {
        const directTaskId = String(node.type === "upscale"
          ? node.data.jobId || node.data.upscaleRequestId || ""
          : node.data.jobId || node.data.generation?.taskId || "").trim();
        const taskIds = canRecoverCanvasTaskInBackground(node)
          ? (directTaskId ? [directTaskId] : [])
          : canvasBackgroundTaskTargets([node]).map((target) => target.taskId);
        return taskIds.map((taskId) => ({ node, taskId }));
      });
    for (const candidate of candidates) {
      const { node, taskId } = candidate;
      const recoveryKey = `${projectTask.projectId}:${node.id}:${taskId}`;
      if (!taskId || recoveryTasksRef.current.has(recoveryKey)) continue;
      recoveryTasksRef.current.add(recoveryKey);
      try {
        const currentNode = nodeById(readDocument(), node.id) || node;
        if (currentNode.type === "upscale") {
          if (!canvasUpscaleTaskRequiresRecovery(currentNode)) continue;
          const requestId = String(currentNode.data.upscaleRequestId || "").trim();
          const workerTaskId = String(currentNode.data.jobId || "").trim();
          const snapshot = workerTaskId ? await getCanvasUpscaleTask(workerTaskId, AbortSignal.timeout(10_000)).catch(() => null) : null;
          const log = canvasUpscaleTaskImageUrl(snapshot) ? null : await readCanvasUpscaleGenerationLog(
            requestId,
            workerTaskId,
            (id) => getCanvasAgentGeneration(id, AbortSignal.timeout(10_000)),
          );
          const imageUrl = canvasUpscaleTaskImageUrl(snapshot, log);
          updateDoc((value) => canvasUpscaleTaskRequiresRecovery(nodeById(value, node.id))
            ? recoverCanvasUpscaleTask(value, {
                nodeId: node.id,
                taskId: workerTaskId || requestId,
                requestId,
                status: canvasUpscaleRecoveryStatus(snapshot?.task, log, Boolean(imageUrl)),
                imageUrl,
                modelName: snapshot?.model?.name,
                error: snapshot?.task?.error || log?.error,
              })
            : value);
          continue;
        }
        if (currentNode.type === "media" && currentNode.data.kind === "video") {
          await applyCanvasVideoTaskRecovery({
            nodeId: node.id,
            taskId,
            imageParams: readSharedCreationSettings("image", runtime),
            readTask: async (id) => (await getCanvasVideoTask(id)).task,
            updateDocument: updateDoc,
          });
          continue;
        }
        const log = await getCanvasAgentGeneration(taskId);
        if (!log) {
          const startedAt = Math.max(
            Number(currentNode.data.taskUpdatedAt) || 0,
            Number(currentNode.data.processingStartedAt) || 0,
            Number(currentNode.data.generation?.updatedAt) || 0,
            Number(currentNode.data.generation?.createdAt) || 0,
          );
          if (startedAt && Date.now() - startedAt >= 15 * 60 * 1000) {
            updateDoc((value) => recoverCanvasTask(value, {
              nodeId: node.id,
              taskId,
              status: "stalled",
              urls: [],
              error: "超过 15 分钟未收到任务记录；远端状态待确认",
              imageParams: readSharedCreationSettings("image", runtime),
            }));
          }
          continue;
        }
        const outputImages = canvasImageTaskOutputImages(log);
        let urls = outputImages.map((image) => image.url);
        try {
          urls = await finalizeOutpaintUrls(readDocument(), currentNode, urls);
        } catch (error) {
          updateDoc((value) => recoverCanvasTask(value, {
            nodeId: node.id, taskId, status: "error", urls: [],
            error: error instanceof Error ? error.message : "扩图原图保护失败，未采用模型原始结果。",
            imageParams: readSharedCreationSettings("image", runtime),
          }));
          continue;
        }
        const lastActivityAt = Math.max(
          Number(currentNode.data.taskUpdatedAt) || 0,
          Number(currentNode.data.processingStartedAt) || 0,
          Number(currentNode.data.generation?.updatedAt) || 0,
          Number(currentNode.data.generation?.createdAt) || 0,
          Date.parse(log.createdAt || "") || 0,
        );
        const stale = Date.now() - lastActivityAt >= 15 * 60 * 1000;
        const status = urls.length ? "success" : stale ? "stalled" : canvasGenerationLogRecoveryStatus(log);
        updateDoc((value) => recoverCanvasTask(value, {
          nodeId: node.id, taskId, status, urls,
          imageLayerSets: outputImages.map((image) => image.layerSet || null),
          error: String(stale ? "超过 15 分钟未收到完成回执；服务商可能仍在处理" : log.error || "图片生成失败"),
          imageParams: readSharedCreationSettings("image", runtime),
        }));
      } finally {
        recoveryTasksRef.current.delete(recoveryKey);
      }
    }
  }, [captureProjectTask, addLog, finalizeOutpaintUrls, ready, runtime, updateDoc]);

  const checkCanvasUpscaleResult = useCallback((nodeId: string, projectTask = captureProjectTask()) => {
    const current = nodeById(projectTask.readDocument(), nodeId);
    if (canvasUpscaleTaskIdentityMissing(current)) {
      const statusLabel = "超分任务编号缺失，请先核对服务商记录，勿重复提交";
      projectTask.updateDoc((value) => canvasUpscaleTaskIdentityMissing(nodeById(value, nodeId))
        ? markCanvasTaskObservationEnded(value, { nodeIds: [nodeId], statusLabel, tracking: "stale" })
        : value);
      projectTask.ifActive(() => notify(statusLabel, "error"));
      return true;
    }
    if (!canvasUpscaleTaskRequiresRecovery(current)) return false;
    void reconcileBackgroundCanvasTasks(nodeId, projectTask.projectId);
    projectTask.ifActive(() => notify("正在查询已有超分任务结果，不会重复提交"));
    return true;
  }, [captureProjectTask, notify, reconcileBackgroundCanvasTasks]);

  useEffect(() => {
    if (!ready || !activeProjectId) return;
    const scope = {
      ...imageProjectTask(activeProjectId),
      updateDoc: (update: Parameters<typeof updateDoc>[0]) => imageProjectTask(activeProjectId).updateDoc(update),
    };
    const archive = createCanvasImageArchiver(scope);
    const run = () => void archive().then((count) => {
      if (count) scope.ifActive(() => addLog("已将 " + count + " 张画布图片保存到本地"));
    });
    archiveProjectImages.current = run;
    void recoverCanvasImageCache(scope).then((count) => {
      if (count) scope.ifActive(() => notify("已从浏览器缓存找回 " + count + " 张画布图片"));
    });
    run();
    const timer = window.setInterval(run, 60_000);
    return () => {
      window.clearInterval(timer);
      archiveProjectImages.current = null;
    };
  }, [activeProjectId, addLog, notify, ready]);

  useEffect(() => {
    if (!ready || !activeProjectId) return;
    const timer = window.setTimeout(() => archiveProjectImages.current?.(), 750);
    return () => window.clearTimeout(timer);
  }, [activeProjectId, document.nodes, ready]);

  useEffect(() => {
    if (!ready) return;
    void reconcileBackgroundCanvasTasks();
    const timer = window.setInterval(() => void reconcileBackgroundCanvasTasks(), 3_000);
    return () => window.clearInterval(timer);
  }, [ready, reconcileBackgroundCanvasTasks]);

  useEffect(() => {
    if (!ready || !runtime) return;
    const currentDocument = canvasCoreRef.current.document();
    const synchronized = syncCanvasVideoEditorReferences(syncCanvasVideoReferences(currentDocument, runtime));
    if (synchronized !== currentDocument) {
      const normalized = normalizeCanvasDocumentLayers(currentDocument, synchronized);
      canvasCoreRef.current.replace(normalized);
    }
  }, [ready, runtime]);

  useEffect(
    () =>
      subscribeSharedCreationSettings(() =>
        setDrafts((current) => ({
          ...current,
          image: {
            ...current.image,
            params: readSharedCreationSettings("image", runtime),
          },
          video: {
            ...current.video,
            params: readSharedCreationSettings("video", runtime),
          },
          text: {
            ...current.text,
            params: readSharedCreationSettings("text", runtime),
          },
        })),
      ),
    [runtime],
  );

  useEffect(() => {
    if (selectedSingle?.type === "prompt") setMode("text");
    else if (
      selectedSingle?.type === "media" ||
      selectedSingle?.type === "generator" ||
      selectedSingle?.type === "upscale"
    )
      setMode(selectedSingle.data.kind === "video" ? "video" : "image");
  }, [selectedSingle?.id, selectedSingle?.type, selectedSingle?.data.kind]);

  useEffect(() => {
    try {
      const raw = JSON.parse(
        window.localStorage.getItem(CANVAS_SETTINGS_KEY) || "null",
      ) as {
        connectionStyle?: unknown;
        edgesVisible?: unknown;
        snapEnabled?: unknown;
        depthQuality?: unknown;
        autoCheckpointIntervalMinutes?: unknown;
        autoCheckpointSettingsVersion?: unknown;
      } | null;
      if (
        CONNECTION_STYLE_OPTIONS.some(
          (item) => item.value === raw?.connectionStyle,
        )
      )
        setConnectionStyle(raw!.connectionStyle as ConnectionStyle);
      if (typeof raw?.snapEnabled === "boolean") setSnapEnabled(raw.snapEnabled);
      if (typeof raw?.edgesVisible === "boolean") setEdgesVisible(raw.edgesVisible);
      setDepthQuality(normalizeDepthQuality(raw?.depthQuality));
      const checkpointInterval = raw?.autoCheckpointSettingsVersion === 1
        ? normalizeAutoProjectCheckpointIntervalMinutes(raw.autoCheckpointIntervalMinutes)
        : DEFAULT_AUTO_PROJECT_CHECKPOINT_INTERVAL_MINUTES;
      autoCheckpointIntervalMinutesRef.current = checkpointInterval;
      setAutoCheckpointIntervalMinutes(checkpointInterval);
    } catch {
      /* 使用默认设置 */
    }
  }, []);

  useEffect(() => {
    if (!ready) return;
    try {
      window.localStorage.setItem(
        CANVAS_SETTINGS_KEY,
        JSON.stringify({ connectionStyle, edgesVisible, snapEnabled, depthQuality, autoCheckpointIntervalMinutes, autoCheckpointSettingsVersion: 1 }),
      );
    } catch {
      /* 设置保存失败不应阻断画布 */
    }
  }, [autoCheckpointIntervalMinutes, connectionStyle, depthQuality, edgesVisible, ready, snapEnabled]);

  useEffect(() => {
    if (!ready || !activeProjectId) return;
    if (pausedCanvasSaveDocumentRef.current === document) return;
    pausedCanvasSaveDocumentRef.current = null;
    if (saveTimerRef.current) window.clearTimeout(saveTimerRef.current);
    setSaving(true);
    setSaveError(false);
    saveTimerRef.current = window.setTimeout(() => {
      if (canvasProjectSessionRef.current.activeId !== activeProjectId) return;
      const save = async () => {
        try {
          const inlineUrls = canvasInlineImageUrls(canvasCoreRef.current.document().nodes);
          if (inlineUrls.length) {
            const { archived } = await archiveCanvasInlineImages(canvasCoreRef.current.document().nodes);
            if (canvasProjectSessionRef.current.activeId !== activeProjectId) return;
            if (archived.size) {
              updateDoc((value) => ({
                ...value,
                nodes: value.nodes.map((node) => {
                  const data = replaceCanvasMediaUrls(node.data, archived);
                  return data === node.data ? node : { ...node, data };
                }),
              }));
            }
            const remaining = canvasInlineImageUrls(canvasCoreRef.current.document().nodes);
            if (remaining.length) {
              setSaving(false);
              setSaveError(true);
              notify(`仍有 ${remaining.length} 项内嵌图片未能归档，已暂停本地保存以避免占满浏览器存储。修复图片存储后编辑画布重试，或先导出工作流 JSON。`, "error");
              return;
            }
          }
          const ok = await persistCurrentCanvas();
          if (ok === null || canvasProjectSessionRef.current.activeId !== activeProjectId) return;
          const prunedCheckpoints = takeCanvasStorageAutomaticCheckpointCleanupCount();
          setSaving(false);
          setSaveError(!ok);
          if (ok) setProjects(readCanvasProjects());
          if (prunedCheckpoints) {
            notify(`存储空间不足，已清理 ${prunedCheckpoints} 个较早的自动检查点；手动版本和每个项目最新的自动版本已保留。${ok ? "当前画布已保存。" : "当前画布仍未保存，请先导出工作流 JSON。"}`, ok ? "ok" : "error");
          } else if (!ok) notify(describeCanvasSaveFailure(), "error");
        } catch {
          setSaving(false);
          setSaveError(true);
          notify(describeCanvasSaveFailure(), "error");
        }
      };
      void save();
    }, 350);
    return () => {
      if (saveTimerRef.current) window.clearTimeout(saveTimerRef.current);
    };
  }, [activeProjectId, document, notify, persistCurrentCanvas, ready, updateDoc]);

  useEffect(() => {
    if (!ready || !stageRef.current || typeof ResizeObserver === "undefined")
      return;
    const stage = stageRef.current;
    const update = () => {
      const rect = stage.getBoundingClientRect();
      setStageSize({
        width: Math.max(1, rect.width),
        height: Math.max(1, rect.height),
      });
    };
    update();
    const observer = new ResizeObserver(update);
    observer.observe(stage);
    return () => observer.disconnect();
  }, [ready]);

  // The composer is an overlay by design, but it must still behave like a
  // reserved work area. Measuring the real rendered height keeps the canvas,
  // minimap and selected-node focus in sync when references, parameters or a
  // multiline prompt expand the deck.
  useEffect(() => {
    if (!ready || !deckRef.current || typeof ResizeObserver === "undefined")
      return;
    const deck = deckRef.current;
    const update = () => {
      const height = Math.ceil(deck.getBoundingClientRect().height);
      setDeckHeight((current) => (current === height ? current : height));
      stageRef.current?.style.setProperty("--canvas-deck-height", `${height}px`);
    };
    update();
    const observer = new ResizeObserver(update);
    observer.observe(deck);
    return () => observer.disconnect();
  }, [deckCollapsed, ready]);

  useEffect(() => {
    if (!ready || !activeProjectId) return;
    const pending = document.nodes.filter(
      (node) => {
        const key = canvasNodeAssetKey(node);
        return shouldRegisterCanvasAsset(node) &&
          key !== null &&
          !registeredAssetKeysRef.current.has(key);
      },
    );
    if (!pending.length) return;
    const pendingKeys = pending.map((node) => canvasNodeAssetKey(node));
    pendingKeys.forEach((key) => {
      if (key) registeredAssetKeysRef.current.add(key);
    });
    void Promise.all(
      pending.flatMap((node) => {
        const asset = canvasNodeAssetRecord(node, {
          activeProjectId,
          projectId: currentProject?.projectId || activeProjectId,
        });
        return asset ? [registerCanvasAsset({
          ...asset,
          id: String(node.data.assetId || `canvas-${activeProjectId}-${node.id}`),
        })] : [];
      }),
    )
      .then(() => setAssetRefresh((value) => value + 1))
      .catch(() => {
        pendingKeys.forEach((key) => {
          if (key) registeredAssetKeysRef.current.delete(key);
        });
      });
  }, [activeProjectId, currentProject?.projectId, document.nodes, ready]);

  const stagePoint = useCallback((clientX: number, clientY: number) => {
    const rect = stageRef.current?.getBoundingClientRect();
    return canvasClientToStagePoint(
      { x: clientX, y: clientY },
      { left: rect?.left || 0, top: rect?.top || 0 },
    );
  }, []);
  const screenToWorld = useCallback(
    (clientX: number, clientY: number) => {
      const point = stagePoint(clientX, clientY);
      return canvasStageToWorldPoint(point, document.camera);
    },
    [document.camera, stagePoint],
  );
  const openFilePickerAtViewportCenter = useCallback(() => {
    const rect = stageRef.current?.getBoundingClientRect();
    if (!rect) {
      openFilePicker();
      return;
    }
    openFilePicker(screenToWorld(rect.left + rect.width / 2, rect.top + rect.height / 2));
  }, [openFilePicker, screenToWorld]);
  const openCreateContextMenu = useCallback((clientX: number, clientY: number) => {
    const rect = stageRef.current?.getBoundingClientRect();
    const keyboardActivation = clientX === 0 && clientY === 0;
    const x = keyboardActivation && rect ? rect.left + rect.width / 2 : clientX;
    const y = keyboardActivation && rect ? rect.top + rect.height / 2 : clientY;
    const point = stagePoint(x, y);
    setContextMenu({
      x,
      y,
      menu: "create",
      world: canvasStageToWorldPoint(point, document.camera),
    });
  }, [document.camera, stagePoint]);
  const stageToWorld = useCallback(
    (point: Point) => canvasStageToWorldPoint(point, document.camera),
    [document.camera],
  );
  const worldToScreen = useCallback(
    (x: number, y: number) => canvasWorldToStagePoint({ x, y }, document.camera),
    [document.camera],
  );

  const ensureSelectedNodeVisible = useCallback(() => {
    const node = selectedSingle;
    const stage = stageRef.current;
    const deck = deckRef.current;
    if (!node || !stage || !deck || interactionRef.current) return;
    const nodeElement = [...stage.querySelectorAll<HTMLElement>("[data-canvas-node-id]")]
      .find((element) => element.dataset.canvasNodeId === node.id);
    if (!nodeElement) return;
    const stageRect = stage.getBoundingClientRect();
    const nodeRect = nodeElement.getBoundingClientRect();
    const deckRect = deck.getBoundingClientRect();
    const topSafe = 112;
    const bottomSafe = deckRect.top - stageRect.top - 18;
    const safeHeight = bottomSafe - topSafe;
    if (safeHeight < 120) return;

    const size = nodeSize(node);
    const camera = canvasCoreRef.current.document().camera;
    const nextZoom = clamp(
      Math.min(
        camera.zoom,
        (safeHeight - 18) / Math.max(1, size.h),
        (stageRect.width - 32) / Math.max(1, size.w),
      ),
      0.12,
      3,
    );
    const currentTop = nodeRect.top - stageRect.top;
    const currentBottom = nodeRect.bottom - stageRect.top;
    const needsVerticalMove = currentTop < topSafe || currentBottom > bottomSafe;
    const needsScale = nextZoom < camera.zoom - 0.005;
    if (!needsVerticalMove && !needsScale) return;

    const renderedHeight = size.h * nextZoom;
    const desiredTop = topSafe + Math.max(0, (safeHeight - renderedHeight) / 2);
    updateDoc((value) => ({
      ...value,
      camera: {
        x: stageRect.width / 2 - (node.x + size.w / 2) * nextZoom,
        y: desiredTop - node.y * nextZoom,
        zoom: nextZoom,
      },
    }));
  }, [selectedSingle, updateDoc]);

  useEffect(() => {
    if (!ready || !selectedSingle) return;
    const frame = window.requestAnimationFrame(ensureSelectedNodeVisible);
    return () => window.cancelAnimationFrame(frame);
  }, [deckHeight, ensureSelectedNodeVisible, ready, selectedSingle?.id]);

  const clearConnectionCancelShowTimer = useCallback(() => {
    if (connectionCancelShowTimerRef.current !== null) {
      window.clearTimeout(connectionCancelShowTimerRef.current);
      connectionCancelShowTimerRef.current = null;
    }
    connectionCancelShowEdgeRef.current = null;
    connectionCancelShowPositionRef.current = null;
  }, []);
  const clearSelection = useCallback(() => {
    clearConnectionCancelShowTimer();
    setSelectedIds(new Set());
    setSelectedGroupId(null);
    setSelectedEdgeId(null);
    setConnectionCancelEdgeId(null);
    setConnectionCancelPointer(null);
    setEditingNodeId(null);
    setExpandedEditorId(null);
  }, [clearConnectionCancelShowTimer]);
  const clearConnectionCancelHideTimer = useCallback(() => {
    if (connectionCancelHideTimerRef.current === null) return;
    window.clearTimeout(connectionCancelHideTimerRef.current);
    connectionCancelHideTimerRef.current = null;
  }, []);
  const showConnectionCancel = useCallback(
    (edgeId: string, position: Point) => {
      if (connection) return;
      clearConnectionCancelHideTimer();
      setConnectionCancelPointer(position);
      if (connectionCancelEdgeId === edgeId) return;
      if (connectionCancelShowEdgeRef.current === edgeId) {
        connectionCancelShowPositionRef.current = position;
        return;
      }
      clearConnectionCancelShowTimer();
      connectionCancelShowEdgeRef.current = edgeId;
      connectionCancelShowPositionRef.current = position;
      setConnectionCancelEdgeId(null);
      connectionCancelShowTimerRef.current = window.setTimeout(() => {
        connectionCancelShowTimerRef.current = null;
        const nextPosition = connectionCancelShowPositionRef.current;
        const stillHovering = connectionHoverEdgeRef.current === edgeId;
        connectionCancelShowEdgeRef.current = null;
        connectionCancelShowPositionRef.current = null;
        if (!stillHovering || interactionRef.current?.kind === "connect") return;
        setConnectionCancelEdgeId(edgeId);
        if (nextPosition) setConnectionCancelPointer(nextPosition);
      }, CANVAS_CONNECTION_CANCEL_SHOW_DELAY_MS);
    },
    [
      clearConnectionCancelHideTimer,
      clearConnectionCancelShowTimer,
      connection,
      connectionCancelEdgeId,
    ],
  );
  const hideConnectionCancel = useCallback(() => {
    clearConnectionCancelHideTimer();
    clearConnectionCancelShowTimer();
    setConnectionCancelEdgeId(null);
    setConnectionCancelPointer(null);
    connectionHoverEdgeRef.current = null;
    connectionCancelButtonHoverRef.current = false;
  }, [clearConnectionCancelHideTimer, clearConnectionCancelShowTimer]);
  const scheduleConnectionCancelHide = useCallback(
    (edgeId: string) => {
      clearConnectionCancelHideTimer();
      connectionCancelHideTimerRef.current = window.setTimeout(() => {
        connectionCancelHideTimerRef.current = null;
        if (
          !connectionCancelButtonHoverRef.current &&
          !connectionHoverEdgeRef.current
        )
          setConnectionCancelEdgeId((current) =>
            current === edgeId ? null : current,
          );
      }, 180);
    },
    [clearConnectionCancelHideTimer],
  );
  const handleConnectionHover = useCallback(
    (edgeId: string, event: ReactPointerEvent<SVGPathElement>) => {
      connectionHoverEdgeRef.current = edgeId;
      showConnectionCancel(
        edgeId,
        stagePoint(event.clientX, event.clientY),
      );
    },
    [showConnectionCancel, stagePoint],
  );
  const handleConnectionLeave = useCallback(
    (edgeId: string) => {
      if (connectionHoverEdgeRef.current === edgeId)
        connectionHoverEdgeRef.current = null;
      clearConnectionCancelShowTimer();
      if (!connectionCancelButtonHoverRef.current)
        scheduleConnectionCancelHide(edgeId);
    },
    [clearConnectionCancelShowTimer, scheduleConnectionCancelHide],
  );
  useEffect(() => {
    const handleSpaceDown = (event: KeyboardEvent) => {
      if (event.code !== "Space" || isEditableTarget(event.target)) return;
      spaceHeldRef.current = true;
      setPanReady(true);
      if (!interactionRef.current)
        setCursorTask(referencePicker ? "referencing" : "idle");
      event.preventDefault();
      if (interactionRef.current?.kind === "pan") setPanActive(true);
    };
    const handleSpaceUp = (event: KeyboardEvent) => {
      if (event.code !== "Space") return;
      spaceHeldRef.current = false;
      setPanReady(false);
      if (!interactionRef.current) {
        setPanActive(false);
        setCursorTask(referencePicker ? "referencing" : "idle");
      }
    };
    const handleWindowBlur = () => {
      spaceHeldRef.current = false;
      setPanReady(false);
      setPanActive(false);
      cancelReferencePicker();
      setCursorTask("idle");
    };
    window.addEventListener("keydown", handleSpaceDown);
    window.addEventListener("keyup", handleSpaceUp);
    window.addEventListener("blur", handleWindowBlur);
    return () => {
      window.removeEventListener("keydown", handleSpaceDown);
      window.removeEventListener("keyup", handleSpaceUp);
      window.removeEventListener("blur", handleWindowBlur);
    };
  }, [cancelReferencePicker, referencePicker]);
  const openNodePosition = useCallback((position: Point, node: CanvasNode, extraOccupied: CanvasNode[] = []) => {
    return findCanvasNodePlacement(
      position,
      node,
      [...canvasCoreRef.current.document().nodes, ...extraOccupied],
    );
  }, []);
  const applyPanoramaView = useCallback(async (sourceNodeId: string, snapshot: PanoramaSnapshot) => {
    const projectTask = captureProjectTask();
    const { commit, readDocument, setSelectedIds, setSelectedGroupId } = projectTask;
    const source = nodeById(readDocument(), sourceNodeId);
    if (!source || !isCanvasReadyImageSource(source) || source.data.kind !== "image" || !source.data.url)
      throw new Error("原全景图片已不可用，请关闭后重新打开查看器。");
    if (!snapshot.dataUrl || snapshot.width < 1 || snapshot.height < 1)
      throw new Error("当前视角没有可导出的画面。");

    const sourceName = String(source.data.name || "全景图片");
    const viewLabel = `${snapshot.yaw}°`;
    const asset = await uploadCanvasAsset(
      canvasFileFromDataUrl(snapshot.dataUrl, `${sourceName}-全景视图-${snapshot.yaw}deg.png`),
    );
    if (asset.kind !== "image") throw new Error("当前视角未能保存为图片素材，请重试。");

    const currentSource = nodeById(readDocument(), sourceNodeId);
    if (!currentSource || !isCanvasReadyImageSource(currentSource) || currentSource.data.kind !== "image")
      throw new Error("原全景图片已被移除，未创建新的平面图片节点。");

    const createdAt = Date.now();
    const sourceParams = currentSource.type === "upscale"
      ? defaultCanvasGenerationParams("image", runtime)
      : currentSource.data.generation?.params
        || currentSource.data.params
        || defaultCanvasGenerationParams("image", runtime);
    const viewPrompt = `本地导出全景视图 · 水平 ${viewLabel} · 垂直 ${snapshot.pitch}° · 视野 ${snapshot.fov}°`;
    const result = {
      ...createMedia(
        "image",
        asset.url,
        `${sourceName} · ${viewLabel} 视图`,
        { x: currentSource.x + nodeSize(currentSource).w + 90, y: currentSource.y },
        {
          role: "全景平面视图",
          status: "completed",
          statusLabel: "已应用当前全景视角",
          assetId: asset.id,
          sourceAssetId: asset.id,
          mimeType: asset.mime || "image/png",
          autoFit: true,
          nativeWidth: snapshot.width,
          nativeHeight: snapshot.height,
          params: clone(sourceParams),
          generation: {
            kind: "image",
            prompt: viewPrompt,
            params: clone(sourceParams),
            operation: "edit",
            referenceIds: [currentSource.id],
            parentNodeId: currentSource.id,
            createdAt,
          },
        },
      ),
      ...mediaCardSizeForRatio(snapshot.width / snapshot.height, "image"),
    };
    const positioned = {
      ...result,
      ...projectTask.placeNode({ x: result.x, y: result.y }, result),
    };
    commit((value) => ({
      ...value,
      nodes: [...value.nodes, positioned],
      edges: [
        ...value.edges,
        {
          id: uid("edge"),
          source: currentSource.id,
          target: positioned.id,
          sourcePort: "right",
          targetPort: "left",
          kind: "lineage",
        },
      ],
    }));
    setSelectedIds(new Set([positioned.id]));
    setSelectedGroupId(null);
    projectTask.ifActive(() => setQuickToolbarNodeId(null));
    notify("已应用为平面图片");
    addLog(`全景视角已应用为平面图片：${sourceName} · ${viewLabel}`);
  }, [captureProjectTask, addLog, commit, notify, openNodePosition, runtime]);
  const selectNode = useCallback((node: CanvasNode, additive = false) => {
    setSelectedEdgeId(null);
    const group = groupForNode(canvasCoreRef.current.document(), node.id);
    if (group) {
      setSelectedIds((current) => {
        if (
          !additive &&
          current.has(node.id) &&
          current.size >= group.nodeIds.length
        )
          return current;
        if (!additive) return new Set(group.nodeIds);
        const next = new Set(current);
        const allSelected = group.nodeIds.every((id) => next.has(id));
        group.nodeIds.forEach((id) =>
          allSelected ? next.delete(id) : next.add(id),
        );
        return next;
      });
      setSelectedGroupId(additive ? null : group.id);
      return;
    }
    setSelectedGroupId(null);
    setSelectedIds((current) => {
      if (!additive && current.has(node.id) && current.size > 1) return current;
      if (!additive) return new Set([node.id]);
      const next = new Set(current);
      if (next.has(node.id)) next.delete(node.id);
      else next.add(node.id);
      return next;
    });
  }, []);
  const marqueeRect = useCallback((
    interaction: Extract<Interaction, { kind: "marquee" }>,
    clientX: number,
    clientY: number,
  ) => {
    const delta = canvasClientToStagePoint(
      { x: clientX, y: clientY },
      { left: interaction.startX, top: interaction.startY },
    );
    return {
      x: interaction.startStageX,
      y: interaction.startStageY,
      w: delta.x,
      h: delta.y,
    };
  }, []);

  const resolveMarquee = useCallback((
    interaction: Extract<Interaction, { kind: "marquee" }>,
    clientX: number,
    clientY: number,
  ) => {
    const marquee = marqueeRect(interaction, clientX, clientY);
    const left = Math.min(marquee.x, marquee.x + marquee.w);
    const right = Math.max(marquee.x, marquee.x + marquee.w);
    const top = Math.min(marquee.y, marquee.y + marquee.h);
    const bottom = Math.max(marquee.y, marquee.y + marquee.h);
    const { camera, nodes } = canvasCoreRef.current.document();
    const nodeIds = nodes
      .filter((node) => {
        const nodePoint = canvasWorldToStagePoint({ x: node.x, y: node.y }, camera);
        const size = nodeSize(node);
        return (
          nodePoint.x < right &&
          nodePoint.x + size.w * camera.zoom > left &&
          nodePoint.y < bottom &&
          nodePoint.y + size.h * camera.zoom > top
        );
      })
      .map((node) => node.id);
    return {
      marquee,
      selectedNodeIds: interaction.additive
        ? [...new Set([...interaction.baseSelection, ...nodeIds])]
        : nodeIds,
    };
  }, [marqueeRect]);

  const startMarquee = useCallback(
    (event: ReactPointerEvent) => {
      event.preventDefault();
      event.stopPropagation();
      setCursorTask("selecting");
      const point = stagePoint(event.clientX, event.clientY);
      const baseSelection = event.shiftKey ? [...selectedIds] : [];
      marqueeRef.current?.update(
        { x: point.x, y: point.y, w: 0, h: 0 },
        null,
      );
      interactionRef.current = {
        kind: "marquee",
        pointerId: event.pointerId,
        startX: event.clientX,
        startY: event.clientY,
        startStageX: point.x,
        startStageY: point.y,
        changed: false,
        additive: event.shiftKey,
        baseSelection,
        pendingClientX: event.clientX,
        pendingClientY: event.clientY,
        frameId: null,
      };
      stageRef.current?.setPointerCapture(event.pointerId);
    },
    [selectedIds, stagePoint],
  );
  const capture = useCallback((event: ReactPointerEvent) => {
    stageRef.current?.setPointerCapture(event.pointerId);
  }, []);
  const handleStagePointerDownCapture = useCallback(
    (event: ReactPointerEvent<HTMLDivElement>) => {
      if (!event.currentTarget.contains(event.target as Node)) return;
      const target = event.target instanceof Element ? event.target : null;
      const pointTarget = window.document.elementFromPoint(
        event.clientX,
        event.clientY,
      );
      const interactiveTarget =
        target?.closest(CANVAS_CREATE_MENU_INTERACTIVE_SELECTOR) ||
        pointTarget?.closest(CANVAS_CREATE_MENU_INTERACTIVE_SELECTOR);
      const nodeTarget =
        target?.closest<HTMLElement>("[data-canvas-node-id]") ||
        pointTarget?.closest<HTMLElement>("[data-canvas-node-id]");
      const nodeId = nodeTarget?.dataset.canvasNodeId;
      const recentNodeId = lastNodePressRef.current?.nodeId;
      const node = nodeById(
        canvasCoreRef.current.document(),
        nodeId || recentNodeId,
      );
      const nodeControlTarget =
        target?.closest(
          "button,textarea,input,select,[contenteditable=\"true\"],.canvas-node-asset-drag-handle,.canvas-node-resize,.canvas-node-parameters,.canvas-node-quick-toolbar",
        ) ||
        pointTarget?.closest(
          "button,textarea,input,select,[contenteditable=\"true\"],.canvas-node-asset-drag-handle,.canvas-node-resize,.canvas-node-parameters,.canvas-node-quick-toolbar",
        );
      const now = Date.now();
      const repeatedNodePress = Boolean(
        node &&
          lastNodePressRef.current?.nodeId === node.id &&
          now - lastNodePressRef.current.at < 320,
      );
      const nodeSurfaceTarget =
        target?.closest(".canvas-node,.canvas-node-editor-popover") ||
        pointTarget?.closest(".canvas-node,.canvas-node-editor-popover");
      if (
        repeatedNodePress &&
        node &&
        isCanvasReferenceableNode(node) &&
        nodeSurfaceTarget &&
        !nodeControlTarget
      ) {
        // The first click may have opened the inline editor, which can become
        // the event target before the browser emits dblclick. Resolve the
        // second press here so the full media viewer wins deterministically.
        event.preventDefault();
        event.stopPropagation();
        lastNodePressRef.current = null;
        setPendingClickNodeId(null);
        setQuickToolbarNodeId(null);
        openCanvasMediaViewer(node.id);
        return;
      }
      canvasPointerDownRef.current = {
        pointerId: event.pointerId,
        interactive: Boolean(interactiveTarget),
      };
      // A second press or an action in a node toolbar confirms that the first
      // press was not a single-click edit. Clear the delayed editor before the
      // child interaction can take over the pointer sequence.
      if (target?.closest(".canvas-context-menu") || pointTarget?.closest(".canvas-context-menu")) return;
      // A click in a node or editor should dismiss an already-open create menu
      // even when the child intentionally stops the bubbling pointer event.
      setContextMenu(null);
    },
    [openCanvasMediaViewer],
  );
  const handleStagePointerDown = useCallback(
    (event: ReactPointerEvent<HTMLDivElement>) => {
      // React portals still bubble through the CanvasWorkspace tree even when
      // their DOM lives under document.body. Never turn a dialog text drag
      // into a canvas marquee/pan gesture.
      if (!event.currentTarget.contains(event.target as Node)) return;
      const middleButtonDown = event.button === 1 || (event.buttons & 4) !== 0;
      if (event.button !== 0 && !middleButtonDown) return;
      const target = event.target as HTMLElement;
      setContextMenu(null);
      const panIntent = middleButtonDown || spaceHeldRef.current;
      const overCanvasContent = target.closest(
        ".canvas-node,.canvas-group,.canvas-group-label,.canvas-floating,.canvas-deck",
      );
      const overUiOverlay = target.closest(
        ".canvas-selection-toolbar,.canvas-selection-layout-toolbar,.canvas-node-quick-toolbar,.canvas-minimap,.canvas-minimap-fit-mobile,.canvas-agent-dock,.canvas-agent-dock-rail,.canvas-empty-state,.canvas-context-menu,.canvas-status-chip,.canvas-connection-picker,.canvas-angle-workbench,.select-menu,.select-menu-popover,.model-picker,.model-picker-panel,.model-picker-dialog-backdrop",
      );
      // A blank-canvas press is the shared escape hatch for inline naming. The
      // marquee handler stops propagation, so this belongs at the stage edge.
      // Move focus first so the editor's native blur commits its draft before
      // the controlled editor is removed from the tree.
      if (event.button === 0 && !overCanvasContent && !overUiOverlay) {
        focusCanvasStage();
        setRenamingNodeId(null);
        setRenamingGroupId(null);
        setGroupColorPopoverId(null);
      }
      // During reference picking, node clicks stay reserved for selecting a
      // reference. Blank canvas clicks must still be able to pan the viewport.
      if (referencePicker && !panIntent && event.button === 0 && overCanvasContent) {
        event.preventDefault();
        return;
      }
      // A normal left-button press on canvas content is handled by that
      // content's own pointer handlers (node/group drag, resize, connect).
      // Blank-canvas left drags select nodes; only an explicit middle-button
      // or Space gesture pans the viewport.
      if (!panIntent && (overCanvasContent || overUiOverlay)) return;
      // While explicitly panning (middle mouse button or holding Space), avoid
      // starting a pan from a UI overlay that manages its own drag (menus,
      // pickers, minimap). Panning must work across nodes/groups/canvas content
      // even when the pointer starts on top of a node.
      if (panIntent && overUiOverlay) return;
      if (
        !panIntent &&
        event.button === 0 &&
        !referencePicker
      )
        return startMarquee(event);
      setConnectionNodePicker(null);
      setDraggingNodeIds(new Set());
      setQuickToolbarNodeId(null);
      event.preventDefault();
      interactionRef.current = {
        kind: "pan",
        pointerId: event.pointerId,
        startX: event.clientX,
        startY: event.clientY,
        camera: document.camera,
        changed: false,
        clearSelectionOnClick:
          !panIntent &&
          event.button === 0 &&
          !event.shiftKey &&
          !referencePicker,
      };
      setCursorTask("panning");
      setPanActive(true);
      capture(event);
    },
    [
      capture,
      document.camera,
      referencePicker,
      startMarquee,
    ],
  );

  const startNodeDrag = useCallback(
    (event: ReactPointerEvent, node: CanvasNode) => {
      if (
        event.button !== 0 ||
        (event.target as HTMLElement).closest(
          "textarea,button,.canvas-node-resize",
        )
      )
        return;
      // Holding Space switches to canvas pan mode, so let the pointer event
      // bubble to the stage pan handler instead of starting a node drag.
      if (spaceHeldRef.current) return;
      if (referencePicker) {
        event.preventDefault();
        event.stopPropagation();
        pickReferenceNode(node);
        return;
      }
      focusCanvasStage();
      if (event.ctrlKey || event.metaKey) return startMarquee(event);
      event.preventDefault();
      event.stopPropagation();
      setCursorTask("dragging");
      setNodeGestureActive(true);
      setQuickToolbarNodeId(null);
      const now = Date.now();
      const doubleClick = Boolean(
        lastNodePressRef.current &&
          lastNodePressRef.current.nodeId === node.id &&
          now - lastNodePressRef.current.at < 320,
      );
      lastNodePressRef.current = { nodeId: node.id, at: now };
      selectNode(node, event.shiftKey);
      const group = groupForNode(canvasCoreRef.current.document(), node.id);
      const groupId = group?.id;
      const ids =
        event.shiftKey && group
          ? (() => {
              const allSelected = group.nodeIds.every((id) =>
                selectedIds.has(id),
              );
              return allSelected
                ? [...selectedIds].filter((id) => !group.nodeIds.includes(id))
                : [...new Set([...selectedIds, ...group.nodeIds])];
            })()
          : event.shiftKey
            ? selectedIds.has(node.id)
              ? [...selectedIds].filter((id) => id !== node.id)
              : [...new Set([...selectedIds, node.id])]
            : groupId && selectedGroupId === groupId
              ? groupNodes(canvasCoreRef.current.document(), groupId).map((item) => item.id)
              : selectedIds.has(node.id) && selectedIds.size > 1
                ? [...selectedIds]
                : [node.id];
      const dragIds = groupId ? [node.id] : ids;
      const positions = Object.fromEntries(
        dragIds.map((id) => {
          const item = nodeById(canvasCoreRef.current.document(), id);
          return [id, { x: item?.x || 0, y: item?.y || 0 }];
        }),
      );
      interactionRef.current = {
        kind: "nodePress",
        pointerId: event.pointerId,
        startX: event.clientX,
        startY: event.clientY,
        startTime: Date.now(),
        nodeId: node.id,
        nodeIds: dragIds,
        positions,
        shiftKey: event.shiftKey,
        doubleClick,
        originGroupId: groupId,
        copyOnMove: event.altKey,
        preserveInputConnections: event.altKey && event.shiftKey,
      };
      capture(event);
    },
    [
      capture,
      focusCanvasStage,
      selectNode,
      setNodeGestureActive,
      selectedGroupId,
      selectedIds,
      pickReferenceNode,
      referencePicker,
      startMarquee,
    ],
  );

  const startGroupDrag = useCallback(
    (event: ReactPointerEvent, group: CanvasGroup) => {
      if (event.button !== 0) return;
      // Holding Space switches to canvas pan mode, so let the pointer event
      // bubble to the stage pan handler instead of starting a group drag.
      if (spaceHeldRef.current) return;
      if (referencePicker) {
        event.preventDefault();
        event.stopPropagation();
        notify("对象组暂不支持作为单个参考对象，请点击具体节点。", "error");
        return;
      }
      focusCanvasStage();
      event.preventDefault();
      event.stopPropagation();
      if (event.ctrlKey || event.metaKey) return startMarquee(event);
      const allSelected = group.nodeIds.every((id) => selectedIds.has(id));
      const ids = event.shiftKey
        ? (() => {
            const next = new Set(selectedIds);
            group.nodeIds.forEach((id) =>
              allSelected ? next.delete(id) : next.add(id),
            );
            setSelectedIds(next);
            setSelectedGroupId(null);
            return [...next];
          })()
        : (() => {
            setSelectedGroupId(group.id);
            setSelectedIds(new Set(group.nodeIds));
            return group.nodeIds;
          })();
      setDraggingNodeIds(new Set(ids));
      setSelectedEdgeId(null);
      setQuickToolbarNodeId(null);
      setCursorTask("dragging");
      const positions = Object.fromEntries(
        ids.map((id) => {
          const item = nodeById(canvasCoreRef.current.document(), id);
          return [id, { x: item?.x || 0, y: item?.y || 0 }];
        }),
      );
      interactionRef.current = {
        kind: "drag",
        pointerId: event.pointerId,
        startX: event.clientX,
        startY: event.clientY,
        nodeIds: ids,
        positions,
        changed: false,
        snapGuides: [],
        copyOnMove: event.altKey,
        preserveInputConnections: event.altKey && event.shiftKey,
      };
      capture(event);
    },
    [capture, focusCanvasStage, notify, referencePicker, selectedIds, startMarquee],
  );

  const startGroupResize = useCallback(
    (event: ReactPointerEvent, group: CanvasGroup) => {
      if (event.button !== 0 || referencePicker) return;
      event.preventDefault();
      event.stopPropagation();
      setCursorTask("resizing");
      const bounds = groupBounds(canvasCoreRef.current.document(), group.id);
      const origin = {
        x: bounds.x + CANVAS_GROUP_INSETS.left,
        y: bounds.y + CANVAS_GROUP_INSETS.top,
      };
      const nodes = Object.fromEntries(
        group.nodeIds.flatMap((id) => {
          const node = nodeById(canvasCoreRef.current.document(), id);
          if (!node) return [];
          const size = nodeSize(node);
          return [[id, { x: node.x, y: node.y, w: size.w, h: size.h }]];
        }),
      );
      setDraggingNodeIds(new Set(group.nodeIds));
      setSelectedGroupId(group.id);
      setSelectedIds(new Set(group.nodeIds));
      setSelectedEdgeId(null);
      interactionRef.current = {
        kind: "resizeGroup",
        pointerId: event.pointerId,
        startX: event.clientX,
        startY: event.clientY,
        groupId: group.id,
        bounds,
        origin,
        nodes,
        changed: false,
      };
      capture(event);
    },
    [capture, referencePicker],
  );

  const startResize = useCallback(
    (event: ReactPointerEvent, node: CanvasNode) => {
      if (event.button !== 0 || referencePicker) return;
      event.preventDefault();
      event.stopPropagation();
      setCursorTask("resizing");
      setQuickToolbarNodeId(null);
      setDraggingNodeIds(new Set([node.id]));
      const size = nodeSize(node);
      interactionRef.current = {
        kind: "resize",
        pointerId: event.pointerId,
        startX: event.clientX,
        startY: event.clientY,
        nodeId: node.id,
        width: size.w,
        height: size.h,
        changed: false,
      };
      capture(event);
    },
    [capture, referencePicker],
  );
  const startConnection = useCallback(
    (event: ReactPointerEvent, nodeId: string, port: "left" | "right") => {
      if (event.button !== 0 || referencePicker) return;
      event.preventDefault();
      event.stopPropagation();
      setCursorTask("connecting");
      const point = stagePoint(event.clientX, event.clientY);
      setConnectionNodePicker(null);
      setConnection({
        sourceId: nodeId,
        start: point,
        end: point,
        sourcePort: port,
      });
      setConnectionTargetId(null);
      setSelectedEdgeId(null);
      interactionRef.current = {
        kind: "connect",
        pointerId: event.pointerId,
        sourceId: nodeId,
        sourcePort: port,
        end: point,
        start: point,
      };
      capture(event);
    },
    [capture, referencePicker, stagePoint],
  );

  const cancelConnection = useCallback(
    (event?: ReactPointerEvent<HTMLButtonElement>) => {
      event?.preventDefault();
      event?.stopPropagation();
      interactionRef.current = null;
      setCursorTask("idle");
      setConnection(null);
      setConnectionNodePicker(null);
      setConnectionTargetId(null);
      marqueeRef.current?.clear();
      try {
        if (event) stageRef.current?.releasePointerCapture(event.pointerId);
      } catch {
        /* pointer capture already released */
      }
    },
    [],
  );

  const removeConnection = useCallback(
    (edgeId: string, event: ReactPointerEvent<HTMLButtonElement>) => {
      event.preventDefault();
      event.stopPropagation();
      hideConnectionCancel();
      commit((value) => removeEdge(value, edgeId));
      setSelectedEdgeId((current) => (current === edgeId ? null : current));
      addLog("已取消连线");
      try {
        stageRef.current?.releasePointerCapture(event.pointerId);
      } catch {
        /* pointer capture already released */
      }
    },
    [
      addLog,
      commit,
      hideConnectionCancel,
    ],
  );

  const moveInteraction = useCallback(
    (event: Pick<PointerEvent, "pointerId" | "clientX" | "clientY">) => {
      let interaction = interactionRef.current;
      if (!interaction || interaction.pointerId !== event.pointerId) return;
      const dx =
        "startX" in interaction ? event.clientX - interaction.startX : 0;
      const dy =
        "startY" in interaction ? event.clientY - interaction.startY : 0;
      const zoom = canvasCoreRef.current.document().camera.zoom;
      if (interaction.kind === "nodePress") {
        const distance = Math.hypot(dx, dy);
        const elapsed = Date.now() - interaction.startTime;
        if (distance > 10 || (elapsed >= 220 && distance > 6)) {
          const press = interaction;
          interactionRef.current = {
            kind: "drag",
            pointerId: press.pointerId,
            startX: press.startX,
            startY: press.startY,
            nodeIds: press.nodeIds,
            positions: press.positions,
            changed: false,
            snapGuides: [],
            originGroupId: press.originGroupId,
            copyOnMove: press.copyOnMove,
            preserveInputConnections: press.preserveInputConnections,
          };
          setDraggingNodeIds(new Set(press.nodeIds));
          setQuickToolbarNodeId(null);
          lastNodePressRef.current = null;
          interaction = interactionRef.current;
        }
      }
      if (interaction.kind === "pan" && !interaction.changed) {
        if (Math.hypot(dx, dy) > 4) interaction.changed = true;
      }
      if (interaction.kind === "pan")
        updateDoc((value) => ({
          ...value,
          camera: {
            ...interaction.camera,
            x: interaction.camera.x + dx,
            y: interaction.camera.y + dy,
          },
        }));
      if (interaction.kind === "drag") {
        if (!interaction.changed && Math.abs(dx) + Math.abs(dy) > 2) {
          recordHistory();
          if (interaction.copyOnMove) {
            const copies = duplicateCanvasNodes(
              canvasCoreRef.current.document(),
              interaction.nodeIds,
              { x: 0, y: 0 },
              interaction.preserveInputConnections,
            );
            const positions = Object.fromEntries(
              copies.nodes.map((node) => [node.id, { x: node.x, y: node.y }]),
            );
            interaction.nodeIds = copies.ids;
            interaction.positions = positions;
            interaction.copyOnMove = false;
            interaction.originGroupId = undefined;
            setDoc({
              ...canvasCoreRef.current.document(),
              nodes: [...canvasCoreRef.current.document().nodes, ...copies.nodes],
              edges: [...canvasCoreRef.current.document().edges, ...copies.edges],
              groups: [...canvasCoreRef.current.document().groups, ...copies.groups],
            });
            setSelectedIds(new Set(copies.ids));
            setDraggingNodeIds(new Set(copies.ids));
            setSelectedGroupId(
              copies.groupIds.length === 1 ? copies.groupIds[0] : null,
            );
            notify(
              interaction.preserveInputConnections
                ? "已复制节点并保留输入连线"
                : `已复制 ${copies.nodes.length} 个节点`,
            );
          }
          interaction.changed = true;
        }
        if (interaction.changed) {
          const proposedPositions = Object.fromEntries(
            interaction.nodeIds.map((id) => [
              id,
              {
                x: interaction.positions[id].x + dx / zoom,
                y: interaction.positions[id].y + dy / zoom,
              },
            ]),
          );
          const snapResult = snapEnabled
            ? snapCanvasNodePositions(
                canvasCoreRef.current.document().nodes.map((node) => {
                  const size = nodeSize(node);
                  return {
                    id: node.id,
                    x: node.x,
                    y: node.y,
                    w: size.w,
                    h: size.h,
                  };
                }),
                interaction.nodeIds,
                proposedPositions,
                10 / Math.max(0.12, zoom),
                {
                  releaseThreshold: 14 / Math.max(0.12, zoom),
                  previousGuides: interaction.snapGuides,
                  visibleNodeIds: visibleCanvasNodeIds,
                },
              )
            : { positions: proposedPositions, guides: [] as CanvasSnapGuide[] };
          const constrainedPositions = snapResult.positions;
          interaction.snapGuides = snapResult.guides;
          setSnapGuides(interaction.snapGuides);
          updateDoc((value) => ({
            ...value,
            nodes: value.nodes.map((node) =>
              constrainedPositions[node.id]
                ? {
                    ...node,
                    ...constrainedPositions[node.id],
                  }
                : node,
            ),
          }));
        } else {
          setSnapGuides([]);
        }
      }
      if (interaction.kind === "resize") {
        if (!interaction.changed && Math.abs(dx) + Math.abs(dy) > 2) {
          interaction.changed = true;
          recordHistory();
        }
        if (interaction.changed)
          updateDoc((value) => ({
            ...value,
            nodes: value.nodes.map((node) =>
              node.id === interaction.nodeId
                ? {
                    ...node,
                    w: Math.max(190, interaction.width + dx / zoom),
                    h: Math.max(130, interaction.height + dy / zoom),
                    data: { ...node.data, autoFit: false },
                  }
                : node,
            ),
          }));
      }
      if (interaction.kind === "resizeGroup") {
        if (!interaction.changed && Math.abs(dx) + Math.abs(dy) > 2) {
          interaction.changed = true;
          recordHistory();
        }
        if (interaction.changed) {
          const baseWidth = Math.max(
            1,
            interaction.bounds.w -
              CANVAS_GROUP_INSETS.left -
              CANVAS_GROUP_INSETS.right,
          );
          const baseHeight = Math.max(
            1,
            interaction.bounds.h -
              CANVAS_GROUP_INSETS.top -
              CANVAS_GROUP_INSETS.bottom,
          );
          const nextWidth = Math.max(240, baseWidth + dx / zoom);
          const nextHeight = Math.max(180, baseHeight + dy / zoom);
          const scaleX = nextWidth / baseWidth;
          const scaleY = nextHeight / baseHeight;
          updateDoc((value) => ({
            ...value,
            nodes: value.nodes.map((node) => {
              const metric = interaction.nodes[node.id];
              if (!metric) return node;
              return {
                ...node,
                x:
                  interaction.origin.x +
                  (metric.x - interaction.origin.x) * scaleX,
                y:
                  interaction.origin.y +
                  (metric.y - interaction.origin.y) * scaleY,
                w: Math.max(190, metric.w * scaleX),
                h: Math.max(130, metric.h * scaleY),
                data: { ...node.data, autoFit: false },
              };
            }),
          }));
        }
      }
      if (interaction.kind === "marquee") {
        // A blank-canvas click is still a click, not a zero-sized marquee.
        // Keep a small pointer jitter from replacing the current selection
        // while the editor is waiting for pointer-up to dismiss itself.
        if (!interaction.changed && Math.hypot(dx, dy) <= 4) return;
        interaction.changed = true;
        interaction.pendingClientX = event.clientX;
        interaction.pendingClientY = event.clientY;
        // Coalesce pointer events so large canvases are scanned once per frame.
        if (interaction.frameId === null) {
          interaction.frameId = window.requestAnimationFrame(() => {
            interaction.frameId = null;
            if (interactionRef.current !== interaction) return;
            const marquee = marqueeRect(
              interaction,
              interaction.pendingClientX,
              interaction.pendingClientY,
            );
            marqueeRef.current?.update(marquee, null);
          });
        }
      }
      if (interaction.kind === "connect") {
        const point = stagePoint(event.clientX, event.clientY);
        interaction.end = point;
        setConnection({
          sourceId: interaction.sourceId,
          start: interaction.start,
          end: point,
          sourcePort: interaction.sourcePort,
        });
        const target = canvasConnectableId(
          window.document.elementFromPoint(event.clientX, event.clientY),
        );
        setConnectionTargetId(
          target && target !== interaction.sourceId ? target : null,
        );
      }
    },
    [marqueeRect, notify, setDoc, snapEnabled, stagePoint, updateDoc, visibleCanvasNodeIds],
  );

  const finishInteraction = useCallback(
    (event: Pick<PointerEvent, "pointerId" | "clientX" | "clientY">) => {
      const interaction = interactionRef.current;
      if (!interaction || interaction.pointerId !== event.pointerId) return;
      if (interaction.kind === "nodePress") {
        const node = nodeById(canvasCoreRef.current.document(), interaction.nodeId);
        if (node) {
          if (interaction.doubleClick) {
            setQuickToolbarNodeId(null);
            setExpandedEditorId(null);
            if (reuseDraft?.sourceNodeId === node.id) setReuseDraft(null);
            if (node.type === "video-editor") {
              openCanvasVideoEditor(node.id);
            } else if (node.type === "media" && node.data.kind === "audio") {
              setSelectedIds(new Set([node.id]));
              setSelectedGroupId(null);
              setQuickToolbarNodeId(null);
              setExpandedEditorId(node.id);
              setLightbox(null);
            } else if (isCanvasReferenceableNode(node))
              openCanvasMediaViewer(node.id);
            else if (node.type === "prompt") openCanvasTextViewer(node.id);
          } else if (!interaction.shiftKey) {
            // A click is confirmed on pointer-up. Dragging has already been
            // promoted to `drag` in moveInteraction, so it cannot open the
            // editor accidentally. Open through the ref in this same event;
            // waiting for an effect made the editor feel one frame late.
            setQuickToolbarNodeId(node.id);
            setPendingClickNodeId(node.id);
            if (expandedEditorId !== node.id || node.type === "video-editor") toggleEditorRef.current?.(node);
            setPendingClickNodeId(null);
          }
        }
      }
      if (interaction.kind === "marquee") {
        if (interaction.frameId !== null) {
          window.cancelAnimationFrame(interaction.frameId);
          interaction.frameId = null;
        }
        interaction.changed =
          interaction.changed ||
          Math.hypot(
            event.clientX - interaction.startX,
            event.clientY - interaction.startY,
          ) > 4;
        if (interaction.changed) {
          // Commit the preview once; writing CanvasCore selection on every
          // pointermove rerenders the full workspace and its node tree.
          const preview = resolveMarquee(
            interaction,
            event.clientX,
            event.clientY,
          );
          const selection = canvasCoreRef.current.selection();
          canvasCoreRef.current.setSelection({
            ...selection,
            nodeIds: preview.selectedNodeIds,
            groupId: undefined,
          });
        } else if (!interaction.additive) {
          // Restore the old blank-canvas click behavior after the left button
          // became the marquee gesture: close node editors and other overlays.
          clearSelection();
        }
        setCursorTask(referencePicker ? "referencing" : "idle");
      }
      if (interaction.kind === "connect") {
        const point = stagePoint(event.clientX, event.clientY);
        const target =
          connectionTargetId ||
          canvasConnectableId(
            window.document.elementFromPoint(event.clientX, event.clientY),
          );
        const moved =
          Math.hypot(
            point.x - interaction.start.x,
            point.y - interaction.start.y,
          ) > 12;
        if (target && target !== interaction.sourceId) {
          connectCanvasNodes(
            interaction.sourceId,
            target,
            interaction.sourcePort,
            interaction.sourcePort === "right" ? "left" : "right",
          );
          setConnectionNodePicker(null);
        } else if (!target && moved) {
          setConnectionNodePicker({
            x: point.x,
            y: point.y,
            world: stageToWorld(point),
            sourceId: interaction.sourceId,
            sourcePort: interaction.sourcePort,
          });
        } else {
          setConnectionNodePicker(null);
        }
        setConnection(null);
        setConnectionTargetId(null);
      }
      if (
        interaction.kind === "pan" &&
        interaction.clearSelectionOnClick &&
        !interaction.changed
      )
        clearSelection();
      if (interaction.kind === "drag" && interaction.changed) {
        const point = stageToWorld(stagePoint(event.clientX, event.clientY));
        const draggedNodes = interaction.nodeIds
          .map((id) => nodeById(canvasCoreRef.current.document(), id))
          .filter(Boolean) as CanvasNode[];
        if (draggedNodes.length) {
          const bounds = draggedNodes.reduce(
            (result, node) => {
              const size = nodeSize(node);
              return {
                left: Math.min(result.left, node.x),
                top: Math.min(result.top, node.y),
                right: Math.max(result.right, node.x + size.w),
                bottom: Math.max(result.bottom, node.y + size.h),
              };
            },
            {
              left: Infinity,
              top: Infinity,
              right: -Infinity,
              bottom: -Infinity,
            },
          );
          const dropPoint = {
            x: Number.isFinite(bounds.left)
              ? (bounds.left + bounds.right) / 2
              : point.x,
            y: Number.isFinite(bounds.top)
              ? (bounds.top + bounds.bottom) / 2
              : point.y,
          };
          const dropTarget = interaction.originGroupId
            ? undefined
            : groupAtPoint(canvasCoreRef.current.document(), dropPoint);
          const before = canvasCoreRef.current.document();
          let after = before;
          if (interaction.originGroupId) {
            const originGroup = groupById(before, interaction.originGroupId);
            const missingIds = originGroup
              ? draggedNodes
                  .filter((node) => !originGroup.nodeIds.includes(node.id))
                  .map((node) => node.id)
              : [];
            if (originGroup && missingIds.length) {
              after = moveNodesToGroup(
                before,
                missingIds,
                originGroup.id,
              );
            }
          }
          if (!interaction.originGroupId && dropTarget) {
            after = moveNodesToGroup(
              before,
              draggedNodes.map((node) => node.id),
              dropTarget.id,
            );
          }
          if (after !== before) {
            updateDoc(() => after);
            if (!interaction.originGroupId && dropTarget) {
              setSelectedGroupId(dropTarget.id);
              setSelectedIds(
                new Set(
                  after.groups.find((group) => group.id === dropTarget.id)
                    ?.nodeIds || [],
                ),
              );
              addLog(`已将 ${draggedNodes.length} 个节点加入${dropTarget.name}`);
              notify(`已将 ${draggedNodes.length} 个节点加入${dropTarget.name}`);
            } else if (interaction.originGroupId) {
              const originGroup = after.groups.find(
                (group) => group.id === interaction.originGroupId,
              );
              setSelectedGroupId(interaction.originGroupId);
              setSelectedIds(
                new Set(originGroup?.nodeIds || draggedNodes.map((node) => node.id)),
              );
            } else {
              setSelectedGroupId(null);
              setSelectedIds(new Set(draggedNodes.map((node) => node.id)));
              addLog("已将节点移出对象组");
              notify("已将节点移出对象组");
            }
          }
        }
      }
      if (
        interaction.kind === "drag" ||
        interaction.kind === "resize" ||
        interaction.kind === "resizeGroup"
      )
        setQuickToolbarNodeId(null);
      setNodeGestureActive(false);
      interactionRef.current = null;
      if (interaction.kind !== "marquee") {
        setDraggingNodeIds(new Set());
        setSnapGuides([]);
        setPanActive(false);
        setCursorTask(referencePicker ? "referencing" : "idle");
      }
      marqueeRef.current?.clear();
      if (middleButtonPanPointerIdRef.current === event.pointerId)
        middleButtonPanPointerIdRef.current = null;
      try {
        stageRef.current?.releasePointerCapture(event.pointerId);
      } catch {
        /* pointer capture already released */
      }
    },
    [
      addLog,
      commit,
      connectCanvasNodes,
      connectionTargetId,
      clearSelection,
      notify,
      openCanvasVideoEditor,
      expandedEditorId,
      referencePicker,
      reuseDraft,
      resolveMarquee,
      setSelectedGroupId,
      setSelectedIds,
      stagePoint,
      stageToWorld,
      setNodeGestureActive,
      updateDoc,
    ],
  );

  const cancelPointerInteraction = useCallback(
    (event: ReactPointerEvent<HTMLDivElement>) => {
      const interaction = interactionRef.current;
      if (!interaction || interaction.pointerId !== event.pointerId) {
        setNodeGestureActive(false);
        return;
      }
      if (interaction.kind === "marquee" && interaction.frameId !== null)
        window.cancelAnimationFrame(interaction.frameId);
      interactionRef.current = null;
      if (middleButtonPanPointerIdRef.current === event.pointerId)
        middleButtonPanPointerIdRef.current = null;
      if (interaction.kind !== "marquee") {
        setNodeGestureActive(false);
        setDraggingNodeIds(new Set());
        setSnapGuides([]);
        setPanActive(false);
        setCursorTask(referencePicker ? "referencing" : "idle");
        setConnection(null);
        setConnectionNodePicker(null);
        setConnectionTargetId(null);
      } else setCursorTask(referencePicker ? "referencing" : "idle");
      marqueeRef.current?.clear();
      try {
        stageRef.current?.releasePointerCapture(event.pointerId);
      } catch {
        /* pointer capture already released */
      }
    },
    [referencePicker],
  );

  const nativeMouseInteractionRef = useRef({ moveInteraction, finishInteraction });
  nativeMouseInteractionRef.current = { moveInteraction, finishInteraction };
  useEffect(() => {
    const stage = stageRef.current;
    if (!stage) return;
    const beginMiddlePan = (event: MouseEvent) => {
      if (event.button !== 1 || middleButtonPanPointerIdRef.current !== null) return;
      if (!stage.contains(event.target as Node) || interactionRef.current) return;
      const target = event.target instanceof Element ? event.target : null;
      if (target?.closest(
        ".canvas-selection-toolbar,.canvas-selection-layout-toolbar,.canvas-node-quick-toolbar,.canvas-minimap,.canvas-minimap-fit-mobile,.canvas-agent-dock,.canvas-agent-dock-rail,.canvas-context-menu,.canvas-status-chip,.canvas-connection-picker,.canvas-angle-workbench,.select-menu,.select-menu-popover,.model-picker,.model-picker-panel,.model-picker-dialog-backdrop",
      )) return;
      event.preventDefault();
      event.stopPropagation();
      middleButtonPanPointerIdRef.current = -1;
      interactionRef.current = {
        kind: "pan",
        pointerId: -1,
        startX: event.clientX,
        startY: event.clientY,
        camera: canvasCoreRef.current.document().camera,
        changed: false,
        clearSelectionOnClick: false,
      };
      setContextMenu(null);
      setConnectionNodePicker(null);
      setDraggingNodeIds(new Set());
      setQuickToolbarNodeId(null);
      setCursorTask("panning");
      setPanActive(true);
    };
    const moveMiddlePan = (event: MouseEvent) => {
      const pointerId = middleButtonPanPointerIdRef.current;
      if (pointerId !== -1 || interactionRef.current?.kind !== "pan") return;
      nativeMouseInteractionRef.current.moveInteraction({
        pointerId,
        clientX: event.clientX,
        clientY: event.clientY,
      });
    };
    const finishMiddlePan = (event: MouseEvent) => {
      if (event.button !== 1) return;
      const pointerId = middleButtonPanPointerIdRef.current;
      if (pointerId === null) return;
      nativeMouseInteractionRef.current.finishInteraction({
        pointerId,
        clientX: event.clientX,
        clientY: event.clientY,
      });
    };
    stage.addEventListener("mousedown", beginMiddlePan, true);
    window.addEventListener("mousemove", moveMiddlePan, true);
    window.addEventListener("mouseup", finishMiddlePan, true);
    return () => {
      stage.removeEventListener("mousedown", beginMiddlePan, true);
      window.removeEventListener("mousemove", moveMiddlePan, true);
      window.removeEventListener("mouseup", finishMiddlePan, true);
    };
  }, []);

  useEffect(() => {
    const handleWindowBlur = () => {
      const interaction = interactionRef.current;
      if (interaction?.kind === "marquee" && interaction.frameId !== null)
        window.cancelAnimationFrame(interaction.frameId);
      interactionRef.current = null;
      middleButtonPanPointerIdRef.current = null;
      setNodeGestureActive(false);
      setDraggingNodeIds(new Set());
      setSnapGuides([]);
      setPanActive(false);
      setCursorTask("idle");
      marqueeRef.current?.clear();
      setConnection(null);
      setConnectionNodePicker(null);
      setConnectionTargetId(null);
    };
    window.addEventListener("blur", handleWindowBlur);
    return () => window.removeEventListener("blur", handleWindowBlur);
  }, []);

  useEffect(() => {
    // Drops handled by nested panels stop bubbling before the stage can clear
    // its drag state. Capture the browser-level end events so the cursor never
    // remains in the copy state after a completed or cancelled drag.
    const clearDragCursor = () => {
      setFileDropActive(false);
      setAssetDropGroupId(null);
      setCursorTask("idle");
    };
    window.addEventListener("dragend", clearDragCursor, true);
    window.addEventListener("drop", clearDragCursor, true);
    return () => {
      window.removeEventListener("dragend", clearDragCursor, true);
      window.removeEventListener("drop", clearDragCursor, true);
    };
  }, []);

  const zoomAt = useCallback(
    (clientX: number, clientY: number, factor: number, maxZoom = 3) => {
      const point = stagePoint(clientX, clientY);
      // Disable the related-edge flow animation for the whole zoom gesture
      // (debounced) rather than toggling it every frame, which would flicker.
      setZoomBusy(true);
      if (zoomBusyTimerRef.current !== null)
        window.clearTimeout(zoomBusyTimerRef.current);
      zoomBusyTimerRef.current = window.setTimeout(
        () => setZoomBusy(false),
        180,
      );
      // Wheel events can arrive faster than React can commit a render. Build
      // on the latest effective camera (including an update waiting for the
      // next frame) instead of a stale render closure, then commit once per
      // animation frame.
      const currentCamera = pendingZoomCameraRef.current || canvasCoreRef.current.document().camera;
      const minZoom = currentCamera.zoom < CANVAS_MIN_INTERACTIVE_ZOOM
        ? CANVAS_MIN_FIT_ZOOM
        : CANVAS_MIN_INTERACTIVE_ZOOM;
      pendingZoomCameraRef.current = canvasZoomCameraAtPoint(
        point,
        currentCamera,
        factor,
        minZoom,
        maxZoom,
      );
      if (zoomFrameRef.current !== null) return;
      zoomFrameRef.current = window.requestAnimationFrame(() => {
        zoomFrameRef.current = null;
        const nextCamera = pendingZoomCameraRef.current;
        pendingZoomCameraRef.current = null;
        if (!nextCamera || !mountedRef.current) return;
        updateDoc((value) => ({ ...value, camera: nextCamera }));
      });
    },
    [stagePoint, updateDoc],
  );
  useEffect(() => {
    if (!ready) return;
    const stage = stageRef.current;
    if (!stage) return;
    const unbindPinchZoom = bindCanvasPinchZoom(stage.ownerDocument, zoomAt);
    const handlePanWheel = (event: WheelEvent) => {
      const overMediaViewer =
        event.target instanceof Element &&
        Boolean(event.target.closest(".media-viewer-stage"));
      if (overMediaViewer || event.ctrlKey || event.metaKey) return;
      if (isCanvasWheelIsolatedTargetWithOptions(event.target, true)) return;
      handleCanvasTrackpadPanWheel(
        event,
        (deltaX, deltaY) => {
          updateDoc((value) => ({
            ...value,
            camera: panCanvasCameraByWheel(value.camera, deltaX, deltaY),
          }));
        },
        (clientX, clientY, factor) => zoomAt(clientX, clientY, factor),
      );
    };
    stage.addEventListener("wheel", handlePanWheel, {
      capture: true,
      passive: false,
    });
    return () => {
      unbindPinchZoom();
      stage.removeEventListener("wheel", handlePanWheel, true);
    };
  }, [ready, updateDoc, zoomAt]);
  useEffect(() => {
    return () => {
      if (zoomFrameRef.current !== null)
        window.cancelAnimationFrame(zoomFrameRef.current);
      zoomFrameRef.current = null;
      pendingZoomCameraRef.current = null;
      if (zoomBusyTimerRef.current !== null)
        window.clearTimeout(zoomBusyTimerRef.current);
      zoomBusyTimerRef.current = null;
    };
  }, []);
  const panToWorld = useCallback(
    (x: number, y: number) => {
      updateDoc((value) => ({
        ...value,
        camera: {
          ...value.camera,
          x: stageSize.width / 2 - x * value.camera.zoom,
          y: stageSize.height / 2 - y * value.camera.zoom,
        },
      }));
    },
    [stageSize.height, stageSize.width, updateDoc],
  );
  const moveMinimapNodes = useCallback(
    (positions: Record<string, Point>, shouldRecordHistory: boolean) => {
      if (shouldRecordHistory) {
        recordHistory();
      }
      updateDoc((value) => ({
        ...value,
        nodes: value.nodes.map((node) =>
          positions[node.id] ? { ...node, ...positions[node.id] } : node,
        ),
      }));
    },
    [recordHistory, updateDoc],
  );
  /* rightInset 是右侧浮层（Agent 面板）占掉的宽度：取景只按它左边那块可见区域算，
     否则「定位节点」和刚落下的结果会有半边藏在面板后面。
     默认值就是面板当前的真实占位，所以适应视图、搜索定位、排列这些入口都不用逐个传。 */
  const fitView = useCallback(
    (ids?: string[], rightInset = canvasRightOverlayInset(stageRef.current)) => {
      const targets = ids?.length
        ? ids
        : canvasCoreRef.current.document().nodes.map((node) => node.id);
      const rect = stageRef.current?.getBoundingClientRect();
      const width = rect?.width || 1200;
      const height = rect?.height || 760;
      const bounds = targets.map((id) => entityBounds(canvasCoreRef.current.document(), id));
      const camera = canvasFitCamera(bounds, { width, height }, rightInset);
      updateDoc((value) => ({
        ...value,
        camera,
      }));
    },
    [updateDoc],
  );

  const arrangeCanvasAction = useCallback((modeOverride?: CanvasArrangeMode) => {
    const selected = selectedIds.size ? [...selectedIds] : undefined;
    const activeGroup = selectedGroupId
      ? groupById(canvasCoreRef.current.document(), selectedGroupId)
      : undefined;
    const mode = activeGroup ? modeOverride || arrangeMode : undefined;
    const stageRect = stageRef.current?.getBoundingClientRect();
    const aspectRatio =
      stageRect && stageRect.height > 0 ? stageRect.width / stageRect.height : 1.6;
    const result = activeGroup
      ? arrangeCanvasGroup(canvasCoreRef.current.document(), activeGroup.id, mode)
      : arrangeCanvas(canvasCoreRef.current.document(), selected, undefined, { aspectRatio });
    if (result.changed) {
      recordHistory();
      setDoc(result.document);
      addLog(
        activeGroup
          ? `已整理组内的 ${result.arrangedIds.length} 个卡片`
          : selected
          ? `已整理选中的 ${result.arrangedIds.length} 个节点`
          : `已整理全部 ${result.arrangedIds.length} 个节点`,
      );
      notify(
        activeGroup
          ? `已整理组内的 ${result.arrangedIds.length} 个卡片`
          : selected
          ? `已整理选中的 ${result.arrangedIds.length} 个节点`
          : `已整理全部 ${result.arrangedIds.length} 个节点`,
      );
    } else {
      notify(
        activeGroup
          ? "组内卡片无需重新整理"
          : selected
            ? "选中节点无需重新整理"
            : "画布无需重新整理",
      );
    }
    // Group arrangement is an in-place operation: preserve the user's current
    // camera so a small local cleanup never jumps or zooms the whole canvas.
    if (!activeGroup) fitView(result.arrangedIds);
  }, [addLog, arrangeMode, fitView, notify, selectedGroupId, selectedIds, setDoc]);

  const chooseGroupArrangeMode = useCallback((mode: CanvasArrangeMode) => {
    chooseArrangeMode(mode);
    setArrangeGroupMenuOpen(false);
    arrangeCanvasAction(mode);
  }, [arrangeCanvasAction, chooseArrangeMode]);

  const reorderSelection = useCallback(
    (action: CanvasNodeLayerAction, nodeIds?: string[]) => {
      const ids = nodeIds?.length
        ? nodeIds
        : selectedIds.size
          ? [...selectedIds]
          : [];
      if (!ids.length) return;
      const current = canvasCoreRef.current.document();
      const entityIds = [
        ...new Set(
          ids.map((id) =>
            groupById(current, id)?.id ||
            groupForNode(current, id)?.id ||
            id,
          ),
        ),
      ];
      const labels: Record<CanvasNodeLayerAction, string> = {
        "bring-to-front": "置于顶层",
        "bring-to-back": "置于底层",
        raise: "上移一层",
        lower: "下移一层",
      };
      const next = reorderCanvasEntities(current, entityIds, action);
      if (next === current) {
        const boundary = action === "bring-to-back" || action === "lower" ? "底层" : "顶层";
        notify(`选中的 ${entityIds.length} 个对象已在${boundary}`);
        return;
      }
      commit(() => next);
      const selectedNodeIds = [
        ...new Set(
          entityIds.flatMap((id) => groupById(current, id)?.nodeIds || [id]),
        ),
      ].filter((id) => current.nodes.some((node) => node.id === id));
      setSelectedIds(new Set(selectedNodeIds));
      if (entityIds.length === 1 && groupById(current, entityIds[0])) {
        setSelectedGroupId(entityIds[0]);
      }
      const message = `已将 ${entityIds.length} 个对象${labels[action]}`;
      addLog(message);
      notify(message);
    },
    [addLog, commit, notify, selectedIds],
  );

  const alignSelection = useCallback(
    (alignment: CanvasAlignment) => {
      if (selectedGroupId || selectedNodes.length < 2) return;
      const option = CANVAS_ALIGNMENT_OPTIONS.find((item) => item.value === alignment);
      const result = alignCanvasNodes(
        canvasCoreRef.current.document(),
        [...selectedIds],
        alignment,
      );
      const label = option?.label || "对齐";
      if (!result.changed) {
        notify("已对齐");
        return;
      }
      commit(() => result.document);
      addLog(`已将 ${result.alignedIds.length} 个节点${label}`);
      notify(`已将 ${result.alignedIds.length} 个节点${label}`);
    },
    [addLog, commit, notify, selectedGroupId, selectedIds, selectedNodes.length],
  );

  const distributeSelection = useCallback(
    (direction: CanvasDistribution) => {
      if (selectedGroupId || selectedNodes.length < 3) return;
      const option = CANVAS_DISTRIBUTION_OPTIONS.find(
        (item) => item.value === direction,
      );
      const result = distributeCanvasNodes(
        canvasCoreRef.current.document(),
        [...selectedIds],
        direction,
      );
      const label = option?.label || "均匀分布";
      if (!result.changed) {
        notify("已均匀分布");
        return;
      }
      commit(() => result.document);
      addLog(`已将 ${result.alignedIds.length} 个节点${label}`);
      notify(`已将 ${result.alignedIds.length} 个节点${label}`);
    },
    [addLog, commit, notify, selectedGroupId, selectedIds, selectedNodes.length],
  );

  const undo = useCallback(() => {
    const previous = canvasCoreRef.current.undo();
    if (!previous) return;
    setHistoryVersion((value) => value + 1);
    setDoc(previous, { preserveHistory: true });
    clearSelection();
  }, [clearSelection, setDoc]);
  const redo = useCallback(() => {
    const next = canvasCoreRef.current.redo();
    if (!next) return;
    setHistoryVersion((value) => value + 1);
    setDoc(next, { preserveHistory: true });
    clearSelection();
  }, [clearSelection, setDoc]);

  const addNode = useCallback(
    (
      kind: CanvasNodeCreationKind,
      position?: Point,
    ) => {
      if (kind === "angle") {
        const seed = position || screenToWorld(stageSize.width / 2, stageSize.height / 2);
        const draft = createAngleNode(seed);
        const point = position ? seed : openNodePosition(seed, draft);
        const node = { ...draft, x: point.x, y: point.y };
        const source = selectedSingle && isCanvasReadyImageSource(selectedSingle) ? selectedSingle : undefined;
        const connected = source
          ? connectCanvasNodesInDocument(
              { ...canvasCoreRef.current.document(), nodes: [...canvasCoreRef.current.document().nodes, node] },
              source.id,
              node.id,
              "right",
              "left",
              runtime,
            )
          : { ok: true, document: { ...canvasCoreRef.current.document(), nodes: [...canvasCoreRef.current.document().nodes, node] } };
        if (!connected.ok) {
          notify(connected.reason || "无法创建角度控制节点。", "error");
          return;
        }
        commit(() => connected.document);
        setSelectedIds(new Set([node.id]));
        setSelectedGroupId(null);
        setAngleNodeId(node.id);
        setContextMenu(null);
        notify(source ? "已添加并连接角度控制节点" : "已添加角度控制节点，请连接一张已完成图片");
        return;
      }
      if (kind === "upscale") {
        const seed = position || screenToWorld(stageSize.width / 2, stageSize.height / 2);
        const draft = createUpscaleNode(seed);
        const point = position ? seed : openNodePosition(seed, draft);
        const node = { ...draft, x: point.x, y: point.y };
        const source = selectedSingle && isCanvasReadyImageSource(selectedSingle) ? selectedSingle : undefined;
        const connected = source ? addEdge({ ...canvasCoreRef.current.document(), nodes: [...canvasCoreRef.current.document().nodes, node] }, source.id, node.id, "right", "left", "manual", "upscale-image") : { ...canvasCoreRef.current.document(), nodes: [...canvasCoreRef.current.document().nodes, node] };
        commit(() => connected);
        setSelectedIds(new Set([node.id]));
        setSelectedGroupId(null);
        setExpandedEditorId(node.id);
        setContextMenu(null);
        notify("已添加超分节点");
        return;
      }
      const mediaKind =
        kind === "audio" ? "audio" : kind === "threeD" ? "3d" : kind === "workflowVideo" || kind === "video" ? "video" : "image";
      const seed =
        position || screenToWorld(stageSize.width / 2, stageSize.height / 2);
      const draft =
        kind === "videoEditor"
          ? createVideoEditorNode(seed)
          : kind === "text"
          ? createPrompt(seed)
              : kind === "threeD"
                ? createEmptyMedia("3d", seed)
              : kind === "workflowImage"
            ? createGenerator("image", seed, defaultCanvasGenerationParams("image", runtime))
            : kind === "workflowVideo"
              ? createGenerator("video", seed, defaultCanvasGenerationParams("video", runtime))
              : createEmptyMedia(
                  mediaKind,
                  seed,
                  mediaKind === "image" || mediaKind === "video" ? defaultCanvasGenerationParams(mediaKind, runtime) : undefined,
                );
      const point = position ? seed : openNodePosition(seed, draft);
      const node = { ...draft, x: point.x, y: point.y };
      commit((value) => ({ ...value, nodes: [...value.nodes, node] }));
      setSelectedIds(new Set([node.id]));
      setSelectedGroupId(null);
      if (kind === "text") setMode("text");
      else if (mediaKind !== "audio" && mediaKind !== "3d" && kind !== "videoEditor") setMode(mediaKind as CanvasGenerationMode);
      if (mediaKind === "audio" || mediaKind === "3d") setExpandedEditorId(node.id);
      setContextMenu(null);
      notify(
        `已添加${kind === "videoEditor" ? "视频编辑" : kind === "text" ? "Agent" : kind === "threeD" ? "三维模型" : kind === "workflowVideo" ? "视频变体生成器" : kind === "workflowImage" ? "图片变体生成器" : mediaKind === "video" ? "视频" : mediaKind === "audio" ? "音频" : "图片"}节点`,
      );
    },
    [
      commit,
      notify,
      openNodePosition,
      runtime,
      screenToWorld,
      stageSize.height,
      stageSize.width,
      selectedSingle,
    ],
  );
  const connectNewNode = useCallback(
    (kind: CanvasNodeCreationKind, picker: CanvasConnectionNodePicker) => {
      if (
        !nodeById(canvasCoreRef.current.document(), picker.sourceId) &&
        !groupById(canvasCoreRef.current.document(), picker.sourceId)
      ) {
        setConnectionNodePicker(null);
        return notify("源节点已不存在，请重新发起连线。", "error");
      }
      if (kind === "upscale" && groupById(canvasCoreRef.current.document(), picker.sourceId)) {
        setConnectionNodePicker(null);
        return notify("对象组不能作为超分输入，请连接单张图片", "error");
      }
      if (kind === "angle" && groupById(canvasCoreRef.current.document(), picker.sourceId)) {
        setConnectionNodePicker(null);
        return notify("对象组不能作为角度控制输入，请连接单张图片", "error");
      }
      const sourceNode = nodeById(canvasCoreRef.current.document(), picker.sourceId);
      if (
        kind === "upscale" &&
        !isCanvasReadyImageSource(sourceNode)
      ) {
        setConnectionNodePicker(null);
        return notify("超分节点只接受一张已完成的图片", "error");
      }
      if (kind === "angle" && !isCanvasReadyImageSource(sourceNode)) {
        setConnectionNodePicker(null);
        return notify("角度控制节点只接受一张已完成的图片", "error");
      }
      const mediaKind =
        kind === "audio" ? "audio" : kind === "threeD" ? "3d" : kind === "workflowVideo" || kind === "video" ? "video" : "image";
      const draft =
        kind === "videoEditor"
          ? createVideoEditorNode(picker.world)
          : kind === "upscale"
          ? createUpscaleNode(picker.world)
          : kind === "angle"
          ? createAngleNode(picker.world)
          : kind === "text"
          ? createPrompt(picker.world)
            : kind === "threeD"
              ? createEmptyMedia("3d", picker.world)
            : kind === "workflowImage"
            ? createGenerator("image", picker.world, defaultCanvasGenerationParams("image", runtime))
            : kind === "workflowVideo"
              ? createGenerator("video", picker.world, defaultCanvasGenerationParams("video", runtime))
              : createEmptyMedia(
                  mediaKind,
                  picker.world,
                  mediaKind === "image" || mediaKind === "video" ? defaultCanvasGenerationParams(mediaKind, runtime) : undefined,
                );
      const size = nodeSize(draft);
      const seed = {
        x: picker.world.x - size.w / 2,
        y: picker.world.y - size.h / 2,
      };
      const point = openNodePosition(seed, draft);
      const node = { ...draft, x: point.x, y: point.y };
      const targetPort = picker.sourcePort === "right" ? "left" : "right";
      const connected = connectCanvasNodesInDocument(
        { ...canvasCoreRef.current.document(), nodes: [...canvasCoreRef.current.document().nodes, node] },
        picker.sourceId,
        node.id,
        picker.sourcePort,
        targetPort,
        runtime,
      );
      if (!connected.ok) {
        setConnectionNodePicker(null);
        return notify(connected.reason || "连接新节点失败。", "error");
      }
      commit(() => connected.document);
      setConnectionNodePicker(null);
      setSelectedIds(new Set([node.id]));
      setSelectedGroupId(null);
      if (kind === "text") setMode("text");
      else if (mediaKind !== "audio" && mediaKind !== "3d" && kind !== "videoEditor") setMode(mediaKind as CanvasGenerationMode);
      if (mediaKind === "audio" || mediaKind === "3d") setExpandedEditorId(node.id);
      if (kind === "upscale") setExpandedEditorId(node.id);
      if (kind === "angle") setAngleNodeId(node.id);
      notify(
        `已添加并连接${kind === "videoEditor" ? "视频编辑" : kind === "angle" ? "角度控制" : kind === "text" ? "Agent" : kind === "threeD" ? "三维模型" : kind === "workflowVideo" ? "视频变体生成器" : kind === "workflowImage" ? "图片变体生成器" : mediaKind === "video" ? "视频" : mediaKind === "audio" ? "音频" : "图片"}节点`,
      );
    },
    [commit, notify, openNodePosition, runtime],
  );
  const deleteSelection = useCallback(() => {
    if (!selectedIds.size) return;
    const count = selectedIds.size;
    if (cancelDeletedCanvasAngleGenerations(selectedIds, angleAbortControllersRef.current, generationKeysRef.current))
      setGenerationKeys(new Set(generationKeysRef.current));
    commit((value) => removeNodes(value, [...selectedIds]));
    clearSelection();
    notify(`已删除 ${count} 个对象`);
  }, [clearSelection, commit, notify, selectedIds]);
  const deleteEmptyContentNodes = useCallback(() => {
    const ids = canvasCoreRef.current.document().nodes
      .filter(isCanvasEmptyContentNode)
      .map((node) => node.id);
    if (!ids.length) {
      notify("当前没有可清理的空内容节点");
      return;
    }
    if (cancelDeletedCanvasAngleGenerations(ids, angleAbortControllersRef.current, generationKeysRef.current))
      setGenerationKeys(new Set(generationKeysRef.current));
    commit((value) => removeNodes(value, ids));
    clearSelection();
    notify(`已清理 ${ids.length} 个空内容节点`);
  }, [clearSelection, commit, notify]);
  const duplicateSelection = useCallback(() => {
    if (!selectedIds.size) return;
    const copies = duplicateCanvasNodes(
      canvasCoreRef.current.document(),
      [...selectedIds],
      { x: 48, y: 48 },
      true,
      Boolean(selectedGroupId),
    );
    commit((value) => ({
      ...value,
      nodes: [...value.nodes, ...copies.nodes],
      edges: [...value.edges, ...copies.edges],
      groups: [...value.groups, ...copies.groups],
    }));
    setSelectedIds(new Set(copies.ids));
    setSelectedGroupId(
      copies.groupIds.length === 1 ? copies.groupIds[0] : null,
    );
    notify(
      selectedGroupId
        ? `已复制 ${copies.nodes.length} 个对象，并保留组内及边界连线`
        : `已复制 ${copies.nodes.length} 个对象，并保留输入连线`,
    );
  }, [commit, notify, selectedGroupId, selectedIds]);
  const makeGroup = useCallback(() => {
    if (selectedIds.size < 2)
      return notify("请先选择至少 2 个对象再成组。", "error");
    const next = createGroup(canvasCoreRef.current.document(), [...selectedIds]);
    const group = next.groups.at(-1);
    commit(() => next);
    if (group) {
      setSelectedGroupId(group.id);
      setSelectedIds(new Set(group.nodeIds));
    }
    notify("已创建对象组");
  }, [commit, notify, selectedIds]);
  const breakGroup = useCallback(() => {
    // Read the authoritative selection directly so a keydown immediately after
    // a click cannot observe a stale React projection.
    const selection = canvasCoreRef.current.selection();
    const id = canvasGroupShortcutTarget(
      canvasCoreRef.current.document(),
      selection,
    );
    if (!id) {
      notify("请先选中一个对象组再解散。", "error");
      return;
    }
    commit((value) => {
      const group = groupById(value, id);
      if (!group) return value;
      const withoutGroupEdges = value.edges
        .filter((edge) => edge.source === id || edge.target === id)
        .reduce((next, edge) => removeEdge(next, edge.id), value);
      return {
        ...withoutGroupEdges,
        nodes: withoutGroupEdges.nodes.map((node) =>
          group.nodeIds.includes(node.id)
            ? { ...node, groupId: undefined }
            : node,
        ),
        groups: value.groups.filter((item) => item.id !== id),
      };
    });
    clearSelection();
    notify("已解散对象组");
  }, [clearSelection, commit, notify]);
  const removeNodeFromGroup = useCallback(
    (nodeId: string) => {
      const node = nodeById(canvasCoreRef.current.document(), nodeId);
      const group = groupForNode(canvasCoreRef.current.document(), nodeId);
      if (!node || !group) return;
      const next = detachNodesFromGroups(canvasCoreRef.current.document(), [nodeId]);
      if (next === canvasCoreRef.current.document()) return;
      commit(() => next);
      setSelectedGroupId(null);
      setSelectedIds(new Set([nodeId]));
      notify(`已将${nodeLabel(node)}移出${group?.name || "对象组"}`);
    },
    [commit, notify],
  );

  const navigateHome = useCallback(async () => {
    if (!await persistCurrentCanvas(true)) return;
    void router.push("/");
  }, [persistCurrentCanvas, router]);

  const openProject = useCallback(
    async (id: string) => {
      if (id === canvasProjectSessionRef.current.activeId) {
        setProjectMenuOpen(false);
        return;
      }
      if (!readCanvasProjects().some((project) => project.id === id)) return notify("这个画布已被删除，请选择其他画布", "error");
      if (!await persistCurrentCanvas(true)) return;
      const next = canvasProjectSessionRef.current.open(id);
      replaceDoc(next);
      setActiveProjectId(id);
      clearSelection();
      setProjectMenuOpen(false);
      addLog(
        `已打开项目：${projects.find((project) => project.id === id)?.name || "未命名画布"}`,
      );
    },
    [addLog, clearSelection, notify, persistCurrentCanvas, projects, replaceDoc],
  );
  const newProject = useCallback(async () => {
    const session = canvasProjectSessionRef.current;
    const previousId = session.activeId;
    if (!await persistCurrentCanvas(true)) return;
    const id = `canvas_${createClientUuid()}`;
    const project: CanvasProject = {
      id,
      projectId: creativeProjectIdForCanvas(id),
      name: `新画布 ${projects.length + 1}`,
      createdAt: Date.now(),
      updatedAt: Date.now(),
    };
    if (!await createCanvasProject(project, normalizeDocument(null))) return notify(describeCanvasSaveFailure(), "error");
    setProjects(readCanvasProjects());
    if (session.activeId !== previousId) return;
    if (session.hasUnsavedChanges(canvasCoreRef.current.document()) && !await persistCurrentCanvas(true)) return;
    const nextDocument = session.open(project.id);
    setActiveProjectId(project.id);
    replaceDoc(nextDocument);
    clearSelection();
    setProjectMenuOpen(false);
    notify("已新建画布");
  }, [clearSelection, notify, persistCurrentCanvas, projects.length, replaceDoc]);
  const saveProjectName = useCallback(async (projectId: string, projectName: string) => {
    const name = projectName.trim();
    if (!name) return false;
    if (!await renameCanvasProject(projectId, name)) {
      notify("重命名未保存：原画布已被删除或存储写入失败，请检查后重试", "error");
      return false;
    }
    setProjects(readCanvasProjects());
    notify("项目名称已更新");
    return true;
  }, [notify]);
  const saveProjectBrief = useCallback(async (brief: CreativeProjectBrief) => {
    if (!currentProject?.projectId) return false;
    const next = updateCreativeProjectBrief(readCreativeProjects(), currentProject.projectId, brief);
    if (!next || !await saveCreativeProjects(next)) {
      notify("项目创作设定保存失败，请检查本地存储空间", "error");
      return false;
    }
    setCreativeProjects(next);
    emitWorkspaceChange();
    notify("项目创作设定已保存", "ok");
    return true;
  }, [currentProject?.projectId, notify]);
  const setProjectReference = useCallback(async (asset: AssetRecord) => {
    const projectId = currentProject?.projectId;
    if (!projectId) return;
    try {
      const storedProjects = readCreativeProjects();
      const project = storedProjects.find((item) => item.id === projectId);
      if (!project) return notify("找不到当前项目，请重新打开项目", "error");
      const candidateId = projectVisualReferenceAssetId(asset);
      const existingIds = project.referenceAssetIds || [];
      const assetId = existingIds.includes(candidateId)
        ? candidateId
        : await ensureCanvasProjectReferenceAsset(asset);
      if (!existingIds.includes(assetId) && existingIds.length >= MAX_CREATIVE_PROJECT_REFERENCE_ASSETS)
        return notify(`项目最多保存 ${MAX_CREATIVE_PROJECT_REFERENCE_ASSETS} 张默认参考图`, "error");
      const nextIds = existingIds.includes(assetId)
        ? existingIds.filter((id) => id !== assetId)
        : [...existingIds, assetId];
      const next = updateCreativeProjectReferences(storedProjects, projectId, nextIds);
      if (!next || !await saveCreativeProjects(next)) return notify("项目参考保存失败，请检查浏览器数据空间", "error");
      setCreativeProjects(next);
      emitWorkspaceChange();
      notify(existingIds.includes(assetId) ? "已移除项目参考" : "已加入项目默认参考");
    } catch (error) {
      notify(error instanceof Error ? error.message : "项目参考保存失败", "error");
    }
  }, [currentProject?.projectId, notify]);
  const removeProjectReference = useCallback(async (assetId: string) => {
    const projectId = currentProject?.projectId;
    if (!projectId) return;
    const next = updateCreativeProjectReferences(readCreativeProjects(), projectId,
      projectReferenceAssetIds.filter((id) => id !== assetId));
    if (!next || !await saveCreativeProjects(next)) return notify("项目参考移除失败，请重试", "error");
    setCreativeProjects(next);
    emitWorkspaceChange();
    notify("已移除项目参考");
  }, [currentProject?.projectId, notify, projectReferenceAssetIds]);
  const saveProjectVersion = useCallback(async () => {
    if (!currentProject?.projectId || !activeProjectId) return;
    const storedProjects = readCreativeProjects();
    const project = storedProjects.find((item) => item.id === currentProject.projectId);
    const nextIndex = (project?.versions?.length || 0) + 1;
    const now = Date.now();
    const next = appendCreativeProjectVersion(storedProjects, currentProject.projectId, {
      id: `version_${now.toString(36)}_${Math.random().toString(36).slice(2, 8)}`,
      canvasId: activeProjectId,
      label: `V${nextIndex}`,
      createdAt: now,
      ...(project?.versions?.at(-1)?.id ? { parentVersionId: project.versions.at(-1)!.id } : {}),
      brief: project?.brief || null,
      referenceAssetIds: project?.referenceAssetIds || [],
      snapshot: snapshot(canvasCoreRef.current.document()),
    });
    if (!next) return notify("当前项目还没有可保存的版本", "error");
    if (!await saveCreativeProjects(next)) return notify("版本保存失败，请先导出工作流 JSON", "error");
    emitWorkspaceChange();
    const savedProject = next.find((item) => item.id === currentProject.projectId);
    setProjectVersions(savedProject?.versions || []);
    notify(`已保存 ${currentProject.name} 的 ${savedProject?.versions?.at(-1)?.label || `V${nextIndex}`}`);
  }, [activeProjectId, currentProject, notify, projects]);
  const restoreProjectVersion = useCallback(async (versionId: string) => {
    if (!currentProject?.projectId) return;
    const version = creativeProjectVersion(readCreativeProjects(), currentProject.projectId, versionId);
    if (!version) return notify("找不到这个项目版本", "error");
    const currentSnapshot = snapshot(canvasCoreRef.current.document());
    if (!creativeProjectSnapshotsEqual(currentSnapshot, version.snapshot)
      && !window.confirm(`当前画布包含未保存到“${version.label}”的内容，恢复后会替换当前画布。继续恢复吗？`)) return;
    const currentProjects = readCreativeProjects();
    const shouldRestoreBrief = Object.prototype.hasOwnProperty.call(version, "brief");
    const shouldRestoreReferences = Object.prototype.hasOwnProperty.call(version, "referenceAssetIds");
    const projectsWithBrief = shouldRestoreBrief
      ? updateCreativeProjectBrief(currentProjects, currentProject.projectId, version.brief, Date.now())
      : currentProjects;
    const nextProjects = shouldRestoreReferences && projectsWithBrief
      ? updateCreativeProjectReferences(projectsWithBrief, currentProject.projectId, version.referenceAssetIds || [], Date.now())
      : projectsWithBrief;
    if ((shouldRestoreBrief || shouldRestoreReferences) && (!nextProjects || !await saveCreativeProjects(nextProjects))) {
      return notify("项目设定恢复失败，当前画布未改变", "error");
    }
    commit(() => normalizeDocument(version.snapshot));
    if (nextProjects) setCreativeProjects(nextProjects);
    clearSelection();
    setProjectMenuOpen(false);
    notify(`已恢复到 ${version.label}${shouldRestoreBrief || shouldRestoreReferences ? "（含项目设定）" : ""}`);
  }, [clearSelection, commit, currentProject, notify]);
  const deleteProjectVersion = useCallback(async (versionId: string) => {
    if (!currentProject?.projectId) return;
    const version = projectVersions.find((item) => item.id === versionId);
    if (!version) return notify("找不到这个项目版本", "error");
    if (!window.confirm(`删除“${version.label}”？删除后不能恢复。`)) return;
    const next = removeCreativeProjectVersion(
      readCreativeProjects(),
      currentProject.projectId,
      versionId,
    );
    if (!next) return notify("项目版本删除失败，请重试", "error");
    if (!await saveCreativeProjects(next)) return notify("项目版本删除失败，请重试", "error");
    setProjectVersions(next.find((project) => project.id === currentProject.projectId)?.versions || []);
    notify(`已删除 ${version.label}`);
  }, [currentProject?.projectId, notify, projectVersions]);
  const deleteProject = useCallback(
    async (id: string) => {
      if (id === collaborationRef.current.canvasId && collaborationActive.current) return notify("请先结束画布协作", "error");
      const latestProjects = readCanvasProjects();
      if (latestProjects.length <= 1) return notify("至少保留一个画布。", "error");
      const project = latestProjects.find((item) => item.id === id);
      if (!project) return notify("这个画布已被删除", "error");
      if (
        !window.confirm(
          `删除“${project?.name || "这个画布"}”？本地内容会被移除。`,
        )
      )
        return;
      const next = latestProjects.filter((item) => item.id !== id);
      if (!await deleteCanvasProject(id)) return notify(describeCanvasSaveFailure(), "error");
      setProjects(next);
      if (id === activeProjectId) {
        const replacement = next[0];
        replaceDoc(canvasProjectSessionRef.current.open(replacement.id));
        setActiveProjectId(replacement.id);
        clearSelection();
        setProjectMenuOpen(false);
      }
      notify("画布项目已删除");
    },
    [activeProjectId, clearSelection, notify, projects, replaceDoc],
  );

  const exportWorkflow = useCallback(() => {
    const blob = new Blob(
      [
        canvasProjectFromDocument(
          currentProject?.name || "SANMAO 无限画布",
          document,
        ),
      ],
      { type: "application/json" },
    );
    const url = URL.createObjectURL(blob);
    const anchor = window.document.createElement("a");
    anchor.href = url;
    anchor.download = `${currentProject?.name || "SANMAO画布"}.json`;
    anchor.click();
    URL.revokeObjectURL(url);
    addLog("已导出工作流 JSON");
    notify("工作流已导出");
  }, [addLog, currentProject?.name, document, notify]);
  const exportProjectPackage = useCallback(async () => {
    const currentCreativeProject = creativeProjects.find((project) => project.id === currentProject?.projectId);
    const currentBrief = currentCreativeProject?.brief;
    try {
      const packageValue = canvasProjectPackageFromDocument({
        name: currentProject?.name || "SANMAO 无限画布",
        projectId: currentProject?.projectId,
        brief: currentBrief,
        referenceAssetIds: currentCreativeProject?.referenceAssetIds,
        versions: projectVersions.map((version) => ({
          id: version.id,
          canvasId: version.canvasId,
          label: version.label,
          createdAt: version.createdAt,
          ...(version.parentVersionId ? { parentVersionId: version.parentVersionId } : {}),
          ...(Object.prototype.hasOwnProperty.call(version, "brief") ? { brief: version.brief } : {}),
          ...(Object.prototype.hasOwnProperty.call(version, "referenceAssetIds") ? { referenceAssetIds: version.referenceAssetIds } : {}),
          snapshot: version.snapshot,
        })),
        document,
      });
      const images = [] as Array<{ id: string; name: string; dataUrl: string; sourceUrl: string }>;
      let embeddedBytes = 0;
      for (const [index, sourceUrl] of canvasProjectPackageImageUrls(packageValue).entries()) {
        const manifest = packageValue.assets.find((asset) => asset.url === sourceUrl);
        let dataUrl = "";
        try {
          dataUrl = await asDataUrl(sourceUrl);
        } catch {
          if (/^https?:\/\//i.test(sourceUrl)) {
            const archived = await archiveCanvasImages([sourceUrl]);
            const localUrl = archived.get(sourceUrl);
            if (localUrl) dataUrl = await asDataUrl(localUrl);
          }
        }
        if (!/^data:image\/(?:png|jpeg|webp|gif|bmp|avif|svg\+xml);base64,[a-z0-9+/=\s]+$/i.test(dataUrl)) {
          throw new Error(`图片“${manifest?.name || `素材 ${index + 1}`}”无法读取，项目包未导出。请先确认这张图仍可预览。`);
        }
        const imageBytes = canvasProjectPackageImageByteSize(dataUrl);
        if (imageBytes === null || imageBytes <= 0 || imageBytes > CANVAS_PROJECT_PACKAGE_MAX_IMAGE_BYTES) {
          throw new Error(`图片“${manifest?.name || `素材 ${index + 1}`}”超过 100MB 或数据格式无效，项目包未导出。`);
        }
        embeddedBytes += imageBytes;
        if (embeddedBytes > CANVAS_PROJECT_PACKAGE_MAX_EMBEDDED_IMAGE_BYTES) {
          throw new Error("项目图片本体总量超过 256MB，未生成不完整项目包。请先移除不需要交接的图片后重试。");
        }
        images.push({ id: `image-${index + 1}`, name: manifest?.name || `素材 ${index + 1}`, sourceUrl, dataUrl });
      }
      const portablePackage = embedCanvasProjectPackageImages(packageValue, images);
      const content = JSON.stringify(portablePackage, null, 2);
      const blob = new Blob([content], { type: "application/json" });
      if (blob.size > CANVAS_PROJECT_PACKAGE_MAX_FILE_BYTES) {
        throw new Error("项目包生成后超过 384MB，未导出不完整文件。请先移除不需要交接的素材后重试。");
      }
      const url = URL.createObjectURL(blob);
      const anchor = window.document.createElement("a");
      anchor.href = url;
      anchor.download = `${currentProject?.name || "SANMAO项目"}-项目包.json`;
      anchor.click();
      URL.revokeObjectURL(url);
      addLog("已导出便携项目包 JSON");
      notify(`项目包已导出，已打包 ${images.length} 张图片${projectVersions.length ? `及 ${projectVersions.length} 个版本` : ""}`);
      taskResultSoundPlayer.play("success");
    } catch (error) {
      notify(error instanceof Error ? error.message : "项目包导出失败，未生成文件。", "error");
      taskResultSoundPlayer.play("failure");
    }
  }, [addLog, creativeProjects, currentProject?.name, currentProject?.projectId, document, notify, projectVersions]);
  const importWorkflow = useCallback(
    async (file: File) => {
      const projectTask = captureProjectTask();
      const { commit } = projectTask;
      try {
        if (file.size > CANVAS_PROJECT_PACKAGE_MAX_FILE_BYTES)
          throw new Error("项目包超过 384MB，无法安全导入。请确认文件完整并移除不需要的素材后重试。");
        const payload: unknown = JSON.parse(await file.text());
        let projectPackage = parseCanvasProjectPackage(payload);
        if (!projectPackage && payload && typeof payload === "object" && "schema" in payload
          && payload.schema === "sanmao.canvas.project") {
          throw new Error("项目包损坏或图片数据不完整，未导入任何画布内容。请重新从原电脑导出项目包。");
        }
        if (projectPackage) {
          if (!projectPackage.embeddedImages?.length) {
            const sourceUrls = canvasProjectPackageImageUrls(projectPackage);
            const legacyImages: Array<{ id: string; name: string; sourceUrl: string; dataUrl: string }> = [];
            let legacyImageBytes = 0;
            for (const [index, sourceUrl] of sourceUrls.entries()) {
              let dataUrl = sourceUrl;
              if (!/^data:image\//i.test(sourceUrl)) {
                let isCurrentMachineStorage = false;
                try {
                  const parsedUrl = new URL(sourceUrl, window.location.origin);
                  isCurrentMachineStorage = parsedUrl.origin === window.location.origin
                    || ["localhost", "127.0.0.1", "::1", "[::1]"].includes(parsedUrl.hostname.toLowerCase());
                } catch { /* the actionable legacy-package error below explains the missing source */ }
                if (!isCurrentMachineStorage) {
                  throw new Error("这个旧版项目包只保存了图片地址，没有包含图片本体。请在原电脑打开原项目，用新版重新导出后再导入；旧包无法在另一台电脑恢复图片。");
                }
                try {
                  dataUrl = await asDataUrl(sourceUrl);
                } catch {
                  throw new Error(`旧版项目包中的图片 ${index + 1} 在当前电脑也无法读取。请回原电脑重新导出；旧包本身不含图片数据。`);
                }
              }
              const imageBytes = canvasProjectPackageImageByteSize(dataUrl);
              if (!/^data:image\/(?:png|jpeg|webp|gif|bmp|avif|svg\+xml);base64,/i.test(dataUrl)
                || imageBytes === null || imageBytes <= 0 || imageBytes > CANVAS_PROJECT_PACKAGE_MAX_IMAGE_BYTES) {
                throw new Error(`旧版项目包图片 ${index + 1} 数据无效或超过 100MB，未导入画布。`);
              }
              legacyImageBytes += imageBytes;
              if (legacyImageBytes > CANVAS_PROJECT_PACKAGE_MAX_EMBEDDED_IMAGE_BYTES)
                throw new Error("旧版项目包图片总量超过 256MB，未导入画布。");
              const manifest = projectPackage.assets.find((asset) => asset.url === sourceUrl);
              legacyImages.push({ id: `legacy-image-${index + 1}`, name: manifest?.name || `项目图片 ${index + 1}`, sourceUrl, dataUrl });
            }
            if (legacyImages.length) projectPackage = embedCanvasProjectPackageImages(projectPackage, legacyImages);
          }
          if (projectPackage.embeddedImages?.length) {
            const uploads = await uploadCanvasProjectPackageImages(projectPackage.embeddedImages);
            projectPackage = restoreCanvasProjectPackageImages(projectPackage, uploads);
          }
        }
        const next = normalizeDocument(projectPackage?.document || payload);
        if (!await commit(() => next)) return;
        let importedBrief = false;
        if ((projectPackage?.project.brief || projectPackage?.project.referenceAssetIds) && currentProject?.projectId) {
          const currentProjects = readCreativeProjects();
          const withBrief = projectPackage.project.brief
            ? updateCreativeProjectBrief(currentProjects, currentProject.projectId, projectPackage.project.brief)
            : currentProjects;
          const nextProjects = projectPackage.project.referenceAssetIds
            ? updateCreativeProjectReferences(withBrief || currentProjects, currentProject.projectId, projectPackage.project.referenceAssetIds)
            : withBrief;
          if (nextProjects && await saveCreativeProjects(nextProjects)) {
            setCreativeProjects(nextProjects);
            importedBrief = Boolean(projectPackage.project.brief);
          }
        }
        let importedVersions = 0;
        const importProjectId = currentProject?.projectId;
        if (projectPackage?.project.versions?.length && importProjectId) {
          const merged = appendImportedCreativeProjectVersions(
            readCreativeProjects(),
            importProjectId,
            activeProjectId,
            projectPackage.project.versions,
          );
          if (merged && await saveCreativeProjects(merged.projects)) {
            const restoredProjects = readCreativeProjects();
            const saved = restoredProjects.find((project) => project.id === importProjectId);
            setCreativeProjects(restoredProjects);
            setProjectVersions(saved?.versions || []);
            importedVersions = merged.importedCount;
          }
        }
        if (projectTask.isActive()) {
          clearSelection();
          fitView();
        }
        addLog(`已导入工作流：${file.name}`);
        notify(projectPackage
          ? `项目包已导入${importedBrief ? "，项目设定已同步" : ""}${importedVersions ? `，恢复 ${importedVersions} 个版本` : ""}`
          : "工作流已导入");
      } catch (error) {
        notify(
          error instanceof Error ? error.message : "工作流 JSON 无效。",
          "error",
        );
      }
    },
    [activeProjectId, captureProjectTask, addLog, clearSelection, commit, currentProject?.projectId, fitView, notify],
  );

  const handleFiles = useCallback(
    async (files: FileList | File[], position?: Point) => {
      const projectTask = captureProjectTask();
      const { commit, setSelectedIds, setSelectedGroupId } = projectTask;
      const allFiles = [...files];
      const list = allFiles.filter(
        (file) =>
          file.type.startsWith("image/") || file.type.startsWith("video/") || file.type.startsWith("audio/"),
      );
      const textFiles = allFiles.filter(isCanvasTextReferenceFile);
      if (!list.length && !textFiles.length) return notify("请选择图片、视频、音频或文本素材。", "error");
      const rect = stageRef.current?.getBoundingClientRect();
      const center = {
        x: (rect?.left || 0) + (rect?.width || stageSize.width) / 2,
        y: (rect?.top || 0) + (rect?.height || stageSize.height) / 2,
      };
      const base = position || screenToWorld(center.x, center.y);
      const nodes: CanvasNode[] = [];
      let optimizedImageCount = 0;
      for (const [index, file] of list.entries()) {
        try {
          const asset = await uploadCanvasAsset(file);
          if (asset.kind === "image" && asset.optimized) optimizedImageCount += 1;
          const draft = createMedia(
            asset.kind,
            asset.url,
            asset.name,
            {
              x: base.x + (index % 3) * 350,
              y: base.y + Math.floor(index / 3) * 270,
            },
            {
              role: "参考素材",
              mimeType: asset.mime,
              ...defaultMediaParams(asset.kind, runtime),
            },
          );
          const point = position
            ? projectTask.placeNode(
                {
                  x: base.x + (index % 3) * 350,
                  y: base.y + Math.floor(index / 3) * 270,
                },
                draft,
                nodes,
              )
            : draft;
          nodes.push({ ...draft, x: point.x, y: point.y });
          addLog(
            `已导入${asset.kind === "video" ? "视频" : asset.kind === "audio" ? "音频" : "图片"}：${file.name}`,
          );
        } catch (error) {
          notify(
            error instanceof Error ? error.message : "素材上传失败。",
            "error",
          );
        }
      }
      for (const [index, file] of textFiles.entries()) {
        try {
          if (file.size > 2 * 1024 * 1024) throw new Error(`${file.name} 超过 2MB，请先拆分文件`);
          const text = await file.text();
          if (!text.trim()) throw new Error(`${file.name} 没有可读取的文字内容`);
          const draft = createPrompt(
            {
              x: base.x + ((list.length + index) % 3) * 350,
              y: base.y + Math.floor((list.length + index) / 3) * 270,
            },
            text,
          );
          const textNode: CanvasNode = {
            ...draft,
            ...projectTask.placeNode({ x: draft.x, y: draft.y }, draft, nodes),
            data: {
              ...draft.data,
              name: file.name || `文本引用 ${index + 1}`,
              role: "文本引用",
              text,
              params: normalizeCreationSettings("text", null, runtime),
            },
          };
          nodes.push(textNode);
          addLog(`已导入文本引用：${file.name}`);
        } catch (error) {
          notify(error instanceof Error ? error.message : "文本导入失败。", "error");
        }
      }
      if (nodes.length) {
        commit((value) => ({ ...value, nodes: [...value.nodes, ...nodes] }));
        setSelectedIds(new Set(nodes.map((node) => node.id)));
        setSelectedGroupId(null);
        notify(
          optimizedImageCount
            ? `已自动优化 ${optimizedImageCount} 张图片后上传，已导入 ${nodes.length} 个素材`
            : `已导入 ${nodes.length} 个素材`,
        );
      }
    },
    [captureProjectTask,
      addLog,
      commit,
      notify,
      openNodePosition,
      runtime,
      screenToWorld,
      stageSize.height,
      stageSize.width,
    ],
  );

  const copySelection = useCallback(async () => {
    if (!selectedIds.size) return notify("请先选择要复制的节点。", "error");
    const payload = createCanvasClipboardPayload(canvasCoreRef.current.document(), [
      ...selectedIds,
    ]);
    canvasClipboardRef.current = payload;
    try {
      await navigator.clipboard.writeText(JSON.stringify(payload));
    } catch {
      /* 内部剪贴板仍可在当前画布中使用 */
    }
    notify(`已复制 ${payload.nodes.length} 个节点`);
  }, [notify, selectedIds]);

  const pasteCanvasPayload = useCallback(
    (payload: CanvasClipboardPayload, position?: Point) => {
      const source = payload.nodes;
      if (!source.length) return notify("剪贴板中没有可粘贴的节点。", "error");
      const minX = Math.min(...source.map((node) => node.x));
      const minY = Math.min(...source.map((node) => node.y));
      const rect = stageRef.current?.getBoundingClientRect();
      const center = {
        x: (rect?.left || 0) + (rect?.width || stageSize.width) / 2,
        y: (rect?.top || 0) + (rect?.height || stageSize.height) / 2,
      };
      const target = position || screenToWorld(center.x, center.y);
      const idMap = new Map(source.map((node) => [node.id, uid("node")]));
      const groupMap = new Map(
        payload.groups.map((group) => [group.id, uid("group")]),
      );
      let nodes = source.map((node) => {
        const copy = remapCanvasNodeReferences(clone(node), idMap);
        return {
          ...copy,
          id: idMap.get(node.id)!,
          x: node.x + target.x - minX + 48,
          y: node.y + target.y - minY + 48,
          ...(node.groupId && groupMap.has(node.groupId)
            ? { groupId: groupMap.get(node.groupId) }
            : { groupId: undefined }),
        };
      });
      if (position && nodes.length) {
        const maxX = Math.max(...source.map((node) => node.x + nodeSize(node).w));
        const maxY = Math.max(...source.map((node) => node.y + nodeSize(node).h));
        const desiredOrigin = {
          x: target.x - minX + 48,
          y: target.y - minY + 48,
        };
        const probe = {
          ...nodes[0],
          x: desiredOrigin.x,
          y: desiredOrigin.y,
          w: Math.max(1, maxX - minX),
          h: Math.max(1, maxY - minY),
        };
        const placedOrigin = openNodePosition(desiredOrigin, probe);
        const offset = {
          x: placedOrigin.x - desiredOrigin.x,
          y: placedOrigin.y - desiredOrigin.y,
        };
        if (offset.x || offset.y) {
          nodes = nodes.map((node) => ({
            ...node,
            x: node.x + offset.x,
            y: node.y + offset.y,
          }));
        }
      }
      const groups = payload.groups.map((group) => ({
        ...clone(group),
        id: groupMap.get(group.id)!,
        nodeIds: group.nodeIds.map((id) => idMap.get(id)!).filter(Boolean),
      }));
      const nodeIds = new Set(source.map((node) => node.id));
      const edges = payload.edges
        .filter((edge) => nodeIds.has(edge.source) && nodeIds.has(edge.target))
        .map((edge) => ({
          ...clone(edge),
          id: uid("edge"),
          source: idMap.get(edge.source)!,
          target: idMap.get(edge.target)!,
        }));
      commit((value) => ({
        ...value,
        nodes: [...value.nodes, ...nodes],
        edges: [...value.edges, ...edges],
        groups: [...value.groups, ...groups],
      }));
      setSelectedIds(new Set(nodes.map((node) => node.id)));
      setSelectedGroupId(groups.length === 1 ? groups[0].id : null);
      notify(`已粘贴 ${nodes.length} 个节点`);
    },
    [commit, notify, openNodePosition, screenToWorld, stageSize.height, stageSize.width],
  );

  const pasteFromClipboard = useCallback(async (position?: Point) => {
    let clipboardText = "";
    try {
      if (navigator.clipboard?.read) {
        const items = await navigator.clipboard.read();
        for (const item of items) {
          const imageType = item.types.find((type) =>
            type.startsWith("image/"),
          );
          if (imageType) {
            const blob = await item.getType(imageType);
            await handleFiles([
              new File(
                [blob],
                `剪贴板图片.${imageType.split("/")[1] || "png"}`,
                { type: imageType },
              ),
            ], position);
            return;
          }
        }
        const textType = items
          .flatMap((item) => item.types)
          .find((type) => type === "text/plain");
        if (textType) {
          const blob = await items
            .find((item) => item.types.includes(textType))!
            .getType(textType);
          clipboardText = await blob.text();
          const parsed: unknown = JSON.parse(clipboardText);
          if (isCanvasClipboardPayload(parsed))
            return pasteCanvasPayload(parsed, position);
        }
      }
      if (!clipboardText)
        clipboardText = (await navigator.clipboard?.readText()) || "";
      if (clipboardText) {
        const parsed: unknown = JSON.parse(clipboardText);
        if (isCanvasClipboardPayload(parsed)) return pasteCanvasPayload(parsed, position);
      }
      if (canvasClipboardRef.current)
        pasteCanvasPayload(canvasClipboardRef.current, position);
    } catch {
      if (!clipboardText && canvasClipboardRef.current)
        pasteCanvasPayload(canvasClipboardRef.current, position);
      else
        notify(
          clipboardText
            ? "剪贴板内容不是可粘贴的画布节点或图片。"
            : "无法读取剪贴板内容，请检查浏览器权限。",
          "error",
        );
    }
  }, [handleFiles, notify, pasteCanvasPayload]);

  const toggleAssetLibrary = useCallback(() => {
    if (activePanel === "assets") setActivePanel(null);
    else openCanvasPanel("assets");
  }, [activePanel, openCanvasPanel]);

  const setMediaNaturalSize = useCallback(
    (
      nodeId: string,
      width: number,
      height: number,
      durationSeconds?: number,
      sourceUrl?: string,
    ) => {
      pendingMediaNaturalSizesRef.current.push({
        nodeId,
        width,
        height,
        ...(durationSeconds !== undefined ? { durationSeconds } : {}),
        ...(sourceUrl !== undefined ? { sourceUrl } : {}),
      });
      if (mediaNaturalSizeFrameRef.current !== null) return;
      mediaNaturalSizeFrameRef.current = window.requestAnimationFrame(() => {
        mediaNaturalSizeFrameRef.current = null;
        const measurements = pendingMediaNaturalSizesRef.current.splice(0);
        if (!measurements.length) return;
        updateDoc((value) => applyCanvasMediaNaturalSizes(value, measurements));
      });
    },
    [updateDoc],
  );
  useEffect(() => () => {
    if (mediaNaturalSizeFrameRef.current !== null) {
      window.cancelAnimationFrame(mediaNaturalSizeFrameRef.current);
    }
    mediaNaturalSizeFrameRef.current = null;
    pendingMediaNaturalSizesRef.current = [];
  }, []);

  const deckSource = useCallback((request?: CanvasGenerationRequest): CanvasDeckSource => {
    const activeNode = request?.nodeId
      ? nodeById(canvasCoreRef.current.document(), request.nodeId)
      : selectedSingle;
    const promptOverride =
      request?.nodeId && activeNode?.id === request.nodeId
        ? request.userPrompt ?? request.prompt
        : undefined;
    const paramsOverride =
      request?.nodeId && activeNode?.id === request.nodeId
        ? request.params
        : undefined;
    if (activeNode?.type === "media" && activeNode.data.kind === "audio") {
      if (mode === "text") {
        return {
          kind: "text" as const,
          prompt: drafts.text.prompt,
          params: normalizeCreationSettings("text", drafts.text.params, runtime),
          node: null,
          target: null,
        };
      }
      if (mode === "video") {
        return {
          kind: "video" as const,
          prompt: drafts.video.prompt,
          params: copyCanvasGenerationParams(drafts.video.params, "video", runtime),
          node: null,
          target: null,
        };
      }
      return {
        kind: "image" as const,
        prompt: drafts.image.prompt,
        params: copyCanvasGenerationParams(drafts.image.params, "image", runtime),
        node: null,
        target: null,
      };
    }
    if (activeNode?.type === "prompt") {
      return {
        kind: "text" as const,
        // A completed Agent node displays its answer in `text`, but reruns
        // must use the original request so the conversation is reproducible.
        prompt:
          promptOverride ??
          String(activeNode.data.agentPrompt || activeNode.data.text || ""),
        params: normalizeCreationSettings(
          "text",
          paramsOverride?.kind === "text"
            ? paramsOverride
            : activeNode.data.params,
          runtime,
        ),
        node: activeNode,
        target: null as CanvasNode | null,
      };
    }
    if (activeNode?.type === "generator") {
      const prompt = promptOverride ?? String(activeNode.data.prompt || "");
      if (activeNode.data.kind === "video") {
        return {
          kind: "video" as const,
          prompt,
          params: copyCanvasGenerationParams(paramsOverride || activeNode.data.params, "video", runtime),
          node: activeNode,
          target: null,
        };
      }
      return {
        kind: "image" as const,
        prompt,
        params: copyCanvasGenerationParams(paramsOverride || activeNode.data.params, "image", runtime),
        node: activeNode,
        target: null,
      };
    }
    if (activeNode?.type === "media") {
      const prompt = promptOverride ?? String(
        activeNode.data.generation?.userPrompt
          ?? (activeNode.data.generation?.prompt || activeNode.data.prompt || ""),
      );
      const value = paramsOverride || activeNode.data.generation?.params || activeNode.data.params;
      if (activeNode.data.kind === "video") {
        return {
          kind: "video" as const,
          prompt,
          params: copyCanvasGenerationParams(value, "video", runtime),
          node: null,
          target: activeNode,
        };
      }
      return {
        kind: "image" as const,
        prompt,
        params: copyCanvasGenerationParams(value, "image", runtime),
        node: null,
        target: activeNode,
      };
    }
    const kind = mode;
    if (kind === "text") {
      return {
        kind,
        prompt: promptOverride ?? drafts.text.prompt,
        params: normalizeCreationSettings(
          "text",
          paramsOverride?.kind === "text" ? paramsOverride : drafts.text.params,
          runtime,
        ),
        node: null,
        target: null,
      };
    }
    if (kind === "video") {
      return {
        kind,
        prompt: promptOverride ?? drafts.video.prompt,
        params: copyCanvasGenerationParams(paramsOverride || drafts.video.params, "video", runtime),
        node: null,
        target: null,
      };
    }
    return {
      kind,
      prompt: promptOverride ?? drafts.image.prompt,
      params: copyCanvasGenerationParams(paramsOverride || drafts.image.params, "image", runtime),
      node: null,
      target: null,
    };
  }, [drafts, mode, runtime, selectedSingle]);

  const updatePrompt = useCallback(
    (value: string) => {
      if (selectedSingle?.type === "prompt")
        return updateDoc((documentValue) => ({
          ...documentValue,
          nodes: documentValue.nodes.map((node) =>
            node.id === selectedSingle.id
              ? {
                  ...node,
                  data: {
                    ...node.data,
                    text: value,
                    agentPrompt: value,
                    agentResponse: undefined,
                    role: "Agent 输入",
                    status: "idle",
                    statusLabel: undefined,
                  },
                }
              : node,
          ),
        }));
      if (selectedSingle?.type === "generator")
        return updateDoc((documentValue) => ({
          ...documentValue,
          nodes: documentValue.nodes.map((node) =>
            node.id === selectedSingle.id
              ? { ...node, data: { ...node.data, prompt: value } }
              : node,
          ),
        }));
      if (selectedSingle?.type === "media")
        return updateDoc((documentValue) => ({
          ...documentValue,
          nodes: documentValue.nodes.map((node) =>
            node.id === selectedSingle.id
              ? {
                  ...node,
                  data: {
                    ...node.data,
                    prompt: value,
                    ...(node.data.generation
                      ? {
                          generation: {
                            ...node.data.generation,
                            prompt: value,
                            userPrompt: value,
                          },
                        }
                      : {}),
                  },
                }
              : node,
          ),
        }));
      setDrafts((current) => ({
        ...current,
        [mode]: { ...current[mode], prompt: value },
      }));
    },
    [mode, selectedSingle, updateDoc],
  );

  const updateVariantRequirements = useCallback(
    (value: string) => {
      if (selectedSingle?.type !== "generator") return;
      updateDoc((documentValue) => ({
        ...documentValue,
        nodes: documentValue.nodes.map((node) =>
          node.id === selectedSingle.id
            ? {
                ...node,
                data: {
                  ...node.data,
                  variantRequirementsText: value,
                  variantRequirements: normalizeVariantRequirements(value),
                  variantStates: [],
                  variantBatchId: undefined,
                  variantGroupId: undefined,
                },
              }
            : node,
        ),
      }));
    },
    [selectedSingle, updateDoc],
  );

  const createImageBranchFromText = useCallback(
    (anchor: CanvasNode | null, value: string) => {
      if (anchor && anchor.type !== "prompt") return;
      const response = value.trim();
      if (!response) return;
      const imageParams = normalizeCreationSettings("image", null, runtime);
      const origin = anchor
        ? { x: anchor.x + nodeSize(anchor).w + 90, y: anchor.y }
        : screenToWorld(stageSize.width / 2, stageSize.height / 2);
      const imageNode = createEmptyMedia("image", origin, imageParams);
      const nextImageNode: CanvasNode = {
        ...imageNode,
        ...openNodePosition(origin, imageNode),
        data: {
          ...imageNode.data,
          role: "Agent 转图片",
          prompt: response,
          generation: imageNode.data.generation
            ? { ...imageNode.data.generation, prompt: response }
            : imageNode.data.generation,
        },
      };
      commit((current) => {
        const withNode = { ...current, nodes: [...current.nodes, nextImageNode] };
        return anchor
          ? addEdge(withNode, anchor.id, nextImageNode.id, "right", "left", "generated", "context")
          : withNode;
      });
      setEditorDrafts((current) => ({
        ...current,
        [nextImageNode.id]: {
          prompt: response,
          params: imageParams,
          dirty: true,
        },
      }));
      setSelectedIds(new Set([nextImageNode.id]));
      setSelectedGroupId(null);
      setMode("image");
      setExpandedEditorId(nextImageNode.id);
      setTextLightboxNodeId(null);
      notify("已创建图片分支，文本已填入画布编辑器");
    },
    [commit, notify, openNodePosition, runtime, screenToWorld, stageSize],
  );

  const createVideoBranchFromText = useCallback(
    (anchor: CanvasNode | null, value: string) => {
      if (anchor && anchor.type !== "prompt") return;
      const response = value.trim();
      if (!response) return;
      const videoParams = normalizeCreationSettings("video", null, runtime);
      const origin = anchor
        ? { x: anchor.x + nodeSize(anchor).w + 90, y: anchor.y }
        : screenToWorld(stageSize.width / 2, stageSize.height / 2);
      const videoNode = createEmptyMedia("video", origin, videoParams);
      const nextVideoNode: CanvasNode = {
        ...videoNode,
        ...openNodePosition(origin, videoNode),
        data: {
          ...videoNode.data,
          role: "Agent 转视频",
          prompt: response,
          generation: videoNode.data.generation
            ? { ...videoNode.data.generation, prompt: response }
            : videoNode.data.generation,
        },
      };
      commit((current) => {
        const withNode = { ...current, nodes: [...current.nodes, nextVideoNode] };
        return anchor
          ? addEdge(withNode, anchor.id, nextVideoNode.id, "right", "left", "generated", "context")
          : withNode;
      });
      setEditorDrafts((current) => ({
        ...current,
        [nextVideoNode.id]: {
          prompt: response,
          params: videoParams,
          dirty: true,
        },
      }));
      setSelectedIds(new Set([nextVideoNode.id]));
      setSelectedGroupId(null);
      setMode("video");
      setExpandedEditorId(nextVideoNode.id);
      setTextLightboxNodeId(null);
      notify("已创建视频分支，文本已填入画布编辑器");
    },
    [commit, notify, openNodePosition, runtime, screenToWorld, stageSize],
  );

  const useAgentResponseAsImagePrompt = useCallback(
    (node: CanvasNode) => {
      if (node.type !== "prompt") return;
      createImageBranchFromText(
        node,
        String(node.data.agentResponse || node.data.text || ""),
      );
    },
    [createImageBranchFromText],
  );

  const updateParams = useCallback(
    (settings: CreationSettings) => {
      if (selectedSingle?.type === "media" && selectedSingle.data.kind === "audio") {
        notify("音频节点不支持生成参数。", "error");
        return;
      }
      const source = deckSource();
      if (source.node) {
        updateDoc((valueDoc) => ({
          ...valueDoc,
          nodes: valueDoc.nodes.map((node) =>
            node.id === source.node!.id
              ? { ...node, data: { ...node.data, params: clone(settings) } }
              : node,
          ),
        }));
        return;
      }
      if (source.target && settings.kind !== "text") {
        const target = source.target;
        if (target.data.kind === "image" && settings.kind === "image") {
          updateDoc((valueDoc) => ({
            ...valueDoc,
            nodes: valueDoc.nodes.map((node) =>
              node.id === target.id
                ? {
                    ...node,
                    data: {
                      ...node.data,
                      params: clone(settings),
                      ...(node.data.generation
                        ? {
                            generation: {
                              ...node.data.generation,
                              params: clone(settings),
                            },
                          }
                        : {}),
                    },
                  }
                : node,
            ),
          }));
          setMode("image");
          writeSharedCreationSettings(settings);
          return;
        }
        if (
          target.data.kind === "video" &&
          settings.kind === "video" &&
          canvasVideoTargetHasImageReference(canvasCoreRef.current.document(), target)
        ) {
          updateDoc((valueDoc) => ({
            ...valueDoc,
            nodes: valueDoc.nodes.map((node) =>
              node.id === target.id
                ? {
                    ...node,
                    data: {
                      ...node.data,
                      params: clone(settings),
                      ...(node.data.generation
                        ? {
                            generation: {
                              ...node.data.generation,
                              params: clone(settings),
                            },
                          }
                        : {}),
                    },
                  }
                : node,
            ),
          }));
          setMode("video");
          writeSharedCreationSettings(settings);
          return;
        }
        if (target.data.kind === "audio") {
          notify("音频节点只能作为视频参考输入，不能编辑生成参数。", "error");
          return;
        }
        const targetKind = target.data.kind === "video" ? "video" : "image";
        const sourceReferences = targetKind === "image"
          ? canvasImageReferencesForContinuation(canvasCoreRef.current.document(), target.id)
          : incomingReferences(canvasCoreRef.current.document(), target.id);
        const references = sourceReferences
          .map((node) => createCanvasReferenceDraft(node))
          .filter((reference): reference is CanvasReferenceDraft => Boolean(reference));
        const draft = reuseDraftFromNode(
          target,
          references,
          copyCanvasGenerationParams(
            target.data.generation?.params || target.data.params,
            targetKind,
            runtime,
          ),
        );
        if (draft) {
          setReuseDraft((current) => current?.sourceNodeId === target.id
            ? { ...current, params: clone(settings), dirty: true }
            : { ...draft, params: clone(settings), dirty: true });
          setMode(targetKind);
          setDeckCollapsed(false);
        }
        return;
      }
      if (settings.kind === "image")
        setDrafts((current) => ({
          ...current,
          image: { ...current.image, params: settings },
        }));
      else if (settings.kind === "video")
        setDrafts((current) => ({
          ...current,
          video: { ...current.video, params: settings },
        }));
      else
        setDrafts((current) => ({
          ...current,
          text: { ...current.text, params: settings },
        }));
      writeSharedCreationSettings(settings);
    },
    [deckSource, notify, runtime, selectedSingle, updateDoc],
  );

  const pollVideo = useCallback(
    async (nodeId: string, taskId: string, projectId = canvasProjectSessionRef.current.activeId) => {
      const projectTask = captureProjectTask(projectId);
      const { readDocument, updateDoc } = projectTask;
      const pollKey = `${projectId}:${nodeId}:${taskId}`;
      const taskMatches = (document: CanvasDocument) => {
        const node = nodeById(document, nodeId);
        return node && String(node.data.jobId || node.data.generation?.taskId || "") === taskId;
      };
      const locallyTracked = (document: CanvasDocument) => {
        const node = nodeById(document, nodeId);
        return Boolean(taskMatches(document)
          && node
          && !node.data.taskTracking
          && ["queued", "running"].includes(String(node.data.status || "")));
      };
      const clearPoll = () => {
        pollAttemptsRef.current.delete(pollKey);
        pollStartedAtRef.current.delete(pollKey);
      };
      if (!mountedRef.current || !locallyTracked(readDocument())) { clearPoll(); return; }
      // Measure how long snapshots have been unreadable during this observation.
      const startedAt = pollStartedAtRef.current.get(pollKey) ?? Date.now();
      pollStartedAtRef.current.set(pollKey, startedAt);
      const attempts = (pollAttemptsRef.current.get(pollKey) || 0) + 1;
      pollAttemptsRef.current.set(pollKey, attempts);
      try {
        const result = await getCanvasVideoTask(taskId);
        if (!mountedRef.current || !locallyTracked(readDocument())) { clearPoll(); return; }
        const task = result.task;
        pollStartedAtRef.current.set(pollKey, Date.now());
        const progress = canvasVideoTaskProgress(task);
        updateDoc((value) => {
          if (!locallyTracked(value)) return value;
          const targetNode = nodeById(value, nodeId);
          const variantIndex = targetNode?.data.generation?.variantIndex;
          const sourceGeneratorId = targetNode?.data.generation
            ?.sourceGeneratorId;
          let changed = false;
          const nodes = value.nodes.map((node) => {
              if (node.id === nodeId) {
                const nextData = canvasVariantVideoTaskData(node.data, task, Date.now());
                if (nextData === node.data) return node;
                changed = true;
                return {
                  ...node,
                  data: nextData,
                };
              }
              if (
                node.id === sourceGeneratorId &&
                typeof variantIndex === "number"
              ) {
                const currentStates = variantStatesFor(node);
                const currentState = currentStates[variantIndex];
                const nextError = task.error || undefined;
                const variantStatus = canvasVariantVideoTaskStatus(task);
                if (
                  currentState?.status === variantStatus
                  && currentState.progress === progress.progress
                  && currentState.error === nextError
                ) return node;
                const states = currentStates.map((state, index) =>
                  index === variantIndex
                    ? {
                        ...state,
                        status: variantStatus,
                        progress: progress.progress,
                        error: nextError,
                        updatedAt: Date.now(),
                      }
                    : state,
                );
                changed = true;
                return {
                  ...node,
                  data: {
                    ...node.data,
                    variantStates: states,
                    status: canvasVariantBatchStatus(states),
                    statusLabel:
                      canvasVariantBatchStatus(states) === "completed"
                        ? "视频变体生成完成"
                        : canvasVariantBatchStatus(states) === "failed"
                          ? "部分视频变体失败"
                          : "视频变体生成中",
                  },
                };
              }
              return node;
            });
          return changed ? { ...value, nodes } : value;
        });
        if (!progress.terminal) {
          const timer = window.setTimeout(() => {
            pollTimersRef.current.delete(timer);
            void pollVideo(nodeId, taskId, projectId);
          }, 3000);
          pollTimersRef.current.add(timer);
        } else {
          clearPoll();
          addLog(
              progress.status === "completed"
              ? "视频生成完成"
              : `视频任务失败：${task.error || "任务已中断"}`,
          );
        }
      } catch (error) {
        if (!mountedRef.current || !locallyTracked(readDocument())) { clearPoll(); return; }
        if (canvasVideoTaskSnapshotExpired(startedAt)) {
          const staleMinutes = Math.ceil(CANVAS_TASK_STALE_AFTER_MS / 60_000);
          const message = `超过 ${staleMinutes} 分钟未能读取后台视频任务状态；服务商状态待确认`;
          updateDoc((value) => recoverCanvasTask(value, {
            nodeId,
            taskId,
            status: "stalled",
            urls: [],
            error: message,
            imageParams: readSharedCreationSettings("image", runtime),
          }));
          clearPoll();
          addLog(message);
          return;
        }
        if (isMissingCanvasVideoTaskError(error)) {
          updateDoc((value) => retainCanvasVideoTaskAfterMissingSnapshot(value, { nodeId, taskId }));
          const timer = window.setTimeout(() => {
            pollTimersRef.current.delete(timer);
            void pollVideo(nodeId, taskId, projectId);
          }, canvasVideoTaskSnapshotRetryDelayMs(attempts));
          pollTimersRef.current.add(timer);
          return;
        }
        addLog(
          `视频进度查询失败：${error instanceof Error ? error.message : "网络错误"}`,
        );
        const timer = window.setTimeout(() => {
          pollTimersRef.current.delete(timer);
          void pollVideo(nodeId, taskId, projectId);
        }, 5000);
        pollTimersRef.current.add(timer);
      }
    },
    [addLog, captureProjectTask, runtime],
  );

  useEffect(() => {
    if (!ready) return;
    document.nodes.forEach((node) => {
      const taskId = String(
        node.data.jobId || node.data.generation?.taskId || "",
      );
      if (
        node.type === "media" &&
        node.data.kind === "video" &&
        taskId &&
        (node.data.status === "queued" || node.data.status === "running") &&
        !pollAttemptsRef.current.has(`${activeProjectId}:${node.id}:${taskId}`)
      )
        void pollVideo(node.id, taskId);
    });
  }, [activeProjectId, document.nodes, pollVideo, ready]);

  const runVariantBatch = useCallback(
    async (
      generatorId: string,
      retryIndices?: number[],
      mode: "all" | "failed" | "pending" = retryIndices ? "failed" : "all",
    ) => {
      const projectTask = captureProjectTask();
      const { updateDoc, readDocument } = projectTask;
      const generator = nodeById(readDocument(), generatorId);
      if (!generator || generator.type !== "generator") {
        notify("变体生成器已不存在，请重新选择节点。", "error");
        return;
      }
      const kind = generator.data.kind === "video" ? "video" : "image";
      const requirements = variantRequirementsFor(generator);
      const currentStates = variantStatesFor(generator);
      const { requested, initialStates, isRetry, isResume } = prepareCanvasVariantBatch(
        requirements,
        currentStates,
        retryIndices,
        mode,
      );
      if (!requested.length)
        return notify(
          isRetry ? "当前没有可重试的失败变体。" : "请至少填写一条变体要求。",
          isRetry ? "ok" : "error",
        );
      const activeKey = generatorId;
      if (generationKeysRef.current.has(activeKey))
        return notify("这个变体生成器正在处理中，请稍候。", "error");
      generationKeysRef.current.add(activeKey);
      setGenerationKeys(new Set(generationKeysRef.current));

      const batchId =
        (isRetry || isResume) && generator.data.variantBatchId
          ? String(generator.data.variantBatchId)
          : uid("variant-batch");
      updateDoc((value) => ({
        ...value,
        nodes: value.nodes.map((node) =>
          node.id === generatorId
            ? {
                ...node,
                data: {
                  ...node.data,
                  variantBatchId: batchId,
                  variantStates: initialStates,
                  status: "running" as const,
                  processingStartedAt: Date.now(),
                  statusLabel: `正在生成 ${kind === "video" ? "视频" : "图片"}变体`,
                },
              }
            : node,
        ),
      }));

      const sourceParams = copyCanvasGenerationParams(generator.data.params, kind, runtime);
      const resolvedModel = resolveAvailableCreationModel(sourceParams, runtime);
      const effectiveParams = {
        ...sourceParams,
        model: kind === "image"
          ? imageModelIdForRequest(sourceParams as ImageCreationSettings)
          : resolvedModel.model?.id || sourceParams.model,
      } as ImageCreationSettings | VideoCreationSettings;
      const updateVariantState = (
        value: CanvasDocument,
        index: number,
        patch: Partial<CanvasVariantState>,
      ) => {
        const nextNodes = value.nodes.map((node) => {
          if (node.id !== generatorId) return node;
          const result = applyCanvasVariantStatePatch(
            variantStatesFor(node),
            requirements,
            index,
            patch,
          );
          const { states, status } = result;
          return {
            ...node,
            data: {
              ...node.data,
              variantStates: states,
              status,
              statusLabel:
                status === "completed"
                  ? `${kind === "video" ? "视频" : "图片"}变体生成完成`
                  : status === "failed"
                    ? `部分${kind === "video" ? "视频" : "图片"}变体失败`
                    : `${kind === "video" ? "视频" : "图片"}变体生成中`,
            },
          };
        });
        return { ...value, nodes: nextNodes };
      };
      const prepared = prepareCanvasVariantGeneration({
        document: readDocument(),
        generator,
        requirements,
        mentionCandidates,
        ...(kind === "image" ? { imageParams: effectiveParams as ImageCreationSettings } : {}),
      });
      if (prepared.invalidNumbers.length) {
        const invalid = prepared.invalidNumbers.map((number) => `@${number}`);
        const message = `引用编号无效：${invalid.join("、")}`;
        requested.forEach((index) => {
          updateDoc((value) => updateVariantState(value, index, {
            status: "failed",
            error: message,
          }));
        });
        notify(message, "error");
        generationKeysRef.current.delete(activeKey);
        setGenerationKeys(new Set(generationKeysRef.current));
        return;
      }
      const linked = prepared.linkedNodes;
      const refs = prepared.imageReferences;
      const batchName = `${kind === "video" ? "视频" : "图片"}变体批次`;
      const attachBatchGroup = (
        value: CanvasDocument,
        newResultIds: string[],
      ) => {
        const currentGenerator = nodeById(value, generatorId);
        if (!currentGenerator) return value;
        const allResultIds = variantStatesFor(currentGenerator).flatMap(
          (state) => state.resultIds,
        );
        let next = value;
        const existingGroup = currentGenerator.data.variantGroupId
          ? groupById(next, String(currentGenerator.data.variantGroupId))
          : undefined;
        if (existingGroup) next = moveNodesToGroup(next, newResultIds, existingGroup.id);
        else if (allResultIds.length >= 2)
          next = createGroup(next, allResultIds, batchName);
        const createdGroup = nodeById(next, generatorId)?.data.variantGroupId
          ? groupById(next, String(nodeById(next, generatorId)?.data.variantGroupId))
          : next.groups.find((group) =>
              allResultIds.every((id) => group.nodeIds.includes(id)),
            );
        return createdGroup
          ? {
              ...next,
              nodes: next.nodes.map((node) =>
                node.id === generatorId
                  ? {
                      ...node,
                      data: { ...node.data, variantGroupId: createdGroup.id },
                    }
                  : node,
              ),
            }
          : next;
      };
      const promptFor = (index: number) => prepared.prompts[index] || "";
      let nextResultPlacement = readDocument().nodes.filter(
        (node) =>
          node.type === "media" &&
          node.data.generation?.sourceGeneratorId === generatorId,
      ).length;
      const positionFor = () => {
        const placement = nextResultPlacement++;
        const column = placement % 2;
        const row = Math.floor(placement / 2);
        return {
          x: generator.x + nodeSize(generator).w + 110 + column * 380,
          y: generator.y + row * 300,
        };
      };

      const applyVideoTask = (
        value: CanvasDocument,
        targetId: string,
        index: number,
        task: Parameters<typeof canvasVideoTaskProgress>[0],
      ) => {
        let next = {
          ...value,
          nodes: value.nodes.map((node) =>
            node.id === targetId
              ? { ...node, data: canvasVariantVideoTaskData(node.data, task, Date.now()) }
              : node,
          ),
        };
        const progress = canvasVideoTaskProgress(task);
        const variantStatus = canvasVariantVideoTaskStatus(task);
        next = updateVariantState(next, index, {
          status: variantStatus,
          progress: progress.progress,
          ...(task.error ? { error: task.error } : {}),
        });
        return next;
      };

      try {
        if (kind === "image" && linked.some((node) => node.data.kind === "video")) {
          const message = "图片变体生成不能接收视频引用；请移除视频素材或切换到视频变体生成器。";
          requested.forEach((index) => {
            updateDoc((value) => updateVariantState(value, index, {
              status: "failed",
              error: message,
            }));
          });
          addLog(`图片变体生成已阻止：${message}`);
          notify(message, "error");
          return;
        }
        for (const index of requested) {
          if (!mountedRef.current) return;
        const imageRequest = kind === "image" ? prepared.imageRequests?.[index] : undefined;
        if (imageRequest && !imageRequest.ok) {
          updateDoc((value) =>
            updateVariantState(value, index, {
              status: "failed",
              error: imageRequest.message,
            }),
          );
          continue;
        }
        const prompt = imageRequest?.ok ? imageRequest.prompt : promptFor(index);
          if (!prompt.trim()) {
            updateDoc((value) =>
              updateVariantState(value, index, {
                status: "failed",
                error: "共同提示词和变体要求都为空",
              }),
            );
            continue;
          }
          updateDoc((value) =>
            updateVariantState(value, index, {
              status: "running",
              progress: 0,
              error: undefined,
            }),
          );
          try {
            if (kind === "image") {
              const imageParams = imageRequest?.ok
                ? imageRequest.params
                : effectiveParams as ImageCreationSettings;
              const imageReferences = imageRequest?.ok
                ? imageRequest.imageReferences
                : refs;
              const imageLinked = imageRequest?.ok
                ? imageRequest.references
                    .map((reference) => nodeById(readDocument(), reference.nodeId || reference.id))
                    .filter((node): node is CanvasNode => Boolean(node && isCanvasReferenceableNode(node)))
                : linked;
              const intent = await resolveCanvasImageIntentForSubmit({
                requestMode: imageRequest?.ok
                  ? imageRequest.imageOperation
                  : canvasImageRequestOperation(imageParams),
                imageReferenceCount: imageReferences.length,
                hasMask: Boolean(imageParams.mask),
                modelId: imageParams.model,
                models: runtime?.models,
              });
              const taskId = uid("image-task");
              updateDoc((value) => {
                const current = nodeById(value, generatorId);
                const taskIds = variantStatesFor(current || generator)[index]?.taskIds || [];
                return updateVariantState(value, index, {
                  status: "running",
                  progress: 0,
                  error: undefined,
                  taskIds: [...new Set([...taskIds, taskId])],
                });
              });
              const imageRequestPayload = canvasVariantImageRequest({
                taskId,
                prompt,
                params: imageParams,
                references: imageReferences,
              });
              const generationStartedAt = Date.now();
              const result = await runTrackedCanvasImageRequest({
                ...imageRequestPayload,
                imageOperation: intent.operation,
              });
              if (!result.images?.length)
                throw new Error("服务端没有返回图片结果。");
              const generationDurationMs = Math.max(0, Date.now() - generationStartedAt);
              const outputs = result.images.map((image, outputIndex) =>
                createMedia(
                  "image",
                  image.url,
                  `图片变体 ${index + 1}-${outputIndex + 1}`,
                  positionFor(),
                  canvasVariantImageNodeData({
                    taskId,
                    prompt,
                    params: clone(imageParams),
                    ...(image.layerSet ? { layerSet: image.layerSet } : {}),
                    operation: result.operation ?? (
                      result.mode === "generate-fallback"
                        ? "generate"
                        : imageParams.mask
                          ? "edit"
                          : imageReferences.length ? "reference-generate" : "generate"
                    ),
                    linkedIds: imageLinked.map((item) => item.id),
                    sourceGeneratorId: generatorId,
                    variantBatchId: batchId,
                    variantIndex: index,
                    variantInstruction: requirements[index],
                    modelName: result.model?.name,
                    generationStartedAt,
                    now: Date.now(),
                  }),
                ),
              );
              updateDoc((value) => {
                let next = {
                  ...value,
                  nodes: [...value.nodes, ...outputs],
                };
                outputs.forEach((output) => {
                  next = addEdge(
                    next,
                    generatorId,
                    output.id,
                    "right",
                    "left",
                    "generated",
                  );
                });
                next = attachCanvasImageReferenceEdges(
                  next,
                  imageLinked,
                  outputs.map((output) => output.id),
                  () => uid("edge"),
                );
                next = updateVariantState(next, index, {
                  status: "completed",
                  progress: 100,
                  resultIds: outputs.map((output) => output.id),
                  error: undefined,
                });
                return attachBatchGroup(next, outputs.map((output) => output.id));
              });
              void recordCanvasImages(result.images, {
                prompt,
                source: "canvas",
                modelId: imageParams.model,
                modelName: result.model?.name,
                providerName: result.model?.provider,
                aspectRatio: imageParams.aspect,
                outputSize:
                  imageParams.sizeMode === "custom"
                    ? `${imageParams.width}x${imageParams.height}`
                    : imageParams.resolution,
                 outputFormat: imageParams.outputFormat,
                 parentId: generatorId,
                references: createCanvasReferenceRecords(imageLinked),
                  annotations: imageParams.mask?.annotations,
                  mask: canvasHistoryMask(imageParams.mask),
              }).catch(() => addLog("图片变体已生成，但写入历史失败"));
            } else {
              const videoParams = effectiveParams as VideoCreationSettings;
              const videoModelProvider = runtime?.providers.find((item) => item.id === resolvedModel.model?.providerId);
              const videoLimits = getVideoModelLimits(resolvedModel.model || undefined, videoModelProvider);
              const videoInputs = resolveCanvasVideoInputs(
                linked,
                videoParams.inputMode,
                canvasInputRolesForTarget(readDocument(), generatorId),
                { maxReferenceImages: videoLimits.maxReferenceImages, maxReferenceVideos: videoLimits.maxReferenceVideos, maxAudios: videoLimits.maxAudios, supportsAudio: canvasVideoInputCapabilities(videoParams, runtime).supportsAudio },
              );
              const videoInputError = canvasVideoInputError(videoInputs, videoParams.inputMode, videoLimits, videoParams.operation);
              if (videoInputError) throw new Error(videoInputError);
              const generationStartedAt = Date.now();
              const task = await generateCanvasVideo({
                ...canvasVariantVideoRequest({
                  prompt,
                  model: effectiveParams.model,
                  modelRawId: resolvedModel.model?.rawId,
                  videoTransport: videoModelProvider?.videoTransport,
                  params: videoParams,
                  references: videoInputs.referenceImages.map((item) => ({
                    url: String(item.data.url),
                    name: String(item.data.name || "参考图片"),
                  })),
                  referenceVideos: videoInputs.referenceVideos.map((item) => ({
                    url: String(item.data.url),
                    name: String(item.data.name || "参考视频"),
                  })),
                  firstFrame: videoInputs.firstFrame?.data.url ? String(videoInputs.firstFrame.data.url) : undefined,
                  lastFrame: videoInputs.lastFrame?.data.url ? String(videoInputs.lastFrame.data.url) : undefined,
                  referenceVideo: videoInputs.referenceVideo?.data.url ? String(videoInputs.referenceVideo.data.url) : undefined,
                  audios: videoInputs.audios.map((item) => ({
                    url: String(item.data.url),
                    name: String(item.data.name || "参考音频"),
                  })),
                }),
                modelParameters: videoParams.modelParameters,
                projectId: currentProject?.projectId || projectTask.projectId,
                canvasId: projectTask.projectId,
                nodeId: generatorId,
              });
              const targetCreatedAt = Date.now();
              const target = createMedia(
                "video",
                canvasVideoTaskOutputUrl(task),
                `视频变体 ${index + 1}`,
                positionFor(),
                canvasVariantVideoNodeData({
                  task,
                  prompt,
                  params: clone(videoParams),
                  linkedIds: linked.map((item) => item.id),
                  sourceGeneratorId: generatorId,
                  variantBatchId: batchId,
                  variantIndex: index,
                  variantInstruction: requirements[index],
                  generationStartedAt,
                  now: targetCreatedAt,
                }),
              );
              pollAttemptsRef.current.set(task.id, 1);
              const videoPollDeadline = Date.now() + CANVAS_VIDEO_MAX_WAIT_MS;
              updateDoc((value) => {
                let next = {
                  ...value,
                  nodes: [...value.nodes, target],
                };
                next = addEdge(
                  next,
                  generatorId,
                  target.id,
                  "right",
                  "left",
                  "generated",
                );
                const initialProgress = canvasVideoTaskProgress(task);
                next = updateVariantState(next, index, {
                  status: initialProgress.status,
                  progress: initialProgress.progress,
                  resultIds: [target.id],
                  taskIds: [task.id],
                  ...(task.error ? { error: task.error } : {}),
                });
                return attachBatchGroup(next, [target.id]);
              });
              if (!canvasVideoTaskProgress(task).terminal) {
                let finished = task;
                let lastError: unknown;
                for (let attempt = 0; Date.now() < videoPollDeadline; attempt += 1) {
                  try {
                    const latest = await getCanvasVideoTask(task.id);
                    finished = latest.task;
                    updateDoc((value) =>
                      applyVideoTask(value, target.id, index, finished),
                    );
                    if (
                      canvasVideoTaskOutputUrl(finished) ||
                      ["done", "failed", "cancelled", "canceled"].includes(finished.status)
                    )
                      break;
                    lastError = undefined;
                  } catch (error) {
                    lastError = error;
                  }
                  await new Promise((resolve) =>
                    window.setTimeout(resolve, lastError ? 5000 : 3000),
                  );
                }
                pollAttemptsRef.current.delete(task.id);
                const finishedProgress = canvasVideoTaskProgress(finished);
                if (!finishedProgress.terminal) {
                  // A local wait limit is not a provider result. Keep the
                  // node running and let the shared poller reconcile it.
                  void pollVideo(target.id, task.id, projectTask.projectId);
                  addLog(`视频变体仍在后台生成：${task.id}`);
                  writeSharedCreationSettings(videoParams);
                  continue;
                }
                if (finishedProgress.status === "failed")
                  throw new Error(finished.error || "视频变体生成失败");
              } else if (canvasVideoTaskProgress(task).status === "failed") {
                throw new Error(task.error || "视频变体生成失败");
              } else pollAttemptsRef.current.delete(task.id);
              writeSharedCreationSettings(videoParams);
            }
          } catch (error) {
            const message =
              error instanceof Error ? error.message : "变体生成失败";
            if (isCanvasImageWaitStopped(error)) {
              const stopMessage = error.generationPending
                ? "服务商已接收任务，但当前已停止等待；确认任务结果前请勿重复提交，以免重复计费。"
                : "已停止等待图片结果，服务商可能仍在处理；请先核对任务日志再决定是否重试。";
              updateDoc((value) => updateVariantState(value, index, {
                status: "failed",
                error: stopMessage,
              }));
              addLog(`图片变体 ${index + 1} 已停止等待：${error.taskId}`);
              continue;
            }
            if (isCanvasBackgroundTaskError(error)) {
              updateDoc((value) =>
                updateVariantState(value, index, {
                  status: "running",
                  error: undefined,
                }),
              );
              addLog(`${kind === "video" ? "视频" : "图片"}变体 ${index + 1} 已提交，等待服务商结果`);
              continue;
            }
            updateDoc((value) =>
              updateVariantState(value, index, {
                status: "failed",
                error: message,
              }),
            );
            addLog(`${kind === "video" ? "视频" : "图片"}变体 ${index + 1} 失败：${message}`);
        }
      }
        notify(`${kind === "video" ? "视频" : "图片"}变体批量处理完成`);
      } finally {
        generationKeysRef.current.delete(activeKey);
        setGenerationKeys(new Set(generationKeysRef.current));
      }
    },
    [captureProjectTask, addLog, currentProject?.projectId, mentionCandidates, notify, resolveAvailableCreationModel, runTrackedCanvasImageRequest, runtime, updateDoc],
  );

  useEffect(() => {
    if (!ready) return;
    document.nodes.forEach((node) => {
      if (
        node.type !== "generator" ||
        node.data.kind !== "video" ||
        (node.data.status !== "queued" &&
          node.data.status !== "running" &&
          node.data.status !== "failed") ||
        generationKeysRef.current.has(node.id)
      )
        return;
      const states = variantStatesFor(node);
      if (states.some((state) => state.status === "running")) return;
      const nextPendingIndex = states.findIndex(
        (state) => state.status === "pending",
      );
      if (nextPendingIndex >= 0)
        void runVariantBatch(node.id, [nextPendingIndex], "pending");
    });
  }, [document.nodes, ready, runVariantBatch]);

  const openReuseDraft = useCallback(
    (
      source: CanvasNode,
      options?: {
        prompt?: string;
        params?: CanvasGenerationParams;
        operation?: "generate" | "edit" | "extend";
        includeSourceReference?: boolean;
      },
    ) => {
      const isUpscaleResult = source.type === "upscale" && isCanvasReadyImageSource(source);
      if (!isUpscaleResult && (source.type !== "media" || (source.data.kind !== "image" && source.data.kind !== "video") || !source.data.url)) {
        notify("只有已完成的图片或视频节点可以复用参数。", "error");
        return;
      }
      const sourceReferences = isUpscaleResult
        ? []
        : source.data.kind === "image"
          ? canvasImageReferencesForContinuation(canvasCoreRef.current.document(), source.id)
          : incomingReferences(canvasCoreRef.current.document(), source.id);
      const linkedReferences = sourceReferences
        .map((node) => createCanvasReferenceDraft(node))
        .filter((reference): reference is CanvasReferenceDraft => Boolean(reference));
      const draft = reuseDraftFromNode(
        source,
        linkedReferences,
        isUpscaleResult
          ? defaultCanvasGenerationParams("image", runtime)
          : copyCanvasGenerationParams(source.data.generation?.params || source.data.params, source.data.kind === "video" ? "video" : "image", runtime),
      );
      if (!draft) {
        notify("当前节点没有完整的生成参数，无法复用。", "error");
        return;
      }
      const sourceReference = options?.includeSourceReference
        ? createCanvasReferenceDraft(source)
        : null;
      const references = sourceReference
        ? addReferenceDrafts(draft.references, [sourceReference]).references
        : draft.references;
      setReuseDraft({
        ...draft,
        references,
        ...(options?.prompt !== undefined ? { prompt: options.prompt } : {}),
        ...(options?.params ? { params: clone(options.params) } : {}),
        ...(options?.operation ? { operation: options.operation } : {}),
        dirty: Boolean(options),
      });
      setReusePromptBeforeOptimization(null);
      setMode(source.data.kind === "video" ? "video" : "image");
      setExpandedEditorId(source.id);
      setSelectedIds(new Set([source.id]));
      setSelectedGroupId(null);
      setLightbox(null);
      notify(isUpscaleResult ? "已添加超分结果作为参考图" : "已复制完整参数和参考图，可在节点下方生成新分支");
    },
    [notify, runtime],
  );

  const addReuseReferences = useCallback(
    (incoming: CanvasReferenceDraft[]) => {
      setReuseDraft((current) => {
        if (!current) return current;
        const result = addReferenceDrafts(current.references, incoming);
        if (result.rejected.length && current.references.length >= 16)
          notify("参考图最多 16 张。", "error");
        else if (result.rejected.length)
          notify("部分参考图重复或无法添加。", "error");
        return { ...current, references: result.references, dirty: true };
      });
    },
    [notify],
  );

  const addReuseFiles = useCallback(
    async (files: File[]) => {
      if (!reuseDraft || !files.length) return;
      const pending = files.map((file, index) => ({
        id: uid("draft-ref"),
        kind: (isCanvasTextReferenceFile(file) ? "text" : file.type.startsWith("video/") ? "video" : file.type.startsWith("audio/") ? "audio" : "image") as CanvasReferenceDraft["kind"],
        ...(isCanvasTextReferenceFile(file) ? {} : { url: URL.createObjectURL(file) }),
        name: file.name || `参考素材 ${index + 1}`,
        ...(isCanvasTextReferenceFile(file) ? { mimeType: file.type || "text/plain;charset=utf-8" } : {}),
        origin: "upload" as const,
        pending: true,
      }));
      addReuseReferences(pending);
      let optimizedImageCount = 0;
      for (const [index, file] of files.entries()) {
        const draftRef = pending[index];
        try {
          if (isCanvasTextReferenceFile(file)) {
            if (file.size > 2 * 1024 * 1024) throw new Error(`${file.name} 超过 2MB，请先拆分文件`);
            const text = await file.text();
            if (!text.trim()) throw new Error(`${file.name} 没有可读取的文字内容`);
            setReuseDraft((current) => {
              if (!current) return current;
              return {
                ...current,
                references: current.references.map((reference) =>
                  reference.id === draftRef.id
                    ? { ...reference, text, mimeType: file.type || "text/plain;charset=utf-8", pending: false, error: undefined }
                    : reference,
                ),
                dirty: true,
              };
            });
            continue;
          }
          const asset = await uploadCanvasAsset(file);
          if (asset.kind === "image" && asset.optimized) optimizedImageCount += 1;
          setReuseDraft((current) => {
            if (!current) return current;
            return {
              ...current,
              references: current.references.map((reference) =>
                reference.id === draftRef.id
                  ? { ...reference, url: asset.url, name: asset.name, kind: asset.kind, pending: false, error: undefined }
                  : reference,
              ),
              dirty: true,
            };
          });
        } catch (error) {
          setReuseDraft((current) => current ? {
            ...current,
            references: current.references.map((reference) => reference.id === draftRef.id ? { ...reference, pending: false, error: error instanceof Error ? error.message : "上传失败" } : reference),
          } : current);
          notify(error instanceof Error ? error.message : "参考素材上传失败。", "error");
        } finally {
          if (draftRef.url?.startsWith("blob:")) URL.revokeObjectURL(draftRef.url);
        }
      }
      if (optimizedImageCount)
        notify(`已自动优化 ${optimizedImageCount} 张图片后上传`);
    },
    [addReuseReferences, notify, reuseDraft],
  );

  const pasteReuseReference = useCallback(async () => {
    if (!reuseDraft || !navigator.clipboard?.read) {
      notify("当前浏览器不允许读取剪贴板图片，请使用上传或拖入。", "error");
      return;
    }
    try {
      const items = await navigator.clipboard.read();
      for (const item of items) {
        const type = item.types.find((value) => value.startsWith("image/"));
        if (!type) continue;
        const blob = await item.getType(type);
        await addReuseFiles([new File([blob], `粘贴参考图.${type.split("/")[1] || "png"}`, { type })]);
        return;
      }
      notify("剪贴板中没有图片。", "error");
    } catch (error) {
      notify(error instanceof Error ? error.message : "读取剪贴板失败。", "error");
    }
  }, [addReuseFiles, notify, reuseDraft]);

  const removeReuseReference = useCallback((id: string) => {
    setReuseDraft((current) => current ? { ...current, references: removeReferenceDraft(current.references, id), dirty: true } : current);
  }, []);

  const reorderReuseReference = useCallback((from: number, to: number) => {
    setReuseDraft((current) => current ? { ...current, references: reorderReferenceDrafts(current.references, from, to), dirty: true } : current);
  }, []);

  const addCurrentNodeToReuse = useCallback((node: CanvasNode) => {
    const reference = createCanvasReferenceDraft(node);
    if (!reference) return;
    if (reuseDraft?.sourceNodeId === node.id) addReuseReferences([reference]);
    else openReuseDraft(node, { includeSourceReference: true });
    setLightbox(null);
  }, [addReuseReferences, openReuseDraft, reuseDraft]);

  const addReuseReferenceNode = useCallback(
    (nodeId: string) => {
      const node = nodeById(canvasCoreRef.current.document(), nodeId);
      const reference = node ? createCanvasReferenceDraft(node) : null;
      if (reference) addReuseReferences([reference]);
    },
    [addReuseReferences],
  );

  const previewReuseReference = useCallback((reference: CanvasReferenceDraft) => {
    setReusePreview(reference);
  }, []);

  const optimizeReusePrompt = useCallback(async () => {
    if (!reuseDraft?.prompt.trim()) return notify("请输入需要优化的提示词。", "error");
    if (!runtime?.models?.some((model) => model.kind === "chat" && model.enabled !== false && model.published !== false))
      return notify("没有可用的对话模型，请先在主界面模型库启用。", "error");
    if (canvasPromptOptimizing) return;
    setCanvasPromptOptimizing(true);
    try {
      const value = await requestPromptOptimization(
        reuseDraft.prompt,
        [],
        runtime?.settings.agentModelId || undefined,
        "polish_text",
        projectBrief || undefined,
      );
      setReusePromptBeforeOptimization(reuseDraft.prompt);
      setReuseDraft((current) => current ? { ...current, prompt: value, dirty: true } : current);
      notify("已完成 AI 优化，可继续修改；也可以撤销");
    } catch (error) {
      notify(error instanceof Error ? error.message : "AI 优化失败", "error");
    } finally {
      setCanvasPromptOptimizing(false);
    }
  }, [canvasPromptOptimizing, notify, projectBrief, reuseDraft, runtime]);

  const undoReusePromptOptimization = useCallback(() => {
    if (reusePromptBeforeOptimization === null) return;
    setReuseDraft((current) => current ? { ...current, prompt: reusePromptBeforeOptimization, dirty: true } : current);
    setReusePromptBeforeOptimization(null);
    notify("已撤销 AI 优化");
  }, [notify, reusePromptBeforeOptimization]);

  const optimizeDeckPrompt = useCallback(async () => {
    if (reuseDraft) return optimizeReusePrompt();
    if (!activeDeckPrompt.trim()) return notify("请输入需要优化的提示词。", "error");
    if (!runtime?.models?.some((model) => model.kind === "chat" && model.enabled !== false && model.published !== false))
      return notify("没有可用的对话模型，请先在主界面模型库启用。", "error");
    if (canvasPromptOptimizing) return;
    setCanvasPromptOptimizing(true);
    try {
      const value = await requestPromptOptimization(
        activeDeckPrompt,
        [],
        runtime?.settings.agentModelId || undefined,
        "polish_text",
        projectBrief || undefined,
      );
      updatePrompt(value);
      setDeckPromptBeforeOptimization(activeDeckPrompt);
      notify("已完成 AI 优化，可继续修改；也可以撤销");
    } catch (error) {
      notify(error instanceof Error ? error.message : "AI 优化失败", "error");
    } finally {
      setCanvasPromptOptimizing(false);
    }
  }, [activeDeckPrompt, canvasPromptOptimizing, notify, optimizeReusePrompt, projectBrief, reuseDraft, runtime, updatePrompt]);

  const undoDeckPromptOptimization = useCallback(() => {
    if (reuseDraft) return undoReusePromptOptimization();
    if (deckPromptBeforeOptimization === null) return;
    updatePrompt(deckPromptBeforeOptimization);
    setDeckPromptBeforeOptimization(null);
    notify("已撤销 AI 优化");
  }, [deckPromptBeforeOptimization, notify, reuseDraft, undoReusePromptOptimization, updatePrompt]);

  const reverseReusePrompt = useCallback(async () => {
    if (!reuseDraft) return;
    const source = reuseDraft.sourceNodeId ? nodeById(canvasCoreRef.current.document(), reuseDraft.sourceNodeId) : undefined;
    const images = [
      source && source.type === "media" && source.data.url ? { url: String(source.data.url), name: String(source.data.name || "当前图片") } : null,
      ...reuseDraft.references.filter((reference) => reference.kind === "image").map((reference) => ({ url: reference.url, name: reference.name })),
    ].filter((item): item is { url: string; name: string } => Boolean(item));
    if (!images.length) return notify("请先添加图片参考。", "error");
    if (!runtime?.models?.some((model) => model.kind === "chat" && model.enabled !== false && model.published !== false))
      return notify("没有可用的对话模型，请先在主界面模型库启用。", "error");
    try {
      const value = await runReversePrompt(images, runtime.settings.agentModelId || undefined);
      setReuseDraft((current) => current ? { ...current, prompt: value, dirty: true } : current);
      notify("已反推提示词，尚未生成");
    } catch (error) {
      notify(error instanceof Error ? error.message : "反推提示词失败", "error");
    }
  }, [notify, reuseDraft, runtime]);

  const runImageContinuation = useCallback(async (
    draftInput: CanvasReuseDraft,
    options?: Pick<CanvasGenerationRequest, "useCurrentImageAsReference">,
  ) => {
    const projectTask = captureProjectTask();
    const { updateDoc, commit, readDocument, setSelectedIds, setSelectedGroupId, setReuseDraft } = projectTask;
    const draft = cloneReuseDraft(draftInput);
    if (draft.kind !== "image") return;
    const source = draft.sourceNodeId
      ? nodeById(readDocument(), draft.sourceNodeId)
      : undefined;
    if (draft.sourceNodeId && !isCanvasReadyImageSource(source)) {
      return notify("图片续生成需要一个已完成的图片节点。", "error");
    }
    const isOutpaintSource = source?.data.imageOperation?.operation === "outpaint" && !source.data.mask?.url;
    let outpaintSourceRect: ReturnType<typeof canvasOutpaintSourceRect> = null;
    if (isOutpaintSource) {
      const imageOperation = source?.data.imageOperation;
      if (!imageOperation || imageOperation.operation !== "outpaint") {
        return notify("扩图源操作信息缺失，已停止生成以保护原图。", "error");
      }
      try {
        outpaintSourceRect = canvasOutpaintSourceRect(imageOperation);
      } catch (error) {
        return notify(error instanceof Error ? error.message : "扩图原图区域校验失败，已停止生成。", "error");
      }
      if (!outpaintSourceRect) return notify("扩图原图区域信息缺失，已停止生成以保护原图。", "error");
    }
    const useCurrentImageAsReference = isOutpaintSource
      || canvasReuseUsesSourceImage(draft, options?.useCurrentImageAsReference);
    const presetId = draft.presetId;
    const presetName = draft.presetName;
    const userPrompt = visibleImagePresetPrompt(draft.prompt, presetId, customImagePresets);
    // Keep the legacy signature stable for callers that only control reference usage.
    const hasTextReference = draft.references.some(
      (reference) => reference.kind === "text" && Boolean(reference.text?.trim()),
    );
    if (!userPrompt && !hasTextReference && !presetId) return notify("请输入生成提示词。", "error");
    const paramsWithMask = copyCanvasGenerationParams(draft.params, "image", runtime) as ImageCreationSettings;
    const outpaintParams = isOutpaintSource && source?.data.imageOperation
      ? (() => {
          const { mask: _mask, ...withoutMask } = paramsWithMask;
          const aspect = canvasOutpaintAspect(
            source.data.imageOperation.outputWidth,
            source.data.imageOperation.outputHeight,
          );
          return {
            ...withoutMask,
            aspect: "自定义",
            customAspectWidth: aspect.width,
            customAspectHeight: aspect.height,
            sizeMode: "custom" as const,
            width: source.data.imageOperation.outputWidth,
            height: source.data.imageOperation.outputHeight,
          };
        })()
      : paramsWithMask;
    const imageReferenceRequest = prepareCanvasImageReferenceRequest({
      prompt: userPrompt,
      references: draft.references,
      params: outpaintParams,
      imageOperation: isOutpaintSource
        ? "reference-generate"
        : canvasImageRequestOperation(paramsWithMask, { useCurrentImageAsReference }),
    });
    if (!imageReferenceRequest.ok) return notify(imageReferenceRequest.message, "error");
    const selectedReferences = imageReferenceRequest.references;
    const prompt = resolveImagePresetPrompt(imageReferenceRequest.prompt, presetId, customImagePresets);
    const generationPrompt = isOutpaintSource ? canvasOutpaintPrompt(prompt) : prompt;
    if (source?.type === "upscale" && draft.operation === "edit" && (!paramsWithMask.mask || paramsWithMask.mask.url !== source.data.mask?.url)) {
      return notify("局部编辑范围已变化，请重新指定编辑范围。", "error");
    }
    const activeKey = `reuse:${source?.id || draft.kind}`;
    if (generationKeysRef.current.has(activeKey)) {
      return notify("这个图片续生成任务正在处理，请稍候。", "error");
    }

    const referenceParams = useCurrentImageAsReference
      ? imageReferenceRequest.params
      : (() => {
          const { mask: _mask, ...withoutMask } = imageReferenceRequest.params;
          return withoutMask as ImageCreationSettings;
        })();
    const params = isOutpaintSource && source?.data.imageOperation
      ? {
          ...referenceParams,
          count: Math.max(1, Math.min(4, Number(referenceParams.count) || 1)),
        }
      : referenceParams;
    const createdAt = Date.now();
    const taskId = uid("image-task");
    const outputPosition = source
      ? { x: source.x + nodeSize(source).w + 90, y: source.y }
      : screenToWorld(stageSize.width / 2, stageSize.height / 2);
    const sourceRatio = source?.data.nativeWidth && source.data.nativeHeight
      ? source.data.nativeWidth / source.data.nativeHeight
      : undefined;
    const outputSize = smartMediaSize("image", params, sourceRatio);
    const resolvedReferenceIds: string[] = [];
    const referenceKeys = new Set<string>();
    const apiReferences: Array<{ url: string; name: string }> = [];
    const materializedReferences: CanvasNode[] = [];
    const referenceEdges: CanvasEdge[] = [];
    let skippedReferenceCount = 0;
    const outputReservation = {
      ...createMedia("image", "", "图片生成中", outputPosition),
      ...outputSize,
    };

    const addReference = (
      id: string,
      url: string,
      name: string,
    ) => {
      const normalizedUrl = url.trim();
      const key = `${id}:${normalizedUrl}`;
      if (!normalizedUrl || referenceKeys.has(key) || referenceKeys.has(`url:${normalizedUrl}`)) return false;
      referenceKeys.add(key);
      referenceKeys.add(`url:${normalizedUrl}`);
      resolvedReferenceIds.push(id);
      apiReferences.push({ url: normalizedUrl, name: name || "参考图片" });
      if (id !== source?.id) {
        referenceEdges.push({
          id: uid("edge"),
          source: id,
          target: "",
          sourcePort: "right",
          targetPort: "left",
          inputRole: "reference-image",
          order: resolvedReferenceIds.length - 1,
          kind: "reference",
        });
      }
      return true;
    };
    const addTextReference = (id: string) => {
      if (!id || resolvedReferenceIds.includes(id)) return false;
      resolvedReferenceIds.push(id);
      referenceEdges.push({
        id: uid("edge"),
        source: id,
        target: "",
        sourcePort: "right",
        targetPort: "left",
        inputRole: "context",
        order: resolvedReferenceIds.length - 1,
        kind: "reference",
      });
      return true;
    };

    if (useCurrentImageAsReference) {
      if (source) {
        addReference(
          source.id,
          String(source.data.url),
          String(source.data.name || "当前图片"),
        );
      }
    }

    for (const [index, reference] of selectedReferences.entries()) {
      const existing = reference.nodeId
        ? nodeById(readDocument(), reference.nodeId)
        : undefined;
      if (reference.kind === "text") {
        if (existing?.type === "prompt" && String(existing.data.text || existing.data.agentResponse || "").trim()) {
          addTextReference(existing.id);
        } else if (reference.text?.trim()) {
          const materialized = createPrompt(
            { x: outputPosition.x - 430, y: outputPosition.y + index * 300 },
            reference.text,
          );
          const materializedWithMetadata = {
            ...materialized,
            data: {
              ...materialized.data,
              name: reference.name,
              role: "文本引用",
              mimeType: reference.mimeType,
            },
          };
          const placed = {
            ...materializedWithMetadata,
            ...projectTask.placeNode(
              { x: materialized.x, y: materialized.y },
              materializedWithMetadata,
              [...materializedReferences, outputReservation],
            ),
          };
          materializedReferences.push(placed);
          addTextReference(placed.id);
        }
        continue;
      }
      const existingImage = isCanvasReadyImageSource(existing) ? existing : undefined;
      if (existing?.type === "upscale" && !existingImage)
        return notify("参考的超分图片尚未就绪，请等待完成后再生成。", "error");
      const url = existingImage?.data.url || reference.url || "";
      const name = existingImage?.data.name || reference.name;
      const normalizedUrl = url.trim();
      if (normalizedUrl && referenceKeys.has(`url:${normalizedUrl}`)) continue;
      if (resolvedReferenceIds.length >= CANVAS_MAX_REFERENCES) {
        skippedReferenceCount += 1;
        continue;
      }
      const beforeCount = resolvedReferenceIds.length;
      if (existingImage) {
        addReference(existingImage.id, url, name);
      } else if (url.trim()) {
        const materialized = createMedia(
          "image",
          url,
          name,
          { x: outputPosition.x - 430, y: outputPosition.y + index * 300 },
          { role: "续生成参考素材", params: defaultCanvasGenerationParams("image", runtime) },
        );
        const placed = {
          ...materialized,
          ...projectTask.placeNode(
            { x: materialized.x, y: materialized.y },
            materialized,
            [...materializedReferences, outputReservation],
          ),
        };
        if (addReference(placed.id, url, name)) materializedReferences.push(placed);
      }
      if (resolvedReferenceIds.length === beforeCount && !url.trim()) {
        notify("有参考图片地址为空，已跳过该参考。", "error");
      }
    }
    if (skippedReferenceCount)
      notify(`图片参考最多 ${CANVAS_MAX_REFERENCES} 张，已跳过 ${skippedReferenceCount} 张多余参考。`, "error");

    let imageIntent: Awaited<ReturnType<typeof resolveCanvasImageIntentForSubmit>>;
    try {
      imageIntent = await resolveCanvasImageIntentForSubmit({
        requestMode: isOutpaintSource ? "reference-generate" : imageReferenceRequest.imageOperation,
        imageReferenceCount: apiReferences.length,
        hasMask: Boolean(params.mask),
        modelId: params.model,
        models: runtime?.models,
      });
    } catch (error) {
      return notify(error instanceof Error ? error.message : "图片操作预检失败，请检查模型和参考素材。", "error");
    }
    let actualImageOperation = imageIntent.operation;
    const createOutput = (
      url: string,
      name: string,
      position: Point,
      status: "running" | "completed" | "failed",
      durationMs?: number,
      layerSet?: CanvasNode["data"]["layerSet"],
    ) => ({
      ...createMedia("image", url, name, position, {
        role: source ? "图片续生成结果" : "恢复任务生成结果",
        model: params.model,
        ...(layerSet ? { layerSet } : {}),
        ...(params.mask && source ? { maskApplied: true, maskSourceNodeId: source.id } : {}),
        ...(isOutpaintSource && source?.data.imageOperation
          ? {
              imageOperation: {
                ...source.data.imageOperation,
                sourceCanvasUrl: String(source.data.url),
                params: { ...source.data.imageOperation.params, maskedOutpaint: false },
              },
              nativeWidth: source.data.imageOperation.outputWidth,
              nativeHeight: source.data.imageOperation.outputHeight,
            }
          : {}),
        params: clone(params),
        status,
        ...(status === "running" ? { processingStartedAt: createdAt } : {}),
        statusLabel: status === "running" ? source ? "图片续生成中" : "图片生成中" : status === "completed" ? "图片已完成" : "图片生成失败",
        generation: {
          kind: "image",
          prompt: generationPrompt,
          userPrompt,
          params: clone(params),
          ...(presetId ? { presetId } : {}),
          ...(presetName ? { presetName } : {}),
          operation: actualImageOperation,
          referenceIds: [...resolvedReferenceIds],
          ...(source ? { parentNodeId: source.id, reuseSourceNodeId: source.id } : {}),
          taskId,
          createdAt,
          ...(durationMs !== undefined ? { durationMs } : {}),
        },
        referenceOrder: [...resolvedReferenceIds],
      }),
      ...outputSize,
    });

    const pending = createOutput("", "图片生成中", outputPosition, "running");
    const pendingPositioned = {
      ...pending,
      ...projectTask.placeNode(outputPosition, pending, materializedReferences),
    };
    const inputEdges = [
      ...(source ? [{
        id: uid("edge"),
        source: source.id,
        target: pendingPositioned.id,
        sourcePort: "right" as const,
        targetPort: "left" as const,
        kind: "lineage" as const,
      }] : []),
      ...referenceEdges.map((edge) => ({ ...edge, target: pendingPositioned.id })),
    ];
    const initialDocument: CanvasDocument = {
      ...readDocument(),
      nodes: [...readDocument().nodes, ...materializedReferences, pendingPositioned],
      edges: [...readDocument().edges, ...inputEdges],
    };
    generationKeysRef.current.add(activeKey);
    setGenerationKeys(new Set(generationKeysRef.current));
    commit(() => initialDocument);
    setSelectedIds(new Set([pendingPositioned.id]));
    setSelectedGroupId(null);
    if (params.mask) {
      updateDoc((value) => source ? updateCanvasMaskState(value, source.id, {
        status: "running",
        taskId,
        error: undefined,
      }) : value);
    }

    try {
      const generationStartedAt = Date.now();
      let result = await runTrackedCanvasImageRequest({
        taskId,
        imageOperation: imageIntent.operation,
        prompt: generationPrompt,
        ...(presetId ? { presetId } : {}),
        ...(presetName ? { presetName } : {}),
        model: params.model,
        ...imageModelParametersFromSettings(params),
        count: params.count,
        aspect: params.aspect === "自定义"
          ? `${params.customAspectWidth}:${params.customAspectHeight}`
          : params.aspect,
        resolution: params.resolution,
        ...(params.tier ? { tier: params.tier } : {}),
        ...(params.series ? { series: params.series } : {}),
        ...(params.seed ? { seed: params.seed } : {}),
        ...(params.enablePromptExpansion !== undefined ? { enablePromptExpansion: params.enablePromptExpansion } : {}),
        quality: params.quality,
        sizeMode: params.sizeMode,
        ...(params.sizeMode === "custom" ? { width: params.width, height: params.height } : {}),
        outputFormat: params.outputFormat,
        background: params.backgroundMode === "api-transparent"
          ? "transparent"
          : params.backgroundMode === "opaque"
            ? "opaque"
            : undefined,
        ...(params.mask ? { maskUrl: params.mask.url } : {}),
        ...(params.mask?.sourceUrl ? { moveGuideUrl: params.mask.sourceUrl } : {}),
        ...(params.mask?.moveSourceMaskUrl ? { moveSourceMaskUrl: params.mask.moveSourceMaskUrl } : {}),
        references: apiReferences,
      });
      if (!result.images?.length) throw new Error("服务端没有返回图片结果。");
      if (isOutpaintSource && source?.data.imageOperation && outpaintSourceRect) {
        const urls = await finalizeOutpaintUrls(readDocument(), pendingPositioned, result.images.map((image) => image.url));
        result = { ...result, images: result.images.map((image, index) => ({ ...image, url: urls[index] })) };
      }
      actualImageOperation = result.operation ?? (
        result.mode === "generate-fallback"
          ? "generate"
          : imageReferenceRequest.imageOperation === "auto"
            ? apiReferences.length ? "reference-generate" : "generate"
            : imageReferenceRequest.imageOperation
      );
      if (result.warning) notify(result.warning);
      const generationDurationMs = Math.max(0, Date.now() - generationStartedAt);

      const outputs: CanvasNode[] = [];
      result.images.forEach((image, index) => {
        if (index === 0) return;
        const output = createOutput(
          image.url,
          `继续生成图片 ${index + 1}`,
          {
            x: pendingPositioned.x + (index % 2) * 350,
            y: pendingPositioned.y + Math.floor(index / 2) * 280,
          },
          "completed",
          generationDurationMs,
          image.layerSet,
        );
        outputs.push({
          ...output,
          ...projectTask.placeNode(
            { x: output.x, y: output.y },
            output,
            outputs,
          ),
        });
      });
      const firstData = createOutput(result.images[0].url, "继续生成图片 1", pendingPositioned, "completed", generationDurationMs, result.images[0].layerSet).data;
      const extraEdges = outputs.flatMap((output) => [
        ...(source ? [{
          id: uid("edge"),
          source: source.id,
          target: output.id,
          sourcePort: "right" as const,
          targetPort: "left" as const,
          kind: "lineage" as const,
        }] : []),
        ...referenceEdges
          .filter((edge) => edge.source !== source?.id)
          .map((edge) => ({ ...edge, id: uid("edge"), target: output.id })),
      ]);
      updateDoc((value) => {
        const withMask = params.mask && source
          ? updateCanvasMaskState(value, source.id, {
              status: "used",
              taskId,
              error: undefined,
            })
          : value;
        const merged = mergeCanvasTaskImages(withMask, pendingPositioned.id, taskId, [
          { ...pendingPositioned, data: { ...firstData, model: result.model?.name || params.model } }, ...outputs,
        ]);
        const addedIds = new Set(merged.nodes.filter((node) => !value.nodes.some((existing) => existing.id === node.id)).map((node) => node.id));
        return { ...merged, edges: [...merged.edges, ...extraEdges.filter((edge) => addedIds.has(edge.target))] };
      });
      setSelectedIds(new Set([pendingPositioned.id, ...outputs.map((output) => output.id)]));
      writeSharedCreationSettings(params);
      setReuseDraft(null);
      if (source) projectTask.ifActive(() => setEditorDrafts((current) => {
        const next = { ...current };
        delete next[source.id];
        return next;
      }));
      const usedReferenceNodes = resolvedReferenceIds
        .map((id) => nodeById(readDocument(), id) || materializedReferences.find((node) => node.id === id))
        .filter((node): node is CanvasNode => Boolean(node));
      void recordCanvasImages(result.images, {
        prompt,
        ...(presetId ? { presetId } : {}),
        ...(presetName ? { presetName } : {}),
        source: "canvas",
        modelId: params.model,
        modelName: result.model?.name,
        providerName: result.model?.provider,
        aspectRatio: params.aspect,
        outputSize: params.sizeMode === "custom" ? `${params.width}x${params.height}` : params.resolution,
         outputFormat: params.outputFormat,
        ...(source ? { parentId: source.id } : {}),
         references: createCanvasReferenceRecords(usedReferenceNodes),
          annotations: params.mask?.annotations,
          mask: canvasHistoryMask(params.mask),
      }).then(() => setAssetRefresh((value) => value + 1)).catch(() => addLog("图片生成完成，但写入主界面历史失败"));
      notify(isOutpaintSource
        ? `已填充 ${result.images.length} 张扩图，原图主体已保护，边界过渡带由蒙版补全`
        : source ? `已生成 ${result.images.length} 张新图片，原图已保留` : `已生成 ${result.images.length} 张图片`);
      addLog(`${source ? "图片续生成" : "恢复任务生成"}完成：${result.images.length} 张`);
    } catch (error) {
      if (isCanvasImageWaitStopped(error)) {
        updateDoc((value) => ({ ...value, nodes: value.nodes.map((node) => node.id === pendingPositioned.id
          ? { ...node, data: { ...node.data, status: "running" as const, statusLabel: "已停止等待，服务商可能仍在生成" } }
          : node) }));
        notify(error.message);
        addLog("图片请求已停止等待，服务商仍可能完成任务");
        return;
      }
      if (isCanvasBackgroundTaskError(error)) {
        updateDoc((value) => ({ ...value, nodes: value.nodes.map((node) => node.id === pendingPositioned.id ? { ...node, data: { ...node.data, status: "running" as const, statusLabel: "服务商已接收，等待结果" } } : node) }));
        notify("服务商已接收任务，正在生成，请勿重复提交");
        addLog("图片任务仍在服务商处理中");
        return;
      }
      const message = error instanceof Error ? error.message : source ? "图片续生成失败" : "图片生成失败";
      if (params.mask && source) {
        updateDoc((value) =>
          updateCanvasMaskState(value, source.id, {
            status: "failed",
            taskId,
            error: message,
          }),
        );
      }
      updateDoc((value) => ({
        ...value,
        nodes: value.nodes.map((node) => node.id === pendingPositioned.id
          ? { ...node, data: { ...node.data, status: "failed" as const, statusLabel: message } }
          : node),
      }));
      notify(message, "error");
      addLog(`${source ? "图片续生成" : "恢复任务生成"}失败：${message}`);
    } finally {
      generationKeysRef.current.delete(activeKey);
      setGenerationKeys(new Set(generationKeysRef.current));
    }
  }, [captureProjectTask, addLog, commit, customImagePresets, finalizeOutpaintUrls, notify, openNodePosition, runTrackedCanvasImageRequest, runtime, screenToWorld, stageSize.height, stageSize.width, updateDoc]);

  const runVideoContinuation = useCallback(async (draftInput: CanvasReuseDraft) => {
    const projectTask = captureProjectTask();
    const { updateDoc, commit, readDocument, setSelectedIds, setSelectedGroupId, setReuseDraft } = projectTask;
    const draft = cloneReuseDraft(draftInput);
    if (draft.kind !== "video") return;
    const userPrompt = draft.prompt.trim();
    const hasTextReference = draft.references.some(
      (reference) => reference.kind === "text" && Boolean(reference.text?.trim()),
    );
    if (!userPrompt && !hasTextReference) return notify("请输入生成提示词。", "error");
    const naturalReferenceReplacement = replaceNaturalReferenceLabels(userPrompt, draft.references);
    const selection = selectCreativeReferences(naturalReferenceReplacement.value, draft.references);
    if (selection.invalidNumbers.length) {
      return notify(`引用编号无效：${selection.invalidNumbers.map((number) => `@${number}`).join("、")}`, "error");
    }
    const selectedReferenceIds = new Set(selection.references.map((reference) => reference.id));
    const selectedReferences = draft.references.filter((reference) => selectedReferenceIds.has(reference.id));
    if (selectedReferences.some((reference) => reference.pending || reference.error)) {
      return notify("请等待参考图准备完成，或移除失败的参考图。", "error");
    }
    const prompt = appendTextReferenceContext(naturalReferenceReplacement.value, selectedReferences.map((reference) => ({
      id: reference.id,
      kind: reference.kind,
      name: reference.name,
      ...(reference.url ? { url: reference.url } : {}),
      ...(reference.text ? { text: reference.text } : {}),
    })));
    const activeKey = `reuse:${draft.sourceNodeId || draft.kind}`;
    if (generationKeysRef.current.has(activeKey)) return notify("这个复用任务正在生成，请稍候。", "error");
    const source = draft.sourceNodeId ? nodeById(readDocument(), draft.sourceNodeId) : undefined;
    const sourcePosition = source || selectedSingle;
    const outputPosition = sourcePosition
      ? { x: sourcePosition.x + nodeSize(sourcePosition).w + 90, y: sourcePosition.y }
      : screenToWorld(window.innerWidth / 2, window.innerHeight / 2);
    const materializedReferences: CanvasNode[] = [];
    const resolvedReferenceIds: string[] = [];
    for (const [index, reference] of selectedReferences.entries()) {
      const existing = reference.nodeId ? nodeById(readDocument(), reference.nodeId) : undefined;
      if (existing?.type === "media" && existing.data.url) {
        resolvedReferenceIds.push(existing.id);
        continue;
      }
      if (reference.kind === "text" && existing?.type === "prompt" && String(existing.data.text || existing.data.agentResponse || "").trim()) {
        resolvedReferenceIds.push(existing.id);
        continue;
      }
      const position = { x: outputPosition.x - 430, y: outputPosition.y + index * 285 };
      const materialized = reference.kind === "text"
        ? createPrompt(position, reference.text || "")
        : createMedia(
            reference.kind,
            reference.url || "",
            reference.name,
            position,
            { role: "复用参考素材", ...(reference.assetId ? { sourceAssetId: reference.assetId } : {}) },
          );
      const materializedWithMetadata = reference.kind === "text"
        ? { ...materialized, data: { ...materialized.data, name: reference.name, role: "文本引用", mimeType: reference.mimeType } }
        : materialized;
      const placed = { ...materializedWithMetadata, ...projectTask.placeNode(position, materializedWithMetadata) };
      materializedReferences.push(placed);
      resolvedReferenceIds.push(placed.id);
    }
    const referenceByIndex = selectedReferences.map((reference, index) => ({ reference, id: resolvedReferenceIds[index] }));
    const output = createMedia("video", "", "视频任务", outputPosition, {
      role: "视频续生成结果",
      status: "queued",
      processingStartedAt: Date.now(),
      statusLabel: "视频任务提交中",
      generation: {
        kind: "video",
        prompt,
        userPrompt,
        params: clone(draft.params),
        operation: draft.operation,
        referenceIds: resolvedReferenceIds,
        parentNodeId: source?.id,
        reuseSourceNodeId: source?.id,
        createdAt: Date.now(),
      },
      referenceOrder: resolvedReferenceIds,
    });
    const reuseInputMode = (draft.params as VideoCreationSettings).inputMode;
    let imageInputPosition = 0;
    const initialEdges: CanvasEdge[] = referenceByIndex.map(({ id }, index) => {
      const sourceNode = nodeById(readDocument(), id) || materializedReferences.find((node) => node.id === id);
      const inputRole = sourceNode && reuseInputMode
        ? inferCanvasInputRole(sourceNode, output, reuseInputMode, sourceNode.data.kind === "image" ? imageInputPosition : index)
        : sourceNode
          ? inferCanvasInputRole(sourceNode, output, undefined, sourceNode.data.kind === "image" ? imageInputPosition : index)
          : undefined;
      if (sourceNode?.data.kind === "image") imageInputPosition += 1;
      return {
        id: uid("edge"), source: id, target: output.id, sourcePort: "right" as const, targetPort: "left" as const, kind: "manual" as const,
        ...(inputRole ? { inputRole } : {}),
        order: index,
      };
    });
    if (source) initialEdges.push({ id: uid("edge"), source: source.id, target: output.id, sourcePort: "right", targetPort: "left", kind: "lineage" });
    const initialDocument: CanvasDocument = {
      ...readDocument(),
      nodes: [...readDocument().nodes, ...materializedReferences, output],
      edges: [...readDocument().edges, ...initialEdges],
    };
    generationKeysRef.current.add(activeKey);
    setGenerationKeys(new Set(generationKeysRef.current));
    commit(() => initialDocument);
    setSelectedIds(new Set([output.id]));
    setSelectedGroupId(null);
    try {
      const params = draft.params as VideoCreationSettings;
      const resolvedVideoModel = resolveAvailableCreationModel(params, runtime);
      const videoProvider = runtime?.providers.find((item) => item.id === resolvedVideoModel.model?.providerId);
      const videoLimits = getVideoModelLimits(resolvedVideoModel.model || undefined, videoProvider);
      const videoInputs = resolveCanvasVideoInputs(
        referenceByIndex
          .map(({ id }) => nodeById(readDocument(), id) || materializedReferences.find((node) => node.id === id))
          .filter((node): node is CanvasNode => Boolean(node)),
        params.inputMode,
        new Map(initialEdges.map((edge) => [edge.source, edge.inputRole])),
        { maxReferenceImages: videoLimits.maxReferenceImages, maxReferenceVideos: videoLimits.maxReferenceVideos, maxAudios: videoLimits.maxAudios, supportsAudio: canvasVideoInputCapabilities(params, runtime).supportsAudio },
      );
      const videoInputError = canvasVideoInputError(videoInputs, params.inputMode, videoLimits, params.operation);
      if (videoInputError) throw new Error(videoInputError);
      const generationStartedAt = Date.now();
      const task = await generateCanvasVideo({
        prompt,
        projectId: currentProject?.projectId || projectTask.projectId,
        canvasId: projectTask.projectId,
        nodeId: output.id,
        projectBrief,
        model: resolvedVideoModel.model?.id || "auto",
        modelRawId: resolvedVideoModel.model?.rawId,
        videoTransport: videoProvider?.videoTransport,
        operation: params.operation,
        inputMode: params.inputMode,
        duration: params.duration,
        aspect: params.aspect,
        resolution: params.resolution,
        audio: params.audio,
        agnesWidth: params.agnesWidth,
        agnesHeight: params.agnesHeight,
        agnesNumFrames: params.agnesNumFrames,
        agnesFrameRate: params.agnesFrameRate,
        modelParameters: params.modelParameters,
        references: videoInputs.referenceImages.map((reference) => ({ url: String(reference.data.url), name: String(reference.data.name || "参考图片") })),
        referenceVideos: videoInputs.referenceVideos.map((reference) => ({ url: String(reference.data.url), name: String(reference.data.name || "参考视频") })),
        firstFrame: videoInputs.firstFrame?.data.url ? String(videoInputs.firstFrame.data.url) : undefined,
        lastFrame: videoInputs.lastFrame?.data.url ? String(videoInputs.lastFrame.data.url) : undefined,
        referenceVideo: params.operation !== "generate" && source?.data.kind === "video" && source.data.url
          ? String(source.data.url)
          : videoInputs.referenceVideo?.data.url
            ? String(videoInputs.referenceVideo.data.url)
            : undefined,
        audios: videoInputs.audios.map((item) => ({
          url: String(item.data.url),
          name: String(item.data.name || "参考音频"),
        })),
      });
      const taskProgress = canvasVideoTaskProgress(task);
      const generationDurationMs = taskProgress.terminal
        ? Math.max(0, Date.now() - generationStartedAt)
        : undefined;
      updateDoc((value) => ({
        ...value,
        nodes: value.nodes.map((node) => node.id === output.id
          ? {
              ...node,
              data: {
                ...node.data,
                jobId: task.id,
                status: taskProgress.waiting ? "queued" : taskProgress.status,
                progress: taskProgress.progress,
                url: canvasVideoTaskOutputUrl(task) || node.data.url,
                statusLabel: taskProgress.statusLabel,
                generation: {
                  kind: "video",
                  prompt,
                  userPrompt,
                  params: clone(params),
                  operation: draft.operation,
                  referenceIds: resolvedReferenceIds,
                  parentNodeId: source?.id,
                  reuseSourceNodeId: source?.id,
                  taskId: task.id,
                  createdAt: generationStartedAt,
                  ...(generationDurationMs !== undefined ? { durationMs: generationDurationMs } : {}),
                },
              },
            }
          : node),
      }));
      writeSharedCreationSettings(params);
      setReuseDraft(null);
      if (taskProgress.status === "completed") notify("视频新结果已完成");
      else if (taskProgress.status === "failed") throw new Error(task.error || "视频续生成失败");
      else { void pollVideo(output.id, task.id, projectTask.projectId); notify("视频新结果任务已提交"); }
      addLog(`视频续生成任务已提交：${task.id}`);
    } catch (error) {
      const message = error instanceof Error ? error.message : "视频续生成失败";
      if (isCanvasBackgroundTaskError(error)) {
        updateDoc((value) => ({
          ...value,
          nodes: value.nodes.map((node) => node.id === output.id
            ? { ...node, data: { ...node.data, status: "running" as const, statusLabel: "服务商已接收，等待结果" } }
            : node),
        }));
        notify("服务商已接收视频任务，结果会自动写入画布");
        addLog("视频续生成任务仍在服务商处理中");
        return;
      }
      updateDoc((value) => ({
        ...value,
        nodes: value.nodes.map((node) => node.id === output.id
          ? { ...node, data: { ...node.data, status: "failed", statusLabel: message } }
          : node),
      }));
      notify(message, "error");
      addLog(`视频续生成失败：${message}`);
    } finally {
      generationKeysRef.current.delete(activeKey);
      setGenerationKeys(new Set(generationKeysRef.current));
    }
  }, [captureProjectTask, addLog, commit, currentProject?.projectId, notify, openNodePosition, pollVideo, runtime, screenToWorld, selectedSingle, updateDoc]);

  const runReuseGeneration = useCallback(async (
    draftInput: CanvasReuseDraft,
    options?: Pick<CanvasGenerationRequest, "useCurrentImageAsReference" | "presetId" | "presetName" | "userPrompt">,
  ) => {
    const draft = cloneReuseDraft(draftInput);
    const hasPresetSelection = Boolean(
      options && Object.prototype.hasOwnProperty.call(options, "presetId"),
    );
    const requestedDraft = options && (typeof options.userPrompt === "string" || hasPresetSelection)
      ? {
          ...draft,
          ...(typeof options.userPrompt === "string" ? { prompt: options.userPrompt } : {}),
          ...(hasPresetSelection ? { presetId: options.presetId, presetName: options.presetName } : {}),
        }
      : draft;
    if (requestedDraft.kind === "audio") {
      notify("音频节点只能作为视频参考输入，不能复用为生成节点。", "error");
      return;
    }
    if (requestedDraft.kind === "image") {
      await runImageContinuation(requestedDraft, { useCurrentImageAsReference: options?.useCurrentImageAsReference });
      return;
    }
    await runVideoContinuation(requestedDraft);
  }, [notify, runImageContinuation, runVideoContinuation]);

  const runGeneration = useCallback(async (request?: CanvasGenerationRequest) => collaboration.runWithLease(
    request?.nodeId || selectedSingle?.id || "", async () => {
    const projectTask = captureProjectTask();
    const { updateDoc, commit, readDocument, setSelectedIds, setSelectedGroupId } = projectTask;
    const requestedNode = request?.nodeId
      ? nodeById(readDocument(), request.nodeId)
      : selectedSingle;
    if (requestedNode?.type === "upscale" && checkCanvasUpscaleResult(requestedNode.id, projectTask)) return;
    if (requestedNode?.type === "media" && requestedNode.data.kind === "audio") {
      notify("音频节点是独立素材输入，请将它连接到视频节点后生成。", "error");
      return;
    }
    if (!request && reuseDraft) {
      await runReuseGeneration(reuseDraft);
      return;
    }
    if (request?.nodeId && !requestedNode) {
      return notify("当前节点已不存在，请重新选择后再生成。", "error");
    }
    const source = deckSource(request);
    const generationMode = source.kind;
    const selectedMediaTarget = source.target?.type === "media" ? source.target : null;
    if (selectedMediaTarget?.data.url) {
      if (selectedMediaTarget.data.kind === "audio") {
        return notify("音频节点只能作为视频参考输入，不能直接生成新分支。", "error");
      }
      const targetKind = selectedMediaTarget.data.kind === "video" ? "video" : "image";
      const sourceReferences = targetKind === "image"
        ? canvasImageReferencesForContinuation(readDocument(), selectedMediaTarget.id)
        : incomingReferences(readDocument(), selectedMediaTarget.id);
      const references = sourceReferences
        .map((node) => createCanvasReferenceDraft(node))
        .filter((reference): reference is CanvasReferenceDraft => Boolean(reference));
      const draft = reuseDraftFromNode(
        selectedMediaTarget,
        references,
        copyCanvasGenerationParams(
          selectedMediaTarget.data.generation?.params || selectedMediaTarget.data.params,
          targetKind,
          runtime,
        ),
      );
      if (!draft) return notify("当前节点没有完整生成参数，无法创建新分支。", "error");
      const hasRequestedPrompt = typeof request?.userPrompt === "string" || typeof request?.prompt === "string";
      const requestedPrompt = typeof request?.userPrompt === "string"
        ? request.userPrompt
        : request?.prompt;
      const hasRequestedPreset = Boolean(
        request && Object.prototype.hasOwnProperty.call(request, "presetId"),
      );
      await runReuseGeneration(
        request
          ? {
              ...draft,
              ...(hasRequestedPrompt ? { prompt: requestedPrompt || "" } : {}),
              ...(request.params ? { params: clone(request.params) } : {}),
              ...(hasRequestedPreset ? { presetId: request.presetId, presetName: request.presetName } : {}),
              dirty: true,
            }
          : draft,
        request
          ? { useCurrentImageAsReference: request.useCurrentImageAsReference }
          : undefined,
      );
      return;
    }
    const sourceTarget = selectedMediaTarget;
    if (source.node?.type === "generator" && generationMode !== "text")
      return runVariantBatch(source.node.id);
    if (generationMode === "text") {
      const rawPrompt = source.prompt.trim();
      if (!rawPrompt) return notify("请输入要交给 Agent 的内容。", "error");
      const settings =
        source.params.kind === "text"
          ? source.params
          : normalizeCreationSettings("text", null, runtime);
      const resolved = resolveAvailableCreationModel(settings, runtime);
      const activeKey = canvasGenerationKey(source);
      if (generationKeysRef.current.has(activeKey))
        return notify("这个 Agent 节点正在回复。", "error");
      const incoming = source.node
        ? incomingContext(readDocument(), source.node.id)
        : selectedNodes;
      const explicitReferenceNodes = request?.referenceNodeIds
        ? request.referenceNodeIds
          .map((id) => incoming.find((node) => node.id === id))
          .filter((node): node is CanvasNode => Boolean(node) && isCanvasReadyImageSource(node))
        : null;
      if (request?.agentTask === "one_take_video_prompt" && (!explicitReferenceNodes || explicitReferenceNodes.length < 2)) {
        return notify("一镜到底至少需要两张已完成的图片节点。", "error");
      }
      const candidateNodes = mentionCandidates.length ? mentionCandidates : incoming;
      const candidateReferences = candidateNodes
        .filter((node) => node.id !== source.node?.id && isCanvasMentionableNode(node))
        .map((node) => createCanvasReferenceDraft(node))
        .filter((reference): reference is CanvasReferenceDraft => Boolean(reference));
      const naturalReferenceReplacement = replaceNaturalReferenceLabels(rawPrompt, candidateReferences);
      const referenceResolution = resolveCreativeReferenceRoles(naturalReferenceReplacement.value, candidateReferences);
      if (referenceResolution.invalidNumbers.length) {
        return notify(`引用编号无效：${Array.from(new Set(referenceResolution.invalidNumbers)).map((number) => `@${number}`).join("、")}`, "error");
      }
      const selectedReferenceIds = new Set(referenceResolution.references.map((reference) => reference.nodeId || reference.id));
      const layoutOnlyReferenceIds = new Set(referenceResolution.layoutOnlyReferences.map((reference) => reference.nodeId || reference.id));
      const referenceNodes = explicitReferenceNodes
        ? explicitReferenceNodes.filter((node) => !layoutOnlyReferenceIds.has(node.id))
        : referenceResolution.hasMentions
          ? candidateNodes.filter((node) => selectedReferenceIds.has(node.id))
          : incoming.filter(
              (node) => (isCanvasReferenceableNode(node) && (node.data.kind === "image" || node.data.kind === "video"))
                || (node.type === "prompt" && Boolean(String(node.data.text || node.data.agentResponse || "").trim())),
            );
      const prompt = referenceResolution.prompt;
      generationKeysRef.current.add(activeKey);
      setGenerationKeys(new Set(generationKeysRef.current));
      const contextMessages = referenceNodes
        .filter((node) => node.type === "prompt" && node.data.text)
        .map((node) => ({
          role: String(node.data.role || "").includes("回复")
            ? ("assistant" as const)
            : ("user" as const),
          content: String(node.data.text),
        }));
      // Keep the three source kinds distinct all the way to the Agent API.
      // In particular, a video node must never be silently converted to an
      // image reference, while prompt nodes retain their actual text.
      const agentMessages = [
        ...contextMessages,
        { role: "user" as const, content: prompt },
      ];
      const effectiveSettings: AgentCreationSettings = {
        ...settings,
        // An explicit model chosen on the node is authoritative, including
        // image-backed requests. Only "auto" should use the global default.
        model:
          settings.model === "auto" ? "auto" : resolved.model?.id || "auto",
      };
      let inputNode = source.node;
      if (!inputNode) {
        const seed = screenToWorld(
          window.innerWidth / 2,
          window.innerHeight / 2,
        );
        const draft = createPrompt(seed, prompt);
        inputNode = {
          ...draft,
          data: {
            ...draft.data,
            agentPrompt: prompt,
            agentResponse: undefined,
            role: "Agent 输入",
            params: clone(effectiveSettings),
            status: "running",
            processingStartedAt: Date.now(),
            taskUpdatedAt: Date.now(),
            statusLabel: "Agent 思考中",
          },
        };
        const createdInput = inputNode;
        commit((value) => ({
          ...value,
          nodes: [...value.nodes, createdInput!],
        }));
      } else {
        updateDoc((value) => ({
          ...value,
          nodes: value.nodes.map((node) =>
            node.id === inputNode!.id
              ? {
                  ...node,
                  data: {
                    ...node.data,
                    agentPrompt: prompt,
                    agentResponse: undefined,
                    text: prompt,
                    params: clone(effectiveSettings),
                    role: "Agent 输入",
                    status: "running",
                    processingStartedAt: Date.now(),
                    taskUpdatedAt: Date.now(),
                    taskTracking: undefined,
                    statusLabel: "Agent 思考中",
                  },
                }
              : node,
          ),
        }));
      }
      const inputId = inputNode.id;
      const agentRunId = uid("agent-run");
      updateDoc((value) => ({
        ...value,
        nodes: value.nodes.map((node) => node.id === inputId
          ? { ...node, data: { ...node.data, jobId: agentRunId, taskTracking: undefined, taskUpdatedAt: Date.now(), generation: node.data.generation ? { ...node.data.generation, taskId: agentRunId } : node.data.generation } }
          : node),
      }));
      const agentRequestController = new AbortController();
      let markAgentRequestSettled = () => {};
      const agentRequestSettled = new Promise<void>((resolve) => { markAgentRequestSettled = resolve; });
      const activeAgentRequest = { controller: agentRequestController, settled: agentRequestSettled };
      agentRequestAbortControllersRef.current.set(agentRunId, activeAgentRequest);
      setCancellableCanvasTaskIds(new Set([
        ...imageRequestAbortControllersRef.current.keys(),
        ...agentRequestAbortControllersRef.current.keys(),
      ]));
      try {
        const generationStartedAt = Date.now();
        let finalEventReceived = false;
        let finalEventText = "";
        const agentReferenceNodes = referenceNodes.filter((node) => node.type === "prompt" || node.data.kind !== "audio");
        const response = await generateCanvasAgent({
          messages: agentMessages,
          executionMode: "canvas-node",
          model: effectiveSettings.model,
          webMode: "off",
          task: request?.agentTask || inferCanvasAgentTask(prompt, agentReferenceNodes.some((node) => node.data.kind === "image")),
          runId: agentRunId,
          signal: agentRequestController.signal,
          ...(request?.durationSeconds !== undefined ? { durationSeconds: request.durationSeconds } : {}),
          deliverable: "TEXT",
          intentReason: request?.agentTask === "one_take_video_prompt"
            ? "只返回一份可复制的视频提示词"
            : "画布提示词与文案节点只返回一份文字结果",
          ...(projectBrief ? { projectBrief } : {}),
          references: agentReferenceNodes.map((node) => node.type === "prompt"
            ? { id: `node-ref:${node.id}`, nodeId: node.id, kind: "text" as const, name: String(node.data.name || node.data.role || "文本上下文"), text: String(node.data.text || node.data.agentResponse || "") }
            : { id: `node-ref:${node.id}`, nodeId: node.id, kind: node.data.kind as "image" | "video", name: String(node.data.name || (node.data.kind === "video" ? "参考视频" : "参考图")), url: String(node.data.url || "") }),
        }, (event) => {
          if (event.type === "status" && event.message) {
            updateDoc((value) => ({
              ...value,
              nodes: value.nodes.map((node) =>
                node.id === inputId
                  ? {
                      ...node,
                      data: {
                        ...node.data,
                        status: "running" as const,
                        taskUpdatedAt: Date.now(),
                        statusLabel: String(event.message),
                      },
                    }
                  : node,
              ),
            }));
          }
          if (event.type === "delta" && event.text) {
            // Streaming text stays in the Agent dock. Keep the canvas node
            // compact until the final response is ready.
          }
          if (event.type === "final") {
            finalEventReceived = true;
            finalEventText = String(event.message || "").trim();
          }
        });
        const generationDurationMs = Math.max(0, Date.now() - generationStartedAt);
        const parent = nodeById(readDocument(), inputId) || inputNode;
        const responseText = String(finalEventReceived ? finalEventText : response.message || "").trim();
        if (!responseText) throw new Error("Agent 没有返回有效结果，请重试。");
        const effectiveModelRecord = runtime?.models.find(
          (model) => model.id === effectiveSettings.model,
        );
        const responseModel =
          response.model ||
          effectiveModelRecord?.displayName ||
          resolved.model?.displayName ||
          effectiveSettings.model;
        const imageSettings = readSharedCreationSettings("image", runtime);
        // Agent 节点只交付文字；模型返回的意外图片不会被接入画布。
        const acceptedImages: NonNullable<typeof response.images> = [];
        if (response.images?.length)
          addLog("Agent 节点只接受文字结果，意外返回的图片已忽略");
        const imageNodes = acceptedImages.map((image, index) =>
          createMedia(
            "image",
            image.url,
            `Agent 图片 ${index + 1}`,
            {
              x: parent.x + nodeSize(parent).w + 90 + (index % 2) * 350,
              y: parent.y + Math.floor(index / 2) * 280,
            },
            {
              role: "Agent 生成结果",
              model: response.model,
              generation: {
                kind: "image",
                prompt,
                params: clone(imageSettings),
                referenceIds: referenceNodes.map((node) => node.id),
                parentNodeId: inputId,
                taskId: agentRunId,
                createdAt: Date.now(),
                durationMs: generationDurationMs,
              },
              referenceOrder: referenceNodes.map((node) => node.id),
            },
          ),
        );
        commit((value) => {
          if (!canvasNodeHasTask(nodeById(value, inputId), agentRunId)) return value;
          const merged = mergeCanvasTaskImages(value, inputId, agentRunId, imageNodes);
          return {
            ...merged,
            nodes: merged.nodes
              .map((node) =>
                node.id === inputId
                  ? {
                      ...node,
                      data: {
                        ...node.data,
                        text: responseText,
                        agentPrompt: prompt,
                        agentResponse: responseText,
                        role: "Agent 回复",
                        model: responseModel,
                        params: clone(effectiveSettings),
                        status: "completed" as const,
                        taskTracking: undefined,
                        taskUpdatedAt: undefined,
                        statusLabel: "Agent 已回复",
                      },
                    }
                  : node,
              ),
          };
        });
        setSelectedIds(new Set([inputId]));
        setSelectedGroupId(null);
        if (!source.node) writeSharedCreationSettings(effectiveSettings);
        if (acceptedImages.length)
          void recordCanvasImages(acceptedImages, {
            prompt,
            source: "canvas",
            modelId: imageSettings.model,
            modelName: response.model,
            aspectRatio: imageSettings.aspect,
            outputSize: imageSettings.resolution,
             outputFormat: imageSettings.outputFormat,
             parentId: inputId,
             references: createCanvasReferenceRecords(referenceNodes),
              annotations: imageSettings.mask?.annotations,
              mask: canvasHistoryMask(imageSettings.mask),
          });
        addLog(`Agent 回复完成：${responseModel}`);
        notify(
          acceptedImages.length
            ? `Agent 已回复并生成 ${acceptedImages.length} 张图片`
            : "Agent 已回复",
        );
      } catch (error) {
        const message =
          error instanceof Error ? error.message : "Agent 请求失败";
        const pending = isCanvasBackgroundTaskError(error);
        if (pending) {
          const currentNode = nodeById(readDocument(), inputId);
          const currentJobId = String(currentNode?.data.jobId || currentNode?.data.generation?.taskId || "");
          if (currentNode?.data.status === "completed" || (currentJobId && currentJobId !== agentRunId)) return;
          const pendingTaskId = String((error as { taskId?: unknown }).taskId || "").trim();
          const recoveryTaskId = pendingTaskId || currentJobId || agentRunId;
          updateDoc((value) => ({
            ...value,
            nodes: value.nodes.map((node) => node.id === inputId
              ? {
                  ...node,
                  data: {
                    ...node.data,
                    ...(recoveryTaskId ? { jobId: recoveryTaskId } : {}),
                    ...(recoveryTaskId && node.data.generation
                      ? { generation: { ...node.data.generation, taskId: recoveryTaskId } }
                      : {}),
                    status: "running" as const,
                    taskUpdatedAt: Date.now(),
                    taskTracking: undefined,
                    statusLabel: "任务仍在后台处理中，请勿重复提交",
                  },
                }
              : node),
          }));
          notify("任务仍在后台处理中，请勿重复提交");
          addLog("Agent 任务仍在后台处理中");
          return;
        }
        // A late transport/caption failure must not overwrite a newer result
        // for this node (for example, when the provider completed the image
        // after the original stream had already been interrupted).
        const currentNode = nodeById(readDocument(), inputId);
        const currentJobId = String(currentNode?.data.jobId || currentNode?.data.generation?.taskId || "");
        if (currentNode?.data.status === "completed" || (currentJobId && currentJobId !== agentRunId)) return;
        updateDoc((value) => ({
          ...value,
          nodes: value.nodes.map((node) =>
            node.id === inputId
              ? {
                  ...node,
                  data: {
                    ...node.data,
                    text: String(node.data.agentPrompt || prompt),
                    agentResponse: undefined,
                    role: "Agent 输入",
                    status: "failed",
                    taskTracking: undefined,
                    taskUpdatedAt: undefined,
                    statusLabel: message,
                  },
                }
              : node,
          ),
        }));
        notify(message, "error");
      } finally {
        markAgentRequestSettled();
        if (agentRequestAbortControllersRef.current.get(agentRunId) === activeAgentRequest) {
          agentRequestAbortControllersRef.current.delete(agentRunId);
          setCancellableCanvasTaskIds(new Set([
            ...imageRequestAbortControllersRef.current.keys(),
            ...agentRequestAbortControllersRef.current.keys(),
          ]));
        }
        generationKeysRef.current.delete(activeKey);
        setGenerationKeys(new Set(generationKeysRef.current));
      }
      return;
    }
    const kind = source.kind as CanvasMediaKind;
    const ownerId = source.node?.id || sourceTarget?.id;
    const incoming = ownerId ? incomingContext(readDocument(), ownerId) : [];
    const currentVideoIsSource = sourceTarget?.data.kind === "video" &&
      (source.params as VideoCreationSettings).operation !== "generate";
    const currentTargetInput = sourceTarget?.data.url &&
      (sourceTarget.data.kind !== "video" || currentVideoIsSource)
      ? [sourceTarget]
      : [];
    const baseLinked = ownerId
      ? [
          ...currentTargetInput,
          ...incoming.filter((node) => isCanvasReferenceableNode(node)),
        ]
      : selectedNodes.filter((node) => isCanvasReferenceableNode(node));
    const candidateReferences = mentionCandidates.map((candidate, index) => ({
        id: candidate.id,
        nodeId: candidate.id,
        kind: candidate.type === "prompt" || candidate.type === "generator"
          ? "text" as const
          : candidate.data.kind === "video" ? "video" as const : "image" as const,
        name: String(candidate.data.name || (candidate.type === "prompt"
          ? `Agent 文本${index + 1}`
          : candidate.type === "generator"
            ? `生成器${index + 1}`
            : candidate.data.kind === "video"
              ? `视频${index + 1}`
              : `图片${index + 1}`)),
        ...(candidate.data.url ? { url: String(candidate.data.url) } : {}),
        ...(candidate.data.text || candidate.data.agentResponse || candidate.data.prompt || candidate.data.agentPrompt
          ? { text: String(candidate.data.text || candidate.data.agentResponse || candidate.data.prompt || candidate.data.agentPrompt) }
          : {}),
        ...(Number(candidate.data.nativeWidth) > 0 ? { width: Number(candidate.data.nativeWidth) } : {}),
        ...(Number(candidate.data.nativeHeight) > 0 ? { height: Number(candidate.data.nativeHeight) } : {}),
        origin: "node" as const,
      }));
    const userPrompt = typeof request?.userPrompt === "string"
      ? request.userPrompt.trim()
      : source.prompt.trim();
    const naturalReferenceReplacement = replaceNaturalReferenceLabels(userPrompt, candidateReferences);
    const referenceResolution = resolveCreativeReferenceRoles(naturalReferenceReplacement.value, candidateReferences);
    if (referenceResolution.invalidNumbers.length) return notify(`引用编号无效：${Array.from(new Set(referenceResolution.invalidNumbers)).map((number) => `@${number}`).join("、")}`, "error");
    const hasExplicitMentions = referenceResolution.hasMentions;
    const mentionedNodes = referenceResolution.references
      .map((reference) => mentionCandidates.find((node) => node.id === (reference.nodeId || reference.id)))
      .filter((node): node is CanvasNode => Boolean(node));
    const linked = [
      ...new Map(
        [
          ...(hasExplicitMentions ? currentTargetInput : baseLinked),
          ...mentionedNodes.filter((node) => isCanvasReferenceableNode(node)),
        ].map((node) => [node.id, node]),
      ).values(),
    ];
    const context = [
      ...(hasExplicitMentions ? mentionedNodes.filter((node) => node.type === "prompt") : incoming.filter((node) => node.type === "prompt")),
      ...linked,
      ...(hasExplicitMentions ? [] : selectedNodes.filter((node) => node.type === "prompt")),
    ];
    const prompt = smartPrompt(
      resolveCanvasMentionTokens(referenceResolution.prompt, mentionCandidates),
      context,
    );
    if (!prompt.trim()) return notify("请输入生成提示词。", "error");
    const inputSemantics = resolveCanvasInputSemantics(
      linked,
      kind === "video" ? "video" : "image",
      kind === "video" ? (source.params as VideoCreationSettings).inputMode : undefined,
    );
    if (kind === "image" && inputSemantics.videoReferences.length) {
      return notify("图片生成不能接收视频引用；请移除视频素材或切换到视频模式。", "error");
    }
    const resolvedModel = resolveAvailableCreationModel(source.params, runtime);
    const effectiveParams = {
      ...source.params,
      model: kind === "image"
        ? imageModelIdForRequest(source.params as ImageCreationSettings)
        : resolvedModel.model?.id || source.params.model,
    } as CreationSettings;
    const preparedImageRequest = kind === "image"
      ? prepareCanvasImageReferenceRequest({
          prompt: userPrompt,
          references: candidateReferences,
          defaultReferences: candidateReferences.filter((reference) =>
            baseLinked.some((node) => node.id === reference.nodeId),
          ),
          params: effectiveParams as ImageCreationSettings,
          imageOperation: canvasImageRequestOperation(effectiveParams as ImageCreationSettings),
        })
      : undefined;
    if (preparedImageRequest && !preparedImageRequest.ok) {
      return notify(preparedImageRequest.message, "error");
    }
    const presetId = request?.presetId;
    const presetName = request?.presetName;
    const videoParams = kind === "video" ? effectiveParams as VideoCreationSettings : undefined;
    const videoProvider = runtime?.providers.find((item) => item.id === resolvedModel.model?.providerId);
    const videoLimits = kind === "video" ? getVideoModelLimits(resolvedModel.model || undefined, videoProvider) : undefined;
    const videoInputs = kind === "video" && videoParams && videoLimits
      ? resolveCanvasVideoInputs(
          linked,
          videoParams.inputMode,
          ownerId ? canvasInputRolesForTarget(readDocument(), ownerId) : undefined,
          { maxReferenceImages: videoLimits.maxReferenceImages, maxReferenceVideos: videoLimits.maxReferenceVideos, maxAudios: videoLimits.maxAudios, supportsAudio: canvasVideoInputCapabilities(videoParams, runtime).supportsAudio },
        )
      : undefined;
    const mergedVideoRefs = kind === "video" && videoParams?.operation === "generate" && videoParams.inputMode === "reference"
      ? mergeProjectVisualReferences(
          (videoInputs?.referenceImages || []).map((node) => ({ kind: "image" as const, url: String(node.data.url || ""), name: String(node.data.name || "参考素材") })),
          projectVisualReferences,
          request?.excludedProjectReferenceAssetIds,
          videoLimits?.maxReferenceImages,
        )
      : [];
    if (kind === "video" && videoParams && videoLimits && videoInputs) {
      const videoInputError = canvasVideoInputError(videoInputs, videoParams.inputMode, videoLimits, videoParams.operation);
      const projectImagesSatisfyReferenceMode = videoParams.operation === "generate"
        && videoParams.inputMode === "reference"
        && mergedVideoRefs.length > 0;
      if (videoInputError && !(projectImagesSatisfyReferenceMode && !videoInputs.referenceImages.length && !videoInputs.referenceVideo))
        return notify(videoInputError, "error");
    }
    const imageReferenceNodes = preparedImageRequest?.ok
      ? preparedImageRequest.references
          .filter((reference) => reference.kind === "image")
          .map((reference) => nodeById(readDocument(), reference.nodeId || reference.id))
          .filter((node): node is CanvasNode => isCanvasReadyImageSource(node))
      : [];
    const explicitImageRefs = preparedImageRequest?.ok
      ? preparedImageRequest.imageReferences.map((reference) => ({ kind: "image" as const, url: reference.url, name: reference.name }))
      : [];
    let refs = kind === "video" ? mergedVideoRefs : explicitImageRefs;
    let imageIntent: Awaited<ReturnType<typeof resolveCanvasImageIntentForSubmit>> | undefined;
    if (kind === "image" && preparedImageRequest?.ok) {
      try {
        imageIntent = await resolveCanvasImageIntentForSubmit({
          requestMode: preparedImageRequest.imageOperation,
          imageReferenceCount: refs.length,
          hasMask: Boolean(preparedImageRequest.params.mask),
          modelId: preparedImageRequest.params.model,
          models: runtime?.models,
        });
      } catch (error) {
        return notify(error instanceof Error ? error.message : "图片操作预检失败，请检查模型和参考素材。", "error");
      }
      const projectDefaultsMode = projectDefaultReferenceMode({
        operation: imageIntent.operation,
        imageReferenceCount: explicitImageRefs.length,
        hasMentions: preparedImageRequest.resolution.hasMentions,
        hasMask: Boolean(preparedImageRequest.params.mask),
      });
      if (projectDefaultsMode === "included" && projectVisualReferences.length) {
        refs = mergeProjectVisualReferences(
          explicitImageRefs,
          projectVisualReferences,
          request?.excludedProjectReferenceAssetIds,
        );
        const operation = imageIntent.operation === "generate" ? "reference-generate" : imageIntent.operation;
        try {
          const validatedIntent = await resolveCanvasImageIntentForSubmit({
            requestMode: operation,
            imageReferenceCount: refs.length,
            hasMask: false,
            modelId: preparedImageRequest.params.model,
            models: runtime?.models,
          });
          imageIntent = validatedIntent;
        } catch (error) {
          return notify(error instanceof Error ? error.message : "项目参考与当前图片模型不兼容，请调整参考或模型。", "error");
        }
      }
    }
    const projectReferenceIdsUsed = refs.flatMap((reference) => "projectAssetId" in reference && reference.projectAssetId ? [reference.projectAssetId] : []);
    const sourceNode = source.node;
    let targetId = sourceTarget?.id || "";
    const activeKey = canvasGenerationKey(source);
    if (generationKeysRef.current.has(activeKey))
      return notify("这个节点正在生成，请稍候。", "error");
    generationKeysRef.current.add(activeKey);
    setGenerationKeys(new Set(generationKeysRef.current));
    let pendingImageId = "";
    try {
      // Draft media nodes receive their first result in place. Completed media
      // nodes are routed above into an explicit continuation/new-branch path.
      const pendingId = sourceNode?.id || (sourceTarget?.data.url ? undefined : sourceTarget?.id);
      const imageTaskId = kind === "image" ? uid("image-task") : undefined;
      if (pendingId)
        updateDoc((value) => ({
          ...value,
          nodes: value.nodes.map((node) =>
            node.id === pendingId
              ? {
                  ...node,
                  data: {
                    ...node.data,
                    status: "running",
                    processingStartedAt: Date.now(),
                    statusLabel: kind === "video" ? "视频生成中" : "图片生成中",
                    ...(imageTaskId ? { jobId: imageTaskId } : {}),
                    prompt: userPrompt,
                    ...(node.data.generation
                      ? { generation: { ...node.data.generation, prompt, userPrompt, ...(imageTaskId ? { taskId: imageTaskId } : {}), ...(presetId ? { presetId } : {}), ...(presetName ? { presetName } : {}) } }
                      : {}),
                  },
                }
              : node,
          ),
        }));
      if (kind === "image") {
        const imageParams = preparedImageRequest?.ok
          ? preparedImageRequest.params
          : effectiveParams as ImageCreationSettings;
        const taskId = imageTaskId || uid("image-task");
        const base = sourceTarget || sourceNode;
        const maskOwner = sourceTarget?.type === "media" && sourceTarget.data.kind === "image"
          ? sourceTarget
          : sourceNode?.type === "media" && sourceNode.data.kind === "image"
            ? sourceNode
            : undefined;
        const position = base
          ? {
              x:
                base.x +
                  (sourceTarget && !sourceTarget.data.url
                  ? 0
                  : nodeSize(base).w + 90),
              y: base.y,
            }
          : screenToWorld(window.innerWidth / 2, window.innerHeight / 2);
        if (!base) {
          const pending = createMedia(
            "image",
            "",
            "图片生成中",
            position,
            {
              role: "生成中",
              status: "running",
              processingStartedAt: Date.now(),
              progress: 0,
              statusLabel: "图片生成中 · 等待结果",
              generation: {
                kind: "image",
                prompt,
                userPrompt,
                params: clone(imageParams),
                ...(presetId ? { presetId } : {}),
                ...(presetName ? { presetName } : {}),
                referenceIds: imageReferenceNodes.map((node) => node.id),
                projectReferenceAssetIds: projectReferenceIdsUsed,
                taskId,
                createdAt: Date.now(),
              },
              referenceOrder: imageReferenceNodes.map((node) => node.id),
            },
          );
          pendingImageId = pending.id;
          commit((value) => ({
            ...value,
            nodes: [...value.nodes, pending],
          }));
        }
        if (imageParams.mask && maskOwner) {
          updateDoc((value) =>
            updateCanvasMaskState(value, maskOwner.id, {
              status: "running",
              taskId,
              error: undefined,
            }),
          );
        }
        const generationStartedAt = Date.now();
        const result = await runTrackedCanvasImageRequest({
          taskId,
          imageOperation: imageIntent?.operation ?? canvasImageRequestOperation(imageParams),
          prompt,
          ...(presetId ? { presetId } : {}),
          ...(presetName ? { presetName } : {}),
          model: imageParams.model,
          ...imageModelParametersFromSettings(imageParams),
          count: imageParams.count,
          aspect:
            imageParams.aspect === "自定义"
              ? `${imageParams.customAspectWidth}:${imageParams.customAspectHeight}`
              : imageParams.aspect,
                resolution: imageParams.resolution,
                ...(imageParams.tier ? { tier: imageParams.tier } : {}),
                ...(imageParams.series ? { series: imageParams.series } : {}),
                ...(imageParams.seed ? { seed: imageParams.seed } : {}),
                ...(imageParams.enablePromptExpansion !== undefined ? { enablePromptExpansion: imageParams.enablePromptExpansion } : {}),
                quality: imageParams.quality,
                sizeMode: imageParams.sizeMode,
                ...(imageParams.sizeMode === "custom"
            ? { width: imageParams.width, height: imageParams.height }
            : {}),
          outputFormat: imageParams.outputFormat,
          background:
            imageParams.backgroundMode === "api-transparent"
              ? "transparent"
              : imageParams.backgroundMode === "opaque"
                ? "opaque"
                : undefined,
          maskUrl: imageParams.mask?.url,
          moveGuideUrl: imageParams.mask?.sourceUrl,
          moveSourceMaskUrl: imageParams.mask?.moveSourceMaskUrl,
          references: refs.map((reference) => ({ url: reference.url, name: reference.name })),
        });
        if (!result.images?.length) throw new Error("服务端没有返回图片结果。");
        const actualImageOperation = result.operation ?? (
          result.mode === "generate-fallback"
            ? "generate"
            : imageIntent?.operation ?? (imageParams.mask
              ? "edit"
              : imageReferenceNodes.length ? "reference-generate" : "generate")
        );
        const generationDurationMs = Math.max(0, Date.now() - generationStartedAt);
        const fillsTarget = Boolean(sourceTarget && !sourceTarget.data.url) || Boolean(pendingImageId);
        const fillId = sourceTarget?.id || pendingImageId;
        const outputs: CanvasNode[] = [];
        result.images.forEach((image, index) => {
          const positionForOutput = {
            x: position.x + (index % 2) * 350,
            y: position.y + Math.floor(index / 2) * 280,
          };
          const draft = createMedia(
            "image",
            image.url,
            `生成图片 ${index + 1}`,
            positionForOutput,
            {
              role: "生成结果",
              model: result.model?.name || imageParams.model,
              ...(image.layerSet ? { layerSet: image.layerSet } : {}),
              ...(imageParams.mask
                ? { maskApplied: true, maskSourceNodeId: maskOwner?.id }
                : {}),
              generation: {
                kind: "image",
                prompt,
                userPrompt,
                params: clone(imageParams),
                ...(presetId ? { presetId } : {}),
                ...(presetName ? { presetName } : {}),
                operation: actualImageOperation,
                referenceIds: imageReferenceNodes.map((node) => node.id),
                projectReferenceAssetIds: projectReferenceIdsUsed,
                sourceGeneratorId: sourceNode?.id,
                parentNodeId: undefined,
                taskId,
                createdAt: Date.now(),
                durationMs: generationDurationMs,
              },
              referenceOrder: imageReferenceNodes.map((node) => node.id),
            },
          );
          outputs.push(fillsTarget && index === 0
            ? draft
            : {
                ...draft,
                ...projectTask.placeNode(positionForOutput, draft, outputs),
              });
        });
        const selectedOutputIds = fillsTarget && fillId
          ? [fillId, ...outputs.slice(1).map((output) => output.id)]
          : outputs.map((output) => output.id);
        updateDoc((value) => {
          let next = value;
          if (fillsTarget && fillId) {
            next = mergeCanvasTaskImages(next, fillId, taskId, outputs);
          } else {
            next = { ...next, nodes: [...next.nodes, ...outputs] };
            if (sourceTarget?.data.url)
              outputs.forEach((output) => {
                next = addEdge(
                  next,
                  sourceTarget.id,
                  output.id,
                  "right",
                  "left",
                  "variant",
                );
              });
            else if (sourceNode)
              outputs.forEach((output) => {
                next = addEdge(
                  next,
                  sourceNode.id,
                  output.id,
                  "right",
                  "left",
                  "generated",
                );
              });
          }
          next = attachCanvasImageReferenceEdges(
            next,
            imageReferenceNodes,
            selectedOutputIds,
            () => uid("edge"),
          );
          if (sourceNode)
            next = {
              ...next,
              nodes: next.nodes.map((node) =>
                node.id === sourceNode.id
                  ? {
                      ...node,
                      data: {
                        ...node.data,
                        status: "completed",
                        statusLabel: "图片生成完成",
                      },
                    }
                  : node,
              ),
            };
          if (imageParams.mask && maskOwner)
            next = updateCanvasMaskState(next, maskOwner.id, {
              status: "used",
              taskId,
              error: undefined,
            });
          return next;
        });
        setSelectedIds(new Set(selectedOutputIds));
        setSelectedGroupId(null);
        writeSharedCreationSettings(imageParams);
        void recordCanvasImages(result.images, {
          prompt,
          ...(presetId ? { presetId } : {}),
          ...(presetName ? { presetName } : {}),
          source: "canvas",
          modelId: imageParams.model,
          modelName: result.model?.name,
          providerName: result.model?.provider,
          aspectRatio: imageParams.aspect,
          outputSize:
            imageParams.sizeMode === "custom"
              ? `${imageParams.width}x${imageParams.height}`
              : imageParams.resolution,
          outputFormat: imageParams.outputFormat,
          parentId: sourceTarget?.data.url ? sourceTarget.id : undefined,
          references: createCanvasReferenceRecords(imageReferenceNodes),
          annotations: imageParams.mask?.annotations,
          mask: canvasHistoryMask(imageParams.mask),
        })
          .then(() => setAssetRefresh((value) => value + 1))
          .catch(() => addLog("图片已生成，但写入主界面历史失败"));
        notify(`已生成 ${result.images.length} 张图片`);
        addLog(`图片生成完成：${result.images.length} 张`);
      } else {
        const videoParams = effectiveParams as VideoCreationSettings;
        const parent = sourceTarget || sourceNode;
        const fillsTarget = Boolean(sourceTarget && !sourceTarget.data.url);
        const position = parent
          ? {
              x: parent.x + (fillsTarget ? 0 : nodeSize(parent).w + 90),
              y: parent.y,
            }
          : screenToWorld(window.innerWidth / 2, window.innerHeight / 2);
        const generationStartedAt = Date.now();
        const target = fillsTarget
          ? sourceTarget!
          : createMedia("video", "", "视频任务", position, {
              role: "生成结果",
              status: "queued",
              processingStartedAt: Date.now(),
              statusLabel: "视频任务提交中",
              generation: {
                kind: "video",
                prompt,
                userPrompt,
                params: clone(videoParams),
                referenceIds: linked.map((item) => item.id),
                projectReferenceAssetIds: projectReferenceIdsUsed,
                sourceGeneratorId: sourceNode?.id,
                parentNodeId: undefined,
                createdAt: generationStartedAt,
              },
            });
        targetId = target.id;
        if (!fillsTarget)
          commit((value) => ({
            ...value,
            nodes: [...value.nodes, target],
            edges: parent
              ? [
                  ...value.edges,
                  {
                    id: uid("edge"),
                    source: parent.id,
                    target: target.id,
                    sourcePort: "right",
                    targetPort: "left",
                    kind: sourceTarget?.data.url ? "variant" : "generated",
                  },
                ]
              : value.edges,
          }));
        const referenceVideo =
          videoParams.operation !== "generate"
            ? String(
                (sourceTarget?.data.kind === "video" &&
                  sourceTarget.data.url) ||
                  linked.find((item) => item.data.kind === "video")?.data.url ||
                  "",
              )
            : undefined;
        const task = await generateCanvasVideo({
          prompt,
          projectId: currentProject?.projectId || projectTask.projectId,
          canvasId: projectTask.projectId,
          nodeId: targetId,
          projectBrief,
          model: effectiveParams.model,
          modelRawId: resolvedModel.model?.rawId,
          videoTransport: videoProvider?.videoTransport,
          operation: videoParams.operation,
          inputMode: videoParams.inputMode,
          duration: videoParams.duration,
          aspect: videoParams.aspect,
          resolution: videoParams.resolution,
          audio: videoParams.audio,
          agnesWidth: videoParams.agnesWidth,
          agnesHeight: videoParams.agnesHeight,
          agnesNumFrames: videoParams.agnesNumFrames,
          agnesFrameRate: videoParams.agnesFrameRate,
          modelParameters: videoParams.modelParameters,
          references: mergedVideoRefs.map((item) => ({ url: item.url, name: item.name })),
          referenceVideos: (videoInputs?.referenceVideos || [])
            .filter((item) => item.data.url)
            .map((item) => ({ url: String(item.data.url), name: String(item.data.name || "参考视频") })),
          firstFrame: videoInputs?.firstFrame?.data.url ? String(videoInputs.firstFrame.data.url) : undefined,
          lastFrame: videoInputs?.lastFrame?.data.url ? String(videoInputs.lastFrame.data.url) : undefined,
          referenceVideo:
             referenceVideo ||
             (videoParams.inputMode === "reference" && videoInputs?.referenceVideo?.data.url
               ? String(videoInputs.referenceVideo.data.url)
               : undefined),
          audios: (videoInputs?.audios || []).map((item) => ({
            url: String(item.data.url),
            name: String(item.data.name || "参考音频"),
          })),
        });
        const taskProgress = canvasVideoTaskProgress(task);
        const generationDurationMs = taskProgress.terminal
          ? Math.max(0, Date.now() - generationStartedAt)
          : undefined;
        updateDoc((value) => ({
          ...value,
          nodes: value.nodes.map((node) =>
            node.id === targetId
              ? {
                  ...node,
                  data: {
                    ...node.data,
                    jobId: task.id,
                    status: taskProgress.waiting ? "queued" : taskProgress.status,
                    progress: taskProgress.progress,
                    url: canvasVideoTaskOutputUrl(task) || node.data.url,
                    statusLabel: taskProgress.statusLabel,
                    generation: {
                      kind: "video",
                      prompt,
                      userPrompt,
                      params: clone(videoParams),
                      referenceIds: linked.map((item) => item.id),
                      projectReferenceAssetIds: projectReferenceIdsUsed,
                      sourceGeneratorId: sourceNode?.id,
                      parentNodeId: undefined,
                      taskId: task.id,
                      createdAt: generationStartedAt,
                      ...(generationDurationMs !== undefined ? { durationMs: generationDurationMs } : {}),
                    },
                  },
                }
              : node,
          ),
        }));
        writeSharedCreationSettings(videoParams);
        if (taskProgress.status === "completed") notify("视频生成完成");
        else if (taskProgress.status === "failed") throw new Error(task.error || "视频生成失败");
        else {
          void pollVideo(targetId, task.id, projectTask.projectId);
          notify("视频任务已提交，结果会自动写入画布");
        }
        addLog(`视频任务已提交：${task.id}`);
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : "生成失败";
      if (isCanvasImageWaitStopped(error)) {
        updateDoc((value) => ({
          ...value,
          nodes: value.nodes.map((node) => canvasNodeHasTask(node, error.taskId)
            ? { ...node, data: { ...node.data, status: "running" as const, statusLabel: "已停止等待，服务商可能仍在生成" } }
            : node),
        }));
        notify(message);
        addLog("图片请求已停止等待，服务商仍可能完成任务");
        return;
      }
      if (isCanvasBackgroundTaskError(error)) {
        updateDoc((value) => ({ ...value, nodes: value.nodes.map((node) => (node.id === sourceNode?.id || node.id === targetId || node.id === pendingImageId) ? { ...node, data: { ...node.data, status: "running" as const, statusLabel: "服务商已接收，等待结果" } } : node) }));
        notify("服务商已接收任务，正在生成，请勿重复提交");
        addLog("图片任务仍在服务商处理中");
        return;
      }
      const failedMaskOwner = sourceTarget?.type === "media" && sourceTarget.data.kind === "image"
        ? sourceTarget
        : sourceNode?.type === "media" && sourceNode.data.kind === "image"
          ? sourceNode
          : undefined;
      if (
        kind === "image" &&
        failedMaskOwner &&
        (effectiveParams as ImageCreationSettings).mask
      ) {
        updateDoc((value) =>
          updateCanvasMaskState(value, failedMaskOwner.id, {
            status: "failed",
            error: message,
          }),
        );
      }
      updateDoc((value) => ({
        ...value,
        nodes: value.nodes.map((node) =>
          node.id === sourceNode?.id ||
          node.id === targetId ||
          node.id === pendingImageId
            ? {
                ...node,
                data: { ...node.data, status: "failed", statusLabel: message },
              }
            : node,
        ),
      }));
      notify(message, "error");
      addLog(`生成失败：${message}`);
    } finally {
      generationKeysRef.current.delete(activeKey);
      setGenerationKeys(new Set(generationKeysRef.current));
    }
  }), [collaboration, captureProjectTask,
    addLog,
    addNode,
    checkCanvasUpscaleResult,
    commit,
    deckSource,
    mentionCandidates,
    notify,
    pollVideo,
    runVariantBatch,
    runTrackedCanvasImageRequest,
    runtime,
    screenToWorld,
    selectedNodes,
    selectedSingle,
    currentProject?.projectId,
    updateDoc,
    reuseDraft,
    runReuseGeneration,
  ]);

  runGenerationRef.current = runGeneration;

  const runOneClickCinematic = useCallback(
    async (
      sourceInput: CanvasNode,
      settings: CinematicOpeningSettings,
      selection: OneClickCinematicVideoSelection,
    ) => {
      const projectTask = captureProjectTask();
      const { updateDoc, commit, readDocument, setSelectedIds, setSelectedGroupId } = projectTask;
      const source = nodeById(readDocument(), sourceInput.id) || sourceInput;
      if (!isCanvasReadyImageSource(source)) {
        notify("参考图片已不可用，请先准备好一张已完成的图片。", "error");
        return;
      }
      const selectedModel = videoModelOptions(runtime).find(
        (model) => model.id === selection.modelId && model.providerId === selection.providerId,
      );
      if (!selectedModel) {
        notify("所选服务商或视频模型已不可用，请重新选择。", "error");
        return;
      }
      const sourceUrl = String(source.data.url || "");
      const sourceName = String(source.data.name || "当前图片");
      const sourceWidth = Number(source.data.nativeWidth);
      const sourceHeight = Number(source.data.nativeHeight);
      const sourceAspect = sourceWidth > 0 && sourceHeight > 0
        ? sourceWidth / sourceHeight >= 1.18
          ? "16:9"
          : sourceWidth / sourceHeight <= 0.86
            ? "9:16"
            : sourceWidth / sourceHeight < 1
              ? "4:5"
              : "1:1"
        : "16:9";
      const aspect = settings.aspectRatio === "project" ? sourceAspect : settings.aspectRatio;
      const baseParams = normalizeCreationSettings(
        "video",
        readSharedCreationSettings("video", runtime),
        runtime,
      );
      const videoProvider = runtime?.providers.find((provider) => provider.id === selectedModel.providerId);
      const videoLimits = getVideoModelLimits(selectedModel, videoProvider);
      const usesAgnesV20 = /agnes(?: video)?[- ]?v2\.0/i.test(`${selectedModel.rawId} ${selectedModel.displayName}`);
      const requestedDuration = resolvedCinematicDuration(settings.duration);
      const supportedDurations = usesAgnesV20
        ? [Math.max(1, Math.round((selection.agnesNumFrames || baseParams.agnesNumFrames) / Math.max(1, selection.agnesFrameRate || baseParams.agnesFrameRate)))]
        : videoLimits.fixedSeconds
          ? [videoLimits.fixedSeconds]
          : videoLimits.allowedSeconds || Array.from({ length: Math.max(0, videoLimits.maxSeconds - videoLimits.minSeconds + 1) }, (_, index) => videoLimits.minSeconds + index);
      const duration = supportedDurations.reduce((closest, value) => Math.abs(value - requestedDuration) < Math.abs(closest - requestedDuration) ? value : closest, supportedDurations[0] || requestedDuration);
      const resolution = videoLimits.resolutions.includes(selection.resolution)
        ? selection.resolution
        : videoLimits.resolutions[0] || baseParams.resolution;
      const inputCapabilities = canvasVideoInputCapabilities(
        { ...baseParams, model: selectedModel.id },
        runtime,
      );
      const inputMode = preferredCanvasVideoInputModeForImageCount(1, inputCapabilities);
      if (!inputMode) {
        notify("所选视频模型不支持将当前图片作为参考输入，请更换兼容模型。", "error");
        return;
      }
      const videoParams: VideoCreationSettings = {
        ...baseParams,
        model: selectedModel.id,
        operation: "generate",
        inputMode,
        duration,
        aspect,
        resolution,
        ...(usesAgnesV20 ? {
          agnesWidth: selection.agnesWidth || baseParams.agnesWidth,
          agnesHeight: selection.agnesHeight || baseParams.agnesHeight,
          agnesNumFrames: selection.agnesNumFrames || baseParams.agnesNumFrames,
          agnesFrameRate: selection.agnesFrameRate || baseParams.agnesFrameRate,
        } : {}),
      };
      const previousConcepts = readDocument().nodes
        .filter((node) => node.id !== source.id && node.data.generation?.generationType === "one_click_cinematic" && node.data.generation?.sourceImageNodeId === source.id)
        .map((node) => String(node.data.generation?.directorPlan && typeof node.data.generation.directorPlan === "object"
          ? (node.data.generation.directorPlan as { concept?: { title?: string; visualIdea?: string } }).concept?.visualIdea || (node.data.generation.directorPlan as { concept?: { title?: string } }).concept?.title || ""
          : "").trim())
        .filter(Boolean)
        .slice(-6);
      const outputPosition = {
        x: source.x + nodeSize(source).w + 100,
        y: source.y,
      };
      const output = createMedia("video", "", `一键成片 · ${sourceName}`, outputPosition, {
        role: "一键成片",
        status: "running",
        processingStartedAt: Date.now(),
        statusLabel: "分析参考图…",
        generation: {
          kind: "video",
          prompt: "",
          params: clone(videoParams),
          generationType: "one_click_cinematic",
          sourceImageNodeId: source.id,
          sourceImageUrl: sourceUrl,
          ...(source.data.assetId ? { sourceImageAssetId: String(source.data.assetId) } : {}),
          duration,
          wowLevel: settings.wowLevel,
          directingMode: settings.directingMode,
          aspectRatio: aspect,
          creativity: settings.creativity,
          userDirection: settings.userDirection,
          referenceIds: [source.id],
          createdAt: Date.now(),
        },
        referenceOrder: [source.id],
      });
      const initialDocument = addEdge(
        { ...readDocument(), nodes: [...readDocument().nodes, output] },
        source.id,
        output.id,
        "right",
        "left",
        "reference",
        inputMode === "first-frame" ? "first-frame" : "reference-image",
        0,
      );
      if (initialDocument.nodes.length === readDocument().nodes.length) {
        notify("无法建立图片到视频的参考连线。", "error");
        return;
      }
      commit(() => initialDocument);
      setSelectedIds(new Set([output.id]));
      setSelectedGroupId(null);
      projectTask.ifActive(() => setQuickToolbarNodeId(null));
      generationKeysRef.current.add(output.id);
      setGenerationKeys(new Set(generationKeysRef.current));
      const directorRunId = uid("agent-run");
      updateDoc((value) => ({
        ...value,
        nodes: value.nodes.map((node) => node.id === output.id
          ? { ...node, data: { ...node.data, jobId: directorRunId, generation: node.data.generation ? { ...node.data.generation, taskId: directorRunId } : node.data.generation } }
          : node),
      }));

      const updateOutput = (patch: Partial<CanvasNodeData>, generationPatch?: Partial<NonNullable<CanvasNode["data"]["generation"]>>) => {
        updateDoc((value) => ({
          ...value,
          nodes: value.nodes.map((node) => node.id === output.id
            ? {
                ...node,
                data: {
                  ...node.data,
                  ...patch,
                  ...(generationPatch && node.data.generation
                    ? { generation: { ...node.data.generation, ...generationPatch } }
                    : {}),
                },
              }
            : node),
        }));
      };

      try {
        const directorInput = buildCinematicDirectorRequest({ sourceName, sourcePrompt: String(source.data.generation?.prompt || source.data.prompt || ""), settings, previousConcepts });
        const directorResponse = await generateCanvasAgent({
          messages: [{
            role: "user",
            content: directorInput,
          }],
          model: runtime?.settings.agentModelId || "auto",
          task: "cinematic_shock_opening_director",
          runId: directorRunId,
          deliverable: "TEXT",
          intentReason: "一键成片自动导演",
          ...(projectBrief ? { projectBrief } : {}),
          references: [{
            id: source.id,
            nodeId: source.id,
            kind: "image",
            name: sourceName,
            url: sourceUrl,
            ...(source.data.mimeType ? { mimeType: String(source.data.mimeType) } : {}),
          }],
        });
        let plan: ReturnType<typeof parseCinematicDirectorPlan>;
        try {
          plan = parseCinematicDirectorPlan(directorResponse.message);
        } catch (firstError) {
          const reason = firstError instanceof Error ? firstError.message : "导演输出不可解析";
          const retry = await generateCanvasAgent({
            messages: [{ role: "user", content: `${directorInput}\n\n上一次输出无效（${reason}）。这是修复重试：只返回一个完整合法的 JSON 对象，不要 Markdown、解释或截断，并确保 videoPrompt 非空。` }],
            model: runtime?.settings.agentModelId || "auto",
            task: "cinematic_shock_opening_director",
            runId: directorRunId,
            deliverable: "TEXT",
            intentReason: "cinematic director retry",
            ...(projectBrief ? { projectBrief } : {}),
            references: [{ id: source.id, nodeId: source.id, kind: "image", name: sourceName, url: sourceUrl, ...(source.data.mimeType ? { mimeType: String(source.data.mimeType) } : {}) }],
          });
          try {
            plan = parseCinematicDirectorPlan(retry.message);
          } catch (secondError) {
            const detail = secondError instanceof Error ? secondError.message : "导演输出不可解析";
            throw new Error(`导演模型两次均未返回可执行方案：${detail}`);
          }
        }
        const finalPrompt = compileCinematicVideoPrompt(plan, settings, videoParams);
        updateOutput(
          { status: "running", statusLabel: "准备生成…", processingStartedAt: Date.now() },
          { prompt: finalPrompt, finalVideoPrompt: finalPrompt, negativePrompt: plan.negativePrompt, directorPlan: plan as unknown as Record<string, unknown> },
        );

        const task = await generateCanvasVideo({
          prompt: finalPrompt,
          projectId: currentProject?.projectId || projectTask.projectId,
          canvasId: projectTask.projectId,
          nodeId: output.id,
          model: selectedModel.id,
          modelRawId: selectedModel.rawId,
          videoTransport: videoProvider?.videoTransport,
          operation: "generate",
          inputMode,
          duration,
          aspect,
          resolution,
          audio: videoParams.audio,
          ...(usesAgnesV20 ? {
            agnesWidth: videoParams.agnesWidth,
            agnesHeight: videoParams.agnesHeight,
            agnesNumFrames: videoParams.agnesNumFrames,
            agnesFrameRate: videoParams.agnesFrameRate,
          } : {}),
          modelParameters: videoParams.modelParameters,
          references: [{ url: sourceUrl, name: sourceName }],
          ...(inputMode === "first-frame" ? { firstFrame: sourceUrl } : {}),
        });
        const taskProgress = canvasVideoTaskProgress(task);
        updateOutput(
          {
            jobId: task.id,
            status: taskProgress.waiting ? "queued" : taskProgress.status,
            progress: taskProgress.progress,
            url: canvasVideoTaskOutputUrl(task) || undefined,
            statusLabel: taskProgress.statusLabel,
          },
          { taskId: task.id, updatedAt: Date.now() },
        );
        if (taskProgress.status === "completed") {
          notify("一键成片已完成");
          addLog(`一键成片完成：${task.id}`);
        } else if (taskProgress.status === "failed") {
          throw new Error(task.error || "一键成片失败");
        } else {
          void pollVideo(output.id, task.id, projectTask.projectId);
          notify("样片任务已提交，结果会自动写入画布");
          addLog(`一键成片任务已提交：${task.id}`);
        }
      } catch (error) {
        const message = error instanceof Error ? error.message : "一键成片失败";
        const pending = isCanvasBackgroundTaskError(error);
        if (pending) {
          const currentOutput = nodeById(readDocument(), output.id);
          const currentJobId = String(currentOutput?.data.jobId || currentOutput?.data.generation?.taskId || "");
          if (currentOutput?.data.status === "completed" || (currentJobId && currentJobId !== directorRunId)) return;
          updateOutput({ status: "running", statusLabel: "任务仍在后台处理中，请勿重复提交", processingStartedAt: Date.now() }, { taskId: directorRunId, updatedAt: Date.now() });
          notify("任务仍在后台处理中，请勿重复提交");
          addLog("一键成片导演任务仍在后台处理中");
          return;
        }
        const currentOutput = nodeById(readDocument(), output.id);
        const currentJobId = String(currentOutput?.data.jobId || currentOutput?.data.generation?.taskId || "");
        if (currentOutput?.data.status === "completed" || (currentJobId && currentJobId !== directorRunId)) return;
        updateOutput({ status: "failed", statusLabel: message }, { error: message, updatedAt: Date.now() });
        notify(message, "error");
        addLog(`一键成片失败：${message}`);
      } finally {
        generationKeysRef.current.delete(output.id);
        setGenerationKeys(new Set(generationKeysRef.current));
      }
    },
    [captureProjectTask, addLog, commit, currentProject?.projectId, notify, pollVideo, runtime, updateDoc],
  );

  const editorPromptFor = useCallback(
    (node: CanvasNode) => {
      const draft = editorDrafts[node.id];
      if (node.type === "prompt") return String(node.data.agentPrompt || node.data.text || "");
      if (node.type === "media" && node.data.kind === "audio") return draft?.prompt || "";
      const persistedPrompt = typeof node.data.generation?.userPrompt === "string"
        ? node.data.generation.userPrompt
        : typeof node.data.editor?.draftPrompt === "string"
          ? node.data.editor.draftPrompt
          : String(node.data.generation?.prompt || node.data.prompt || "");
      const persistedVisiblePrompt = canvasNodeSupportsImagePresets(node)
        ? visibleImagePresetPrompt(
            persistedPrompt,
            node.data.generation?.presetId,
            customImagePresets,
          )
        : persistedPrompt;
      const rawPrompt = draft?.presetId && canvasNodeSupportsImagePresets(node)
        ? draft.prompt || ""
        : draft
          ? draft.prompt
          : persistedVisiblePrompt;
      return compiledCanvasLocalEditPrompt(node, rawPrompt, draft?.params);
    },
    [customImagePresets, editorDrafts],
  );

  const editorParamsFor = useCallback(
    (node: CanvasNode): CanvasGenerationParams | undefined => {
      const draft = editorDrafts[node.id];
      if (draft?.params) return draft.params;
      if (node.type === "prompt") return normalizeCreationSettings("text", node.data.params, runtime);
      if (node.type === "media" && node.data.kind === "audio") return undefined;
      const kind = node.data.kind === "video" ? "video" : "image";
      return copyCanvasGenerationParams(node.data.generation?.params || node.data.params, kind, runtime);
    },
    [editorDrafts, runtime],
  );

  const openImageEditor = useCallback(
    (node: CanvasNode, overrides?: { prompt?: string; params?: CanvasGenerationParams }) => {
      if (node.type !== "media" || node.data.kind !== "image") return;
      let params: CanvasGenerationParams | undefined;
      try {
        params = overrides?.params ? clone(overrides.params) : editorParamsFor(node);
      } catch {
        params = undefined;
      }
      setEditorDrafts((current) => ({
        ...current,
        [node.id]: {
          prompt: overrides?.prompt ?? editorPromptFor(node),
          params,
        },
      }));
      if (reuseDraft?.sourceNodeId !== node.id) setReuseDraft(null);
      setExpandedEditorId(node.id);
      setSelectedIds(new Set([node.id]));
      setSelectedGroupId(null);
      setMode("image");
      setLightbox(null);
    },
    [editorParamsFor, editorPromptFor, reuseDraft],
  );

  const toggleEditor = useCallback(
    (node: CanvasNode) => {
      if (node.type === "video-editor") {
        setExpandedEditorId(null);
        if (reuseDraft?.sourceNodeId === node.id) setReuseDraft(null);
        return;
      }
      if (expandedEditorId === node.id) {
        setExpandedEditorId(null);
        if (reuseDraft?.sourceNodeId === node.id) setReuseDraft(null);
        return;
      }
      const connectedReferences = incomingReferences(canvasCoreRef.current.document(), node.id);
      if (
        node.type === "media" &&
        node.data.url &&
        node.data.kind === "video" &&
        !shouldGenerateVideoInPlace(node, connectedReferences)
      ) {
        openReuseDraft(node);
        return;
      }
      if (canvasVideoTargetHasImageReference(canvasCoreRef.current.document(), node))
        setReuseDraft((current) => current?.sourceNodeId === node.id ? null : current);
      if (node.type === "media" && node.data.kind === "image") {
        openImageEditor(node);
        return;
      }
      if (node.type === "media" && node.data.kind === "audio") {
        openCanvasAudioPanel(node.id);
        return;
      }
      // A card can be draggable, so keep editor opening independent from the
      // drag gesture. Some persisted legacy nodes also carry partial params;
      // opening the editor must still work with a safe default in that case.
      let params: CanvasGenerationParams | undefined;
      try {
        params = editorParamsFor(node);
      } catch {
        params = undefined;
      }
      setEditorDrafts((current) => ({
        ...current,
        [node.id]: {
          prompt: editorPromptFor(node),
          params,
        },
      }));
      setExpandedEditorId(node.id);
      setSelectedIds(new Set([node.id]));
      setSelectedGroupId(null);
      setMode(node.type === "prompt" ? "text" : node.data.kind === "video" ? "video" : "image");
      setLightbox(null);
    },
    [editorParamsFor, editorPromptFor, expandedEditorId, openCanvasAudioPanel, openImageEditor, openReuseDraft, reuseDraft],
  );
  toggleEditorRef.current = toggleEditor;

  useEffect(() => {
    if (!pendingClickNodeId) return;
    const node = nodeById(canvasCoreRef.current.document(), pendingClickNodeId);
    setPendingClickNodeId(null);
    if (node && (expandedEditorId !== node.id || node.type === "video-editor")) toggleEditor(node);
  }, [expandedEditorId, pendingClickNodeId, toggleEditor]);

  const updateEditorPrompt = useCallback(
    (node: CanvasNode, value: string) => {
      if (node.type === "media" && node.data.kind === "audio") return;
      setEditorDrafts((current) => ({
        ...current,
        [node.id]: { ...current[node.id], prompt: value },
      }));
      const inPlaceVideo = canvasVideoTargetHasImageReference(canvasCoreRef.current.document(), node);
      if (reuseDraft?.sourceNodeId === node.id && !inPlaceVideo) {
        setReuseDraft((current) =>
          current?.sourceNodeId === node.id
            ? { ...current, prompt: value, dirty: true }
            : current,
        );
        return;
      }
      if (inPlaceVideo)
        setReuseDraft((current) => current?.sourceNodeId === node.id ? null : current);
      updateDoc((valueDoc) => ({
        ...valueDoc,
        nodes: valueDoc.nodes.map((item) => {
          if (item.id !== node.id) return item;
          if (item.type === "prompt")
            return {
              ...item,
              data: {
                ...item.data,
                text: value,
                agentPrompt: value,
                agentResponse: undefined,
                role: "Agent 输入",
                status: "idle",
                statusLabel: undefined,
                editor: { ...item.data.editor, draftPrompt: value, dirty: true },
              },
            };
          return {
            ...item,
            data: {
              ...item.data,
              prompt: value,
              ...(item.data.generation
                ? { generation: { ...item.data.generation, prompt: value, userPrompt: value } }
                : {}),
              editor: { ...item.data.editor, draftPrompt: value, dirty: true },
            },
          };
        }),
      }));
    },
    [reuseDraft, updateDoc],
  );

  const updateEditorParams = useCallback(
    (node: CanvasNode, settings: CreationSettings) => {
      if (node.type === "media" && node.data.kind === "audio") return;
      setEditorDrafts((current) => ({
        ...current,
        [node.id]: { ...current[node.id], prompt: editorPromptFor(node), params: clone(settings) },
      }));
      const inPlaceVideo = canvasVideoTargetHasImageReference(canvasCoreRef.current.document(), node);
      if (reuseDraft?.sourceNodeId === node.id && !inPlaceVideo) {
        setReuseDraft((current) =>
          current?.sourceNodeId === node.id
            ? { ...current, params: clone(settings), dirty: true }
            : current,
        );
        return;
      }
      if (inPlaceVideo)
        setReuseDraft((current) => current?.sourceNodeId === node.id ? null : current);
      updateDoc((valueDoc) => ({
        ...valueDoc,
        nodes: valueDoc.nodes.map((item) =>
          item.id === node.id
            ? {
                ...item,
                data: {
                  ...item.data,
                  params: clone(settings),
                  generation: item.data.generation
                    ? { ...item.data.generation, params: clone(settings) }
                    : item.data.generation,
                  editor: { ...item.data.editor, draftParams: clone(settings), dirty: true },
                },
              }
            : item,
        ),
      }));
      if (node.type !== "prompt") writeSharedCreationSettings(settings);
    },
    [editorPromptFor, reuseDraft, updateDoc],
  );

  const focusAgentDockNodes = useCallback(
    (ids: string[]) => {
      const targets = ids.filter((id) => Boolean(nodeById(canvasCoreRef.current.document(), id)));
      if (!targets.length) {
        /* 面板里的定位入口记的是节点 id：撤销或删除之后按钮还在，点了却没反应最让人迷惑。 */
        if (ids.length) notify("这些节点已经不在画布上了", "error");
        return;
      }
      setSelectedIds(new Set(targets));
      setSelectedGroupId(null);
      fitView(targets);
    },
    [fitView, notify],
  );
  /* 画布一侧的入口：选中节点后直接开面板并聚焦输入框，选中内容会自动成为上下文。 */
  const askAgentAboutSelection = useCallback(() => {
    if (!agentDockContext.nodeIds.length) notify("先在画布上选中要对 Agent 说的节点", "error");
    applyAgentDockOpen(true);
    setAgentDockFocusSignal((value) => value + 1);
  }, [agentDockContext.nodeIds.length, applyAgentDockOpen, notify]);
  /* 空白画布和快捷键的入口：不要求先选中，整张画布自动成为这次提问的上下文。 */
  const askAgentAboutCanvas = useCallback(() => {
    applyAgentDockOpen(true);
    setAgentDockFocusSignal((value) => value + 1);
  }, [applyAgentDockOpen]);
  /* 从面板拖出来的图片：落点就是松手的位置，和拖入文件、拖入资产是同一种手感。 */
  const dropAgentDockImage = useCallback(
    (payload: string, point: Point) => {
      let url = "";
      let revisedPrompt = "";
      let modelId = "";
      let modelName = "";
      let providerName = "";
      try {
        const parsed = JSON.parse(payload) as { url?: string; revisedPrompt?: string; modelId?: string; modelName?: string; providerName?: string };
        url = String(parsed?.url || "").trim();
        revisedPrompt = String(parsed?.revisedPrompt || "").trim();
        modelId = String(parsed?.modelId || "").trim();
        modelName = String(parsed?.modelName || "").trim();
        providerName = String(parsed?.providerName || "").trim();
      } catch {
        url = "";
      }
      if (!url) {
        notify("无法读取拖入的图片。", "error");
        return;
      }
      const draft = createMedia("image", url, "Agent 图片", point, {
        role: "Agent 生成结果",
        ...(modelName ? { model: modelName } : {}),
        ...(providerName ? { providerName } : {}),
        ...(revisedPrompt ? { prompt: revisedPrompt } : {}),
        ...(modelId ? {
          generation: {
            kind: "image",
            prompt: revisedPrompt || "Agent 图片",
            params: clone({ ...readSharedCreationSettings("image", runtime), model: modelId }),
            modelId,
            modelName: modelName || undefined,
            providerName: providerName || undefined,
          },
        } : {}),
      });
      const node = { ...draft, ...openNodePosition(point, draft) };
      commit((value) => ({ ...value, nodes: [...value.nodes, node] }));
      setSelectedIds(new Set([node.id]));
      setSelectedGroupId(null);
      setContextMenu(null);
      notify("已把这张图放到画布上");
    },
    [commit, notify, openNodePosition, runtime],
  );
  const applyAgentDockImages = useCallback(
    (
      images: AgentGeneratedImage[],
      meta: { prompt: string; model?: string; runContext?: CanvasAgentRunContext },
    ) => {
      const projectTask = captureProjectTask(meta.runContext?.canvasId);
      const { commit, readDocument, setSelectedIds, setSelectedGroupId } = projectTask;
      const incoming = images.filter((image) => Boolean(String(image.url || "").trim()));
      if (!incoming.length) return [];
      const runContext = meta.runContext;
      const anchor = runContext
        ? (runContext.anchorNodeId ? nodeById(readDocument(), runContext.anchorNodeId) || null : null)
        : selectedSingle || selectedNodes[0] || null;
      const origin = anchor
        ? { x: anchor.x, y: anchor.y }
        : screenToWorld(stageSize.width / 2, stageSize.height / 2);
      const anchorWidth = anchor ? nodeSize(anchor).w : 320;
      const imageSettings = readSharedCreationSettings("image", runtime);
      const referenceIds = runContext
        ? [...runContext.sourceNodeIds]
        : agentDockReferences.map((reference) => reference.nodeId || reference.id);
      const provenanceRelation = runContext?.operation === "edit" ? "edited_from" : "derived_from";
      const provenanceContext = runContext
        ? {
            taskId: runContext.runId,
            projectId: runContext.creativeProjectId,
            chatId: runContext.chatId,
            canvasId: runContext.canvasId,
          }
        : {
            projectId: agentWorkspaceContext.creativeProjectId,
            canvasId: agentWorkspaceContext.canvasId,
          };
      /* 落点和画布其它创建入口一致：躲开已有节点，同一批的兄弟节点之间也不互相压住。 */
      const placed: CanvasNode[] = [];
      const nodes = incoming.map((image, index) => {
        const desired = {
          x: origin.x + anchorWidth + 90 + (index % 2) * 350,
          y: origin.y + Math.floor(index / 2) * 280,
        };
        const draft = createMedia(
          "image",
          image.url,
          `Agent 图片 ${index + 1}`,
          desired,
          {
            role: "Agent 生成结果",
            ...(image.modelName ? { model: image.modelName } : {}),
            ...(image.providerName ? { providerName: image.providerName } : {}),
            generation: {
              kind: "image",
              prompt: image.batchPrompt || meta.prompt,
              ...(image.batchId ? { batchId: image.batchId } : {}),
              ...(image.batchIndex !== undefined ? { batchIndex: image.batchIndex } : {}),
              ...(image.batchTotal !== undefined ? { batchTotal: image.batchTotal } : {}),
              ...(image.batchPrompt ? { batchPrompt: image.batchPrompt } : {}),
              params: clone({ ...imageSettings, ...(image.modelId ? { model: image.modelId } : {}) }),
              ...(image.modelId ? { modelId: image.modelId } : {}),
              ...(image.modelName ? { modelName: image.modelName } : {}),
              ...(image.providerName ? { providerName: image.providerName } : {}),
              referenceIds,
              ...(runContext ? { operation: runContext.operation, taskId: runContext.runId } : {}),
              ...(anchor ? { parentNodeId: anchor.id } : {}),
              createdAt: Date.now(),
            },
            referenceOrder: referenceIds,
          },
        );
        const node = {
          ...draft,
          data: {
            ...draft.data,
            generation: draft.data.generation
              ? {
                  ...draft.data.generation,
                  provenance: provenanceDraftsForSources(referenceIds, provenanceRelation, {
                    ...provenanceContext,
                    nodeId: draft.id,
                  }).map((edge) => createProvenanceEdge({ ...edge, toId: draft.id })),
                }
              : draft.data.generation,
          },
          ...projectTask.placeNode(desired, draft, placed),
        };
        placed.push(node);
        return node;
      });
      if (!commit((value) => {
        let next = { ...value, nodes: [...value.nodes, ...nodes] };
        if (anchor)
          nodes.forEach((node) => {
            next = addEdge(next, anchor.id, node.id, "right", "left", "generated");
          });
        return next;
      })) return [];
      queueAgentProjectCheckpoint(
        runContext?.creativeProjectId || agentWorkspaceContext.creativeProjectId,
        projectTask.projectId,
        runContext?.runId,
        "images",
        readDocument(),
      );
      const appliedIds = nodes.map((node) => node.id);
      setSelectedIds(new Set(appliedIds));
      setSelectedGroupId(null);
      projectTask.ifActive(() => setContextMenu(null));
      void recordCanvasImages(incoming, {
        prompt: meta.prompt,
        source: "canvas",
        ...(anchor ? { parentId: anchor.id } : {}),
        ...(runContext ? { taskId: runContext.runId, chatId: runContext.chatId, projectId: runContext.creativeProjectId } : {}),
        ...(runContext?.references?.length ? {
          references: runContext.references.filter((reference) => Boolean(reference.url)).map((reference) => ({
            id: reference.nodeId || reference.id,
            name: reference.name,
            url: reference.url!,
            kind: reference.kind,
            ...(reference.mimeType ? { mimeType: reference.mimeType } : {}),
          })),
        } : {}),
        provenance: provenanceDraftsForSources(referenceIds, provenanceRelation, provenanceContext),
      });
      notify(runContext?.operation === "edit" && anchor
        ? `已基于选中节点完成修改，结果已生成并保留来源关系`
        : `已把 ${nodes.length} 张 Agent 图片加入画布`);
      projectTask.ifActive(() => fitView(appliedIds));
      return nodes.map((node) => node.id);
    },
    [captureProjectTask,
      agentDockReferences,
      commit,
      fitView,
      notify,
      openNodePosition,
      queueAgentProjectCheckpoint,
      runtime,
      screenToWorld,
      selectedNodes,
      selectedSingle,
      agentWorkspaceContext,
      stageSize.height,
      stageSize.width,
    ],
  );

  /** Apply a complete Agent canvas plan as one undoable transaction. */
  const applyAgentDockPlan = useCallback(
    (
      plan: CanvasAgentDockPlan,
      images: AgentGeneratedImage[] = [],
      runContext?: CanvasAgentRunContext,
    ): CanvasAgentDockPlanResult => {
      const projectTask = captureProjectTask(runContext?.canvasId);
      const { commit, readDocument, setSelectedIds, setSelectedGroupId } = projectTask;
      const validImages = images.filter((image) => Boolean(String(image.url || "").trim()));
      const plannedTargetIds = [...new Set((plan.targetNodeIds || []).filter(Boolean))];
      const targetIds = plannedTargetIds.filter((id) => Boolean(nodeById(readDocument(), id)));
      if (plannedTargetIds.length && targetIds.length !== plannedTargetIds.length) {
        notify("画布内容已经变化，原操作计划中的节点不再完整，已取消应用", "error");
        return { ids: [], error: "画布内容已经变化，请重新选择节点并生成操作计划" };
      }
      const targetSet = new Set(targetIds);
      const anchor = targetIds.length
        ? nodeById(readDocument(), targetIds[0])
        : runContext
          ? (runContext.anchorNodeId ? nodeById(readDocument(), runContext.anchorNodeId) || null : null)
          : selectedSingle || selectedNodes[0] || null;
      const imageSettings = readSharedCreationSettings("image", runtime);
      const referenceIds = runContext
        ? [...runContext.sourceNodeIds]
        : agentDockReferences.map((reference) => reference.nodeId || reference.id);
      const provenanceRelation = runContext?.operation === "edit" ? "edited_from" : "derived_from";
      const provenanceContext = runContext
        ? {
            taskId: runContext.runId,
            projectId: runContext.creativeProjectId,
            chatId: runContext.chatId,
            canvasId: runContext.canvasId,
          }
        : {
            projectId: agentWorkspaceContext.creativeProjectId,
            canvasId: agentWorkspaceContext.canvasId,
          };
      let next = readDocument();
      const created: CanvasNode[] = [];
      let duplicatedIds: string[] = [];
      let duplicatedGroupIds: string[] = [];
      let createdGroupId: string | null = null;
      let renamedGroup = false;
      let planChanged = false;

      if (plan.kind === "selection-command" && plan.command) {
        const command = plan.command;
        const selected = targetIds;
        if (command === "duplicate-selection") {
          const selectedSet = new Set(selected);
          const selectedForCopy = next.nodes.filter((node) => selectedSet.has(node.id));
          const branchOffsetX = selectedForCopy.length
            ? Math.max(...selectedForCopy.map((node) => node.x + nodeSize(node).w)) -
              Math.min(...selectedForCopy.map((node) => node.x)) +
              90
            : 48;
          const preserveGroupConnections = next.groups.some(
            (group) =>
              group.nodeIds.length >= 2 &&
              group.nodeIds.every((id) => selectedSet.has(id)),
          );
          const copies = duplicateCanvasNodes(
            next,
            selected,
            { x: branchOffsetX, y: 0 },
            true,
            preserveGroupConnections,
          );
          if (copies.nodes.length) {
            next = {
              ...next,
              nodes: [...next.nodes, ...copies.nodes],
              edges: [...next.edges, ...copies.edges],
              groups: [...next.groups, ...copies.groups],
            };
            duplicatedIds = copies.ids;
            duplicatedGroupIds = copies.groupIds;
            planChanged = true;
          }
        } else if (command === "group-selection") {
          const selectedSet = new Set(selected);
          const exactGroup = next.groups.find(
            (group) =>
              group.nodeIds.length === selectedSet.size &&
              group.nodeIds.every((id) => selectedSet.has(id)),
          );
          const requestedName = plan.groupName?.trim();
          if (exactGroup) {
            createdGroupId = exactGroup.id;
            if (requestedName && requestedName !== exactGroup.name) {
              next = createGroup(next, selected, requestedName);
              renamedGroup = true;
              planChanged = true;
            }
          } else {
            const splitsGroupToSingleton = next.groups.some((group) => {
              const selectedFromGroup = group.nodeIds.filter((id) => selectedSet.has(id));
              return (
                selectedFromGroup.length > 0 &&
                selectedFromGroup.length < group.nodeIds.length &&
                group.nodeIds.length - selectedFromGroup.length < 2
              );
            });
            if (splitsGroupToSingleton) {
              notify("该选区会拆散已有对象组，请先解组或把整组一起选中", "error");
              return { ids: [], error: "选区会使已有对象组只剩一个节点，未执行分组" };
            }
            const beforeGroupIds = new Set(next.groups.map((group) => group.id));
            const grouped = createGroup(next, selected, requestedName);
            const createdGroup = grouped.groups.find((group) => !beforeGroupIds.has(group.id));
            if (createdGroup) {
              next = grouped;
              createdGroupId = createdGroup.id;
              planChanged = true;
            }
          }
        } else if (command === "connect-selection") {
          for (let index = 1; index < selected.length; index += 1) {
            const result = connectCanvasNodesInDocument(
              next,
              selected[index - 1],
              selected[index],
              "right",
              "left",
              runtime,
            );
            if (!result.ok) {
              notify(`无法按顺序连接选中节点：${result.reason || "输入关系不兼容"}`, "error");
              return { ids: [], error: result.reason || "节点输入关系不兼容，未执行任何连线" };
            }
            planChanged = planChanged || result.document !== next;
            next = result.document;
          }
        } else if (command === "distribute-horizontal" || command === "distribute-vertical") {
          const result = distributeCanvasNodes(next, selected, command === "distribute-horizontal" ? "horizontal" : "vertical");
          if (result.changed) {
            planChanged = true;
            next = result.document;
          }
        } else {
          const alignment = {
            "align-left": "left",
            "align-center-x": "center-x",
            "align-right": "right",
            "align-top": "top",
            "align-center-y": "center-y",
            "align-bottom": "bottom",
          }[command] as CanvasAlignment;
          const result = alignCanvasNodes(next, selected, alignment);
          if (result.changed) {
            planChanged = true;
            next = result.document;
          }
        }

        if (plan.layout) {
          const layoutIds = command === "duplicate-selection" ? duplicatedIds : selected;
          const result = arrangeCanvas(next, layoutIds, plan.layout, { aspectRatio: 1.6 });
          planChanged = planChanged || result.changed;
          next = result.document;
        }

        if (!planChanged) {
          notify("当前选中节点已经符合这个操作，无需重复应用", "error");
          return { ids: [], error: "当前节点已经符合计划，无需重复应用" };
        }
      }

      if (validImages.length) {
        const origin = anchor
          ? { x: anchor.x, y: anchor.y }
          : screenToWorld(stageSize.width / 2, stageSize.height / 2);
        const anchorWidth = anchor ? nodeSize(anchor).w : 320;
        validImages.forEach((image, index) => {
          const desired = {
            x: origin.x + anchorWidth + 90 + (index % 2) * 350,
            y: origin.y + Math.floor(index / 2) * 280,
          };
          const batchIndex = image.batchIndex ?? index;
          const batchName = image.batchPrompt
            ? image.batchPrompt.replace(/\s+/g, " ").trim().slice(0, 24)
            : `Agent 图片 ${index + 1}`;
          const draft = createMedia("image", image.url, image.batchId ? `${batchIndex + 1}. ${batchName}` : batchName, desired, {
            role: "Agent 生成结果",
            ...(image.modelName ? { model: image.modelName } : {}),
            ...(image.providerName ? { providerName: image.providerName } : {}),
            generation: {
              kind: "image",
              prompt: image.batchPrompt || plan.sourcePrompt || "Agent 批量生成",
              ...(image.batchId ? { batchId: image.batchId } : {}),
              ...(image.batchIndex !== undefined ? { batchIndex: image.batchIndex } : {}),
              ...(image.batchTotal !== undefined ? { batchTotal: image.batchTotal } : {}),
              ...(image.batchPrompt ? { batchPrompt: image.batchPrompt } : {}),
              params: clone({ ...imageSettings, ...(image.modelId ? { model: image.modelId } : {}) }),
              ...(image.modelId ? { modelId: image.modelId } : {}),
              ...(image.modelName ? { modelName: image.modelName } : {}),
              ...(image.providerName ? { providerName: image.providerName } : {}),
              referenceIds,
              ...(runContext ? { operation: runContext.operation, taskId: runContext.runId } : {}),
              ...(anchor ? { parentNodeId: anchor.id } : {}),
              createdAt: Date.now(),
            },
            referenceOrder: referenceIds,
          });
          const withProvenance = referenceIds.length
            ? {
                ...draft,
                data: {
                  ...draft.data,
                  generation: draft.data.generation
                    ? {
                        ...draft.data.generation,
                        provenance: provenanceDraftsForSources(referenceIds, provenanceRelation, provenanceContext)
                          .map((edge) => createProvenanceEdge({ ...edge, toId: draft.id })),
                      }
                    : draft.data.generation,
                },
              }
            : draft;
          const placed = { ...withProvenance, ...projectTask.placeNode(desired, withProvenance, created) };
          created.push(placed);
        });
        next = { ...next, nodes: [...next.nodes, ...created] };
        if (anchor) {
          created.forEach((node) => {
            next = addEdge(next, anchor.id, node.id, "right", "left", "generated");
          });
        }
      }

      let affectedIds = plan.kind === "selection-command"
        ? duplicatedIds.length
          ? duplicatedIds
          : targetIds
        : created.map((node) => node.id);
      if (plan.kind === "layout-selection") {
        const selected = targetIds.length ? targetIds : undefined;
        const result = arrangeCanvas(next, selected, plan.layout, {
          aspectRatio: 1.6,
        });
        planChanged = planChanged || result.changed;
        next = result.document;
        affectedIds = result.arrangedIds;
      } else if (created.length && plan.layout) {
        const result = arrangeCanvas(next, created.map((node) => node.id), plan.layout, {
          aspectRatio: 1.6,
        });
        planChanged = true;
        next = result.document;
        affectedIds = result.arrangedIds;
      }

      if (!planChanged && !created.length) {
        notify("没有需要应用的画布变更", "error");
        return { ids: [], error: "没有检测到可应用的画布变更" };
      }
      if (!commit(() => next)) {
        return { ids: [], error: "画布已删除或保存失败，未应用操作" };
      }
      queueAgentProjectCheckpoint(
        runContext?.creativeProjectId || agentWorkspaceContext.creativeProjectId,
        projectTask.projectId,
        runContext?.runId,
        `plan:${plan.kind}:${plan.command || ""}:${plan.layout || ""}`,
        readDocument(),
      );
      if (created.length) {
        setSelectedIds(new Set(affectedIds));
        setSelectedGroupId(null);
        projectTask.ifActive(() => setContextMenu(null));
        void recordCanvasImages(validImages, {
          prompt: plan.sourcePrompt || "Agent 批量生成",
          source: "canvas",
          ...(anchor ? { parentId: anchor.id } : {}),
          ...(runContext ? { taskId: runContext.runId, chatId: runContext.chatId, projectId: runContext.creativeProjectId } : {}),
          ...(runContext?.references?.length ? {
            references: runContext.references.filter((reference) => Boolean(reference.url)).map((reference) => ({
              id: reference.nodeId || reference.id,
              name: reference.name,
              url: reference.url!,
              kind: reference.kind,
              ...(reference.mimeType ? { mimeType: reference.mimeType } : {}),
            })),
          } : {}),
          provenance: provenanceDraftsForSources(referenceIds, provenanceRelation, provenanceContext),
        });
        projectTask.ifActive(() => fitView(affectedIds.length ? affectedIds : targetIds));
      } else if (duplicatedIds.length) {
        setSelectedIds(new Set(duplicatedIds));
        setSelectedGroupId(
          duplicatedGroupIds.length === 1 ? duplicatedGroupIds[0] : null,
        );
        projectTask.ifActive(() => setContextMenu(null));
        projectTask.ifActive(() => fitView(duplicatedIds));
      } else if (targetIds.length) {
        setSelectedIds(targetSet);
        setSelectedGroupId(createdGroupId);
        projectTask.ifActive(() => fitView(targetIds));
      }
      notify(
        plan.kind === "batch-image-layout"
          ? `已完成 ${created.length} 张结果的一站式处理`
          : plan.command === "duplicate-selection"
            ? `已复制 ${duplicatedIds.length} 个对象为方案分支`
            : plan.command === "group-selection"
              ? renamedGroup
                ? `已将对象组重命名为「${plan.groupName}」`
                : `已创建对象组${plan.groupName ? `「${plan.groupName}」` : ""}`
              : "已完成画布整理",
      );
      return { ids: affectedIds.length ? affectedIds : targetIds };
    },
    [captureProjectTask, agentDockReferences, agentWorkspaceContext, commit, fitView, notify, openNodePosition, queueAgentProjectCheckpoint, runtime, screenToWorld, selectedNodes, selectedSingle, stageSize.height, stageSize.width],
  );
  const applyAgentCanvasPatch = useCallback((patch: CanvasPatch, runContext?: CanvasAgentRunContext): CanvasAgentDockPlanResult => {
    const projectTask = captureProjectTask(runContext?.canvasId);
    const { commit, readDocument, setSelectedIds, setSelectedGroupId } = projectTask;
    const validation = validateCanvasPatch(readDocument(), patch);
    if (!validation.ok) return { ids: [], error: validation.error };
    if (!commit((document) => applyCanvasPatch(document, patch))) return { ids: [], error: "画布已删除或保存失败，未应用操作" };
    queueAgentProjectCheckpoint(
      runContext?.creativeProjectId || agentWorkspaceContext.creativeProjectId,
      projectTask.projectId,
      runContext?.runId || patch.runId,
      `patch:${patch.operations.map((operation) => operation.op).join(",")}`,
      readDocument(),
    );
    const addedIds = patch.operations
      .filter((operation): operation is Extract<CanvasPatch["operations"][number], { op: "add_node" }> => operation.op === "add_node")
      .map((operation) => operation.node.id);
    if (addedIds.length) {
      setSelectedIds(new Set(addedIds));
      setSelectedGroupId(null);
      projectTask.ifActive(() => fitView(addedIds));
    }
    notify(`已应用 ${patch.operations.length} 个画布操作，可直接撤销`, "ok");
    return { ids: addedIds };
  }, [captureProjectTask, fitView, notify, queueAgentProjectCheckpoint, agentWorkspaceContext.creativeProjectId]);

  const applyAgentDockText = useCallback(
    (text: string, meta: { prompt: string; runContext?: CanvasAgentRunContext }) => {
      const projectTask = captureProjectTask(meta.runContext?.canvasId);
      const { commit, readDocument, setSelectedIds, setSelectedGroupId } = projectTask;
      const content = String(text || "").trim();
      if (!content) return [];
      const anchor = meta.runContext?.anchorNodeId
        ? nodeById(readDocument(), meta.runContext.anchorNodeId) || null
        : selectedSingle || selectedNodes[0] || null;
      const origin = anchor
        ? { x: anchor.x, y: anchor.y }
        : screenToWorld(stageSize.width / 2, stageSize.height / 2);
      const anchorWidth = anchor ? nodeSize(anchor).w : 290;
      const draft = createPrompt(
        { x: origin.x + anchorWidth + 90, y: origin.y },
        content,
      );
      const node: CanvasNode = {
        ...draft,
        ...projectTask.placeNode({ x: draft.x, y: draft.y }, draft),
        data: {
          ...draft.data,
          text: content,
          agentResponse: content,
          agentPrompt: meta.prompt,
          role: "Agent 回复",
          status: "completed" as const,
          statusLabel: "Agent 已回复",
        },
      };
      if (!commit((value) => {
        let next = { ...value, nodes: [...value.nodes, node] };
        if (anchor) next = addEdge(next, anchor.id, node.id, "right", "left", "generated");
        return next;
      })) return [];
      queueAgentProjectCheckpoint(
        meta.runContext?.creativeProjectId || agentWorkspaceContext.creativeProjectId,
        projectTask.projectId,
        meta.runContext?.runId,
        "text",
        readDocument(),
      );
      setSelectedIds(new Set([node.id]));
      setSelectedGroupId(null);
      projectTask.ifActive(() => setContextMenu(null));
      notify("已把 Agent 回复存成节点");
      /* 和「加入画布」一致：新节点默认落在选中节点右侧，不把视图挪过去就会被面板挡住。 */
      projectTask.ifActive(() => fitView([node.id]));
      return [node.id];
    },
    [captureProjectTask,
      agentWorkspaceContext.creativeProjectId,
      commit,
      fitView,
      notify,
      openNodePosition,
      queueAgentProjectCheckpoint,
      screenToWorld,
      selectedNodes,
      selectedSingle,
      stageSize.height,
      stageSize.width,
    ],
  );
  const addNodeReference = useCallback(
    (targetId: string, sourceId: string, requestedRole?: CanvasInputRole) => {
      connectCanvasNodes(sourceId, targetId, "right", "left", requestedRole);
    },
    [connectCanvasNodes],
  );

  const createProjectProgressNode = useCallback((kind: CanvasNodeCreationKind, sourceNodeIds?: string[], speechDraftText?: string) => {
    const before = canvasCoreRef.current.document();
    const existingIds = new Set(before.nodes.map((node) => node.id));
    setActivePanel(null);
    addNode(kind);
    const created = canvasCoreRef.current.document().nodes.find((node) => !existingIds.has(node.id));
    if (!created) return;
    const speechText = speechDraftText?.trim();
    if (kind === "audio" && speechText) {
      updateCanvasAudioDraft(created.id, { text: speechText, updatedAt: Date.now() });
    }
    const projectIntent = kind === "text" ? projectBrief?.intent?.trim() : "";
    if (projectIntent) {
      commit((value) => seedCanvasProjectIntent(value, created.id, projectIntent));
    }
    for (const sourceNodeId of sourceNodeIds || []) {
      if (nodeById(canvasCoreRef.current.document(), sourceNodeId)) connectCanvasNodes(sourceNodeId, created.id);
    }
  }, [addNode, commit, connectCanvasNodes, projectBrief?.intent, updateCanvasAudioDraft]);

  const scaffoldProject = useCallback(() => {
    const before = canvasCoreRef.current.document();
    if (before.nodes.length) {
      notify("当前画布已有节点，请继续使用项目进度中的分步操作", "error");
      return;
    }
    const steps = projectWorkflowScaffold(projectBrief?.deliverable || "auto");
    if (!steps.length) return;
    const origin = screenToWorld(
      Math.max(120, stageSize.width / 2 - 260),
      Math.max(120, stageSize.height / 2 - 150),
    );
    let next = before;
    const created: CanvasNode[] = steps.map((step, index) => {
      const position = { x: origin.x + index * 500, y: origin.y };
      const node = step.kind === "text"
        ? createPrompt(position, projectBrief?.intent?.trim() || "")
        : step.kind === "workflowImage"
          ? createGenerator("image", position, defaultCanvasGenerationParams("image", runtime))
          : step.kind === "workflowVideo"
            ? createGenerator("video", position, defaultCanvasGenerationParams("video", runtime))
            : step.kind === "audio"
              ? createEmptyMedia("audio", position)
              : createVideoEditorNode(position);
      next = { ...next, nodes: [...next.nodes, node] };
      return node;
    });
    for (let index = 1; index < created.length; index += 1) {
      const source = created[index - 1];
      const target = created[index];
      // Audio is an independent source until it has a real output. The editor
      // also waits for completed media, so it stays visible as the next step.
      if (target.data.kind === "audio" || target.type === "video-editor") continue;
      const connected = connectCanvasNodesInDocument(next, source.id, target.id, "right", "left", runtime);
      if (connected.ok) next = connected.document;
    }
    commit(() => next);
    const ids = created.map((node) => node.id);
    setSelectedIds(new Set(ids));
    setSelectedGroupId(null);
    setActivePanel(null);
    fitView(ids);
    addLog(`已按${projectBrief?.deliverable || "自动"}交付目标搭建 ${created.length} 步项目骨架`);
    notify(`已搭建 ${created.length} 步项目流程骨架，接下来填充提示词并生成`, "ok");
  }, [addLog, commit, fitView, notify, projectBrief?.deliverable, projectBrief?.intent, runtime, screenToWorld, stageSize.height, stageSize.width]);

  const startProjectDraft = useCallback(() => {
    setActivePanel(null);
    setAgentDockDraftPrompt(canvasProjectDraftPrompt(projectBrief));
    setAgentDockDraftPromptKey((value) => value + 1);
    applyAgentDockOpen(true);
    setAgentDockFocusSignal((value) => value + 1);
  }, [applyAgentDockOpen, projectBrief]);

  const lockVideoInputMode = useCallback(
    (node: CanvasNode) => {
      if (node.data.kind !== "video") return;
      updateDoc((value) => updateCanvasVideoModeAuto(value, node.id, false));
    },
    [updateDoc],
  );

  const restoreAutomaticVideoInputMode = useCallback(
    (targetId: string) => {
      updateDoc((value) => updateCanvasVideoModeAuto(value, targetId, true));
      notify("已恢复自动匹配，视频节点会按当前图片数量切换模式。", "ok");
    },
    [notify, updateDoc],
  );

  const removeNodeReference = useCallback(
    (targetId: string, sourceId: string) => {
      const next = removeCanvasReference(canvasCoreRef.current.document(), targetId, sourceId);
      if (next !== canvasCoreRef.current.document()) commit(() => next);
    },
    [commit],
  );

  const addEditorReferenceFiles = useCallback(
    async (targetId: string, files: File[]) => {
      const projectTask = captureProjectTask();
      const { commit, readDocument } = projectTask;
      const target = nodeById(readDocument(), targetId);
      if (!target || !files.length) return;
      if (target.type === "media" && target.data.kind === "audio") {
        notify("音频节点请使用“添加音频”或“替换音频”，不能添加生成参考。", "error");
        return;
      }
      const existing = incomingContext(readDocument(), targetId).filter(isCanvasMentionableNode).length;
      if (existing >= 16) return notify("参考图最多 16 张。", "error");
      const nodes: CanvasNode[] = [];
      let optimizedImageCount = 0;
      for (const [index, file] of files.slice(0, 16 - existing).entries()) {
        try {
          if (isCanvasTextReferenceFile(file)) {
            if (file.size > 2 * 1024 * 1024) throw new Error(`${file.name} 超过 2MB，请先拆分文件`);
            const text = await file.text();
            if (!text.trim()) throw new Error(`${file.name} 没有可读取的文字内容`);
            const prompt = createPrompt(
              { x: target.x - nodeSize(target).w - 90, y: target.y + index * 230 },
              text,
            );
            nodes.push({
              ...prompt,
              data: {
                ...prompt.data,
                name: file.name || "文本引用",
                role: "文本引用",
                mimeType: file.type || "text/plain;charset=utf-8",
              },
            });
            continue;
          }
          const asset = await uploadCanvasAsset(file);
          if (asset.kind === "image" && asset.optimized) optimizedImageCount += 1;
          if (target.data.kind === "image" && asset.kind !== "image") {
            notify("图片节点只接受图片参考。", "error");
            continue;
          }
          nodes.push(
            createMedia(asset.kind, asset.url, asset.name, {
              x: target.x - nodeSize(target).w - 90,
              y: target.y + index * 230,
            }, {
              role: "参考素材",
              assetId: asset.id,
              mimeType: asset.mime,
              ...defaultMediaParams(asset.kind, runtime),
            }),
          );
        } catch (error) {
          notify(error instanceof Error ? error.message : "参考素材上传失败。", "error");
        }
      }
      if (!nodes.length) return;
      const rejected: string[] = [];
      const accepted = new Set<string>();
      commit((value) => {
        let next = { ...value, nodes: [...value.nodes, ...nodes] };
        nodes.forEach((node) => {
          const result = connectCanvasNodesInDocument(next, node.id, targetId, "right", "left", runtime);
          if (result.ok) {
            next = result.document;
            accepted.add(node.id);
          } else rejected.push(result.reason || `${node.data.name || "素材"}无法接入`);
        });
        // Keep rejected uploads on the canvas so a capability/limit failure
        // never silently discards a user's local image. The notice explains
        // that the node is not connected and can be retried after switching
        // model/mode.
        return next;
      });
      if (rejected.length && !accepted.size) {
        notify(rejected[0], "error");
        return;
      }
      notify(
        optimizedImageCount
          ? `已自动优化 ${optimizedImageCount} 张图片后上传，已添加 ${accepted.size} 个参考素材`
          : `已添加 ${accepted.size} 张参考素材${rejected.length ? `，${rejected.length} 张未接入` : ""}`,
      );
      if (rejected.length) addLog(`有 ${rejected.length} 张上传素材未接入目标节点`);
    },
    [captureProjectTask, addLog, commit, notify, runtime],
  );

  const replaceMediaNode = useCallback(async (nodeId: string, file: File) => {
    const projectTask = captureProjectTask();
    const asset = await replaceCanvasMediaFile({
      nodeId,
      file,
      readDocument: projectTask.readDocument,
      commit: projectTask.commit,
      waitForPersistence: projectTask.waitForPersistence,
      uploadAsset: uploadCanvasAsset,
    });
    addLog(`已替换${asset.kind === "video" ? "视频" : "图片"}素材：${file.name}`);
    projectTask.setReuseDraft((current) => current?.sourceNodeId === nodeId ? null : current);
    projectTask.ifActive(() => {
      setEditorDrafts((current) => {
        const draft = current[nodeId];
        const params = withoutCanvasMediaMask(draft?.params);
        return draft && params !== draft.params ? { ...current, [nodeId]: { ...draft, params } } : current;
      });
      notify("素材已替换，节点与连线已保留，可撤销此操作");
    });
  }, [addLog, captureProjectTask, notify]);

  const replaceAudioNode = useCallback(
    async (nodeId: string, file: File, speechGeneration?: CanvasAudioGenerationMeta) => {
      const projectTask = captureProjectTask();
      const { commit, readDocument } = projectTask;
      const node = nodeById(readDocument(), nodeId);
      if (!node || node.type !== "media" || node.data.kind !== "audio") return false;
      if (!isCanvasAudioFile(file)) {
        notify("音频节点只接受音频文件。", "error");
        return false;
      }
      try {
        const asset = await uploadCanvasAsset(file);
        const committed = await commit((value) => ({
          ...value,
          nodes: value.nodes.map((item) => {
            if (item.id !== nodeId || item.type !== "media" || item.data.kind !== "audio") return item;
            const {
              generation: _generation,
              params: _params,
              model: _model,
              prompt: _prompt,
              jobId: _jobId,
              progress: _progress,
              processingStartedAt: _processingStartedAt,
              durationMs: _durationMs,
              speechDraft: _speechDraft,
              speechGenerations: _speechGenerations,
              ...baseData
            } = item.data;
            const persistedSpeechGeneration = speechGeneration
              ? { ...speechGeneration, url: asset.url, name: asset.name || file.name || "AI配音", assetId: asset.id }
              : undefined;
            const speechHistory = canvasAudioSpeechHistory(item.data.speechGeneration, _speechGenerations, persistedSpeechGeneration);
            return {
              ...item,
              data: {
                ...baseData,
                kind: "audio",
                url: asset.url,
                name: asset.name || file.name || "音频素材",
                role: "参考素材",
                status: "completed",
                statusLabel: "音频素材",
                assetId: asset.id,
                sourceAssetId: asset.id,
                mimeType: asset.mime || file.type || undefined,
                ...(persistedSpeechGeneration ? { speechGeneration: persistedSpeechGeneration, speechGenerations: speechHistory } : speechHistory ? { speechGenerations: speechHistory } : {}),
              },
            };
          }),
        }));
        const triggerId = speechGeneration
          ? speechCheckpointTriggerId(nodeId, speechGeneration.createdAt)
          : "";
        if (committed && triggerId && projectTask.isActive() && currentProject?.projectId && activeProjectId) {
          queueAutomaticProjectCheckpoint(currentProject.projectId, activeProjectId, [triggerId]);
        }
        notify(node.data.url ? "音频已替换，原有视频连线已保留" : "音频已添加，可连接到视频节点");
        return true;
      } catch (error) {
        notify(error instanceof Error ? error.message : "音频上传失败，原音频未改变。", "error");
        return false;
      }
    },
    [activeProjectId, captureProjectTask, commit, currentProject?.projectId, notify, queueAutomaticProjectCheckpoint],
  );

  const runEditorGeneration = useCallback(
    (
      node: CanvasNode,
      options?: Pick<CanvasGenerationRequest, "useCurrentImageAsReference" | "presetId" | "presetName" | "userPrompt" | "excludedProjectReferenceAssetIds">,
    ) => {
      if (node.type === "media" && node.data.kind === "audio") {
        notify("音频节点是独立素材输入，请将它连接到视频节点后生成。", "error");
        return;
      }
      const currentNode = nodeById(canvasCoreRef.current.document(), node.id) || node;
      if (currentNode.type === "upscale" && checkCanvasUpscaleResult(currentNode.id)) return;
      const inPlaceVideo = canvasVideoTargetHasImageReference(canvasCoreRef.current.document(), currentNode);
      if (reuseDraft?.sourceNodeId === currentNode.id && !inPlaceVideo) {
        const draft = cloneReuseDraft(reuseDraft);
        setExpandedEditorId(null);
        setReuseDraft(null);
        void runReuseGeneration(draft, options);
        return;
      }
      if (currentNode.type === "upscale") {
        void runUpscaleNodeRef.current?.(currentNode);
        return;
      }
      if (inPlaceVideo)
        setReuseDraft((current) => current?.sourceNodeId === currentNode.id ? null : current);
      const draft = editorDrafts[currentNode.id];
      const params = draft?.params ? clone(draft.params) : editorParamsFor(currentNode);
      const prompt = editorPromptFor(currentNode);
      const userPrompt = typeof options?.userPrompt === "string" ? options.userPrompt : prompt;
      const supportsImagePresets = canvasNodeSupportsImagePresets(currentNode) && currentNode.data.kind === "image";
      const hasDraftPresetSelection = Boolean(
        draft && Object.prototype.hasOwnProperty.call(draft, "presetId"),
      );
      const presetId = supportsImagePresets
        ? hasDraftPresetSelection
          ? draft?.presetId
          : options?.presetId || currentNode.data.generation?.presetId
        : undefined;
      const presetName = supportsImagePresets
        ? hasDraftPresetSelection
          ? draft?.presetName
          : options?.presetName || currentNode.data.generation?.presetName
        : undefined;
      const effectivePrompt = supportsImagePresets
        ? resolveImagePresetPrompt(userPrompt, presetId, customImagePresets)
        : userPrompt;
      const generationRequest: CanvasGenerationRequest = {
        nodeId: currentNode.id,
        prompt: effectivePrompt,
        userPrompt,
        ...(params ? { params } : {}),
        ...(presetId ? { presetId } : {}),
        ...(presetName ? { presetName } : {}),
        ...(options?.useCurrentImageAsReference !== undefined
          ? { useCurrentImageAsReference: options.useCurrentImageAsReference }
          : {}),
        ...(options?.excludedProjectReferenceAssetIds?.length ? { excludedProjectReferenceAssetIds: options.excludedProjectReferenceAssetIds } : {}),
      };
      if (draft) {
        commit((valueDoc) => ({
          ...valueDoc,
          nodes: valueDoc.nodes.map((item) =>
            item.id === currentNode.id
              ? {
                  ...item,
                  data: {
                    ...item.data,
                    ...(item.type === "prompt" ? { text: userPrompt, agentPrompt: userPrompt } : { prompt: userPrompt }),
                    ...(draft.params ? { params: clone(draft.params) } : {}),
                    ...(item.type === "media" && item.data.generation
                      ? {
                          generation: {
                            ...item.data.generation,
                            prompt: effectivePrompt,
                            userPrompt,
                            presetId,
                            presetName,
                            ...(draft.params ? { params: clone(draft.params) } : {}),
                          },
                        }
                      : {}),
                    editor: { ...item.data.editor, dirty: false, draftPrompt: userPrompt, draftParams: draft.params },
                  },
                }
              : item,
          ),
        }));
      }
      setSelectedIds(new Set([currentNode.id]));
      setSelectedGroupId(null);
      setMode(currentNode.type === "prompt" ? "text" : currentNode.data.kind === "video" ? "video" : "image");
      setExpandedEditorId(null);
      void runGenerationRef.current?.(generationRequest);
    },
    [checkCanvasUpscaleResult, commit, customImagePresets, editorDrafts, editorParamsFor, editorPromptFor, notify, reuseDraft, runReuseGeneration],
  );

  const updateUpscaleParams = useCallback((node: CanvasNode, params: CanvasUpscaleParams) => {
    if (node.type !== "upscale") return;
    const prompt = params.prompt || "Upscale this image";
    updateDoc((value) => ({ ...value, nodes: value.nodes.map((item) => item.id === node.id ? { ...item, data: { ...item.data, params: clone(params), prompt, generation: item.data.generation ? { ...item.data.generation, params: clone(params), prompt } : item.data.generation } } : item) }));
  }, [updateDoc]);

  const retryVariant = useCallback(
    (generatorId: string, variantIndex: number) => {
      void runVariantBatch(generatorId, [variantIndex]);
    },
    [runVariantBatch],
  );

  const retryFailedVariants = useCallback(
    (generatorId: string) => {
      const generator = nodeById(canvasCoreRef.current.document(), generatorId);
      if (!generator || generator.type !== "generator") return;
      const failedIndices = variantStatesFor(generator)
        .map((state, index) => (state.status === "failed" ? index : -1))
        .filter((index) => index >= 0);
      void runVariantBatch(generatorId, failedIndices);
    },
    [runVariantBatch],
  );

  const applyCanvasMask = useCallback(
    async (maskDataUrl: string, coverage = 0, prompt?: string, annotations: LocalEditAnnotation[] = [], feather = 0, moveSourceMaskDataUrl?: string) => {
      const projectTask = captureProjectTask();
      const { updateDoc, readDocument, setSelectedIds, setSelectedGroupId, setReuseDraft } = projectTask;
      const node = maskNodeId
        ? nodeById(readDocument(), maskNodeId)
        : undefined;
      if (!isCanvasReadyImageSource(node)) {
        projectTask.ifActive(() => setMaskNodeId(null));
        return;
      }
      const isUpscaleResult = node.type === "upscale";
      try {
        const existingDraft =
          reuseDraft?.sourceNodeId === node.id
            ? cloneReuseDraft(reuseDraft)
            : reuseDraftFromNode(
                node,
                isUpscaleResult ? [] : canvasImageReferencesForContinuation(readDocument(), node.id)
                  .map((node) => createCanvasReferenceDraft(node))
                  .filter((reference): reference is CanvasReferenceDraft => Boolean(reference)),
                isUpscaleResult
                  ? defaultCanvasGenerationParams("image", runtime)
                  : copyCanvasGenerationParams(node.data.generation?.params || node.data.params, "image", runtime),
              );
        if (!existingDraft)
          throw new Error("当前节点没有完整生成参数，无法使用局部编辑。");
        const uploaded = await uploadCanvasAsset(
          canvasFileFromDataUrl(maskDataUrl, `mask-${node.id}.png`),
        );
        const moveSourceMask = moveSourceMaskDataUrl
          ? await uploadCanvasAsset(canvasFileFromDataUrl(moveSourceMaskDataUrl, `move-source-mask-${node.id}.png`))
          : undefined;
        const currentNode = nodeById(readDocument(), node.id);
        if (!isCanvasReadyImageSource(currentNode) || currentNode.data.url !== node.data.url) {
          throw new Error("当前图片已变化，请重新打开局部编辑。");
        }
        const liveDraft = isUpscaleResult ? undefined : editorDrafts[node.id];
        const settings = copyCanvasGenerationParams(
          liveDraft?.params || existingDraft.params,
          "image",
          runtime,
        ) as ImageCreationSettings;
        const maskFeather = Math.max(0, Math.min(48, Math.round(Number(feather) || 0)));
        const params = {
          ...settings,
          mask: {
            assetId: uploaded.id,
            url: uploaded.url,
            ...(moveSourceMask ? { moveSourceMaskAssetId: moveSourceMask.id, moveSourceMaskUrl: moveSourceMask.url } : {}),
            ...(annotations.length ? { annotations } : {}),
            feather: maskFeather,
          },
        } satisfies ImageCreationSettings;
        const nextPrompt = compileLocalEditPrompt(
          prompt?.trim() || liveDraft?.prompt?.trim() || existingDraft.prompt,
          annotations,
        );
        const maskCoverage = Math.max(0, Math.min(1, coverage));
        const mask: CanvasMaskState = {
          assetId: uploaded.id,
          url: uploaded.url,
          ...(moveSourceMask ? { moveSourceMaskAssetId: moveSourceMask.id, moveSourceMaskUrl: moveSourceMask.url } : {}),
          status: "pending",
          coverage: maskCoverage,
          ...(annotations.length ? { annotations } : {}),
          feather: maskFeather,
          createdAt: node.data.mask?.createdAt || Date.now(),
          updatedAt: Date.now(),
        };
        updateDoc((value) => isUpscaleResult ? setCanvasUpscaleResultMask(value, node.id, mask) : ({
          ...value,
          nodes: value.nodes.map((item) =>
            item.id === node.id
              ? {
                  ...item,
                  data: {
                    ...item.data,
                    prompt: nextPrompt,
                    mask,
                    params: clone(params),
                    editor: { ...item.data.editor, dirty: true, draftPrompt: nextPrompt, draftParams: clone(params) },
                    ...(item.data.generation
                      ? {
                          generation: {
                            ...item.data.generation,
                            prompt: nextPrompt,
                            userPrompt: nextPrompt,
                            params: clone(params),
                          },
                        }
                      : {}),
                  },
                }
              : item,
          ),
        }));
        if (isUpscaleResult) {
          setReuseDraft({ ...existingDraft, operation: "edit", prompt: nextPrompt, params, dirty: true });
          projectTask.ifActive(() => setMode("image"));
        } else {
          projectTask.ifActive(() => setEditorDrafts((current) => ({
            ...current,
            [node.id]: {
              ...current[node.id],
              prompt: nextPrompt,
              params: clone(params),
              dirty: true,
            },
          })));
          projectTask.ifActive(() => setCurrentImageReferenceByNode((current) =>
            current[node.id] === true ? current : { ...current, [node.id]: true },
          ));
          setReuseDraft((current) => current?.sourceNodeId === node.id
            ? { ...current, prompt: nextPrompt, params: clone(params), dirty: true }
            : current);
        }
        // Return to the image dock so the saved mask can be submitted immediately.
        projectTask.ifActive(() => setExpandedEditorId(node.id));
        setSelectedIds(new Set([node.id]));
        setSelectedGroupId(null);
        projectTask.ifActive(() => setLightbox(null));
        projectTask.ifActive(() => setMaskNodeId(null));
        notify(
          `局部编辑范围已保存（覆盖 ${Math.round(maskCoverage * 100)}%），点击生成即可创建右侧新图；原图保持不变`,
          "ok",
        );
      } catch (error) {
        notify(
          error instanceof Error ? error.message : "局部编辑范围保存失败",
          "error",
        );
      }
    },
    [captureProjectTask, editorDrafts, maskNodeId, notify, reuseDraft, runtime],
  );

  const removeCanvasMask = useCallback(
    (node: CanvasNode) => {
      if (node.data.kind !== "image") return;
      if (node.type === "upscale") {
        updateDoc((value) => setCanvasUpscaleResultMask(value, node.id, undefined));
        const reference = createCanvasReferenceDraft(node);
        setReuseDraft((current) => current?.sourceNodeId === node.id && current.operation === "edit"
          ? {
              ...current,
              operation: "generate",
              params: canvasImageParamsWithoutMask(current.params, runtime),
              references: reference ? addReferenceDrafts(current.references, [reference]).references : current.references,
              dirty: true,
            }
          : current);
        notify("局部编辑范围已移除，下一次生成不会再携带局部编辑");
        return;
      }
      if (node.type !== "media") return;
      const cleanedParams = canvasImageParamsWithoutMask(
        editorDrafts[node.id]?.params ||
          node.data.generation?.params ||
          node.data.params,
        runtime,
      );
      updateDoc((value) => ({
        ...value,
        nodes: value.nodes.map((item) =>
          item.id === node.id
            ? {
                ...item,
                data: {
                  ...item.data,
                  mask: undefined,
                  params: clone(cleanedParams),
                  ...(item.data.generation
                    ? {
                        generation: {
                          ...item.data.generation,
                          params: clone(cleanedParams),
                        },
                      }
                    : {}),
                },
              }
            : item,
        ),
      }));
      setEditorDrafts((current) => ({
        ...current,
        [node.id]: {
          ...current[node.id],
          prompt:
            current[node.id]?.prompt ||
            String(node.data.generation?.prompt || node.data.prompt || ""),
          params: clone(cleanedParams),
        },
      }));
      if (reuseDraft?.sourceNodeId === node.id)
        setReuseDraft((current) =>
          current?.sourceNodeId === node.id
            ? { ...current, params: clone(cleanedParams), dirty: true }
            : current,
        );
      notify("局部编辑范围已移除，下一次生成不会再携带局部编辑");
    },
    [editorDrafts, notify, reuseDraft, runtime, updateDoc],
  );

  const createUpscaleFromSource = useCallback((sourceOverride?: CanvasNode) => {
    const source = sourceOverride || selectedSingle;
    if (!source || !isCanvasReadyImageSource(source))
      return notify("请先选择一张已完成的图片", "error");
    const draft = createUpscaleNode({ x: source.x + nodeSize(source).w + 90, y: source.y });
    const next = addEdge({ ...canvasCoreRef.current.document(), nodes: [...canvasCoreRef.current.document().nodes, draft] }, source.id, draft.id, "right", "left", "manual", "upscale-image");
    if (next === canvasCoreRef.current.document()) return notify("无法连接超分节点", "error");
    commit(() => next);
    setSelectedIds(new Set([draft.id]));
    setSelectedGroupId(null);
    setExpandedEditorId(draft.id);
    setLightbox(null);
    notify("已创建超分节点，请设置参数后提交");
  }, [commit, notify, selectedSingle]);

  const runAngleGeneration = useCallback(async (nodeId: string, input: AngleGenerationInput) => {
    const projectTask = captureProjectTask();
    const { updateDoc, readDocument, setSelectedIds, setSelectedGroupId } = projectTask;
    const angleNode = nodeById(readDocument(), nodeId);
    if (!angleNode || angleNode.type !== "angle") {
      notify("角度控制节点已不存在，请重新选择。", "error");
      return;
    }
    const source = incomingReferences(readDocument(), nodeId).find((item) => isCanvasReadyImageSource(item));
    const sourceReference = canvasAngleReference(source, isCanvasReadyImageSource);
    if (!source || !sourceReference) {
      notify("角度控制节点需要一张已完成的图片输入。", "error");
      return;
    }
    if (generationKeysRef.current.has(nodeId)) {
      notify("这个角度控制任务正在生成，请稍候。", "error");
      return;
    }

    const taskId = uid("angle-task");
    const startedAt = Date.now();
    const controller = new AbortController();
    angleAbortControllersRef.current.set(nodeId, controller);
    const existingAngle = angleNode.data.angle || normalizeCanvasAngleParams();
    const viewpoint = input.camera.viewpoint;
    const angle: CanvasAngleParams = {
      ...existingAngle,
      kind: "angle",
      camera: clone(input.camera),
      cameraStart: input.cameraStart ? clone(input.cameraStart) : null,
      subjectType: viewpoint?.subjectType || existingAngle.subjectType,
      cameraMode: viewpoint?.mode || existingAngle.cameraMode,
      lighting: viewpoint?.lighting ? clone(viewpoint.lighting) : existingAngle.lighting,
      angleNote: input.note,
      angleGuide: Boolean(input.guideReference),
      output: clone(input.output),
      referenceNodeId: source.id,
      referenceMedia: {
        id: source.id,
        name: sourceReference.name,
        url: sourceReference.url,
        ...(source.data.assetId ? { assetId: String(source.data.assetId) } : {}),
      },
    };
    const baseParams = normalizeCreationSettings(
      "image",
      angleNode.data.generation?.params || null,
      runtime,
    ) as ImageCreationSettings;
    const params: ImageCreationSettings = {
      ...baseParams,
      kind: "image",
      model: input.camera.modelId || "auto",
      aspect: input.output.aspectRatio || "自定义",
      customAspectWidth: input.output.width,
      customAspectHeight: input.output.height,
      sizeMode: "custom",
      width: input.output.width,
      height: input.output.height,
      count: 1,
      quality: "自动",
      outputFormat: "png",
      backgroundMode: "auto",
      mask: undefined,
    };
    generationKeysRef.current.add(nodeId);
    setGenerationKeys(new Set(generationKeysRef.current));
    updateDoc((value) => ({
      ...value,
      nodes: value.nodes.map((node) => node.id === nodeId
        ? {
            ...node,
            data: {
              ...node.data,
              angle,
              status: "running" as const,
              statusLabel: "角度结果生成中",
              processingStartedAt: startedAt,
              jobId: taskId,
            },
          }
        : node),
    }));

    try {
      const references = [
        { url: sourceReference.url || "", name: sourceReference.name },
        ...(input.guideReference
          ? [{ url: input.guideReference.dataUrl || input.guideReference.url || "", name: "空间构图导引" }]
          : []),
      ].filter((reference) => reference.url);
      const response = await runTrackedCanvasImageRequest({
        taskId,
        imageOperation: "edit",
        prompt: input.prompt,
        model: input.camera.modelId,
        count: 1,
        aspect: input.output.aspectRatio,
        resolution: "自动",
        quality: "自动",
        sizeMode: "custom",
        width: input.output.width,
        height: input.output.height,
        outputFormat: "png",
        camera: input.camera,
        cameraStart: input.cameraStart,
        angleNote: input.note,
        angleGuide: Boolean(input.guideReference),
        references,
        signal: controller.signal,
      });
      if (controller.signal.aborted) throw controller.signal.reason || new Error("角度任务已取消");
      const image = response.images?.[0];
      if (!image?.url) throw new Error("服务端没有返回角度结果图片。");
      const outputPosition = {
        x: angleNode.x + nodeSize(angleNode).w + 100,
        y: angleNode.y,
      };
      const outputDraft = createMedia("image", image.url, "角度控制结果", outputPosition, {
        role: "角度控制结果",
        model: response.model?.name || input.camera.modelId || "自动模型",
        status: "completed",
        statusLabel: "角度结果已完成",
        generation: {
          kind: "image",
          prompt: input.prompt,
          params: clone(params),
          operation: "edit",
          referenceIds: [source.id],
          parentNodeId: nodeId,
          sourceImageNodeId: source.id,
          sourceImageUrl: sourceReference.url,
          sourceImageAssetId: source.data.assetId ? String(source.data.assetId) : undefined,
          taskId,
          createdAt: startedAt,
          durationMs: Math.max(0, Date.now() - startedAt),
          angle,
        },
        referenceOrder: [source.id],
      });
      const output = {
        ...outputDraft,
        ...projectTask.placeNode(outputPosition, outputDraft),
      };
      updateDoc((value) => ({
        ...value,
        nodes: value.nodes
          .map((node) => node.id === nodeId
            ? {
                ...node,
                data: {
                  ...node.data,
                  status: "completed" as const,
                  statusLabel: "已生成结果，可再次调整",
                  processingStartedAt: undefined,
                  jobId: undefined,
                },
              }
            : node,
          )
          .concat(output),
        edges: [
          ...value.edges,
          {
            id: uid("edge"),
            source: nodeId,
            target: output.id,
            sourcePort: "right" as const,
            targetPort: "left" as const,
            kind: "lineage" as const,
          },
        ],
      }));
      setSelectedIds(new Set([output.id]));
      setSelectedGroupId(null);
      notify("角度结果已写入画布");
      addLog(`角度控制生成完成：${output.id}`);
    } catch (error) {
      if (controller.signal.reason === CANVAS_ANGLE_OWNER_REMOVED) return;
      const message = controller.signal.aborted
        ? "角度任务已取消，可重试"
        : error instanceof Error ? error.message : "角度控制生成失败";
      if (isCanvasImageWaitStopped(error)) {
        updateDoc((value) => ({
          ...value,
          nodes: value.nodes.map((node) => node.id === nodeId
            ? { ...node, data: { ...node.data, status: "running" as const, statusLabel: "已停止等待，服务商可能仍在生成" } }
            : node),
        }));
        notify(error.message);
        addLog(`角度控制已停止等待：${error.taskId}`);
        return;
      }
      if (isCanvasBackgroundTaskError(error)) {
        updateDoc((value) => ({
          ...value,
          nodes: value.nodes.map((node) => node.id === nodeId
            ? { ...node, data: { ...node.data, status: "running" as const, statusLabel: "服务商已接收，等待结果" } }
            : node),
        }));
        notify("服务商已接收角度任务，结果会自动写入画布");
        addLog("角度任务仍在服务商处理中");
        return;
      }
      updateDoc((value) => ({
        ...value,
        nodes: value.nodes.map((node) => node.id === nodeId
          ? {
              ...node,
              data: {
                ...node.data,
                status: "failed" as const,
                statusLabel: message,
                processingStartedAt: undefined,
                jobId: undefined,
              },
            }
          : node),
      }));
      notify(message, "error");
      addLog(`角度控制生成失败：${message}`);
    } finally {
      releaseCanvasAngleGeneration(nodeId, controller, angleAbortControllersRef.current, generationKeysRef.current);
      setGenerationKeys(new Set(generationKeysRef.current));
    }
  }, [captureProjectTask, addLog, notify, openNodePosition, runTrackedCanvasImageRequest, runtime, updateDoc]);

  const runImageAngleGeneration = useCallback(async (
    sourceNodeId: string,
    input: AngleGenerationInput,
    options?: {
      createPendingNode?: boolean;
      onResult?: (url: string) => void;
      onError?: (message: string) => void;
    },
  ) => {
    const projectTask = captureProjectTask();
    const { updateDoc, commit, readDocument, setSelectedIds, setSelectedGroupId } = projectTask;
    const source = nodeById(readDocument(), sourceNodeId);
    const sourceReference = canvasAngleReference(source, isCanvasReadyImageSource);
    if (!source || !isCanvasReadyImageSource(source) || !sourceReference) {
      notify("生成新视角需要一张已完成的图片。", "error");
      return;
    }
    const generationKey = `angle-image-${sourceNodeId}`;
    if (generationKeysRef.current.has(generationKey)) {
      notify("这个视角任务正在生成，请稍候。", "error");
      return;
    }

    const taskId = uid("angle-task");
    const startedAt = Date.now();
    const controller = new AbortController();
    angleAbortControllersRef.current.set(generationKey, controller);
    const viewpoint = input.camera.viewpoint;
    const angle: CanvasAngleParams = {
      kind: "angle",
      camera: clone(input.camera),
      cameraStart: input.cameraStart ? clone(input.cameraStart) : null,
      subjectType: viewpoint?.subjectType || "unknown",
      cameraMode: viewpoint?.mode || "object-orbit",
      lighting: viewpoint?.lighting ? clone(viewpoint.lighting) : normalizeCanvasAngleParams().lighting,
      angleNote: input.note,
      angleGuide: Boolean(input.guideReference),
      output: clone(input.output),
      referenceNodeId: source.id,
      referenceMedia: {
        id: source.id,
        name: sourceReference.name,
        url: sourceReference.url,
        ...(source.data.assetId ? { assetId: String(source.data.assetId) } : {}),
      },
    };
    const baseParams = normalizeCreationSettings(
      "image",
      source.data.generation?.params || null,
      runtime,
    ) as ImageCreationSettings;
    const params: ImageCreationSettings = {
      ...baseParams,
      kind: "image",
      model: input.camera.modelId || "auto",
      aspect: input.output.aspectRatio || "自定义",
      customAspectWidth: input.output.width,
      customAspectHeight: input.output.height,
      sizeMode: "custom",
      width: input.output.width,
      height: input.output.height,
      count: 1,
      quality: "自动",
      outputFormat: "png",
      backgroundMode: "auto",
      mask: undefined,
    };
    generationKeysRef.current.add(generationKey);
    setGenerationKeys(new Set(generationKeysRef.current));

    const outputPosition = {
      x: source.x + nodeSize(source).w + 100,
      y: source.y,
    };
    const createPendingNode = options?.createPendingNode !== false;
    const pendingOutput = createPendingNode ? createMedia("image", "", "角度控制结果", outputPosition, {
      role: "角度控制结果",
      model: input.camera.modelId || "自动模型",
      params: clone(params),
      status: "running",
      statusLabel: "角度结果生成中",
      processingStartedAt: startedAt,
      jobId: taskId,
      generation: {
        kind: "image",
        prompt: input.prompt,
        params: clone(params),
        operation: "edit",
        referenceIds: [source.id],
        parentNodeId: source.id,
        sourceImageNodeId: source.id,
        sourceImageUrl: sourceReference.url,
        sourceImageAssetId: source.data.assetId ? String(source.data.assetId) : undefined,
        taskId,
        createdAt: startedAt,
        angle,
      },
      referenceOrder: [source.id],
    }) : null;
    const pendingOutputPositioned = pendingOutput
      ? { ...pendingOutput, ...projectTask.placeNode(outputPosition, pendingOutput) }
      : null;
    const pendingOutputId = pendingOutputPositioned?.id || null;
    if (pendingOutputPositioned && pendingOutputId) {
      commit((value) => ({
        ...value,
        nodes: [...value.nodes, pendingOutputPositioned],
        edges: [
          ...value.edges,
          {
            id: uid("edge"),
            source: source.id,
            target: pendingOutputId,
            sourcePort: "right" as const,
            targetPort: "left" as const,
            kind: "lineage" as const,
          },
        ],
      }));
      setSelectedIds(new Set([pendingOutputId]));
      setSelectedGroupId(null);
      // The transient workbench is only a parameter editor. Once submitted, the
      // ordinary image node owns the task and remains visible while it runs.
      setAngleImageNodeId((current) => current === sourceNodeId ? null : current);
      angleAbortControllersRef.current.set(pendingOutputId, controller);
    }

    try {
      const references = [
        { url: sourceReference.url || "", name: sourceReference.name },
        ...(input.guideReference
          ? [{ url: input.guideReference.dataUrl || input.guideReference.url || "", name: "空间构图导引" }]
          : []),
      ].filter((reference) => reference.url);
      const response = await runTrackedCanvasImageRequest({
        taskId,
        imageOperation: "edit",
        prompt: input.prompt,
        model: input.camera.modelId,
        count: 1,
        aspect: input.output.aspectRatio,
        resolution: "自动",
        quality: "自动",
        sizeMode: "custom",
        width: input.output.width,
        height: input.output.height,
        outputFormat: "png",
        camera: input.camera,
        cameraStart: input.cameraStart,
        angleNote: input.note,
        angleGuide: Boolean(input.guideReference),
        references,
        signal: controller.signal,
      });
      if (controller.signal.aborted) throw controller.signal.reason || new Error("角度任务已取消");
      const image = response.images?.[0];
      if (!image?.url) throw new Error("服务端没有返回角度结果图片。");
      const outputDraft = createMedia("image", image.url, "角度控制结果", outputPosition, {
        role: "角度控制结果",
        model: response.model?.name || input.camera.modelId || "自动模型",
        status: "completed",
        statusLabel: "角度结果已完成",
        generation: {
          kind: "image",
          prompt: input.prompt,
          params: clone(params),
          operation: "edit",
          referenceIds: [source.id],
          parentNodeId: source.id,
          sourceImageNodeId: source.id,
          sourceImageUrl: sourceReference.url,
          sourceImageAssetId: source.data.assetId ? String(source.data.assetId) : undefined,
          taskId,
          createdAt: startedAt,
          durationMs: Math.max(0, Date.now() - startedAt),
          angle,
        },
        referenceOrder: [source.id],
      });
      const output = {
        ...outputDraft,
        ...projectTask.placeNode(outputPosition, outputDraft),
      };
      if (pendingOutputId) {
        updateDoc((value) => ({
          ...value,
          nodes: value.nodes.map((node) => node.id === pendingOutputId
            ? {
                ...node,
                w: output.w,
                h: output.h,
                data: {
                  ...node.data,
                  ...output.data,
                  url: image.url,
                  status: "completed" as const,
                  statusLabel: "角度结果已完成",
                  processingStartedAt: undefined,
                  jobId: undefined,
                },
              }
            : node),
        }));
        setSelectedIds(new Set([pendingOutputId]));
      } else {
        commit((value) => ({
          ...value,
          nodes: [...value.nodes, output],
          edges: [
            ...value.edges,
            {
              id: uid("edge"),
              source: source.id,
              target: output.id,
              sourcePort: "right" as const,
              targetPort: "left" as const,
              kind: "lineage" as const,
            },
          ],
        }));
        setSelectedIds(new Set([output.id]));
      }
      setSelectedGroupId(null);
      notify("新视角结果已写入画布");
      addLog(`图片节点视角生成完成：${pendingOutputId || "全景工作台"}`);
      options?.onResult?.(image.url);
    } catch (error) {
      if (controller.signal.reason === CANVAS_ANGLE_OWNER_REMOVED) return;
      const message = controller.signal.aborted
        ? "角度任务已取消，可重试"
        : error instanceof Error ? error.message : "角度控制生成失败";
      if (isCanvasImageWaitStopped(error)) {
        if (pendingOutputId) {
          updateDoc((value) => ({
            ...value,
            nodes: value.nodes.map((node) => node.id === pendingOutputId
              ? { ...node, data: { ...node.data, status: "running" as const, statusLabel: "已停止等待，服务商可能仍在生成" } }
              : node),
          }));
        }
        notify(error.message);
        addLog(`图片节点视角已停止等待：${error.taskId}`);
        return;
      }
      if (isCanvasBackgroundTaskError(error)) {
        if (pendingOutputId) {
          updateDoc((value) => ({
            ...value,
            nodes: value.nodes.map((node) => node.id === pendingOutputId
              ? { ...node, data: { ...node.data, status: "running" as const, statusLabel: "服务商已接收，等待结果" } }
              : node),
          }));
        }
        notify("服务商已接收角度任务，结果会自动写入画布");
        addLog("图片节点视角任务仍在服务商处理中");
        return;
      }
      if (pendingOutputId) {
        updateDoc((value) => ({
          ...value,
          nodes: value.nodes.map((node) => node.id === pendingOutputId
            ? {
                ...node,
                data: {
                  ...node.data,
                  status: "failed" as const,
                  statusLabel: message,
                  processingStartedAt: undefined,
                  jobId: undefined,
                  generation: node.data.generation
                    ? {
                        ...node.data.generation,
                        error: message,
                        durationMs: Math.max(0, Date.now() - startedAt),
                      }
                    : node.data.generation,
                },
              }
            : node),
        }));
      }
      notify(message, "error");
      addLog(`图片节点视角生成失败：${pendingOutputId || "全景工作台"}：${message}`);
      options?.onError?.(message);
    } finally {
      releaseCanvasAngleGeneration(generationKey, controller, angleAbortControllersRef.current, generationKeysRef.current);
      setGenerationKeys(new Set(generationKeysRef.current));
    }
  }, [captureProjectTask, addLog, commit, customImagePresets, notify, openNodePosition, runTrackedCanvasImageRequest, runtime, updateDoc]);

  const cancelAngleGeneration = useCallback((nodeId: string) => {
    const controller = angleAbortControllersRef.current.get(nodeId);
    if (!controller) return;
    controller.abort();
  }, []);

  const updateCanvasAngleDraft = useCallback((nodeId: string, draft: AngleConsoleDraft) => {
    updateDoc((value) => {
      const angleNode = nodeById(value, nodeId);
      if (!angleNode || angleNode.type !== "angle") return value;
      const referenceNode = incomingReferences(value, nodeId).find((item) => isCanvasReadyImageSource(item));
      const nextAngle: CanvasAngleParams = {
        ...draft,
        kind: "angle",
        referenceNodeId: referenceNode?.id,
        referenceMedia: referenceNode
          ? {
              id: referenceNode.id,
              name: referenceNode.data.name,
              url: referenceNode.data.url,
              ...(referenceNode.data.assetId ? { assetId: String(referenceNode.data.assetId) } : {}),
            }
          : undefined,
      };
      if (JSON.stringify(angleNode.data.angle || null) === JSON.stringify(nextAngle)) return value;
      return {
        ...value,
        nodes: value.nodes.map((node) => node.id === nodeId
          ? { ...node, data: { ...node.data, angle: nextAngle } }
          : node),
      };
    });
  }, [updateDoc]);

  const handleCanvasAngleDraftChange = useCallback((draft: AngleConsoleDraft) => {
    if (!angleNodeId) return;
    updateCanvasAngleDraft(angleNodeId, draft);
  }, [angleNodeId, updateCanvasAngleDraft]);

  const saveImageAngleAsNode = useCallback((draft: AngleConsoleDraft) => {
    if (!angleImageNodeId) return;
    const source = nodeById(canvasCoreRef.current.document(), angleImageNodeId);
    const sourceReference = canvasAngleReference(source, isCanvasReadyImageSource);
    if (!source || !isCanvasReadyImageSource(source) || !sourceReference) {
      notify("当前图片已不可用，无法保存角度控制节点。", "error");
      return;
    }
    const angle: CanvasAngleParams = {
      ...draft,
      kind: "angle",
      referenceNodeId: source.id,
      referenceMedia: {
        id: source.id,
        name: sourceReference.name,
        url: sourceReference.url,
        ...(source.data.assetId ? { assetId: String(source.data.assetId) } : {}),
      },
    };
    const position = { x: source.x + nodeSize(source).w + 90, y: source.y };
    const draftNode = createAngleNode(position, angle);
    const connected = connectCanvasNodesInDocument(
      { ...canvasCoreRef.current.document(), nodes: [...canvasCoreRef.current.document().nodes, draftNode] },
      source.id,
      draftNode.id,
      "right",
      "left",
      runtime,
    );
    if (!connected.ok) {
      notify(connected.reason || "无法保存角度控制节点。", "error");
      return;
    }
    commit(() => connected.document);
    setSelectedIds(new Set([draftNode.id]));
    setSelectedGroupId(null);
    setAngleImageNodeId(null);
    setAngleNodeId(draftNode.id);
    notify("已保存为角度控制节点");
  }, [angleImageNodeId, commit, notify, runtime]);

  const openImageOperations = useCallback((node: CanvasNode) => {
    if ((node.type !== "media" && node.type !== "upscale") || node.data.kind !== "image" || !node.data.url)
      return notify("请先选择一张已完成的图片", "error");
    setImageEditorNodeId(node.id);
    setQuickToolbarNodeId(null);
    setExpandedEditorId(null);
    setSelectedIds(new Set([node.id]));
    setSelectedGroupId(null);
    setLightbox(null);
  }, [notify]);

  const composeSourcesForGroup = useCallback((groupId: string) => {
    const group = groupById(canvasCoreRef.current.document(), groupId);
    if (!group) return null;
    const memberOrder = new Map(group.nodeIds.map((id, index) => [id, index]));
    const sources = group.nodeIds
      .map((id) => nodeById(canvasCoreRef.current.document(), id))
      .filter(
        (node): node is CanvasNode =>
          Boolean(
            node &&
              isCanvasReferenceableNode(node) &&
              node.data.kind === "image" &&
              node.data.url,
          ),
      )
      .sort(
        (left, right) =>
          left.y - right.y ||
          left.x - right.x ||
          (memberOrder.get(left.id) || 0) - (memberOrder.get(right.id) || 0),
      )
      .map((node, canvasIndex) => ({
        id: node.id,
        url: String(node.data.url),
        name: String(node.data.name || node.id),
        canvasIndex,
        groupIndex: memberOrder.get(node.id) || 0,
      } satisfies CanvasGroupComposeSource));
    return { group, sources };
  }, []);

  const openComposeDialog = useCallback((groupId: string) => {
    if (composingGroupId) return;
    const result = composeSourcesForGroup(groupId);
    if (!result || result.sources.length < 2) {
      notify("组内至少需要 2 张可用图片才能宫格拼接", "error");
      return;
    }
    setComposeDialogGroupId(groupId);
    setComposeDialogSources(result.sources);
    setContextMenu(null);
    setArrangeGroupMenuOpen(false);
  }, [composingGroupId, composeSourcesForGroup, notify]);

  const composeCanvasGroup = useCallback(async (
    groupId: string,
    settings: CanvasGroupComposeSettings,
  ): Promise<boolean> => {
    const projectTask = captureProjectTask();
    const { commit, readDocument, setSelectedIds, setSelectedGroupId } = projectTask;
    if (composingGroupId) return false;
    const sourceResult = composeSourcesForGroup(groupId);
    if (!sourceResult || sourceResult.sources.length < 2) {
      notify("组内至少需要 2 张可用图片才能宫格拼接", "error");
      return false;
    }
    const { group, sources } = sourceResult;
    const sourceById = new Map(sources.map((source) => [source.id, source]));
    const customSources = settings.sourceOrderIds?.length
      ? settings.sourceOrderIds
          .map((id) => sourceById.get(id))
          .filter((source): source is CanvasGroupComposeSource => Boolean(source))
      : [];
    const customIds = new Set(customSources.map((source) => source.id));
    const orderedSources = customSources.length
      ? [...customSources, ...sources.filter((source) => !customIds.has(source.id))]
      : [...sources].sort((left, right) =>
          settings.order === "group"
            ? left.groupIndex - right.groupIndex
            : left.canvasIndex - right.canvasIndex,
        );
    const sourceIds = orderedSources.map((source) => source.id);
    const sourceUrls = orderedSources.map((source) => source.url);
    const groupNodeIds = [...group.nodeIds];
    const sourceSnapshot = new Map(sourceIds.map((id, index) => [id, sourceUrls[index]]));
    const stillMatchesGroup = () => {
      const currentGroup = groupById(readDocument(), groupId);
      return Boolean(
        currentGroup &&
          currentGroup.nodeIds.length === groupNodeIds.length &&
          currentGroup.nodeIds.every((id, index) => id === groupNodeIds[index]) &&
          sourceIds.every(
            (id) =>
              currentGroup.nodeIds.includes(id) &&
              String(nodeById(readDocument(), id)?.data.url || "") === sourceSnapshot.get(id),
          ),
      );
    };
    const renderOptions: CanvasImageGridCompositeOptions = {
      layoutMode: settings.layoutMode,
      columns: settings.columns,
      cellSize: settings.cellSize,
      gap: settings.gap,
      maxEdge: settings.maxEdge,
      background: settings.background,
      fit: settings.fit,
      cropPosition: settings.cropPosition,
      cropOffsets: settings.cropOffsets,
    };

    setComposingGroupId(groupId);
    try {
      const rendered = await renderCanvasImageGridComposite(sourceUrls, renderOptions);
      if (!stillMatchesGroup()) throw new Error("宫格拼接期间组内内容发生了变化，请重试");
      const groupBoundsValue = groupBounds(readDocument(), groupId);
      const asset = await uploadCanvasAsset(
        new File([rendered.blob], `${group.name}-宫格拼接.png`, { type: "image/png" }),
      );
      if (!stillMatchesGroup()) throw new Error("宫格拼接期间组内内容发生了变化，请重试");

      const sourceWithImageParams = orderedSources
        .map((source) => nodeById(readDocument(), source.id))
        .find((node) => node?.type === "media" && node.data.kind === "image");
      const sourceParams =
        sourceWithImageParams?.data.generation?.params ||
        sourceWithImageParams?.data.params ||
        defaultCanvasGenerationParams("image", runtime);
      const resultName = `${group.name} · 宫格拼接`;
      const imageOperation: CanvasImageOperationMeta = {
        operation: "grid-compose",
        sourceNodeIds: sourceIds,
        inputWidth: rendered.size.width,
        inputHeight: rendered.size.height,
        outputWidth: rendered.size.width,
        outputHeight: rendered.size.height,
        params: {
          columns: rendered.layout.columns,
          rows: rendered.layout.rows,
          cellSize: rendered.layout.cellSize,
          gap: rendered.layout.gap,
          scale: rendered.layout.scale,
          maxEdge: settings.maxEdge || 6144,
          background: rendered.layout.background,
          fit: rendered.layout.fit,
          cropPosition: rendered.layout.cropPosition,
          cropOffsets: JSON.stringify(rendered.layout.cropOffsets),
          order: settings.order,
        },
        createdAt: Date.now(),
      };
      const result = {
        ...createMedia(
          "image",
          asset.url,
          resultName,
          { x: groupBoundsValue.x + groupBoundsValue.w + 90, y: groupBoundsValue.y },
          {
            kind: "image",
            role: "宫格拼接结果",
            status: "completed",
            statusLabel: "本地宫格拼接结果",
            assetId: asset.id,
            sourceAssetId: asset.id,
            mimeType: asset.mime,
            autoFit: true,
            nativeWidth: rendered.size.width,
            nativeHeight: rendered.size.height,
            imageOperation,
            params: clone(sourceParams),
            generation: {
              kind: "image",
              prompt: "宫格拼接",
              params: clone(sourceParams),
              operation: "edit",
              referenceIds: sourceIds,
              createdAt: Date.now(),
            },
          },
        ),
        ...mediaCardSizeForRatio(
          rendered.size.width / Math.max(1, rendered.size.height),
          "image",
        ),
      };
      const positioned = {
        ...result,
        ...projectTask.placeNode({ x: result.x, y: result.y }, result),
      };
      const lineageEdges: CanvasEdge[] = sourceIds.map((sourceId) => ({
        id: uid("edge"),
        source: sourceId,
        target: positioned.id,
        sourcePort: "right",
        targetPort: "left",
        kind: "lineage",
      }));
      commit((value) => ({
        ...value,
        nodes: [...value.nodes, positioned],
        edges: [...value.edges, ...lineageEdges],
      }));
      setSelectedIds(new Set([positioned.id]));
      setSelectedGroupId(null);
      projectTask.ifActive(() => setQuickToolbarNodeId(null));
      projectTask.ifActive(() => setExpandedEditorId(null));
      projectTask.ifActive(() => setLightbox(null));
      notify(`已将 ${orderedSources.length} 张图片拼接为宫格图片`);
      addLog(`宫格拼接完成：${group.name} · ${orderedSources.length} 张`);
      return true;
    } catch (error) {
      notify(error instanceof Error ? error.message : "宫格拼接失败", "error");
      return false;
    } finally {
      setComposingGroupId((current) => (current === groupId ? null : current));
    }
  }, [captureProjectTask, addLog, commit, composingGroupId, composeSourcesForGroup, notify, openNodePosition, runtime]);

  const saveImageOperation = useCallback(async (request: CanvasImageEditorSaveRequest) => {
    const projectTask = captureProjectTask();
    const { commit, readDocument, setSelectedIds, setSelectedGroupId } = projectTask;
    const source = imageEditorNodeId
      ? nodeById(readDocument(), imageEditorNodeId)
      : undefined;
    if (!source || (source.type !== "media" && source.type !== "upscale") || source.data.kind !== "image" || !source.data.url)
      throw new Error("当前图片节点已不存在，请重新选择图片");

    const sourceDataUrl = await asDataUrl(String(source.data.url));
    const sourceParams = source.type === "upscale"
      ? defaultCanvasGenerationParams("image", runtime)
      : source.data.generation?.params || source.data.params || defaultCanvasGenerationParams("image", runtime);
    const sourceName = String(source.data.name || "图片");
    const createdAt = Date.now();
    const operationLabel = request.operation === "outpaint"
      ? "扩图"
      : request.operation === "resize"
        ? "缩放"
        : request.operation === "crop"
          ? "裁切"
          : request.operation === "grid"
            ? "宫格切分"
            : "镜像-旋转";

    if (request.operation === "grid") {
      const outputs = await renderCanvasImageGrid(sourceDataUrl, request.inputSize, request.lines);
      if (outputs.length < 2) throw new Error("宫格至少需要生成 2 个切片");
      const assets = [] as Array<{ asset: Awaited<ReturnType<typeof uploadCanvasAsset>>; size: ImageSize }>;
      for (const output of outputs) {
        const asset = await uploadCanvasAsset(new File([output.blob], `${sourceName}-宫格-${assets.length + 1}.png`, { type: "image/png" }));
        assets.push({ asset, size: output.size });
      }
      let next: CanvasDocument = { ...readDocument() };
      const createdNodes: CanvasNode[] = [];
      const edges: CanvasEdge[] = [];
      for (const [index, output] of assets.entries()) {
        const column = index % Math.max(1, request.lines.vertical.length + 1);
        const row = Math.floor(index / Math.max(1, request.lines.vertical.length + 1));
        const outputSize = mediaCardSizeForRatio(output.size.width / output.size.height, "image");
        const meta: CanvasImageOperationMeta = {
          operation: "grid",
          sourceNodeId: source.id,
          inputWidth: request.inputSize.width,
          inputHeight: request.inputSize.height,
          outputWidth: output.size.width,
          outputHeight: output.size.height,
          params: { lines: [...request.lines.vertical, ...request.lines.horizontal] },
          createdAt,
        };
        const draft = {
          ...createMedia("image", output.asset.url, `${sourceName} · 宫格 ${index + 1}`, {
            x: source.x + nodeSize(source).w + 90 + column * (outputSize.w + 24),
            y: source.y + row * (outputSize.h + 24),
          }, {
          role: "宫格切分结果",
          status: "completed",
          statusLabel: "本地宫格切分结果",
          assetId: output.asset.id,
          sourceAssetId: output.asset.id,
          mimeType: output.asset.mime,
          autoFit: true,
          nativeWidth: output.size.width,
          nativeHeight: output.size.height,
          imageOperation: meta,
          generation: {
            kind: "image",
            prompt: "",
            params: clone(sourceParams),
            operation: "edit",
            referenceIds: [source.id],
            parentNodeId: source.id,
            createdAt,
          },
          }),
          ...outputSize,
        };
        const positioned = {
          ...draft,
          ...projectTask.placeNode({ x: draft.x, y: draft.y }, draft, createdNodes),
        };
        createdNodes.push(positioned);
        edges.push({ id: uid("edge"), source: source.id, target: positioned.id, sourcePort: "right", targetPort: "left", kind: "lineage" });
      }
      next = { ...next, nodes: [...next.nodes, ...createdNodes], edges: [...next.edges, ...edges] };
      next = createGroup(next, createdNodes.map((node) => node.id), "宫格切分");
      const group = next.groups.at(-1);
      commit(() => next);
      setSelectedIds(new Set(createdNodes.map((node) => node.id)));
      setSelectedGroupId(group?.id || null);
      projectTask.ifActive(() => setImageEditorNodeId(null));
      notify(`已生成 ${createdNodes.length} 个宫格切片，并自动成组`);
      addLog(`图片宫格切分完成：${sourceName} · ${createdNodes.length} 张`);
      return;
    }

    const rendered = request.operation === "outpaint"
      ? await renderCanvasImageOperation(sourceDataUrl, { operation: "outpaint", margins: request.margins })
      : request.operation === "resize"
        ? await renderCanvasImageOperation(sourceDataUrl, { operation: "resize", width: request.target.width, height: request.target.height })
        : request.operation === "crop"
          ? await renderCanvasImageOperation(sourceDataUrl, { operation: "crop", rect: request.rect })
          : await renderCanvasImageOperation(sourceDataUrl, { operation: "transform", rotation: request.rotation, flipX: request.flipX, flipY: request.flipY });
    const asset = await uploadCanvasAsset(
      new File([rendered.blob], `${sourceName}-${operationLabel}.png`, { type: "image/png" }),
      { preservePixels: request.operation === "outpaint" },
    );
    const outputSize = mediaCardSizeForRatio(rendered.size.width / rendered.size.height, "image");
    const metaParams: CanvasImageOperationMeta["params"] = request.operation === "outpaint"
      ? { top: request.margins.top, right: request.margins.right, bottom: request.margins.bottom, left: request.margins.left }
      : request.operation === "resize"
        ? { longEdge: Math.max(request.target.width, request.target.height) }
        : request.operation === "crop"
          ? { x: request.rect.x, y: request.rect.y, width: request.rect.width, height: request.rect.height, aspect: request.aspect }
          : { rotation: request.rotation, flipX: request.flipX, flipY: request.flipY };
    const imageOperation: CanvasImageOperationMeta = {
      operation: request.operation,
      sourceNodeId: source.id,
      inputWidth: rendered.sourceRect?.width ?? request.inputSize.width,
      inputHeight: rendered.sourceRect?.height ?? request.inputSize.height,
      outputWidth: rendered.size.width,
      outputHeight: rendered.size.height,
      ...(request.operation === "outpaint"
        ? {
            sourceRect: rendered.sourceRect,
          }
        : {}),
      ...(request.operation === "outpaint" ? { prompt: request.prompt } : {}),
      params: metaParams,
      createdAt,
    };
    const resultName = `${sourceName} · ${operationLabel}`;
    const resultData = {
      kind: "image" as const,
      url: asset.url,
      name: resultName,
      role: `${operationLabel}结果`,
      status: "completed" as const,
      statusLabel: `本地${operationLabel}结果`,
      assetId: asset.id,
      sourceAssetId: asset.id,
      mimeType: asset.mime,
      autoFit: source.data.autoFit !== false,
      nativeWidth: rendered.size.width,
      nativeHeight: rendered.size.height,
      imageOperation,
      ...(request.operation === "outpaint" ? { mask: undefined, maskApplied: undefined, maskSourceNodeId: undefined } : {}),
      ...(request.operation === "outpaint" ? { prompt: request.prompt } : {}),
      ...(source.data.params || source.data.generation?.params ? { params: clone(sourceParams) } : {}),
      generation: {
        kind: "image" as const,
        prompt: request.operation === "outpaint" ? request.prompt : `本地${operationLabel}`,
        params: clone(sourceParams),
        operation: request.operation === "outpaint" ? "extend" as const : "edit" as const,
        referenceIds: [source.id],
        parentNodeId: source.id,
        createdAt,
      },
    };
    if (request.saveMode === "replace") {
      commit((value) => ({
        ...value,
        nodes: value.nodes.map((node) => node.id === source.id ? { ...node, ...(source.data.autoFit !== false ? outputSize : {}), data: { ...node.data, ...resultData } } : node),
      }));
      setSelectedIds(new Set([source.id]));
      notify(`已${operationLabel}并覆盖当前节点`);
      addLog(`图片${operationLabel}完成并覆盖：${sourceName}`);
    } else {
      const draft = {
        ...createMedia("image", asset.url, resultName, {
          x: source.x + nodeSize(source).w + 90,
          y: source.y,
        }, resultData),
        ...outputSize,
      };
      const positioned = { ...draft, ...projectTask.placeNode({ x: draft.x, y: draft.y }, draft) };
      const next: CanvasDocument = {
        ...readDocument(),
        nodes: [...readDocument().nodes, positioned],
        edges: [...readDocument().edges, { id: uid("edge"), source: source.id, target: positioned.id, sourcePort: "right", targetPort: "left", kind: "lineage" }],
      };
      commit(() => next);
      setSelectedIds(new Set([positioned.id]));
      notify(`已${operationLabel}并生成新节点`);
      addLog(`图片${operationLabel}完成：${sourceName}`);
    }
    projectTask.ifActive(() => setImageEditorNodeId(null));
  }, [captureProjectTask, addLog, commit, imageEditorNodeId, notify, openNodePosition, runtime]);

  const createVideoClip = useCallback(async (draft: CanvasVideoClipState) => {
    const projectTask = captureProjectTask();
    const { commit, readDocument, setSelectedIds, setSelectedGroupId } = projectTask;
    const source = videoClipEditorNodeId
      ? nodeById(readDocument(), videoClipEditorNodeId)
      : undefined;
    if (
      !source ||
      source.type !== "media" ||
      source.data.kind !== "video" ||
      !source.data.url
    ) {
      notify("当前视频节点已不存在，请重新打开剪辑", "error");
      return;
    }
    const sourceDurationMs = Number(source.data.sourceDurationMs || source.data.durationMs);
    const sourceDuration = Number.isFinite(sourceDurationMs) && sourceDurationMs > 0
      ? sourceDurationMs / 1000
      : undefined;
    const clip = normalizeCanvasVideoClipState(draft, sourceDuration);
    if (!clip || clip.endTime <= clip.startTime) {
      notify("剪辑范围无效，请调整开始和结束时间", "error");
      return;
    }
    const sourceName = String(source.data.name || "视频");
    let renderedBlob: Blob;
    try {
      const response = await fetch(String(source.data.url), { cache: "no-store" });
      if (!response.ok) throw new Error(`无法读取原视频：HTTP ${response.status}`);
      const sourceBlob = await response.blob();
      const sourceFile = new File([sourceBlob], sourceName, { type: sourceBlob.type || String(source.data.mimeType || "video/mp4") });
      renderedBlob = await preciselyTrimCanvasVideo(sourceFile, clip);
    } catch (error) {
      notify(error instanceof Error ? error.message : "视频裁剪失败，请重试", "error");
      return;
    }
    const renderedDurationSeconds = (clip.endTime - clip.startTime) / clip.playbackRate;
    const clipDurationMs = Math.round(renderedDurationSeconds * 1000);
    if (!renderedBlob.size) {
      notify("视频裁剪没有生成有效文件，请重试", "error");
      return;
    }
    let asset: Awaited<ReturnType<typeof uploadCanvasAsset>>;
    try {
      asset = await uploadCanvasAsset(
        new File([renderedBlob], `${sourceName}-剪辑.mp4`, { type: "video/mp4" }),
      );
    } catch (error) {
      notify(error instanceof Error ? error.message : "裁剪视频上传失败，请重试", "error");
      return;
    }
    const videoParams = videoParamsForCanvasNode(source, runtime);
    const createdAt = Date.now();
    const resultName = `${sourceName} · 剪辑`;
    const outputClip: CanvasVideoClipState = {
      version: 1,
      sourceNodeId: source.id,
      startTime: 0,
      endTime: renderedDurationSeconds,
      volume: clip.volume,
      muted: clip.muted,
      playbackRate: 1,
      fit: clip.fit,
    };
    const draftNode = createMedia(
      "video",
      asset.url,
      resultName,
      { x: source.x + nodeSize(source).w + 90, y: source.y },
      {
        role: "视频剪辑结果",
        status: "completed",
        statusLabel: "视频剪辑结果",
        assetId: asset.id,
        sourceAssetId: source.data.sourceAssetId || source.data.assetId,
        mimeType: asset.mime,
        autoFit: source.data.autoFit !== false,
        nativeWidth: source.data.nativeWidth,
        nativeHeight: source.data.nativeHeight,
        durationMs: clipDurationMs,
        sourceDurationMs: clipDurationMs,
        videoClip: outputClip,
        params: clone(videoParams),
        generation: {
          kind: "video",
           prompt: "视频裁剪",
          params: clone(videoParams),
          operation: "edit",
          referenceIds: [source.id],
          parentNodeId: source.id,
          createdAt,
        },
      },
    );
    const positioned = {
      ...draftNode,
      ...projectTask.placeNode({ x: draftNode.x, y: draftNode.y }, draftNode),
    };
    commit((value) => ({
      ...value,
      nodes: [...value.nodes, positioned],
      edges: [
        ...value.edges,
        {
          id: uid("edge"),
          source: source.id,
          target: positioned.id,
          sourcePort: "right",
          targetPort: "left",
          kind: "lineage",
        },
      ],
    }));
    setSelectedIds(new Set([positioned.id]));
    setSelectedGroupId(null);
    projectTask.ifActive(() => setVideoClipEditorNodeId(null));
    notify("已创建视频剪辑节点");
    addLog(`视频剪辑已创建：${sourceName}`);
  }, [captureProjectTask, addLog, commit, notify, openNodePosition, runtime, videoClipEditorNodeId]);
  const captureVideoFrame = useCallback(async (capture: { dataUrl: string; width: number; height: number; time: number }): Promise<boolean> => {
    const projectTask = captureProjectTask();
    const { commit, readDocument, setSelectedIds, setSelectedGroupId } = projectTask;
    const source = videoClipEditorNodeId
      ? nodeById(readDocument(), videoClipEditorNodeId)
      : undefined;
    if (!source || source.type !== "media" || source.data.kind !== "video" || !source.data.url) {
      notify("当前视频节点已不存在，请重新打开剪辑", "error");
      return false;
    }
    if (!capture.dataUrl || capture.width < 1 || capture.height < 1) {
      notify("当前帧没有可保存的画面", "error");
      return false;
    }
    try {
      const sourceName = String(source.data.name || "视频");
      const asset = await uploadCanvasAsset(canvasFileFromDataUrl(capture.dataUrl, `${sourceName}-帧-${Math.round(capture.time * 10) / 10}s.png`));
      if (asset.kind !== "image") throw new Error("当前帧未能保存为图片素材");
      const createdAt = Date.now();
      const sourceParams = source.data.generation?.params || source.data.params || defaultCanvasGenerationParams("image", runtime);
      const frameNode = createMedia("image", asset.url, `${sourceName} · 当前帧`, {
        x: source.x + nodeSize(source).w + 90,
        y: source.y + nodeSize(source).h + 50,
      }, {
        role: "视频当前帧",
        status: "completed",
        statusLabel: "已从视频截取当前帧",
        assetId: asset.id,
        sourceAssetId: source.data.sourceAssetId || source.data.assetId,
        mimeType: asset.mime || "image/png",
        autoFit: true,
        nativeWidth: capture.width,
        nativeHeight: capture.height,
        params: clone(sourceParams),
        generation: {
          kind: "image",
          prompt: `从视频 ${Math.round(capture.time * 10) / 10}s 截取当前帧`,
          params: clone(sourceParams),
          operation: "edit",
          referenceIds: [source.id],
          parentNodeId: source.id,
          createdAt,
        },
      });
      const positioned = { ...frameNode, ...projectTask.placeNode({ x: frameNode.x, y: frameNode.y }, frameNode) };
      commit((value) => ({
        ...value,
        nodes: [...value.nodes, positioned],
        edges: [...value.edges, { id: uid("edge"), source: source.id, target: positioned.id, sourcePort: "right", targetPort: "left", kind: "lineage" }],
      }));
      setSelectedIds(new Set([positioned.id]));
      setSelectedGroupId(null);
      notify("已从当前帧创建图片节点");
      addLog(`已从视频截取当前帧：${sourceName}`);
      return true;
    } catch (error) {
      notify(error instanceof Error ? error.message : "截取当前帧失败，请重试", "error");
      return false;
    }
  }, [captureProjectTask, addLog, commit, notify, openNodePosition, runtime, videoClipEditorNodeId]);

  const createVideoEditorClip = useCallback((
    editorNodeId: string,
    draft: CanvasVideoEditorState,
    selectedClipId: string | null,
  ) => {
    const projectTask = captureProjectTask();
    const { commit, readDocument, setSelectedIds, setSelectedGroupId } = projectTask;
    const editorNode = nodeById(readDocument(), editorNodeId);
    if (!editorNode || editorNode.type !== "video-editor") {
      notify("当前视频编辑节点已不存在，请重新打开工作台", "error");
      return;
    }

    const selected = selectedClipId ? draft.clips.find((clip) => clip.id === selectedClipId) : undefined;
    const sourceIds = [...new Set(draft.clips.flatMap((clip) => clip.sourceNodeId ? [clip.sourceNodeId] : []))];
    const sourceNodes = sourceIds
      .map((id) => nodeById(readDocument(), id))
      .filter((source): source is CanvasNode => Boolean(source && source.type === "media" && source.data.url && source.data.kind));
    const renderSources = sourceNodes.map((source) => ({
      nodeId: source.id,
      kind: source.data.kind as "image" | "video" | "audio",
      url: String(source.data.url),
      ...(source.data.nativeWidth ? { nativeWidth: source.data.nativeWidth } : {}),
      ...(source.data.nativeHeight ? { nativeHeight: source.data.nativeHeight } : {}),
    }));
    if (!renderSources.length || !draft.clips.some((clip) => clip.track === "video" && clip.sourceNodeId)) {
      notify("请先连接一个可用的视频或图片素材", "error");
      return;
    }

    const preferredSource = sourceNodes.find((source) => source.data.kind === "video" || source.data.kind === "image") || sourceNodes[0];
    const sourceName = String(editorNode.data.name || preferredSource.data.name || "视频编辑");
    // The previous single-clip handoff used sourceClip.duration * (sourceClip.playbackRate ?? 1);
    // the editor now renders every timeline track into one standalone asset.
    const videoParams = { ...videoParamsForCanvasNode(preferredSource, runtime), aspect: draft.aspect, resolution: draft.resolution || "1080p" };
    const createdAt = Date.now();
    return (async () => {
      if (editorNode.data.jobId) {
        try {
          const renderedJob = await rerenderCloneTimeline(String(editorNode.data.jobId), draft);
          const finalUrl = renderedJob.timeline.finalVideoUrl;
          if (!finalUrl) throw new Error("服务端没有返回最终成片");
          const clip: CanvasVideoClipState = {
            version: 1,
            sourceNodeId: editorNode.id,
            startTime: 0,
            endTime: renderedJob.timeline.duration,
            volume: 1,
            muted: false,
            playbackRate: 1,
            fit: "contain",
          };
          const draftNode = createMedia(
            "video",
            finalUrl,
            `${sourceName} · 成片`,
            { x: editorNode.x + nodeSize(editorNode).w + 90, y: editorNode.y },
            {
              role: "视频编辑成片",
              status: "completed",
              statusLabel: "服务端重合成成片",
              mimeType: renderedJob.timeline.finalVideoMime || "video/mp4",
              durationMs: Math.round(renderedJob.timeline.duration * 1000),
              sourceDurationMs: Math.round(renderedJob.timeline.duration * 1000),
              autoFit: true,
              videoInputModeAuto: false,
              videoClip: clip,
              params: clone(videoParams),
              generation: {
                kind: "video",
                prompt: "克隆时间轴重合成",
                params: clone(videoParams),
                operation: "edit",
                referenceIds: [editorNode.id, ...sourceIds],
                parentNodeId: editorNode.id,
                createdAt,
              },
            },
          );
          const positioned = { ...draftNode, ...projectTask.placeNode({ x: draftNode.x, y: draftNode.y }, draftNode) };
          commit((value) => ({
            ...value,
            nodes: [...value.nodes, positioned],
            edges: [...value.edges, { id: uid("edge"), source: editorNode.id, target: positioned.id, sourcePort: "right", targetPort: "left", kind: "lineage" }],
          }));
          setSelectedIds(new Set([positioned.id]));
          setSelectedGroupId(null);
          projectTask.ifActive(() => setVideoEditorNodeId(null));
          notify("已按编辑后的克隆时间轴重新合成最终 MP4");
          addLog(`克隆时间轴重合成完成：${sourceName}`);
        } catch (error) {
          notify(error instanceof Error ? error.message : "克隆时间轴重合成失败，请重试", "error");
        }
        return;
      }
      let rendered: Awaited<ReturnType<typeof renderCanvasVideoEditor>>;
      try {
        rendered = await renderCanvasVideoEditor(draft, renderSources);
      } catch (error) {
        notify(error instanceof Error ? error.message : "成片导出失败，请重试", "error");
        taskResultSoundPlayer.play("failure");
        return;
      }
      if (!rendered.blob.size) {
        notify("成片导出没有生成有效文件，请重试", "error");
        taskResultSoundPlayer.play("failure");
        return;
      }
      let asset: Awaited<ReturnType<typeof uploadCanvasAsset>>;
      try {
        asset = await uploadCanvasAsset(new File([rendered.blob], `${sourceName}-成片.webm`, { type: rendered.mime }));
      } catch (error) {
        notify(error instanceof Error ? error.message : "成片上传失败，请重试", "error");
        taskResultSoundPlayer.play("failure");
        return;
      }
      const clip: CanvasVideoClipState = {
        version: 1,
        sourceNodeId: editorNode.id,
        startTime: 0,
        endTime: rendered.durationSeconds,
        volume: 1,
        muted: false,
        playbackRate: 1,
        fit: "contain",
      };
      const draftNode = createMedia(
        "video",
        asset.url,
        `${sourceName} · 成片`,
        { x: editorNode.x + nodeSize(editorNode).w + 90, y: editorNode.y },
        {
          role: "视频编辑成片",
          status: "completed",
          statusLabel: "视频编辑成片",
          assetId: asset.id,
          sourceAssetId: preferredSource.data.sourceAssetId || preferredSource.data.assetId,
          mimeType: asset.mime || rendered.mime,
          autoFit: true,
          nativeWidth: rendered.width,
          nativeHeight: rendered.height,
          durationMs: Math.round(rendered.durationSeconds * 1000),
          sourceDurationMs: Math.round(rendered.durationSeconds * 1000),
          videoClip: clip,
          params: clone(videoParams),
          generation: {
            kind: "video",
            prompt: "视频编辑成片",
            params: clone(videoParams),
            operation: "edit",
            referenceIds: [editorNode.id, ...sourceIds],
            parentNodeId: editorNode.id,
            createdAt,
          },
        },
      );
      const positioned = {
        ...draftNode,
        ...projectTask.placeNode({ x: draftNode.x, y: draftNode.y }, draftNode),
      };
      commit((value) => ({
        ...value,
        nodes: [...value.nodes, positioned],
        edges: [
          ...value.edges,
          {
            id: uid("edge"),
            source: editorNode.id,
            target: positioned.id,
            sourcePort: "right",
            targetPort: "left",
            kind: "lineage",
          },
        ],
      }));
      setSelectedIds(new Set([positioned.id]));
      setSelectedGroupId(null);
      projectTask.ifActive(() => setVideoEditorNodeId(null));
      notify(selected ? "已导出所选片段所在的完整时间线并创建新节点" : "已导出完整时间线并创建新节点");
      addLog(`视频编辑成片已创建：${sourceName}`);
      taskResultSoundPlayer.play("success");
    })();
  }, [captureProjectTask, addLog, commit, notify, openNodePosition, runtime]);

  const runUpscaleNode = useCallback(async (node: CanvasNode) => {
    const projectTask = captureProjectTask();
    const { updateDoc, commit, readDocument, setSelectedIds, setSelectedGroupId } = projectTask;
    if (node.type !== "upscale") return;
    const currentNode = nodeById(readDocument(), node.id);
    if (currentNode?.type !== "upscale") return;
    node = currentNode;
    const previousRequestId = String(node.data.upscaleRequestId || "");
    if (checkCanvasUpscaleResult(node.id, projectTask)) return;
    const source = canvasUpscaleSource(readDocument(), node.id);
    if (!source?.data.url) return notify("请连接一张已完成的图片", "error");
    const params = (node.data.params && typeof node.data.params === "object" ? node.data.params : {}) as CanvasUpscaleParams;
    const dimensions = await loadImageDimensions(String(source.data.url)).catch(() => null);
    if (!dimensions) return notify("无法读取原图尺寸", "error");
    const latestNode = nodeById(readDocument(), node.id);
    if (latestNode?.type !== "upscale") return;
    if (checkCanvasUpscaleResult(latestNode.id, projectTask) || String(latestNode.data.upscaleRequestId || "") !== previousRequestId) return;
    node = latestNode;
    const requestedCloudModel = params.model !== "auto"
      ? runtime?.upscaleModels?.find((model) => model.id === params.model)
        || getUpscaleCatalogModel(params.model)
      : undefined;
    const selectedLegacyModel = runtime?.models?.find((model) => model.id === params.model && model.enabled && model.published && (model.capabilities || []).includes("upscale"));
    const activeCloudModel = requestedCloudModel || (params.model === "auto"
      ? runtime?.upscaleModels?.find((model) => model.connected && model.id === "tencent-super-resolution")
        || runtime?.upscaleModels?.find((model) => model.connected && model.id === "aliyun-standard-super-resolution")
      : undefined);
    const isCloudModel = Boolean(activeCloudModel);
    const selectedModel = params.model !== "auto" && (requestedCloudModel || selectedLegacyModel) ? params.model : "auto";
    const scale = activeCloudModel?.scales.includes(params.scale) ? params.scale : params.scale || 2;
    const outputFormat = activeCloudModel?.outputFormats?.includes(params.outputFormat || "png") ? params.outputFormat : undefined;
    const outputQuality = outputFormat === "jpg" ? params.outputQuality : undefined;
    const targetDimensions = isCloudModel
      ? { width: Math.max(1, Math.round(dimensions.width * scale)), height: Math.max(1, Math.round(dimensions.height * scale)) }
      : seedVrTargetSize(dimensions.width, dimensions.height, scale, params.target || "auto");
    const size = isCloudModel ? undefined : `${targetDimensions.width}x${targetDimensions.height}`;
    const requestTaskId = uid("upscale-task");
    const activeKey = `upscale-node:${node.id}`;
    if (generationKeysRef.current.has(activeKey)) return;
    generationKeysRef.current.add(activeKey); setGenerationKeys(new Set(generationKeysRef.current));
    // Processing belongs to this node. Hide the editor after submission so
    // the canvas stays usable; selecting the node again can reopen it while
    // the card continues to show progress.
    projectTask.ifActive(() => setExpandedEditorId((current) => current === node.id ? null : current));
    const taskStartedAt = Date.now();
    let requestStarted = false;
    updateDoc((value) => {
      const current = nodeById(value, node.id);
      if (current?.type !== "upscale" || String(current.data.upscaleRequestId || "") !== previousRequestId
        || canvasUpscaleTaskIdentityMissing(current) || canvasUpscaleTaskRequiresRecovery(current)) return value;
      requestStarted = true;
      return { ...value, nodes: value.nodes.map((item) => item.id === node.id ? {
        ...item,
        data: {
          ...item.data,
          jobId: undefined,
          status: "running",
          statusLabel: "超分处理中",
          progress: undefined,
          processingStartedAt: taskStartedAt,
          taskTracking: undefined,
          taskUpdatedAt: undefined,
          upscaleRequestId: requestTaskId,
          generation: item.data.generation ? { ...item.data.generation, taskId: requestTaskId, updatedAt: taskStartedAt } : item.data.generation,
        },
      } : item) };
    });
    if (!requestStarted) {
      generationKeysRef.current.delete(activeKey);
      setGenerationKeys(new Set(generationKeysRef.current));
      return;
    }
    let submittedTaskId = "";
    try {
      const submitted = await generateCanvasUpscale({
        taskId: requestTaskId,
        sourceImageId: String(source.data.sourceAssetId || source.id),
        prompt: params.prompt || "Upscale this image",
        model: selectedModel,
        referenceUrl: String(source.data.url),
        scale,
        ...(isCloudModel ? {
          cloud: true,
          ...(outputFormat ? { outputFormat } : {}),
          ...(outputQuality ? { outputQuality } : {}),
        } : {
          size,
          seed: params.seed || 42,
          colorCorrection: params.colorCorrection || "wavelet",
          resizeMethod: params.algorithm || "lanczos",
        }),
      });
      submittedTaskId = String(submitted?.taskId || "").trim();
      if (submittedTaskId) {
        updateDoc((value) => {
          const current = nodeById(value, node.id);
          if (current?.type !== "upscale" || current.data.upscaleRequestId !== requestTaskId
            || (current.data.status === "completed" && current.data.url)) return value;
          return { ...value, nodes: value.nodes.map((item) => item.id === node.id ? {
            ...item,
            data: {
              ...item.data,
              jobId: submittedTaskId,
              upscaleRequestId: requestTaskId,
              generation: item.data.generation ? { ...item.data.generation, taskId: requestTaskId, updatedAt: Date.now() } : item.data.generation,
            },
          } : item) };
        });
      }
      const snapshot = submittedTaskId && (submitted?.status === "queued" || submitted?.status === "processing")
        ? await waitForCanvasUpscaleTask(submittedTaskId, requestTaskId)
        : null;
      const result = snapshot || submitted;
      const resultUrl = canvasUpscaleTaskImageUrl(result);
      if (!resultUrl) {
        const status = canvasUpscaleRecoveryStatus(snapshot?.task || submitted, null, false);
        updateDoc((value) => recoverCanvasUpscaleTask(value, {
          nodeId: node.id,
          taskId: submittedTaskId || requestTaskId,
          requestId: requestTaskId,
          status: status === "queued" || status === "processing" ? "unconfirmed" : status,
          error: snapshot?.task?.error,
        }));
        return;
      }
      const resultCreatedAt = Date.now();
      // Keep the upscale node as the output node. The incoming source edge is
      // retained, while the node itself now carries the generated image and
      // an explicit marker for UI/history consumers.
      let resultCommitted = false;
      commit((value) => {
        const current = nodeById(value, node.id);
        if (current?.type !== "upscale" || current.data.upscaleRequestId !== requestTaskId
          || (current.data.status === "completed" && current.data.url)) return value;
        resultCommitted = true;
        return { ...value, nodes: value.nodes.map((item) => item.id === node.id ? {
        ...item,
        ...(item.data.autoFit !== false ? upscaleCardSizeForRatio(targetDimensions.width / targetDimensions.height) : {}),
        data: {
          ...item.data,
          kind: "image",
          url: resultUrl,
          ...(item.data.mask && item.data.url !== resultUrl ? { mask: undefined } : {}),
          name: `${source.data.name || "图片"} · 超分结果`,
          role: "超分结果",
           resultSource: "upscale-node",
           autoFit: item.data.autoFit !== false,
           model: result.model?.name || params.model || "自动超分模型",
           nativeWidth: targetDimensions.width,
           nativeHeight: targetDimensions.height,
          status: "completed",
          statusLabel: "超分节点生成的结果",
          progress: 100,
          processingStartedAt: undefined,
          jobId: submittedTaskId,
          upscaleRequestId: requestTaskId,
          generation: {
            kind: "image",
            prompt: params.prompt || "Upscale this image",
            params: { ...params } as any,
            operation: "upscale",
            referenceIds: [source.id],
            parentNodeId: item.id,
            taskId: requestTaskId,
            createdAt: resultCreatedAt,
          },
        },
      } : item) };
      });
      if (!resultCommitted) return;
      setSelectedIds(new Set([node.id])); setSelectedGroupId(null);
      recordModelCall({
        context: "upscale",
        mode: selectedModel === "auto" ? "auto" : "manual",
        modelId: result.model?.id || selectedModel,
        params: {
          scale,
          ...(isCloudModel ? {
            ...(outputFormat ? { outputFormat } : {}),
            ...(outputQuality ? { outputQuality } : {}),
          } : {
            target: params.target || "auto",
            seed: params.seed || 42,
            colorCorrection: params.colorCorrection || "wavelet",
            algorithm: params.algorithm || "lanczos",
          }),
        },
      });
      notify("超分完成，结果已写入当前节点"); addLog(`图片超分完成：${source.data.name || source.id}`);
      const sourceImageId = String(source.data.sourceAssetId || source.id);
      void recordCanvasImages(result.images?.length ? result.images : [{ url: resultUrl }], {
        prompt: params.prompt || "Upscale this image",
        source: "upscale",
        modelId: result.model?.id || params.model,
        modelName: result.model?.name,
        providerName: result.model?.provider,
        outputSize: `${scale}× 超分`,
        outputFormat: outputFormat === "jpg" ? "jpeg" : outputFormat,
        parentId: sourceImageId,
        sourceImageId,
        upscaleProvider: result.model?.provider,
        upscaleModel: result.model?.id || params.model,
        upscaleScale: scale,
        upscaleOutputFormat: outputFormat,
        upscaleOutputQuality: outputQuality,
        upscaleTaskId: submittedTaskId,
      })
        .then(() => setAssetRefresh((value) => value + 1))
        .catch(() => addLog("图片超分完成，但写入主界面历史失败"));
    } catch (error) {
      const message = error instanceof Error ? error.message : "超分失败";
      const current = nodeById(readDocument(), node.id);
      if (current?.type !== "upscale" || current.data.upscaleRequestId !== requestTaskId
        || (current.data.status === "completed" && current.data.url)) return;
      const canRetry = !submittedTaskId && canvasUpscaleCanResubmitAfterError(error);
      updateDoc((value) => recoverCanvasUpscaleTask(value, {
        nodeId: node.id,
        taskId: submittedTaskId || requestTaskId,
        requestId: requestTaskId,
        status: canRetry ? "failed" : "unconfirmed",
        error: message,
      }));
      projectTask.ifActive(() => notify(canRetry ? message : "超分结果尚未确认，请检查结果，勿重复提交", canRetry ? "error" : undefined));
    } finally { generationKeysRef.current.delete(activeKey); setGenerationKeys(new Set(generationKeysRef.current)); }
  }, [captureProjectTask, addLog, checkCanvasUpscaleResult, notify, runtime]);
  runUpscaleNodeRef.current = runUpscaleNode;


  const addAssetToCanvas = useCallback(
    (asset: AssetRecord, position?: Point) => {
      const rect = stageRef.current?.getBoundingClientRect();
      const seed =
        position ||
        screenToWorld(
          (rect?.left || 0) + (rect?.width || stageSize.width) / 2,
          (rect?.top || 0) + (rect?.height || stageSize.height) / 2,
        );
      const draft = createMedia(asset.kind, asset.url, asset.name, seed, {
        role: "资产中心",
        sourceAssetId: asset.id,
        ...(asset.storageKey ? { storageKey: asset.storageKey } : {}),
        ...defaultMediaParams(asset.kind, runtime),
      });
      const targetGroup = position
        ? groupAtPoint(canvasCoreRef.current.document(), seed)
        : undefined;
      const point = targetGroup ? seed : openNodePosition(seed, draft);
      const node = { ...draft, x: point.x, y: point.y };
      const next = targetGroup
        ? moveNodesToGroup(
            { ...canvasCoreRef.current.document(), nodes: [...canvasCoreRef.current.document().nodes, node] },
            [node.id],
            targetGroup.id,
          )
        : { ...canvasCoreRef.current.document(), nodes: [...canvasCoreRef.current.document().nodes, node] };
      commit(() => next);
      setSelectedIds(
        new Set(
          targetGroup
            ? next.groups.find((group) => group.id === targetGroup.id)
                ?.nodeIds || [node.id]
            : [node.id],
        ),
      );
      setSelectedGroupId(targetGroup?.id || null);
       if (asset.kind === "image" || asset.kind === "video") setMode(asset.kind);
       notify(
         targetGroup
           ? `已将${asset.kind === "video" ? "视频" : asset.kind === "audio" ? "音频" : "图片"}加入${targetGroup.name}`
           : `已将${asset.kind === "video" ? "视频" : asset.kind === "audio" ? "音频" : "图片"}添加到画布`,
      );
    },
    [
      commit,
      notify,
      openNodePosition,
      runtime,
      screenToWorld,
      stageSize.height,
      stageSize.width,
    ],
  );

  const addAssetAsReference = useCallback(
    (asset: AssetRecord, ownerOverride?: string) => {
      const assetIdentity = assetKey(asset.kind, asset.url, asset.storageKey);
      const ownerId = ownerOverride || selectedGroupId || selectedSingle?.id;
      if (!ownerId) {
        notify("多选内容需要先成组，或明确选中一个目标节点。", "error");
        return;
      }
      const existing = canvasCoreRef.current.document().nodes.find(
        (node) =>
          node.type === "media" &&
          canvasNodeAssetKey(node) === assetIdentity,
      );
      if (existing?.id === ownerId) {
        notify("素材不能引用自身，请选择另一个目标节点。", "error");
        return;
      }
      const ownerBounds = entityBounds(canvasCoreRef.current.document(), ownerId);
      const draft = existing
        ? null
        : createMedia(
            asset.kind,
            asset.url,
            asset.name,
            { x: ownerBounds.x - 430, y: ownerBounds.y },
            {
              role: "参考素材",
              sourceAssetId: asset.id,
              ...(asset.storageKey ? { storageKey: asset.storageKey } : {}),
              ...defaultMediaParams(asset.kind, runtime),
            },
          );
      const sourceNode =
        existing ||
        (draft
          ? {
              ...draft,
              ...openNodePosition(
                { x: ownerBounds.x - 430, y: ownerBounds.y },
                draft,
              ),
            }
          : null);
      if (!sourceNode) return;
      const base = draft
        ? { ...canvasCoreRef.current.document(), nodes: [...canvasCoreRef.current.document().nodes, sourceNode] }
        : canvasCoreRef.current.document();
      const result = connectCanvasNodesInDocument(
        base,
        sourceNode.id,
        ownerId,
        "right",
        "left",
        runtime,
      );
      // Keep a newly materialized asset visible even when the selected model
      // cannot accept it yet. This makes the capability warning recoverable
      // instead of silently losing the user's chosen reference.
      commit(() => result.ok ? result.document : base);
      if (!result.ok) {
        notify(result.reason || "当前模型无法接收该参考素材。", "error");
        return;
      }
      notify(
        existing ? "已复用现有素材并建立参考连线" : "已添加素材并建立参考连线",
      );
    },
    [commit, notify, openNodePosition, runtime, selectedGroupId, selectedSingle?.id],
  );

  const locateAsset = useCallback(
    (asset: AssetRecord) => {
      const assetIdentity = assetKey(asset.kind, asset.url, asset.storageKey);
      const matches = canvasCoreRef.current.document().nodes.filter(
        (node) =>
          node.type === "media" &&
          canvasNodeAssetKey(node) === assetIdentity,
      );
      if (!matches.length)
        return notify("这个资产还没有放入当前画布。", "error");
      setSelectedIds(new Set(matches.map((node) => node.id)));
      setSelectedGroupId(null);
      fitView(matches.map((node) => node.id));
      setActivePanel(null);
    },
    [fitView, notify],
  );

  const addNodeToCollection = useCallback(async (nodeId: string, collectionId: string) => {
    const node = nodeById(canvasCoreRef.current.document(), nodeId);
    if (!node || node.type !== "media" || !node.data.url || !node.data.kind) return;
    try {
      const result = await addExistingCanvasAssetToCollection(
        {
          kind: node.data.kind,
          url: String(node.data.url),
          ...(typeof node.data.storageKey === "string" ? { storageKey: node.data.storageKey } : {}),
        },
        collectionId,
        canvasAssets,
      );
      if (result.status === "invalid-collection") {
        notify("请先选择未分类或自定义资产集合。", "error");
        return;
      }
      if (result.status === "missing-asset")
        return notify("节点素材尚未登记到资产库。", "error");
      setAssetRefresh((value) => value + 1);
      notify("节点素材已加入资产集合");
    } catch (error) { notify(error instanceof Error ? error.message : "资产集合保存失败", "error"); }
  }, [canvasAssets, notify]);

  const handleAssetDrop = useCallback(
    (event: ReactDragEvent<HTMLDivElement>) => {
      const raw = event.dataTransfer.getData("application/x-sanmao-asset");
      if (!raw) return;
      event.preventDefault();
      try {
        const asset = JSON.parse(raw) as AssetRecord;
        if (!asset?.url || (asset.kind !== "image" && asset.kind !== "video" && asset.kind !== "audio"))
          throw new Error("invalid asset");
        const targetNodeId = (event.target as HTMLElement | null)
          ?.closest<HTMLElement>("[data-canvas-node-id]")?.dataset.canvasNodeId;
        if (targetNodeId) addAssetAsReference(asset, targetNodeId);
        else addAssetToCanvas(asset, screenToWorld(event.clientX, event.clientY));
      } catch {
        notify("无法读取拖入的资产。", "error");
      } finally {
        setAssetDropGroupId(null);
        setCursorTask("idle");
      }
    },
    [addAssetAsReference, addAssetToCanvas, notify, screenToWorld],
  );

  useEffect(() => {
    const handler = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        if (window.document.querySelector(".canvas-asset-preview-backdrop")) return;
        if (window.document.querySelector(".canvas-compose-backdrop")) return;
        if (window.document.querySelector(".canvas-node-quick-menu")) return;
        const target = event.target instanceof Element ? event.target : null;
        if (target?.closest(
          ".reference-mention-editor,.canvas-node-mention-menu,.canvas-parameter-collection.open,.canvas-parameter-drawer,.select-menu.open,.select-menu-popover,.model-picker-trigger.open,.model-picker-panel,.model-picker-dialog-backdrop,.media-viewer-backdrop,.canvas-asset-preview-backdrop,.mask-editor-backdrop,.canvas-compose-backdrop,.canvas-node-editor-popover.is-prompt-expanded,.canvas-agent-dock,[data-canvas-interaction-isolate]",
        )) return;
        event.preventDefault();
        event.stopPropagation();
        if (referencePicker) {
          cancelReferencePicker();
          return;
        }
        if (mentionState) {
          setMentionState(null);
          return;
        }
        if (variantMentionState) {
          setVariantMentionState(null);
          return;
        }
        if (connectionNodePicker || connectionTargetId) {
          setConnectionNodePicker(null);
          setConnectionTargetId(null);
          setCursorTask("idle");
          return;
        }
        if (expandedEditorId) {
          setExpandedEditorId(null);
          setReuseDraft(null);
          return;
        }
        if (contextMenu || projectMenuOpen) {
          setContextMenu(null);
          setProjectMenuOpen(false);
          return;
        }
        if (reusePreview) {
          setReusePreview(null);
          return;
        }
        if (lightbox) {
          setLightbox(null);
          if (lightboxReturnPanel) setActivePanel(lightboxReturnPanel);
          setLightboxReturnPanel(null);
          return;
        }
        if (panoramaNodeId) {
          closePanoramaWorkbench();
          return;
        }
        if (textLightboxNodeId) {
          setTextLightboxNodeId(null);
          return;
        }
        if (maskNodeId) {
          setMaskNodeId(null);
          return;
        }
        if (assetCollectionPickerNodeId) {
          setAssetCollectionPickerNodeId(null);
          return;
        }
        if (activePanel) {
          setActivePanel(null);
          return;
        }
        if (editingNodeId) {
          setEditingNodeId(null);
          return;
        }
        const interaction = interactionRef.current;
        if (interaction?.kind === "marquee" && interaction.frameId !== null)
          window.cancelAnimationFrame(interaction.frameId);
        interactionRef.current = null;
        setConnection(null);
        marqueeRef.current?.clear();
        setCursorTask("idle");
        clearSelection();
        return;
      }
      // The local-edit workbench owns its own history. Let its window-level
      // shortcut handler receive Ctrl/Cmd+Z instead of undoing canvas nodes
      // and stopping propagation first.
      if (maskNodeId) return;
      if (isNativeTextSelectionInsideInteractionIsolation(window.getSelection())) return;
      if (isEditableTarget(event.target)) return;
      const modifier = event.ctrlKey || event.metaKey;
      const key = event.key.toLowerCase();
      const groupShortcut = canvasGroupShortcutAction(event);
      const isKeyZ = key === "z" || event.code === "KeyZ";
      const isKeyA = key === "a" || event.code === "KeyA";
      const stageRect = stageRef.current?.getBoundingClientRect();
      const centerX =
        (stageRect?.left || 0) + (stageRect?.width || stageSize.width) / 2;
      const centerY =
        (stageRect?.top || 0) + (stageRect?.height || stageSize.height) / 2;
      if (!event.repeat && modifier && isKeyZ) {
        event.preventDefault();
        event.stopPropagation();
        event.shiftKey ? redo() : undo();
      } else if (!event.repeat && modifier && key === "c") {
        event.preventDefault();
        void copySelection();
      } else if (!event.repeat && modifier && key === "v") {
        event.preventDefault();
        void pasteFromClipboard();
      } else if (!event.repeat && modifier && key === "d") {
        event.preventDefault();
        duplicateSelection();
      } else if (groupShortcut) {
        event.preventDefault();
        event.stopPropagation();
        groupShortcut === "ungroup" ? breakGroup() : makeGroup();
      } else if (!event.repeat && modifier && key === "k") {
        /* 画布上一键把 Agent 叫出来：选中的节点自动成为上下文。 */
        event.preventDefault();
        event.stopPropagation();
        askAgentAboutCanvas();
      } else if (!event.repeat && !modifier && isKeyA) {
        event.preventDefault();
        toggleAssetLibrary();
      } else if (!event.repeat && !modifier && isKeyZ) {
        event.preventDefault();
        fitView();
      } else if (
        !event.repeat &&
        (event.key === "Delete" || event.key === "Backspace")
      ) {
        event.preventDefault();
        if (selectedEdgeId) {
          commit((value) => removeEdge(value, selectedEdgeId));
          setSelectedEdgeId(null);
        } else deleteSelection();
      } else if (!event.repeat && (event.key === "+" || event.key === "=")) {
        event.preventDefault();
        zoomAt(centerX, centerY, 1.12);
      } else if (!event.repeat && event.key === "-") {
        event.preventDefault();
        zoomAt(centerX, centerY, 0.88);
      } else if (modifier && event.key === "Enter") {
        event.preventDefault();
        void runGeneration();
      }
    };
    window.addEventListener("keydown", handler, true);
    return () => window.removeEventListener("keydown", handler, true);
  }, [
    askAgentAboutCanvas,
    breakGroup,
    cancelReferencePicker,
    clearSelection,
    commit,
    contextMenu,
    copySelection,
    deleteSelection,
    editingNodeId,
    expandedEditorId,
    duplicateSelection,
    fitView,
    makeGroup,
    mentionState,
    variantMentionState,
    pasteFromClipboard,
    redo,
    runGeneration,
    activePanel,
    assetCollectionPickerNodeId,
    connectionNodePicker,
    connectionTargetId,
    lightbox,
    maskNodeId,
    panoramaNodeId,
    closePanoramaWorkbench,
    reusePreview,
    referencePicker,
    selectedEdgeId,
    stageSize.height,
    stageSize.width,
    toggleAssetLibrary,
    textLightboxNodeId,
    undo,
    zoomAt,
  ]);

  const handleContextMenu = useCallback(
    (event: React.MouseEvent<HTMLDivElement>) => {
      if (!event.currentTarget.contains(event.target as Node)) return;
      if (referencePicker) {
        event.preventDefault();
        return;
      }
      const target = event.target;
      const element = target instanceof Element ? target : null;
      const nodeElement = element?.closest<HTMLElement>("[data-canvas-node-id]");
      const nodeId = nodeElement?.dataset.canvasNodeId;
      const node = nodeId ? nodeById(canvasCoreRef.current.document(), nodeId) : undefined;
      const groupElement = element?.closest<HTMLElement>("[data-canvas-group-id]");
      const isolatedTarget = element?.closest(
        "button,textarea,input,select,[contenteditable=\"true\"],.canvas-group-label,.canvas-node-editor,.canvas-node-editor-popover,.canvas-node-parameters,.canvas-edge-layer,.canvas-floating,.canvas-deck,.canvas-selection-toolbar,.canvas-selection-layout-toolbar,.canvas-minimap,.canvas-agent-dock,.canvas-agent-dock-rail,.canvas-context-menu,.canvas-connection-picker,.canvas-angle-workbench,.select-menu,.select-menu-popover,.model-picker,.model-picker-panel,.model-picker-dialog-backdrop",
      );
      if (groupElement && !node && !isolatedTarget) {
        event.preventDefault();
        const group = groupById(canvasCoreRef.current.document(), groupElement.dataset.canvasGroupId);
        const point = stagePoint(event.clientX, event.clientY);
        const world = canvasStageToWorldPoint(point, document.camera);
        if (group) {
          setSelectedGroupId(group.id);
          setSelectedIds(new Set(group.nodeIds));
          setContextMenu({
            x: event.clientX,
            y: event.clientY,
            menu: "group",
            groupId: group.id,
            world,
          });
        } else {
          setContextMenu({
            x: event.clientX,
            y: event.clientY,
            menu: "tools",
            world,
          });
        }
        return;
      }
      if (isolatedTarget) {
        if (isolatedTarget?.closest(".canvas-context-menu")) event.preventDefault();
        return;
      }
      event.preventDefault();
      const point = stagePoint(event.clientX, event.clientY);
      if (node) {
        if (!selectedIds.has(node.id)) selectNode(node);
        setContextMenu({
          x: event.clientX,
          y: event.clientY,
          menu: "node",
          nodeId: node.id,
          world: canvasStageToWorldPoint(point, document.camera),
        });
        return;
      }
      setContextMenu({
        x: event.clientX,
        y: event.clientY,
        menu: "tools",
        world: canvasStageToWorldPoint(point, document.camera),
      });
    },
    [document.camera, referencePicker, selectNode, selectedIds, stagePoint],
  );
  const deck = deckSource();
  const selectedAudioNode = selectedSingle?.type === "media" && selectedSingle.data.kind === "audio";
  const deckKind = deck.kind;
  const generationBusy = reuseDraft
    ? generationKeys.has(`reuse:${reuseDraft.sourceNodeId || reuseDraft.kind}`)
    : generationKeys.has(canvasGenerationKey(deck));
  const deckModelState = resolveAvailableCreationModel(reuseDraft ? reuseDraft.params : deck.params, runtime);
  const maskNode = maskNodeId ? nodeById(document, maskNodeId) : undefined;
  const localEditMask = maskNode ? maskStateForNode(maskNode) : undefined;
  const references = reuseDraft
    ? reuseDraft.references
        .map((reference) => reference.nodeId ? nodeById(document, reference.nodeId) : undefined)
        .filter((node): node is CanvasNode => Boolean(node))
    : referenceOwnerId
    ? incomingContext(document, referenceOwnerId).filter(isCanvasMentionableNode)
    : selectedNodes.filter(isCanvasMentionableNode);
  const composerReferences = reuseDraft ? reuseDraft.references : references;
  const composerPrompt = reuseDraft ? reuseDraft.prompt : deck.prompt;
  const composerSemanticBadges = useMemo(() => {
    const badges: string[] = [];
    if (reuseDraft) {
      const imageCount = reuseDraft.references.filter((reference) => reference.kind === "image").length;
      const videoCount = reuseDraft.references.filter((reference) => reference.kind === "video").length;
      if (imageCount) badges.push(`图片参考 ${imageCount}`);
      if (videoCount) badges.push(`视频输入 ${videoCount}`);
      if (!badges.length) badges.push("尚未添加参考素材");
      return badges;
    }
    const contextNodes = referenceOwnerId
      ? incomingContext(document, referenceOwnerId)
      : selectedNodes;
    const semantics = resolveCanvasInputSemantics(
      contextNodes,
      mode === "text" ? "agent" : mode,
      mode === "video" ? (deck.params as VideoCreationSettings).inputMode : undefined,
    );
    if (mode === "text") {
      if (semantics.textContext.length) badges.push(`文本上下文 ${semantics.textContext.length}`);
      if (semantics.imageReferences.length) badges.push(`图片参考 ${semantics.imageReferences.length}`);
      if (semantics.videoReferences.length) badges.push(`视频不作图片参考 ${semantics.videoReferences.length}`);
      if (!badges.length) badges.push("输入内容将作为文本上下文");
    } else if (mode === "video") {
      if (semantics.firstFrame) badges.push("首帧 1");
      if (semantics.lastFrame) badges.push("尾帧 1");
      if (semantics.referenceVideo) badges.push("参考视频 1");
      const remainingImages = semantics.imageReferences.length - (semantics.firstFrame ? 1 : 0) - (semantics.lastFrame ? 1 : 0);
      if (remainingImages > 0 && !semantics.firstFrame && !semantics.lastFrame) badges.push(`图片参考 ${semantics.imageReferences.length}`);
      else if (remainingImages > 0) badges.push(`图片参考 ${remainingImages}`);
      if (semantics.textContext.length) badges.push(`文本上下文 ${semantics.textContext.length}`);
      if (!badges.length) badges.push("可添加首帧、尾帧或参考视频");
    } else {
      if (semantics.imageReferences.length) badges.push(`图片参考 ${semantics.imageReferences.length}`);
      if (semantics.videoReferences.length) badges.push(`视频已忽略 ${semantics.videoReferences.length}`);
      if (!badges.length) badges.push("可添加图片参考");
    }
    return badges;
  }, [deck.params, document, mode, referenceOwnerId, reuseDraft, selectedNodes]);
  useEffect(() => {
    const editor = deckPromptRef.current;
    if (!editor) return;
    editor.style.height = "auto";
    const minHeight = window.innerWidth <= 720 ? 68 : 72;
    const maxHeight = window.innerWidth <= 720 ? 190 : 320;
    editor.style.height = `${Math.min(maxHeight, Math.max(minHeight, editor.scrollHeight))}px`;
  }, [composerPrompt, mode, reuseDraft, selectedSingle?.id]);
  const runOneTakeForAgentNode = useCallback(
    (node: CanvasNode, durationSeconds = ONE_TAKE_DEFAULT_DURATION) => {
      if (node.type !== "prompt") return;
      const currentNode = nodeById(canvasCoreRef.current.document(), node.id) || node;
      const references = incomingReferences(canvasCoreRef.current.document(), currentNode.id)
        .filter(isCanvasReadyImageSource);
      if (references.length < 2) {
        notify("一镜到底至少需要两张已完成的图片节点。", "error");
        return;
      }
      const duration = normalizeOneTakeDuration(durationSeconds);
      setSelectedIds(new Set([currentNode.id]));
      setSelectedGroupId(null);
      setMode("text");
      setExpandedEditorId(null);
      void runGenerationRef.current?.({
        nodeId: currentNode.id,
        prompt: buildOneTakeVideoRequest(duration),
        agentTask: "one_take_video_prompt",
        durationSeconds: duration,
        referenceNodeIds: references.map((reference) => reference.id),
      });
    },
    [notify],
  );
  const createViewerAgentNode = useCallback((anchor: CanvasNode | null, value: string) => {
    if (anchor && anchor.type !== "prompt") return;
    const prompt = value.trim();
    if (!prompt) return notify("请先选中一段文本。", "error");
    const params = normalizeCreationSettings("text", null, runtime);
    const seed = anchor
      ? { x: anchor.x + nodeSize(anchor).w + 90, y: anchor.y }
      : screenToWorld(stageSize.width / 2, stageSize.height / 2);
    const base = createPrompt(seed, prompt);
    const draft = { ...base, ...openNodePosition(seed, base) };
    const agentNode: CanvasNode = {
      ...draft,
      data: {
        ...draft.data,
        text: prompt,
        agentPrompt: prompt,
        role: "Agent 输入",
        params,
        status: "idle",
        statusLabel: undefined,
      },
    };
    commit((current) => {
      const withNode = { ...current, nodes: [...current.nodes, agentNode] };
      return anchor
        ? addEdge(withNode, anchor.id, agentNode.id, "right", "left", "manual", "context")
        : withNode;
    });
    setEditorDrafts((current) => ({
      ...current,
      [agentNode.id]: { prompt, params },
    }));
    setSelectedIds(new Set([agentNode.id]));
    setSelectedGroupId(null);
    setQuickToolbarNodeId(null);
    setTextLightboxNodeId(null);
    setMode("text");
    setExpandedEditorId(agentNode.id);
    notify("已创建 Agent 新节点，请确认提示词后生成");
  }, [commit, notify, openNodePosition, runtime, screenToWorld, stageSize]);

  /* Agent 助手面板里的选段操作：没有选中节点时落在视口中心，不连线。 */
  const applyAgentDockAgentNode = useCallback(
    (text: string) => createViewerAgentNode(canvasAgentDockPromptAnchor(selectedSingle, selectedNodes), text),
    [createViewerAgentNode, selectedNodes, selectedSingle],
  );
  const applyAgentDockImageBranch = useCallback(
    (text: string) => createImageBranchFromText(canvasAgentDockPromptAnchor(selectedSingle, selectedNodes), text),
    [createImageBranchFromText, selectedNodes, selectedSingle],
  );
  const applyAgentDockVideoBranch = useCallback(
    (text: string) => createVideoBranchFromText(canvasAgentDockPromptAnchor(selectedSingle, selectedNodes), text),
    [createVideoBranchFromText, selectedNodes, selectedSingle],
  );
  const updateTextNode = useCallback(
    (node: CanvasNode, value: string) => {
      if (node.type !== "prompt") return;
      if (!value.trim()) {
        notify("回复内容不能为空。", "error");
        return;
      }
      updateDoc((current) => ({
        ...current,
        nodes: current.nodes.map((item) =>
          item.id === node.id
            ? {
                ...item,
                data: {
                  ...item.data,
                  text: value,
                  ...(item.data.agentResponse || String(item.data.role || "").includes("回复")
                    ? {
                        agentResponse: value,
                        role: item.data.role || "Agent 回复",
                        status: "completed" as const,
                        statusLabel: "Agent 已回复",
                      }
                    : {
                        agentPrompt: value,
                        agentResponse: undefined,
                        role: "Agent 输入",
                        status: "idle" as const,
                        statusLabel: undefined,
                      }),
                },
              }
            : item,
        ),
      }));
      notify("文本节点已更新");
    },
    [notify, updateDoc],
  );
  const writeTextToPrompt = useCallback(
    (value: string) => {
      setDrafts((current) => ({
        ...current,
        [mode]: { ...current[mode], prompt: value },
      }));
      notify("结果已写入当前创作提示词");
    },
    [mode, notify],
  );
  const continueFromMedia = useCallback(
    (node: CanvasNode) => {
      if (node.type !== "media" || !node.data.kind) return;
      if (node.data.kind === "audio") {
        notify("音频节点只能作为视频参考输入，不能继续生成。", "error");
        return;
      }
      if (node.data.kind === "video") {
        const params = node.data.generation?.params as VideoCreationSettings | undefined;
        openReuseDraft(
          node,
          params
            ? { params: { ...params, operation: "extend" }, operation: "extend" }
            : { operation: "extend" },
        );
      } else openImageEditor(node);
    },
    [notify, openImageEditor, openReuseDraft],
  );
  const viewerAsset = useCallback((node: CanvasNode): AssetRecord | null => {
    if (!canAddCanvasAsset(node)) return null;
    return canvasNodeAssetRecord(node, {
      activeProjectId,
      projectId: currentProject?.projectId,
    }, Date.now());
  }, [activeProjectId, currentProject?.projectId]);
  const addViewerAsset = useCallback(async (
    node: CanvasNode,
    collectionId: string,
  ): Promise<boolean> => {
    const asset = viewerAsset(node);
    if (!asset) return false;
    try {
      const result = await registerCanvasAssetInCollection(
        asset,
        collectionId,
        canvasAssets,
      );
      if (result.status === "invalid-collection") {
        notify("请先选择未分类或自定义资产集合。", "error");
        return false;
      }
      setAssetRefresh((value) => value + 1);
      return true;
    } catch (error) {
      notify(error instanceof Error ? error.message : "资产登记失败", "error");
      return false;
    }
  }, [canvasAssets, notify, viewerAsset]);
  const openAssetCollectionPicker = useCallback((node: CanvasNode) => {
    if (!viewerAsset(node)) {
      notify("当前节点没有可加入资产库的媒体。", "error");
      return;
    }
    openCanvasAssetPicker(node.id);
  }, [notify, openCanvasAssetPicker, viewerAsset]);
  const downloadCanvasNode = useCallback((node: CanvasNode) => {
    if ((node.type !== "media" && node.type !== "upscale") || !node.data.url) {
      notify("当前节点还没有可下载的媒体。", "error");
      return;
    }
    const anchor = window.document.createElement("a");
    anchor.href = String(node.data.url);
    anchor.download = `${String(node.data.name || "SANMAO素材")}.${node.data.kind === "video" ? "mp4" : node.data.kind === "audio" ? "mp3" : "png"}`;
    anchor.rel = "noreferrer";
    anchor.click();
    notify("已开始下载");
  }, [notify]);
  const downloadCanvasShare = useCallback(async (node: CanvasNode) => {
    if ((node.type !== "media" && node.type !== "upscale") || node.data.kind !== "image" || !node.data.url) {
      notify("分享版目前只支持已完成的图片节点。", "error");
      return;
    }
      const references = incomingReferences(canvasCoreRef.current.document(), node.id)
        .filter((reference) => reference.data.kind !== "audio")
        .map((reference) => ({
        id: reference.id,
        name: String(reference.data.name || "参考素材"),
        url: String(reference.data.url || ""),
        kind: reference.data.kind === "video" ? ("video" as const) : ("image" as const),
      }))
      .filter((reference) => Boolean(reference.url));
    try {
      await downloadCanvasShareImage({
        id: node.id,
        url: String(node.data.url),
        name: String(node.data.name || "画布素材"),
        prompt: String(node.data.generation?.prompt || node.data.prompt || ""),
        modelName: String(node.data.model || node.data.generation?.params?.model || "图片模型"),
        createdAt: node.data.generation?.createdAt || node.data.generation?.updatedAt,
        references,
      });
      notify("已下载主界面同款分享版");
    } catch (error) {
      notify(error instanceof Error ? error.message : "分享版下载失败", "error");
    }
  }, [notify]);
  const downloadSelectedImages = useCallback(async (groupItems?: CanvasMediaDownloadItem[]) => {
    const downloadItems: CanvasMediaDownloadItem[] = groupItems ?? selectedImageDownloads.map((item) => ({ ...item, kind: "image" }));
    if (!downloadItems.length || batchDownloading) return;
    setBatchDownloading(true);
    try {
      const { blob } = await createCanvasMediaZip(downloadItems);
      const objectUrl = URL.createObjectURL(blob);
      const anchor = window.document.createElement("a");
      const stamp = new Date().toISOString().replace(/[:.]/g, "-");
      anchor.href = objectUrl;
      anchor.download = `SANMAO-画布素材-${stamp}.zip`;
      anchor.rel = "noreferrer";
      anchor.style.display = "none";
      window.document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      window.setTimeout(() => URL.revokeObjectURL(objectUrl), 0);
      notify(`已开始下载 ${downloadItems.length} 个素材`);
    } catch (error) {
      notify(error instanceof Error ? error.message : "批量下载素材失败", "error");
    } finally {
      setBatchDownloading(false);
    }
  }, [batchDownloading, notify, selectedImageDownloads]);
  const copyCanvasImage = useCallback(async (url: string) => {
    try {
      await copyCanvasImageToClipboard(url);
      notify("图片已复制到系统剪贴板");
    } catch (error) {
      notify(error instanceof Error ? error.message : "复制图片失败，请检查浏览器的剪贴板权限。", "error");
    }
  }, [notify]);
  const focusCanvasNode = useCallback(
    (nodeId: string, openMedia = false, returnPanel: "activity" | null = null) => {
      const node = nodeById(canvasCoreRef.current.document(), nodeId);
      if (!node) {
        notify("当前画布中找不到这条血缘节点", "error");
        return;
      }
      setSelectedIds(new Set([node.id]));
      setSelectedGroupId(null);
      setActivePanel(null);
      if (openMedia && node.type === "media" && node.data.url) openCanvasMediaViewer(node.id, false, returnPanel);
      else fitView([node.id]);
    },
    [fitView, notify, openCanvasMediaViewer],
  );
  const focusGenerationLog = useCallback(
    (log: CanvasGenerationLog, openMedia = false) => {
      const outputUrls = new Set(generationLogOutputUrls(log));
      const kind = generationLogKind(log);
      if (kind === "llm") {
        notify("LLM 任务没有对应的画布媒体节点，请在主界面的助手会话中查看。", "error");
        return;
      }
      const document = canvasCoreRef.current.document();
      const node = canvasNodeForGenerationLog(document, log)
        || document.nodes.find((item) => item.type === "media" && item.data.url && outputUrls.has(String(item.data.url)));
      if (!node) {
        if (openMedia && outputUrls.size) {
          window.open([...outputUrls][0], "_blank", "noopener,noreferrer");
          return;
        }
        notify("当前任务还没有对应的画布节点。", "error");
        return;
      }
      focusCanvasNode(node.id, openMedia, openMedia && activePanel === "activity" ? "activity" : null);
    },
    [activePanel, focusCanvasNode, notify],
  );
  /* Log-panel result chips open the media viewer too: closing it must land back
     on the task log panel, exactly like the "打开结果" button does. */
  const focusLogNode = useCallback(
    (nodeId: string, openMedia = false) => {
      focusCanvasNode(nodeId, openMedia, openMedia && activePanel === "activity" ? "activity" : null);
    },
    [activePanel, focusCanvasNode],
  );
  const stopGenerationLog = useCallback(async (log: GenerationLog) => {
    const taskId = String(log.taskId || log.id);
    const kind = generationLogKind(log);
    if (kind === "video") {
      try {
        const { task } = await stopCanvasVideoTaskTracking(taskId);
        notify(task.status === "cancelled"
          ? "已停止本地视频任务跟踪；服务商可能仍在生成或计费。"
          : "视频任务已结束或不可取消，当前状态未更改。");
      } catch (error) {
        if (!isMissingCanvasVideoTaskError(error)) throw error;
        const canvasId = String(log.canvasId || activeProjectId || "").trim();
        const projectTask = captureProjectTask(canvasId || undefined);
        const currentNode = projectTask.readDocument().nodes.find((node) => canvasNodeHasTask(node, taskId));
        let stoppedCanvasTracking = false;
        if (canvasNodeCanStopTask(currentNode, taskId)) {
          let changed = false;
          const saved = await projectTask.updateDoc((document) => {
            const next = stopCanvasTaskTracking(document, {
              nodeId: currentNode?.id || "",
              taskId,
              statusLabel: "已停止本机视频查询；服务商状态待确认",
            });
            changed = next !== document;
            return next;
          });
          stoppedCanvasTracking = changed && saved !== false;
        }
        notify(stoppedCanvasTracking
          ? "后台视频任务记录已不存在；已停止画布中的本机查询，服务商状态待确认。"
          : "后台视频任务记录已不存在，画布中也没有可停止的等待；原记录已保留。", "ok");
      }
      await refreshGenerationLogs();
      return;
    }
    if (kind !== "image" && kind !== "llm") throw new Error("此任务类型不支持从画布停止。");

    const activeRequest = kind === "image"
      ? imageRequestAbortControllersRef.current.get(taskId)
      : agentRequestAbortControllersRef.current.get(taskId);
    if (activeRequest) {
      activeRequest.controller.abort(new DOMException("Stopped waiting for canvas task", "AbortError"));
      await activeRequest.settled;
    }

    const canvasId = String(log.canvasId || activeProjectId || "").trim();
    const projectTask = captureProjectTask(canvasId || undefined);
    const currentNode = projectTask.readDocument().nodes.find((node) => canvasNodeHasCurrentTask(node, taskId));
    const currentVariantState = currentNode?.type === "generator"
      ? currentNode.data.variantStates?.find((state) => String(state.taskIds?.at(-1) || "").trim() === taskId)
      : undefined;
    const canStopCurrentVariant = Boolean(currentVariantState
      && (currentVariantState.status === "running" || currentVariantState.taskTracking === "stale"));
    let stoppedCanvasTracking = false;
    if (canvasNodeCanStopTask(currentNode, taskId) || canStopCurrentVariant) {
      let changed = false;
      const saved = await projectTask.updateDoc((document) => {
        const next = stopCanvasTaskTracking(document, {
          nodeId: currentNode?.id || "",
          taskId,
          statusLabel: "已停止画布等待；远端状态仍待确认",
        });
        changed = next !== document;
        return next;
      });
      stoppedCanvasTracking = changed && saved !== false;
    }
    if (!activeRequest && !stoppedCanvasTracking) {
      await refreshGenerationLogs();
      notify("这条任务已经不在画布等待队列中；原记录已保留，未执行停止或重新提交。", "ok");
      return;
    }
    await refreshGenerationLogs();
    notify(activeRequest
      ? "已尝试停止本机请求等待；结果若已返回会保留，服务商若已受理仍可能继续生成或计费。"
      : stoppedCanvasTracking
        ? "已停止画布中的等待；服务端任务状态未更改，远端结果仍可能返回。"
        : "这条任务已经结束，无需停止；原记录已保留。", "ok");
  }, [activeProjectId, captureProjectTask, notify, refreshGenerationLogs]);
  const checkCanvasTaskRecord = useCallback(async (log: CanvasGenerationLog) => {
    const taskId = String(log.taskId || log.id || "").trim();
    const kind = generationLogKind(log);
    const canvasId = String(log.canvasId || activeProjectId || "").trim();
    const initialDocument = canvasId ? captureProjectTask(canvasId).readDocument() : null;
    const exactTaskNode = initialDocument?.nodes.find((node) => canvasNodeHasCurrentTask(node, taskId));
    const variantState = exactTaskNode?.type === "generator"
      ? exactTaskNode.data.variantStates?.find((state) => String(state.taskIds?.at(-1) || "").trim() === taskId)
      : undefined;
    const hasFailedCanvasNode = exactTaskNode?.type === "generator"
      ? variantState?.status === "failed"
      : exactTaskNode?.data.status === "failed" && !exactTaskNode.data.url;
    const localTracking = variantState?.taskTracking || exactTaskNode?.data.taskTracking;
    const displayStatus = generationLogDisplayStatus(log, localTracking);
    const canInspectRecord = shouldOfferCanvasTaskRecordCheck({
      kind,
      status: displayStatus === "unconfirmed" ? "pending" : displayStatus,
      errorCode: log.errorCode,
      needsAttention: generationLogNeedsAttention(log, Date.now(), localTracking),
      hasExactTaskNode: Boolean(exactTaskNode),
      hasFailedCanvasNode,
      hasActiveOwner: cancellableCanvasTaskIds.has(taskId)
        || canvasNodeIsActivelyTrackingTask(exactTaskNode)
        || variantState?.status === "running",
      hasSavedResult: generationLogOutputUrls(log).length > 0,
    });
    if (!canInspectRecord || !taskId) {
      throw new Error("当前任务不需要核对原任务记录。");
    }
    if (exactTaskNode?.type === "upscale") {
      checkCanvasUpscaleResult(exactTaskNode.id, captureProjectTask(canvasId));
      return;
    }
    const record = await getCanvasAgentGeneration(taskId).catch(() => null);
    if (!record) {
      notify("暂时无法读取原任务记录，未重新提交任务。", "error");
      return;
    }
    const inspection = inspectCanvasTaskRecord(record);
    const reportDetachedRecord = (reason: string) => {
      if (inspection.kind === "success") {
        notify(`${reason}；原任务记录显示已有 ${inspection.imageCount} 张图片。记录已保留，未修改画布或创建检查点。`, "ok");
      } else if (inspection.kind === "pending") {
        notify(`${reason}；原任务记录仍待确认。这只是已有服务端记录，不代表服务商实时状态；未修改画布或重新提交。`, "ok");
      } else if (inspection.kind === "missing_output") {
        notify(`${reason}；原任务记录显示成功，但没有图片地址。未修改画布或创建检查点。`, "error");
      } else {
        notify(`${reason}；原任务记录显示已结束且没有可恢复图片。未修改画布或重新提交。`, "error");
      }
    };
    if (!canvasId) {
      reportDetachedRecord("找不到原任务所属画布");
      return;
    }
    const projectTask = captureProjectTask(canvasId);
    const node = canvasNodeForGenerationLog(projectTask.readDocument(), log);
    if (!node || !canvasNodeHasCurrentTask(node, taskId)) {
      await refreshGenerationLogs();
      reportDetachedRecord(node ? "原任务属于已结束的旧变体尝试" : "原任务节点已不在所属画布中");
      return;
    }
    const protectedUrls = await finalizeOutpaintUrls(projectTask.readDocument(), node, canvasImageTaskOutputUrls(record));
    const recovery = await applyCanvasTaskRecordRecovery({
      record: { ...record, imageUrls: protectedUrls },
      nodeId: node.id,
      taskId,
      imageParams: readSharedCreationSettings("image", runtime),
      updateDocument: projectTask.updateDoc,
      waitForPersistence: () => canvasProjectSessionRef.current.waitForPersistence(projectTask.projectId),
      queueCheckpoint: () => {
        const canvasProjectId = readCanvasProjects().find((project) => project.id === canvasId)?.projectId;
        const storedProjectId = readCreativeProjects().find((project) => project.canvasIds.includes(canvasId))?.id;
        const creativeProjectId = String(log.projectId || canvasProjectId || storedProjectId || creativeProjectIdForCanvas(canvasId)).trim();
        queueAutomaticProjectCheckpoint(creativeProjectId, canvasId, [taskId]);
      },
    });
    if (recovery.kind === "recovered") {
      await refreshGenerationLogs();
      notify(`已找回原任务结果 ${recovery.imageCount} 张图片，未重复提交。`, "ok");
      return;
    }
    if (recovery.kind === "pending") {
      await refreshGenerationLogs();
      notify("原任务仍未确认，系统没有重新提交；稍后可再次核对。", "ok");
      return;
    }
    if (recovery.kind === "save_failed") {
      notify(recovery.taskState === "recovered"
        ? "已找到原任务结果，但画布保存冲突，未创建检查点；请重新核对。"
        : "画布保存冲突，任务状态未更新；请重新核对。", "error");
      return;
    }
    if (recovery.kind === "stale") {
      notify("核对期间原画布任务已变化，未应用旧结果或创建检查点。", "error");
      return;
    }
    if (recovery.kind === "missing_output") {
      notify("原任务记录显示成功，但没有可恢复的图片地址；画布和检查点未更改。", "error");
      return;
    }
    notify("原任务已确认结束但没有可用图片，未重新提交任务。", "error");
  }, [activeProjectId, cancellableCanvasTaskIds, captureProjectTask, checkCanvasUpscaleResult, currentProject?.projectId, finalizeOutpaintUrls, notify, queueAutomaticProjectCheckpoint, refreshGenerationLogs, runtime]);
  const retryGenerationLog = useCallback(async (log: CanvasGenerationLog) => {
    const taskId = String(log.taskId || log.id);
    const kind = generationLogKind(log);
    if (kind === "video") {
      await retryCanvasVideoTask(taskId);
      await refreshGenerationLogs();
      notify("已创建视频重试任务，原失败记录已保留。", "ok");
      return;
    }
    throw new Error("当前任务没有可复用的完整参数，请恢复上下文后重新提交。");
  }, [notify, refreshGenerationLogs]);
  const retryVideoGenerationLogsInBatch = useCallback(async (
    logs: GenerationLog[],
    onProgress: (completed: number, total: number) => void,
  ): Promise<CanvasVideoRetryResult> => {
    const result = await retryCanvasVideoLogs(logs, async (log) => {
      const taskId = String(log.taskId || log.id || "").trim();
      if (!taskId) throw new Error("视频任务缺少可重试的任务编号");
      await retryFailedCanvasVideoTask(taskId);
    }, onProgress);
    await refreshGenerationLogs();
    return result;
  }, [refreshGenerationLogs]);
  const retryUpscaleGenerationLogsInBatch = useCallback(async (
    logs: GenerationLog[],
    onProgress: (completed: number, total: number) => void,
  ): Promise<CanvasUpscaleRetryResult> => {
    const result = await retryCanvasUpscaleLogs(logs, async (log) => {
      const taskId = String(log.taskId || "").trim();
      if (!taskId) throw new Error("超分任务缺少可重试的任务编号");
      await retryFailedCanvasUpscaleTask(taskId);
    }, onProgress);
    await refreshGenerationLogs();
    return result;
  }, [refreshGenerationLogs]);
  const continueGenerationLog = useCallback((log: CanvasGenerationLog) => {
    const kind = generationLogKind(log);
    if (kind !== "image" && kind !== "video") {
      notify("当前任务没有可继续创作的媒体结果。", "error");
      return;
    }
    const node = canvasNodeForGenerationLog(canvasCoreRef.current.document(), log);
    if (!node || node.type !== "media" || !node.data.url) {
      notify("当前结果还没有对应的画布节点，请先打开结果或定位节点。", "error");
      return;
    }
    continueFromMedia(node);
    setActivePanel(null);
  }, [continueFromMedia, notify]);
  const restoreGenerationLogContext = useCallback(
    (log: CanvasGenerationLog) => {
      const kind = generationLogKind(log);
      if (kind === "llm") {
        notify("LLM 任务请在主界面的助手会话中重新提交。", "error");
        return;
      }
      if (kind === "image") {
        const recovery = canvasImageGenerationRecoveryDraft(log, readSharedCreationSettings("image", runtime));
        if (recovery) {
          const requestedModelId = recovery.draft.params.model;
          const modelAvailable = requestedModelId === "auto"
            || imageModelOptions(runtime).some((model) => model.id === requestedModelId);
          const params = normalizeCreationSettings("image", {
            ...recovery.draft.params,
            model: modelAvailable ? requestedModelId : "auto",
          }, runtime);
          setDrafts((current) => ({
            ...current,
            image: { prompt: recovery.draft.prompt, params },
          }));
          setReuseDraft({ ...recovery.draft, params });
          setSelectedIds(new Set());
          setSelectedGroupId(null);
          setMode("image");
          setActivePanel(null);
          const modelNotice = modelAvailable ? "" : "原模型当前不可用，已切换为自动选择。";
          const referenceNotice = recovery.unavailableReferenceCount
            ? `${recovery.unavailableReferenceCount} 项参考素材缺少可读取副本，请重新添加。`
            : recovery.draft.references.length ? "参考素材已载入。" : "这条任务没有保存参考素材。";
          notify(`${modelNotice}已恢复提示词、比例、清晰度、数量和参数。${referenceNotice}检查后手动点击生成；系统不会自动提交。`, recovery.unavailableReferenceCount ? "error" : "ok");
          return;
        }
      }
      if (kind === "audio") {
        const node = canvasNodeForGenerationLog(canvasCoreRef.current.document(), log);
        if (node?.type === "media" && node.data.kind === "audio") {
          commit((value) => ({
            ...value,
            nodes: value.nodes.map((item) => item.id === node.id && item.type === "media" && item.data.kind === "audio"
              ? {
                ...item,
                data: {
                  ...item.data,
                  speechDraft: canvasAudioGenerationRecoveryDraft(
                    log,
                    item.data.speechDraft,
                    item.data.speechGeneration,
                  ),
                },
              }
              : item),
          }));
          setSelectedIds(new Set([node.id]));
          setSelectedGroupId(null);
          setExpandedEditorId(node.id);
          setActivePanel(null);
          notify(log.errorCode === "provider_result_unconfirmed"
            ? "已保留配音草稿；原请求结果仍待确认，不会自动重试。"
            : "已恢复配音文本到音频节点，请检查文本后重新生成。", "ok");
          return;
        }
        const seed = screenToWorld(stageSize.width / 2, stageSize.height / 2);
        const draftNode = createCanvasAudioRecoveryDraftNode(log, seed);
        const point = openNodePosition(seed, draftNode);
        const positionedDraftNode = { ...draftNode, x: point.x, y: point.y };
        commit((value) => ({ ...value, nodes: [...value.nodes, positionedDraftNode] }));
        setSelectedIds(new Set([positionedDraftNode.id]));
        setSelectedGroupId(null);
        setExpandedEditorId(positionedDraftNode.id);
        setActivePanel(null);
        notify(log.errorCode === "provider_result_unconfirmed"
          ? "已保留配音草稿；原请求结果仍待确认，不会自动重试。"
          : "已创建配音草稿并恢复原文、音色和模型，请检查后手动生成。", "ok");
        return;
      }
      const node = canvasNodeForGenerationLog(canvasCoreRef.current.document(), log);
      if (node) {
        setSelectedIds(new Set([node.id]));
        setSelectedGroupId(null);
      } else {
        setSelectedIds(new Set());
        setSelectedGroupId(null);
        setDrafts((current) => ({
          ...current,
          [kind]: { ...current[kind], prompt: log.prompt },
        }));
      }
      setMode(kind);
      setActivePanel(null);
      notify(
        node
          ? "已定位这条任务对应的节点。请核对参数和参考素材后手动重新提交；不会自动重放。"
          : "已恢复提示词到生成面板。参数和参考素材需要重新核对后再提交；不会自动重放。",
      );
    },
    [commit, notify, openNodePosition, runtime, screenToWorld, stageSize.height, stageSize.width],
  );
  const updateDeckPrompt = useCallback(
    (value: string, cursor: number) => {
      if (reuseDraft) {
        setReuseDraft((current) => current ? { ...current, prompt: value, dirty: true } : current);
        setReusePromptBeforeOptimization(null);
        setMentionState(creativeReferenceMentionRange(value, cursor));
        return;
      }
      setDeckPromptBeforeOptimization(null);
      if (selectedSingle?.type === "media") {
        if (
          selectedSingle.data.kind === "image" ||
          canvasVideoTargetHasImageReference(canvasCoreRef.current.document(), selectedSingle)
        ) updatePrompt(value);
        else openReuseDraft(selectedSingle, { prompt: value });
        setMentionState(creativeReferenceMentionRange(value, cursor));
        return;
      }
      updatePrompt(value);
      setMentionState(creativeReferenceMentionRange(value, cursor));
    },
    [openReuseDraft, reuseDraft, selectedSingle, updatePrompt],
  );
  const handleDeckReferenceFiles = useCallback((files: File[]) => {
    if (!files.length) return;
    if (reuseDraft) void addReuseFiles(files);
    else if (selectedSingle?.id) void addEditorReferenceFiles(selectedSingle.id, files);
    else void handleFiles(files);
  }, [addEditorReferenceFiles, addReuseFiles, handleFiles, reuseDraft, selectedSingle?.id]);
  const handleDeckPromptPaste = useCallback((event: ReactClipboardEvent<HTMLDivElement>) => {
    const files = Array.from(event.clipboardData.items)
      .filter((item) => item.kind === "file" && item.type.startsWith("image/"))
      .flatMap((item) => {
        const file = item.getAsFile();
        return file ? [file] : [];
      });
    if (!files.length) return;
    event.preventDefault();
    event.stopPropagation();
    handleDeckReferenceFiles(files);
  }, [handleDeckReferenceFiles]);
  const applyDeckMention = useCallback(
    (value: string, cursor: number) => {
      updateDeckPrompt(value, cursor);
      setMentionState(null);
      window.requestAnimationFrame(() => deckPromptRef.current?.focus());
    },
    [updateDeckPrompt],
  );
  const applyDeckVariantMention = useCallback(
    (_index: number, value: string) => {
      if (selectedSingle?.type !== "generator") return;
      updateVariantRequirements(value);
      setVariantMentionState(null);
    },
    [selectedSingle, updateVariantRequirements],
  );
  const reorderReference = useCallback(
    (ownerId: string, draggedId: string, targetId: string) => {
      if (draggedId === targetId) return;
      const current = incomingReferences(canvasCoreRef.current.document(), ownerId).map(
        (node) => node.id,
      );
      const from = current.indexOf(draggedId);
      const to = current.indexOf(targetId);
      if (from < 0 || to < 0) return;
      current.splice(from, 1);
      current.splice(to, 0, draggedId);
      commit((value) => reorderReferences(value, ownerId, current));
    },
    [commit],
  );
  const removeComposerReference = useCallback((nodeId: string) => {
    if (referenceOwnerId) {
      const next = removeCanvasReference(canvasCoreRef.current.document(), referenceOwnerId, nodeId);
      if (next !== canvasCoreRef.current.document()) commit(() => next);
    }
    setSelectedIds((current) => {
      const next = new Set(current);
      next.delete(nodeId);
      return next;
    });
  }, [commit, referenceOwnerId]);
  const clearComposerReferences = useCallback(() => {
    const ownerId = referenceOwnerId;
    const ids = references.map((node) => node.id);
    if (ownerId) {
      const edgeIds = referenceEdgesForCanvasTarget(canvasCoreRef.current.document(), ownerId)
        .filter(({ edge }) =>
          referenceNodesForCanvasEdge(canvasCoreRef.current.document(), edge).some((node) => ids.includes(node.id)),
        )
        .map(({ edge }) => edge.id);
      if (edgeIds.length) commit((value) => edgeIds.reduce((next, id) => removeEdge(next, id), value));
    }
    setSelectedIds((current) => {
      const next = new Set(current);
      ids.forEach((id) => next.delete(id));
      return next;
    });
  }, [commit, referenceOwnerId, references]);
  const minimapBounds = useMemo(() => {
    if (!document.nodes.length) return { x: -300, y: -200, w: 600, h: 400 };
    const bounds = document.nodes.map((node) =>
      entityBounds(document, node.id),
    );
    const minX = Math.min(...bounds.map((item) => item.x));
    const minY = Math.min(...bounds.map((item) => item.y));
    const maxX = Math.max(...bounds.map((item) => item.x + item.w));
    const maxY = Math.max(...bounds.map((item) => item.y + item.h));
    return {
      x: minX - 120,
      y: minY - 120,
      w: Math.max(480, maxX - minX + 240),
      h: Math.max(320, maxY - minY + 240),
    };
  }, [document]);
  const connectionTargetEntity = connectionTargetId
    ? nodeById(document, connectionTargetId) ||
      groupById(document, connectionTargetId)
    : undefined;
  const connectionTargetBounds = connectionTargetId
    ? entityBounds(document, connectionTargetId)
    : undefined;
  const draftConnection = connection
    ? {
        sourceId: connection.sourceId,
        start: stageToWorld(connection.start),
        end: stageToWorld(connection.end),
        sourcePort: connection.sourcePort,
      }
    : null;
  const connectionTargetScreen = connectionTargetBounds
    ? worldToScreen(connectionTargetBounds.x, connectionTargetBounds.y)
    : null;
  // O(1) lookup maps built only when the node/group collections change. The
  // memoized edge visuals use these instead of re-scanning the whole document
  // for source/target geometry and color on every render/frame.
  const canvasColorKeyById = useMemo(() => {
    return canvasEdgeColorKeysByEntityId(document.nodes, document.groups);
  }, [document.nodes, document.groups]);

  // Geometry signatures for edge endpoints. Node keys encode the node's current
  // position/size so a moved node invalidates only the edges touching it. Group
  // keys encode member positions so group port points track their members.
  const canvasEntityGeometryKeyById = useMemo(() => {
    return canvasEdgeGeometryKeysByEntityId(document.nodes, document.groups);
  }, [document.nodes, document.groups]);

  const visibleCanvasGroupIds = useMemo(
    () => new Set(visibleCanvasGroups.map((group) => group.id)),
    [visibleCanvasGroups],
  );
  const visibleCanvasEdges = useMemo(
    () => visibleCanvasEdgeProjection(
      document,
      visibleCanvasNodeIds,
      visibleCanvasGroupIds,
      edgesVisible ? undefined : relatedConnectionEdgeIds,
    ),
    [document.edges, document.nodes, edgesVisible, relatedConnectionEdgeIds, visibleCanvasGroupIds, visibleCanvasNodeIds],
  );
  // The flow/dash animation is the main paint cost at scale. Keep it only when
  // the user is at rest (no drag/pan/marquee/resize/connect and not zooming);
  // during an active interaction related edges fall back to static dashes so the
  // canvas stays smooth. The animation returns the moment the gesture ends, so a
  // single-node click still plays the related-edge flow after selection.
  const canvasEdgesAnimateRelated =
    !selectedGroupId && cursorTask === "idle" && !zoomBusy;
  const connectionCancelEdge = connectionCancelEdgeId
    ? document.edges.find(
        (edge) => edge.id === connectionCancelEdgeId && isCanvasEdgeVisible(document, edge),
      )
    : undefined;
  const connectionCancelEdgeMidpoint = connectionCancelEdge
    ? canvasEdgeMidpoint(document, connectionCancelEdge)
    : null;
  const connectionCancelScreen = connection
    ? {
        x: (connection.start.x + connection.end.x) / 2,
        y: (connection.start.y + connection.end.y) / 2,
      }
    : connectionCancelEdgeMidpoint
      ? connectionCancelPointer || worldToScreen(
          connectionCancelEdgeMidpoint.x,
          connectionCancelEdgeMidpoint.y,
        )
      : null;
  const connectionNodePickerScreen = connectionNodePicker
    ? {
        x: clamp(
          connectionNodePicker.x,
          12,
          Math.max(12, stageSize.width - 268),
        ),
        y: clamp(
          connectionNodePicker.y,
          96,
          Math.max(96, stageSize.height - 248),
        ),
      }
      : null;
  const runButtonLabel = generationBusy
    ? "处理中"
    : reuseDraft
      ? reuseDraft.kind === "image" ? "生成新图" : "生成新分支"
    : mode === "text"
      ? "运行"
      : selectedSingle?.type === "generator"
        ? "生成变体"
      : selectedSingle?.type === "media" && selectedSingle.data.kind === "image" && selectedSingle.data.url
        ? "生成新图"
      : "生成";
  const runButtonTitle = generationBusy
    ? "正在处理中"
    : reuseDraft
      ? reuseDraft.kind === "image"
        ? "以当前图片为参考直接生成右侧新图片，原图保留"
        : "使用当前参数和参考图生成独立新分支"
    : mode === "text"
      ? "运行 Agent"
      : selectedSingle?.type === "generator"
        ? "生成图片/视频变体"
      : selectedSingle?.type === "media" && selectedSingle.data.kind === "image" && selectedSingle.data.url
        ? "以当前图片为参考直接生成右侧新图片，原图保留"
      : deck.target
        ? "生成到此节点"
        : "生成";
  const chatModelsAvailable = Boolean(
    runtime?.models?.some(
      (model) =>
        model.kind === "chat" && model.enabled !== false && model.published !== false,
    ),
  );
  const reverseAgentNodePrompt = useCallback(async (node: CanvasNode) => {
    const projectTask = captureProjectTask();
    const { updateDoc, readDocument } = projectTask;
    if (node.type !== "prompt" || reverseAgentNodeId === node.id) return;
    const currentNode = nodeById(readDocument(), node.id) || node;
    if (["queued", "running"].includes(String(currentNode.data.status || ""))) return;
    const images = incomingReferences(readDocument(), currentNode.id)
      .filter(isCanvasReadyImageSource)
      .map((reference) => ({
        url: String(reference.data.url),
        name: String(reference.data.name || "参考图片"),
      }))
      .filter((reference) => Boolean(reference.url));
    if (!images.length) return;
    if (!chatModelsAvailable) return;

    projectTask.ifActive(() => setReverseAgentNodeId(node.id));
    try {
      const value = await runReversePrompt(images, runtime?.settings.agentModelId || undefined);
      updateDoc((current) => ({
        ...current,
        nodes: current.nodes.map((item) => {
          if (item.id !== node.id || item.type !== "prompt") return item;
          const hasResponse = Boolean(String(item.data.agentResponse || "").trim())
            || String(item.data.role || "").includes("回复");
          return {
            ...item,
            data: {
              ...item.data,
              agentPrompt: value,
              ...(hasResponse
                ? {}
                : {
                    text: value,
                    agentResponse: undefined,
                    role: "Agent 输入",
                    status: "idle" as const,
                    statusLabel: undefined,
                  }),
            },
          };
        }),
      }));
      notify("已反推提示词，已回填当前 Agent 节点");
    } catch (error) {
      notify(error instanceof Error ? error.message : "反推提示词失败", "error");
    } finally {
      projectTask.ifActive(() => setReverseAgentNodeId(null));
    }
  }, [captureProjectTask, chatModelsAvailable, notify, reverseAgentNodeId, runtime, updateDoc]);
  const createDepthVideoFromNode = useCallback(async (source: CanvasNode) => {
    const projectTask = captureProjectTask();
    const { updateDoc, commit, readDocument, setSelectedIds, setSelectedGroupId } = projectTask;
    if (source.type !== "media" || source.data.kind !== "video" || !source.data.url) {
      notify("请先选择一个已完成的视频节点", "error");
      return;
    }
    const activeKey = `depth:${source.id}`;
    if (generationKeysRef.current.has(activeKey)) {
      notify("该视频正在生成深度图，请稍候", "error");
      return;
    }
    const position = { x: source.x + nodeSize(source).w + 90, y: source.y };
    const depthProfile = depthQualityProfile(depthQuality);
    const output = createMedia("video", "", `${String(source.data.name || "视频")} · 深度图`, position, {
      role: "本地深度图",
      status: "queued",
      statusLabel: "正在准备深度模型…",
      processingStartedAt: Date.now(),
      depthVideo: {
        sourceNodeId: source.id,
        model: "Depth Anything V2 Small",
        mode: "model",
        quality: depthProfile.quality,
        inferenceSide: depthProfile.inferenceSide,
        exportSide: depthProfile.exportSide,
        frameQuality: depthProfile.frameQuality,
        fps: 12,
        startedAt: Date.now(),
      },
    });
    const connected = addEdge({ ...readDocument(), nodes: [...readDocument().nodes, output] }, source.id, output.id, "right", "left", "manual", "video");
    commit(() => connected);
    setSelectedIds(new Set([output.id]));
    setSelectedGroupId(null);
    generationKeysRef.current.add(activeKey);
    setGenerationKeys(new Set(generationKeysRef.current));
    try {
      const knownDurationMs = Number(source.data.durationMs || source.data.sourceDurationMs);
      const asset = await generateLocalDepthVideo(String(source.data.url), String(source.data.name || "video"), (progress) => {
        updateDoc((value) => ({ ...value, nodes: value.nodes.map((node) => node.id === output.id ? { ...node, data: { ...node.data, status: "running" as const, progress: progress.progress, statusLabel: progress.message } } : node) }));
      }, Number.isFinite(knownDurationMs) && knownDurationMs > 0 ? knownDurationMs / 1000 : undefined, { quality: depthQuality });
      updateDoc((value) => ({ ...value, nodes: value.nodes.map((node) => node.id === output.id ? { ...node, data: { ...node.data, url: asset.url, name: asset.name || `${String(source.data.name || "视频")} · 深度图`, status: "completed" as const, statusLabel: "深度图已完成", nativeWidth: source.data.nativeWidth, nativeHeight: source.data.nativeHeight, depthVideo: { ...node.data.depthVideo, fps: asset.fps, frameCount: asset.frameCount, completedAt: Date.now() } } } : node) }));
      notify("深度图视频已生成");
      addLog("视频深度图生成完成");
    } catch (error) {
      const message = error instanceof Error ? error.message : "深度图生成失败";
      updateDoc((value) => ({ ...value, nodes: value.nodes.map((node) => node.id === output.id ? { ...node, data: { ...node.data, status: "failed" as const, statusLabel: message } } : node) }));
      notify(message, "error");
      addLog(`视频深度图生成失败：${message}`);
    } finally {
      generationKeysRef.current.delete(activeKey);
      setGenerationKeys(new Set(generationKeysRef.current));
    }
  }, [captureProjectTask, addLog, commit, depthQuality, notify, updateDoc]);
  const quickActions = useMemo<CanvasQuickToolbarActions>(() => {
    const node = selectedSingle;
    if (!node || selectedGroupId || selectedNodes.length !== 1) return { primaryActions: [], menuGroups: [] };
    const mediaHandlers = {
      onReference: addCurrentNodeToReuse,
      onDownload: downloadCanvasNode,
      onAddAsset: openAssetCollectionPicker,
    };
    const imageActions = projectCanvasImageQuickActions(node, {
      ...mediaHandlers,
      onCinematic: openOneClickCinematic,
      onAngle: openImageAngleConsole,
      onMask: openCanvasMaskEditor,
      onImageOperations: openImageOperations,
      onDelete: deleteSelection,
    });
    if (imageActions) return imageActions;
    if (node.type === "media" && node.data.kind === "audio") {
      const hasMedia = Boolean(node.data.url);
      const canAddAsset = canAddCanvasAsset(node);
      return {
        primaryActions: [
          { id: "edit-audio", icon: "edit", label: hasMedia ? "编辑 / 替换" : "添加音频", onClick: () => openCanvasAudioPanel(node.id) },
          { id: "play-audio", icon: "play", label: "播放", disabled: !hasMedia, onClick: () => openCanvasAudioPanel(node.id) },
          { id: "download-audio", icon: "download", label: "下载", disabled: !hasMedia, onClick: () => downloadCanvasNode(node) },
          { id: "asset-audio", icon: "asset", label: "加入资产", disabled: !canAddAsset, onClick: () => openAssetCollectionPicker(node) },
        ],
        menuGroups: [],
        dangerAction: { id: "delete-audio", icon: "delete", label: "删除", danger: true, onClick: deleteSelection },
      };
    }
    if (node.type === "media" && node.data.kind === "video") {
      const hasMedia = Boolean(node.data.url);
      return {
        primaryActions: [
          {
            id: "trim-video",
            icon: "edit",
            label: "剪辑视频",
            disabled: !hasMedia,
            onClick: () => openCanvasVideoClipEditor(node.id),
          },
          {
            id: "continue",
            icon: "play",
            label: "继续生成 / 变体",
            disabled: !hasMedia,
            onClick: () => continueFromMedia(node),
          },
          ...projectCanvasMediaSupportingActions(node, mediaHandlers),
        ],
        menuGroups: [{
          id: "video-tools",
          icon: "more",
          label: "更多",
          actions: [
            {
              id: "depth-video",
              icon: "depth",
              label: "生成深度图节点",
              title: "免费在本机生成深度图视频，首次使用会下载模型",
              disabled: !hasMedia || generationKeys.has(`depth:${node.id}`),
              onClick: () => void createDepthVideoFromNode(node),
            },
          ],
        }],
        dangerAction: {
          id: "delete",
          icon: "delete",
          label: "删除",
          danger: true,
          onClick: deleteSelection,
        },
      };
    }
    if (node.type === "prompt") {
      const hasResponse = Boolean(String(node.data.agentResponse || node.data.text || "").trim());
      const hasImageReferences = incomingReferences(document, node.id).some(isCanvasReadyImageSource);
      const nodeBusy = ["queued", "running"].includes(String(node.data.status || ""));
      return {
        primaryActions: [
          { id: "preview", icon: "preview", label: "放大查看", onClick: () => openCanvasTextViewer(node.id) },
          {
            id: "reverse-prompt",
            icon: "reverse-prompt",
            label: reverseAgentNodeId === node.id ? "反推中…" : "反推提示词",
            title: hasImageReferences ? "根据当前 Agent 节点连接的图片反推提示词" : "请先连接一张已完成的图片",
            disabled: !hasImageReferences || !chatModelsAvailable || nodeBusy || reverseAgentNodeId === node.id,
            onClick: () => void reverseAgentNodePrompt(node),
          },
          {
            id: "image",
            icon: "image",
            label: "转图片",
            disabled: !hasResponse,
            onClick: () => useAgentResponseAsImagePrompt(node),
          },
        ],
        menuGroups: [],
      };
    }
    if (node.type === "video-editor") {
      return {
        primaryActions: [
          {
            id: "open-video-editor",
            icon: "edit",
            label: "打开编辑器",
            onClick: () => openCanvasVideoEditor(node.id),
          },
        ],
        menuGroups: [],
        dangerAction: {
          id: "delete-video-editor",
          icon: "delete",
          label: "删除",
          danger: true,
          onClick: deleteSelection,
        },
      };
    }
    if (node.type === "angle") {
      const pending = node.data.status === "queued" || node.data.status === "running";
      return {
        primaryActions: [
          {
            id: "open-angle",
            icon: "edit",
            label: pending ? "生成中…" : "打开角度工作台",
            onClick: () => openCanvasAngleConsole(node.id),
          },
          {
            id: "cancel-angle",
            icon: "close",
            label: "取消生成",
            disabled: !pending,
            onClick: () => cancelAngleGeneration(node.id),
          },
        ],
        menuGroups: [],
        dangerAction: { id: "delete-angle", icon: "delete", label: "删除", danger: true, onClick: deleteSelection },
      };
    }
    const failedCount = variantStatesFor(node).filter((state) => state.status === "failed").length;
    return {
      primaryActions: [
        {
          id: "retry",
          icon: "retry",
          label: failedCount ? `重试失败项 (${failedCount})` : "重试失败项",
          disabled: failedCount === 0 || generationKeys.has(node.id),
          onClick: () => retryFailedVariants(node.id),
        },
      ],
      menuGroups: [],
      dangerAction: { id: "delete", icon: "delete", label: "删除", danger: true, onClick: deleteSelection },
    };
  }, [
    addCurrentNodeToReuse,
    openAssetCollectionPicker,
    openCanvasMaskEditor,
    openCanvasTextViewer,
    openCanvasAudioPanel,
    openCanvasVideoClipEditor,
    openOneClickCinematic,
    openCanvasVideoEditor,
    openCanvasAngleConsole,
    openImageAngleConsole,
    closeAngleWorkbench,
    cancelAngleGeneration,
    continueFromMedia,
    deleteSelection,
    downloadCanvasNode,
    generationKeys,
    createDepthVideoFromNode,
    chatModelsAvailable,
    openImageEditor,
    openImageOperations,
    retryFailedVariants,
    createUpscaleFromSource,
    reverseAgentNodeId,
    reverseAgentNodePrompt,
    selectedGroupId,
    selectedNodes.length,
    selectedSingle,
    useAgentResponseAsImagePrompt,
  ]);
  /* 节点快捷工具栏统一补一个「问 Agent」：任何节点都能一键交给右侧面板。 */
  const quickActionsWithAgent = useMemo<CanvasQuickToolbarActions>(
    () => appendCanvasAgentAction(
      quickActions,
      askAgentAboutSelection,
      "打开 Agent 助手并聚焦输入框，当前节点会自动作为上下文",
    ),
    [askAgentAboutSelection, quickActions],
  );

  const contextNode = contextMenu?.menu === "node" && contextMenu.nodeId
    ? nodeById(document, contextMenu.nodeId)
    : undefined;
  const contextGroup = contextMenu?.menu === "group" && contextMenu.groupId
    ? groupById(document, contextMenu.groupId)
    : undefined;
  const emptyContentNodes = useMemo(
    () => document.nodes.filter(isCanvasEmptyContentNode),
    [document.nodes],
  );
  const smartVariantSources = useMemo(
    () => canvasSmartVariantSources(document, selectedSingle),
    [document, selectedSingle],
  );
  const [smartVariantOpen, setSmartVariantOpen] = useState(false);
  const [smartVariantLoading, setSmartVariantLoading] = useState(false);
  const [smartVariantPlan, setSmartVariantPlan] = useState<SmartVariantPlan | null>(null);
  const [smartVariantError, setSmartVariantError] = useState("");
  const [smartVariantBeforeApply, setSmartVariantBeforeApply] = useState<string | null>(null);
  const smartVariantSession = useRef<{ nodeId: string; sources: typeof smartVariantSources } | null>(null);
  const smartVariantAbortRef = useRef<AbortController | null>(null);
  const savedSmartVariant = selectedSingle?.data.smartVariantSnapshot;
  const smartVariantTarget = nodeById(document, smartVariantSession.current?.nodeId || "");
  const smartVariantBusy = Boolean(smartVariantTarget && (generationKeys.has(smartVariantTarget.id) || ["running", "queued"].includes(String(smartVariantTarget.data.status)) || smartVariantTarget.data.variantStates?.some((item) => item.status === "running")));
  const cancelSmartVariant = useCallback(() => {
    const controller = smartVariantAbortRef.current;
    controller?.abort(new DOMException("已停止变体分析", "AbortError"));
    smartVariantAbortRef.current = null;
    if (controller) setSmartVariantError("已停止变体分析，可重新分析。");
    setSmartVariantLoading(false);
  }, []);
  const closeSmartVariant = useCallback(() => {
    cancelSmartVariant();
    setSmartVariantOpen(false);
  }, [cancelSmartVariant]);
  const openSmartVariant = useCallback(async (reanalyze = false) => {
    const projectTask = captureProjectTask();
    const { updateDoc } = projectTask;
    if (!reanalyze && selectedSingle?.data.smartVariantSnapshot) {
      const saved = selectedSingle.data.smartVariantSnapshot;
      smartVariantSession.current = { nodeId: selectedSingle.id, sources: clone(saved.sources) };
      projectTask.ifActive(() => setSmartVariantPlan(clone(saved)));
      setSmartVariantError("");
      projectTask.ifActive(() => setSmartVariantOpen(true));
      return;
    }
    const session = smartVariantOpen && !reanalyze ? smartVariantSession.current : selectedSingle?.type === "generator"
      ? { nodeId: selectedSingle.id, sources: smartVariantSources } : null;
    if (!session?.sources.length || !chatModelsAvailable || smartVariantLoading) return;
    smartVariantSession.current = session;
    projectTask.ifActive(() => setSmartVariantOpen(true));
    projectTask.ifActive(() => setSmartVariantLoading(true));
    setSmartVariantError("");
    projectTask.ifActive(() => setSmartVariantPlan(null));
    const controller = new AbortController();
    smartVariantAbortRef.current = controller;
    const timeout = window.setTimeout(() => {
      controller.abort(new Error("变体分析超时，请检查对话模型后重试。"));
    }, SMART_VARIANT_MAX_WAIT_MS);
    try {
      const sourceUnits = smartVariantSourceUnits(session.sources.filter((source) => source.id !== "shared-prompt"));
      const sharedPrompt = session.sources.find((source) => source.id === "shared-prompt")?.text || "";
      if (!sourceUnits.length) throw new Error("没有可用于整理的原文段落。");
      const response = await generateCanvasAgent({
        model: runtime?.settings.agentModelId || undefined,
        task: "smart_variant_planning",
        deliverable: "TEXT",
        webMode: "off",
        signal: controller.signal,
        ...(projectBrief ? { projectBrief } : {}),
        messages: [{ role: "user", content: smartVariantPlanningPrompt(sourceUnits, sharedPrompt) }],
      });
      let plan: SmartVariantPlan;
      try {
        plan = parseSmartVariantPlan(response.message, sourceUnits);
      } catch (firstError) {
        const repairReason = firstError instanceof Error ? firstError.message : "返回格式不符合要求";
        const repairResponse = await generateCanvasAgent({
          model: runtime?.settings.agentModelId || undefined,
          task: "smart_variant_planning",
          deliverable: "TEXT",
          webMode: "off",
          signal: controller.signal,
          ...(projectBrief ? { projectBrief } : {}),
          messages: [{ role: "user", content: smartVariantPlanningPrompt(sourceUnits, sharedPrompt, repairReason) }],
        });
        plan = parseSmartVariantPlan(repairResponse.message, sourceUnits);
      }
      if (smartVariantAbortRef.current === controller) {
        projectTask.ifActive(() => setSmartVariantPlan(plan));
        updateDoc((current) => ({ ...current, nodes: current.nodes.map((node) => node.id !== session.nodeId ? node : {
          ...node, data: { ...node.data, smartVariantSnapshot: { ...plan, sources: clone(session.sources) } },
        }) }));
      }
    } catch (error) {
      const cancelled = controller.signal.aborted && controller.signal.reason instanceof DOMException && controller.signal.reason.name === "AbortError";
      if (smartVariantAbortRef.current === controller) {
        setSmartVariantError(cancelled ? "已停止变体分析，可重新分析。" : error instanceof Error ? error.message : "智能变体分析失败");
      }
    } finally {
      window.clearTimeout(timeout);
      if (smartVariantAbortRef.current === controller) {
        smartVariantAbortRef.current = null;
        projectTask.ifActive(() => setSmartVariantLoading(false));
      }
    }
  }, [captureProjectTask, chatModelsAvailable, runtime?.settings.agentModelId, selectedSingle, smartVariantSources, smartVariantOpen, smartVariantLoading, updateDoc]);
  const applySmartVariant = useCallback(() => {
    const target = nodeById(canvasCoreRef.current.document(), smartVariantSession.current?.nodeId || "");
    if (target?.type !== "generator" || !smartVariantPlan?.variants.length) return;
    if (generationKeys.has(target.id) || ["running", "queued"].includes(String(target.data.status)) || target.data.variantStates?.some((item) => item.status === "running")) return;
    const value = smartVariantPlan.variants.map((item) => item.instruction.replace(/\r?\n/g, " ").trim()).filter(Boolean).join("\n");
    if (!value) return;
    setSmartVariantBeforeApply(target.data.variantRequirementsText ?? variantRequirementsFor(target).join("\n"));
    updateDoc((current) => ({ ...current, nodes: current.nodes.map((node) => node.id !== target.id ? node : {
      ...node, data: { ...node.data, smartVariantSnapshot: { ...clone(smartVariantPlan), sources: clone(smartVariantSession.current?.sources || []) }, variantRequirementsText: value, variantRequirements: normalizeVariantRequirements(value), variantStates: [], variantBatchId: undefined, variantGroupId: undefined },
    }) }));
    closeSmartVariant();
  }, [smartVariantPlan, updateDoc, generationKeys, closeSmartVariant]);
  const groupQuickActions = useMemo<CanvasQuickToolbarActions>(() => {
    const group = contextGroup || selectedGroup;
    if (!group) return { primaryActions: [], menuGroups: [] };
    const groupDownloads = canvasGroupDownloadItems(groupNodes(document, group.id));
    const groupImages = groupDownloads.filter((item) => item.kind === "image");
    const layerActions: CanvasQuickAction[] = [
      {
        id: "bring-to-front",
        icon: "bring-to-front",
        label: "置于顶层",
        title: "将整个对象组移到最上层",
        onClick: () => reorderSelection("bring-to-front", [group.id]),
      },
      {
        id: "bring-to-back",
        icon: "bring-to-back",
        label: "置于底层",
        title: "将整个对象组移到最底层",
        onClick: () => reorderSelection("bring-to-back", [group.id]),
      },
      {
        id: "raise",
        icon: "raise",
        label: "上移一层",
        title: "将整个对象组上移一层",
        onClick: () => reorderSelection("raise", [group.id]),
      },
      {
        id: "lower",
        icon: "lower",
        label: "下移一层",
        title: "将整个对象组下移一层",
        onClick: () => reorderSelection("lower", [group.id]),
      },
    ];
    return {
      primaryActions: [
        {
          id: "rename-group",
          icon: "edit",
          label: "重命名",
          title: "修改对象组名称",
          onClick: () => requestGroupRename(group.id),
        },
        {
          id: "color-group",
          icon: "palette",
          label: "组颜色",
          title: "设置对象组颜色",
          onClick: () => {
            setSelectedGroupId(group.id);
            setGroupColorPopoverId(group.id);
          },
        },
        {
          id: "arrange-group",
          icon: "arrange",
          label: "组内整理",
          title: `只整理对象组内的卡片 · 当前为${canvasArrangeModeLabel(arrangeMode)}`,
          onClick: () => setArrangeGroupMenuOpen(true),
        },
        {
          id: "duplicate-group",
          icon: "duplicate",
          label: "复制组",
          title: "复制整个对象组并保留组内及边界连线",
          onClick: duplicateSelection,
        },
        {
          id: "focus-group",
          icon: "focus",
          label: "聚焦",
          title: "聚焦当前对象组",
          onClick: () => fitView(group.nodeIds),
        },
        {
          id: "ungroup",
          icon: "ungroup",
          label: "解组",
          title: "保留组内对象并移除对象组",
          onClick: breakGroup,
        },
      ],
      menuGroups: [
        {
          id: "group-actions",
          icon: "group-actions",
          label: "组操作",
          actions: [
            {
              id: "compose-group",
              icon: "compose",
              label: "宫格拼接",
              title: "将组内可用图片拼接为一张新图",
              disabled: groupImages.length < 2 || Boolean(composingGroupId),
              onClick: () => openComposeDialog(group.id),
            },
            {
              id: "download-group",
              icon: "download",
              label: "批量下载",
              title: "按组内顺序打包下载图片和视频",
              disabled: !groupDownloads.length || batchDownloading,
              onClick: () => void downloadSelectedImages(groupDownloads),
            },
          ],
        },
        {
          id: "layer",
          icon: "layer",
          label: "层级",
          title: "调整整个对象组的层级",
          actions: layerActions,
        },
      ],
      dangerAction: {
        id: "delete-group",
        icon: "delete",
        label: "删除组内对象",
        title: "删除对象组及其中的全部对象",
        danger: true,
        onClick: deleteSelection,
      },
    };
  }, [
    arrangeCanvasAction,
    arrangeMode,
    batchDownloading,
    breakGroup,
    openComposeDialog,
    composingGroupId,
    deleteSelection,
    document,
    duplicateSelection,
    downloadSelectedImages,
    fitView,
    reorderSelection,
    contextGroup,
    selectedGroup,
    requestGroupRename,
    setSelectedGroupId,
    selectedImageDownloads.length,
  ]);
  /* 对象组也要能整组交给 Agent：组工具栏和组右键菜单共用同一条入口。 */
  const groupQuickActionsWithAgent = useMemo<CanvasQuickToolbarActions>(
    () => appendCanvasAgentAction(
      groupQuickActions,
      askAgentAboutSelection,
      "打开 Agent 助手并聚焦输入框，整组节点会自动作为上下文",
    ),
    [askAgentAboutSelection, groupQuickActions],
  );
  const contextMenuGroups = useMemo<CanvasContextMenuGroup[]>(() => {
    const node = contextNode;
    if (!node) return [];
    const close = (action: () => void) => () => {
      setContextMenu(null);
      action();
    };
    const canvasActions: CanvasQuickAction[] = [
      {
        id: "rename",
        icon: "edit",
        label: "重命名",
        title: "修改节点显示名称",
        onClick: close(() => requestNodeRename(node.id)),
      },
      {
        id: "copy-nodes",
        icon: "copy",
        label: "复制节点",
        title: "复制当前选中的画布节点",
        onClick: close(() => void copySelection()),
      },
      {
        id: "paste",
        icon: "paste",
        label: "粘贴",
        title: "粘贴节点或剪贴板图片到右键位置附近",
        onClick: close(() => void pasteFromClipboard(contextMenu?.world)),
      },
      {
        id: "duplicate",
        icon: "duplicate",
        label: "创建副本",
        title: "在画布中直接创建当前选区的副本",
        onClick: close(duplicateSelection),
      },
    ];
    const layerTargetIds = selectedIds.has(node.id) ? [...selectedIds] : [node.id];
    const layerActions: CanvasQuickAction[] = [
      {
        id: "bring-to-front",
        icon: "bring-to-front",
        label: "置于顶层",
        title: "将选中节点作为连续区块移到最上层",
        onClick: close(() => reorderSelection("bring-to-front", layerTargetIds)),
      },
      {
        id: "bring-to-back",
        icon: "bring-to-back",
        label: "置于底层",
        title: "将选中节点作为连续区块移到最底层",
        onClick: close(() => reorderSelection("bring-to-back", layerTargetIds)),
      },
      {
        id: "raise",
        icon: "raise",
        label: "上移一层",
        onClick: close(() => reorderSelection("raise", layerTargetIds)),
      },
      {
        id: "lower",
        icon: "lower",
        label: "下移一层",
        onClick: close(() => reorderSelection("lower", layerTargetIds)),
      },
    ];
    const layerGroup: CanvasContextMenuGroup = { label: "层级", actions: layerActions };
    const copyImageAction = createCanvasCopyImageAction(node, (url) => void copyCanvasImage(url));
    if (copyImageAction) canvasActions.push({ ...copyImageAction, onClick: close(copyImageAction.onClick) });
    return [
      { label: "复制与整理", actions: canvasActions },
      layerGroup,
    ];
  }, [
    contextNode,
    contextMenu?.world,
    copyCanvasImage,
    copySelection,
    duplicateSelection,
    pasteFromClipboard,
    requestNodeRename,
    reorderSelection,
    selectedIds,
  ]);

  const groupContextMenuGroups = useMemo<CanvasContextMenuGroup[]>(() => {
    if (!contextGroup) return [];
    const close = (action: () => void) => () => {
      setContextMenu(null);
      action();
    };
    return projectCanvasGroupContextMenuGroups(groupQuickActions, {
      onCopy: () => void copySelection(),
      closeAction: close,
    });
  }, [contextGroup, copySelection, groupQuickActions]);

  // Below this threshold the canvas is an overview, not a reading surface.
  // The CSS tier removes filters and animation-heavy decoration while keeping
  // the actual node geometry and hit targets unchanged.
  const canvasZoomTier = document.camera.zoom < 0.28 ? "overview" : "detail";
  const cloneReferences = useMemo<CanvasCloneReferenceOption[]>(
    () =>
      document.nodes
        .filter((node) => node.type === "media" && (node.data.kind === "video" || node.data.kind === "image") && Boolean(node.data.url))
        .map((node) => ({
          nodeId: node.id,
          name: String(node.data.name || (node.data.kind === "image" ? "参考图" : "参考视频")),
          url: String(node.data.url),
          seconds: Number(node.data.durationMs || node.data.sourceDurationMs || 0) / 1000,
          kind: node.data.kind === "image" ? "image" as const : "video" as const,
        })),
    [document.nodes],
  );
  const cloneAssets = useMemo<CanvasCloneAssetOption[]>(
    () => document.nodes
      .filter((node) => node.type === "media" && node.data.kind !== "video" && Boolean(node.data.url))
      .map((node) => ({ nodeId: node.id, name: String(node.data.name || "参考素材"), url: String(node.data.url), kind: node.data.kind as "image" | "audio" }))
      .filter((item) => item.kind === "image" || item.kind === "audio"),
    [document.nodes],
  );
  const preselectedCloneAssetIds = useMemo(
    () => document.nodes
      .filter((node) => selectedIds.has(node.id) && node.type === "media" && node.data.kind !== "video" && Boolean(node.data.url))
      .map((node) => node.id),
    [document.nodes, selectedIds],
  );

  /**
   * 只有用户明确选中一条视频节点时才当作「预选参考」：
   * 弹窗自己要靠这个值判断「用户是冲着这条视频来的」，从而不拿旧任务顶掉他的选择。
   * 画布里只有一条视频的自动选中交给弹窗内部处理。
   */
  const preselectedCloneReferenceId = useMemo(() => {
    const selectedVideos = [...selectedIds].filter((id) => {
      const node = nodeById(document, id);
       return Boolean(node && node.type === "media" && (node.data.kind === "video" || node.data.kind === "image") && node.data.url);
    });
    return selectedVideos.length === 1 ? selectedVideos[0] : null;
  }, [document, selectedIds]);

  /** 把克隆结果落到画布：完整成片交付物 + 可继续编辑的多轨工程。 */
  const applyCloneJob = useCallback(
    (job: CloneJob) => {
      const referenceNode = job.reference.nodeId ? nodeById(canvasCoreRef.current.document(), job.reference.nodeId) : undefined;
      const center = screenToWorld(stageSize.width / 2, stageSize.height / 2);
      const originX = referenceNode ? referenceNode.x + nodeSize(referenceNode).w + 120 : center.x;
      const originY = referenceNode ? referenceNode.y : center.y;
      // 完整 MP4 是直接交付物；下面继续建立一个可编辑的多轨工程，
      // 不把内部镜头误呈现为多个独立成片。
      const finalNode = job.timeline.finalVideoUrl
        ? createMedia(
            "video",
            job.timeline.finalVideoUrl,
            `克隆成片 · ${(job.options.brief || job.reference.name || "未命名").slice(0, 24)}`,
            { x: originX, y: originY },
            {
              role: "克隆最终成片",
              status: "completed",
              statusLabel: "克隆最终成片",
              mimeType: job.timeline.finalVideoMime || "video/mp4",
              durationMs: Math.round(job.timeline.duration * 1000),
              sourceDurationMs: Math.round(job.timeline.duration * 1000),
              autoFit: true,
              videoInputModeAuto: false,
            },
          )
        : null;
      const created: CanvasNode[] = [];
      const primaryIds = new Map<number, string>();
      const audioIds = new Map<number, string>();
      const edges: { source: string; role: CanvasInputRole; order: number }[] = [];
      const connectedSourceIds = new Set<string>();
      let order = 0;
      const connectSource = (source: CanvasNode | undefined, role: CanvasInputRole) => {
        if (!source || connectedSourceIds.has(source.id)) return;
        connectedSourceIds.add(source.id);
        edges.push({ source: source.id, role, order: order++ });
      };
      // 导入任务可能没有 nodeId；仍保留参考视频，让图形卡片和 A2 原声可继续编辑。
      const referenceSourceNode = referenceNode || (job.reference.url
        ? createMedia(
            "video",
            job.reference.url,
            `参考视频 · ${job.reference.name}`,
            { x: originX - 420, y: originY },
            { role: "克隆参考视频", status: "completed", statusLabel: "克隆参考视频", videoInputModeAuto: false },
          )
        : undefined);
      if (referenceSourceNode && referenceSourceNode !== referenceNode) created.push(referenceSourceNode);
      for (const shot of job.shots) {
        const videoUrl = String(shot.videoUrl || "");
        const imageUrl = String(shot.imageUrl || "");
        if ((videoUrl || imageUrl) && !shot.preserveReferenceFrame) {
          const isVideo = Boolean(videoUrl);
          const node = createMedia(
            isVideo ? "video" : "image",
            isVideo ? videoUrl : imageUrl,
            `镜头 ${shot.index + 1}${isVideo ? "" : " · 首帧"}`,
            { x: originX, y: originY + shot.index * 420 },
            {
              role: "克隆镜头",
              status: "completed",
              statusLabel: `克隆镜头 ${shot.index + 1}`,
              autoFit: true,
              ...(isVideo ? { videoInputModeAuto: false } : {}),
            },
          );
          created.push(node);
          primaryIds.set(shot.index, node.id);
          connectSource(node, isVideo ? "video" : "reference-image");
        } else if (shot.preserveReferenceFrame && referenceSourceNode) {
          // 图形/转场镜头保留原片的完整动态片段，而非只使用代表帧。
          primaryIds.set(shot.index, referenceSourceNode.id);
          connectSource(referenceSourceNode, "video");
        }
        if (shot.audioUrl) {
          const audioNode = createMedia(
            "audio",
            String(shot.audioUrl),
            `配音 ${shot.index + 1}`,
            { x: originX + 560, y: originY + shot.index * 200 },
            { role: "克隆配音", status: "completed", statusLabel: `配音 ${shot.index + 1}` },
          );
          created.push(audioNode);
          audioIds.set(shot.index, audioNode.id);
          connectSource(audioNode, "audio");
        }
      }
      const editorDraft = createVideoEditorNode({ x: originX + 1180, y: originY });
      const clips: CanvasVideoEditorClip[] = [];
      const referenceAudioTrack = job.timeline.tracks?.find((track) => track.kind === "reference-audio");
      let referenceAudioSource: CanvasNode | undefined;
      if (referenceAudioTrack?.clips.length) {
        const firstAudio = referenceAudioTrack.clips.find((clip) => clip.url);
        if (firstAudio?.url) {
          referenceAudioSource = createMedia(
            "audio",
            firstAudio.url,
            "参考环境音 / 音乐",
            { x: originX + 560, y: originY - 220 },
            { role: "克隆参考环境音", status: "completed", statusLabel: "克隆参考环境音" },
          );
          created.push(referenceAudioSource);
        } else {
          // 旧任务可能没有物化 A2 文件，直接从参考视频音轨取样。
          referenceAudioSource = referenceSourceNode;
        }
        connectSource(referenceAudioSource, referenceAudioSource?.data.kind === "audio" ? "audio" : "video");
      }
      for (const clip of job.timeline.clips) {
        const match = /^clone-(video|audio|caption|graphics)-(\d+)$/.exec(clip.id);
        if (!match) continue;
        const track = match[1];
        const index = Number(match[2]);
        const sourceNodeId = track === "audio" ? audioIds.get(index) : track === "video" ? primaryIds.get(index) : undefined;
        if (track !== "caption" && track !== "graphics" && !sourceNodeId) continue;
        clips.push({
          ...clip,
          id: `${editorDraft.id}-${clip.id}`,
          ...(sourceNodeId ? { sourceNodeId } : {}),
        });
      }
      if (referenceAudioTrack?.clips.length && referenceAudioSource) {
          referenceAudioTrack.clips.forEach((clip) => {
          clips.push({
            id: `${editorDraft.id}-reference-audio-${clip.shotIndex}`,
            sourceClipId: clip.id,
            shotIndex: clip.shotIndex,
            track: "reference-audio",
            type: "audio",
            name: "参考环境音 / 音乐",
            start: clip.start,
            duration: clip.duration,
            sourceOffset: clip.sourceOffset || 0,
            volume: clip.volume ?? 0.35,
            sourceNodeId: referenceAudioSource.id,
          });
        });
      }
      const brollTrack = job.timeline.tracks?.find((track) => track.kind === "broll");
      const brollSourceNodes = new Map<string, CanvasNode>();
      for (const [eventIndex, clip] of (brollTrack?.clips || []).entries()) {
        const sourceUrl = String(clip.url || "");
        let sourceNode: CanvasNode | undefined;
        if (sourceUrl) {
          const kind = clip.mediaKind === "image" ? "image" : "video";
          const key = `${kind}:${sourceUrl}`;
          sourceNode = brollSourceNodes.get(key);
          if (!sourceNode) {
            sourceNode = createMedia(
              kind,
              sourceUrl,
              `B-roll ${eventIndex + 1}`,
              { x: originX + 560, y: originY + 360 + eventIndex * 180 },
              { role: "克隆 B-roll 素材", status: "completed", statusLabel: "B-roll 素材", autoFit: true, ...(kind === "video" ? { videoInputModeAuto: false } : {}) },
            );
            brollSourceNodes.set(key, sourceNode);
            created.push(sourceNode);
          }
        } else if (clip.source !== "generated-media") {
          sourceNode = referenceSourceNode;
        }
        if (!sourceNode) continue;
        clips.push({
          id: `${editorDraft.id}-${clip.id}`,
          sourceClipId: clip.id,
          shotIndex: clip.shotIndex,
          ...(clip.componentId ? { componentId: clip.componentId } : {}),
          ...(clip.role ? { role: clip.role } : {}),
          track: "broll",
          type: clip.mediaKind === "image" ? "image" : "video",
          name: clip.text || `B-roll ${eventIndex + 1}`,
          start: clip.start,
          duration: clip.duration,
          sourceOffset: clip.sourceOffset || 0,
          sourceNodeId: sourceNode.id,
          fit: "cover",
          volume: 0,
          enabled: clip.enabled !== false,
        });
        connectSource(sourceNode, sourceNode.data.kind === "image" ? "reference-image" : "video");
      }
      const effectTrack = job.timeline.tracks?.find((track) => track.kind === "effect");
      for (const [effectIndex, clip] of (effectTrack?.clips || []).entries()) {
        const effect = String(clip.effect || clip.text || "").trim();
        if (!effect) continue;
        clips.push({
          id: `${editorDraft.id}-${clip.id || `effect-${effectIndex}`}`,
          sourceClipId: clip.id,
          shotIndex: clip.shotIndex,
          ...(clip.componentId ? { componentId: clip.componentId } : {}),
          ...(clip.role ? { role: clip.role } : {}),
          track: "effect",
          type: "effect",
          name: effect,
          start: clip.start,
          duration: clip.duration,
          sourceOffset: clip.sourceOffset || 0,
          effect,
          enabled: clip.enabled !== false,
        });
      }
      const editorNode: CanvasNode = {
        ...editorDraft,
        data: {
          ...editorDraft.data,
          jobId: job.id,
          // 用户的一句话要求可以很长，节点标题只留开头，免得在画布上撑成一整行。
          name: `克隆成片 · ${(job.options.brief || job.reference.name || "未命名").slice(0, 24)}`,
          status: "idle",
          statusLabel: `${clips.filter((clip) => clip.track === "video").length} 个镜头 · ${Math.round(job.timeline.duration)} 秒`,
          videoEditor: normalizeVideoEditorState({
            version: 1,
            projectDuration: job.timeline.duration,
            fps: job.timeline.fps || 30,
            aspect: job.timeline.aspect,
            resolution: "1080p",
            clips,
            mutedTracks: [],
            referenceAudioDucking: true,
            disabledTracks: [],
          }),
        },
      };
      commit((value) => {
        let next: CanvasDocument = { ...value, nodes: [...value.nodes, ...(finalNode ? [finalNode] : []), ...created, editorNode] };
        if (finalNode && referenceNode) next = addEdge(next, referenceNode.id, finalNode.id, "right", "left", "lineage", "video", 0);
        for (const edge of edges) {
          next = addEdge(next, edge.source, editorNode.id, "right", "left", "reference", edge.role, edge.order);
        }
        return syncCanvasVideoEditorReferences(next);
      });
      setSelectedIds(new Set([editorNode.id]));
      setSelectedGroupId(null);
      setContextMenu(null);
      notify(
        finalNode
          ? `已放入完整成片与可编辑工程 · ${Math.round(job.timeline.duration)} 秒`
          : `已放入 ${clips.filter((clip) => clip.track === "video").length} 个镜头与可编辑工程`,
        "ok",
      );
    },
    [commit, notify, screenToWorld, stageSize.height, stageSize.width],
  );


  if (!ready)
    return (
      <section className="canvas-workspace canvas-loading">
        <div className="canvas-loading-card">
          <span className="canvas-logo-mark">
            <img src="/brand-mark.png" alt="SANMAO.AI" />
          </span>
          <strong>正在加载 SANMAO 无限画布</strong>
          <small>恢复本地项目与模型库…</small>
        </div>
      </section>
    );
  return (
    <section
      className="canvas-workspace"
      aria-label="SANMAO 无限画布"
      onClick={() => {
        setContextMenu(null);
        setArrangeGroupMenuOpen(false);
        if (projectMenuOpen) setProjectMenuOpen(false);
      }}
    >
      <CanvasWorkspaceHeader collaboration={<CollaborationMenu key={activeProjectId} client={collaboration} />} currentProject={currentProject} projects={projects} activeProjectId={activeProjectId} projectMenuOpen={projectMenuOpen} onProjectMenuOpenChange={setProjectMenuOpen} topbarCollapsed={topbarCollapsed} onToggleTopbar={() => setTopbarCollapsed((value) => { const next=!value; try { window.localStorage.setItem("sanmao.canvas.topbar.collapsed",String(next)); } catch {} return next; })} canUndo={Boolean(canvasHistory.past.length)} canRedo={Boolean(canvasHistory.future.length)} onNavigateHome={navigateHome} onUndo={undo} onRedo={redo} snapEnabled={snapEnabled} onToggleSnap={toggleSnap} onOpenFilePicker={() => openFilePicker()} activePanel={activePanel} onTogglePanel={(panel) => activePanel === panel ? setActivePanel(null) : openCanvasPanel(panel)} onToggleAssetLibrary={toggleAssetLibrary} agentDockOpen={agentDockOpen} agentDockBusy={agentDockBusy} onToggleAgentDock={() => applyAgentDockOpen(!agentDockOpen)} theme={theme} onToggleTheme={toggleTheme} saving={saving} saveError={saveError} workspaceSyncStatus={workspaceSyncStatus} onRetrySync={retrySync} onOpenProject={openProject} onNewProject={newProject} onSaveProjectVersion={saveProjectVersion} projectVersions={projectVersions} onRestoreProjectVersion={restoreProjectVersion} onDeleteProjectVersion={deleteProjectVersion} onDeleteProject={deleteProject} onSaveProjectName={saveProjectName} projectBrief={projectBrief} onSaveProjectBrief={saveProjectBrief} projectReferenceAssetIds={projectReferenceAssetIds} projectReferenceAssets={projectVisualReferences} onRemoveProjectReference={removeProjectReference} />
      {composeDialogGroupId && (() => {
        const composeGroup = groupById(document, composeDialogGroupId);
        if (!composeGroup) return null;
        return (
          <CanvasGroupComposeDialog
            open
            groupName={composeGroup.name}
            sources={composeDialogSources}
            onClose={() => setComposeDialogGroupId(null)}
            onConfirm={async (settings) => {
              const success = await composeCanvasGroup(composeDialogGroupId, settings);
              if (success) setComposeDialogGroupId(null);
              return success;
            }}
          />
        );
      })()}
      <CanvasViewport
        ref={stageRef}
        className={`canvas-stage ${panReady ? "is-pan-ready" : ""} ${panActive ? "is-panning" : ""} ${fileDropActive ? "is-file-drop-target" : ""} ${cursorTask !== "idle" ? `is-cursor-${cursorTask}` : ""}`}
        cursorTask={cursorTask}
        onPointerDown={handleStagePointerDown}
        onPointerDownCapture={(event) => {
          if (event.button === 1 || (event.buttons & 4) !== 0) {
            const started = startCanvasMiddleButtonPan(event, () => {
              handleStagePointerDown(event);
              const interaction = interactionRef.current;
              return interaction?.kind === "pan" && interaction.pointerId === event.pointerId;
            });
            if (started) middleButtonPanPointerIdRef.current = event.pointerId;
            return;
          }
          const id = (event.target as HTMLElement).closest<HTMLElement>("[data-canvas-node-id]")?.dataset.canvasNodeId;
          const owner = id && collaboration.owner(id);
          if (owner) {
            event.preventDefault();
            event.stopPropagation();
            return notify(`${owner.name} 正在编辑这个节点`, "error");
          }
          handleStagePointerDownCapture(event);
        }}
        onPointerLeave={() => collaboration.point()}
        onPointerMove={(event) => {
          if (collaborationActive.current) collaboration.point(screenToWorld(event.clientX, event.clientY));
          if (referencePicker) {
            const hit = (event.target as HTMLElement | null)?.closest<HTMLElement>("[data-canvas-node-id]");
            const nodeId = hit?.dataset.canvasNodeId || null;
            const node = nodeId ? nodeById(canvasCoreRef.current.document(), nodeId) : undefined;
            setReferencePickerHoverNodeId(
              node && node.id !== referencePicker.targetId && (referencePicker.threeDSlot ? isCanvasReadyImageSource(node) : isCanvasReferencePickerCandidate(node))
                ? node.id
                : null,
            );
            if (interactionRef.current?.kind === "pan") moveInteraction(event);
            return;
          }
          moveInteraction(event);
        }}
        onPointerUp={finishInteraction}
        onPointerCancel={cancelPointerInteraction}
        onLostPointerCapture={cancelPointerInteraction}
        onDoubleClick={(event) => {
          if (!event.currentTarget.contains(event.target as Node)) return;
          // Pointer capture used for node dragging can retarget the native
          // dblclick to the stage. Resolve the node from the pointer position
          // so double-clicking a media card always opens its full viewer.
          const target = event.target instanceof Element ? event.target : null;
          const pointTarget = window.document.elementFromPoint(event.clientX, event.clientY);
          const isolatedTarget =
            canvasPointerDownRef.current?.interactive ||
            target?.closest(
              "button,textarea,input,select,[contenteditable=\"true\"],.canvas-node-asset-drag-handle,.canvas-node-resize,.canvas-node-editor,.canvas-node-editor-popover,.canvas-node-parameters,.canvas-node-quick-toolbar,.canvas-group,.canvas-group-label,.canvas-edge-layer,.canvas-floating,.canvas-deck,.canvas-selection-toolbar,.canvas-selection-layout-toolbar,.canvas-minimap,.canvas-agent-dock,.canvas-agent-dock-rail,.canvas-context-menu,.canvas-connection-picker,.canvas-angle-workbench,.select-menu,.select-menu-popover,.model-picker,.model-picker-panel,.model-picker-dialog-backdrop",
            ) ||
            pointTarget?.closest(
              "button,textarea,input,select,[contenteditable=\"true\"],.canvas-node-asset-drag-handle,.canvas-node-resize,.canvas-node-editor,.canvas-node-editor-popover,.canvas-node-parameters,.canvas-node-quick-toolbar,.canvas-group,.canvas-group-label,.canvas-edge-layer,.canvas-floating,.canvas-deck,.canvas-selection-toolbar,.canvas-selection-layout-toolbar,.canvas-minimap,.canvas-agent-dock,.canvas-agent-dock-rail,.canvas-context-menu,.canvas-connection-picker,.canvas-angle-workbench,.select-menu,.select-menu-popover,.model-picker,.model-picker-panel,.model-picker-dialog-backdrop",
            );
          if (isolatedTarget) return;
          const hit = target?.closest("[data-canvas-node-id]") ||
            pointTarget?.closest("[data-canvas-node-id]");
          const nodeId = hit?.getAttribute("data-canvas-node-id");
          const node = nodeId ? nodeById(canvasCoreRef.current.document(), nodeId) : undefined;
          if (node && isCanvasReferenceableNode(node)) {
            openCanvasMediaViewer(node.id);
          } else if (node?.type === "prompt") {
            setEditingNodeId(node.id);
          } else if (node) {
            event.preventDefault();
            return;
          } else {
            event.preventDefault();
            const point = stagePoint(event.clientX, event.clientY);
            setContextMenu({
              x: event.clientX,
              y: event.clientY,
              menu: "create",
              world: canvasStageToWorldPoint(point, document.camera),
            });
          }
        }}
        onDragStart={(event) => {
          if (referencePicker) {
            event.preventDefault();
            return;
          }
          const target = event.target as HTMLElement;
          const isReferenceDrag = Boolean(
            target.closest(".canvas-reference-item"),
          );
          const isAgentImageDrag = event.dataTransfer.types.includes(
            CANVAS_AGENT_DOCK_IMAGE_DRAG_TYPE,
          );
          const isCanvasNodeDrag =
            event.dataTransfer.types.includes("application/x-sanmao-canvas-node") ||
            Boolean(target.closest(".canvas-node"));
          if (isReferenceDrag || isCanvasNodeDrag || isAgentImageDrag) setCursorTask("copying");
          else event.preventDefault();
        }}
        onDragOver={(event) => {
          const overAgentDock = Boolean(
            (event.target as HTMLElement | null)?.closest(".canvas-agent-dock"),
          );
          if (
            !overAgentDock &&
            event.dataTransfer.types.includes(CANVAS_AGENT_DOCK_IMAGE_DRAG_TYPE)
          ) {
            event.preventDefault();
            event.dataTransfer.dropEffect = "copy";
            setCursorTask("copying");
            setFileDropActive(true);
            setAgentDropActive(true);
            return;
          }
          if (hasExternalFileTransfer(event.dataTransfer)) {
            event.preventDefault();
            event.dataTransfer.dropEffect = "copy";
            setCursorTask("copying");
            setFileDropActive(true);
            return;
          }
          if (event.dataTransfer.types.includes("application/x-sanmao-asset")) {
            event.preventDefault();
            event.dataTransfer.dropEffect = "copy";
            setCursorTask("copying");
            setAssetDropGroupId(
              groupAtPoint(
                canvasCoreRef.current.document(),
                screenToWorld(event.clientX, event.clientY),
              )?.id || null,
            );
          }
        }}
        onDragLeave={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
            setAssetDropGroupId(null);
            setFileDropActive(false);
            setAgentDropActive(false);
            setCursorTask("idle");
          }
        }}
        onDrop={(event) => {
          const droppedOnAgentDock = Boolean(
            (event.target as HTMLElement | null)?.closest(".canvas-agent-dock"),
          );
          if (
            !droppedOnAgentDock &&
            event.dataTransfer.types.includes(CANVAS_AGENT_DOCK_IMAGE_DRAG_TYPE)
          ) {
            event.preventDefault();
            event.stopPropagation();
            setFileDropActive(false);
            setAgentDropActive(false);
            setCursorTask("idle");
            dropAgentDockImage(
              event.dataTransfer.getData(CANVAS_AGENT_DOCK_IMAGE_DRAG_TYPE),
              screenToWorld(event.clientX, event.clientY),
            );
            return;
          }
          if (hasExternalFileTransfer(event.dataTransfer)) {
            event.preventDefault();
            event.stopPropagation();
            setFileDropActive(false);
            setCursorTask("idle");
            if (event.dataTransfer.files.length) {
              void handleFiles(
                event.dataTransfer.files,
                screenToWorld(event.clientX, event.clientY),
              );
            }
            return;
          }
          handleAssetDrop(event);
        }}
        onContextMenu={handleContextMenu}
        onWheel={(event) => {
          if (isCanvasWheelIsolatedTargetWithOptions(event.target, true)) {
            // Do not preventDefault: the nested textarea/list should keep its
            // native scroll. Stopping here only prevents stage zoom.
            event.stopPropagation();
            return;
          }
          event.preventDefault();
          zoomAt(
            event.clientX,
            event.clientY,
            Math.exp(-event.deltaY * 0.0014),
          );
        }}
      >
        <CollaborationOverlay client={collaboration} document={document} />
        <CanvasViewportOverlay
          camera={document.camera}
          fileDropActive={fileDropActive}
          agentDropActive={agentDropActive}
          referencePickerActive={Boolean(referencePicker)}
          cloneTask={cloneTask}
          snapGuides={snapGuides}
          onOpenCloneDialog={() => setCloneDialogOpen(true)}
        />
        <CanvasEmptyState
          initialSync={initialSync && projects.length <= 1 ? workspaceSyncStatus : undefined}
          onRetrySync={retrySync}
          onContinueLocally={continueLocally}
          visible={document.nodes.length === 0 && document.groups.length === 0}
          onImport={openFilePickerAtViewportCenter}
          onOpenCreateMenu={openCreateContextMenu}
          onAskAgent={askAgentAboutCanvas}
        />
        <CanvasWorld camera={document.camera} zoomTier={canvasZoomTier}>
            <CanvasEdgeLayer
              document={document}
              visibleEdges={visibleCanvasEdges}
              selectedEdgeId={selectedEdgeId}
              relatedEdgeIds={relatedConnectionEdgeIds}
              animateRelated={canvasEdgesAnimateRelated}
              style={connectionStyle}
              colorKeyById={canvasColorKeyById}
              geometryKeyById={canvasEntityGeometryKeyById}
              draftConnection={draftConnection}
              onSelect={(edge) => {
                hideConnectionCancel();
                setSelectedEdgeId(edge.id);
                setSelectedIds(new Set());
                setSelectedGroupId(null);
              }}
              onHover={handleConnectionHover}
              onLeave={handleConnectionLeave}
            />
            <CanvasGroupLayer
              document={document}
              groups={visibleCanvasGroups}
              selectedGroupId={selectedGroupId}
              draggingNodeIds={draggingNodeIds}
              cursorTask={cursorTask}
              composingGroupId={composingGroupId}
              connectionSourceId={connection?.sourceId || null}
              connectionTargetId={connectionTargetId}
              assetDropGroupId={assetDropGroupId}
              onGroupPointerDown={startGroupDrag}
              onGroupResize={startGroupResize}
              onStartConnection={startConnection}
              onComposeGroup={openComposeDialog}
              renderLabels={false}
              renamingGroupId={renamingGroupId}
              onRename={(group, name) => renameGroup(group.id, name)}
              onRenamingChange={(group, editing) => setRenamingGroupId(editing ? group.id : null)}
            />
            <CanvasNodeLayer
              nodes={renderedCanvasNodes}
              document={document}
              selectedIds={selectedIds}
              draggingNodeIds={draggingNodeIds}
              referencePickerActive={Boolean(referencePicker)}
              referencePickerTargetId={referencePicker?.targetId || null}
              referencePickerHoverNodeId={referencePickerHoverNodeId}
              referencePickerFlashNodeId={referencePickerFlashNodeId}
              editingNodeId={editingNodeId}
              renamingNodeId={renamingNodeId}
              expandedEditorId={expandedEditorId}
              runtime={runtime}
              editorPromptFor={editorPromptFor}
              editorParamsFor={editorParamsFor}
              onPointerDown={startNodeDrag}
              onResize={startResize}
              onConnect={startConnection}
              onSelect={(event, node) => selectNode(node, event.shiftKey)}
              onRemoveFromGroup={(node) => removeNodeFromGroup(node.id)}
              onPreview={(node) => openCanvasMediaViewer(node.id)}
              onOpenLayers={(node) => openCanvasLayerWorkbench(node.id)}
              onOpenVideoClip={(node) => openCanvasVideoClipEditor(node.id)}
              onOpenAngle={(node) => openCanvasAngleConsole(node.id)}
              onCancelAngle={(node) => cancelAngleGeneration(node.id)}
              onOpenVideoEditor={(node) => openCanvasVideoEditor(node.id)}
              onOutputPreview={(node) => openCanvasMediaViewer(node.id)}
              onLocalEdit={(node) => openCanvasMaskEditor(node.id)}
              onReplaceMedia={replaceMediaNode}
              onTextPreview={(node) => openCanvasTextViewer(node.id)}
              onUseAsImagePrompt={(node) => useAgentResponseAsImagePrompt(node)}
              onRetryVariant={retryVariant}
              onRetryFailedVariants={retryFailedVariants}
              onEdit={(node, editing) => setEditingNodeId(editing ? node.id : null)}
              onRename={(node, name) => renameNode(node.id, name)}
              onRenamingChange={(node, editing) => setRenamingNodeId(editing ? node.id : null)}
              onNaturalSize={setMediaNaturalSize}
              onPromptChange={updateEditorPrompt}
              onEditorPromptChange={updateEditorPrompt}
              onEditorParamsChange={updateEditorParams}
              onVariantRequirementsChange={(target, value) => {
                if (target.type !== "generator") return;
                updateDoc((valueDoc) => ({
                  ...valueDoc,
                  nodes: valueDoc.nodes.map((item) => item.id === target.id ? {
                    ...item,
                    data: {
                      ...item.data,
                      variantRequirementsText: value,
                      variantRequirements: normalizeVariantRequirements(value),
                      variantStates: [],
                      variantBatchId: undefined,
                      variantGroupId: undefined,
                    },
                  } : item),
                }));
              }}
              onToggleEditor={toggleEditor}
              onGenerate={runEditorGeneration}
              onOneTake={runOneTakeForAgentNode}
              onReferenceReorder={reorderReference}
              onReferenceRemove={removeNodeReference}
              onReferenceDrop={addNodeReference}
              onAddReferenceFiles={addEditorReferenceFiles}
            />
            <CanvasGroupLabelLayer
              document={document}
              groups={visibleCanvasGroups}
              zoom={document.camera.zoom}
              selectedGroupId={selectedGroupId}
              draggingNodeIds={draggingNodeIds}
              cursorTask={cursorTask}
              composingGroupId={composingGroupId}
              onGroupPointerDown={startGroupDrag}
              onComposeGroup={openComposeDialog}
              renamingGroupId={renamingGroupId}
              onRename={(group, name) => renameGroup(group.id, name)}
              onRenamingChange={(group, editing) => setRenamingGroupId(editing ? group.id : null)}
            />
        </CanvasWorld>
        {selectedSingle &&
          quickToolbarNodeId === selectedSingle.id &&
          !nodeGestureActive &&
          (quickActionsWithAgent.primaryActions.length > 0 ||
            quickActionsWithAgent.menuGroups.length > 0 ||
            Boolean(quickActionsWithAgent.dangerAction)) && (
          <CanvasQuickToolbar
            target={{ kind: "node", node: selectedSingle }}
            document={document}
            stageRef={stageRef}
            actions={selectedSingle.type === "generator" ? {
              ...quickActionsWithAgent,
              primaryActions: [{
                id: "smart-variant",
                icon: "edit",
                label: smartVariantLoading ? "分析中…" : savedSmartVariant ? `查看变体 · ${savedSmartVariant.variants.length} 条` : "一键变体",
                title: savedSmartVariant ? "查看已保存方案，不调用 AI" : !chatModelsAvailable ? "请先启用对话模型" : !smartVariantSources.length ? "请直接连接有文案的 Agent 节点" : "分析文案并预览变体要求",
                disabled: smartVariantLoading || (!savedSmartVariant && (!chatModelsAvailable || !smartVariantSources.length)),
                onClick: () => void openSmartVariant(),
              }, ...quickActionsWithAgent.primaryActions],
            } : quickActionsWithAgent}
            menuSubtitle="节点操作"
          />
        )}
        {oneClickCinematicNodeId && !nodeGestureActive && (() => {
          const source = document.nodes.find((item) => item.id === oneClickCinematicNodeId);
          if (!source || !isCanvasReadyImageSource(source)) return null;
          return (
            <CanvasCinematicWorkbench
              imageUrl={String(source.data.url)}
              imageName={String(source.data.name || "当前图片")}
              runtime={runtime}
              onCancel={() => setOneClickCinematicNodeId(null)}
              onSubmit={(settings, selection) => {
                setOneClickCinematicNodeId(null);
                void runOneClickCinematic(source, settings, selection);
              }}
            />
          );
        })()}
        {imageEditorNodeId && !nodeGestureActive && (() => {
          const imageEditorNode = document.nodes.find((item) => item.id === imageEditorNodeId);
          if (!imageEditorNode || (imageEditorNode.type !== "media" && imageEditorNode.type !== "upscale") || imageEditorNode.data.kind !== "image" || !imageEditorNode.data.url) return null;
          return (
            <CanvasImageEditorWorkbench
              node={imageEditorNode}
              document={document}
              stageRef={stageRef}
              onClose={() => setImageEditorNodeId(null)}
              onUpscale={() => {
                setImageEditorNodeId(null);
                createUpscaleFromSource(imageEditorNode);
              }}
              onSave={saveImageOperation}
            />
          );
        })()}
        {videoClipEditorNodeId && !nodeGestureActive && (() => {
          const videoClipNode = document.nodes.find((item) => item.id === videoClipEditorNodeId);
          if (!videoClipNode || videoClipNode.type !== "media" || videoClipNode.data.kind !== "video" || !videoClipNode.data.url) return null;
          return (
            <CanvasVideoClipWorkbench
              node={videoClipNode}
              onClose={() => setVideoClipEditorNodeId(null)}
              onCreate={createVideoClip}
              onCaptureFrame={captureVideoFrame}
            />
          );
        })()}
        {videoEditorNodeId && !nodeGestureActive && (() => {
          const videoEditorNode = document.nodes.find((item) => item.id === videoEditorNodeId);
          if (!videoEditorNode || videoEditorNode.type !== "video-editor") return null;
          return (
            <VideoEditorWorkbench
              node={videoEditorNode}
              document={document}
              onClose={() => setVideoEditorNodeId(null)}
              onChange={(state) => updateVideoEditorDraft(videoEditorNode.id, state)}
              onCreate={(draft, selectedClipId) => createVideoEditorClip(videoEditorNode.id, draft, selectedClipId)}
            />
          );
        })()}
        {(angleNodeId || angleImageNodeId) && !nodeGestureActive && (() => {
          const transient = Boolean(angleImageNodeId);
          const angleNode = angleNodeId ? document.nodes.find((item) => item.id === angleNodeId) : undefined;
          const sourceNode = angleImageNodeId ? document.nodes.find((item) => item.id === angleImageNodeId) : undefined;
          if (angleNodeId && (!angleNode || angleNode.type !== "angle")) return null;
          if (angleImageNodeId && (!sourceNode || !isCanvasReadyImageSource(sourceNode))) return null;
          const referenceNode = transient
            ? sourceNode
            : angleNode
              ? incomingReferences(document, angleNode.id).find((item) => isCanvasReadyImageSource(item))
              : undefined;
          const reference = canvasAngleReference(referenceNode, isCanvasReadyImageSource);
          const angle = angleNode
            ? normalizeCanvasAngleParams(angleNode.data.angle)
              : null;
          const ownerId = angleNode?.id || sourceNode?.id || "";
          const busyKey = transient ? `angle-image-${ownerId}` : ownerId;
          return (
            <CanvasAngleWorkbench
              theme={theme}
              reference={reference}
              initialCamera={angle?.camera}
              initialCameraStart={angle?.cameraStart}
              initialOutput={angle?.output}
              initialNote={angle?.angleNote}
              models={runtime?.models || []}
              busy={generationKeys.has(busyKey)}
              onReferenceFiles={(files) => {
                if (transient) {
                  notify("生成新视角以当前图片为原始参考，不能在工作台内更换参考图。", "error");
                } else if (referenceNode && angleNode) {
                  notify("请先移除当前参考图，再上传新的参考图。", "error");
                } else if (angleNode) {
                  void addEditorReferenceFiles(angleNode.id, Array.from(files).slice(0, 1));
                }
              }}
              onExit={closeAngleWorkbench}
              onRemoveReference={() => {
                if (transient) notify("当前工作台固定使用这张图片作为原始参考。", "error");
                else if (referenceNode && angleNode) removeNodeReference(angleNode.id, referenceNode.id);
              }}
              onBrowseHistory={() => notify(transient ? "请先关闭当前工作台，再选择另一张图片生成新视角。" : "请从画布中连接一张已完成图片作为参考。")}
              onGenerate={(input) => transient && sourceNode ? runImageAngleGeneration(sourceNode.id, input) : angleNode ? runAngleGeneration(angleNode.id, input) : undefined}
              onSaveAsNode={transient ? saveImageAngleAsNode : undefined}
              onNotify={notify}
              onDraftChange={transient ? undefined : handleCanvasAngleDraftChange}
            />
          );
        })()}
        {expandedEditorId && !nodeGestureActive && (() => {
          const editorNode = document.nodes.find((item) => item.id === expandedEditorId);
          if (!editorNode || editorNode.type === "video-editor") return null;
          return (
            <CanvasNodeEditorPopover
              node={editorNode}
              document={document}
              stageRef={stageRef}
              runtime={runtime}
              projectVisualReferences={projectVisualReferences}
              editorPrompt={
                reuseDraft?.sourceNodeId === editorNode.id
                  ? reuseDraft.prompt
                  : editorPromptFor(editorNode)
              }
              editorParams={
                reuseDraft?.sourceNodeId === editorNode.id
                  ? reuseDraft.params
                  : editorParamsFor(editorNode)
              }
              imagePresets={customImagePresets}
              onImagePresetSelect={(preset) => {
                setReuseDraft((current) => current?.sourceNodeId === editorNode.id
                  ? { ...current, presetId: preset.id, presetName: preset.label, prompt: "", dirty: true }
                  : current);
                if ("aspectRatio" in preset && preset.aspectRatio) {
                  const params = editorParamsFor(editorNode);
                  if (params?.kind === "image") updateEditorParams(editorNode, { ...params, aspect: preset.aspectRatio });
                }
                setEditorDrafts((current) => ({
                  ...current,
                  [editorNode.id]: {
                    ...current[editorNode.id],
                    prompt: "",
                    presetId: preset.id,
                    presetName: preset.label,
                  },
                }));
              }}
              onImagePresetClear={() => {
                setReuseDraft((current) => current?.sourceNodeId === editorNode.id
                  ? { ...current, presetId: undefined, presetName: undefined, dirty: true }
                  : current);
                setEditorDrafts((current) => {
                  const draft = current[editorNode.id];
                  if (!draft) return current;
                  return {
                    ...current,
                    [editorNode.id]: {
                      ...draft,
                      presetId: undefined,
                      presetName: undefined,
                    },
                  };
                });
              }}
              onSaveImagePreset={(preset) => {
                const next = [...customImagePresets.filter((item) => item.id !== preset.id), preset];
                setCustomImagePresets(next);
                writeCustomImagePresets(next);
              }}
              onImportImagePresets={(presets) => {
                setCustomImagePresets(presets);
                writeCustomImagePresets(presets);
              }}
              onDeleteImagePreset={(presetId) => {
                const next = customImagePresets.filter((item) => item.id !== presetId);
                setCustomImagePresets(next);
                writeCustomImagePresets(next);
              }}
              onToggleEditor={toggleEditor}
              currentImageReference={currentImageReferenceByNode[editorNode.id]}
              onCurrentImageReferenceChange={(value) => {
                setCurrentImageReferenceByNode((current) => current[editorNode.id] === value
                  ? current
                  : { ...current, [editorNode.id]: value });
              }}
              onGenerate={runEditorGeneration}
              onRecoverUpscale={(node) => { checkCanvasUpscaleResult(node.id); }}
              onOneTake={runOneTakeForAgentNode}
              smartVariantAction={editorNode.type === "generator" && editorNode.id === selectedSingle?.id ? (
                <>
                  {smartVariantBeforeApply !== null && <button type="button" className="canvas-node-editor-dock-chip" onClick={() => { updateVariantRequirements(smartVariantBeforeApply); setSmartVariantBeforeApply(null); }}>撤销上次应用</button>}
                </>
              ) : undefined}
              onNotify={notify}
              onEditorPromptChange={updateEditorPrompt}
              onEditorParamsChange={updateEditorParams}
              onVideoInputModeChange={lockVideoInputMode}
              onVariantRequirementsChange={(target, value) => {
                if (target.type !== "generator") return;
                updateDoc((valueDoc) => ({
                  ...valueDoc,
                  nodes: valueDoc.nodes.map((item) => item.id === target.id ? {
                    ...item,
                    data: {
                      ...item.data,
                      variantRequirementsText: value,
                      variantRequirements: normalizeVariantRequirements(value),
                      variantStates: [],
                      variantBatchId: undefined,
                      variantGroupId: undefined,
                    },
                  } : item),
                }));
              }}
              onReferenceReorder={reorderReference}
              onReferenceRemove={removeNodeReference}
              onReferenceDrop={addNodeReference}
              onAddReferenceFiles={addEditorReferenceFiles}
              onPickFromCanvas={(role) => beginReferencePicker(
                editorNode.id,
                reuseDraft?.sourceNodeId === editorNode.id ? "draft" : "connected",
                role,
              )}
              onPickThreeDImage={(slot) => beginReferencePicker(editorNode.id, "connected", "reference-image", slot)}
              onRestoreAutomatic={restoreAutomaticVideoInputMode}
              maskState={maskStateForNode(editorNode)}
              onLocalEdit={() => openCanvasMaskEditor(editorNode.id)}
              onLocalEditRemove={() => removeCanvasMask(editorNode)}
              branchDraft={reuseDraft?.sourceNodeId === editorNode.id ? reuseDraft : null}
              onDraftReferenceFiles={addReuseFiles}
              onDraftReferenceRemove={removeReuseReference}
              onDraftReferenceReorder={reorderReuseReference}
              onDraftReferenceNodeDrop={addReuseReferenceNode}
              onDraftReferencePreview={previewReuseReference}
              onDraftReferencePaste={pasteReuseReference}
              editorContexts={incomingContext(document, editorNode.id).filter((item) => item.type === "prompt" || item.type === "generator")}
              onTextPreview={(context) => openCanvasTextViewer(context.id)}
              mentionCandidates={mentionCandidates}
              onOutputPreview={(output) => {
                openCanvasMediaViewer(output.id);
              }}
              upscaleParams={editorNode.type === "upscale" ? editorNode.data.params as CanvasUpscaleParams : undefined}
              upscaleSourceUrl={editorNode.type === "upscale" ? canvasUpscaleSource(document, editorNode.id)?.data.url : undefined}
              onUpscaleParamsChange={(params) => updateUpscaleParams(editorNode, params)}
              onReplaceAudio={replaceAudioNode}
              onSpeechDraftChange={updateCanvasAudioDraft}
              onTranscriptionDraftChange={updateCanvasAudioTranscriptionDraft}
              onTranscriptionChange={updateCanvasAudioTranscription}
              onMusicDraftChange={updateCanvasAudioMusicDraft}
              onSoundEffectDraftChange={updateCanvasAudioSoundEffectDraft}
              onMusicTaskChange={updateCanvasAudioMusicTask}
              onThreeDDraftChange={updateCanvasThreeDDraft}
              onThreeDTaskChange={updateCanvasThreeDTask}
              onAudioDurationChange={(nodeId, durationSeconds) => setMediaNaturalSize(
                nodeId,
                0,
                0,
                durationSeconds,
                String(nodeById(document, nodeId)?.data.url || ""),
              )}
              projectId={currentProject?.projectId}
              canvasId={activeProjectId}
              resolveInputRoles={canvasInputRolesForTarget}
              resolveVideoCapabilities={canvasVideoInputCapabilities}
            />
          );
        })()}
        <CanvasConnectionOverlay
          target={
            connectionTargetEntity && connectionTargetBounds && connectionTargetScreen
              ? {
                  screen: connectionTargetScreen,
                  width: connectionTargetBounds.w * document.camera.zoom,
                  height: connectionTargetBounds.h * document.camera.zoom,
                }
              : null
          }
          cancel={
            connectionCancelScreen
              ? { screen: connectionCancelScreen, edgeId: connectionCancelEdge?.id || null }
              : null
          }
          picker={
            connectionNodePicker && connectionNodePickerScreen
              ? { value: connectionNodePicker, screen: connectionNodePickerScreen }
              : null
          }
          onCancelPointerEnter={() => {
            connectionCancelButtonHoverRef.current = true;
            clearConnectionCancelHideTimer();
          }}
          onCancelPointerLeave={() => {
            connectionCancelButtonHoverRef.current = false;
            if (!connectionCancelEdgeId) return;
            if (!connectionHoverEdgeRef.current)
              scheduleConnectionCancelHide(connectionCancelEdgeId);
          }}
          onCancelPointerDown={(event) =>
            connectionCancelEdge
              ? removeConnection(connectionCancelEdge.id, event)
              : cancelConnection(event)
          }
          onClosePicker={() => setConnectionNodePicker(null)}
          onSelectNode={connectNewNode}
        />
        <CanvasMarquee ref={marqueeRef} />
        {selectedGroupId &&
          selectedGroup &&
          !nodeGestureActive &&
          (groupQuickActionsWithAgent.primaryActions.length > 0 ||
            groupQuickActionsWithAgent.menuGroups.some((group) => group.actions.length > 0) ||
            Boolean(groupQuickActionsWithAgent.dangerAction)) && (
            <CanvasQuickToolbar
              target={{ kind: "group", group: selectedGroup }}
              document={document}
              stageRef={stageRef}
              actions={groupQuickActionsWithAgent}
              menuSubtitle="组操作"
              actionPopoverRenderer={(action, position) =>
                action.id === "color-group" && groupColorPopoverId === selectedGroup.id ? (
                  <CanvasGroupColorPopover
                    key={`${selectedGroup.id}-color-popover`}
                    value={selectedGroup.color}
                    position={position}
                    onChange={(color) => {
                      changeGroupColor(selectedGroup.id, color);
                    }}
                    onClose={() => setGroupColorPopoverId(null)}
                  />
                ) : null
              }
              actionRenderer={(action, button) =>
                action.id === "color-group" ? (
                  <div
                    className="canvas-group-color-control"
                    key={action.id}
                    onPointerDown={(event) => {
                      event.stopPropagation();
                    }}
                    onClick={(event) => {
                      event.preventDefault();
                      event.stopPropagation();
                    }}
                  >
                    {button}
                  </div>
                ) : action.id === "arrange-group" ? (
                  <div className="canvas-group-arrange-control" key={action.id} onPointerDown={(event) => event.stopPropagation()}>
                    {button}
                    {arrangeGroupMenuOpen && (
                      <div className="canvas-group-arrange-menu" role="menu" aria-label="组内整理方式">
                        <div className="canvas-group-arrange-menu-title">组内整理方式</div>
                        {CANVAS_ARRANGE_MODE_OPTIONS.map((option) => (
                          <button
                            type="button"
                            role="menuitemradio"
                            aria-checked={arrangeMode === option.value}
                            className={arrangeMode === option.value ? "active" : ""}
                            key={option.value}
                            onClick={(event) => {
                              event.stopPropagation();
                              chooseGroupArrangeMode(option.value);
                            }}
                          >
                            <span><WorkspaceIcon name={option.value} size={16} /></span>
                            <i>
                              <b>{option.label}</b>
                              <small>{option.description}</small>
                            </i>
                            {arrangeMode === option.value && <em><WorkspaceIcon name="check" size={15} /></em>}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                ) : (
                  button
                )
              }
            />
          )}
        {!selectedGroupId && (
          <CanvasSelectionToolbar
            selectedCount={selectedNodes.length}
            selectedImageCount={selectedImageDownloads.length}
            selectedVideoCount={selectedVideoDownloads.length}
            batchDownloading={batchDownloading}
            agentBusy={agentDockBusy}
            alignmentOptions={CANVAS_ALIGNMENT_OPTIONS}
            distributionOptions={CANVAS_DISTRIBUTION_OPTIONS}
            onAskAgent={askAgentAboutSelection}
            onMakeGroup={makeGroup}
            onDownloadSelectedImages={() => void downloadSelectedImages()}
            onDownloadSelectedVideos={() => void downloadSelectedImages(selectedVideoDownloads)}
            onArrange={() => arrangeCanvasAction()}
            onDuplicate={duplicateSelection}
            onFit={() => fitView([...selectedIds])}
            onDelete={deleteSelection}
            onAlign={alignSelection}
            onDistribute={distributeSelection}
          />
        )}
        <CanvasDeck
          ref={deckRef}
          deckCollapsed={deckCollapsed}
          selectedAudioNode={Boolean(selectedAudioNode)}
          mode={mode}
          selectedSingle={selectedSingle || undefined}
          selectedGroup={selectedGroup}
          selectedNodes={selectedNodes}
          agentBusy={agentDockBusy}
          references={references}
          composerReferences={composerReferences}
          composerSemanticBadges={composerSemanticBadges}
          composerPrompt={composerPrompt}
          activeDeckPrompt={activeDeckPrompt}
          reuseDraft={reuseDraft}
          referenceOwnerId={referenceOwnerId}
          document={document}
          mentionCandidates={mentionCandidates}
          canvasPromptOptimizing={canvasPromptOptimizing}
          chatModelsAvailable={chatModelsAvailable}
          generationBusy={generationBusy}
          runButtonLabel={runButtonLabel}
          runButtonTitle={runButtonTitle}
          deckModelState={deckModelState}
          runtime={runtime}
          smartVariantSources={smartVariantSources.map((source) => ({ id: source.id, sourceId: source.id, sourceName: source.name, text: source.text }))}
          reusePromptBeforeOptimization={reusePromptBeforeOptimization}
          deckPromptBeforeOptimization={deckPromptBeforeOptimization}
          smartVariantLoading={smartVariantLoading}
          smartVariantBeforeApply={smartVariantBeforeApply}
          variantRequirements={selectedSingle?.type === "generator" ? selectedSingle.data.variantRequirementsText ?? variantRequirementsFor(selectedSingle).join("\n") : ""}
          variantRequirementCount={selectedSingle?.type === "generator" ? variantRequirementsFor(selectedSingle).length : 0}
          settings={reuseDraft ? reuseDraft.params : deck.params}
          deckPromptRef={deckPromptRef}
          onToggleCollapsed={toggleDeckCollapsed}
          onModeChange={(nextMode: CanvasDeckMode) => {
            if (nextMode === "image" || nextMode === "video" || nextMode === "text") setMode(nextMode);
          }}
          onClearSelection={clearSelection}
          onOpenFilePicker={() => openFilePicker()}
          onAddReuseFiles={(files) => void addReuseFiles(files)}
          onReferenceFiles={handleDeckReferenceFiles}
          onRemoveReuseReference={removeReuseReference}
          onReorderReuseReference={reorderReuseReference}
          onPasteReuseReference={() => void pasteReuseReference()}
          onClearReuseReferences={() => setReuseDraft((current) => current ? { ...current, references: [], dirty: true } : current)}
          onPreviewReuse={setReusePreview}
          onReverseReusePrompt={() => void reverseReusePrompt()}
          onPreviewReference={(node) => node.type === "prompt" || node.type === "generator" ? openCanvasTextViewer(node.id) : openCanvasMediaViewer(node.id)}
          onReorderReference={reorderReference}
          onRemoveComposerReference={removeComposerReference}
          onClearComposerReferences={clearComposerReferences}
          onPasteReferences={() => void pasteFromClipboard()}
          onPromptPaste={handleDeckPromptPaste}
          onMentionEscape={() => setMentionState(null)}
          onPromptChange={updateDeckPrompt}
          onMentionSelect={applyDeckMention}
          onRun={() => void runGeneration()}
          onOptimizePrompt={() => void optimizeDeckPrompt()}
          onUndoPromptOptimization={undoDeckPromptOptimization}
          onClearPrompt={() => {
            if (reuseDraft) setReuseDraft((current) => current ? { ...current, prompt: "", dirty: true } : current);
            else updatePrompt("");
            setReusePromptBeforeOptimization(null);
            setDeckPromptBeforeOptimization(null);
            setMentionState(null);
            window.setTimeout(() => deckPromptRef.current?.focus(), 0);
          }}
          onOpenSmartVariant={() => void openSmartVariant()}
          onChangeVariantRequirements={updateVariantRequirements}
          onUndoSmartVariant={() => {
            if (smartVariantBeforeApply === null) return;
            updateVariantRequirements(smartVariantBeforeApply);
            setSmartVariantBeforeApply(null);
          }}
          onChangeSettings={(settings) => {
            if (reuseDraft) setReuseDraft((current) => current ? { ...current, params: clone(settings), dirty: true } : current);
            else updateParams(settings);
          }}
          onVideoInputModeChange={reuseDraft || !selectedSingle || selectedSingle.data.kind !== "video" ? undefined : () => lockVideoInputMode(selectedSingle)}
        />
        <CanvasSmartVariantDialog
          open={smartVariantOpen}
          sources={smartVariantSession.current?.sources || []}
          currentSources={smartVariantSources}
          plan={smartVariantPlan}
          loading={smartVariantLoading}
          error={smartVariantError}
          busy={smartVariantBusy}
          chatModelsAvailable={chatModelsAvailable}
          onClose={closeSmartVariant}
          onCancel={cancelSmartVariant}
          onReanalyze={() => void openSmartVariant(true)}
          onApply={applySmartVariant}
          onPlanChange={setSmartVariantPlan}
        />
        <CanvasMinimap
          document={document}
          connectionStyle={connectionStyle}
          edgesVisible={edgesVisible}
          relatedEdgeIds={relatedConnectionEdgeIds}
          selectedIds={selectedIds}
          bounds={minimapBounds}
          stageSize={stageSize}
          zoomAt={zoomAt}
          fitView={fitView}
          onNavigate={panToWorld}
          onMoveNodes={moveMinimapNodes}
          nodeLabel={nodeLabel}
        />
        <CanvasFitButton
          className="canvas-minimap-fit canvas-minimap-fit-mobile"
          onFit={() => fitView()}
        />
        <CanvasAgentDock
          key={`${agentWorkspaceContext.creativeProjectId}:${agentWorkspaceContext.canvasId || "default"}`}
          open={agentDockOpen}
          onToggle={applyAgentDockOpen}
          status={agentDockStatus}
          chips={agentDockChips}
          references={agentDockReferences}
          context={agentWorkspaceContext}
          projectBrief={projectBrief}
          draftPrompt={agentDockDraftPrompt}
          draftPromptKey={agentDockDraftPromptKey}
          canvasDocument={document}
          selectedNodeIds={agentDockContext.nodeIds}
          selectedTotal={agentDockContext.nodeIds.length}
          contextBlock={agentDockContext.text}
          runtime={runtime}
          onFocusNodes={focusAgentDockNodes}
          focusSignal={agentDockFocusSignal}
          onApplyImages={applyAgentDockImages}
          onApplyText={applyAgentDockText}
          onApplyPlan={applyAgentDockPlan}
          onApplyCanvasPatch={applyAgentCanvasPatch}
          onCreateAgentNode={applyAgentDockAgentNode}
          onUseAsImagePrompt={applyAgentDockImageBranch}
          onUseAsVideoPrompt={applyAgentDockVideoBranch}
          notify={notify}
          onBusyChange={setAgentDockBusy}
          onPreviewImages={(images, index) => setAgentDockPreview({ images, index })}
        />
        {cloneDialogOpen && createPortal(
          <CanvasCloneDialog
            references={cloneReferences}
            assets={cloneAssets}
            initialAssetIds={preselectedCloneAssetIds}
            onAssetUploaded={(asset) => {
              if (asset.kind !== "image" && asset.kind !== "video" && asset.kind !== "audio") return;
            }}
            models={runtime?.models || []}
            defaultProviderId={runtime?.settings.defaultProviderId || null}
            defaultProviderName={runtime?.providers.find((provider) => provider.id === runtime?.settings.defaultProviderId)?.name}
            preselectedReferenceId={preselectedCloneReferenceId}
            notify={notify}
            onImportReference={() => openFilePicker(screenToWorld(stageSize.width / 2, stageSize.height / 2))}
            onClose={() => setCloneDialogOpen(false)}
            onApply={(job) => applyCloneJob(job)}
          />,
          window.document.body,
        )}
        <CanvasContextMenuLayer
          menu={contextMenu?.menu || null}
          position={contextMenu}
          node={contextNode || null}
          group={contextGroup || null}
          selectionCount={selectedIds.size}
          nodeGroups={contextMenuGroups}
          groupGroups={groupContextMenuGroups}
          canUndo={Boolean(canvasHistory.past.length)}
          canRedo={Boolean(canvasHistory.future.length)}
          emptyContentCount={emptyContentNodes.length}
          onClose={() => setContextMenu(null)}
          onCreateNode={(kind, world) => addNode(kind, world)}
          onOpenClone={() => setCloneDialogOpen(true)}
          onAskAgent={askAgentAboutCanvas}
          onUpload={openFilePicker}
          onOpenCreate={() => setContextMenu((current) => current ? { ...current, menu: "create" } : current)}
          onPaste={(position) => pasteFromClipboard(position)}
          onUndo={undo}
          onRedo={redo}
          onArrange={() => arrangeCanvasAction()}
          onFit={() => fitView()}
          onClean={deleteEmptyContentNodes}
        />
      </CanvasViewport>
      {panoramaNodeId && (() => {
        const panoramaNode = nodeById(document, panoramaNodeId);
        const reference = canvasAngleReference(panoramaNode, isCanvasReadyImageSource);
        if (!panoramaNode || !reference) return null;
        const imageParams = panoramaNode.data.generation?.params as ImageCreationSettings | undefined;
        const width = Number(panoramaNode.data.nativeWidth);
        const height = Number(panoramaNode.data.nativeHeight);
        const isEquirectangular = panoramaNode.data.generation?.presetId === "panorama_720"
          || panoramaNode.data.generation?.presetName === "720 全景"
          || imageParams?.aspect === "2:1"
          || (width > 0 && height > 0 && Math.abs(width / height - 2) < 0.08);
        return (
          <PanoramaWorkbench
            reference={reference}
            referenceWidth={width || undefined}
            referenceHeight={height || undefined}
            isEquirectangular={isEquirectangular}
            onApply={(snapshot) => applyPanoramaView(panoramaNode.id, snapshot)}
            onClose={closePanoramaWorkbench}
          />
        );
      })()}
      {lightbox && (() => {
        const viewerNode = nodeById(document, lightbox.nodeId);
        if (!viewerNode || !isCanvasReferenceableNode(viewerNode)) return null;
        const viewerItem = mediaViewerItemForCanvasNode(document, viewerNode, runtime);
        if (!viewerItem) return null;
        const viewerReferences = mediaViewerReferencesForCanvasNode(document, viewerNode.id);
        return <MediaViewer
          item={viewerItem}
          references={viewerReferences}
          initialCompare={lightbox.compare}
          onClose={() => {
            setLightbox(null);
            if (lightboxReturnPanel) setActivePanel(lightboxReturnPanel);
            setLightboxReturnPanel(null);
          }}
          onAngle={
            viewerNode.data.kind === "image" && isCanvasReadyImageSource(viewerNode)
              ? () => openImagePanorama(viewerNode.id)
              : undefined
          }
          onNotify={notify}
          onDownload={(variant) => {
            if (variant === "share") {
              void downloadCanvasShare(viewerNode);
              return;
            }
            downloadCanvasNode(viewerNode);
          }}
        />;
      })()}
      {layerWorkbenchNodeId && (() => {
        const layerNode = nodeById(document, layerWorkbenchNodeId);
        if (!layerNode?.data.layerSet?.layers.length || !layerNode.data.url) return null;
        return (
          <ImageLayerWorkbench
            key={layerNode.id}
            item={{
              id: layerNode.id,
              name: String(layerNode.data.name || "Banana 3 分层结果"),
              url: String(layerNode.data.url),
              layerSet: layerNode.data.layerSet,
            }}
            onClose={() => setLayerWorkbenchNodeId(null)}
            onNotify={notify}
          />
        );
      })()}
      {agentDockPreview && (() => {
        const image = agentDockPreview.images[agentDockPreview.index];
        if (!image?.url) return null;
        const label = (index: number) => `Agent 图片 ${index + 1}`;
        return (
          <MediaViewer
            item={{
              id: `agent-dock-${agentDockPreview.index}`,
              kind: "image",
              url: image.url,
              name: label(agentDockPreview.index),
              prompt: String(image.revisedPrompt || ""),
            }}
            references={agentDockPreview.images
              .map((item, index) => ({ id: `agent-dock-${index}`, kind: "image" as const, url: item.url, name: label(index) }))
              .filter((reference) => reference.url && reference.url !== image.url)}
            onClose={() => setAgentDockPreview(null)}
            onNotify={notify}
          />
        );
      })()}
      {reusePreview && (
        <div className="canvas-modal-backdrop canvas-reference-preview-backdrop" onClick={(event) => { if (event.target === event.currentTarget) setReusePreview(null); }}>
          <div className="canvas-reference-preview-modal canvas-draft-reference-preview">
            <header><div><b>{reusePreview.name}</b><small>临时复用参考图 · 不会修改原节点</small></div><button type="button" onClick={() => setReusePreview(null)} aria-label="关闭参考图预览"><WorkspaceIcon name="close" size={18} /></button></header>
            <div className="canvas-reference-preview-stage">{reusePreview.kind === "video" ? <video src={reusePreview.url} controls playsInline /> : <img src={reusePreview.url} alt={reusePreview.name} />}</div>
            <footer><button type="button" onClick={() => { removeReuseReference(reusePreview.id); setReusePreview(null); }}>移除这张参考图</button><button type="button" onClick={() => setReusePreview(null)}>关闭</button></footer>
          </div>
        </div>
      )}
      {textLightboxNodeId && (
        <CanvasTextLightbox
          node={nodeById(document, textLightboxNodeId)}
          onClose={() => setTextLightboxNodeId(null)}
          onNotify={notify}
          onUpdate={updateTextNode}
          onCreateAgentNode={createViewerAgentNode}
          onUseAsImagePrompt={createImageBranchFromText}
          onUseAsVideoPrompt={createVideoBranchFromText}
        />
      )}
      {isCanvasReadyImageSource(maskNode) && (
        <LocalEditEditor
          imageUrl={maskNode.data.url}
          initialMaskDataUrl={localEditMask?.url}
          initialPrompt={reuseDraft?.sourceNodeId === maskNode.id ? reuseDraft.prompt : maskNode.type === "upscale" ? "" : editorPromptFor(maskNode)}
          initialAnnotations={localEditMask?.annotations || []}
          initialFeather={localEditMask?.feather ?? 0}
          initialMoveGuide={Boolean(localEditMask?.sourceUrl)}
          onApply={(value, coverage, prompt, annotations, feather, moveSourceMaskDataUrl) => applyCanvasMask(value, coverage, prompt, annotations, feather, moveSourceMaskDataUrl)}
          onCancel={() => setMaskNodeId(null)}
        />
      )}
      {assetCollectionPickerNodeId && (() => {
        const pickerNode = nodeById(document, assetCollectionPickerNodeId);
        if (!pickerNode || !canAddCanvasAsset(pickerNode))
          return null;
        return (
          <CanvasAssetCollectionPicker
            node={pickerNode}
            preferredCollectionId={assetLibraryCollectionId}
            onClose={() => setAssetCollectionPickerNodeId(null)}
            onConfirm={async (collectionId) => {
              const success = await addViewerAsset(pickerNode, collectionId);
              if (success) setAssetLibraryCollectionId(collectionId);
              return success;
            }}
            onNotify={notify}
          />
        );
      })()}
      <CanvasPanelLayer
        activePanel={activePanel}
        canvasAssets={canvasAssets}
        creativeProjectId={currentProject?.projectId}
        projectName={currentProject?.name || "当前画布"}
        projectBrief={projectBrief}
        projectVersionCount={projectVersions.length}
        assetRefresh={assetRefresh}
        assetLibraryCollectionId={assetLibraryCollectionId}
        projectReferenceAssetIds={projectReferenceAssetIds}
        canReferenceAssets={Boolean(selectedGroupId || selectedSingle)}
        generationLogs={generationLogs}
        activityLogs={logs}
        canvasDocument={document}
        canvasId={activeProjectId}
        generationLogsLoading={generationLogsLoading}
        theme={theme}
        connectionStyle={connectionStyle}
        edgesVisible={edgesVisible}
        depthQuality={depthQuality}
        autoCheckpointIntervalMinutes={autoCheckpointIntervalMinutes}
        activityPanelScrollTop={activityPanelScrollTopRef.current}
        onCollectionSelectionChange={setAssetLibraryCollectionId}
        onAddAsset={addAssetToCanvas}
        onReferenceAsset={addAssetAsReference}
        onSetProjectReference={setProjectReference}
        onLocateAsset={locateAsset}
        onAddNodeToCollection={addNodeToCollection}
        onRefreshGenerationLogs={() => void refreshGenerationLogs()}
        onFocusTask={focusGenerationLog}
        onFocusNode={focusLogNode}
        onRestoreTaskContext={restoreGenerationLogContext}
        onPreserveAudioDraft={restoreGenerationLogContext}
        onCheckTaskRecord={checkCanvasTaskRecord}
        onRetryTask={retryGenerationLog}
        onBatchRetryVideoTasks={retryVideoGenerationLogsInBatch}
        onBatchRetryUpscaleTasks={retryUpscaleGenerationLogsInBatch}
        onContinueTask={continueGenerationLog}
        onCancelTask={stopGenerationLog}
        cancellableCanvasTaskIds={cancellableCanvasTaskIds}
        onRememberActivityScroll={(scrollTop) => {
          activityPanelScrollTopRef.current = scrollTop;
        }}
        canvasNodeIds={canvasNodeIds}
        canvasTaskIds={canvasTaskIds}
        onNotify={notify}
        onClose={() => setActivePanel(null)}
        onOpenAssetWorkbench={() => {
          setActivePanel(null);
          notify("工作流整理、导入导出已移至画布操作菜单。", "ok");
        }}
        onTheme={toggleTheme}
        onConnectionStyleChange={setConnectionStyle}
        onEdgesVisibleChange={setEdgesVisible}
        onDepthQualityChange={setDepthQuality}
        onAutoCheckpointIntervalMinutesChange={updateAutoCheckpointIntervalMinutes}
        onExportWorkflow={exportWorkflow}
        onExportProjectPackage={exportProjectPackage}
        onOpenProjectBrief={() => {
          setActivePanel(null);
          setProjectMenuOpen(true);
        }}
        onDraftProject={startProjectDraft}
        onCreateProjectNode={createProjectProgressNode}
        onSaveProjectVersion={() => {
          setActivePanel(null);
          setProjectMenuOpen(true);
          saveProjectVersion();
        }}
        onImportWorkflow={() => workflowInputRef.current?.click()}
        onScaffoldProject={scaffoldProject}
      />
      {notice && (
        <div
          className={`canvas-toast ${notice.kind === "error" ? "error" : ""}`}
        >
          <span><WorkspaceIcon name={notice.kind === "error" ? "failed" : "check"} size={16} /></span>
          <b>{notice.message}</b>
        </div>
      )}
      <input
        ref={fileInputRef}
        type="file"
        accept="image/*,video/*,audio/*"
        multiple
        hidden
        onChange={(event) => {
          if (event.target.files) {
            const position = pendingFilePositionRef.current;
            pendingFilePositionRef.current = null;
            void handleFiles(event.target.files, position || undefined);
          }
          event.currentTarget.value = "";
        }}
      />
      <input
        ref={workflowInputRef}
        type="file"
        accept="application/json,.json"
        hidden
        onChange={(event) => {
          const file = event.target.files?.[0];
          if (file) void importWorkflow(file);
          event.currentTarget.value = "";
        }}
      />
    </section>
  );
}

// Camera updates replace the document object, but they do not change the
// node/edge/group collections. Keep node cards out of that render path; this
// matters most when a canvas contains many image previews and rich text.
export { MemoizedCanvasNodeCard } from "@/components/canvas/CanvasNodeCard";

