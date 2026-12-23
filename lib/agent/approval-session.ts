import { mergeCommandSteps } from './command-step-history';
import type { ChatHistoryMessage, ChatSession } from '@/lib/client-history';
import type { AgentFilesystemUndo } from '@/packages/contracts/agent';
import type { AgentCommandFile } from '@/packages/contracts/local-command';
import type { AgentExecutionStep } from '@/packages/contracts/agent-execution-step';
import type { AgentApprovalCall } from '@/packages/contracts/agent';

export type AgentApprovalSessionOutcome = {
  remoteDelivery?: ChatHistoryMessage['remoteDelivery'];
  agentRunStatus?: ChatHistoryMessage['agentRunStatus'];
  message?: unknown;
  verificationGap?: ChatHistoryMessage['verificationGap'];
  approval?: { id: string; expiresAt: number; message: string; policy?: string; calls: AgentApprovalCall[] };
  rejected?: boolean;
  mcpTools?: unknown[];
  filesystemUndos?: AgentFilesystemUndo[];
  commandSteps?: AgentExecutionStep[];
  files?: AgentCommandFile[];
};

type ApprovalCall = Pick<AgentApprovalCall, 'filesystemDiff' | 'operation'>;

type ApprovalMessage = ChatHistoryMessage & {
  approval?: {
    id?: string;
    message?: unknown;
    calls?: ApprovalCall[];
  };
  approvalResult?: string;
  resolvedApprovalId?: string;
  resolvedApprovalIds?: string[];
  commandSteps?: AgentExecutionStep[];
  filesystemUndos?: AgentFilesystemUndo[];
  mcpTools?: unknown[];
};

export type AgentApprovalSession = Omit<ChatSession, 'messages'> & {
  messages: ApprovalMessage[];
};

function approvalIdentity(message: ApprovalMessage) {
  if (message.approval) return message.approval.id;
  if (message.resolvedApprovalId) return message.resolvedApprovalId;
  // Older messages only stored their undo receipts. Remember the original receipt ID before removing it.
  const receiptId = message.filesystemUndos?.[0]?.id;
  return typeof receiptId === 'string' && receiptId ? `undo-receipt:${receiptId}` : undefined;
}

/** Replace only the platform's command prompt. Preserve any separate answer or explanation. */
export function resolvedApprovalPresentation(
  message: Pick<ApprovalMessage, 'content' | 'approval' | 'progressSteps'>,
  outcome: Pick<AgentApprovalSessionOutcome, 'message' | 'approval' | 'remoteDelivery'> | null | undefined,
) {
  const calls = message.approval?.calls ?? [];
  const placeholder = message.content === message.approval?.message || !message.content;
  const command = placeholder && calls.some(call => call.operation);
  const diff = placeholder && calls.some(call => call.filesystemDiff);
  return {
    ...(outcome?.remoteDelivery && !outcome.approval ? {
      content: placeholder || message.content === outcome.message ? String(outcome.message || '')
        : [message.content, outcome.message].filter(Boolean).join('\n\n'),
    }
      : command ? { content: outcome?.approval ? '' : String(outcome?.message || '') } : diff ? { content: '' } : {}),
    ...(message.progressSteps ? { progressSteps: message.progressSteps.filter(step => step.status !== 'waiting') } : {}),
  };
}

/**
 * Resolve one approval result in the session that created it.
 * Returns null when the session or message no longer exists.
 */
