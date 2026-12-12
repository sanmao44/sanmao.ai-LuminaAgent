import type { ChatHistoryMessage } from '../client-history';

export type AgentRunGuidanceHistoryInput = {
  id: string;
  runId: string;
  queueItemId: string;
  content: string;
  projectDirectory?: string | null;
  assistantMessageId?: string;
};

/** Allow distinct guidance messages to reach one active run concurrently, while suppressing duplicate submits. */
export function createAgentGuidanceSubmissionTracker() {
  const inFlight = new Map<string, Set<string>>();
  return {
    begin(sessionId: string, itemId: string): boolean {
      const sessionItems = inFlight.get(sessionId) || new Set<string>();
      if (sessionItems.has(itemId)) return false;
      sessionItems.add(itemId);
      inFlight.set(sessionId, sessionItems);
      return true;
    },
    finish(sessionId: string, itemId: string): void {
      const sessionItems = inFlight.get(sessionId);
      if (!sessionItems) return;
      sessionItems.delete(itemId);
      if (!sessionItems.size) inFlight.delete(sessionId);
    },
    hasSession(sessionId: string): boolean {
      return Boolean(inFlight.get(sessionId)?.size);
    },
  };
}

/** Keep accepted live guidance in the transcript, immediately before its pending assistant reply. */
export function appendAgentRunGuidanceMessage(
  messages: readonly ChatHistoryMessage[],
  guidance: AgentRunGuidanceHistoryInput,
): ChatHistoryMessage[] {
  if (messages.some((message) => message.agentGuidance?.runId === guidance.runId
    && message.agentGuidance.queueItemId === guidance.queueItemId)) {
    return [...messages];
  }

  const pendingAssistantIndex = messages.findIndex((message) => message.role === 'assistant'
    && (message.id === guidance.assistantMessageId || message.assistantRun?.runId === guidance.runId));
  const message: ChatHistoryMessage = {
    id: guidance.id,
    role: 'user',
    content: guidance.content,
    ...(guidance.projectDirectory !== undefined ? { projectDirectory: guidance.projectDirectory } : {}),
    agentGuidance: {
      runId: guidance.runId,
      queueItemId: guidance.queueItemId,
      ...(guidance.assistantMessageId ? { assistantMessageId: guidance.assistantMessageId } : {}),
    },
  };
  const insertionIndex = pendingAssistantIndex < 0 ? messages.length : pendingAssistantIndex;
  return [
    ...messages.slice(0, insertionIndex),
    message,
    ...messages.slice(insertionIndex),
  ];
}

/** Preserve accepted guidance when the active request replaces its local pending-message snapshot. */
export function mergeAgentRunGuidanceMessages(
  messages: readonly ChatHistoryMessage[],
  liveMessages: readonly ChatHistoryMessage[],
  runId: string,
): ChatHistoryMessage[] {
  const knownIds = new Set(messages.map((message) => message.id));
  const knownGuidance = new Set(messages.flatMap((message) => message.agentGuidance?.runId === runId
    ? [`${runId}\u0000${message.agentGuidance.queueItemId}`]
    : []));
  const guidance = liveMessages.filter((message) => message.role === 'user'
    && message.agentGuidance?.runId === runId
    && !knownIds.has(message.id)
    && !knownGuidance.has(`${runId}\u0000${message.agentGuidance.queueItemId}`));
  if (!guidance.length) return [...messages];

  const assistantMessageId = guidance.find((message) => message.agentGuidance?.assistantMessageId)
    ?.agentGuidance?.assistantMessageId;
  const assistantIndex = assistantMessageId
    ? messages.findIndex((message) => message.id === assistantMessageId)
    : -1;
  const insertionIndex = assistantIndex < 0 ? messages.length : assistantIndex;
  return [
    ...messages.slice(0, insertionIndex),
    ...guidance,
    ...messages.slice(insertionIndex),
  ];
}


/** Merge accepted live guidance onto whichever transcript has the newest run outcome. */
export function mergeAcceptedAgentRunGuidanceHistory(
  latestMessages: readonly ChatHistoryMessage[],
  persistedMessages: readonly ChatHistoryMessage[],
  guidance: AgentRunGuidanceHistoryInput,
): ChatHistoryMessage[] {
  const findAssistant = (messages: readonly ChatHistoryMessage[]) => messages.find((message) =>
    message.role === 'assistant' && message.id === guidance.assistantMessageId,
  );
  const latestAssistant = findAssistant(latestMessages);
  const persistedAssistant = findAssistant(persistedMessages);
  const hasTerminalOutcome = (message: ChatHistoryMessage | undefined) => Boolean(message
    && !message.assistantRun?.runId);
  const baseMessages = hasTerminalOutcome(persistedAssistant)
    ? persistedMessages
    : hasTerminalOutcome(latestAssistant)
      ? latestMessages
      : latestMessages.length ? latestMessages : persistedMessages;
  const withLiveGuidance = mergeAgentRunGuidanceMessages(baseMessages, latestMessages, guidance.runId);
  return appendAgentRunGuidanceMessage(withLiveGuidance, guidance);
}
