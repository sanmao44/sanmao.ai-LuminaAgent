import { mcpJobAtCheckpoint, sameMcpJob } from '@/packages/agent-core/mcp-job';
import type { McpJobReadback, McpJobReceipt } from '@/packages/contracts/mcp';
import { connectorInstruction } from '@/packages/agent-core/connector-request';
import { projectRetestAtCheckpoint } from '@/packages/agent-core/project-retest';
import type { ProjectRetest, ProjectRetestReceipt } from '@/packages/contracts/agent-project-retest';
import { readAgentExecutionPlanSummary, readAgentPlanProposal, readAgentVerificationSummary, type AgentVerificationSummary } from '@/packages/contracts/agent-plan';
import { verificationReasons } from '@/packages/agent-core/delivery-verification';
import { createHash, randomUUID } from 'node:crypto';
import type { AgentAssistantRunAction, AgentAssistantRunCheckpoint, AgentAssistantRunInputRequest, AgentAssistantRunInputSnapshot, AgentAssistantRunRecovery, AgentAssistantRunRecoveryContext, AgentAssistantRunReply, AgentAssistantRunResumeCapability } from '@/packages/contracts/agent';
import { readAgentRunModelUsage } from '@/packages/contracts/agent';
import type { ModelProviderAttemptEvent } from '@/packages/contracts/model';
import { applyAgentRunModelUsage, type AgentRunModelUsageAggregate } from '@/packages/agent-core/model-usage';
import type { AgentExecutionContext } from '@/packages/contracts/agent-execution-context';
import { isAgentContextCompactionSnapshot, type AgentContextCompactionSnapshot } from '@/packages/contracts/agent-context-compaction';
import { isAgentImageToolCheckpoint, SAVED_IMAGE_UNVERIFIABLE, type AgentSavedImageDelivery, type AgentAssistantRunImageDeliveryStatus } from '@/packages/contracts/agent-image-delivery';
import type { AgentAssistantProjectMutationFingerprint, AgentAssistantProjectReadbackTarget, AgentAssistantToolRecoveryReceipt } from '@/packages/contracts/agent-recovery';
import { agentRecoveryHistoryCanContinue, agentRecoveryMutationFingerprint, agentRecoveryReadbackMatches, agentRecoveryReadbackTarget, readAgentAssistantProjectReadbackTarget, appendAgentAssistantProjectMutationFingerprint, appendAgentAssistantToolRecoveryReceipt, isAgentLocalRecoveryReceipt, readAgentAssistantToolRecoveryReceipt, readAgentAssistantToolRecoveryReceipts } from '@/packages/agent-core/assistant-run-recovery';
import { savedAgentImageAtCheckpoint } from '@/packages/tool-runtime/image-delivery-capability';
import { isAgentReasoningEffort } from '@/packages/contracts/agent-reasoning';
import { isAgentInteractionMode, isAgentInteractionModeProvenance, resolveAgentInteractionMode } from '@/packages/contracts/planning';
import { isAgentProjectDirectory } from '@/packages/contracts/project-command';
import type { AgentAssistantRunReviewSnapshot } from '@/packages/contracts/agent-parallel-review';
import { createTaskRepository } from '@/lib/repositories/task-repository';
import { finishAgentRun } from '@/lib/agent/progress';
import { mergeCommandSteps, readCommandSteps } from '@/lib/agent/command-step-history';
import { isSafeTransientModelFailure, restoreSafeTransientModelFailure, safeProviderRetryAfterMs } from '@/packages/model-runtime/provider-recovery';
import type { AgentExecutionStep, AgentExecutionStepListener } from '@/packages/contracts/agent-execution-step';
import type { AgentWorkspaceChangeStep } from '@/packages/contracts/agent-execution-step';
import type { AgentProjectWorkspaceSnapshot } from '@/packages/contracts/project-terminal';
import { readAgentProjectWorkspaceSnapshot } from '@/packages/contracts/project-terminal';
import { applicationJson, publicModelInputErrorForCode, type AgentApplicationOutput, type AgentAssistantExecutionControl } from './agent-application-contract';
import type { AgentHttpInput } from './agent-http-contract';

type ManagedRunCheckpointOptions = NonNullable<Parameters<AgentAssistantExecutionControl['checkpoint']>[0]> & {
  savedImageDelivery?: AgentSavedImageDelivery;
  jobRead?: McpJobReceipt | 'retryable';
};

export type AgentManagedExecutionControl = Omit<AgentAssistantExecutionControl, 'checkpoint'> & {
  readonly runId?: string;
  recordProviderAttempt?: (event: ModelProviderAttemptEvent) => Promise<void>;
  /** The original user message and answers to server-issued clarification questions. */
  readClarifiedInstruction?: () => string | undefined;
  /** Pin a preflight selection across replies. This does not authorize a tool. */
  waitingConnector?: () => string | undefined;
  rememberWaitingConnector?: (id: string) => void;
  checkpoint(options?: ManagedRunCheckpointOptions): Promise<void>;
  recordCommandStep?: AgentExecutionStepListener;
  takeProjectRetest?: () => ProjectRetest | undefined;
  saveMcpJob?: (proof: McpJobReadback, callId: string) => Promise<void>;
  saveVerificationSummary?: (summary: AgentVerificationSummary, lastCallId: string, retest?: ProjectRetest) => Promise<void>;
};

export type AgentAssistantRunInvoker = (
  input: AgentHttpInput,
  execution: AgentManagedExecutionControl,
) => Promise<AgentApplicationOutput>;

export type AgentAssistantRunGuidanceKind = 'answer' | 'confirm_plan';

export type AgentAssistantRunJobReader = (proof: McpJobReadback, execution: AgentManagedExecutionControl) => Promise<AgentApplicationOutput>;

export type AgentAssistantRunProjectRetester = (proof: ProjectRetest, execution: AgentManagedExecutionControl) => Promise<AgentApplicationOutput>;

export type AgentAssistantRunExecutionRecord = {
  id: string;
  idempotencyKey?: string;
  createdAt: string;
  ownerHash: string;
  runId: string;
  instanceId: string;
  /** Monotonic fencing token; every recovery claim invalidates older writers. */
  executionGeneration?: number;
  /** Cross-instance liveness lease; prevents a status poll from stealing a healthy run. */
  leaseExpiresAt?: string;
  /** Automatic recovery is allowed only after an interrupted run that was actively running, never a user pause. */
  backgroundResumeEligible?: boolean;
  /** One automatic continuation per distinct safe boundary; zero means no tool had started. */
  automaticResumeCheckpointSequence?: number;
  /** Automatic continuation attempts consumed for this checkpoint; saturates at MAX_SAFE_INTEGER. */
  automaticResumeAttempts?: number;
  /** A confirmed safe continuation queued against a durable checkpoint. */
  continuationRecovery?: {
    reason: 'transient_model_continuation' | 'tool_budget_continuation';
    checkpointSequence: number;
    nextAttemptAt: string;
  };
  /** Recent bounded progress fingerprints prevent safe budget continuations from looping. */
  toolBudgetContinuation?: { progressDigests: string[] };
  state: AgentAssistantRunReply['run']['state'];
  /** Last visible answer prefix saved only if the user stops. */
  partialText?: string;
  completedToolCalls: number;
  /** Private, cumulative replay permission, persisted with each tool checkpoint. */
  requestReplaySafe?: boolean;
  /** Private, bounded tool receipts; never projected into the public run reply. */
  toolReceipts?: AgentAssistantToolRecoveryReceipt[];
  projectMutationFingerprints?: AgentAssistantProjectMutationFingerprint[];
  projectReadbackRequired?: boolean;
  projectReadbackTarget?: AgentAssistantProjectReadbackTarget;
  projectRecoveryHistorySafe?: boolean;
  updatedAt: string;
  modelUsage?: AgentRunModelUsageAggregate;
  pendingProviderAttemptIds?: string[];
  checkpoint?: AgentAssistantRunCheckpoint;
  verificationSummary?: AgentAssistantRunReply['run']['verificationSummary'];
  projectRetest?: ProjectRetestReceipt;
  savedMcpJob?: McpJobReadback & { sequence: number; retryableRead?: boolean };
  mcpJobAutoResumeUsed?: true;
  /** Private continuation data; never included in public run replies. */
  contextCompaction?: AgentContextCompactionSnapshot;
  /** Private receipt, atomically bound to the last completed image tool. */
  savedImageDelivery?: AgentSavedImageDelivery;
  /** Last bounded routing context observed at a durable checkpoint. */
  executionContext?: AgentExecutionContext;
  recovery?: AgentAssistantRunRecovery;
  resumeCapability?: AgentAssistantRunResumeCapability;
  inputSnapshot?: AgentAssistantRunReviewSnapshot;
  error?: string;
  result?: Record<string, unknown>;
  commandSteps?: AgentExecutionStep[];
  /** Private baseline retained only while this project task is active, waiting or recoverable. */
  workspaceBaseline?: AgentProjectWorkspaceSnapshot;
  inputRequest?: AgentAssistantRunInputRequest;
  /** Kept privately across restart so a safe waiting run can accept its original answer. */
  recoveryInputRequest?: AgentAssistantRunInputRequest;
  waitingConnectorId?: string;
  clarificationTurnIndex?: number;
};

export type AgentAssistantRunActionOutcome = AgentAssistantRunReply | null;

function pendingJobMessage(job: McpJobReadback) {
  return `外部任务 ${job.id} 已提交，尚未确认最终结果。可以继续查询原任务，不会重新提交。`;
}

type Deferred = { promise: Promise<void>; resolve: () => void };
type InputMessage = Record<string, unknown>;
type InitialUserAttachments = {
  references?: unknown[];
  files?: unknown[];
};
type LiveRun = {
  storageId: string;
  instanceId: string;
  executionGeneration: number;
  controller: AbortController;
  record: AgentAssistantRunExecutionRecord;
  commandSteps: Map<string, AgentExecutionStep>;
  workspaceReview?: () => Promise<AgentWorkspaceChangeStep>;
  workspaceReviewFinished: boolean;
  partialText: string;
  pauseRequested: boolean;
  pauseWaiter: Deferred | null;
  settling: boolean;
  retesting: boolean;
  guidanceInFlight: boolean;
  input: AgentHttpInput;
  initialIntentText: string;
  initialUserAttachments: InitialUserAttachments;
  guidanceTexts: string[];
  steering: Map<string, { text: string }>;
  invoke: AgentAssistantRunInvoker;
  execute?: (input: AgentHttpInput) => Promise<void>;
  writeChain: Promise<unknown>;
  cancelSettlementTimer?: ReturnType<typeof setTimeout>;
  commandOutputCheckpointTimer?: ReturnType<typeof setTimeout>;
  heartbeatTimer?: ReturnType<typeof setInterval>;
};

const INSTANCE_ID = randomUUID();
const store = createTaskRepository<AgentAssistantRunExecutionRecord>({
  fileName: 'agent-assistant-runs.json',
  fileMode: 0o600,
  maxList: 500,
});
const liveRuns = new Map<string, LiveRun>();
const interruptedResumeInFlight = new Set<string>();

const CANCEL_SETTLEMENT_GRACE_MS = 1_500;
const COMMAND_OUTPUT_CHECKPOINT_INTERVAL_MS = 1_000;
const RUN_LEASE_TTL_MS = 60_000;
const RUN_HEARTBEAT_INTERVAL_MS = 15_000;
const CONTINUATION_RECOVERY_BASE_DELAY_MS = 1_000;
const CONTINUATION_RECOVERY_MAX_DELAY_MS = 5 * 60_000;
const CONTINUATION_RECOVERY_MAX_RETRY_AFTER_MS = 7 * 24 * 60 * 60_000;
const TOOL_BUDGET_PROGRESS_HISTORY_LIMIT = 64;
const MAX_PARTIAL_ANSWER_CHARS = 20_000;
const SNAPSHOT_MAX_MESSAGE_CHARS = 20_000;
const SNAPSHOT_MAX_TOTAL_CHARS = 60_000;
const SNAPSHOT_MAX_SHORT_VALUE_CHARS = 500;
const SNAPSHOT_ALLOWED_KEYS = new Set([
  'messages', 'context', 'projectBrief', 'acceptanceCriteria', 'memory', 'persona', 'source', 'executionMode', 'model', 'imageModelId', 'task',
  'durationSeconds', 'webMode', 'webSearch', 'deliverable', 'intentText', 'skillId', 'reasoningEffort', 'parallelReview', 'projectDirectory',
  'interactionMode', 'interactionModeProvenance',
]);
const SNAPSHOT_CONTROL_KEYS = new Set(['managedRun', 'runId', 'stream']);

function normalizedRunId(value: string) {
  const runId = String(value || '').trim();
  return runId.length > 0 && runId.length <= 200 ? runId : null;
}

function ownerHash(owner: string) {
  return createHash('sha256').update(owner).digest('hex');
}

function storageId(ownerDigest: string, runId: string) {
  return createHash('sha256').update(ownerDigest).update('\0').update(runId).digest('hex');
}

function nowIso() {
  return new Date().toISOString();
}

function isActive(state: AgentAssistantRunExecutionRecord['state']) {
  return state === 'running' || state === 'pausing' || state === 'paused' || state === 'waiting_for_input' || state === 'cancelling';
}

function canOwnRunLease(state: AgentAssistantRunExecutionRecord['state']) {
  return state === 'running' || state === 'pausing' || state === 'paused' || state === 'waiting_for_input' || state === 'cancelling';
}

function hasLiveExecutionLease(record: AgentAssistantRunExecutionRecord, now = Date.now()) {
  if (!canOwnRunLease(record.state)) return false;
  const explicitExpiry = Date.parse(record.leaseExpiresAt || '');
  if (Number.isFinite(explicitExpiry)) return explicitExpiry > now;
  const lastUpdate = Date.parse(record.updatedAt);
  return Number.isFinite(lastUpdate) && lastUpdate + RUN_LEASE_TTL_MS > now;
}

