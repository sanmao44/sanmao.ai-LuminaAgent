import type { CreationSettings, ImageCreationSettings, VideoCreationSettings } from '../creation/settings';
import type { PublicState, UpscaleOutputFormat } from '../types';
import type { LocalEditAnnotation } from '../local-edit';
import type {
  AngleCameraState,
  AngleOutputSpec,
  LightingState,
  SubjectType,
  ViewMode,
} from '../angle-control';
import type { ProvenanceEdge } from '../provenance/types';
import type { ImageLayerSet } from '../../packages/contracts/creative';
import type { AudioTranscriptionResult } from '../../packages/contracts/audio-transcription';
import type { SpeechAdvancedOptions } from '../../packages/contracts/audio-synthesis';
import type { Cangyuan3DOptions, Cangyuan3DView, CangyuanMediaOutput, CangyuanMediaTaskStatus, CangyuanMusicOptions } from '../../packages/contracts/cangyuan-media';

export type CanvasNodeType = 'media' | 'prompt' | 'generator' | 'upscale' | 'video-editor' | 'angle';
export type CanvasMediaKind = 'image' | 'video' | 'audio' | '3d';
export type CanvasReferenceMediaKind = Exclude<CanvasMediaKind, '3d'>;
/** Node kinds accepted by the canvas creation command. */
export type CanvasNodeCreationKind =
  | 'image'
  | 'video'
  | 'audio'
  | 'threeD'
  | 'text'
  | 'workflowImage'
  | 'workflowVideo'
  | 'upscale'
  | 'videoEditor'
  | 'angle';
/** A non-destructive range that reuses the original video source. */
export type CanvasVideoClipState = {
  version: 1;
  /** Source node kept only for provenance; playback still uses `data.url`. */
  sourceNodeId?: string;
  startTime: number;
  endTime: number;
  volume: number;
  muted: boolean;
  playbackRate: 0.5 | 1 | 1.5 | 2;
  fit: 'contain' | 'cover';
  scale?: number;
  x?: number;
  y?: number;
  opacity?: number;
};
export type CanvasVideoEditorTrack = 'video' | 'audio' | 'reference-audio' | 'caption' | 'graphics' | 'broll' | 'effect';
export type CanvasVideoEditorClipType = 'image' | 'video' | 'audio' | 'caption' | 'effect';
export type CanvasVideoEditorTransition = 'cut' | 'fade' | 'dissolve' | 'wipe' | 'slide' | 'none';
export type CanvasVideoEditorMotionPath = 'none' | 'pan-left' | 'pan-right' | 'pan-up' | 'pan-down' | 'zoom-in' | 'zoom-out';
/** Normalized text box recovered from a reference frame (top-left origin). */
export type CanvasVideoEditorTextBox = {
  x: number;
  y: number;
  width: number;
  height: number;
};

/** A timed token inside a caption clip, relative to that clip's start. */
export type CanvasVideoEditorWord = {
  start: number;
  end: number;
  text: string;
};

/**
 * A small, deterministic layout contract recovered from a reference shot.
 * It describes composition rather than generated pixels so browser preview,
 * browser export, and FFmpeg can consume the same data.
 */
export type CanvasVideoEditorLayoutMode = 'full' | 'split-horizontal' | 'split-vertical' | 'picture-in-picture' | 'card';
export type CanvasVideoEditorLayoutRegion = {
  x: number;
  y: number;
  width: number;
  height: number;
  radius?: number;
};
export type CanvasVideoEditorLayout = {
  mode: CanvasVideoEditorLayoutMode;
  backgroundColor?: string;
  surfaceColor?: string;
  accentColor?: string;
  gap?: number;
  padding?: number;
  radius?: number;
  primary?: CanvasVideoEditorLayoutRegion;
  secondary?: CanvasVideoEditorLayoutRegion;
};

