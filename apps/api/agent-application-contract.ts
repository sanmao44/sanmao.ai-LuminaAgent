import type { ModelProviderFailure, ModelProviderInputErrorCode } from '../../packages/contracts/model';
import type { AgentContextCompactionSnapshot } from '../../packages/contracts/agent-context-compaction';
import type { AgentProjectWorkspaceSnapshot } from '../../packages/contracts/project-terminal';
import type { AgentWorkspaceChangeStep } from '../../packages/contracts/agent-execution-step';
import type { AgentAssistantToolRecoveryReceipt } from '../../packages/contracts/agent-recovery';
import type { AgentProjectWorktreeIdentity } from '../../packages/contracts/project-worktree';

export type AgentAssistantCheckpointInput = {
  phase: 'before_tool' | 'after_tool' | 'waiting' | 'terminal';
  toolCallId?: string;
  toolName?: string;
  idempotencyKey?: string;
  inputDigest?: string;
  outputDigest?: string;
  outcome: 'not_started' | 'completed' | 'failed' | 'deferred' | 'unknown';
  replay: 'safe' | 'unsafe' | 'manual';
};

/** Controls a live assistant application run between bounded operations. */
export type AgentAssistantExecutionControl = {
  signal: AbortSignal;
  readSteering?(): readonly string[];
  /** Private, bounded model-generated history summary retained with a managed run. */
  readContextCompaction?(): AgentContextCompactionSnapshot | null;
  saveContextCompaction?(snapshot: Omit<AgentContextCompactionSnapshot, 'checkpointSequence'>): Promise<void>;
  /** Private, bounded project fingerprints persisted only while a managed run is active. */
  readWorkspaceBaseline?(): AgentProjectWorkspaceSnapshot | null;
  saveWorkspaceBaseline?(snapshot: AgentProjectWorkspaceSnapshot): Promise<void>;
  registerWorkspaceReview?(review: () => Promise<AgentWorkspaceChangeStep>): void;
  checkpoint(options?: {
    completedToolCall?: boolean;
    checkpoint?: AgentAssistantCheckpointInput;
    /** Private bounded evidence for safe interrupted-run continuation. */
    toolReceipt?: Omit<AgentAssistantToolRecoveryReceipt, 'sequence'>;
    /** Private identity of the active AgentRun worktree, retained across later tool checkpoints. */
    projectWorktreeIdentity?: AgentProjectWorktreeIdentity;
    /** Opaque bounded context; the Agent Application owns its schema. */
    executionContext?: unknown;
    beforePause?: () => Promise<void>;
    afterResume?: () => Promise<void>;
  }): Promise<void>;
  /** Queue a managed run for safe continuation after a confirmed transient model transport failure. */
  requestSafeContinuationRecovery?(reason: 'transient_model_continuation' | 'tool_budget_continuation', retryAfterMs?: number): Promise<boolean>;
  now(): number;
};

export type AgentJsonOutput = {
  kind: 'json';
  body: Record<string, unknown>;
  status?: number;
  /** First-party application copy only. Never forward tool or provider diagnostics here. */
  publicError?: string;
};

export type AgentStreamOutput = {
  kind: 'stream';
  body: ReadableStream<Uint8Array>;
  status?: number;
  headers?: Record<string, string>;
};

export type AgentApplicationOutput = AgentJsonOutput | AgentStreamOutput;

/** Resolve only the bounded input code emitted by the application stream. */
export function publicModelInputErrorForCode(code: unknown): { errorCode: ModelProviderInputErrorCode; message: string } | null {
  if (code === 'image_input_unsupported') {
    return {
      errorCode: code,
      message: '当前选择的模型不支持图片输入。请切换到支持图片理解的模型（例如 DeepSeek Flash）后重试。',
    };
  }
  if (code === 'media_input_unavailable') {
    return {
      errorCode: code,
      message: '本地图片尚未发送给模型：当前没有可用的公网图片中转。请稍后重试，或在高级设置中配置公网媒体地址。',
    };
  }
  return null;
}

/** Map only known local input validation failures to first-party public copy. */
export function publicModelInputError(error: unknown) {
  if (!error || typeof error !== 'object') return null;
  const failure = error as ModelProviderFailure;
  if (failure.providerFailureKind !== 'input' || failure.providerResponse !== false) return null;
  return publicModelInputErrorForCode(failure.providerInputErrorCode);
}

export function applicationJson(body: Record<string, unknown>, options?: Pick<AgentJsonOutput, 'status' | 'publicError'>): AgentJsonOutput {
  return { kind: 'json', body, ...options };
}

export function applicationStream(body: ReadableStream<Uint8Array>, headers?: Record<string, string>, status?: number): AgentStreamOutput {
  return { kind: 'stream', body, ...(headers ? { headers } : {}), ...(status === undefined ? {} : { status }) };
}
