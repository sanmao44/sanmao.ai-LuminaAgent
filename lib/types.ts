import type { AgentConnectModels } from '@/packages/contracts/agent-connect';
import type { McpApprovalPolicy } from '@/lib/agent/approval';
import type { AgentModelHealthRecord } from '@/lib/agent/model-health';
import type { VideoModelParameterValues } from '@/packages/contracts/video-generation';
import type { ProviderCreativeTaskProtocol } from '@/packages/contracts/provider-creative-task';
import type { AudioModelClassification } from '@/packages/contracts/model-classification';
import type { AgentReasoningModelCapability } from '@/packages/contracts/agent-reasoning';
import type { AgentSearchSourceLink } from '@/packages/contracts/agent-search';
import type { MediaLibrarySettings } from '@/packages/contracts/storage';

export type { ProviderCreativeTaskProtocol } from '@/packages/contracts/provider-creative-task';

export type ProviderType = 'openai-compatible' | 'google-gemini';
export type ProviderPlatform = 'custom' | '65535' | '65535-claude-code' | 'apikl' | 'a6api' | 'openai' | 'new-api' | 'one-api' | 'openrouter' | 'siliconflow' | 'deepseek' | 'dashscope' | 'volcengine' | 'modelscope' | 'google-gemini' | 'apimart' | 'jimeng-cli' | 'agnes' | 'gitee' | 'cangyuan';
export type ProviderStatus = 'healthy' | 'idle' | 'error';
export type UpscaleProviderId = 'tencent-ci' | 'aliyun-viapi';
export type UpscaleModelId = 'tencent-super-resolution' | 'aliyun-standard-super-resolution' | 'aliyun-generative-super-resolution';
export type UpscaleOutputFormat = 'png' | 'jpg' | 'bmp';
export type UpscaleConnectionStatus = 'healthy' | 'idle' | 'error' | 'needs-bucket' | 'needs-authorization';
export type ModelKind = 'chat' | 'image' | 'video' | 'audio' | '3d' | 'unknown';
export type MediaKind = 'image' | 'video' | 'audio';
export type VideoTransport = 'auto' | 'native-task' | 'openai-videos' | 'jimeng-cli' | 'agnes-videos' | 'cangyuan-videos';
export type ProviderTextProtocol = 'chat-completions' | 'responses' | 'messages';
export type ModelBilling = 'free' | 'paid' | 'temporary-free';
export type WebSearchApiProvider = 'anysearch' | 'baidu-qianfan';
export type NativeSearchProtocol = 'openai-responses' | 'deepseek-tools' | 'gemini-grounding' | 'native-chat';
export type NativeSearchOverride = 'auto' | 'enabled' | 'disabled';
export type NativeSearchDetection = 'metadata' | 'model-id' | 'provider' | 'manual';
export type WebSearchSource = 'native' | 'external';

export type WebSearchDecisionStatus = 'searched' | 'not-needed' | 'disabled' | 'failed';

export type WebSearchDecisionMeta = {
  mode: 'auto' | 'always' | 'off';
  status: WebSearchDecisionStatus;
  reason?: string;
  query?: string;
};

export type WebSearchMeta = {
  source: WebSearchSource;
  protocol?: NativeSearchProtocol;
  modelId?: string;
  provider?: string;
  query: string;
  rawResultCount?: number;
  resultCount: number;
  sourceLinks?: AgentSearchSourceLink[];
  /** Successful DeepSeek Search requests; zero for a direct URL Fetch. */
  searchRequestCount?: number;
  /** DeepSeek Search/Fetch operation-level page fetch count for cost visibility. */
  fetchedCount?: number;
  status?: string;
  coverageNote?: string;
  rounds?: number;
  warnings?: string[];
  retryable?: boolean;
  suggestedAction?: string;
  fallbackFrom?: 'native';
  searchedAt: string;
};

