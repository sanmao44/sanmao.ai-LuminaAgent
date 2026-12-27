/**
 * Stable Agent Runtime boundary.
 *
 * This contract intentionally contains protocol-neutral values only. HTTP,
 * provider SDKs, MCP and persistence adapters stay outside this package.
 */

import type { ModelCapabilities, ModelDescriptor, ModelMessage, ModelProvider, ModelProviderAttemptEvent, ModelRequest, ModelResponse, ModelRuntime } from './model';
import type { AgentExecutionPlanSummary, AgentPlanProposal, AgentVerificationGap, AgentVerificationSummary } from './agent-plan';
import type { AgentExecutionContext } from './agent-execution-context';
import type { AgentProjectCommandRequest, AgentProjectContext } from './project-command';
import type { AgentCommandReceipt } from './local-command';
import type { AgentExecutionStep } from './agent-execution-step';
import type { AgentAssistantProjectMutationFingerprint, AgentAssistantProjectReadbackTarget, AgentAssistantToolRecoveryReceipt } from './agent-recovery';
import type { AgentInteractionMode, AgentInteractionModeProvenance } from './planning';

export type { ModelCapabilities, ModelDescriptor, ModelMessage, ModelProvider, ModelProviderAttemptEvent, ModelRequest, ModelResponse, ModelRuntime } from './model';

export type AgentRunId = string;

/** Public receipt detail only. Never an authorization or an external content review. */
export type AgentRemoteDelivery = 'link_only' | 'unverified';

export type AgentAssistantRunAction = 'pause' | 'resume' | 'resume_interrupted' | 'resume_mcp_job' | 'cancel';

/** Information the assistant exposes when it must wait for a user answer. */
export type AgentAssistantRunInputRequest = {
  questionId: string;
  prompt: string;
  placeholder?: string;
  kind?: 'input' | 'plan_clarification' | 'plan_confirmation';
  options?: AgentPlanProposal['questions'][number]['options'];
  planProposal?: AgentPlanProposal;
  askedAt: string;
};

/** Durable execution position for a managed assistant run. */
export type AgentAssistantRunCheckpoint = {
  sequence: number;
  phase: 'before_tool' | 'after_tool' | 'waiting' | 'terminal';
  toolCallId?: string;
  toolName?: string;
  idempotencyKey?: string;
  inputDigest?: string;
  outputDigest?: string;
  outcome: 'not_started' | 'completed' | 'failed' | 'deferred' | 'unknown';
  replay: 'safe' | 'unsafe' | 'manual';
  recordedAt: string;
};

export type AgentAssistantRunRecovery = 'safe_to_continue' | 'needs_review' | 'cannot_resume';

/**
 * A bounded, redacted request snapshot used only for an explicit interrupted
 * run recovery. It deliberately excludes attachments, credentials and
 * provider/MCP configuration; the original request is never persisted whole.
 */
export type AgentAssistantRunInputSnapshot = AgentProjectContext & {
  version: 1;
  /** Optional only to read legacy records; new resumable snapshots require both fields. */
  interactionMode?: AgentInteractionMode;
  interactionModeProvenance?: AgentInteractionModeProvenance;
  messages: Array<{ role: 'user' | 'assistant'; content: string }>;
  /** Non-secret workspace identity needed to resume the same project scope. */
  context?: {
    schemaVersion: 1;
    creativeProjectId: string;
    chatId?: string;
    canvasId?: string;
    selectedNodeIds: string[];
    assetIds: string[];
  };
  /** Bounded project brief; file paths and credentials are never retained. */
  projectBrief?: {
    intent?: string;
    style?: string;
    audience?: string;
    constraints?: string;
    deliverable?: 'auto' | 'video' | 'image' | 'audio' | 'copy' | 'freeform';
  };
  acceptanceCriteria?: string[];
  memory?: string;
  persona?: string;
  source?: 'agent' | 'canvas';
  executionMode?: 'canvas-node' | 'agent-dock';
  model?: string;
  imageModelId?: string;
  task?: string;
  durationSeconds?: number;
  webMode?: 'off' | 'auto' | 'always';
  webSearch?: boolean;
  deliverable?: string;
  intentText?: string;
  skillId?: string;
};

