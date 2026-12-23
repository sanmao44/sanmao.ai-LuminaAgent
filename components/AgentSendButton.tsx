import type { ComponentType } from 'react';
import type { AgentAssistantRunStatus } from '@/packages/contracts/agent';

type AgentSendButtonProps = {
  busy: boolean;
  disabled: boolean;
  title: string;
  state?: AgentAssistantRunStatus['state'];
  Icon: ComponentType<{ name: string; size?: number }>;
  onSend: () => void;
  onStop: () => void;
  onPause: () => void;
  onResume: () => void;
};

export default function AgentSendButton({ busy, disabled, title, state, Icon, onSend, onStop, onPause, onResume }: AgentSendButtonProps) {
  const [label, icon, action] = !busy ? ['发送', 'send', onSend] as const
    : state === 'pausing' ? ['正在暂停', 'pause', null] as const
    : state === 'cancelling' ? ['正在停止', 'stop', null] as const
    : state === 'paused' ? ['继续任务', 'play', onResume] as const
    : !disabled ? ['排队发送', 'send', onSend] as const
    : state === 'running' ? ['暂停当前任务', 'pause', onPause] as const
    : state === 'waiting_for_input' ? ['停止等待中的任务', 'stop', onStop] as const
    : ['正在连接任务', 'pause', null] as const;

  return (
    <button type="button" className={`send-button${icon === 'stop' ? ' stop-button' : ''}`}
      disabled={!action || (!busy && disabled)} onClick={action ?? undefined} title={icon === 'send' ? title : label} aria-label={label}>
      <Icon name={icon} size={18} />
    </button>
  );
}