export type ProviderConnection = {
  id: string;
  name: string;
  type: ProviderType;
  platform?: ProviderPlatform;
  modelLibraryEnabled: boolean;
  baseUrl: string;
  modelsPath?: string;
  chatPath?: string;
  imageGenerationPath?: string;
  imageEditPath?: string;
  imageUpscalePath?: string;
  imageUpscaleStatusPath?: string;
  responsesPath?: string;
  textProtocol?: ProviderTextProtocol;
  creativeTaskProtocol?: ProviderCreativeTaskProtocol;
  videoTransport?: VideoTransport;
  videoBaseUrl?: string;
  videoTaskPath?: string;
  videoTaskStatusPath?: string;
  videoGenerationPath?: string;
  videoQueryPath?: string;
  videoModelsPath?: string;
  videoPricingPath?: string;
  videoApiKeyMasked?: string;
  jimengCliPath?: string;
  jimengCliPollSeconds?: number;
  authHeader?: string;
  authPrefix?: string;
  status: ProviderStatus;
  /** Safe public flag indicating whether an API credential is configured. */
  apiKeyConfigured?: boolean;
  /** Set only after a real authenticated provider check succeeds. */
  credentialVerifiedAt?: string;
  enabledModelCount: number;
  lastSyncedAt?: string;
  maskedKey?: string;
  createdAt?: string;
};

export type ModelCapability =
  | 'chat'
  | 'vision'
  | 'generate'
  | 'edit'
  | 'reference'
  | 'typography'
  | 'transparent'
  | 'upscale'
  | 'fast'
  | 'speech'
  | 'voice-conversion'
  | 'audio-isolation'
  | 'transcription'
  | 'music-generate'
  | 'sound-effect'
  | 'audio-conversation'
  | '3d-generate'
  | 'web-search'
  | 'video-generate'
  | 'video-edit'
  | 'video-extend'
  | 'video-first-frame'
  | 'video-reference'
  /** The chat model explicitly accepts video input content blocks. */
  | 'video-input'
  | 'video-audio';

export type { CreativeReference, CreativeReferenceKind } from './creative-references';

export type RegistryModel = {
  id: string;
  providerId: string;
  providerName: string;
  /** Public model projection metadata; ProviderConnection remains the authority. */
  providerPlatform?: ProviderPlatform;
  rawId: string;
  source?: 'discovered' | 'manual';
  displayName: string;
  kind: ModelKind;
  enabled: boolean;
  published: boolean;
  capabilities: ModelCapability[];
  /** How the model's primary/audio purpose was determined. Optional for legacy records. */
  classification?: AudioModelClassification;
  billing?: ModelBilling;
  enabledByDefault?: boolean;
  contextWindow?: number;
  maxInputTokens?: number;
  maxOutputTokens?: number;
  nativeSearchProtocol?: NativeSearchProtocol;
  nativeSearchOverride?: NativeSearchOverride;
  nativeSearchDetection?: NativeSearchDetection;
};

export type UpscaleConnection = {
  provider: UpscaleProviderId;
  connected: boolean;
  maskedCredential: string;
  status: UpscaleConnectionStatus;
  verifiedAt?: string;
  bucket?: string;
  region?: string;
  errorCode?: string;
};

export type UpscaleModel = {
  id: UpscaleModelId;
  provider: UpscaleProviderId;
  providerId: string;
  providerName: string;
  displayName: string;
  rawId: string;
  description: string;
  detail: string;
  recommendation: string;
  scales: Array<1 | 2 | 3 | 4>;
  outputFormats?: UpscaleOutputFormat[];
  outputQuality?: { min: number; max: number; default: number };
  enabled: boolean;
  published: boolean;
  connected: boolean;
  generative?: boolean;
  links: { open: string; docs: ReadonlyArray<string>; pricing: string };
  capabilities: ModelCapability[];
  kind: 'image';
};

