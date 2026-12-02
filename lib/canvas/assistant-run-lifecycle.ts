import type { AgentAssistantRunStatus } from "@/packages/contracts/agent";

export type CanvasAssistantRunIdentity = {
  runId: string;
  scopeKey: string;
  pendingId: string;
  controller: AbortController;
  remoteRequestStarted: boolean;
  localExecutionSettled: boolean;
  cancelRequested: boolean;
  cancelRequestInFlight: boolean;
  cancelRequest?: Promise<CanvasAssistantCancelResult>;
};

export type CanvasAssistantRunReference = Pick<CanvasAssistantRunIdentity, "runId" | "scopeKey" | "pendingId">;

export type CanvasAssistantGuidanceTarget = {
  runId: string;
  questionId: string;
  scopeKey: string;
  pendingId: string;
};

type CanvasAssistantGuidanceMessage = {
  id: string;
  role: string;
  runContext?: unknown;
  assistantRun?: { runId?: string; scopeKey?: string };
  agentRunStatus?: AgentAssistantRunStatus;
};

/** A durable wait can be answered only by the canvas/run that owns it. */
export function canvasInterruptedGuidanceTarget(
  message: CanvasAssistantGuidanceMessage,
  scopeKey: string,
): CanvasAssistantGuidanceTarget | null {
  const status = message.agentRunStatus;
  const marker = message.assistantRun;
  const questionId = status?.recoveryInputRequest?.questionId;
  if (message.role !== "assistant"
    || !message.runContext
    || !marker?.runId
    || marker.runId !== status?.runId
    || marker.scopeKey !== scopeKey
    || status?.state !== "interrupted"
    || status.recovery !== "safe_to_continue"
    || status.checkpoint?.phase !== "waiting"
    || status.checkpoint.replay !== "safe"
    || !questionId) return null;
  return { runId: marker.runId, questionId, scopeKey, pendingId: message.id };
}

/** Select the newest durable clarification for the current canvas session. */
export function latestCanvasInterruptedGuidance<TMessage extends CanvasAssistantGuidanceMessage>(
  messages: readonly TMessage[],
  scopeKey: string,
): { message: TMessage; target: CanvasAssistantGuidanceTarget } | null {
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index];
    const target = canvasInterruptedGuidanceTarget(message, scopeKey);
    if (target) return { message, target };
  }
  return null;
}

/** Submit the saved question's answer, then observe that same durable run. */
export async function continueCanvasAssistantRunWithGuidance<TResult>(
  target: CanvasAssistantGuidanceTarget,
  text: string,
  ports: {
    signal: AbortSignal;
    submit: (runId: string, questionId: string, text: string, signal: AbortSignal) => Promise<AgentAssistantRunStatus>;
    onAccepted?: (status: AgentAssistantRunStatus) => void;
    wait: (runId: string, signal: AbortSignal) => Promise<TResult>;
  },
): Promise<TResult> {
  const answer = text.trim();
  if (!answer) throw new Error("请先补充 Agent 需要的信息。");
  const status = await ports.submit(target.runId, target.questionId, answer, ports.signal);
  ports.onAccepted?.(status);
  return ports.wait(target.runId, ports.signal);
}

export function isCurrentCanvasAssistantRun(
  active: CanvasAssistantRunReference | null,
  expected: CanvasAssistantRunReference,
) {
  return Boolean(active
    && active.runId === expected.runId
    && active.scopeKey === expected.scopeKey
    && active.pendingId === expected.pendingId);
}

export function finalizeCanvasAssistantRunMessage<T extends { content: string }>(message: T, partial = "") {
  return {
    ...message,
    pending: undefined,
    activity: undefined,
    assistantRun: undefined,
    content: partial.trim() || message.content.trim() || "已停止这一轮回答。",
    interrupted: true,
  };
}

export type CanvasAssistantCancelResult =
  | { kind: "local" }
  | { kind: "already-requested" }
  | { kind: "awaiting-run" }
  | { kind: "requested"; status: AgentAssistantRunStatus };

export async function requestCanvasAssistantRunCancellation(
  run: CanvasAssistantRunIdentity,
  cancel: (runId: string) => Promise<AgentAssistantRunStatus>,
  wait: (milliseconds: number) => Promise<void> = (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds)),
  retryLimit = 120,
): Promise<CanvasAssistantCancelResult> {
  run.cancelRequested = true;
  if (!run.remoteRequestStarted) {
    run.controller.abort(new DOMException("已停止", "AbortError"));
    return { kind: "local" };
  }
  if (run.cancelRequest) return run.cancelRequest;

  run.cancelRequestInFlight = true;
  run.cancelRequest = (async () => {
    for (let attempt = 0; attempt < retryLimit; attempt += 1) {
      try {
        return { kind: "requested", status: await cancel(run.runId) } as const;
      } catch (error) {
        if ((error as { status?: number } | null)?.status !== 404) throw error;
        if (run.localExecutionSettled) return { kind: "awaiting-run" } as const;
        await wait(250);
      }
    }
    return { kind: "awaiting-run" } as const;
  })();
  try {
    return await run.cancelRequest;
  } finally {
    run.cancelRequestInFlight = false;
    run.cancelRequest = undefined;
  }
}
