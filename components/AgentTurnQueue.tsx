import { useState } from 'react';
import type { AgentQueuedTurn } from '@/packages/contracts/agent-queue';

export default function AgentTurnQueue({ turns, busy, unavailable, onSend }: {
  turns: readonly AgentQueuedTurn[];
  busy: boolean;
  unavailable: (turn: AgentQueuedTurn) => string | undefined;
  onSend: (id: string) => Promise<void>;
}) {
  const [sending, setSending] = useState<string | null>(null);
  if (!turns.length) return null;
  return (
    <section className="agent-turn-queue" aria-label="排队任务">
      <div className="agent-turn-queue-label">排队任务 <span>{turns.length}</span></div>
      <ol>
        {turns.map((turn) => {
          const reason = unavailable(turn);
          const action = busy ? '引导' : '立即发送';
          return <li key={turn.id}>
            <span className="agent-turn-queue-text">{turn.content}</span>
            <button type="button" disabled={Boolean(reason || sending)} title={reason || action}
              onClick={async () => {
                setSending(turn.id);
                try { await onSend(turn.id); } finally { setSending(null); }
              }}>{sending === turn.id ? '提交中…' : action}</button>
          </li>;
        })}
      </ol>
    </section>
  );
}
