'use client';

import { useEffect, useRef, type ComponentType, type KeyboardEvent, type ReactNode } from 'react';

type Props = {
  Icon: ComponentType<{ name: string; size?: number }>;
  active?: boolean;
  children: ReactNode;
};

/** Keeps infrequently changed Agent options available without crowding the composer. */
export default function AgentComposerMoreMenu({ Icon, active = false, children }: Props) {
  const detailsRef = useRef<HTMLDetailsElement>(null);

  useEffect(() => {
    const closeOnOutsidePointer = (event: PointerEvent) => {
      const details = detailsRef.current;
      const target = event.target;
      if (!details?.open || !(target instanceof Node) || details.contains(target)) return;
      if (target instanceof Element && target.closest(
        '.model-picker-panel, .model-picker-dialog-backdrop, .select-menu-popover, .agent-web-mode-menu, .agent-skill-menu',
      )) return;
      details.open = false;
    };
    document.addEventListener('pointerdown', closeOnOutsidePointer, true);
    return () => document.removeEventListener('pointerdown', closeOnOutsidePointer, true);
  }, []);

  const closeOnEscape = (event: KeyboardEvent<HTMLDetailsElement>) => {
    if (event.key !== 'Escape') return;
    event.preventDefault();
    event.stopPropagation();
    if (!detailsRef.current) return;
    detailsRef.current.open = false;
    detailsRef.current.querySelector('summary')?.focus();
  };

  return (
    <details ref={detailsRef} className={`agent-composer-more-settings${active ? ' has-active-setting' : ''}`} onKeyDown={closeOnEscape}>
      <summary title="创作模型、联网、技能与推理强度" aria-label="本轮设置">
        <Icon name="settings" size={15} />
        <span>设置</span>
        {active && <i aria-hidden="true" />}
      </summary>
      <div className="agent-composer-settings-panel" role="group" aria-label="本轮可选设置">
        {children}
      </div>
    </details>
  );
}