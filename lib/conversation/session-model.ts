import type { ChatSession } from '../client-history';
import type { ConversationRepository } from '../repositories/types';
import { isAgentReasoningEffort, type AgentReasoningEffort } from '@/packages/contracts/agent-reasoning';
import { normalizeAgentModelId } from './session-normalization';

/** Message writes must never promote an effective routing fallback into a preference. */
export function agentModelIdForSessionWrite(persisted: ChatSession | null, initialModelId: string): string {
  return normalizeAgentModelId(persisted ? persisted.agentModelId : initialModelId);
}

export function reasoningEffortForSessionWrite(persisted: ChatSession | null, initial: unknown): AgentReasoningEffort | undefined {
  const effort = persisted ? persisted.reasoningEffort : initial;
  return isAgentReasoningEffort(effort) && effort !== 'auto' ? effort : undefined;
}

/** Run inside the existing per-session write queue; preserve all unrelated fields. */
export async function saveSessionAgentModel(
  repository: Pick<ConversationRepository, 'get' | 'save'>,
  id: string,
  modelId: string,
  options: { now?: number; reasoningEffort?: AgentReasoningEffort } = {},
): Promise<ChatSession | null> {
  const current = await repository.get(id);
  if (!current) return null;
  const selected = normalizeAgentModelId(modelId);
  const reasoningEffort = selected === 'auto' ? undefined : reasoningEffortForSessionWrite(null, options.reasoningEffort);
  if (current.agentModelId === selected && current.reasoningEffort === reasoningEffort) return current;
  const { reasoningEffort: _previousEffort, ...session } = current;
  const next = { ...session, agentModelId: selected, ...(reasoningEffort ? { reasoningEffort } : {}), updatedAt: Math.max(options.now ?? Date.now(), current.updatedAt) };
  await repository.save(next);
  return next;
}