export type AgentAssistantRunResumeCapability = 'text_only' | 'none';

/** System-owned context passed only to an explicit interrupted-run resume. */
export type AgentAssistantRunRecoveryContext = {
  resumed: true;
  /** Absent only when a text-only run failed before any tool was started. */
  checkpoint?: AgentAssistantRunCheckpoint;
  instruction: string;
  completedToolCalls?: number;
  toolName?: string;
  idempotencyKey?: string;
  outputDigest?: string;
  /** Previous bounded decision context; current Tool Runtime authorization still wins. */
  executionContext?: AgentExecutionContext;
  /** Private, bounded receipts from completed tools; never returned from the public run status API. */
  toolReceipts?: AgentAssistantToolRecoveryReceipt[];
  projectMutationFingerprints?: AgentAssistantProjectMutationFingerprint[];
  projectReadbackRequired?: boolean;
  projectReadbackTarget?: AgentAssistantProjectReadbackTarget;
};

export type AgentRunModelUsage = {
  providerAttempts: number;
  pendingProviderAttempts: number;
  inputTokens: number;
  inputTokenReports: number;
  outputTokens: number;
  outputTokenReports: number;
  totalTokens: number;
  totalTokenReports: number;
  providerReportedCostUsd: number;
  reportedCostAttempts: number;
};

export function readAgentRunModelUsage(value: unknown, pendingAttemptCount = 0): AgentRunModelUsage | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const source = value as Record<string, unknown>;
  const count = (key: string) => {
    const item = source[key];
    return typeof item === 'number' && Number.isSafeInteger(item) && item >= 0 ? item : 0;
  };
  const providerAttempts = count('providerAttempts');
  if (providerAttempts === 0 && source.providerAttempts !== 0) return null;
  const cost = source.providerReportedCostUsd;
  return {
    providerAttempts,
    pendingProviderAttempts: typeof pendingAttemptCount === 'number' && Number.isSafeInteger(pendingAttemptCount) && pendingAttemptCount >= 0
      ? pendingAttemptCount : 0,
    inputTokens: count('inputTokens'),
    inputTokenReports: count('inputTokenReports'),
    outputTokens: count('outputTokens'),
    outputTokenReports: count('outputTokenReports'),
    totalTokens: count('totalTokens'),
    totalTokenReports: count('totalTokenReports'),
    providerReportedCostUsd: typeof cost === 'number' && Number.isFinite(cost) && cost >= 0 ? cost : 0,
    reportedCostAttempts: count('reportedCostAttempts'),
  };
}
/** Lifecycle of a user-facing assistant task, separate from tool approval. */
export type AgentAssistantRunStatus = {
  runId: AgentRunId;
  state: 'running' | 'pausing' | 'paused' | 'waiting_for_input' | 'waiting_for_approval' | 'executing_approval' | 'cancelling' | 'succeeded' | 'failed' | 'cancelled' | 'interrupted';
  completedToolCalls: number;
  updatedAt: string;
  /** Observed model usage; provider cost is partial unless every attempt reported it. */
  modelUsage?: AgentRunModelUsage;
  checkpoint?: AgentAssistantRunCheckpoint;
  /** Bounded presentation projection of the durable plan; never grants a capability. */
  executionPlan?: AgentExecutionPlanSummary;
  recovery?: AgentAssistantRunRecovery;
  resumeCapability?: AgentAssistantRunResumeCapability;
  error?: string;
  verificationGap?: AgentVerificationGap;
  verificationSummary?: AgentVerificationSummary & { checkpointSequence: number };
  /** The saved verification belongs to an earlier checkpoint of an interrupted run. */
  verificationSummaryHistorical?: true;
  /** Explicit recovery can only run the original check in a read-only sandbox. */
  projectRetestAvailable?: true;
  /** Only a status lookup for the existing external job is possible. */
  mcpJobAvailable?: true;
  /** One automatic read-only continuation, claimed atomically on the server. */
  mcpJobAutoResumeAvailable?: true;
  /** The interrupted run came from an explicit pause or user-input gate; never resume it automatically. */
  automaticResumeBlocked?: true;
  /** The server has queued a safe model continuation; users may stop the queued retry. */
  automaticRecoveryPending?: true;
  /** Current live clarification; absent after the run is interrupted. */
  inputRequest?: AgentAssistantRunInputRequest;
  /** Safe-to-resume clarification retained after a service restart. */
  recoveryInputRequest?: AgentAssistantRunInputRequest;
};