export function applyApprovalOutcomeToSession(
  session: AgentApprovalSession,
  messageId: string,
  outcome: AgentApprovalSessionOutcome | null | undefined,
  now = Date.now(),
  origin?: ApprovalMessage,
): AgentApprovalSession | null {
  const originId = origin ? approvalIdentity(origin) : undefined;
  let resolved = false;
  const messages = session.messages.map((item) => {
    if (item.id !== messageId) return item;
    const operationId = approvalIdentity(item);
    if (origin && operationId !== originId) return item;
    resolved = true;
    return {
      ...item,
      ...resolvedApprovalPresentation(item, outcome),
      ...(outcome?.agentRunStatus?.mcpJobAvailable && outcome.agentRunStatus.state === 'interrupted' ? {
        assistantRun: { runId: outcome.agentRunStatus.runId, pendingSince: now },
        agentRunStatus: outcome.agentRunStatus, interrupted: true,
      } : {}),
      approval: outcome?.approval,
      resolvedApprovalId: operationId,
      ...(operationId ? { resolvedApprovalIds: [...new Set([...(item.resolvedApprovalIds ?? []), operationId])].slice(-64) } : {}),
      filesystemUndos: outcome?.filesystemUndos,
      verificationGap: outcome?.verificationGap,
      remoteDelivery: outcome?.remoteDelivery,
      ...(outcome?.commandSteps ? { commandSteps: mergeCommandSteps(item.commandSteps, outcome.commandSteps) } : {}),
      ...(outcome?.files?.length ? {
        files: [...(item.files || []), ...outcome.files.map((file) => ({ ...file, id: file.downloadUrl }))],
      } : {}),
      approvalResult: outcome?.remoteDelivery ? undefined : String(outcome?.message || (outcome?.rejected ? '已取消这一步操作，没有执行。' : '已执行完成。')),
      mcpTools: Array.isArray(outcome?.mcpTools) && outcome.mcpTools.length
        ? [...(item.mcpTools || []), ...outcome.mcpTools]
        : item.mcpTools,
    };
  });
  if (!resolved) return null;
  return { ...session, updatedAt: now, messages };
}

/** Preserve durable approval results when an in-flight generation saves an older message snapshot. */
export function mergeResolvedApprovalOutcomes(
  messages: readonly ApprovalMessage[],
  persistedMessages: readonly ApprovalMessage[],
): ApprovalMessage[] {
  const resolvedById = new Map(
    persistedMessages
      .filter((item) => typeof item.resolvedApprovalId === 'string' && item.resolvedApprovalId)
      .map((item) => [item.id, item] as const),
  );
  if (!resolvedById.size) return [...messages];
  return messages.map((item) => {
    const resolved = resolvedById.get(item.id);
    const pendingId = approvalIdentity(item);
    if (!resolved || !pendingId || (pendingId !== resolved.resolvedApprovalId && !resolved.resolvedApprovalIds?.includes(pendingId))) return item;
    // Once a readback has settled, an older pending approval must not replace its result.
    if (resolved.agentRunStatus?.mcpJobAvailable && !item.approval && !item.agentRunStatus?.mcpJobAvailable) return item;
    return {
      ...item,
      ...resolvedApprovalPresentation(item, { message: resolved.content }),
      ...(resolved.remoteDelivery ? { content: resolved.content } : {}),
      ...(resolved.agentRunStatus?.mcpJobAvailable && resolved.assistantRun && item.approval ? {
        assistantRun: resolved.assistantRun, agentRunStatus: resolved.agentRunStatus, interrupted: true,
      } : {}),
      approval: resolved.approval,
      approvalResult: resolved.approvalResult,
      resolvedApprovalId: resolved.resolvedApprovalId,
      ...(resolved.resolvedApprovalIds ? { resolvedApprovalIds: resolved.resolvedApprovalIds } : {}),
      filesystemUndos: resolved.filesystemUndos,
      mcpTools: resolved.mcpTools,
      verificationGap: resolved.verificationGap,
      remoteDelivery: resolved.remoteDelivery,
      ...(resolved.commandSteps ? { commandSteps: mergeCommandSteps(item.commandSteps, resolved.commandSteps) } : {}),
      ...(resolved.files ? {
        files: [...new Map([...(item.files || []), ...resolved.files].map((file) => [file.id, file])).values()],
      } : {}),
    };
  });
}

/** Serialize mutations for one conversation without blocking other conversations. */
export function queueSessionMutation<T>(
  queues: Map<string, Promise<unknown>>,
  id: string,
  mutation: () => Promise<T> | T,
): Promise<T> {
  const previous = queues.get(id) || Promise.resolve();
  const operation = previous.catch(() => undefined).then(mutation);
  queues.set(id, operation);
  return operation.finally(() => {
    if (queues.get(id) === operation) queues.delete(id);
  });
}