export type CanvasVideoEditorClip = {
  id: string;
  /** Original semantic clip id when a clone timeline is opened in the editor. */
  sourceClipId?: string;
  /** Original clone shot index used by the server-side re-assembler. */
  shotIndex?: number;
  /** Reusable clone visual component this clip instantiates, when present. */
  componentId?: string;
  /** Semantic clone role (performance, B-roll, graphic, transition, ...). */
  role?: string;
  sourceNodeId?: string;
  /** Audio node that supplied the text for an auto-generated caption draft. */
  generatedFromNodeId?: string;
  /** Timeline audio instance whose edits carry these caption cues with it. */
  generatedFromClipId?: string;
  /** Semantic media retained when a clone graphics clip is copied into editorState. */
  url?: string;
  mediaKind?: 'image' | 'video';
  source?: 'reference-video' | 'generated-media';
  visualSystemId?: string;
  visualSystemState?: 'enter' | 'active' | 'update' | 'exit';
  track: CanvasVideoEditorTrack;
  type: CanvasVideoEditorClipType;
  name: string;
  start: number;
  /** Duration on the editor timeline (after the clip playback rate is applied). */
  duration: number;
  sourceOffset: number;
  text?: string;
  /** Word-level caption timing. Times are relative to this clip's start. */
  words?: CanvasVideoEditorWord[];
  /** Explicit caption font size in output pixels. */
  fontSize?: number;
  /** Caption background opacity, from transparent to opaque. */
  captionBackgroundOpacity?: number;
  /** Semantic role for text overlays; graphics are kept separate from narration captions. */
  textRole?: 'caption' | 'graphics';
  /** Whether this clip participates in preview/export. Omitted means enabled. */
  enabled?: boolean;
  /** Original visual-card style hint retained for a later renderer/editor pass. */
  graphicsStyle?: string;
  /** Deterministic local effect name recovered from a reference timeline. */
  effect?: string;
  /** Position label retained when a graphics event is edited in the canvas. */
  position?: string;
  /** Normalized visual-card text box, kept separate from the manual x/y nudge. */
  textBox?: CanvasVideoEditorTextBox;
  /** Explicit composition recovered from the reference shot. */
  layout?: CanvasVideoEditorLayout;
  scale?: number;
  opacity?: number;
  x?: number;
  y?: number;
  volume?: number;
  playbackRate?: 0.5 | 1 | 1.5 | 2;
  fit?: 'contain' | 'cover';
  fadeIn?: number;
  /** Transition applied when this video clip enters after the previous V1 clip. */
  transitionIn?: CanvasVideoEditorTransition;
  transitionDuration?: number;
  transitionDirection?: 'left' | 'right' | 'up' | 'down';
  /** Normalized motion cue recovered from the reference shot analysis. */
  motionPath?: CanvasVideoEditorMotionPath;
};

export type CanvasVideoEditorState = {
  version: 1;
  projectDuration: number;
  fps: number;
  aspect: string;
  /** Output canvas quality preset used by the editor preview/export handoff. */
  resolution?: "720p" | "1080p" | "2K" | "4K";
  clips: CanvasVideoEditorClip[];
  mutedTracks: CanvasVideoEditorTrack[];
  /** Source media the user intentionally removed from the editable timeline. */
  excludedSourceNodeIds?: string[];
  /** Lower reference ambience/music while the clone voice track is speaking. */
  referenceAudioDucking?: boolean;
  /** Tracks hidden from preview and export. Missing means every track is enabled. */
  disabledTracks?: CanvasVideoEditorTrack[];
};
export type CanvasConnectionStyle = 'curve' | 'straight' | 'orthogonal';
export type CanvasGenerationStatus = 'idle' | 'draft' | 'queued' | 'running' | 'completed' | 'failed';
export type CanvasTaskTracking = 'stale' | 'stopped';
export type CanvasVariantStatus = 'pending' | 'running' | 'completed' | 'failed';
export type CanvasMaskStatus = 'pending' | 'running' | 'used' | 'failed' | 'unconfirmed';
/** Local, non-generative image operations available from an image node. */
export type CanvasImageOperation = 'outpaint' | 'resize' | 'crop' | 'grid' | 'grid-compose' | 'transform';

