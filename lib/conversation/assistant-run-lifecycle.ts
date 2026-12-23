import type { AgentAssistantRunStatus, AgentProgressStep } from "@/packages/contracts/agent";
import type { AgentExecutionStep } from "@/packages/contracts/agent-execution-step";
import { readCommandSteps } from "@/lib/agent/command-step-history";

type AssistantRunMessageVersion = {
  id: string;
  content: string;
  interrupted?: boolean;
  progressSteps?: AgentProgressStep[];
  commandSteps?: AgentExecutionStep[];
};

type AssistantRunMessage = {
  content: string;
  pending?: boolean;
  pendingSince?: number;
  progressSteps?: AgentProgressStep[];
  commandSteps?: AgentExecutionStep[];
  activity?: unknown;
  interrupted?: boolean;
  retrying?: boolean;
  assistantRun?: {
    runId: string;
    retryVersionId?: string;
    model?: string;
  };
  agentRunStatus?: AgentAssistantRunStatus;
  versions?: AssistantRunMessageVersion[];
  activeVersion?: number;
  agentError?: boolean;
  agentErrorModelId?: string;
  agentRunRecoveryIssue?: string;
};

export type ManagedAssistantRunOutcome = {
  kind: "failed" | "interrupted" | "cancelled" | "unknown";
  status?: AgentAssistantRunStatus;
  reason?: string;
  partialText?: string;
  progressSteps?: AgentProgressStep[];
  commandSteps?: AgentExecutionStep[];
};

/**
 * Settle a reattached Agent reply from the durable run outcome. This prevents
 * a server failure from being presented as a user stop and preserves safe
 * checkpoint recovery when the run was interrupted.
 */
export function settleManagedAssistantRunMessage<T extends AssistantRunMessage>(
  message: T,
  outcome: ManagedAssistantRunOutcome,
): AssistantRunMessage {
  const result: AssistantRunMessage = { ...message };
  delete result.pending;
  delete result.pendingSince;
  delete result.activity;
  result.retrying = false;

  const reason = outcome.reason?.trim() || outcome.status?.error?.trim() || "";
  const partial = outcome.partialText?.trim() || "";
  const retryVersionId = message.assistantRun?.retryVersionId;
  const pendingJob = outcome.kind === "interrupted" && outcome.status?.mcpJobAvailable;
  const nextContent = pendingJob
    ? outcome.status?.error?.trim() || "外部任务已提交，正在等待结果，可以继续查询进度。"
    : outcome.kind === "failed"
    ? `请求失败：${reason || "助手任务未能完成。"}`
    : outcome.kind === "interrupted"
      ? partial || reason || message.content.trim() || "助手任务已中断。"
      : outcome.kind === "cancelled"
        ? partial || message.content.trim() || "本轮回答已停止。"
        : partial || reason || message.content.trim() || "原助手任务状态无法确认。请检查已有产物后再决定是否重试。";

  result.content = nextContent;
  if (outcome.progressSteps?.length) result.progressSteps = outcome.progressSteps;
  else if (outcome.kind !== "interrupted") delete result.progressSteps;
  const commandSteps = readCommandSteps(outcome.commandSteps ?? message.commandSteps);
  if (commandSteps.length) result.commandSteps = commandSteps;
  else delete result.commandSteps;
  if (retryVersionId && message.versions?.length) {
    const activeVersion = message.versions.findIndex((version) => version.id === retryVersionId);
    result.versions = message.versions.map((version) => version.id === retryVersionId
      ? { ...version, content: nextContent, ...(outcome.progressSteps?.length ? { progressSteps: outcome.progressSteps } : {}), ...(commandSteps.length ? { commandSteps } : {}), interrupted: outcome.kind === "interrupted" || outcome.kind === "cancelled" || outcome.kind === "unknown" ? true : undefined }
      : version);
    if (activeVersion >= 0) result.activeVersion = activeVersion;
  }

  if (outcome.kind === "failed") {
    delete result.assistantRun;
    delete result.interrupted;
    result.agentRunStatus = outcome.status;
    result.agentError = true;
    if (message.assistantRun?.model) result.agentErrorModelId = message.assistantRun.model;
    return result;
  }

  if (outcome.kind === "interrupted") {
    result.interrupted = true;
    delete result.agentError;
    delete result.agentErrorModelId;
    delete result.agentRunRecoveryIssue;
    result.agentRunStatus = outcome.status;
    // Keep the run marker: the user may explicitly continue from its checkpoint.
    if (message.assistantRun) result.assistantRun = message.assistantRun;
    return result;
  }

  delete result.assistantRun;
  if (outcome.kind === "cancelled" || outcome.kind === "unknown") {
    result.interrupted = true;
  }
  if (outcome.kind === "unknown") {
    delete result.agentRunStatus;
    result.agentRunRecoveryIssue = reason || nextContent;
  } else if (outcome.status) {
    result.agentRunStatus = outcome.status;
  }
  return result;
}

