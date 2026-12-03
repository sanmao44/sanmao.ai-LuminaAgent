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
  const transitioning = busy && (state === 'pausing' || state === 'cancelling');
  const controlRun = busy && (disabled || transitioning);
  const [label, icon, action] = !controlRun ? [busy ? '排队发送' : '发送', 'send', onSend] as const
    : state === 'pausing' ? ['正在暂停', 'stop', onPause] as const
    : state === 'cancelling' ? ['正在停止', 'stop', onStop] as const
    : state === 'paused' ? ['继续任务', 'play', onResume] as const
    : state === 'running' ? ['暂停当前任务', 'stop', onPause] as const
    : ['停止当前回答', 'stop', onStop] as const;

  return (
    <button type="button" className={`send-button${icon === 'stop' ? ' stop-button' : ''}`}
      disabled={transitioning || (!busy && disabled)} onClick={action} title={controlRun ? label : title} aria-label={label}>
      <Icon name={icon} size={18} />
    </button>
  );
}
