import { normalizeAgentQueuedTurns } from '@/lib/agent/turn-queue';
import type {
  ChatHistoryMessage,
  ChatMessageVersion,
  ChatSession,
  GalleryItem,
} from '../client-history';

type ConversationVersionFields = {
  task?: string;
  durationSeconds?: number;
};

type ConversationMessage = Omit<ChatHistoryMessage, 'versions'> & {
  pending?: boolean;
  pendingSince?: number;
  activity?: unknown;
  retrying?: boolean;
  task?: string;
  durationSeconds?: number;
  versions?: Array<ChatMessageVersion & ConversationVersionFields>;
};

type ConversationVersion = ChatMessageVersion & ConversationVersionFields;

/** Missing legacy preference means this conversation uses automatic routing. */
export function normalizeAgentModelId(value: unknown): string {
  return typeof value === 'string' && value.trim() ? value.trim() : 'auto';
}

/** Restore the agent-owned image source marker used by the conversation UI. */
export function normalizeAssistantImageSources(
  inputMessages: readonly ConversationMessage[],
): ConversationMessage[] {
  return inputMessages.map((message) => message.role === 'assistant' && message.images?.length
    ? {
        ...message,
        images: message.images.map((item: GalleryItem) => item.source === 'agent'
          ? item
          : { ...item, source: 'agent' }),
      }
    : message);
}

function normalizeVersionImageSources(
  versions: ConversationVersion[],
): ConversationVersion[] {
  return versions.map((version) => version.images?.length
    ? {
        ...version,
        images: version.images.map((item) => item.source === 'agent'
          ? item
          : { ...item, source: 'agent' }),
      }
    : version);
}

/** Return stored versions, or the legacy single-version projection. */
export function messageVersionsFor(message: ConversationMessage): ConversationVersion[] {
  if (message.role !== 'assistant' || !message.versions?.length) {
    return [{
      id: `${message.id}-v1`,
      content: message.content,
      images: message.images,
      files: message.files,
      ...(message.progressSteps?.length ? { progressSteps: message.progressSteps } : {}),
      ...(message.commandSteps?.length ? { commandSteps: message.commandSteps } : {}),
      interrupted: message.interrupted,
      ...(message.remoteDelivery ? { remoteDelivery: message.remoteDelivery } : {}),
      ...(message.verificationGap ? { verificationGap: message.verificationGap } : {}),
      ...(message.needsInput !== undefined ? { needsInput: message.needsInput } : {}),
      ...(message.followUps?.length ? { followUps: message.followUps } : {}),
      webSearch: message.webSearch,
      webSearchDecision: message.webSearchDecision,
      task: message.task,
      durationSeconds: message.durationSeconds,
      createdAt: 0,
    }];
  }
  return message.versions;
}

/** Clamp the selected version to the versions that can actually be displayed. */
export function messageVersionIndex(message: ConversationMessage): number {
  const versions = messageVersionsFor(message);
  return Math.min(
    Math.max(0, message.activeVersion ?? versions.length - 1),
    versions.length - 1,
  );
}

/** Project one stored version onto the message while preserving message metadata. */
export function applyMessageVersion(
  message: ConversationMessage,
  versions: readonly ConversationVersion[],
  activeVersion: number,
  retrying = false,
): ConversationMessage {
  const version = versions[activeVersion];
  const hasVersionSearch = versions.some((entry) => entry.webSearch || entry.webSearchDecision);
  const { remoteDelivery: _oldDelivery, verificationGap: _oldGap, needsInput: _messageNeedsInput, followUps: _messageFollowUps, progressSteps: _oldProgressSteps, commandSteps: _oldCommandSteps, ...messageWithoutVersionFields } = message;
  return {
    ...messageWithoutVersionFields,
    content: version.content,
    images: version.images,
    files: version.files,
    ...(version.progressSteps?.length ? { progressSteps: version.progressSteps } : {}),
    ...(version.commandSteps?.length ? { commandSteps: version.commandSteps } : {}),
    interrupted: version.interrupted,
    ...(version.remoteDelivery ? { remoteDelivery: version.remoteDelivery } : {}),
    ...(version.verificationGap ? { verificationGap: version.verificationGap } : {}),
    ...(Object.prototype.hasOwnProperty.call(version, 'needsInput') ? { needsInput: version.needsInput } : {}),
    // Follow-up suggestions belong to the selected response version. A retry
    // creates a new version without the old suggestions until the new result
    // supplies them, so do not leak the previous version's buttons here.
    ...(Object.prototype.hasOwnProperty.call(version, 'followUps')
      ? { followUps: version.followUps }
      : {}),
    webSearch: hasVersionSearch ? version.webSearch : message.webSearch,
    webSearchDecision: hasVersionSearch ? version.webSearchDecision : message.webSearchDecision,
    task: version.task ?? message.task,
    durationSeconds: version.durationSeconds ?? message.durationSeconds,
    versions: [...versions],
    activeVersion,
    retrying,
  };
}

/** Normalize persisted conversation records without owning persistence or UI state. */
export function normalizeChatSession(
  session: ChatSession & { messages: ConversationMessage[] },
  fallbackProjectId: string,
): ChatSession & { messages: ConversationMessage[] } {
  const queuedTurns = normalizeAgentQueuedTurns(session.queuedTurns);
  const queuedIds = new Set(queuedTurns.map((turn) => turn.id));
  const messages = normalizeAssistantImageSources(session.messages).filter((message) =>
    !message.queued || !message.queueItemId || !queuedIds.has(message.queueItemId),
  ).map((message) => {
    // Managed runs remain pending while the client reconnects to their server run.
    if (message.role === 'assistant' && message.assistantRun?.runId && message.agentRunStatus?.state !== 'interrupted') {
      return { ...message, pending: true, pendingSince: message.assistantRun.pendingSince, activity: { stage: 'answering', message: '正在连接原助手任务…' } };
    }
    // Pending messages are transient UI state. If one was persisted by an
    // older build or restored after a crash, make it explicitly interrupted.
    if (message.pending) {
      const {
        pending: _pending,
        activity: _activity,
        pendingSince: _pendingSince,
        ...rest
      } = message;
      return {
        ...rest,
        content: String(rest.content || '').trim() || '本轮回答在页面刷新或重启后中断。',
        interrupted: true,
      };
    }
    if (message.role !== 'assistant' || !message.versions?.length) return message;
    const versions = normalizeVersionImageSources(message.versions);
    const activeVersion = Math.min(
      Math.max(0, message.activeVersion ?? versions.length - 1),
      versions.length - 1,
    );
    return applyMessageVersion({ ...message, versions }, versions, activeVersion);
  });
  const projectId = typeof session.projectId === 'string' && session.projectId.trim()
    ? session.projectId.trim()
    : fallbackProjectId;
  return { ...session, projectId, messages, queuedTurns };
}