function replyOf(record: AgentAssistantRunExecutionRecord, live?: Pick<LiveRun, 'commandSteps' | 'partialText'>): AgentAssistantRunReply & { run: AgentAssistantRunImageDeliveryStatus } {
  const verification = readAgentVerificationSummary(record.verificationSummary);
  const executionPlan = readAgentExecutionPlanSummary(record.executionContext?.plan);
  const modelUsage = readAgentRunModelUsage(record.modelUsage, record.pendingProviderAttemptIds?.length || 0);
  const sequence = record.verificationSummary?.checkpointSequence;
  const currentSequence = record.checkpoint?.sequence ?? 0;
  // A crash mid-batch may leave only an earlier observation. Only show it as history on interruption.
  const showVerification = sequence !== undefined && Number.isSafeInteger(sequence) && sequence > 0
    && (sequence === currentSequence || (record.state === 'interrupted' && sequence < currentSequence));
  const verificationSummaryHistorical = showVerification && record.state === 'interrupted' && sequence !== currentSequence;
  const recoveryInputRequest = record.state === 'interrupted'
    && record.recovery === 'safe_to_continue'
    && record.checkpoint?.phase === 'waiting'
    && record.checkpoint.replay === 'safe'
    ? record.recoveryInputRequest
    : undefined;
  const commandSteps = readCommandSteps(live?.commandSteps.size ? [...live.commandSteps.values()] : record.commandSteps, isActive(record.state));
  const partialText = isActive(record.state) ? live?.partialText
    : ['cancelled', 'failed', 'interrupted'].includes(record.state) ? record.partialText : undefined;
  return {
    run: {
      runId: record.runId,
      state: record.state,
      completedToolCalls: record.completedToolCalls,
      updatedAt: record.updatedAt,
      ...(modelUsage ? { modelUsage } : {}),
      ...(executionPlan ? { executionPlan } : {}),
      ...(record.state === 'failed' && typeof record.result?.verificationGap === 'string' && Object.hasOwn(verificationReasons, record.result.verificationGap)
        ? { verificationGap: record.result.verificationGap as keyof typeof verificationReasons } : {}),
      ...(record.checkpoint ? { checkpoint: record.checkpoint } : {}),
      ...(verification && showVerification ? { verificationSummary: { ...verification, checkpointSequence: sequence } } : {}),
      ...(verificationSummaryHistorical ? { verificationSummaryHistorical: true as const } : {}),
      ...(record.state === 'interrupted' && record.recovery === 'safe_to_continue'
        && savedAgentImageAtCheckpoint(record.checkpoint, record.savedImageDelivery) ? { savedImageDeliveryAvailable: true as const } : {}),
      ...(record.state === 'interrupted' && record.recovery === 'safe_to_continue'
        && projectRetestAtCheckpoint(record) ? { projectRetestAvailable: true as const } : {}),
      ...(record.state === 'interrupted' && record.recovery === 'safe_to_continue'
        && mcpJobAtCheckpoint(record) ? {
          mcpJobAvailable: true as const,
          ...(!record.mcpJobAutoResumeUsed && record.backgroundResumeEligible !== false
            ? { mcpJobAutoResumeAvailable: true as const } : {}),
        } : {}),
      ...(record.state === 'interrupted' && record.backgroundResumeEligible === false
        ? { automaticResumeBlocked: true as const } : {}),
      ...(record.state === 'interrupted' && hasAutomaticRecoveryBudget(record)
        ? { automaticRecoveryPending: true as const, automaticResumeBlocked: true as const } : {}),
      ...(record.recovery ? { recovery: record.recovery } : {}),
      ...(record.resumeCapability ? { resumeCapability: record.resumeCapability } : {}),
      ...(record.error ? { error: record.error } : {}),
      ...(record.inputRequest ? { inputRequest: record.inputRequest } : {}),
      ...(recoveryInputRequest ? { recoveryInputRequest } : {}),
    },
    ...(partialText ? { partialText } : {}),
    ...(record.result ? { result: record.result } : {}),
    ...(commandSteps.length ? { commandSteps } : {}),
  };
}

function deferred(): Deferred {
  let resolvePromise!: () => void;
  const promise = new Promise<void>((resolve) => { resolvePromise = resolve; });
  return { promise, resolve: resolvePromise };
}

function canReplayRequest(record: AgentAssistantRunExecutionRecord) {
  if (record.resumeCapability === 'text_only' && record.inputSnapshot?.interactionMode === 'plan') return true;
  // A legacy multi-step run only retained the latest receipt; its history cannot be proven read-only.
  return record.requestReplaySafe ?? (record.completedToolCalls <= 1 && record.checkpoint?.replay === 'safe');
}

function canContinueProjectRecovery(record: AgentAssistantRunExecutionRecord) {
  const receipts = readAgentAssistantToolRecoveryReceipts(record.toolReceipts);
  return record.resumeCapability === 'text_only'
    && record.inputSnapshot?.interactionMode === 'work'
    && typeof record.inputSnapshot.projectDirectory === 'string'
    && record.projectRecoveryHistorySafe === true
    && agentRecoveryHistoryCanContinue(receipts || [], record.checkpoint, true, true)
    && receipts?.some((receipt) => receipt.projectResult?.kind === 'terminal' || receipt.projectResult?.kind === 'filesystem') === true;
}

function replayBarrier(current: AgentAssistantRunExecutionRecord, patch: Partial<AgentAssistantRunExecutionRecord>) {
  const checkpoint = patch.checkpoint;
  if (checkpoint?.phase !== 'before_tool' && checkpoint?.phase !== 'after_tool' && patch.completedToolCalls === undefined) return {};
  const unfinished = current.checkpoint?.phase === 'before_tool'
    && (checkpoint?.phase !== 'after_tool' || current.checkpoint.toolCallId !== checkpoint.toolCallId);
  const requestReplaySafe = canReplayRequest(current) && !unfinished && (checkpoint?.phase === 'before_tool'
    || (checkpoint?.phase === 'after_tool' && checkpoint.outcome === 'completed'
      && checkpoint.replay === 'safe' && !isAgentImageToolCheckpoint(checkpoint)));
  // A bound image receipt authorizes delivery only, never a fresh provider invocation.
  if (!requestReplaySafe && checkpoint?.replay === 'safe' && !patch.savedImageDelivery) {
    return { requestReplaySafe, checkpoint: { ...checkpoint, replay: 'manual' as const } };
  }
  return { requestReplaySafe };
}

async function writeRun(
  run: LiveRun,
  patch: Partial<AgentAssistantRunExecutionRecord> | ((current: AgentAssistantRunExecutionRecord) => Partial<AgentAssistantRunExecutionRecord>),
  shouldWrite?: () => boolean,
  jobRead?: ManagedRunCheckpointOptions['jobRead'],
) {
  const operation = run.writeChain.then(async () => {
    if (shouldWrite && !shouldWrite()) return null;
    const updated = await store.updateIf(run.storageId, (current) => {
      if (!isActive(current.state) || current.ownerHash !== run.record.ownerHash || current.runId !== run.record.runId) return null;
      const currentGeneration = Number.isInteger(current.executionGeneration) ? current.executionGeneration : 0;
      if (current.instanceId !== run.instanceId || currentGeneration !== run.executionGeneration) {
        // A newer process has claimed this run. Stop this invocation before it
        // can issue another tool call or publish a stale terminal result.
        run.controller.abort(new Error('AGENT_STALE_EXECUTION'));
        if (liveRuns.get(run.storageId) === run) liveRuns.delete(run.storageId);
        return null;
      }
      const resolvedPatch = typeof patch === 'function' ? patch(current) : patch;
      if (resolvedPatch.mcpJobAutoResumeUsed) {
        const job = liveJobForReadback(current);
        if (!job || current.checkpoint?.sequence !== run.record.checkpoint?.sequence
          || !sameMcpJob(job, liveJobForReadback(run.record))) return null;
      }
      const saved = current.savedMcpJob;
      // Carry the private proof across the exact read and its matching receipt only.
      const probe = resolvedPatch.checkpoint;
      const carry = probe && saved && mcpJobAtCheckpoint(current) && probe.toolName === saved.reader
        && probe.inputDigest === saved.inputDigest && (probe.phase === 'before_tool' && probe.outcome === 'unknown'
          || probe.phase === 'after_tool' && current.checkpoint?.phase === 'before_tool'
            && current.checkpoint.toolCallId === probe.toolCallId && (jobRead === 'retryable' ? probe.outcome === 'failed'
              : probe.outcome === 'completed' && jobRead?.kind === saved.kind && jobRead.id === saved.id && jobRead.state !== 'failed'));
      const next = {
        ...current,
        ...(resolvedPatch.checkpoint && current.continuationRecovery?.checkpointSequence !== resolvedPatch.checkpoint.sequence
          ? { continuationRecovery: undefined } : {}),
        ...(probe || (resolvedPatch.state && !isActive(resolvedPatch.state) && resolvedPatch.state !== 'interrupted')
          ? { savedMcpJob: carry ? { ...saved, sequence: probe.sequence, retryableRead: jobRead === 'retryable' } : undefined } : {}),
        ...(resolvedPatch.checkpoint || (resolvedPatch.state && !isActive(resolvedPatch.state)) ? { projectRetest: undefined } : {}),
        ...resolvedPatch,
        ...(run.commandSteps.size ? { commandSteps: readCommandSteps([...run.commandSteps.values()], true) } : {}),
        ...replayBarrier(current, resolvedPatch),
        leaseExpiresAt: canOwnRunLease(resolvedPatch.state ?? current.state)
          ? new Date(Date.now() + RUN_LEASE_TTL_MS).toISOString()
          : undefined,
        executionGeneration: run.executionGeneration,
        updatedAt: nowIso(),
        id: run.storageId,
      };
      return next;
    });
    // Publish only a committed revision. Missing/replaced rows must stop the
    // invocation before another tool is started, never act as a checkpoint.
    if (updated) run.record = updated;
    else if (liveRuns.get(run.storageId) === run) {
      run.controller.abort(new Error('AGENT_STALE_EXECUTION'));
      liveRuns.delete(run.storageId);
    }
    return updated;
  });
  run.writeChain = operation.then(() => undefined, () => undefined);
  return operation;
}

function persistCommandSteps(run: LiveRun) {
  if (liveRuns.get(run.storageId) !== run || !run.commandSteps.size) return;
  void writeRun(run, { commandSteps: readCommandSteps([...run.commandSteps.values()], true) }).catch(() => undefined);
}

function scheduleCommandOutputCheckpoint(run: LiveRun) {
  if (run.commandOutputCheckpointTimer) return;
  run.commandOutputCheckpointTimer = setTimeout(() => {
    run.commandOutputCheckpointTimer = undefined;
    if (liveRuns.get(run.storageId) !== run || !isActive(run.record.state)) return;
    persistCommandSteps(run);
  }, COMMAND_OUTPUT_CHECKPOINT_INTERVAL_MS);
  run.commandOutputCheckpointTimer.unref?.();
}

function clearCommandOutputCheckpoint(run: LiveRun) {
  if (run.commandOutputCheckpointTimer) clearTimeout(run.commandOutputCheckpointTimer);
  run.commandOutputCheckpointTimer = undefined;
}

function startRunHeartbeat(run: LiveRun) {
  if (run.heartbeatTimer || !canOwnRunLease(run.record.state)) return;
  run.heartbeatTimer = setInterval(() => {
    if (liveRuns.get(run.storageId) !== run || !canOwnRunLease(run.record.state)) {
      clearRunHeartbeat(run);
      return;
    }
    void renewRunLease(run).catch(() => undefined);
  }, RUN_HEARTBEAT_INTERVAL_MS);
  run.heartbeatTimer.unref?.();
}

function clearRunHeartbeat(run: LiveRun) {
  if (run.heartbeatTimer) clearInterval(run.heartbeatTimer);
  run.heartbeatTimer = undefined;
}

async function renewRunLease(run: LiveRun) {
  if (liveRuns.get(run.storageId) !== run || !canOwnRunLease(run.record.state)) return;
  const updated = await store.updateIf(run.storageId, (current) => {
    const generation = Number.isInteger(current.executionGeneration) ? current.executionGeneration : 0;
    if (!canOwnRunLease(current.state) || current.ownerHash !== run.record.ownerHash || current.runId !== run.record.runId
      || current.instanceId !== run.instanceId || generation !== run.executionGeneration) return null;
    return { ...current, leaseExpiresAt: new Date(Date.now() + RUN_LEASE_TTL_MS).toISOString() };
  });
  if (updated) {
    run.record = updated;
    return;
  }
  if (liveRuns.get(run.storageId) === run) {
    run.controller.abort(new Error('AGENT_STALE_EXECUTION'));
    liveRuns.delete(run.storageId);
  }
}

function scheduleCancellationSettlement(run: LiveRun) {
  if (run.cancelSettlementTimer || run.record.state !== 'cancelling') return;
  run.cancelSettlementTimer = setTimeout(() => {
    run.cancelSettlementTimer = undefined;
    if (liveRuns.get(run.storageId) !== run || run.record.state !== 'cancelling') return;
    void writeRun(run, {
      state: 'cancelled',
      partialText: run.partialText || undefined,
      error: '已停止等待该任务；外部服务是否停止尚未确认。请检查已有产物后再重试，避免重复计费。',
      inputRequest: undefined,
      savedImageDelivery: undefined,
    }, () => liveRuns.get(run.storageId) === run && run.record.state === 'cancelling')
      .then((persisted) => {
        if (persisted && liveRuns.get(run.storageId) === run) liveRuns.delete(run.storageId);
      })
      .catch(() => undefined);
  }, CANCEL_SETTLEMENT_GRACE_MS);
}

function safeFailureMessage() {
  // Tool/provider errors may echo prompts or request material; persist a stable
  // status message instead of copying opaque error bodies into task history.
  return '助手执行失败，请检查模型或工具连接后重试。';
}

function inputRequestFromResult(result: Record<string, unknown>): AgentAssistantRunInputRequest | null {
  if (result.needsInput !== true) return null;
  const raw = result.inputRequest && typeof result.inputRequest === 'object' ? result.inputRequest as Record<string, unknown> : result;
  const planProposal = readAgentPlanProposal(raw.planProposal);
  if (planProposal) {
    const kind = planProposal.state === 'ready' ? 'plan_confirmation' as const : 'plan_clarification' as const;
    const question = planProposal.questions[0];
    const prompt = typeof raw.prompt === 'string' && raw.prompt.trim()
      ? raw.prompt.trim().slice(0, 4000)
      : question?.prompt || '计划已整理。你可以补充或修改计划，也可以确认后开始执行。';
    return {
      questionId: randomUUID(),
      kind,
      prompt,
      ...(question ? { options: question.options } : {}),
      planProposal,
      askedAt: nowIso(),
    };
  }
  if (raw.kind === 'plan_clarification' || raw.kind === 'plan_confirmation') return null;
  const prompt = [raw.prompt, raw.message, raw.error].find((value) => typeof value === 'string' && value.trim()) as string | undefined;
  if (!prompt) return null;
  return {
    questionId: randomUUID(),
    prompt: prompt.trim().slice(0, 4000),
    ...(raw.kind === 'input' ? { kind: 'input' as const } : {}),
    ...(typeof raw.placeholder === 'string' && raw.placeholder.trim() ? { placeholder: raw.placeholder.trim().slice(0, 500) } : {}),
    askedAt: nowIso(),
  };
}

function planContextForGuidance(request: AgentAssistantRunInputRequest | undefined) {
  const plan = readAgentPlanProposal(request?.planProposal);
  return plan
    ? `计划讨论中的当前版本（服务端保存）：${JSON.stringify(plan)}\n\n${request?.prompt || ''}`
    : request?.prompt || '';
}

