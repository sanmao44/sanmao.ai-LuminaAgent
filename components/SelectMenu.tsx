'use client';

import WorkspaceIcon from "@/components/WorkspaceIcon";
import { createPortal } from 'react-dom';
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { CANVAS_Z_INDEX } from '@/lib/canvas/layers';
import { CANVAS_NODE_EDITOR_OVERLAY_POSITION_EVENT } from '@/components/canvas/overlay-events';

export type SelectMenuOption<T extends string | number> = {
  value: T;
  label: ReactNode;
  icon?: ReactNode;
  description?: ReactNode;
  action?: ReactNode;
  disabled?: boolean;
  deletable?: boolean;
};

type Props<T extends string | number> = {
  value: T;
  options: SelectMenuOption<T>[];
  onChange: (value: T) => void;
  ariaLabel: string;
  triggerLabel?: ReactNode;
  className?: string;
  menuClassName?: string;
  menuWidth?: number;
  portalZIndex?: number;
  disabled?: boolean;
  onDelete?: (value: T) => void;
};

const useIsomorphicLayoutEffect = typeof window === 'undefined' ? useEffect : useLayoutEffect;

export default function SelectMenu<T extends string | number>({ value, options, onChange, ariaLabel, triggerLabel, className = '', menuClassName = '', menuWidth, portalZIndex = CANVAS_Z_INDEX.portalPopover, disabled = false, onDelete }: Props<T>) {
  const [open, setOpen] = useState(false);
  const [highlighted, setHighlighted] = useState(value);
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const menuId = useId();
  const highlightedIndex = open ? options.findIndex(option => option.value === highlighted) : -1;
  const revealHighlight = useRef(false);
  const [menuStyle, setMenuStyle] = useState<Record<string, string | number>>({
    position: 'fixed',
    visibility: 'hidden',
    left: 0,
    top: 0,
    right: 'auto',
    bottom: 'auto',
    width: 0,
  });
  const selected = options.find((option) => option.value === value) || options[0];
  const enabledOptions = useMemo(() => options.filter((option) => !option.disabled), [options]);

  useIsomorphicLayoutEffect(() => {
    if (!open) return;
    function positionMenu() {
      const rect = triggerRef.current?.getBoundingClientRect();
      if (!rect) return;
      const viewportPadding = 8;
      const gap = 8;
      const maxHeight = 310;
      const width = Math.min(
        Math.round(menuWidth ?? rect.width),
        Math.max(64, window.innerWidth - viewportPadding * 2),
      );
      const left = Math.max(
        viewportPadding,
        Math.min(Math.round(rect.left), window.innerWidth - width - viewportPadding),
      );
      const below = window.innerHeight - rect.bottom - gap - viewportPadding;
      const above = rect.top - gap - viewportPadding;
      const openAbove = above > below && below < maxHeight && below < (menuRef.current?.scrollHeight ?? maxHeight);
      const available = Math.max(64, Math.min(maxHeight, openAbove ? above : below));
      setMenuStyle({
        position: 'fixed',
        visibility: 'visible',
        left,
        right: 'auto',
        width,
        maxHeight: available,
        ...(openAbove ? { bottom: Math.round(window.innerHeight - rect.top + gap), top: 'auto' } : { top: Math.round(rect.bottom + gap), bottom: 'auto' }),
      });
    }
    let firstFrame = 0;
    let secondFrame = 0;
    positionMenu();
    firstFrame = window.requestAnimationFrame(() => {
      positionMenu();
      menuRef.current?.focus({ preventScroll: true });
      secondFrame = window.requestAnimationFrame(positionMenu);
    });
    const handlePointerDown = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node) && !menuRef.current?.contains(event.target as Node)) setOpen(false);
    };
    const handleKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key === 'Escape') {
        setOpen(false);
        triggerRef.current?.focus();
      }
    };
    document.addEventListener('pointerdown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    window.addEventListener('resize', positionMenu);
    window.addEventListener('scroll', positionMenu, true);
    window.addEventListener(CANVAS_NODE_EDITOR_OVERLAY_POSITION_EVENT, positionMenu);
    const resizeObserver = typeof ResizeObserver !== 'undefined'
      ? new ResizeObserver(positionMenu)
      : null;
    if (triggerRef.current) resizeObserver?.observe(triggerRef.current);
    return () => {
      window.cancelAnimationFrame(firstFrame);
      window.cancelAnimationFrame(secondFrame);
      resizeObserver?.disconnect();
      document.removeEventListener('pointerdown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('resize', positionMenu);
      window.removeEventListener('scroll', positionMenu, true);
      window.removeEventListener(CANVAS_NODE_EDITOR_OVERLAY_POSITION_EVENT, positionMenu);
    };
  }, [menuWidth, open, value]);

  // Keep keyboard navigation local to the popover, without scrolling the settings page or canvas.
  useIsomorphicLayoutEffect(() => {
    const menu = menuRef.current;
    if (!menu || !revealHighlight.current || menuStyle.visibility !== 'visible') return;
    revealHighlight.current = false;
    const item = menu.children[highlightedIndex];
    if (!(item instanceof HTMLElement)) return;
    const padding = menu.firstElementChild instanceof HTMLElement ? menu.firstElementChild.offsetTop : 0;
    const bottom = item.offsetTop + item.offsetHeight + padding;
    if (item.offsetTop - padding < menu.scrollTop) menu.scrollTop = item.offsetTop - padding;
    else if (bottom > menu.scrollTop + menu.clientHeight) menu.scrollTop = bottom - menu.clientHeight;
  }, [highlightedIndex, menuStyle.visibility]);

  function openMenu(initialHighlight: T = value) {
    revealHighlight.current = true;
    setMenuStyle({
      position: 'fixed',
      visibility: 'hidden',
      left: 0,
      top: 0,
      right: 'auto',
      bottom: 'auto',
      width: 0,
    });
    setHighlighted(initialHighlight);
    setOpen(true);
  }

  function toggleMenu() {
    if (open) setOpen(false);
    else openMenu();
  }

  function moveHighlight(direction: 1 | -1) {
    if (!enabledOptions.length) return;
    const currentIndex = Math.max(0, enabledOptions.findIndex((option) => option.value === highlighted));
    const nextIndex = (currentIndex + direction + enabledOptions.length) % enabledOptions.length;
    revealHighlight.current = true;
    setHighlighted(enabledOptions[nextIndex].value);
  }

  function choose(nextValue: T) {
    const option = options.find((item) => item.value === nextValue);
    if (!option || option.disabled) return;
    onChange(nextValue);
    setHighlighted(nextValue);
    setOpen(false);
    triggerRef.current?.focus();
  }

  function handleTriggerKeyDown(event: KeyboardEvent<HTMLButtonElement>) {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      const direction = event.key === 'ArrowDown' ? 1 : -1;
      if (!open && enabledOptions.length) {
        const selectedIndex = enabledOptions.findIndex((option) => option.value === value);
        const currentIndex = Math.max(0, selectedIndex);
        const nextIndex = (currentIndex + direction + enabledOptions.length) % enabledOptions.length;
        openMenu(enabledOptions[nextIndex].value);
      } else if (!open) openMenu();
      else moveHighlight(direction);
    } else if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      toggleMenu();
    }
  }

  function handleMenuKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      moveHighlight(event.key === 'ArrowDown' ? 1 : -1);
    } else if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      choose(highlighted);
    } else if (event.key === 'Tab' && !options.some(option => option.action || option.deletable)) {
      setOpen(false);
      triggerRef.current?.focus({ preventScroll: true });
    } else if (event.key === 'Escape') {
      event.preventDefault();
      setOpen(false);
      triggerRef.current?.focus();
    }
  }

  return <div ref={rootRef} className={`select-menu ${open ? 'open' : ''} ${className}`.trim()}>
    <button
      ref={triggerRef}
      type="button"
      className="select-menu-trigger"
      aria-label={ariaLabel}
      aria-haspopup="listbox"
      aria-expanded={open}
      aria-controls={menuId}
      disabled={disabled || !selected}
      onClick={toggleMenu}
      onKeyDown={handleTriggerKeyDown}
    >
      {selected?.icon && <span className="select-menu-trigger-icon" aria-hidden="true">{selected.icon}</span>}
      <span className="select-menu-trigger-copy">{triggerLabel ?? (selected?.label || '请选择')}</span>
      <span className="select-menu-chevron" aria-hidden="true"><WorkspaceIcon name="chevron" size={16} /></span>
    </button>
    {open && typeof document !== 'undefined' && createPortal(<div ref={menuRef} id={menuId} style={{ ...menuStyle, zIndex: portalZIndex }} className={`select-menu-popover ${menuClassName}`.trim()} role="listbox" aria-label={ariaLabel}
      aria-activedescendant={highlightedIndex >= 0 ? menuId + '-' + highlightedIndex : undefined}
      tabIndex={-1} onPointerDown={(event) => event.stopPropagation()} onPointerMove={(event) => event.stopPropagation()} onPointerUp={(event) => event.stopPropagation()} onPointerCancel={(event) => event.stopPropagation()} onWheel={(event) => event.stopPropagation()} onKeyDown={handleMenuKeyDown}>
      {options.map((option, index) => <button
        id={menuId + '-' + index}
        type="button"
        role="option"
        aria-selected={option.value === value}
        disabled={option.disabled}
        key={String(option.value)}
        className={`select-menu-option ${option.value === value ? 'selected' : ''} ${option.value === highlighted ? 'highlighted' : ''}`.trim()}
        onMouseMove={() => !option.disabled && option.value !== highlighted && setHighlighted(option.value)}
        onClick={() => choose(option.value)}
      >
        {option.icon && <span className="select-menu-option-icon" aria-hidden="true">{option.icon}</span>}
        <span className="select-menu-option-copy"><strong>{option.label}</strong>{option.description && <small>{option.description}</small>}</span>
        {option.action && <span className="select-menu-option-action" onPointerDown={(event) => { event.preventDefault(); event.stopPropagation(); }} onClick={(event) => { event.preventDefault(); event.stopPropagation(); }}>{option.action}</span>}
        {option.deletable && onDelete && (
          <span
            className="select-menu-option-delete"
            role="button"
            tabIndex={0}
            aria-label={`删除${String(option.label)}`}
            title="删除集合"
            onPointerDown={(event) => {
              event.preventDefault();
              event.stopPropagation();
            }}
            onClick={(event) => {
              event.preventDefault();
              event.stopPropagation();
              onDelete(option.value);
            }}
            onKeyDown={(event) => {
              if (event.key !== 'Enter' && event.key !== ' ') return;
              event.preventDefault();
              event.stopPropagation();
              onDelete(option.value);
            }}
          >
            <WorkspaceIcon name="close" size={14} />
          </span>
        )}
        {option.value === value && <span className="select-menu-check" aria-hidden="true"><WorkspaceIcon name="check" size={15} /></span>}
      </button>)}
    </div>, document.body)}
  </div>;
}