/** User-visible execution stages. These records contain status labels only. */
export type AgentProgressStage =
  | 'thinking' | 'web_search' | 'tool' | 'artifact' | 'skill' | 'mcp' | 'image' | 'answering' | 'workspace_tool'
  | 'html_preparation' | 'html_generation' | 'html_receiving' | 'html_validation' | 'html_runtime' | 'html_repair' | 'html_packaging' | 'html_delivery';

export type AgentProgressOutcome = 'completed' | 'failed' | 'cancelled';

/** File metadata delivered by an Agent run; generated Office/ZIP bytes stay behind artifact URLs. */
export type AgentGeneratedFile = {
  name: string;
  mimeType: string;
  size: number;
  content?: string;
  encoding?: 'utf8' | 'base64';
  artifactId?: string;
  downloadUrl?: string;
  /** Stream a server-owned large local download directly through the browser. */
  streamDownload?: boolean;
  projectSaved?: boolean;
  projectFileName?: string;
  projectSaveError?: string;
};

export type AgentFollowUpKind = 'question' | 'image-edit';
export type AgentFollowUpRisk = 'none' | 'confirm';

/** A bounded, explicit next action. The UI never derives actions from prose. */
export type AgentFollowUpSuggestion = {
  id: string;
  label: string;
  prompt: string;
  kind: AgentFollowUpKind;
  risk: AgentFollowUpRisk;
  sourceMessageId?: string;
};

/** Safe defaults for completed text replies that do not contain their own direction section. */
export const DEFAULT_CHAT_FOLLOW_UPS: readonly AgentFollowUpSuggestion[] = [
  {
    id: 'default-chat-follow-up-example',
    label: '展开一个具体例子',
    prompt: '把上面的核心内容展开成一个具体例子。',
    kind: 'question',
    risk: 'none',
  },
  {
    id: 'default-chat-follow-up-compare',
    label: '比较方案和适用场景',
    prompt: '比较上面提到的不同方案，并说明各自适用场景。',
    kind: 'question',
    risk: 'none',
  },
  {
    id: 'default-chat-follow-up-steps',
    label: '整理成执行清单',
    prompt: '把上面的内容整理成可以直接执行的步骤清单。',
    kind: 'question',
    risk: 'none',
  },
];

export function defaultAgentChatFollowUps(): AgentFollowUpSuggestion[] {
  return DEFAULT_CHAT_FOLLOW_UPS.map((item) => ({ ...item }));
}

/**
 * Safe defaults for completed image replies that do not contain their own
 * continuation section. These prompts preserve the source image's subject and
 * composition and are always routed through the confirmation based image edit
 * path before any provider call.
 */
export const DEFAULT_IMAGE_FOLLOW_UPS: readonly AgentFollowUpSuggestion[] = [
  {
    id: 'default-image-follow-up-lighting',
    label: '优化光线和色彩',
    prompt: '优化光线和色彩，保持主体、构图和画面比例不变。',
    kind: 'image-edit',
    risk: 'confirm',
  },
  {
    id: 'default-image-follow-up-detail',
    label: '强化细节质感',
    prompt: '强化画面细节和质感，保持主体、构图和画面比例不变。',
    kind: 'image-edit',
    risk: 'confirm',
  },
  {
    id: 'default-image-follow-up-style',
    label: '尝试另一种风格',
    prompt: '尝试一种更精致的视觉风格，保持主体、构图和核心内容不变。',
    kind: 'image-edit',
    risk: 'confirm',
  },
];