function confirmedPlanInputText(plan: NonNullable<ReturnType<typeof readAgentPlanProposal>>) {
  return `用户已确认按以下服务端保存的计划执行（revision ${plan.revision}）：${JSON.stringify(plan)}`;
}

function confirmedPlanForGuidance(text: string, request: AgentAssistantRunInputRequest | undefined) {
  if (text !== '确认计划并开始执行') return undefined;
  const plan = readAgentPlanProposal(request?.planProposal);
  return plan?.state === 'ready' ? plan : undefined;
}

function inputMessages(body: Record<string, unknown>): InputMessage[] {
  if (!Array.isArray(body.messages)) return [];
  return body.messages.filter((message): message is InputMessage => Boolean(message) && typeof message === 'object' && !Array.isArray(message));
}

type SnapshotBuildResult = {
  capability: AgentAssistantRunResumeCapability;
  snapshot?: AgentAssistantRunReviewSnapshot;
};

function boundedString(value: unknown, maxChars: number) {
  return typeof value === 'string' && value.length <= maxChars ? value : null;
}

function redactSnapshotText(value: string) {
  return value
    .replace(/[A-Za-z]:\\[^\s"'`]+/g, '[local-path]')
    .replace(/(?:^|\s)(?:\\\\|\/(?:Users|home|tmp|var|workspace|work|project|projects)\/)[^\s"'`]*/gi, (match) => match.replace(/[^\s]+$/, '[local-path]'));
}

function boundedSnapshotText(value: unknown, maxChars: number) {
  const text = boundedString(value, maxChars);
  return text === null ? null : redactSnapshotText(text.trim());
}

function boundedSnapshotId(value: unknown, maxChars = 300) {
  const text = boundedString(value, maxChars);
  return text && text.trim() ? text.trim() : null;
}

function boundedSnapshotList(value: unknown, maxItems: number, maxChars: number) {
  if (!Array.isArray(value) || value.length > maxItems) return null;
  const result: string[] = [];
  for (const item of value) {
    const text = boundedSnapshotId(item, maxChars);
    if (!text) return null;
    result.push(text);
  }
  return [...new Set(result)];
}

function snapshotContext(value: unknown): AgentAssistantRunInputSnapshot['context'] | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const source = value as Record<string, unknown>;
  if (source.schemaVersion !== 1) return null;
  const creativeProjectId = boundedSnapshotId(source.creativeProjectId);
  const selectedNodeIds = boundedSnapshotList(source.selectedNodeIds, 64, 200);
  const assetIds = boundedSnapshotList(source.assetIds, 64, 200);
  if (!creativeProjectId || !selectedNodeIds || !assetIds) return null;
  const chatId = source.chatId === undefined ? null : boundedSnapshotId(source.chatId);
  const canvasId = source.canvasId === undefined ? null : boundedSnapshotId(source.canvasId);
  if (source.chatId !== undefined && !chatId) return null;
  if (source.canvasId !== undefined && !canvasId) return null;
  return {
    schemaVersion: 1,
    creativeProjectId,
    ...(chatId ? { chatId } : {}),
    ...(canvasId ? { canvasId } : {}),
    selectedNodeIds,
    assetIds,
  };
}

function snapshotProjectBrief(value: unknown): AgentAssistantRunInputSnapshot['projectBrief'] | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const source = value as Record<string, unknown>;
  const allowed = new Set(['intent', 'style', 'audience', 'constraints', 'deliverable']);
  if (Object.keys(source).some((key) => !allowed.has(key))) return null;
  const result: NonNullable<AgentAssistantRunInputSnapshot['projectBrief']> = {};
  for (const [key, maxChars] of [['intent', 1000], ['style', 500], ['audience', 300], ['constraints', 1000]] as const) {
    if (source[key] === undefined) continue;
    const text = boundedSnapshotText(source[key], maxChars);
    if (text === null) return null;
    if (text) result[key] = text;
  }
  if (source.deliverable !== undefined) {
    if (source.deliverable !== 'auto' && source.deliverable !== 'video' && source.deliverable !== 'image'
      && source.deliverable !== 'audio' && source.deliverable !== 'copy' && source.deliverable !== 'freeform') return null;
    result.deliverable = source.deliverable;
  }
  return Object.keys(result).length ? result : null;
}

function snapshotAcceptanceCriteria(value: unknown) {
  if (typeof value === 'string') {
    const text = boundedSnapshotText(value, SNAPSHOT_MAX_MESSAGE_CHARS);
    return text === null ? null : [...new Set(text.split(/[\r\n]+/u).map((item) => item.trim()).filter(Boolean))].slice(0, 12);
  }
  if (!Array.isArray(value) || value.length > 12) return null;
  const result: string[] = [];
  for (const item of value) {
    const text = boundedSnapshotText(item, 600);
    if (text === null) return null;
    if (text) result.push(text);
  }
  return [...new Set(result)];
}

/**
 * Keep only a deliberately small, text-only request representation. Transport
 * controls are ignored, while attachments, nested context and unknown fields
 * make the request ineligible rather than silently dropping user intent.
 */
function buildInputSnapshot(body: Record<string, unknown>): SnapshotBuildResult {
  for (const key of Object.keys(body)) {
    if (!SNAPSHOT_ALLOWED_KEYS.has(key) && !SNAPSHOT_CONTROL_KEYS.has(key)) {
      return { capability: 'none' };
    }
  }

  if (!Array.isArray(body.messages) || body.messages.length === 0 || body.messages.length > 20) {
    return { capability: 'none' };
  }
  let totalChars = 0;
  const messages: AgentAssistantRunInputSnapshot['messages'] = [];
  for (const rawMessage of body.messages) {
    if (!rawMessage || typeof rawMessage !== 'object' || Array.isArray(rawMessage)) return { capability: 'none' };
    const message = rawMessage as Record<string, unknown>;
    if (Object.keys(message).some((key) => key !== 'role' && key !== 'content')) return { capability: 'none' };
    if (message.role !== 'user' && message.role !== 'assistant') return { capability: 'none' };
    const content = boundedString(message.content, SNAPSHOT_MAX_MESSAGE_CHARS);
    if (content === null) return { capability: 'none' };
    totalChars += content.length;
    if (totalChars > SNAPSHOT_MAX_TOTAL_CHARS) return { capability: 'none' };
    messages.push({ role: message.role, content });
  }

  const snapshot: AgentAssistantRunReviewSnapshot = { version: 1, messages };
  if (body.interactionMode !== undefined) {
    if (!isAgentInteractionMode(body.interactionMode)) return { capability: 'none' };
    snapshot.interactionMode = body.interactionMode;
  }
  if (body.interactionModeProvenance !== undefined) {
    if (!isAgentInteractionModeProvenance(body.interactionModeProvenance)) return { capability: 'none' };
    snapshot.interactionModeProvenance = body.interactionModeProvenance;
  }
  if (body.projectDirectory !== undefined) {
    if (body.projectDirectory !== null && !isAgentProjectDirectory(body.projectDirectory)) return { capability: 'none' };
    snapshot.projectDirectory = body.projectDirectory;
    totalChars += body.projectDirectory?.length ?? 0;
    if (totalChars > SNAPSHOT_MAX_TOTAL_CHARS) return { capability: 'none' };
  }
  if (body.reasoningEffort !== undefined) {
    if (!isAgentReasoningEffort(body.reasoningEffort)) return { capability: 'none' };
    snapshot.reasoningEffort = body.reasoningEffort;
  }
  if (body.parallelReview !== undefined) {
    if (typeof body.parallelReview !== 'boolean') return { capability: 'none' };
    snapshot.parallelReview = body.parallelReview;
  }
  if (body.context !== undefined) {
    const context = snapshotContext(body.context);
    if (!context) return { capability: 'none' };
    snapshot.context = context;
    totalChars += JSON.stringify(context).length;
  }
  if (body.projectBrief !== undefined) {
    const projectBrief = snapshotProjectBrief(body.projectBrief);
    if (!projectBrief) return { capability: 'none' };
    snapshot.projectBrief = projectBrief;
    totalChars += JSON.stringify(projectBrief).length;
  }
  if (body.acceptanceCriteria !== undefined) {
    const acceptanceCriteria = snapshotAcceptanceCriteria(body.acceptanceCriteria);
    if (!acceptanceCriteria) return { capability: 'none' };
    snapshot.acceptanceCriteria = acceptanceCriteria;
    totalChars += JSON.stringify(acceptanceCriteria).length;
  }
  if (totalChars > SNAPSHOT_MAX_TOTAL_CHARS) return { capability: 'none' };
  for (const key of ['memory', 'persona'] as const) {
    if (body[key] === undefined) continue;
    const value = boundedString(body[key], key === 'memory' ? SNAPSHOT_MAX_MESSAGE_CHARS : SNAPSHOT_MAX_SHORT_VALUE_CHARS);
    if (value === null) return { capability: 'none' };
    snapshot[key] = value;
    totalChars += value.length;
    if (totalChars > SNAPSHOT_MAX_TOTAL_CHARS) return { capability: 'none' };
  }
  if (body.source !== undefined) {
    if (body.source !== 'agent' && body.source !== 'canvas') return { capability: 'none' };
    snapshot.source = body.source;
  }
  if (body.executionMode !== undefined) {
    if (body.executionMode !== 'canvas-node' && body.executionMode !== 'agent-dock') return { capability: 'none' };
    snapshot.executionMode = body.executionMode;
  }
  for (const key of ['model', 'imageModelId', 'task', 'deliverable', 'intentText', 'skillId'] as const) {
    if (body[key] === undefined) continue;
    const value = boundedString(body[key], key === 'intentText' ? SNAPSHOT_MAX_MESSAGE_CHARS : SNAPSHOT_MAX_SHORT_VALUE_CHARS);
    if (value === null) return { capability: 'none' };
    snapshot[key] = value;
    totalChars += value.length;
    if (totalChars > SNAPSHOT_MAX_TOTAL_CHARS) return { capability: 'none' };
  }
  if (body.durationSeconds !== undefined) {
    if (typeof body.durationSeconds !== 'number' || !Number.isFinite(body.durationSeconds) || body.durationSeconds < 0 || body.durationSeconds > 86_400) return { capability: 'none' };
    snapshot.durationSeconds = body.durationSeconds;
  }
  if (body.webMode !== undefined) {
    if (body.webMode !== 'off' && body.webMode !== 'auto' && body.webMode !== 'always') return { capability: 'none' };
    snapshot.webMode = body.webMode;
  }
  if (body.webSearch !== undefined) {
    if (typeof body.webSearch !== 'boolean') return { capability: 'none' };
    snapshot.webSearch = body.webSearch;
  }
  return { capability: 'text_only', snapshot };
}

function inputFromSnapshot(snapshot: AgentAssistantRunReviewSnapshot, checkpoint: AgentAssistantRunCheckpoint | undefined, completedToolCalls: number, runId: string, signal: AbortSignal, executionContext?: AgentExecutionContext, recoveryReceipts?: unknown, mutationFingerprints?: readonly AgentAssistantProjectMutationFingerprint[], projectReadbackRequired?: boolean, projectReadbackTarget?: AgentAssistantProjectReadbackTarget): AgentHttpInput {
  const { version: _version, ...body } = snapshot;
  const receipts = readAgentAssistantToolRecoveryReceipts(recoveryReceipts) || [];
  const projectRecovery = body.interactionMode === 'work' && typeof body.projectDirectory === 'string' && receipts.some((receipt) => receipt.projectResult?.kind === 'terminal' || receipt.projectResult?.kind === 'filesystem');
  const instruction = !checkpoint
    ? '这是原 AgentRun 的安全续跑：此前尚未启动任何工具，也没有已提交的外部操作。直接根据原始用户输入继续；所有工具仍须遵守当前授权和审批策略。'
    : checkpoint.phase === 'waiting'
    ? '这是一次进程重启后的续跑。任务在执行任何新工具前等待用户补充信息，先重新确认仍缺少什么；不要把原问题当成用户回答，也不要重复执行可能已计费的操作。'
    : projectRecovery
      ? '这是对原 AgentRun 的项目任务续接。下面的工具回执是已发生操作的真实、脱敏结果，可直接作为下一步依据。先用 project_files_read 读取当前授权项目并核验已有写入或运行结果；期间不要再执行已经做过的相同写入或命令。读取完成后依照用户原目标继续修改或验证，任何新副作用仍遵守当前 Tool Runtime 授权与审批策略。对已确认退出码的失败命令，使用结构化 failureDetails 和 recoveryHint 定位并修复；不重复运行原失败命令，直到完成用户要求的交付和验证。'
      : '这是一次进程重启后的续跑。检查点只保留工具摘要，没有完整工具正文；先核验已有产物和上一步结果。必要时可重复安全的只读检查来重建上下文，但不得重放写入、命令、外部提交或可能计费的操作；无法核验时停下并报告。';
  const toolReceipts = receipts;
  const recovery: AgentAssistantRunRecoveryContext = {
    resumed: true,
    ...(checkpoint ? { checkpoint } : {}),
    instruction,
    completedToolCalls,
    ...(checkpoint?.toolName ? { toolName: checkpoint.toolName } : {}),
    ...(checkpoint?.idempotencyKey ? { idempotencyKey: checkpoint.idempotencyKey } : {}),
    ...(checkpoint?.outputDigest ? { outputDigest: checkpoint.outputDigest } : {}),
    ...(executionContext ? { executionContext } : {}),
    ...(toolReceipts?.length ? { toolReceipts } : {}),
    ...(mutationFingerprints?.length ? { projectMutationFingerprints: [...mutationFingerprints].slice(-128) } : {}),
    ...(projectReadbackRequired ? { projectReadbackRequired: true } : {}),
    ...(projectReadbackRequired && projectReadbackTarget ? { projectReadbackTarget } : {}),
  };
  return { body: {
    ...body,
    interactionMode: resolveAgentInteractionMode(body.interactionMode),
    interactionModeProvenance: 'interrupted-resume',
    managedRun: true,
    runId,
    agentRecovery: recovery,
  }, signal };
}

function initialUserMessage(body: Record<string, unknown>) {
  return inputMessages(body).findLast((message) => message.role === 'user');
}

function initialIntentText(body: Record<string, unknown>) {
  if (typeof body.intentText === 'string' && body.intentText.trim()) return body.intentText.trim();
  const message = initialUserMessage(body);
  return typeof message?.content === 'string' ? message.content.trim() : '';
}

function initialUserAttachments(body: Record<string, unknown>): InitialUserAttachments {
  const message = initialUserMessage(body);
  const references = Array.isArray(message?.references) ? [...message.references] : undefined;
  const files = Array.isArray(message?.files) ? [...message.files] : undefined;
  return {
    ...(references ? { references } : {}),
    ...(files ? { files } : {}),
  };
}

function withoutClientClassification(body: Record<string, unknown>) {
  const { deliverable: _deliverable, intentReason: _intentReason, creativeRoute: _creativeRoute, ...rest } = body;
  return rest;
}

async function collectOutput(output: AgentApplicationOutput, onDelta: (text: string) => void): Promise<{ result: Record<string, unknown>; status: number; publicError?: string }> {
  if (output.kind === 'json') {
    const recoveryFailure = restoreSafeTransientModelFailure(output.body);
    if (recoveryFailure) throw recoveryFailure;
    return { result: output.body, status: output.status ?? 200, publicError: output.publicError };
  }
  const reader = output.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let streamedText = '';
  const finalEvent: { value: Record<string, unknown> | null } = { value: null };
  let streamError = false;
  const streamInputError: { value: ReturnType<typeof publicModelInputErrorForCode> } = { value: null };
  const streamRecoveryFailure: { value: Error | null } = { value: null };
  const consume = (raw: string) => {
    buffer += raw;
    const frames = buffer.split(/\r?\n\r?\n/u);
    buffer = frames.pop() || '';
    for (const frame of frames) {
      const data = frame.split(/\r?\n/u).filter((line) => line.startsWith('data:')).map((line) => line.slice(5).trim()).join('\n');
      if (!data || data === '[DONE]') continue;
      try {
        const event = JSON.parse(data) as Record<string, unknown>;
        if (event.type === 'delta' && typeof event.text === 'string' && event.text) {
          streamedText += event.text;
          onDelta(event.text);
        }
        if (event.type === 'final') finalEvent.value = event;
        if (event.type === 'error') {
          streamError = true;
          streamInputError.value = publicModelInputErrorForCode(event.errorCode);
          streamRecoveryFailure.value = restoreSafeTransientModelFailure(event);
        }
      } catch {
        // Ignore malformed or non-JSON events; a valid final event is required.
      }
    }
  };
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      consume(decoder.decode(value, { stream: true }));
    }
    consume(decoder.decode());
    if (buffer.trim()) consume('\n\n');
  } finally {
    reader.releaseLock();
  }
  if (streamError) {
    const inputError = streamInputError.value;
    if (inputError) return {
      result: { error: inputError.message, errorCode: inputError.errorCode },
      status: 422,
      publicError: inputError.message,
    };
    if (streamRecoveryFailure.value) throw streamRecoveryFailure.value;
    throw new Error('Agent stream failed');
  }
  const final = finalEvent.value;
  if (!final) throw new Error('Agent stream did not contain a final event');
  return { result: { ...final, message: String(final.message || streamedText || '') }, status: output.status ?? 200 };
}

