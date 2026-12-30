import { validConversationMemory } from '@/lib/agent-memory';
import { normalizeChatSession } from '@/lib/conversation/session-normalization';
import type { ChatSession } from '@/lib/repositories/conversation-repository';
import type { AgentQueuedTurn } from '@/packages/contracts/agent-queue';

type LocalHistory = {
  sessions: readonly ChatSession[];
  activeId: string | null;
  busyIds: ReadonlySet<string>;
  queues: ReadonlyMap<string, AgentQueuedTurn[]>;
  memories: ReadonlyMap<string, ChatSession['memory']>;
};

/** A view of committed history, not a save or a second run-recovery path. */
export function projectWorkspaceHistory(raw: readonly ChatSession[], projectId: string, local?: LocalHistory) {
  const sessions = raw.filter(row => !local?.busyIds.has(row.id)).map(row => normalizeChatSession(row, projectId));
  const memories = new Map(sessions.map(row => [row.id, validConversationMemory(row.memory, row.messages)]));
  const queues = new Map<string, AgentQueuedTurn[]>();
  for (const row of sessions) if (row.queuedTurns?.length) queues.set(row.id, row.queuedTurns);

  // A stream, queued send or save in this tab can be newer than the last persisted row.
  if (local) {
    for (const row of local.sessions) if (local.busyIds.has(row.id)) sessions.push(row);
    for (const id of local.busyIds) {
      if (local.memories.has(id)) memories.set(id, local.memories.get(id));
      const queue = local.queues.get(id);
      if (queue?.length) queues.set(id, queue);
    }
  }
  sessions.sort((a, b) => b.updatedAt - a.updatedAt);
  const counts = Object.fromEntries([...queues].map(([id, queue]) => [id, queue.length]));
  // Never switch the recipient of a draft just because another conversation moved to the top.
  const activeId = local?.activeId;
  const active = activeId && !local.busyIds.has(activeId) ? sessions.find(row => row.id === activeId) : undefined;
  const removed = Boolean(activeId && !active && !local.busyIds.has(activeId) && local.sessions.some(row => row.id === activeId));
  return { sessions, memories, queues, counts, active, removed };
}