export type CanvasImageOperationMeta = {
  operation: CanvasImageOperation;
  sourceNodeId?: string;
  sourceNodeIds?: string[];
  inputWidth: number;
  inputHeight: number;
  outputWidth: number;
  outputHeight: number;
  /** Exact original-image rectangle in a locally padded outpaint canvas. */
  sourceRect?: { x: number; y: number; width: number; height: number };
  /** Immutable padded canvas used to restore pixels when a generation is recovered. */
  sourceCanvasUrl?: string;
  prompt?: string;
  params?: Record<string, string | number | boolean | number[]>;
  createdAt?: number;
};
export type CanvasInputRole =
  | 'prompt'
  | 'context'
  | 'reference-image'
  | 'audio'
  | 'mask'
  | 'video'
  | 'first-frame'
  | 'last-frame'
  | 'upscale-image';

export type CanvasVariantState = {
  id: string;
  instruction: string;
  status: CanvasVariantStatus;
  resultIds: string[];
  taskIds?: string[];
  /** Local observation state; it never claims that a remote provider was cancelled. */
  taskTracking?: CanvasTaskTracking;
  progress?: number;
  error?: string;
  updatedAt?: number;
};

export type CanvasImageGenerationParams = ImageCreationSettings;
export type CanvasVideoGenerationParams = VideoCreationSettings;
export type CanvasGenerationParams = CreationSettings;

/** Settings owned by an independent canvas upscale node. */
export type CanvasUpscaleParams = {
  kind: "upscale";
  model: string;
  scale: 1 | 2 | 3 | 4;
  target: "auto" | "1K" | "2K" | "4K";
  seed: number;
  colorCorrection: "wavelet" | "none";
  algorithm: "lanczos" | "bicubic" | "nearest";
  outputFormat?: UpscaleOutputFormat;
  outputQuality?: number;
  prompt?: string;
};

/** Persisted controls for the dedicated image-to-image angle node. */
export type CanvasAngleParams = {
  kind: 'angle';
  camera: AngleCameraState;
  cameraStart: AngleCameraState | null;
  subjectType: SubjectType;
  cameraMode: ViewMode;
  lighting: LightingState;
  angleNote: string;
  angleGuide: boolean;
  output: AngleOutputSpec;
  referenceNodeId?: string;
  referenceMedia?: {
    id?: string;
    name?: string;
    url?: string;
    assetId?: string;
  };
};

/** Alias kept explicit for callers that model the node rather than its params. */
export type CanvasAngleNodeConfig = CanvasAngleParams;

export type CanvasNodeParams = CanvasGenerationParams | CanvasUpscaleParams;

export type CanvasGenerationMeta = {
  kind: CanvasMediaKind;
  prompt: string;
  /** Prompt entered by the user, excluding opaque preset instructions. */
  userPrompt?: string;
  params: CanvasNodeParams;
  modelId?: string;
  modelName?: string;
  providerName?: string;
  presetId?: string;
  presetName?: string;
  /** Identifies the automatic image-to-video workflow. */
  generationType?: "one_click_cinematic" | string;
  sourceImageNodeId?: string;
  sourceImageUrl?: string;
  sourceImageAssetId?: string;
  duration?: number;
  wowLevel?: 1 | 2 | 3 | 4 | 5;
  directingMode?: "auto" | "one_take" | "montage";
  aspectRatio?: string;
  creativity?: "strict" | "balanced" | "bold";
  userDirection?: string;
  directorPlan?: Record<string, unknown>;
  finalVideoPrompt?: string;
  negativePrompt?: string;
  error?: string;
  /** Full provenance for an image produced by a dedicated angle node. */
  angle?: {
    camera: AngleCameraState;
    cameraStart: AngleCameraState | null;
    angleNote: string;
    angleGuide: boolean;
    output: AngleOutputSpec;
    referenceNodeId?: string;
    referenceMedia?: {
      id?: string;
      name?: string;
      url?: string;
      assetId?: string;
    };
  };
  operation?: "generate" | "edit" | "reference-generate" | "upscale" | "extend";
  referenceIds?: string[];
  projectReferenceAssetIds?: string[];
  sourceGeneratorId?: string;
  parentNodeId?: string;
  /** The completed media node whose prompt/parameters were copied for a new branch. */
  reuseSourceNodeId?: string;
  taskId?: string;
  /** Agent multi-prompt batch identity and stable placement metadata. */
  batchId?: string;
  batchIndex?: number;
  batchTotal?: number;
  batchPrompt?: string;
  variantBatchId?: string;
  variantIndex?: number;
  variantInstruction?: string;
  createdAt?: number;
  /** Elapsed time from request start until the provider returned the result. */
  durationMs?: number;
  updatedAt?: number;
  provenance?: ProvenanceEdge[];
};