function isPendingJobResult(status: number, result: Record<string, unknown>) {
  // A successful SSE final omits `ok`, unlike its JSON equivalent.
  return status === 200 && (result.ok === true || (result.type === 'final' && result.ok === undefined))
    && result.resultState === 'partial' && result.mcpJobPending === true && result.verificationGap === 'readback'
    && !result.needsApproval && !result.approval && !result.cancelled && !result.needsInput;
}

/** Only the last, isolated external readback may continue without another user turn. */
function liveJobForReadback(record: AgentAssistantRunExecutionRecord) {
  const checks = readAgentVerificationSummary(record.verificationSummary);
  if (record.state !== 'running' || record.mcpJobAutoResumeUsed || record.projectRetest || record.savedImageDelivery
    || isAgentImageToolCheckpoint(record.checkpoint) || !checks || checks.pendingReadbacks !== 1
    || checks.unconfirmed || checks.pendingRetests || checks.pending.length) return;
  return mcpJobAtCheckpoint(record);
}

function launchLiveRun(
  record: AgentAssistantRunExecutionRecord,
  input: AgentHttpInput,
  invoke: AgentAssistantRunInvoker,
  readJob?: AgentAssistantRunJobReader,
): LiveRun {
  const controller = new AbortController();
  const initialBody = input.body && typeof input.body === 'object' && !Array.isArray(input.body) ? input.body : {};
  const live: LiveRun = {
    storageId: record.id,
    instanceId: INSTANCE_ID,
    executionGeneration: Number.isInteger(record.executionGeneration) ? record.executionGeneration as number : 0,
    controller,
    record,
    commandSteps: new Map(readCommandSteps(record.commandSteps).map((step) => [step.id, step])),
    workspaceReviewFinished: false,
    partialText: '',
    pauseRequested: false,
    pauseWaiter: null,
    settling: false,
    retesting: false,
    guidanceInFlight: false,
    input: { body: initialBody, signal: controller.signal },
    initialIntentText: initialIntentText(initialBody),
    initialUserAttachments: initialUserAttachments(initialBody),
    guidanceTexts: [],
    steering: new Map(),
    invoke,
    writeChain: Promise.resolve(),
  };
  liveRuns.set(record.id, live);
  startRunHeartbeat(live);

  let waitingConnectorId = record.waitingConnectorId;
  const execution: AgentManagedExecutionControl = {
    runId: record.runId,
    waitingConnector: () => waitingConnectorId,
    rememberWaitingConnector(id) { waitingConnectorId ??= id; },
    readClarifiedInstruction() {
      if (live.record.completedToolCalls) return;
      const start = live.record.clarificationTurnIndex;
      if (start === undefined || start < 0) return;
      const turns = inputMessages(live.input.body).slice(start).filter(message => message.role === 'user');
      if (turns.length < 2 || turns.some(message => typeof message.content !== 'string')) return;
      return turns.map(message => connectorInstruction(String(message.content), initialBody.source === 'canvas')).join('\n\n');
    },
    signal: controller.signal,
    now: Date.now,
    recordCommandStep(step) {
      if (liveRuns.get(record.id) !== live) return;
      const previous = live.commandSteps.get(step.id);
      live.commandSteps.set(step.id, step);
      if (!previous || step.state !== 'running') {
        clearCommandOutputCheckpoint(live);
        persistCommandSteps(live);
      } else scheduleCommandOutputCheckpoint(live);
    },
    readWorkspaceBaseline() {
      return readAgentProjectWorkspaceSnapshot(live.record.workspaceBaseline);
    },
    async saveWorkspaceBaseline(snapshot) {
      if (controller.signal.aborted) throw controller.signal.reason || new Error('AGENT_CANCELLED');
      if (readAgentProjectWorkspaceSnapshot(live.record.workspaceBaseline)) return;
      const safeSnapshot = readAgentProjectWorkspaceSnapshot(snapshot);
      if (!safeSnapshot) throw new Error('Invalid workspace review snapshot');
      const persisted = await writeRun(live, { workspaceBaseline: safeSnapshot });
      if (!persisted) throw controller.signal.reason || new Error('AGENT_RUN_CHECKPOINT_UNAVAILABLE');
    },
    registerWorkspaceReview(review) {
      if (liveRuns.get(record.id) === live) {
        live.workspaceReview = review;
        live.workspaceReviewFinished = false;
      }
    },
    readContextCompaction() {
      const saved = live.record.contextCompaction;
      const checkpointSequence = live.record.checkpoint?.sequence || 0;
      return isAgentContextCompactionSnapshot(saved) && saved.checkpointSequence <= checkpointSequence ? saved : null;
    },
    takeProjectRetest() {
      // Live fallback and restart use the same committed receipt, never an in-memory proposal.
      if (controller.signal.aborted || live.steering.size || live.retesting || live.record.state !== 'running') return;
      const receipt = projectRetestAtCheckpoint(live.record);
      if (receipt) live.retesting = true;
      return receipt;
    },
    async saveMcpJob(proof, callId) {
      controller.signal.throwIfAborted();
      const checkpoint = live.record.checkpoint;
      if (live.steering.size || checkpoint?.phase !== 'after_tool' || checkpoint.toolCallId !== callId) return;
      const savedMcpJob = { ...proof, sequence: checkpoint.sequence };
      if (!mcpJobAtCheckpoint({ ...live.record, savedMcpJob })) return;
      await writeRun(live, { savedMcpJob, verificationSummary: {
        passed: [], pending: [], pendingRetests: 0, pendingReadbacks: 1, verifiedReadbacks: 0,
        unconfirmed: false, checkpointSequence: checkpoint.sequence,
      } }, () => !controller.signal.aborted && !live.steering.size && live.record.checkpoint?.sequence === checkpoint.sequence);
    },
    async requestSafeContinuationRecovery(reason, retryAfterMs) {
      controller.signal.throwIfAborted();
      if ((reason !== 'transient_model_continuation' && reason !== 'tool_budget_continuation') || live.steering.size || live.record.state !== 'running') return false;
      const checkpoint = live.record.checkpoint;
      const safeFailedProjectCheckpoint = reason === 'transient_model_continuation'
        && checkpoint?.outcome === 'failed' && canContinueProjectRecovery(live.record);
      if (checkpoint
        ? checkpoint.phase !== 'after_tool' || (checkpoint.outcome !== 'completed' && !safeFailedProjectCheckpoint)
        : !hasSafeAutomaticResumeBoundary(live.record)) return false;
      let toolBudgetContinuation: AgentAssistantRunExecutionRecord['toolBudgetContinuation'];
      if (reason === 'tool_budget_continuation') {
        if (!checkpoint || live.record.completedToolCalls <= 0 || !hasSafeAutomaticResumeBoundary(live.record)) return false;
        const progressDigest = safeToolBudgetProgressDigest(live.record);
        const progressHistory = Array.isArray(live.record.toolBudgetContinuation?.progressDigests)
          ? live.record.toolBudgetContinuation.progressDigests.filter((digest) => /^[a-f0-9]{64}$/u.test(digest)).slice(-TOOL_BUDGET_PROGRESS_HISTORY_LIMIT)
          : [];
        if (!progressDigest || progressHistory.includes(progressDigest)) return false;
        toolBudgetContinuation = { progressDigests: [...progressHistory, progressDigest].slice(-TOOL_BUDGET_PROGRESS_HISTORY_LIMIT) };
      }
      const checkpointSequence = checkpoint?.sequence ?? 0;
      const consumed = live.record.automaticResumeCheckpointSequence === checkpointSequence
        && Number.isSafeInteger(live.record.automaticResumeAttempts) && (live.record.automaticResumeAttempts ?? 0) >= 0
        ? live.record.automaticResumeAttempts ?? 0
        : 0;
      const backoffMs = Math.min(CONTINUATION_RECOVERY_MAX_DELAY_MS,
        CONTINUATION_RECOVERY_BASE_DELAY_MS * (2 ** Math.min(consumed, 9)));
      const safeRetryAfterMs = typeof retryAfterMs === 'number' && Number.isFinite(retryAfterMs) && retryAfterMs >= 0
        ? Math.min(CONTINUATION_RECOVERY_MAX_RETRY_AFTER_MS, retryAfterMs)
        : 0;
      const delayMs = Math.max(backoffMs, safeRetryAfterMs);
      const recovery = {
        reason,
        checkpointSequence,
        nextAttemptAt: new Date(Date.now() + delayMs).toISOString(),
      } as const;
      const persisted = await writeRun(live, { continuationRecovery: recovery, ...(toolBudgetContinuation ? { toolBudgetContinuation } : {}) }, () =>
        !controller.signal.aborted && (live.record.checkpoint?.sequence ?? 0) === checkpointSequence);
      if (!persisted) throw controller.signal.reason || new Error('AGENT_RUN_CHECKPOINT_UNAVAILABLE');
      return true;
    },
    async saveVerificationSummary(summary, lastCallId, retest) {
      if (controller.signal.aborted) throw controller.signal.reason || new Error('AGENT_CANCELLED');
      const safe = readAgentVerificationSummary(summary);
      const checkpoint = live.record.checkpoint;
      if (!safe || checkpoint?.phase !== 'after_tool' || !lastCallId || checkpoint.toolCallId !== lastCallId) return;
      const projectRetest = retest && !live.steering.size && checkpoint.outputDigest
        && safe.pendingRetests === 1 && safe.pending.length === 1 && safe.pending[0] === 'verify' && !safe.passed.length
        && !safe.unconfirmed && !safe.pendingReadbacks && !safe.verifiedReadbacks
        ? projectRetestAtCheckpoint({ ...live.record, projectRetest: {
          ...retest, checkpointSequence: checkpoint.sequence, repairOutputDigest: checkpoint.outputDigest,
        } }) : undefined;
      const persisted = await writeRun(live, { projectRetest, verificationSummary: { ...safe, checkpointSequence: checkpoint.sequence } },
        () => !controller.signal.aborted && live.record.checkpoint?.sequence === checkpoint.sequence);
      if (!persisted && live.record.checkpoint?.sequence === checkpoint.sequence) {
        throw controller.signal.reason || new Error('AGENT_RUN_CHECKPOINT_UNAVAILABLE');
      }
    },
    async saveContextCompaction(snapshot) {
      if (controller.signal.aborted) throw controller.signal.reason || new Error('AGENT_CANCELLED');
      const contextCompaction = { ...snapshot, checkpointSequence: live.record.checkpoint?.sequence || 0 };
      if (!isAgentContextCompactionSnapshot(contextCompaction)) throw new Error('Invalid Agent context compaction snapshot');
      const persisted = await writeRun(live, { contextCompaction });
      if (!persisted) throw controller.signal.reason || new Error('AGENT_RUN_CHECKPOINT_UNAVAILABLE');
    },
    readSteering() {
      if (controller.signal.aborted || live.record.state !== 'running') return [];
      return [...live.steering.values()].map((entry) => entry.text);
    },
    async recordProviderAttempt(event) {
      if (controller.signal.aborted) throw controller.signal.reason || new Error('AGENT_CANCELLED');
      const persisted = await writeRun(live, (current) => {
        const next = applyAgentRunModelUsage({
          usage: current.modelUsage,
          pendingAttemptIds: current.pendingProviderAttemptIds || [],
        }, event);
        return { modelUsage: next.usage, pendingProviderAttemptIds: next.pendingAttemptIds };
      }, () => liveRuns.get(record.id) === live && !controller.signal.aborted);
      if (event.phase === 'started' && !persisted) throw controller.signal.reason || new Error('AGENT_RUN_CHECKPOINT_UNAVAILABLE');
    },
    async checkpoint(options = {}) {
      if (controller.signal.aborted) throw controller.signal.reason || new Error('AGENT_CANCELLED');
      const executionContext = options.executionContext && typeof options.executionContext === 'object' && !Array.isArray(options.executionContext)
        ? options.executionContext as AgentExecutionContext
        : undefined;
      const checkpoint = options.checkpoint
        ? {
            ...options.checkpoint,
            sequence: (live.record.checkpoint?.sequence || 0) + 1,
            recordedAt: nowIso(),
          }
        : undefined;
      const toolReceipt = checkpoint && options.toolReceipt
        ? readAgentAssistantToolRecoveryReceipt({ ...options.toolReceipt, sequence: checkpoint.sequence })
        : undefined;
      const toolReceipts = toolReceipt
        ? appendAgentAssistantToolRecoveryReceipt(live.record.toolReceipts, toolReceipt)
        : undefined;
      const mutation = toolReceipt ? agentRecoveryMutationFingerprint(toolReceipt) : undefined;
      const projectMutationFingerprints = mutation
        ? appendAgentAssistantProjectMutationFingerprint(live.record.projectMutationFingerprints || [], mutation)
        : undefined;
      let projectReadbackTarget = readAgentAssistantProjectReadbackTarget(live.record.projectReadbackTarget);
      let projectReadbackRequired = live.record.projectReadbackRequired === true;
      if (toolReceipt) {
        const target = agentRecoveryReadbackTarget(toolReceipt);
        if (target) { projectReadbackTarget = target; projectReadbackRequired = true; }
        else if (projectReadbackTarget && agentRecoveryReadbackMatches(projectReadbackTarget, toolReceipt)) {
          projectReadbackTarget = undefined;
          projectReadbackRequired = false;
        }
      }
      const projectRecoveryHistorySafe = live.record.projectRecoveryHistorySafe !== false
        && (!options.completedToolCall || Boolean(toolReceipt && isAgentLocalRecoveryReceipt(toolReceipt)))
        && !(mutation && (live.record.projectMutationFingerprints?.length || 0) >= 128
          && !live.record.projectMutationFingerprints?.some((item) => item.toolName === mutation.toolName && item.inputDigest === mutation.inputDigest));
      const recoveryPatch = {
        ...(toolReceipts ? { toolReceipts } : {}),
        ...(projectMutationFingerprints ? { projectMutationFingerprints } : {}),
        ...(toolReceipt ? { projectReadbackRequired, projectReadbackTarget } : {}),
        projectRecoveryHistorySafe,
      };
      if (options.completedToolCall) {
        await writeRun(live, {
          completedToolCalls: live.record.completedToolCalls + 1,
          ...(checkpoint ? { checkpoint, savedImageDelivery: savedAgentImageAtCheckpoint(checkpoint, options.savedImageDelivery) } : {}),
          ...(executionContext ? { executionContext } : {}),
          ...recoveryPatch,
        }, undefined, options.jobRead);
      } else if (checkpoint) {
        await writeRun(live, { checkpoint, savedImageDelivery: undefined, ...(executionContext ? { executionContext } : {}), ...recoveryPatch }, undefined, options.jobRead);
      } else if (executionContext) {
        await writeRun(live, { executionContext });
      }
      if (controller.signal.aborted) throw controller.signal.reason || new Error('AGENT_CANCELLED');
      if (!live.pauseRequested) return;

      const waiter = deferred();
      live.pauseWaiter = waiter;
      await options.beforePause?.();
      if (!live.pauseRequested) {
        live.pauseWaiter = null;
        await options.afterResume?.();
        if (controller.signal.aborted) throw controller.signal.reason || new Error('AGENT_CANCELLED');
        await writeRun(live, { state: 'running', error: undefined });
        return;
      }

      await writeRun(live, { state: 'paused' });
      await waiter.promise;
      live.pauseWaiter = null;
      if (controller.signal.aborted) throw controller.signal.reason || new Error('AGENT_CANCELLED');
      await options.afterResume?.();
      if (controller.signal.aborted) throw controller.signal.reason || new Error('AGENT_CANCELLED');
      await writeRun(live, { state: 'running', error: undefined });
    },
  };

  const execute = async (managedInput: AgentHttpInput) => {
    live.settling = false;
    live.partialText = '';
    const completedToolCallsAtStart = live.record.completedToolCalls;
    const canCommit = () => liveRuns.get(record.id) === live && !controller.signal.aborted;
    try {
      const output = await invoke(managedInput, execution);
      let { result, status, publicError } = await collectOutput(output, (delta) => {
        if (!canCommit() || live.partialText.length >= MAX_PARTIAL_ANSWER_CHARS) return;
        const remaining = MAX_PARTIAL_ANSWER_CHARS - live.partialText.length;
        live.partialText += delta.slice(0, remaining);
      });
      if (output.kind === 'stream') controller.signal.throwIfAborted();
      // A provider can finish without a later tool checkpoint. Keep its result
      // in this invocation until the requested pause has been resumed.
      if (live.pauseRequested) await execution.checkpoint();
      // The active worker and the post-restart client share ONE durable read-only attempt.
      const job = readJob && canCommit() && !live.retesting && !live.steering.size
        && isPendingJobResult(status, result) && liveJobForReadback(live.record);
      if (job && readJob) {
        live.retesting = true;
        const claimed = await writeRun(live, { mcpJobAutoResumeUsed: true }, () => canCommit() && !live.steering.size
          && sameMcpJob(liveJobForReadback(live.record), job));
        if (claimed) {
          await execution.checkpoint();
          try {
            const next = await collectOutput(await readJob(job, execution), () => {});
            const original = result;
            ({ result, status, publicError } = next);
            for (const key of ['mcpTools', 'toolTrace']) {
              if (Array.isArray(original[key])) result[key] = [...original[key], ...(Array.isArray(result[key]) ? result[key] : [])];
            }
            for (const key of ['model', 'modelId', 'providerName', 'intentPreview', 'progressSteps', 'images', 'files', 'generations']) {
              if (original[key] !== undefined && result[key] === undefined) result[key] = original[key];
            }
          } catch (error) {
            // A failed lookup can leave the original job pending. Never turn a revoked proof into a resume action.
            if (!canCommit() || !mcpJobAtCheckpoint(live.record)) throw error;
          }
        }
        if (live.pauseRequested) await execution.checkpoint();
      }
      const gap = result.verificationGap;
      const verificationFailure = typeof gap === 'string' && Object.hasOwn(verificationReasons, gap)
        ? `任务未完成：${verificationReasons[gap as keyof typeof verificationReasons]}。` : undefined;
      const explicitFailure = status >= 400 || result.ok === false || Boolean(verificationFailure);
      const waiting = canCommit() && !result.needsApproval && !explicitFailure && live.record.completedToolCalls === completedToolCallsAtStart
        ? inputRequestFromResult(result)
        : null;
      if (waiting) {
        live.settling = true;
        // A clarification response has no external effect of its own. Record
        // the boundary explicitly so a process restart can re-enter the same
        // clarification flow without replaying a tool or generation call.
        // Once a prior tool has completed, replaying the whole request is no
        // longer safe: keep the run review-only instead of risking a duplicate.
        const previousCheckpoint = live.record.checkpoint;
        const canReplayWaitingRun = canReplayRequest(live.record) && live.record.completedToolCalls === 0
          && (!previousCheckpoint || previousCheckpoint.phase === 'waiting');
        const waitingCheckpoint: AgentAssistantRunCheckpoint = {
          sequence: (live.record.checkpoint?.sequence || 0) + 1,
          phase: 'waiting',
          outcome: 'deferred',
          replay: canReplayWaitingRun ? 'safe' : 'manual',
          recordedAt: nowIso(),
        };
        if (managedInput.body.source !== 'canvas' && !Array.isArray(result.progressSteps)) {
          const progress = await finishAgentRun(record.runId, { outcome: 'waiting' });
          if (progress?.steps?.length) result.progressSteps = progress.steps;
        }
        const persisted = await writeRun(live, {
          state: 'waiting_for_input',
          error: undefined,
          checkpoint: waitingCheckpoint,
          savedImageDelivery: undefined,
          inputRequest: waiting,
          waitingConnectorId,
          clarificationTurnIndex: live.record.clarificationTurnIndex ?? inputMessages(live.input.body).findLastIndex(message => message.role === 'user'),
          result,
        }, canCommit);
        if (!persisted) return;
        return;
      }
      live.settling = true;
      const providerResultUnconfirmed = result.resultState === 'unconfirmed' || result.errorCode === 'provider_result_unconfirmed';
      const finalResultUnconfirmed = status === 202 || result.pending === true || providerResultUnconfirmed;
      const approval = pendingApproval(result);
      const pendingJob = isPendingJobResult(status, result) && mcpJobAtCheckpoint(live.record);
      const automaticContinuation = hasSafeAutomaticContinuation(live.record);
            const continuationAutoRetryAvailable = automaticContinuation;
      const terminal = controller.signal.aborted ? 'cancelled'
        : pendingJob ? 'interrupted'
        : automaticContinuation ? 'interrupted'
        : explicitFailure || finalResultUnconfirmed || (result.needsApproval && !approval) ? 'failed'
        : approval ? 'waiting_for_approval' : 'succeeded';
      if (terminal !== 'waiting_for_approval' && terminal !== 'interrupted') await settleWorkspaceReview();
      if (managedInput.body.source !== 'canvas' && !Array.isArray(result.progressSteps)) {
        const progress = await finishAgentRun(record.runId, { outcome: terminal === 'waiting_for_approval' || terminal === 'interrupted' ? 'waiting' : terminal === 'succeeded' ? 'completed' : terminal });
        if (progress?.steps?.length) result.progressSteps = progress.steps;
      }
      const persisted = await writeRun(live, {
        state: terminal,
        ...(terminal === 'waiting_for_approval' ? { requestReplaySafe: false, checkpoint: {
          phase: 'waiting' as const, outcome: 'deferred' as const, replay: 'manual' as const,
          sequence: (live.record.checkpoint?.sequence ?? 0) + 1, recordedAt: nowIso(),
        } } : {}),
        ...(terminal !== 'succeeded' && live.partialText ? { partialText: live.partialText } : {}),
        ...(terminal === 'failed' ? {
          error: providerResultUnconfirmed
            ? '本轮没有收到可核验的服务商响应。请求可能已被服务商接收；Agent 已结束本轮，且未自动重试以避免重复计费。请先核对原任务记录后再决定是否重试。'
            : finalResultUnconfirmed
              ? '本轮没有收到可核验的最终结果；任务已结束。'
              : live.record.savedImageDelivery && result.errorCode === SAVED_IMAGE_UNVERIFIABLE && typeof result.message === 'string'
                ? result.message
                : verificationFailure ?? publicError ?? safeFailureMessage(),
        } : terminal === 'interrupted' && automaticContinuation ? {
          recovery: 'safe_to_continue' as const,
          backgroundResumeEligible: continuationAutoRetryAvailable,
          continuationRecovery: continuationAutoRetryAvailable ? live.record.continuationRecovery : undefined,
          automaticResumeAttempts: live.record.automaticResumeAttempts ?? 0,
          error: continuationAutoRetryAvailable
            ? live.record.continuationRecovery?.reason === 'tool_budget_continuation'
              ? '单次工具预算已到上限；已保存安全检查点，系统会自动继续。你可以停止自动续跑。'
              : '模型续轮遇到临时连接故障；已保存安全检查点和工具回执，系统会自动继续。你可以停止自动续跑。'
            : '模型续轮遇到临时故障；检查点和工具回执已保存，可手动从检查点继续。',
        } : terminal === 'interrupted' && pendingJob ? { recovery: 'safe_to_continue' as const, error: pendingJobMessage(pendingJob) }
          : { error: undefined }),
        inputRequest: undefined,
        savedImageDelivery: undefined,
        contextCompaction: undefined,
        workspaceBaseline: terminal === 'waiting_for_approval' || terminal === 'interrupted' ? live.record.workspaceBaseline : undefined,
        result,
      }, () => liveRuns.get(record.id) === live && (terminal === 'cancelled' || !controller.signal.aborted));
      if (persisted && liveRuns.get(record.id) === live) liveRuns.delete(record.id);
    } catch (error: unknown) {
      live.settling = true;
      if (!controller.signal.aborted && isSafeTransientModelFailure(error)
        && hasSafeAutomaticResumeBoundary(live.record)) {
        try {
          await execution.requestSafeContinuationRecovery?.('transient_model_continuation', safeProviderRetryAfterMs(error));
        } catch {
          // A recovery request is useful only after its checkpoint was committed.
          // The normal terminal path below reports failure if persistence lost the race.
        }
      }
      const cancelled = controller.signal.aborted;
      const automaticContinuation = !cancelled && hasSafeAutomaticContinuation(live.record);
            const continuationAutoRetryAvailable = automaticContinuation;
      if (!automaticContinuation) await settleWorkspaceReview();
      const failureMessage = safeFailureMessage();
      const progress = managedInput.body.source === 'canvas' ? undefined
        : await finishAgentRun(record.runId, { outcome: cancelled ? 'cancelled' : automaticContinuation ? 'waiting' : 'failed' });
      const persisted = await writeRun(live, {
        state: cancelled ? 'cancelled' : automaticContinuation ? 'interrupted' : 'failed',
        ...(live.partialText ? { partialText: live.partialText } : {}),
        ...(cancelled ? { error: undefined } : automaticContinuation ? {
          recovery: 'safe_to_continue' as const,
          backgroundResumeEligible: continuationAutoRetryAvailable,
          continuationRecovery: continuationAutoRetryAvailable ? live.record.continuationRecovery : undefined,
          automaticResumeAttempts: live.record.automaticResumeAttempts ?? 0,
          error: continuationAutoRetryAvailable
            ? live.record.continuationRecovery?.reason === 'tool_budget_continuation'
              ? '单次工具预算已到上限；已保存安全检查点，系统会自动继续。你可以停止自动续跑。'
              : '模型请求遇到已确认的临时故障；已保存检查点和工具回执，系统会自动继续。你可以停止自动续跑。'
            : '模型请求遇到临时故障；检查点和工具回执已保存，可手动从检查点继续。',
        } : { error: failureMessage }),
        inputRequest: undefined,
        savedImageDelivery: undefined,
        contextCompaction: undefined,
        workspaceBaseline: automaticContinuation ? live.record.workspaceBaseline : undefined,
        ...(automaticContinuation
          ? { result: {
              ok: false,
              resultState: 'partial',
              verificationGap: 'tool_incomplete',
              message: continuationAutoRetryAvailable
                ? live.record.continuationRecovery?.reason === 'tool_budget_continuation'
                  ? '工具预算已用完，系统正在从安全检查点继续。'
                  : '工具步骤已保留，模型续轮正在自动恢复。'
                : '工具步骤已保留，模型续轮未完成；可从已保存检查点继续。',
              ...(progress?.steps?.length ? { progressSteps: progress.steps } : {}),
            } }
          : progress?.steps?.length ? { result: { progressSteps: progress.steps } } : {}),
      }, () => liveRuns.get(record.id) === live);
      if (persisted && liveRuns.get(record.id) === live) liveRuns.delete(record.id);
    } finally {
      live.pauseWaiter?.resolve();
      if (live.cancelSettlementTimer) clearTimeout(live.cancelSettlementTimer);
      clearCommandOutputCheckpoint(live);
      if (canOwnRunLease(live.record.state)) startRunHeartbeat(live);
      else clearRunHeartbeat(live);
    }
  };

  const settleWorkspaceReview = async () => {
    if (live.workspaceReviewFinished || !live.workspaceReview || !isActive(live.record.state)) return;
    live.workspaceReviewFinished = true;
    try { execution.recordCommandStep?.(await live.workspaceReview()); }
    catch {
      execution.recordCommandStep?.({
        id: `${record.runId}:workspace-review`, label: '工作区变更核对', kind: 'workspace',
        state: 'unknown', coverage: 'unavailable', reason: 'final_snapshot_unavailable', files: [], totalChanges: 0, durationMs: 0,
      });
    }
  };

  live.execute = execute;
  void execute(live.input);
  return live;
}

