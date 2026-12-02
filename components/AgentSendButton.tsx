import type { ComponentType } from 'react';

type AgentSendButtonProps = {
  busy: boolean;
  disabled: boolean;
  title: string;
  Icon: ComponentType<{ name: string; size?: number }>;
  onSend: () => void;
  onStop: () => void;
};

/** Keep sending available while the current run has its own stop control. */
export default function AgentSendButton({ busy, disabled, title, Icon, onSend, onStop }: AgentSendButtonProps) {
  if (busy) {
    return (
      <div className="agent-send-actions" role="group" aria-label={busy ? "停止当前回答" : "发送"}>
        <button
          type="button"
          className="send-button queue-button"
          disabled={disabled}
          onClick={onSend}
          title={title}
          aria-label="排队发送"
        >
          <Icon name="send" size={18} />
        </button>
        <button
          type="button"
          className={`send-button ${busy ? 'stop-button' : ''}`}
          onClick={onStop}
          title="停止当前回答"
          aria-label="停止当前回答"
        >
          <Icon name="stop" size={18} />
        </button>
      </div>
    );
  }
  return (
    <button
      type="button"
      className="send-button"
      disabled={disabled}
      onClick={onSend}
      title={title}
      aria-label="发送"
    >
      <Icon name="send" size={18} />
    </button>
  );
}
