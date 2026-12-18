import type { AgentInteractionMode } from '@/packages/contracts/planning';
import type { AgentAssistantRunStatus } from '@/packages/contracts/agent';
import type { AgentExecutionStep } from '@/packages/contracts/agent-execution-step';
import type { AgentExecutionPlanSummary, AgentVerificationSummary } from '@/packages/contracts/agent-plan';

export type SidebarChatHistoryModeFilter = 'all' | AgentInteractionMode;

export type ChatHistoryModeMessage = {
  role?: string;
  interactionMode?: AgentInteractionMode;
  executionPlan?: AgentExecutionPlanSummary;
  verificationSummary?: AgentVerificationSummary;
  commandSteps?: readonly AgentExecutionStep[];
  agentRunStatus?: Pick<AgentAssistantRunStatus, 'state' | 'executionPlan' | 'verificationSummary'>;
  assistantRun?: { runId?: string };
  queued?: boolean;
};

export type ChatHistoryExecutionStatus = 'queued' | 'running' | 'waiting' | 'succeeded' | 'failed' | 'cancelled'
  | 'interrupted' | 'needs_review' | 'blocked' | 'recorded';

export type ChatHistoryExecutionSummary = {
  status: ChatHistoryExecutionStatus;
  currentStepLabel?: string;
  currentStepNumber?: number;
  totalSteps?: number;
  completedSteps: number;
  checksPassed?: number;
  checksTotal?: number;
  fileCount?: number;
};

function displayRunStatus(state: AgentAssistantRunStatus['state'] | undefined, plan: AgentExecutionPlanSummary | undefined,
  queued: boolean, waiting: boolean): ChatHistoryExecutionStatus {
  if (queued) return 'queued';
  if (state === 'succeeded' || state === 'failed' || state === 'cancelled' || state === 'interrupted') return state;
  if (state === 'waiting_for_input' || state === 'waiting_for_approval' || state === 'paused') return 'waiting';
  if (state === 'running' || state === 'pausing' || state === 'executing_approval' || state === 'cancelling') return 'running';
  if (waiting) return 'waiting';
  if (plan?.status === 'completed') return 'succeeded';
  if (plan?.status === 'blocked') return 'blocked';
  if (plan?.status === 'needs_review') return 'needs_review';
  if (plan?.status === 'running' || plan?.status === 'ready') return 'running';
  return 'recorded';
}

/** Read the latest user turn's actual run evidence for a compact history row. */
export function latestChatExecutionSummary(messages: readonly ChatHistoryModeMessage[]): ChatHistoryExecutionSummary | undefined {
  let lastUserIndex = -1;
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    if (messages[index].role === 'user') { lastUserIndex = index; break; }
  }
  const turn = messages.slice(Math.max(0, lastUserIndex));
  let state: AgentAssistantRunStatus['state'] | undefined;
  let plan: AgentExecutionPlanSummary | undefined;
  let verification: AgentVerificationSummary | undefined;
  let commandSteps: readonly AgentExecutionStep[] = [];
  let queued = false;
  let activeRun = false;
  for (let index = turn.length - 1; index >= 0; index -= 1) {
    const message = turn[index];
    if (message.queued) queued = true;
    if (message.assistantRun) activeRun = true;
    if (message.agentRunStatus) {
      state ??= message.agentRunStatus.state;
      plan ??= message.agentRunStatus.executionPlan;
      verification ??= message.agentRunStatus.verificationSummary;
    }
    plan ??= message.executionPlan;
    verification ??= message.verificationSummary;
    if (!commandSteps.length && message.commandSteps?.length) commandSteps = message.commandSteps;
  }
  if (!state && activeRun) state = 'running';
  const waiting = Boolean(turn.some((message) => message.agentRunStatus?.state === 'waiting_for_input'
    || message.agentRunStatus?.state === 'waiting_for_approval' || message.agentRunStatus?.state === 'paused'));
  const verificationTotal = verification?.checks?.total ?? (verification ? verification.passed.length + verification.pending.length : undefined);
  const verificationPassed = verification?.checks?.passed ?? (verification ? verification.passed.length : undefined);
  const verificationNeedsReview = Boolean(verification && (verification.unconfirmed || verification.pending.length
    || verification.pendingReadbacks || verification.pendingRetests));
  const filePaths = new Set<string>();
  for (const step of commandSteps) {
    if (step.kind !== 'tool') continue;
    for (const filePath of step.filesystemWrite?.paths || []) filePaths.add(`${filePath.rootLabel}/${filePath.path}`);
    if (step.filesystemReadReceipt) filePaths.add(`${step.filesystemReadReceipt.path.rootLabel}/${step.filesystemReadReceipt.path.path}`);
  }
  const hasExecutionEvidence = Boolean(state || plan || verification || commandSteps.length || queued || activeRun);
  if (!hasExecutionEvidence) return undefined;
  const status = displayRunStatus(state, plan, queued, waiting);
  const effectiveStatus = status === 'succeeded' && verificationNeedsReview ? 'needs_review' : status;
  const currentStepIndex = plan?.steps.findIndex((step) => step.id === plan.currentStepId || step.status === 'running') ?? -1;
  const currentStep = currentStepIndex >= 0 ? plan?.steps[currentStepIndex] : undefined;
  return {
    status: effectiveStatus,
    ...(currentStep ? { currentStepLabel: currentStep.label, currentStepNumber: currentStepIndex + 1 } : {}),
    ...(plan?.steps.length ? { totalSteps: plan.steps.length } : {}),
    completedSteps: plan?.steps.filter((step) => step.status === 'completed').length || 0,
    ...(Number.isSafeInteger(verificationPassed) && Number.isSafeInteger(verificationTotal) && verificationTotal !== undefined
      ? { checksPassed: verificationPassed, checksTotal: verificationTotal } : {}),
    ...(filePaths.size ? { fileCount: filePaths.size } : {}),
  };
}