async function markInterrupted(record: AgentAssistantRunExecutionRecord) {
  const classifyRecovery = (candidate: AgentAssistantRunExecutionRecord): AgentAssistantRunRecovery => {
    if (isAgentImageToolCheckpoint(candidate.checkpoint)) {
      if (candidate.state !== 'cancelling' && savedAgentImageAtCheckpoint(candidate.checkpoint, candidate.savedImageDelivery)) {
        return 'safe_to_continue';
      }
      return candidate.resumeCapability === 'text_only' ? 'needs_review' : 'cannot_resume';
    }
    if (candidate.savedMcpJob) return candidate.state !== 'cancelling' && mcpJobAtCheckpoint(candidate) ? 'safe_to_continue' : 'needs_review';
    if (candidate.state !== 'cancelling' && projectRetestAtCheckpoint(candidate)) return 'safe_to_continue';
    const checkpointRecovery: AgentAssistantRunRecovery = !candidate.checkpoint
      ? candidate.state !== 'cancelling' && hasSafeAutomaticResumeBoundary(candidate) ? 'safe_to_continue' : 'cannot_resume'
      : candidate.state !== 'cancelling' && (
        (candidate.checkpoint.phase === 'after_tool'
          && (candidate.checkpoint.outcome === 'completed' || candidate.checkpoint.outcome === 'failed')
          && ((canReplayRequest(candidate) && candidate.checkpoint.outcome === 'completed' && candidate.checkpoint.replay === 'safe')
            || canContinueProjectRecovery(candidate)))
        || (candidate.checkpoint.phase === 'waiting' && candidate.checkpoint.outcome === 'deferred'
          && candidate.checkpoint.replay === 'safe' && canReplayRequest(candidate)))
        ? 'safe_to_continue'
        : 'needs_review';
    return candidate.resumeCapability !== 'text_only' ? 'cannot_resume' : checkpointRecovery;
  };
  const updated = await store.updateIf(record.id, (current) => {
    const currentGeneration = Number.isInteger(current.executionGeneration) ? current.executionGeneration : 0;
    const recordGeneration = Number.isInteger(record.executionGeneration) ? record.executionGeneration as number : 0;
    // A newer writer already claimed or completed the run. Preserve that
    // durable state instead of turning a finished task back to interrupted.
    if (!isActive(current.state) || current.instanceId !== record.instanceId || currentGeneration !== recordGeneration
      || hasLiveExecutionLease(current)) return null;
    // Classify the checkpoint from the same durable revision that is being
    // transitioned; an earlier read may miss a just-completed tool call.
    const recovery = classifyRecovery(current);
    const job = recovery === 'safe_to_continue' && mcpJobAtCheckpoint(current);
    const next = {
      ...current,
      state: 'interrupted' as const,
      error: job ? pendingJobMessage(job) : recovery === 'safe_to_continue'
        ? current.checkpoint
          ? '服务进程已重启；上一个已完成步骤不会自动重放，请显式确认后从检查点继续。'
          : '服务进程已重启；尚无工具操作需要恢复，系统会自动从原始文本请求继续。'
        : recovery === 'needs_review'
          ? '服务进程已重启；任务可能已经产生外部副作用，请先检查已有产物。'
          : '服务进程已重启，当前任务缺少可安全重建的文本上下文，请检查已有产物后再决定是否重新提交。',
      inputRequest: undefined,
      recoveryInputRequest: recovery === 'safe_to_continue'
        ? current.inputRequest || current.recoveryInputRequest
        : undefined,
      backgroundResumeEligible: current.state === 'running',
      recovery,
      leaseExpiresAt: undefined,
      executionGeneration: currentGeneration + 1,
      updatedAt: nowIso(),
      id: record.id,
    };
    return next;
  });
  if (updated) return updated;
  const latest = await store.find(record.id);
  if (!latest || latest.ownerHash !== record.ownerHash || latest.runId !== record.runId) throw new Error('AGENT_STALE_EXECUTION');
  return latest;
}