/** Only a bound, interrupted reply can restore controls. Live execution takes precedence. */
export function interruptedAssistantStatus(messages: readonly (AssistantRunMessage & { role: string })[]) {
  for (let index = messages.length - 1; index >= 0; index--) {
    const message = messages[index];
    if (message.role !== "assistant") continue;
    const status = message.agentRunStatus;
    return status?.state === "interrupted" && message.assistantRun?.runId === status.runId ? status : null;
  }
  return null;
}

/** Settle only the still-current message and version. A stale response cannot replace another turn. */
export function retainInterruptedAssistantRun<T extends AssistantRunMessage & { id: string }>(
  messages: readonly T[],
  request: { runId: string; pendingId: string; retryVersionId?: string; partialText?: string; runStatus?: AgentAssistantRunStatus },
  error: unknown,
) {
  const outcome = managedAssistantRunOutcome(error, { status: request.runStatus, partialText: request.partialText });
  if (outcome.kind !== "interrupted" || outcome.status?.runId !== request.runId) return;
  const target = messages.find(message => message.id === request.pendingId);
  if (target?.assistantRun?.runId !== request.runId || target.assistantRun.retryVersionId !== request.retryVersionId) return;
  return { status: outcome.status, messages: messages.map(message => message === target
    ? settleManagedAssistantRunMessage(target, outcome) : message) };
}

export function managedAssistantRunOutcome(
  error: unknown,
  options: {
    userRequestedStop?: boolean;
    signalAborted?: boolean;
    status?: AgentAssistantRunStatus;
    partialText?: string;
  } = {},
): ManagedAssistantRunOutcome {
  const candidate = error && typeof error === "object" ? error as {
    message?: unknown;
    name?: unknown;
    terminalState?: unknown;
    progressSteps?: AgentProgressStep[];
    commandSteps?: AgentExecutionStep[];
    agentRunStatus?: AgentAssistantRunStatus;
  } : {};
  const status = candidate.agentRunStatus || options.status;
  const terminal = status?.state || candidate.terminalState;
  const reason = typeof candidate.message === "string" ? candidate.message : "";
  const commandSteps = candidate.commandSteps?.length ? { commandSteps: candidate.commandSteps } : {};

  // A durable server terminal state takes precedence over a later local cancel
  // click, which can race with the run failing or being interrupted.
  if (terminal === "failed" || terminal === "succeeded") {
    return {
      kind: "failed",
      status,
      ...(candidate.progressSteps?.length ? { progressSteps: candidate.progressSteps } : {}),
      ...commandSteps,
      reason: reason || (terminal === "succeeded" ? "助手任务已结束，但未能读取交付结果。" : status?.error),
      partialText: options.partialText,
    };
  }
  if (terminal === "interrupted") {
    return { kind: "interrupted", status, reason: reason || status?.error, partialText: options.partialText,
      ...(candidate.progressSteps?.length ? { progressSteps: candidate.progressSteps } : {}), ...commandSteps };
  }
  if (terminal === "cancelled" || options.userRequestedStop || options.signalAborted || candidate.name === "AbortError") {
    return { kind: "cancelled", status, reason, partialText: options.partialText, ...commandSteps };
  }
  return {
    kind: "unknown",
    status,
    reason: reason || "刷新后无法确认原助手任务状态。",
    partialText: options.partialText,
  };
}
