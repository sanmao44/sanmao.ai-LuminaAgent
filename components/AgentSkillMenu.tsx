'use client';

import WorkspaceIcon from '@/components/WorkspaceIcon';
import { useEffect, useMemo, useRef, type KeyboardEvent as ReactKeyboardEvent } from 'react';
import { filterSkills, type SkillPickerEntry } from '@/lib/skill-picker';

type AgentSkillMenuProps = {
  id: string;
  open: boolean;
  skills: readonly SkillPickerEntry[];
  query: string;
  activeIndex: number;
  focusActiveOption?: boolean;
  onActiveIndexChange: (index: number) => void;
  onSelect: (skill: SkillPickerEntry) => void;
  onClose: () => void;
  onRestoreFocus?: () => void;
  emptyHint?: string;
  ignorePointerSelector?: string;
};

export default function AgentSkillMenu({ id, open, skills, query, activeIndex, focusActiveOption = false, onActiveIndexChange, onSelect, onClose, onRestoreFocus, emptyHint, ignorePointerSelector = '.agent-composer-wrap, .canvas-agent-dock-composer' }: AgentSkillMenuProps) {
  const rootRef = useRef<HTMLDivElement | null>(null);
  const visible = useMemo(() => filterSkills(skills, query), [skills, query]);

  useEffect(() => {
    if (!open) return;
    const handlePointerDown = (event: PointerEvent) => {
      const target = event.target;
      // 点击输入区内部（按钮、输入框）不关闭，避免和「技能」按钮的开关互相打架。
      if (target instanceof Element && ignorePointerSelector && target.closest(ignorePointerSelector)) return;
      onClose();
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        onClose();
        if (focusActiveOption) onRestoreFocus?.();
      }
    };
    document.addEventListener('pointerdown', handlePointerDown, true);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown, true);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [open, onClose, onRestoreFocus, focusActiveOption, ignorePointerSelector]);

  useEffect(() => {
    if (!open || !focusActiveOption || !visible.length) return;
    rootRef.current?.querySelectorAll<HTMLButtonElement>('[role="option"]')[activeIndex]?.focus({ preventScroll: true });
  }, [open, focusActiveOption, visible.length]);

  const handleKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      if (!visible.length) return;
      const next = (activeIndex + (event.key === 'ArrowDown' ? 1 : -1) + visible.length) % visible.length;
      onActiveIndexChange(next);
      rootRef.current?.querySelectorAll<HTMLButtonElement>('[role="option"]')[next]?.focus();
      return;
    }
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      onClose();
      if (focusActiveOption) onRestoreFocus?.();
    }
  };

  /* 技能多时列表会滚动：键盘上下切换后让当前项始终留在视野里。 */
  useEffect(() => {
    if (!open) return;
    const options = rootRef.current?.querySelectorAll<HTMLElement>('[role="option"]');
    options?.[Math.min(Math.max(activeIndex, 0), options.length - 1)]?.scrollIntoView({ block: 'nearest' });
  }, [open, activeIndex, visible.length]);

  if (!open) return null;

  return (
    <div id={id} ref={rootRef} onKeyDown={handleKeyDown} className="reference-mention-menu agent-mention-menu agent-skill-menu" role="listbox" aria-label="选择技能">
      <div className="reference-mention-title">{query ? `技能 · 匹配「${query}」` : '技能 · 点一下指定本轮使用'}</div>
      {visible.length ? visible.map((skill, index) => (
        <button
          type="button"
          role="option"
          key={skill.id}
          aria-selected={index === activeIndex}
          className={index === activeIndex ? 'active' : ''}
          onMouseDown={(event) => event.preventDefault()}
          onMouseEnter={() => onActiveIndexChange(index)}
          onClick={() => onSelect(skill)}
        >
          <span className="agent-skill-menu-mark" aria-hidden="true"><WorkspaceIcon name={skill.selectionKind === 'plugin' ? 'plugin' : 'skill'} size={15} /></span>
          <span className="agent-skill-menu-copy">
            <span className="agent-skill-menu-head">
              <strong>{skill.name}</strong>
              {skill.selectionKind === 'plugin'
                ? <em className="agent-skill-menu-count">{skill.pluginSkillCount || 0} 项技能</em>
                : Number(skill.useCount) > 0 && <em className="agent-skill-menu-count">用过 {skill.useCount} 次</em>}
            </span>
            <small>{skill.description || '（无简介）'}</small>
          </span>
        </button>
      )) : (
        <p className="agent-skill-menu-empty">
          {skills.length ? `没有匹配「${query}」的技能` : emptyHint || '还没有启用中的技能。点聊天区左上角的「技能」按钮可以安装或启用。'}
        </p>
      )}
      <p className="agent-skill-menu-tip">助手平时会自己挑技能，这里用来精确指定；输入 / 也能随时呼出。</p>
    </div>
  );
}
