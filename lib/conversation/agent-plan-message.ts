import type { AgentAssistantRunInputRequest, AgentAssistantRunStatus } from '@/packages/contracts/agent';

type AgentPlanMessage = {
  role?: string;
  assistantRun?: { runId?: string } | null;
  agentRunStatus?: AgentAssistantRunStatus | null;
};

/** Resolve the user-confirmable plan attached to one assistant message. */
export function agentPlanMessageState(
  message: AgentPlanMessage,
  activeStatus?: AgentAssistantRunStatus | null,
): { runId: string; request: AgentAssistantRunInputRequest } | undefined {
  if (message.role !== 'assistant') return undefined;
  const runId = message.assistantRun?.runId || message.agentRunStatus?.runId;
  if (!runId) return undefined;
  const status = activeStatus?.runId === runId ? activeStatus : message.agentRunStatus;
  const request = status?.state === 'waiting_for_input' ? status.inputRequest : undefined;
  return request?.planProposal ? { runId, request } : undefined;
}