export function defaultAgentImageFollowUps(): AgentFollowUpSuggestion[] {
  return DEFAULT_IMAGE_FOLLOW_UPS.map((item) => ({ ...item }));
}

export const AGENT_FOLLOW_UP_LIMIT = 3;
export const AGENT_FOLLOW_UP_LABEL_MAX_LENGTH = 120;
export const AGENT_FOLLOW_UP_PROMPT_MAX_LENGTH = 500;

const followUpUnsafeActionPattern = /(?:删除|付款|支付|购买|提交|发送|上传|运行|执行命令|打开链接|修改文件|覆盖文件|delete|pay|purchase|submit|send|upload|run command|execute command|open link|modify file|overwrite file)/iu;

function boundedFollowUpText(value: unknown, maxLength: number) {
  return typeof value === 'string' ? value.replace(/\s+/gu, ' ').trim().slice(0, maxLength).trim() : '';
}

function stableFollowUpId(prompt: string, index: number) {
  let hash = 2166136261;
  for (const character of prompt) {
    hash ^= character.codePointAt(0) || 0;
    hash = Math.imul(hash, 16777619);
  }
  return `follow-up-${(hash >>> 0).toString(36)}-${index + 1}`;
}

/** Validate untrusted model/application data before it crosses the UI boundary. */
export function sanitizeAgentFollowUps(value: unknown): AgentFollowUpSuggestion[] {
  if (!Array.isArray(value)) return [];
  const result: AgentFollowUpSuggestion[] = [];
  const seen = new Set<string>();
  for (const raw of value) {
    if (result.length >= AGENT_FOLLOW_UP_LIMIT || typeof raw !== 'object' || raw === null || Array.isArray(raw)) continue;
    const record = raw as Record<string, unknown>;
    const prompt = boundedFollowUpText(record.prompt, AGENT_FOLLOW_UP_PROMPT_MAX_LENGTH);
    if (!prompt || followUpUnsafeActionPattern.test(prompt)) continue;
    const kind = record.kind === 'image-edit' || record.kind === 'question' ? record.kind : null;
    const risk = record.risk === 'confirm' || record.risk === 'none' ? record.risk : null;
    if (!kind || !risk || (kind === 'question' && risk !== 'none') || (kind === 'image-edit' && risk !== 'confirm')) continue;
    const key = prompt.toLocaleLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    const label = boundedFollowUpText(record.label, AGENT_FOLLOW_UP_LABEL_MAX_LENGTH) || prompt;
    const id = boundedFollowUpText(record.id, 120) || stableFollowUpId(prompt, result.length);
    const sourceMessageId = boundedFollowUpText(record.sourceMessageId, 160);
    result.push({ id, label, prompt, kind, risk, ...(sourceMessageId ? { sourceMessageId } : {}) });
  }
  return result;
}

export type AgentProgressStep = {
  stage: AgentProgressStage;
  message: string;
  status: 'active' | 'waiting' | AgentProgressOutcome;
  durationMs?: number;
};

export type AgentProgressSnapshot = {
  runId: string;
  stage: AgentProgressStage;
  message: string;
  toolCalls: number;
  startedAt: number;
  updatedAt: number;
  /** Older processes may return only the current stage. */
  steps?: AgentProgressStep[];
  done: boolean;
};

export function htmlGenerationSteps(steps?: readonly AgentProgressStep[]): AgentProgressStep[] {
  return steps?.filter((step) => step.stage.startsWith('html_')) ?? [];
}

export function workspaceExecutionSteps(steps?: readonly AgentProgressStep[]): AgentProgressStep[] {
  return steps?.filter((step) => step?.stage === 'workspace_tool' && typeof step.message === 'string') ?? [];
}

