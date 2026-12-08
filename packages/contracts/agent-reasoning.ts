import type { AgentAssistantRunInputSnapshot } from './agent';

/** Per-turn preference for the task model. Auto uses the adapter's default. */
export const AGENT_REASONING_EFFORTS = ['auto', 'low', 'high', 'max', 'enabled'] as const;
export type AgentReasoningEffort = typeof AGENT_REASONING_EFFORTS[number];
export type AgentExplicitReasoningEffort = Exclude<AgentReasoningEffort, 'auto'>;

export type AgentReasoningOptions = { reasoningEffort?: AgentReasoningEffort };
export type AgentReasoningModelCapability = { agentReasoningEfforts?: readonly AgentExplicitReasoningEffort[] };

/** Optional bounded field for otherwise resumable v1 snapshots. */
export type AgentAssistantRunReasoningSnapshot = AgentAssistantRunInputSnapshot & AgentReasoningOptions;

export function isAgentReasoningEffort(value: unknown): value is AgentReasoningEffort {
  return AGENT_REASONING_EFFORTS.some((level) => level === value);
}

export function reasoningEffortForModel(
  modelId: string,
  models: readonly (AgentReasoningModelCapability & { id: string })[],
  choice: unknown,
): AgentReasoningEffort {
  return modelId !== 'auto' && isAgentReasoningEffort(choice) && choice !== 'auto'
    && models.some((model) => model.id === modelId && model.agentReasoningEfforts?.includes(choice)) ? choice : 'auto';
}