async function findOwnedRecord(owner: string, runId: string) {
  return findOwnedRecordByHash(ownerHash(owner), runId);
}

async function findOwnedRecordByHash(digest: string, runId: string) {
  const id = storageId(digest, runId);
  const record = await store.find(id);
  if (!record || record.ownerHash !== digest || record.runId !== runId) return null;
  return { id, record };
}

async function observeRecord(owner: string, runId: string): Promise<AgentAssistantRunReply | null> {
  const found = await findOwnedRecord(owner, runId);
  if (!found) return null;
  let { record } = found;
  const live = liveRuns.get(found.id);
  if (live && (record.executionGeneration ?? 0) > live.executionGeneration) {
    // A newer owner has already claimed/settled the task. Do not mistake the
    // new owner's execution for a crashed process or mask it with stale output.
    live.controller.abort(new Error('AGENT_STALE_EXECUTION'));
    live.pauseWaiter?.resolve();
    liveRuns.delete(found.id);
    return replyOf(record);
  }
  if (isActive(record.state) && !live) record = await markInterrupted(record);
  if (!live && approvalExpired(record, Date.now())) {
    const expired = await store.updateIf(record.id, (current) => {
      if (!approvalExpired(current, Date.now())) return null;
      if (current.state === 'executing_approval' && mcpJobAtCheckpoint(current)) {
        return { ...current, state: 'interrupted', recovery: 'safe_to_continue', updatedAt: nowIso(),
          error: '已保留原任务回执，可以继续查询进度。', result: undefined };
      }
      const error = current.state === 'waiting_for_approval' ? '确认已过期，这一步没有执行。'
        : '确认后的执行回执未能核实，请先检查实际结果，避免重复操作。';
      return { ...current, state: 'failed', updatedAt: nowIso(), error, result: { ok: false, message: error, verificationGap: 'unconfirmed' } };
    });
    record = expired ?? (await findOwnedRecord(owner, runId))?.record ?? record;
  }
  return replyOf(live?.record || record, live);
}

/**
 * Starts one ephemeral, resumable execution. Same owner+runId is idempotent;
 * an owner mismatch is returned as null. Recovery data is limited to the
 * bounded input snapshot, checkpoints, and private tool receipts.
 */
export async function startAgentAssistantRun(
  input: AgentHttpInput,
  runIdValue: string,
  owner: string,
  invoke: AgentAssistantRunInvoker,
  readJob?: AgentAssistantRunJobReader,
): Promise<AgentAssistantRunActionOutcome> {
  const runId = normalizedRunId(runIdValue);
  if (!runId || !owner.trim()) return null;
  const digest = ownerHash(owner);
  const id = storageId(digest, runId);
  const existing = await store.find(id);
  if (existing) {
    if (existing.ownerHash !== digest || existing.runId !== runId) return null;
    return observeRecord(owner, runId);
  }

  const initialBody = input.body && typeof input.body === 'object' && !Array.isArray(input.body) ? input.body : {};
  const snapshot = buildInputSnapshot(initialBody);
  const createdAt = nowIso();
  const initial: AgentAssistantRunExecutionRecord = {
    id,
    createdAt,
    ownerHash: digest,
    runId,
    instanceId: INSTANCE_ID,
    state: 'running',
    leaseExpiresAt: new Date(Date.now() + RUN_LEASE_TTL_MS).toISOString(),
    completedToolCalls: 0,
    requestReplaySafe: true,
    projectRecoveryHistorySafe: true,
    projectMutationFingerprints: [],
    updatedAt: createdAt,
    resumeCapability: snapshot.capability,
    ...(snapshot.snapshot ? { inputSnapshot: snapshot.snapshot } : {}),
  };
  const inserted = await store.insert({ ...initial, idempotencyKey: id });
  if (!inserted.created) return observeRecord(owner, runId);
  const live = launchLiveRun(
    inserted.task,
    { body: initialBody, signal: input.signal },
    invoke, readJob,
  );
  return replyOf(live.record);
}

/** Missing and differently owned runs both return null. */
export async function readAgentAssistantRun(
  owner: string,
  runIdValue: string,
): Promise<AgentAssistantRunActionOutcome> {
  const runId = normalizedRunId(runIdValue);
  if (!runId || !owner.trim()) return null;
  return observeRecord(owner, runId);
}

/** Action retries are idempotent and return the latest durable run snapshot. */
export async function controlAgentAssistantRun(
  owner: string,
  runIdValue: string,
  action: AgentAssistantRunAction,
): Promise<AgentAssistantRunActionOutcome> {
  const runId = normalizedRunId(runIdValue);
  if (!runId || !owner.trim()) return null;
  const found = await findOwnedRecord(owner, runId);
  if (!found) return null;
  const live = liveRuns.get(found.id);
  let record = live?.record || found.record;
  if (action === 'cancel' && record.state === 'interrupted' && hasAutomaticRecoveryBudget(record)) {
    const cancelled = await store.updateIf(found.id, (current) => {
      if (current.state !== 'interrupted' || current.ownerHash !== record.ownerHash || current.runId !== record.runId
        || current.checkpoint?.sequence !== record.checkpoint?.sequence
        || !hasAutomaticRecoveryBudget(current)) return null;
      return {
        ...current,
        state: 'cancelled',
        recovery: undefined,
        backgroundResumeEligible: false,
        continuationRecovery: undefined,
        error: '已停止自动续跑；此前已完成的工具操作不会重复执行。',
        executionGeneration: (Number.isInteger(current.executionGeneration) ? current.executionGeneration as number : 0) + 1,
        updatedAt: nowIso(),
      };
    });
    if (cancelled) return replyOf(cancelled);
    const latest = await store.find(found.id);
    return latest && latest.ownerHash === record.ownerHash && latest.runId === record.runId ? replyOf(latest) : null;
  }
  if (isActive(record.state) && (!live || record.instanceId !== INSTANCE_ID)) {
    return replyOf(await markInterrupted(record));
  }
  if (!live || !isActive(record.state)) return replyOf(record);
  if (action !== 'cancel' && live.settling && record.state !== 'waiting_for_input') {
    await live.writeChain;
    return replyOf(live.record);
  }

  if (action === 'pause') {
    if (record.state === 'running') {
      live.pauseRequested = true;
      record = await writeRun(live, { state: 'pausing' }) || live.record;
    }
  } else if (action === 'resume') {
    if (record.state === 'paused' || record.state === 'pausing') {
      live.pauseRequested = false;
      record = await writeRun(live, { state: 'running', error: undefined }) || live.record;
      live.pauseWaiter?.resolve();
    }
  } else if (action === 'cancel') {
    if (record.state === 'waiting_for_input' || live.guidanceInFlight) {
      live.pauseRequested = false;
      live.controller.abort(new Error('AGENT_CANCELLED'));
      live.pauseWaiter?.resolve();
      record = await writeRun(live, { state: 'cancelled', error: undefined, inputRequest: undefined }, () => liveRuns.get(found.id) === live) || live.record;
      liveRuns.delete(found.id);
    } else if (record.state !== 'cancelling') {
      // Abort synchronously before awaiting persistence so completion cannot
      // race ahead and leave a late cancelling state over a finished run.
      live.pauseRequested = false;
      live.controller.abort(new Error('AGENT_CANCELLED'));
      live.pauseWaiter?.resolve();
      record = await writeRun(live, { state: 'cancelling', inputRequest: undefined }) || live.record;
      scheduleCancellationSettlement(live);
    }
  }
  return replyOf(live.record || record, live);
}

export type AgentAssistantRunResumeOutcome =
  | { ok: true; reply: AgentAssistantRunReply }
  | { ok: false; status: 404 | 409; error: string };

/**
 * Image, external job and project receipts authorize only delivery or read-only verification.
 * All other recoveries keep the existing bounded text-only snapshot policy.
 */
export async function resumeInterruptedAgentAssistantRun(
  owner: string,
  runIdValue: string,
  invoke: AgentAssistantRunInvoker,
  deliverImage?: (receipt: AgentSavedImageDelivery, signal: AbortSignal) => Promise<AgentApplicationOutput>,
  retestProject?: (proof: ProjectRetest, execution: AgentManagedExecutionControl) => Promise<AgentApplicationOutput>,
  readJob?: AgentAssistantRunJobReader,
  mode: 'manual' | 'auto_job_only' | 'auto_safe_request' | 'auto_project_retest' = 'manual',
): Promise<AgentAssistantRunResumeOutcome> {
  const runId = normalizedRunId(runIdValue);
  if (!runId || !owner.trim()) return { ok: false, status: 404, error: '找不到这个任务。' };
  return resumeInterruptedAgentAssistantRunByOwnerHash(ownerHash(owner), runId, invoke, deliverImage, retestProject, readJob, mode);
}