/** Reproducibility details for text-to-speech audio nodes. */
export type CanvasAudioGenerationMeta = {
  text: string;
  engine: 'provider' | 'offline';
  advancedOptions?: SpeechAdvancedOptions;
  /** Archived project asset URL for replaying a prior generation. */
  url?: string;
  name?: string;
  assetId?: string;
  modelName?: string;
  /** Requested model preference (`auto` or a stable registry model ID). */
  requestedModelId?: string;
  modelId?: string;
  voice?: string;
  format?: string;
  speed?: number;
  createdAt: number;
};

/** User-editable text retained when a narration task fails before producing audio. */
export type CanvasAudioDraft = {
  text: string;
  voice?: string;
  modelId?: string;
  format?: string;
  speed?: number;
  applyTextNormalization?: 'auto' | 'on' | 'off';
  engine?: string;
  languageCode?: string;
  language?: string;
  seed?: number;
  similarityBoost?: number;
  stability?: number;
  voiceId?: string;
  emotion?: string;
  instruct?: string;
  dialogue?: Array<{ text: string; voice: string }>;
  dialogueText?: string;
  aigcWatermark?: boolean;
  bitrate?: SpeechAdvancedOptions['bitrate'];
  channel?: SpeechAdvancedOptions['channel'];
  effectIntensity?: number;
  effectPitch?: number;
  effectTimbre?: number;
  effects?: SpeechAdvancedOptions['effects'];
  timberWeights?: SpeechAdvancedOptions['timberWeights'];
  scenario?: SpeechAdvancedOptions['scenario'];
  imageUrls?: SpeechAdvancedOptions['imageUrls'];
  audioUrls?: SpeechAdvancedOptions['audioUrls'];
  videoUrls?: SpeechAdvancedOptions['videoUrls'];
  latexRead?: boolean;
  pitch?: number;
  pronunciationTone?: string;
  sampleRate?: SpeechAdvancedOptions['sampleRate'];
  soundEffects?: SpeechAdvancedOptions['soundEffects'];
  textNormalizationMode?: SpeechAdvancedOptions['textNormalizationMode'];
  volume?: number;
  updatedAt?: number;
};

export type CanvasAudioTranscriptionDraft = {
  modelId?: string;
  language?: string;
  customLanguage?: string;
  prompt?: string;
  responseFormat?: 'json' | 'text' | 'verbose_json';
  temperature?: number;
  updatedAt?: number;
};

export type CanvasAudioTranscriptionMeta = Omit<AudioTranscriptionResult, 'historyError'> & {
  sourceAudioName: string;
  createdAt: number;
};

export type CanvasAudioMusicDraft = {
  modelId?: string;
  prompt: string;
  options: CangyuanMusicOptions;
  updatedAt?: number;
};

/** Canvas projection of the authoritative asynchronous music task. */
export type CanvasAudioMusicTask = {
  id: string;
  modelId: string;
  providerModel?: string;
  modelName: string;
  prompt?: string;
  status: CangyuanMediaTaskStatus;
  outputs: CangyuanMediaOutput[];
  error?: string;
  providerStatus?: string;
  createdAt: string;
  updatedAt?: string;
};

export type CanvasThreeDDraft = {
  modelId?: string;
  prompt: string;
  options: Cangyuan3DOptions;
  /** Node bindings follow source edits. Null keeps an uploaded or cleared slot independent. */
  referenceNodes?: Partial<Record<'image' | Cangyuan3DView, string | null>>;
};

export type CanvasThreeDTaskSnapshot = {
  id: string;
  modelId: string;
  modelName: string;
  prompt?: string;
  status: CangyuanMediaTaskStatus;
  outputs: CangyuanMediaOutput[];
  error?: string;
  providerStatus?: string;
  createdAt: string;
  updatedAt?: string;
};

