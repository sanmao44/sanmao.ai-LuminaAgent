import type { ChatSession } from '../client-history';
import type { ConversationRepository } from '../repositories/types';
import { isAgentProjectDirectory } from '@/packages/contracts/project-command';

export function agentProjectForSessionWrite(persisted: ChatSession | null, initial: string | null = null) {
  return persisted ? isAgentProjectDirectory(persisted.projectDirectory) ? persisted.projectDirectory : null : initial;
}

/** Use the same per-session mutation queue as message, model and queue writes. */
export async function saveSessionAgentProject(
  repository: Pick<ConversationRepository, 'get' | 'save'>,
  id: string,
  directory: string | null,
): Promise<ChatSession | null> {
  if (directory !== null && !isAgentProjectDirectory(directory)) throw new Error('项目路径无效。');
  const current = await repository.get(id);
  if (!current || (current.projectDirectory ?? null) === directory) return current;
  const next = { ...current, projectDirectory: directory, updatedAt: Math.max(Date.now(), current.updatedAt) };
  await repository.save(next);
  return next;
}
