'use client';

import { createPortal } from 'react-dom';
import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type ComponentType,
  type ReactNode,
} from 'react';

type Props = {
  Icon: ComponentType<{ name: string; size?: number }>;
  active?: boolean;
  children: ReactNode;
  variant?: 'settings' | 'add';
};

type SettingsPosition = { left: number; bottom: number; maxHeight: number };

type SettingsGeometry = {
  anchorLeft: number;
  composerTop: number;
  viewportWidth: number;
  viewportHeight: number;
  panelWidth?: number;
};

export function calculateAgentComposerSettingsPosition({
  anchorLeft,
  composerTop,
  viewportWidth,
  viewportHeight,
  panelWidth: requestedPanelWidth = 340,
}: SettingsGeometry): SettingsPosition {
  const panelWidth = Math.min(requestedPanelWidth, Math.max(180, viewportWidth - 24));
  return {
    left: Math.max(12, Math.min(anchorLeft, viewportWidth - panelWidth - 12)),
    bottom: Math.max(12, viewportHeight - composerTop + 10),
    maxHeight: Math.max(0, Math.min(360, composerTop - 22)),
  };
}

/** Keeps optional Agent preferences out of the typing/action row and above the composer. */
export default function AgentComposerMoreMenu({ Icon, active = false, children, variant = 'settings' }: Props) {
  const id = useId();
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [position, setPosition] = useState<SettingsPosition | null>(null);

  const close = useCallback(() => {
    setOpen(false);
    setPosition(null);
  }, []);

  useLayoutEffect(() => {
    if (!open) return;

    const updatePosition = () => {
      const anchor = triggerRef.current?.getBoundingClientRect();
      const composer = rootRef.current?.closest('.agent-composer')?.getBoundingClientRect();
      if (!anchor || !composer) return;
      setPosition(calculateAgentComposerSettingsPosition({
        anchorLeft: anchor.left,
        composerTop: composer.top,
        viewportWidth: document.documentElement.clientWidth || window.innerWidth,
        viewportHeight: window.innerHeight,
        panelWidth: variant === 'add' ? 224 : 340,
      }));
    };

    updatePosition();
    const composer = rootRef.current?.closest('.agent-composer');
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(updatePosition);
    if (composer) observer?.observe(composer);
    if (triggerRef.current) observer?.observe(triggerRef.current);
    window.addEventListener('resize', updatePosition);
    window.addEventListener('scroll', updatePosition, true);
    window.visualViewport?.addEventListener('resize', updatePosition);
    window.visualViewport?.addEventListener('scroll', updatePosition);

    return () => {
      observer?.disconnect();
      window.removeEventListener('resize', updatePosition);
      window.removeEventListener('scroll', updatePosition, true);
      window.visualViewport?.removeEventListener('resize', updatePosition);
      window.visualViewport?.removeEventListener('scroll', updatePosition);
    };
  }, [open, variant]);

  useEffect(() => {
    if (!open) return;
    const closeOnOutsidePointer = (event: PointerEvent) => {
      const target = event.target;
      if (!(target instanceof Node) || rootRef.current?.contains(target) || panelRef.current?.contains(target)) return;
      if (target instanceof Element && target.closest(
        '.model-picker-panel, .model-picker-dialog-backdrop, .select-menu-popover, .agent-skill-menu',
      )) return;
      close();
    };
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();
      close();
      triggerRef.current?.focus();
    };
    document.addEventListener('pointerdown', closeOnOutsidePointer, true);
    document.addEventListener('keydown', closeOnEscape);
    return () => {
      document.removeEventListener('pointerdown', closeOnOutsidePointer, true);
      document.removeEventListener('keydown', closeOnEscape);
    };
  }, [open, close]);

  const closeAfterAction = (event: React.MouseEvent<HTMLDivElement>) => {
    if (event.target instanceof Element && event.target.closest('[data-agent-settings-dismiss]')) close();
  };

  const closeAfterFileSelection = (event: React.ChangeEvent<HTMLDivElement>) => {
    if (event.target instanceof Element && event.target.closest('[data-agent-settings-dismiss-on-change]')) close();
  };

  return (
    <div ref={rootRef} className="agent-composer-more-settings">
      <button
        ref={triggerRef}
        type="button"
        className={`agent-composer-more-settings-trigger agent-composer-more-settings-trigger--${variant}${open ? ' is-open' : ''}`}
        title={variant === 'add' ? '添加到本轮：图片、文件、项目终端或指定技能' : '更多设置：工作方式、执行权限、联网与推理强度'}
        aria-label={variant === 'add' ? '添加到本轮' : '更多设置'}
        aria-haspopup="true"
        aria-expanded={open}
        aria-controls={id}
        onClick={() => open ? close() : setOpen(true)}
      >
        <Icon name={variant === 'add' ? 'plus' : 'settings'} size={15} />
        {active && <i aria-hidden="true" />}
      </button>
      {open && position && typeof document !== 'undefined' && createPortal(
        <div
          ref={panelRef}
          id={id}
          className={`agent-composer-settings-panel${variant === 'add' ? ' agent-composer-settings-panel--add' : ''}`}
          role="group"
          aria-label={variant === 'add' ? 'Agent 添加操作' : 'Agent 可选设置'}
          style={{ left: position.left, bottom: position.bottom, maxHeight: position.maxHeight }}
          onClick={closeAfterAction}
          onChange={closeAfterFileSelection}
        >
          {children}
        </div>,
        document.body,
      )}
    </div>
  );
}