export type AppSettings = MediaLibrarySettings & {
  agentModelId: string | null;
  /** Optional server-side model used only to classify ambiguous requests. */
  intentClassifierModelId?: string | null;
  defaultImageModelId: string | null;
  defaultVideoModelId?: string | null;
  defaultProviderId: string | null;
  imageStoragePath?: string;
  videoStoragePath?: string;
  /** Computed read-only paths returned for storage adapters. */
  audioStoragePath?: string;
  mediaStorageUsesLegacyPaths?: boolean;
  webSearchProvider?: WebSearchApiProvider | null;
  webSearchConfigured?: boolean;
  webSearchKeyMasked?: string;
  webSearchAnySearchConfigured?: boolean;
  webSearchQianfanConfigured?: boolean;
  webSearchStoredConfigured?: boolean;
  webSearchAnySearchStoredConfigured?: boolean;
  webSearchQianfanStoredConfigured?: boolean;
  skillsEnabled?: boolean;
  skillsAutoApprove?: boolean;
  /** MCP 工具的审批档位：每次确认 / 标准信任 / 完全访问，缺省按标准信任。 */
  mcpApprovalPolicy?: McpApprovalPolicy;
  /** User policy for external MCP clients only, independent of the studio defaults. */
  agentConnectModels?: AgentConnectModels;
};

export type PublicState = {
  providers: ProviderConnection[];
  models: Array<RegistryModel & AgentReasoningModelCapability>;
  agentHealth?: AgentModelHealthRecord[];
  settings: AppSettings;
  upscaleConnections: UpscaleConnection[];
  upscaleModels: UpscaleModel[];
};

export type GeneratedImage = {
  url: string;
  revisedPrompt?: string;
  thoughtSummary?: string;
  layerSet?: import('@/packages/contracts/creative').ImageLayerSet;
  /** Non-enumerable metadata retained for generation-log observability. */
  providerTaskMetadata?: {
    costUsd?: number;
    imageSizeTier?: string;
    size?: string;
    expiresAt?: string;
  };
};

export type GeneratedVideo = {
  url: string;
  revisedPrompt?: string;
  taskId?: string;
  providerTaskId?: string;
  model?: string;
  duration?: number;
  width?: number;
  height?: number;
  localPath?: string;
  providerStatus?: string;
  progress?: number;
};

export type VideoGenerationInput = {
  prompt: string;
  model?: string;
  operation?: 'generate' | 'edit' | 'extend';
  seconds?: number;
  seed?: number;
  aspectRatio?: string;
  resolution?: string;
  firstFrame?: string;
  lastFrame?: string;
  referenceImages?: string[];
  referenceVideos?: string[];
  referenceVideo?: string;
  audios?: string[];
  audio?: string;
  /** Selects the legacy Dreamina multi-frame story command explicitly. */
  referenceMode?: 'multiframe' | 'multimodal';
  videoMode?: 'text' | 'keyframe' | 'reference';
  width?: number;
  height?: number;
  numFrames?: number;
  frameRate?: number;
  videoSize?: '720P' | '960P' | '2K';
  referenceVideoStartSeconds?: number;
  referenceVideoEndSeconds?: number;
  requireAudio?: boolean;
  generateAudio?: boolean;
  modelParameters?: VideoModelParameterValues;
};

/** A persisted creative reference used by a generation request or history log. */
export type ReferenceImageRecord = {
  id?: string;
  name: string;
  url: string;
  kind?: 'image' | 'video' | 'text';
  text?: string;
  mimeType?: string;
};

/** Persisted/wire-safe reference record shared by Agent and creative inputs. */
export type CreativeReferenceRecord = import('./creative-references').CreativeReference;

export type ClientReferenceImage = {
  id: string;
  name: string;
  kind?: 'image' | 'video' | 'text';
  dataUrl?: string;
  url?: string;
  text?: string;
  mimeType?: string;
  pending?: boolean;
};
