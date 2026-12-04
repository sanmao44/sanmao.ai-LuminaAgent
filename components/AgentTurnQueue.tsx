import { useState, type ComponentType } from 'react';
import type { AgentQueuedTurn } from '@/packages/contracts/agent-queue';
import type { AgentQueueEdit } from '@/lib/agent/turn-queue';

export default function AgentTurnQueue({ turns, busy, unavailable, onSend, onEdit, Icon }: {
  turns: readonly AgentQueuedTurn[];
  busy: boolean;
  unavailable: (turn: AgentQueuedTurn) => string | undefined;
  onSend: (id: string) => Promise<void>;
  onEdit: (id: string, action: AgentQueueEdit) => Promise<boolean>;
  Icon: ComponentType<{ name: string; size?: number }>;
}) {
  const [sending, setSending] = useState<string | null>(null);
  const [menu, setMenu] = useState<string | null>(null);
  const [draft, setDraft] = useState<{ id: string; content: string } | null>(null);
  if (!turns.length) return null;
  async function run(id: string, action?: AgentQueueEdit) {
    setSending(id);
    try {
      if (!action) await onSend(id);
      else if (await onEdit(id, action)) { setMenu(null); setDraft(null); }
    } finally { setSending(null); }
  }
  return (
    <section className="agent-turn-queue" aria-label="排队任务">
      <div className="agent-turn-queue-label">排队任务 <span>{turns.length}</span></div>
      <ol>
        {turns.map((turn, index) => {
          const reason = unavailable(turn);
          const action = busy ? '引导' : '立即发送';
          return <li key={turn.id} onKeyDown={(event) => { if (event.key === 'Escape') { setDraft(null); setMenu(null); } }}>
            <div className="agent-turn-queue-row">
              <span className="agent-turn-queue-text" title={turn.content}>{turn.content}</span>
              <button type="button" disabled={Boolean(reason || sending || draft)} title={reason || action}
                onClick={() => void run(turn.id)}>{sending === turn.id ? '处理中…' : action}</button>
              <button type="button" disabled={Boolean(sending)} title="移除排队消息" aria-label="移除排队消息"
                onClick={() => void run(turn.id, { kind: 'remove' })}><Icon name="trash" size={15} /></button>
              <button type="button" disabled={Boolean(sending)} title="更多排队操作" aria-label="更多排队操作" aria-expanded={menu === turn.id}
                onClick={() => { setDraft(null); setMenu(menu === turn.id ? null : turn.id); }}><Icon name="more" size={15} /></button>
            </div>
            {menu === turn.id && (draft?.id === turn.id ? <div className="agent-turn-queue-edit">
              <textarea aria-label="编辑排队消息" autoFocus value={draft.content} maxLength={120_000} onChange={(event) => setDraft({ id: turn.id, content: event.target.value })} />
              <div className="agent-turn-queue-actions">
                <button type="button" onClick={() => setDraft(null)}>取消</button>
                <button type="button" disabled={Boolean(sending || !draft.content.trim())}
                  onClick={() => void run(turn.id, { kind: 'edit', content: draft.content })}>保存修改</button>
              </div>
            </div> : <div className="agent-turn-queue-actions">
              <button type="button" disabled={Boolean(sending)} onClick={() => setDraft({ id: turn.id, content: turn.content })}>编辑</button>
              {index > 0 ? <button type="button" disabled={Boolean(sending)} onClick={() => void run(turn.id, { kind: 'prioritize' })}>移到最前</button> : null}
            </div>)}
          </li>;
        })}
      </ol>
    </section>
  );
}