export function formatChatExecutionSummary(summary: ChatHistoryExecutionSummary, busy = false): string {
  if (summary.status === 'waiting') return '等待确认';
  if (summary.status === 'queued') return '排队中';
  if (summary.status === 'running' || (busy && summary.status === 'recorded')) {
    if (summary.currentStepLabel && summary.currentStepNumber && summary.totalSteps) {
      return `进行中 · ${summary.currentStepLabel} · ${summary.currentStepNumber}/${summary.totalSteps}`;
    }
    return '正在执行';
  }
  const labels: Record<ChatHistoryExecutionStatus, string> = {
    queued: '排队中', running: '进行中', waiting: '等待确认', succeeded: '已完成', failed: '失败', cancelled: '已停止',
    interrupted: '已中断', needs_review: '待核验', blocked: '受阻', recorded: '有执行记录',
  };
  const details = summary.checksTotal !== undefined ? `验收 ${summary.checksPassed ?? 0}/${summary.checksTotal}`
    : summary.totalSteps ? `步骤 ${summary.completedSteps}/${summary.totalSteps}` : '';
  const files = summary.fileCount ? `${summary.fileCount} 个文件` : '';
  return [labels[summary.status], details, files].filter(Boolean).join(' · ');
}

function isAgentInteractionMode(value: unknown): value is AgentInteractionMode {
  return value === 'auto' || value === 'conversation' || value === 'plan' || value === 'work';
}

/** Use the latest user turn's persisted mode; legacy turns use the server's auto default. */
export function latestChatInteractionMode(messages: readonly ChatHistoryModeMessage[]): AgentInteractionMode {
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index];
    if (message.role !== 'user') continue;
    return isAgentInteractionMode(message.interactionMode) ? message.interactionMode : 'auto';
  }
  return 'auto';
}

export function filterChatHistoryByMode<T extends { messages: readonly ChatHistoryModeMessage[] }>(
  sessions: readonly T[],
  mode: SidebarChatHistoryModeFilter,
): T[] {
  return mode === 'all' ? [...sessions] : sessions.filter((session) => latestChatInteractionMode(session.messages) === mode);
}

/** Toggle selection for the currently visible sessions while preserving hidden selections. */
export function toggleChatHistorySelectionScope(selectedIds: ReadonlySet<string>, visibleIds: readonly string[]): Set<string> {
  if (!visibleIds.length) return new Set(selectedIds);
  const allVisibleSelected = visibleIds.every((id) => selectedIds.has(id));
  const next = new Set(selectedIds);
  for (const id of visibleIds) {
    if (allVisibleSelected) next.delete(id);
    else next.add(id);
  }
  return next;
}
