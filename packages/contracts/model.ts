/** Provider-neutral model contract. Provider SDKs and HTTP protocols stay in adapters. */

export const MEDIA_MODEL_INPUT_NOT_SUBMITTED = 'MEDIA_MODEL_INPUT_NOT_SUBMITTED';
export type ModelProviderFailureCode = typeof MEDIA_MODEL_INPUT_NOT_SUBMITTED;

/** Internal Agent transport signal for an explicitly rejected, safe model retry. */
export const SAFE_TRANSIENT_MODEL_REJECTION = 'provider_transient_rejected' as const;
export type SafeTransientModelFailureSignal = {
  errorCode: typeof SAFE_TRANSIENT_MODEL_REJECTION;
  retryable: true;
  retryAfterMs?: number;
};

export type ModelProviderFailureKind = 'http' | 'transport' | 'timeout' | 'input';
export type ModelProviderInputErrorCode = 'image_input_unsupported' | 'media_input_unavailable';

export type ModelProviderFailure = {
  providerPossiblyAccepted?: boolean;
  providerAcceptedTask?: boolean;
  providerTaskId?: string;
  providerRetryAfterMs?: number;
  providerResponse?: boolean;
  providerFailureKind?: ModelProviderFailureKind;
  providerFailureCode?: ModelProviderFailureCode;
  /** Local validation code; applications own any public copy for this condition. */
  providerInputErrorCode?: ModelProviderInputErrorCode;
  providerStatus?: number;
  status?: number;
  message?: string;
};

export type ModelCapability =
  | 'text'
  | 'reasoning'
  | 'toolUse'
  | 'structuredOutput'
  | 'vision'
  | 'imageGeneration'
  | 'audio'
  | 'videoInput';

export type ModelCapabilities = {
  text: boolean;
  reasoning: boolean;
  toolUse: boolean;
  structuredOutput: boolean;
  vision?: boolean;
  imageGeneration?: boolean;
  audio?: boolean;
  videoInput?: boolean;
};

export type ModelDescriptor = {
  id: string;
  displayName: string;
  capabilities: ModelCapabilities;
};

export type ModelMessageRole = 'system' | 'user' | 'assistant';

export type ModelMessage = {
  role: ModelMessageRole;
  content: string;
};

export type ModelRequest = {
  runId: string;
  messages: readonly ModelMessage[];
  model: ModelDescriptor;
  signal?: AbortSignal;
};

export type ModelUsage = {
  inputTokens?: number;
  outputTokens?: number;
  totalTokens?: number;
  /** Monetary amount explicitly reported by the provider; never a local estimate. */
  providerReportedCostUsd?: number;
};

export type ModelProviderAttemptEvent = {
  attemptId: string;
  phase: 'started' | 'completed' | 'failed';
  modelId?: string;
  usage?: ModelUsage;
};

export type ModelResponse = {
  content: string;
  modelId?: string;
  usage?: ModelUsage;
};

export interface ModelProvider {
  invoke(request: ModelRequest): Promise<ModelResponse>;
}

export interface ModelRuntime {
  descriptor: ModelDescriptor;
  provider: ModelProvider;
  invoke(request: Omit<ModelRequest, 'model'>): Promise<ModelResponse>;
}
