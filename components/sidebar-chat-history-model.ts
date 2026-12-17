import type { AgentInteractionMode } from '@/packages/contracts/planning';

export type SidebarChatHistoryModeFilter = 'all' | AgentInteractionMode;

export type ChatHistoryModeMessage = {
  role?: string;
  interactionMode?: AgentInteractionMode;
};

function isAgentInteractionMode(value: unknown): value is AgentInteractionMode {
  return value === 'auto' || value === 'conversation' || value === 'work';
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
