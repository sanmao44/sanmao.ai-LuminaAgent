export type AgentTerminalPollFailureAction = 'session-expired' | 'retry' | 'stop';

export function classifyAgentTerminalPollFailure(status: number): AgentTerminalPollFailureAction {
  if (status === 404) return 'session-expired';
  if (status === 0 || status === 429 || status >= 500) return 'retry';
  return 'stop';
}