async function resumeInterruptedAgentAssistantRunByOwnerHash(
  digest: string,
  runId: string,
  invoke: AgentAssistantRunInvoker,
  deliverImage?: (receipt: AgentSavedImageDelivery, signal: AbortSignal) => Promise<AgentApplicationOutput>,
  retestProject?: (proof: ProjectRetest, execution: AgentManagedExecutionControl) => Promise<AgentApplicationOutput>,
  readJob?: AgentAssistantRunJobReader,
  mode: 'manual' | 'auto_job_only' | 'auto_safe_request' | 'auto_project_retest' = 'manual',
): Promise<AgentAssistantRunResumeOutcome> {
  const found = await findOwnedRecordByHash(digest, runId);
  if (!found) return { ok: false, status: 404, error: '找不到这个任务。' };
  if (interruptedResumeInFlight.has(found.id)) {
    return { ok: false, status: 409, error: '任务正在恢复，请勿重复提交。' };
  }
  interruptedResumeInFlight.add(found.id);
  try {
    const live = liveRuns.get(found.id);
    let record = live?.record || found.record;
    if (live && isActive(record.state)) {
      return { ok: false, status: 409, error: '任务当前仍在运行，请使用暂停或取消。' };
    }
    if (record.state !== 'interrupted') {
      if (mode === 'manual' && isActive(record.state) && (!live || record.instanceId !== INSTANCE_ID)) {
        record = await markInterrupted(record);
      } else {
        return { ok: false, status: 409, error: '只有已中断的任务可以从检查点继续。' };
      }
    }
    if (record.recovery !== 'safe_to_continue') {
      return { ok: false, status: 409, error: '当前没有可安全继续的检查点；已有操作可能已经计费，请先核对原任务记录，不要直接重提。' };
    }
    // Never fall back to the model for an image checkpoint, even if its
    // adapter or private receipt is unavailable or the original input is text.
    const imageCheckpoint = isAgentImageToolCheckpoint(record.checkpoint);
    const imageReceipt = imageCheckpoint ? savedAgentImageAtCheckpoint(record.checkpoint, record.savedImageDelivery) : undefined;
    const inputSnapshot = record.inputSnapshot;
    const retest = projectRetestAtCheckpoint(record);
    const job = mcpJobAtCheckpoint(record);
    if (mode === 'auto_job_only' && (record.backgroundResumeEligible === false || !job || !readJob || record.mcpJobAutoResumeUsed)) {
      return { ok: false, status: 409, error: '原任务没有可用的自动查询机会，请刷新任务状态。' };
    }
    if (mode === 'auto_safe_request' && !canAutomaticallyResumeSafeRequest(record)) {
      return { ok: false, status: 409, error: '当前检查点不满足自动续跑条件。' };
    }
    if (mode === 'auto_project_retest' && !hasAutomaticProjectRetestBudget(record)) {
      return { ok: false, status: 409, error: '当前检查点不满足自动只读复测条件。' };
    }
    if (record.savedMcpJob ? !job || !readJob || imageCheckpoint || record.projectRetest
      : imageCheckpoint ? !imageReceipt || !deliverImage : record.projectRetest ? !retest || !retestProject
      : (!canReplayRequest(record) && !canContinueProjectRecovery(record)) || record.resumeCapability !== 'text_only' || !inputSnapshot) {
      return { ok: false, status: 409, error: '当前缺少安全续跑所需的已保存回执或文本上下文；请先核对原任务记录。' };
    }

    // Claim the durable record atomically before creating a new live execution.
    // This closes the double-click race even when two requests arrive together.
    const claimed = await store.updateIf(found.id, (current) => {
      if (current.state !== 'interrupted' || current.executionGeneration !== record.executionGeneration
        || current.instanceId !== record.instanceId || current.ownerHash !== record.ownerHash || current.runId !== record.runId
        || current.recovery !== 'safe_to_continue' || current.checkpoint?.sequence !== record.checkpoint?.sequence
        || (mode === 'auto_safe_request' && !canAutomaticallyResumeSafeRequest(current))
        || (mode === 'auto_project_retest' && !hasAutomaticProjectRetestBudget(current))
        || (mode === 'auto_job_only' && current.mcpJobAutoResumeUsed)
        || (mode === 'auto_safe_request' && !canAutomaticallyResumeSafeRequest(current))
        || !sameMcpJob(mcpJobAtCheckpoint(current), job)
        || JSON.stringify(projectRetestAtCheckpoint(current)) !== JSON.stringify(retest)) return null;
      const next = {
        ...current,
        state: 'running' as const,
        instanceId: INSTANCE_ID,
        leaseExpiresAt: new Date(Date.now() + RUN_LEASE_TTL_MS).toISOString(),
        executionGeneration: (Number.isInteger(current.executionGeneration) ? current.executionGeneration as number : 0) + 1,
        recovery: undefined,
        backgroundResumeEligible: false,
        error: undefined,
        inputRequest: undefined,
        recoveryInputRequest: undefined,
        verificationSummary: undefined,
        projectRetest: undefined, // Consume the proof in the same atomic claim.
        // A manual read also supersedes any automatic attempt from another tab.
        ...(job ? { mcpJobAutoResumeUsed: true as const } : {}),
        ...(mode === 'auto_safe_request' || mode === 'auto_project_retest' ? {
          automaticResumeCheckpointSequence: record.checkpoint?.sequence ?? 0,
          automaticResumeAttempts: incrementAutomaticResumeAttempts(record, record.checkpoint?.sequence ?? 0),
          continuationRecovery: undefined,
        } : {}),
        result: undefined,
        updatedAt: nowIso(),
      };
      return next;
    });
    if (!claimed) return { ok: false, status: 409, error: '任务已经被其他恢复请求抢占或已结束。' };

    const signal = new AbortController().signal;
    if (job && readJob) {
      const resumed = launchLiveRun(claimed, { body: { managedRun: true, runId }, signal }, (_input, execution) => readJob(job, execution));
      resumed.retesting = true;
      return { ok: true, reply: replyOf(resumed.record) };
    }
    if (retest && retestProject) {
      const resumed = launchLiveRun(claimed, { body: { managedRun: true, runId }, signal }, (_input, execution) => retestProject(retest, execution));
      resumed.retesting = true;
      return { ok: true, reply: replyOf(resumed.record) };
    }
    const liveRun = imageReceipt && deliverImage
      ? launchLiveRun(claimed, { body: { managedRun: true, runId }, signal }, (_input, execution) => deliverImage(imageReceipt, execution.signal))
      : launchLiveRun(claimed, inputFromSnapshot(inputSnapshot!, record.checkpoint, claimed.completedToolCalls, claimed.runId, signal, record.executionContext, record.toolReceipts, record.projectMutationFingerprints, record.projectReadbackRequired, record.projectReadbackTarget), invoke, readJob);
    return { ok: true, reply: replyOf(liveRun.record) };
  } finally {
    interruptedResumeInFlight.delete(found.id);
  }
}

export type AgentAssistantRunReconciliationResult = {
  considered: number;
  interrupted: number;
  resumed: number;
  skipped: number;
  failed: number;
};

const MAX_AGENT_RUN_RECOVERY_CANDIDATES = 24;

function incrementAutomaticResumeAttempts(record: AgentAssistantRunExecutionRecord, checkpointSequence: number) {
  const previous = record.automaticResumeCheckpointSequence === checkpointSequence
    ? Number.isSafeInteger(record.automaticResumeAttempts) && (record.automaticResumeAttempts ?? 0) >= 0
      ? record.automaticResumeAttempts ?? 0
      : 1
    : 0;
  return Math.min(Number.MAX_SAFE_INTEGER, previous + 1);
}

/** Durable proof needed before the model may continue from a managed checkpoint. */
function hasSafeAutomaticResumeBoundary(record: AgentAssistantRunExecutionRecord) {
  const checkpoint = record.checkpoint;
  const commonSafeContext = record.resumeCapability === 'text_only'
    && Boolean(record.inputSnapshot)
    && (canReplayRequest(record) || canContinueProjectRecovery(record))
    && !mcpJobAtCheckpoint(record)
    && !projectRetestAtCheckpoint(record)
    && !record.savedImageDelivery
    && !record.recoveryInputRequest;
  if (!commonSafeContext) return false;
  if (!checkpoint) {
    // No before_tool checkpoint means Tool Runtime never dispatched a call.
    // Only a zero-receipt text request can be replayed from this boundary.
    return record.completedToolCalls === 0
      && record.requestReplaySafe !== false
      && canReplayRequest(record)
      && !(record.toolReceipts?.length);
  }
  return (record.completedToolCalls > 0 || canContinueProjectRecovery(record))
    && checkpoint.phase === 'after_tool'
    && ((checkpoint.outcome === 'completed' && checkpoint.replay === 'safe') || canContinueProjectRecovery(record))
    && !isAgentImageToolCheckpoint(checkpoint);
}

function safeToolBudgetProgressDigest(record: AgentAssistantRunExecutionRecord) {
  const checkpoint = record.checkpoint;
  if (checkpoint?.phase !== 'after_tool' || checkpoint.outcome !== 'completed'
    || typeof checkpoint.toolName !== 'string' || typeof checkpoint.inputDigest !== 'string'
    || typeof checkpoint.outputDigest !== 'string') return undefined;
  const receipts = readAgentAssistantToolRecoveryReceipts(record.toolReceipts) || [];
  const checkpointReceipt = receipts.find((receipt) => receipt.sequence === checkpoint.sequence
    && receipt.callId === checkpoint.toolCallId);
  if (checkpoint.replay !== 'safe' && (!checkpointReceipt || !isAgentLocalRecoveryReceipt(checkpointReceipt))) return undefined;
  const evidence: string[] = [];
  const seen = new Set<string>();
  const add = (values: readonly string[]) => {
    const item = JSON.stringify(values);
    if (seen.has(item)) return;
    seen.add(item);
    evidence.push(item);
  };
  for (const receipt of receipts) {
    if (receipt.outcome !== 'completed' || (receipt.replay !== 'safe' && !isAgentLocalRecoveryReceipt(receipt))) continue;
    add([receipt.toolName, receipt.inputDigest, receipt.outputDigest, receipt.outcome, receipt.replay]);
  }
  add([checkpoint.toolName, checkpoint.inputDigest, checkpoint.outputDigest, checkpoint.outcome, checkpoint.replay]);
  return createHash('sha256').update(evidence.slice(-12).join('\n')).digest('hex');
}
function hasSafeAutomaticContinuation(record: AgentAssistantRunExecutionRecord) {
  const checkpoint = record.checkpoint;
  const recovery = record.continuationRecovery;
  if (recovery === undefined) return false;
  const reason = recovery.reason;
  return (reason === 'transient_model_continuation' || reason === 'tool_budget_continuation')
    && recovery.checkpointSequence === (checkpoint?.sequence ?? 0)
    && hasSafeAutomaticResumeBoundary(record)
    && !record.recoveryInputRequest;
}

/** Durable pending state shared by the client stop control and server reconciler. */
function hasAutomaticRecoveryBudget(record: AgentAssistantRunExecutionRecord) {
  if (record.backgroundResumeEligible !== true || record.recovery !== 'safe_to_continue') return false;
  if (projectRetestAtCheckpoint(record)) return hasAutomaticProjectRetestBudget(record);
  if (!hasSafeAutomaticResumeBoundary(record)) return false;
  const checkpointSequence = record.checkpoint?.sequence ?? 0;
  const attempts = record.automaticResumeCheckpointSequence === checkpointSequence
    ? record.automaticResumeAttempts ?? 1
    : 0;
  if (hasSafeAutomaticContinuation(record)) {
    return Number.isFinite(Date.parse(record.continuationRecovery!.nextAttemptAt));
  }
  return attempts < 1 && (record.checkpoint
    ? checkpointSequence > (record.automaticResumeCheckpointSequence ?? 0)
    : record.automaticResumeCheckpointSequence !== 0);
}

/** A narrowly proven, user-requested read-only project check may run once after restart. */
function hasAutomaticProjectRetestBudget(record: AgentAssistantRunExecutionRecord) {
  if (record.backgroundResumeEligible !== true || record.recovery !== 'safe_to_continue'
    || !projectRetestAtCheckpoint(record)) return false;
  const checkpointSequence = record.checkpoint?.sequence ?? 0;
  const attempts = record.automaticResumeCheckpointSequence === checkpointSequence
    ? record.automaticResumeAttempts ?? 1
    : 0;
  return attempts < 1;
}

/**
 * Resume a normal safe crash once per checkpoint. A confirmed transient
 * continuation failure retries with persisted backoff until success, a quota or credit error, or explicit cancellation. Completed tool receipts are reused, so their effects never replay.
 */
function canAutomaticallyResumeSafeRequest(record: AgentAssistantRunExecutionRecord) {
  if (projectRetestAtCheckpoint(record) || !hasAutomaticRecoveryBudget(record)) return false;
  if (hasSafeAutomaticContinuation(record)) {
    const nextAttemptAt = Date.parse(record.continuationRecovery!.nextAttemptAt);
    return nextAttemptAt <= Date.now();
  }
  return true;
}

/**
 * Recover stale managed runs after a host restart. This may mark stale runs
 * interrupted for accurate status, but it automatically resumes only a
 * previously running task whose durable checkpoint proves either a single
 * read-only lookup of its original external job, a user-requested read-only
 * project retest, or a text-only continuation after successful replay-safe reads.
 */
export async function reconcileInterruptedAgentAssistantRuns(
  readJob?: AgentAssistantRunJobReader,
  resumeSafeRequest?: AgentAssistantRunInvoker,
  retestProject?: AgentAssistantRunProjectRetester,
): Promise<AgentAssistantRunReconciliationResult> {
  const now = Date.now();
  const { tasks } = await store.page({
    page: 1,
    pageSize: MAX_AGENT_RUN_RECOVERY_CANDIDATES,
    maxPageSize: MAX_AGENT_RUN_RECOVERY_CANDIDATES,
    matches: (record) => (isActive(record.state) && !hasLiveExecutionLease(record, now))
      || (record.state === 'interrupted' && record.backgroundResumeEligible === true
        && (!hasSafeAutomaticContinuation(record)
          || Date.parse(record.continuationRecovery!.nextAttemptAt) <= now)),
  });
  const result: AgentAssistantRunReconciliationResult = {
    considered: tasks.length,
    interrupted: 0,
    resumed: 0,
    skipped: 0,
    failed: 0,
  };

  for (const candidate of tasks) {
    try {
      const record = isActive(candidate.state) ? await markInterrupted(candidate) : candidate;
      if (record.state === 'interrupted') result.interrupted += 1;

      const waitingForUser = Boolean(record.recoveryInputRequest)
        || record.checkpoint?.phase === 'waiting'
        || readAgentExecutionPlanSummary(record.executionContext?.plan)?.status === 'ready';
      const job = mcpJobAtCheckpoint(record);
      const projectRetest = projectRetestAtCheckpoint(record);
      if (record.state !== 'interrupted' || record.backgroundResumeEligible !== true
        || record.recovery !== 'safe_to_continue' || waitingForUser) {
        result.skipped += 1;
        continue;
      }

      const autoMode = job && readJob && !record.mcpJobAutoResumeUsed
        ? 'auto_job_only' as const
        : !job && projectRetest && retestProject && hasAutomaticProjectRetestBudget(record)
          ? 'auto_project_retest' as const
          : !job && !projectRetest && resumeSafeRequest && canAutomaticallyResumeSafeRequest(record)
          ? 'auto_safe_request' as const
          : undefined;
      if (!autoMode) {
        result.skipped += 1;
        continue;
      }

      const resumed = await resumeInterruptedAgentAssistantRunByOwnerHash(
        record.ownerHash,
        record.runId,
        autoMode === 'auto_safe_request' ? resumeSafeRequest! : async () => applicationJson({ error: '后台外部任务恢复不能重新调用模型。' }, { status: 409 }),
        undefined,
        retestProject,
        readJob,
        autoMode,
      );
      if (resumed.ok) result.resumed += 1;
      else result.skipped += 1;
    } catch {
      result.failed += 1;
    }
  }
  return result;
}

export type AgentAssistantRunGuidanceOutcome =
  | { ok: true; reply: AgentAssistantRunReply }
  | { ok: false; status: 400 | 404 | 409; error: string };

