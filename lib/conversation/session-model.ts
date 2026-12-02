import type { ChatSession } from '../client-history';
import type { ConversationRepository } from '../repositories/types';
import { normalizeAgentModelId } from './session-normalization';

/** Message writes must never promote an effective routing fallback into a preference. */
export function agentModelIdForSessionWrite(persisted: ChatSession | null, initialModelId: string): string {
  return normalizeAgentModelId(persisted ? persisted.agentModelId : initialModelId);
}

/** Run inside the existing per-session write queue; preserve all unrelated fields. */
export async function saveSessionAgentModel(
  repository: Pick<ConversationRepository, 'get' | 'save'>,
  id: string,
  modelId: string,
  now = Date.now(),
): Promise<ChatSession | null> {
  const current = await repository.get(id);
  if (!current) return null;
  const selected = normalizeAgentModelId(modelId);
  if (current.agentModelId === selected) return current;
  const next = { ...current, agentModelId: selected, updatedAt: Math.max(now, current.updatedAt) };
  await repository.save(next);
  return next;
}