export type CanvasHistoryEntry = {
  id: string;
  operation: "generate" | "edit" | "inpaint" | "outpaint" | "upscale" | "extend";
  prompt: string;
  presetId?: string;
  presetName?: string;
  params?: CanvasNodeParams;
  referenceIds: string[];
  resultIds?: string[];
  parentNodeId?: string;
  taskId?: string;
  status: "pending" | "running" | "completed" | "failed";
  error?: string;
  createdAt: number;
  updatedAt?: number;
};

export type CanvasNodePresentation = {
  hidden?: boolean;
  compoundId?: string;
  role?: "editor" | "lineage" | "result" | "reference";
};

/** Persisted UI/lifecycle metadata for the mask attached to an image node. */
export type CanvasMaskState = {
  url: string;
  assetId?: string;
  /** A locally composed move guide sent to the provider beside the original source. */
  sourceAssetId?: string;
  sourceUrl?: string;
  moveSourceMaskAssetId?: string;
  moveSourceMaskUrl?: string;
  /** Inline move guide retained for older canvas documents. */
  sourceImageDataUrl?: string;
  status: CanvasMaskStatus;
  coverage?: number;
  annotations?: LocalEditAnnotation[];
  /** Feather radius in source-image pixels, clamped to 0–48 on restore. */
  feather?: number;
  taskId?: string;
  error?: string;
  createdAt?: number;
  updatedAt?: number;
};

export type CanvasNodeData = {
  kind?: CanvasMediaKind;
  url?: string;
  name?: string;
  role?: string;
  model?: string;
  providerName?: string;
  status?: CanvasGenerationStatus;
  statusLabel?: string;
  /** Local observation state; it never claims that a remote provider was cancelled. */
  taskTracking?: CanvasTaskTracking;
  progress?: number;
  /** Timestamp for the currently active generation, used by the canvas timer. */
  processingStartedAt?: number;
  /** Last meaningful local progress signal; polling does not refresh it. */
  taskUpdatedAt?: number;
  jobId?: string;
  /** Local recovery draft origin; it is not an active provider task. */
  recoveryTaskId?: string;
  text?: string;
  /** Original Agent request kept alongside the visible response for reruns/audit. */
  agentPrompt?: string;
  /** Latest Agent response rendered in the prompt card. */
  agentResponse?: string;
  prompt?: string;
  params?: CanvasNodeParams;
  /** Video nodes automatically derive their input mode from connected images until locked. */
  videoInputModeAuto?: boolean;
  /** Distinguishes an explicit manual lock from legacy auto-mode state. */
  videoInputModeLocked?: boolean;
  assetId?: string;
  sourceAssetId?: string;
  /** Stable asset-library identity carried by references into the canvas. */
  storageKey?: string;
  /** MIME type of an imported media asset, kept for reliable audio handling. */
  mimeType?: string;
  /** Source layers for a 65535 Banana 3 layered image result. */
  layerSet?: ImageLayerSet;
  autoFit?: boolean;
  nativeWidth?: number;
  nativeHeight?: number;
  /** Duration of a loaded video in milliseconds, when available. */
  durationMs?: number;
  /** Native media duration for a referenced video clip, in milliseconds. */
  sourceDurationMs?: number;
  /** Trim and playback metadata for a video node; editor outputs may materialize it. */
  videoClip?: CanvasVideoClipState;
  /** Identifies the node operation that produced the current media URL. */
  resultSource?: "upscale-node";
  referenceOrder?: string[];
  generation?: CanvasGenerationMeta;
  speechGeneration?: CanvasAudioGenerationMeta;
  speechGenerations?: CanvasAudioGenerationMeta[];
  speechDraft?: CanvasAudioDraft;
  transcriptionDraft?: CanvasAudioTranscriptionDraft;
  /** @deprecated Read-only compatibility for canvases saved before transcription history was introduced. */
  transcription?: CanvasAudioTranscriptionMeta;
  transcriptions?: CanvasAudioTranscriptionMeta[];
  musicDraft?: CanvasAudioMusicDraft;
  soundEffectDraft?: CanvasAudioMusicDraft;
  /** @deprecated Read-only compatibility for canvases saved before music task history was introduced. */
  musicTask?: CanvasAudioMusicTask;
  musicTasks?: CanvasAudioMusicTask[];
  threeDDraft?: CanvasThreeDDraft;
  threeDTask?: CanvasThreeDTaskSnapshot;
  /** One line per requested batch variation on a generator node. */
  variantRequirements?: string[];
  /** Editing buffer that preserves empty lines while the user types. */
  variantRequirementsText?: string;
  smartVariantSnapshot?: {
    categories: string[];
    variants: { instruction: string; category?: string; sources?: string[] }[];
    sources: { id: string; name: string; text: string }[];
  };
  /** Runtime/persisted status for each variation in the latest batch. */
  variantStates?: CanvasVariantState[];
  variantBatchId?: string;
  variantGroupId?: string;
  editor?: CanvasEditorState;
  history?: CanvasHistoryEntry[];
  presentation?: CanvasNodePresentation;
  /** Mask metadata is kept beside params so the canvas can explain its state. */
  mask?: CanvasMaskState;
  /** True when this result was created from a request that included a mask. */
  maskApplied?: boolean;
  maskSourceNodeId?: string;
  /** Metadata for a locally rendered image transform. */
  imageOperation?: CanvasImageOperationMeta;
  /** Persisted edit plan for a video-editor node; it is not a rendered media URL. */
  videoEditor?: CanvasVideoEditorState;
  /** Metadata for a locally generated depth-map video. */
  depthVideo?: {
    sourceNodeId?: string;
    model?: string;
    /** Current output mode; grayscale is retained for legacy persisted nodes. */
    mode?: "model" | "grayscale";
    quality?: "low" | "medium" | "high";
    inferenceSide?: number;
    exportSide?: number;
    frameQuality?: number;
    fps?: number;
    frameCount?: number;
    startedAt?: number;
    completedAt?: number;
  };
  /** Configuration for an independent angle node. */
  angle?: CanvasAngleParams;
  [key: string]: unknown;
};

