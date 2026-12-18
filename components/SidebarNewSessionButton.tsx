import type { ComponentType } from 'react';
import type { AgentInteractionMode } from '@/packages/contracts/planning';

type IconProps = { name: string; size?: number };

type SidebarNewSessionButtonProps = {
  sidebarOpen: boolean;
  mode: AgentInteractionMode;
  Icon: ComponentType<IconProps>;
  onStartAuto: () => void;
  onStartConversation: () => void;
  onStartPlan: () => void;
  onStartWork: () => void;
};

function labelForMode(mode: AgentInteractionMode) {
  if (mode === 'work') return '新工作任务';
  if (mode === 'conversation') return '新对话';
  if (mode === 'plan') return '新计划';
  return '新会话';
}

/** Makes the sidebar's new-session actions match the two Agent modes. */
export default function SidebarNewSessionButton({ sidebarOpen, mode, Icon, onStartAuto, onStartConversation, onStartPlan, onStartWork }: SidebarNewSessionButtonProps) {
  if (!sidebarOpen) {
    const label = labelForMode(mode);
    return (
      <button type="button" className="new-chat" aria-label={label} data-tooltip={label} onClick={mode === 'work' ? onStartWork : mode === 'plan' ? onStartPlan : mode === 'conversation' ? onStartConversation : onStartAuto}>
        <Icon name="plus" size={17} />
        <span>{label}</span>
      </button>
    );
  }

  return (
    <div className="new-chat-actions" role="group" aria-label="新建会话">
      <button type="button" className={`new-chat new-chat-conversation ${mode === 'conversation' ? 'active' : ''}`} aria-label="新对话" data-tooltip="新对话" onClick={onStartConversation}>
        <Icon name="plus" size={16} />
        <span>新对话</span>
      </button>
      <button type="button" className={`new-chat new-chat-plan ${mode === 'plan' ? 'active' : ''}`} aria-label="新计划" data-tooltip="新计划" onClick={onStartPlan}>
        <Icon name="list" size={16} />
        <span>新计划</span>
      </button>
      <button type="button" className={`new-chat new-chat-work ${mode === 'work' ? 'active' : ''}`} aria-label="新工作任务" data-tooltip="新工作任务" onClick={onStartWork}>
        <Icon name="agent" size={16} />
        <span>新工作任务</span>
      </button>
    </div>
  );
}