export async function steerAgentAssistantRun(owner: string, runId: string, itemId: string, textValue: string): Promise<AgentAssistantRunGuidanceOutcome> {
  const text = textValue.trim();
  if (!/^[\w-]{1,160}$/u.test(itemId) || !text || text.length > 8_000) return { ok: false, status: 400, error: '引导仅支持不超过 8000 字的纯文本。' };
  const found = await findOwnedRecord(owner, runId);
  if (!found) return { ok: false, status: 404, error: '找不到这个任务。' };
  const live = liveRuns.get(found.id);
  const unavailable = { ok: false, status: 409, error: '本轮未能接收引导，消息保留在队列。' } as const;
  if (!live || live.settling || live.retesting || live.record.state !== 'running' || live.controller.signal.aborted || live.input.body.source === 'canvas') return unavailable;
  const previous = live.steering.get(itemId);
  if (previous && previous.text !== text) return unavailable;
  if (!previous && live.steering.size >= 5) return unavailable;
  if (!previous) {
    live.steering.set(itemId, { text });
    await live.writeChain; // A receipt may be committing while this message is accepted.
    if (live.record.projectRetest || live.record.savedMcpJob) await writeRun(live, { projectRetest: undefined, savedMcpJob: undefined });
  }
  // Accept the steering on the live run immediately. Context preparation or a
  // long provider call may delay the next model boundary; the UI must not wait
  // for readSteering() (or time out and silently remove an accepted message).
  return { ok: true, reply: replyOf(live.record) };
}

/**
 * Appends one user answer to the existing AgentRun and continues its live
 * invocation. The question token is one-time and bound to the run owner.
 */
export async function submitAgentAssistantRunGuidance(
  owner: string,
  runIdValue: string,
  questionIdValue: string,
  textValue: string,
  invoke?: AgentAssistantRunInvoker,
  readJob?: AgentAssistantRunJobReader,
): Promise<AgentAssistantRunGuidanceOutcome> {
  const runId = normalizedRunId(runIdValue);
  const questionId = String(questionIdValue || '').trim();
  const text = String(textValue || '').trim();
  if (!runId || !owner.trim()) return { ok: false, status: 404, error: '找不到这个任务。' };
  if (!questionId || !text || text.length > 20_000) return { ok: false, status: 400, error: '补充信息无效。' };
  const found = await findOwnedRecord(owner, runId);
  if (!found) return { ok: false, status: 404, error: '找不到这个任务。' };
  const live = liveRuns.get(found.id);
  let record = live?.record || found.record;
  if (!live || record.instanceId !== INSTANCE_ID) {
    if (isActive(record.state)) record = await markInterrupted(record);
    const request = record.recoveryInputRequest;
    if (record.state !== 'interrupted'
      || record.recovery !== 'safe_to_continue'
      || record.resumeCapability !== 'text_only'
      || record.checkpoint?.phase !== 'waiting'
      || record.checkpoint.outcome !== 'deferred'
      || record.checkpoint.replay !== 'safe'
      || record.completedToolCalls !== 0
      || !record.inputSnapshot
      || request?.questionId !== questionId) {
      return { ok: false, status: 409, error: '任务在服务重启后无法安全接收这条补充信息；请先检查已有产物与当前任务状态。' };
    }
    if (!invoke) return { ok: false, status: 409, error: '当前执行器未就绪，补充信息没有提交；请刷新任务后重试。' };
    if (interruptedResumeInFlight.has(found.id)) return { ok: false, status: 409, error: '任务正在恢复，请勿重复提交。' };

    interruptedResumeInFlight.add(found.id);
    try {
      const { version: _version, ...snapshotBody } = record.inputSnapshot;
      const initialText = initialIntentText(snapshotBody);
      const confirmedPlan = confirmedPlanForGuidance(text, request);
      const nextBody = {
        ...snapshotBody,
        ...(confirmedPlan ? { interactionMode: 'work' as const, interactionModeProvenance: 'plan-confirmed' as const } : {}),
        intentText: [initialText, text, ...(confirmedPlan ? [confirmedPlanInputText(confirmedPlan)] : [])].filter(Boolean).join('\n\n'),
        messages: [
          ...inputMessages(snapshotBody),
          { role: 'assistant', content: planContextForGuidance(request) },
          { role: 'user', content: text },
        ],
      };
      const nextSnapshot = buildInputSnapshot(nextBody);
      if (nextSnapshot.capability !== 'text_only' || !nextSnapshot.snapshot) {
        return { ok: false, status: 409, error: '补充信息超出安全恢复快照范围，未提交；请在当前会话重新说明任务。' };
      }

      const claimed = await store.updateIf(found.id, (current) => {
        if (current.state !== 'interrupted'
          || current.instanceId !== record.instanceId
          || current.executionGeneration !== record.executionGeneration
          || current.recovery !== 'safe_to_continue'
          || current.recoveryInputRequest?.questionId !== questionId
          || current.checkpoint?.phase !== 'waiting'
          || current.checkpoint?.replay !== 'safe'
          || current.completedToolCalls !== 0) return null;
        const next = {
          ...current,
          state: 'running' as const,
          instanceId: INSTANCE_ID,
          leaseExpiresAt: new Date(Date.now() + RUN_LEASE_TTL_MS).toISOString(),
          executionGeneration: (Number.isInteger(current.executionGeneration) ? current.executionGeneration as number : 0) + 1,
          inputSnapshot: nextSnapshot.snapshot,
          recovery: undefined,
          error: undefined,
          inputRequest: undefined,
          recoveryInputRequest: undefined,
          verificationSummary: undefined,
          result: undefined,
          updatedAt: nowIso(),
        };
        return next;
      });
      if (!claimed) return { ok: false, status: 409, error: '任务已经被其他恢复请求抢占或已结束。' };

      const controller = new AbortController();
      const nextInput = inputFromSnapshot(nextSnapshot.snapshot, claimed.checkpoint!, claimed.completedToolCalls, claimed.runId, controller.signal, claimed.executionContext);
      const recovery = nextInput.body.agentRecovery as AgentAssistantRunRecoveryContext;
      const resumedInput: AgentHttpInput = {
        ...nextInput,
        body: {
          ...nextInput.body,
          agentRecovery: {
            ...recovery,
            instruction: '这是用户在服务重启后对等待问题作出的补充。把最后一条用户消息作为回答，结合原任务继续；不要重复询问已回答的问题，也不要重复任何已完成或可能已计费的操作。',
          },
        },
      };
      const resumed = launchLiveRun(claimed, resumedInput, invoke, readJob);
      return { ok: true, reply: replyOf(resumed.record) };
    } finally {
      interruptedResumeInFlight.delete(found.id);
    }
  }
  if (record.state !== 'waiting_for_input') return { ok: false, status: 409, error: '当前任务没有等待补充信息。' };
  if (record.inputRequest?.questionId !== questionId) return { ok: false, status: 409, error: '这条问题已过期，请以任务当前显示的问题为准。' };
  if (live.guidanceInFlight) return { ok: false, status: 409, error: '补充信息正在提交，请勿重复发送。' };
  if (!live.execute) return { ok: false, status: 409, error: '当前任务没有可恢复的执行上下文。' };
  live.guidanceInFlight = true;

  const currentMessages = inputMessages(live.input.body);
  const currentRequest = record.inputRequest;
  const prompt = currentRequest?.prompt || '';
  const confirmedPlan = confirmedPlanForGuidance(text, currentRequest);
  const nextGuidanceTexts = [...live.guidanceTexts, text];
  const latestUserMessage: InputMessage = {
    role: 'user',
    content: text,
    ...live.initialUserAttachments,
  };
  const nextBody = withoutClientClassification(live.input.body);
  const nextInput: AgentHttpInput = {
    body: {
      ...nextBody,
      managedRun: true,
      runId,
      ...(confirmedPlan ? { interactionMode: 'work', interactionModeProvenance: 'plan-confirmed' } : {}),
      intentText: [live.initialIntentText, ...nextGuidanceTexts, ...(confirmedPlan ? [confirmedPlanInputText(confirmedPlan)] : [])].filter(Boolean).join('\n\n'),
      messages: [
        ...currentMessages,
        { role: 'assistant', content: planContextForGuidance(currentRequest) || prompt },
        latestUserMessage,
      ],
    },
    signal: live.controller.signal,
  };
    const latestSnapshot = buildInputSnapshot(nextInput.body);
  try {
    const canResume = () => liveRuns.get(found.id) === live
      && live.guidanceInFlight
      && !live.controller.signal.aborted
      && live.record.state === 'waiting_for_input'
      && live.record.inputRequest?.questionId === questionId;
    const resumed = await writeRun(live, {
      state: 'running',
      error: undefined,
      inputRequest: undefined,
      recoveryInputRequest: undefined,
      verificationSummary: undefined,
      result: undefined,
      resumeCapability: latestSnapshot.capability,
      ...(latestSnapshot.snapshot ? { inputSnapshot: latestSnapshot.snapshot } : { inputSnapshot: undefined }),
    }, canResume);
    if (!resumed) {
      return { ok: false, status: 409, error: '任务已停止，补充信息没有继续执行。' };
    }
    live.input = nextInput;
    live.guidanceTexts = nextGuidanceTexts;
    startRunHeartbeat(live);
    void live.execute(nextInput);
    return { ok: true, reply: replyOf(live.record) };
  } finally {
    live.guidanceInFlight = false;
  }
}

function pendingApproval(result?: Record<string, unknown>) {
  const approval = result?.approval;
  if (!result?.needsApproval || !approval || typeof approval !== 'object' || !('id' in approval)
    || typeof approval.id !== 'string' || !approval.id || !('expiresAt' in approval) || typeof approval.expiresAt !== 'number'
    || !Number.isFinite(approval.expiresAt)) return;
  return { id: approval.id, expiresAt: approval.expiresAt };
}

function approvalExpired(record: AgentAssistantRunExecutionRecord, now: number) {
  if (record.state === 'waiting_for_approval') return (pendingApproval(record.result)?.expiresAt ?? 0) <= now;
  // Bound observation after a process exit. Never replay a claimed external effect.
  return record.state === 'executing_approval' && Date.parse(record.updatedAt) + 15 * 60_000 <= now;
}

/** Fence continuation by the authenticated owner and the current single-use approval. */
export async function beginAssistantApproval(owner: string, runId: string, approvalId: string) {
  const digest = ownerHash(owner);
  const id = storageId(digest, runId);
  const started = await store.updateIf(id, (current) => {
    if (current.ownerHash !== digest || current.runId !== runId || current.state !== 'waiting_for_approval'
      || pendingApproval(current.result)?.id !== approvalId || approvalExpired(current, Date.now())) return null;
    return { ...current, state: 'executing_approval', updatedAt: nowIso() };
  });
  if (!started) return null;
  const saveMcpJob = async (proof: McpJobReadback, callId: string) => {
    const updated = await store.updateIf(id, current => {
      if (current.ownerHash !== digest || current.runId !== runId || current.state !== 'executing_approval'
        || pendingApproval(current.result)?.id !== approvalId || current.savedMcpJob) return null;
      const sequence = (current.checkpoint?.sequence ?? 0) + 1;
      const checkpoint: AgentAssistantRunCheckpoint = { sequence, toolCallId: callId, phase: 'after_tool',
        outcome: 'completed', replay: 'manual', recordedAt: nowIso() };
      const savedMcpJob = { ...proof, sequence };
      if (!mcpJobAtCheckpoint({ ...current, savedMcpJob, checkpoint })) return null;
      return { ...current, savedMcpJob, checkpoint, updatedAt: nowIso() };
    });
    if (!updated) throw new Error('AGENT_APPROVAL_STALE');
  };
  const settle = async (status: number, outcome: Record<string, unknown>, steps: AgentExecutionStep[], verifiedJobRead?: McpJobReadback) => {
    const updated = await store.updateIf(id, (current) => {
      if (current.ownerHash !== digest || current.runId !== runId || current.state !== 'executing_approval'
        || pendingApproval(current.result)?.id !== approvalId) return null;
      const next = status === 200 && pendingApproval(outcome);
      const rejected = outcome.rejected === true;
      // Only the verified, same-job reader may supersede its own earlier transport errors.
      const tools = Array.isArray(outcome.mcpTools) ? outcome.mcpTools : [];
      const last = tools.at(-1);
      const recovered = verifiedJobRead && sameMcpJob(mcpJobAtCheckpoint(current), verifiedJobRead)
        && last?.readOnly === true && last.ok === true && tools[0]?.ok === true && tools[0].readOnly === false
        && last.server === tools[0].server && tools.slice(1).every(tool => tool?.readOnly === true
          && tool.server === last.server && tool.name === last.name);
      const failed = status !== 200 || outcome.ok !== true || outcome.pending === true || outcome.resultState === 'unconfirmed'
        || Boolean(outcome.verificationGap) || Boolean(outcome.needsApproval && !next)
        || (!recovered && tools.some(tool => tool?.ok === false));
      const pendingJob = !rejected && isPendingJobResult(status, outcome) && mcpJobAtCheckpoint(current);
      const state = rejected ? 'cancelled' : next ? 'waiting_for_approval' : pendingJob ? 'interrupted' : failed ? 'failed' : 'succeeded';
      const error = pendingJob ? pendingJobMessage(pendingJob)
        : state === 'failed' ? '确认后的步骤未通过验收，请先核对执行结果。' : undefined;
      const progress = current.result?.progressSteps;
      const result = { ...current.result, approval: undefined, needsApproval: undefined, verificationGap: undefined,
        ...(Array.isArray(progress) ? { progressSteps: progress.filter(step => step?.status !== 'waiting') } : {}),
        ...(status === 200 ? outcome : { ok: false, message: error, verificationGap: 'unconfirmed' }) };
      const observed = Array.isArray(outcome.mcpTools) ? outcome.mcpTools.length : steps.some(step => 'started' in step && step.started === false) ? 0 : 1;
      return { ...current, state, error, result, updatedAt: nowIso(), commandSteps: mergeCommandSteps(current.commandSteps, steps),
        completedToolCalls: current.completedToolCalls + (rejected || status !== 200 ? 0 : observed),
        ...(pendingJob ? { recovery: 'safe_to_continue' as const } : { savedMcpJob: undefined }),
        checkpoint: pendingJob ? current.checkpoint : { sequence: (current.checkpoint?.sequence ?? 0) + 1, recordedAt: nowIso(),
          phase: next ? 'waiting' : 'terminal', replay: 'manual', outcome: next ? 'deferred' : rejected ? 'not_started' : failed ? 'failed' : 'completed' } };
    });
    if (!updated) throw new Error('AGENT_APPROVAL_STALE');
    return replyOf(updated).run;
  };
  return Object.assign(settle, { saveMcpJob });
}