export type CanvasEditorState = {
  expanded?: boolean;
  draftPrompt?: string;
  draftParams?: CanvasGenerationParams;
  draftReferenceIds?: string[];
  activeHistoryId?: string;
  dirty?: boolean;
};

export type CanvasNode = {
  id: string;
  type: CanvasNodeType;
  x: number;
  y: number;
  w?: number;
  h?: number;
  /** Persisted paint order inside the transformed canvas world. */
  zIndex?: number;
  groupId?: string;
  data: CanvasNodeData;
};

export type CanvasEdge = {
  id: string;
  source: string;
  target: string;
  /** Optional subset of a grouped source selected for this connection. */
  sourceNodeIds?: string[];
  sourcePort?: 'left' | 'right';
  targetPort?: 'left' | 'right';
  inputRole?: CanvasInputRole;
  order?: number;
  kind?: 'manual' | 'generated' | 'variant' | 'lineage' | 'reference';
};

export type CanvasGroup = {
  id: string;
  name: string;
  nodeIds: string[];
  /** Persisted user-selected accent used to identify the group. */
  color?: string;
  /** Persisted top-level paint order shared with ungrouped nodes. */
  zIndex?: number;
};

export type CanvasCamera = {
  x: number;
  y: number;
  zoom: number;
};

export type CanvasDocument = {
  version: string;
  nodes: CanvasNode[];
  edges: CanvasEdge[];
  groups: CanvasGroup[];
  camera: CanvasCamera;
};

export type CanvasProject = {
  collaborationRevision?: number;
  id: string;
  /** Stable creative-project identity shared with chat, assets and tasks. */
  projectId?: string;
  name: string;
  createdAt: number;
  updatedAt: number;
};

export type CanvasRuntimeModel = {
  id: string;
  providerId: string;
  providerName: string;
  displayName: string;
  kind: 'image' | 'video' | 'chat' | 'unknown';
  enabled: boolean;
  published: boolean;
  capabilities?: string[];
};

/** Backward-compatible name used by the canvas client. Runtime state is the app's public registry. */
export type CanvasRuntimeState = PublicState;

export type CanvasSnapshot = Pick<CanvasDocument, 'nodes' | 'edges' | 'groups' | 'camera'>;