export type AgentAssistantRunReply = {
  run: AgentAssistantRunStatus;
  /** Bounded prefix of the assistant's visible answer, including after a stop. */
  partialText?: string;
  result?: Record<string, unknown>;
  commandSteps?: AgentExecutionStep[];
};

export type AgentRunState =
  | 'created'
  | 'running'
  | 'completed'
  | 'failed'
  | 'cancelled';

export type AgentMessageRole = ModelMessage['role'];
export type AgentMessage = ModelMessage;

export type AgentEvent =
  | { type: 'AgentRunStarted'; runId: AgentRunId; at: number }
  | { type: 'ModelInvocationStarted'; runId: AgentRunId; at: number }
  | { type: 'ModelInvocationCompleted'; runId: AgentRunId; at: number; outputChars: number }
  | { type: 'AgentRunCompleted'; runId: AgentRunId; at: number }
  | { type: 'AgentRunFailed'; runId: AgentRunId; at: number; error: string };

export type AgentRequest = {
  runId: AgentRunId;
  messages: readonly AgentMessage[];
  model: ModelDescriptor;
  signal?: AbortSignal;
};

export type AgentResult = {
  run: {
    id: AgentRunId;
    state: AgentRunState;
  };
  output: string;
  modelId?: string;
  events: readonly AgentEvent[];
};

export interface ContextBuilder {
  build(request: AgentRequest): readonly AgentMessage[];
}

export type PolicyDecision = {
  allowed: boolean;
  reason?: string;
};

export interface AgentPolicy {
  decide(request: AgentRequest): PolicyDecision;
}

export type AgentToolDefinition = {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
};

export type ToolCall = {
  id: string;
  name: string;
  arguments: Record<string, unknown>;
};

export type ToolResult = {
  callId: string;
  ok: boolean;
  output: string;
};

export interface ToolRuntime {
  discover(): readonly AgentToolDefinition[];
  execute(call: ToolCall, signal?: AbortSignal): Promise<ToolResult>;
}

/** The user-facing portion of a pending tool call. */
export type AgentApprovalCall = {
  id: string;
  server: string;
  tool: string;
  risk: string;
  reason: string;
  argsPreview?: string;
  filesystemDiff?: string;
  operation?:
    | { type: 'project-typecheck' | 'project-command'; directory: string; commandId?: AgentProjectCommandRequest['commandId'] }
    | { type: 'project-terminal'; directory: string; command: string }
    | { type: 'install-package'; packageId: string; version: string; displayName?: string }
    | { type: 'hyperframes-render'; project: string; output: string };
};

/** Fixed local TypeScript check; callers cannot supply a command or arguments. */
export type AgentProjectTypecheckRequest = { directory: string };

export type AgentProjectTypecheckResult = {
  directory: string;
  exitCode: number | null;
  stdout: string;
  stderr: string;
  durationMs: number;
  timedOut: boolean;
  cancelled: boolean;
  outputTruncated: boolean;
  error?: string;
};

export type AgentProjectTypecheckSelection =
  | { ok: true; directory: string }
  | { ok: false; reason: string };

/** Application port backed by the locally installed trusted TypeScript compiler. */
export interface AgentProjectTypecheckPort {
  listAuthorizedRoots(): readonly string[];
  selectDirectory(input: {
    instruction: string;
    cwd: string;
    authorizedRoots: readonly string[];
    preferredDirectory?: string;
  }): AgentProjectTypecheckSelection;
  validateDirectory(directory: string, authorizedRoots: readonly string[]): AgentProjectTypecheckSelection;
  run(input: AgentProjectTypecheckRequest, options?: { signal?: AbortSignal; receipt?: AgentCommandReceipt }): Promise<AgentProjectTypecheckResult>;
}

/** One user action to restore a reviewed local file edit. */
export type AgentFilesystemUndo = {
  id: string;
  expiresAt: number;
  path: string;
};
