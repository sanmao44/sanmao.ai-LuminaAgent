import type { ComponentType } from 'react';
import type { AgentInteractionMode } from '@/packages/contracts/planning';

type IconProps = { name: string; size?: number };

type SidebarNewSessionButtonProps = {
  mode: AgentInteractionMode;
  Icon: ComponentType<IconProps>;
  onClick: () => void;
};

function labelForMode(mode: AgentInteractionMode) {
  if (mode === 'work') return '新工作会话';
  if (mode === 'conversation') return '新对话';
  return '新会话';
}

/** Makes the sidebar's new-session action match the mode used for its next turn. */
export default function SidebarNewSessionButton({ mode, Icon, onClick }: SidebarNewSessionButtonProps) {
  const label = labelForMode(mode);
  return (
    <button type="button" className="new-chat" aria-label={label} data-tooltip={label} onClick={onClick}>
      <Icon name="plus" size={17} />
      <span>{label}</span>
    </button>
  );
}