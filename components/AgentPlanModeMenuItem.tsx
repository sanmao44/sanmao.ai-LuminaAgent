import type { ComponentType } from 'react';
import type { AgentInteractionMode } from '@/packages/contracts/planning';

type Props = {
  Icon: ComponentType<{ name: string; size?: number }>;
  mode: AgentInteractionMode;
  disabled?: boolean;
  onChange: (mode: AgentInteractionMode) => void;
};

/** Planning stays in the current conversation and is selected from the composer plus menu. */
export default function AgentPlanModeMenuItem({ Icon, mode, disabled = false, onChange }: Props) {
  const active = mode === 'plan';
  return (
    <button
      type="button"
      className={`agent-composer-add-action agent-composer-plan-button${active ? ' active' : ''}`}
      data-agent-settings-dismiss="true"
      aria-pressed={active}
      disabled={disabled}
      title={active ? '退出计划模式并恢复自动判断' : '先持续澄清需求，再生成可确认的执行计划'}
      onClick={() => onChange(active ? 'auto' : 'plan')}
    >
      <Icon name="list" size={15} />
      <span>计划模式</span>
      <small>{active ? '已开启' : '先规划'}</small>
    </button>
  );
}
