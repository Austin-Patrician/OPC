import {
  useEffect,
  useMemo,
  type CSSProperties,
  type ReactNode,
  type RefObject,
} from 'react';
import { cn } from '@/shared/lib/cn';

export const FOCUSGROUP_TOOLBAR_ATTR = { focusgroup: 'toolbar wrap' } as Record<string, string>;

export interface PreviewTooltipItem {
  /** Stable key within the toolbar instance (e.g. 'pin', 'save-as'). */
  key: string;
  /** Primary action title rendered on the first line of the tooltip. */
  title: string;
  /** Concise description rendered underneath the title. */
  description: string;
}

export interface TooltipBinding {
  id: string;
  anchorName: string;
}

export function makeTooltipBinding(prefix: string, key: string): TooltipBinding {
  const safePrefix = prefix.replace(/[^a-zA-Z0-9_-]/g, '') || 'tb';
  const safeKey = key.replace(/[^a-zA-Z0-9_-]/g, '') || 'item';
  return {
    id: `${safePrefix}-tip-${safeKey}`,
    anchorName: `--tip-${safePrefix}-${safeKey}`,
  };
}

function supportsPopoverApi(): boolean {
  return typeof HTMLElement !== 'undefined' && Object.hasOwn(HTMLElement.prototype, 'popover');
}

function supportsNativeInterest(): boolean {
  return (
    typeof HTMLButtonElement !== 'undefined' &&
    'interestForElement' in HTMLButtonElement.prototype
  );
}

function supportsNativeFocusgroup(): boolean {
  return typeof HTMLElement !== 'undefined' && 'focusGroup' in HTMLElement.prototype;
}

function supportsAnchorPositionArea(): boolean {
  return (
    typeof CSS !== 'undefined' &&
    typeof CSS.supports === 'function' &&
    CSS.supports('position-area: block-end')
  );
}

function showPopoverSafe(el: HTMLElement): void {
  try {
    if (typeof el.showPopover === 'function') {
      if (!el.matches(':popover-open')) {
        el.showPopover();
      }
      return;
    }
  } catch {
    // Fall through to attribute fallback if Popover API rejects.
  }
  el.setAttribute('data-fallback-open', 'true');
}

function hidePopoverSafe(el: HTMLElement): void {
  try {
    if (typeof el.hidePopover === 'function') {
      if (el.matches(':popover-open')) {
        el.hidePopover();
      }
      return;
    }
  } catch {
    // Fall through to attribute fallback.
  }
  el.removeAttribute('data-fallback-open');
}

function positionTooltipFallback(trigger: HTMLElement, tooltip: HTMLElement): void {
  if (supportsAnchorPositionArea()) return;
  const tRect = trigger.getBoundingClientRect();
  const tipRect = tooltip.getBoundingClientRect();
  const margin = 8;
  const gap = 6;
  let top = tRect.bottom + gap;
  if (top + tipRect.height > window.innerHeight - margin) {
    top = Math.max(margin, tRect.top - tipRect.height - gap);
  }
  const centeredLeft = tRect.left + (tRect.width - tipRect.width) / 2;
  const left = Math.max(
    margin,
    Math.min(centeredLeft, window.innerWidth - tipRect.width - margin),
  );
  tooltip.style.top = `${Math.round(top)}px`;
  tooltip.style.left = `${Math.round(left)}px`;
}

/**
 * Roving-tabindex fallback for horizontal `role="toolbar"` containers when
 * native HTML `focusgroup="toolbar wrap"` is unavailable.
 */
export function useToolbarFocusgroupFallback(
  toolbarRef: RefObject<HTMLElement | null>,
  syncKey?: string | number | boolean,
): void {
  useEffect(() => {
    const bar = toolbarRef.current;
    if (!bar || supportsNativeFocusgroup()) return undefined;

    const getItems = () => Array.from(bar.querySelectorAll<HTMLButtonElement>('button'));
    const items = getItems();
    if (items.length === 0) return undefined;

    const activeEl = document.activeElement;
    const initialIdx = Math.max(
      0,
      items.findIndex((btn) => btn === activeEl || btn.hasAttribute('autofocus')),
    );
    items.forEach((btn, idx) => {
      btn.tabIndex = idx === initialIdx ? 0 : -1;
    });

    const onFocusIn = (event: FocusEvent) => {
      const target = event.target;
      const currentItems = getItems();
      if (!(target instanceof HTMLButtonElement) || !currentItems.includes(target)) return;
      currentItems.forEach((btn) => {
        btn.tabIndex = btn === target ? 0 : -1;
      });
    };

    const onKeyDown = (event: KeyboardEvent) => {
      const currentItems = getItems();
      const currentIndex = currentItems.findIndex((btn) => btn === document.activeElement);
      if (currentIndex === -1 || currentItems.length < 2) return;

      const rtl = window.getComputedStyle(bar).direction === 'rtl';
      let nextIndex: number | null = null;
      if (event.key === 'ArrowRight') {
        nextIndex = (currentIndex + (rtl ? -1 : 1) + currentItems.length) % currentItems.length;
      } else if (event.key === 'ArrowLeft') {
        nextIndex = (currentIndex + (rtl ? 1 : -1) + currentItems.length) % currentItems.length;
      } else if (event.key === 'Home') {
        nextIndex = 0;
      } else if (event.key === 'End') {
        nextIndex = currentItems.length - 1;
      }
      if (nextIndex === null) return;
      event.preventDefault();
      event.stopPropagation();
      currentItems[nextIndex]?.focus();
    };

    bar.addEventListener('focusin', onFocusIn);
    bar.addEventListener('keydown', onKeyDown);
    return () => {
      bar.removeEventListener('focusin', onFocusIn);
      bar.removeEventListener('keydown', onKeyDown);
    };
  }, [toolbarRef, syncKey]);
}

/**
 * Progressive-enhancement interaction wiring for a horizontal modal preview toolbar:
 * 1. Roving-tabindex fallback when native HTML `focusgroup` is unavailable.
 * 2. WCAG 1.4.13-compliant hover/focus/Escape Popover tooltip fallback when native
 *    `interestfor` is unavailable (while still using Top-Layer Popover + CSS Anchor Positioning).
 */
export function usePreviewToolbarInteractions(
  containerRef: RefObject<HTMLElement | null>,
  toolbarRef: RefObject<HTMLElement | null>,
  syncKey: string | number | boolean,
): void {
  // 1. Roving-tabindex fallback when native `focusgroup` is unavailable.
  useToolbarFocusgroupFallback(toolbarRef, syncKey);

  // 2. Popover hint tooltip fallback when native `interestfor` is unavailable.
  useEffect(() => {
    const container = containerRef.current;
    const bar = toolbarRef.current;
    if (!container || !bar || supportsNativeInterest()) return undefined;

    let openTip: HTMLElement | null = null;
    let openTrigger: HTMLElement | null = null;
    let openTimer: number | null = null;
    let closeTimer: number | null = null;
    let lastClosedAt = 0;

    const clearTimers = () => {
      if (openTimer !== null) {
        window.clearTimeout(openTimer);
        openTimer = null;
      }
      if (closeTimer !== null) {
        window.clearTimeout(closeTimer);
        closeTimer = null;
      }
    };

    const closeActive = () => {
      clearTimers();
      if (openTip) {
        hidePopoverSafe(openTip);
        openTip = null;
        openTrigger = null;
        lastClosedAt = Date.now();
      }
    };

    const openForTrigger = (trigger: HTMLElement, immediate: boolean) => {
      const tipId = trigger.getAttribute('data-toolbar-tooltip-for');
      if (!tipId) return;
      const tip = document.getElementById(tipId);
      if (!tip) return;

      if (closeTimer !== null) {
        window.clearTimeout(closeTimer);
        closeTimer = null;
      }
      if (openTip === tip) return;

      if (openTimer !== null) {
        window.clearTimeout(openTimer);
        openTimer = null;
      }

      const showNow = () => {
        openTimer = null;
        if (openTip && openTip !== tip) {
          hidePopoverSafe(openTip);
        }
        showPopoverSafe(tip);
        positionTooltipFallback(trigger, tip);
        openTip = tip;
        openTrigger = trigger;
      };

      const warmSwitch = Boolean(openTip) || Date.now() - lastClosedAt < 350;
      if (immediate || warmSwitch) {
        showNow();
      } else {
        openTimer = window.setTimeout(showNow, 180);
      }
    };

    const scheduleClose = () => {
      if (openTimer !== null) {
        window.clearTimeout(openTimer);
        openTimer = null;
      }
      if (!openTip) return;
      if (closeTimer !== null) {
        window.clearTimeout(closeTimer);
      }
      closeTimer = window.setTimeout(() => {
        closeTimer = null;
        closeActive();
      }, 95);
    };

    const onBarPointerOver = (event: PointerEvent) => {
      const target =
        event.target instanceof Element
          ? event.target.closest<HTMLElement>('[data-toolbar-tooltip-for]')
          : null;
      if (!target || !bar.contains(target)) return;
      openForTrigger(target, false);
    };

    const onBarPointerOut = (event: PointerEvent) => {
      const from =
        event.target instanceof Element
          ? event.target.closest<HTMLElement>('[data-toolbar-tooltip-for]')
          : null;
      if (!from || !bar.contains(from)) return;
      const to = event.relatedTarget instanceof Node ? event.relatedTarget : null;
      if (to && (from.contains(to) || (openTip && openTip.contains(to)))) return;
      scheduleClose();
    };

    const onBarFocusIn = (event: FocusEvent) => {
      const target =
        event.target instanceof HTMLElement
          ? event.target.closest<HTMLElement>('[data-toolbar-tooltip-for]')
          : null;
      if (!target || !bar.contains(target)) return;
      // Show on keyboard focus-visible, not when initial modal open programmatically focuses Close.
      if (target.matches(':focus-visible')) {
        openForTrigger(target, true);
      }
    };

    const onBarFocusOut = (event: FocusEvent) => {
      const to = event.relatedTarget instanceof Node ? event.relatedTarget : null;
      if (to && openTrigger && openTrigger.contains(to)) return;
      closeActive();
    };

    const onBarPointerDown = () => {
      closeActive();
    };

    const onContainerPointerOver = (event: PointerEvent) => {
      if (openTip && event.target instanceof Node && openTip.contains(event.target)) {
        if (closeTimer !== null) {
          window.clearTimeout(closeTimer);
          closeTimer = null;
        }
      }
    };

    const onContainerPointerOut = (event: PointerEvent) => {
      if (!openTip || !(event.target instanceof Node) || !openTip.contains(event.target)) return;
      const to = event.relatedTarget instanceof Node ? event.relatedTarget : null;
      if (to && (openTip.contains(to) || (openTrigger && openTrigger.contains(to)))) return;
      scheduleClose();
    };

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && openTip) {
        event.preventDefault();
        event.stopPropagation();
        closeActive();
      }
    };

    const onWindowBlur = () => {
      closeActive();
    };

    bar.addEventListener('pointerover', onBarPointerOver);
    bar.addEventListener('pointerout', onBarPointerOut);
    bar.addEventListener('focusin', onBarFocusIn);
    bar.addEventListener('focusout', onBarFocusOut);
    bar.addEventListener('pointerdown', onBarPointerDown);
    container.addEventListener('pointerover', onContainerPointerOver);
    container.addEventListener('pointerout', onContainerPointerOut);
    container.addEventListener('keydown', onKeyDown, true);
    window.addEventListener('blur', onWindowBlur);

    return () => {
      closeActive();
      bar.removeEventListener('pointerover', onBarPointerOver);
      bar.removeEventListener('pointerout', onBarPointerOut);
      bar.removeEventListener('focusin', onBarFocusIn);
      bar.removeEventListener('focusout', onBarFocusOut);
      bar.removeEventListener('pointerdown', onBarPointerDown);
      container.removeEventListener('pointerover', onContainerPointerOver);
      container.removeEventListener('pointerout', onContainerPointerOut);
      container.removeEventListener('keydown', onKeyDown, true);
      window.removeEventListener('blur', onWindowBlur);
    };
  }, [containerRef, toolbarRef, syncKey]);
}

export interface ToolbarIconButtonProps {
  binding?: TooltipBinding;
  /** Accessible name (`aria-label`). Keep constant on toggle buttons! */
  ariaLabel: string;
  /** Fallback native title text when Popover API is unavailable. */
  fallbackTitle?: string;
  /** Set true when the linked tooltip carries a description distinct from `ariaLabel`. */
  hasDescription?: boolean;
  pressed?: boolean;
  disabled?: boolean;
  tone?: 'default' | 'danger';
  autoFocus?: boolean;
  type?: 'button' | 'submit';
  className?: string;
  onClick?: () => void;
  children: ReactNode;
}

export function ToolbarIconButton({
  binding,
  ariaLabel,
  fallbackTitle,
  hasDescription = false,
  pressed,
  disabled = false,
  tone = 'default',
  autoFocus,
  type = 'button',
  className,
  onClick,
  children,
}: ToolbarIconButtonProps) {
  const canUsePopover = useMemo(
    () => (typeof HTMLElement === 'undefined' ? true : supportsPopoverApi()),
    [],
  );
  const interestAttr = binding ? ({ interestfor: binding.id } as Record<string, string>) : undefined;
  const anchorStyle = binding
    ? ({ anchorName: binding.anchorName } as CSSProperties)
    : undefined;

  return (
    <button
      type={type}
      autoFocus={autoFocus}
      aria-label={ariaLabel}
      aria-describedby={hasDescription && binding ? binding.id : undefined}
      aria-pressed={pressed}
      aria-disabled={disabled || undefined}
      data-tone={tone === 'danger' ? 'danger' : undefined}
      data-toolbar-tooltip-for={binding?.id}
      title={canUsePopover ? undefined : (fallbackTitle ?? ariaLabel)}
      style={anchorStyle}
      onClick={() => {
        if (disabled) return;
        onClick?.();
      }}
      {...interestAttr}
      className={cn(
        'buddy-toolbar-btn inline-flex items-center justify-center rounded-md text-ink-secondary outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent',
        disabled && 'cursor-not-allowed opacity-40',
        className,
      )}
    >
      {children}
    </button>
  );
}

/**
 * Renders top-layer `popover="hint"` tooltips outside `role="toolbar"` / `role="group"`
 * while staying inside the modal `<dialog>` subtree so `showModal()` inertness never
 * blocks pointer hover or assistive-tech access.
 */
export function ToolbarTooltipLayer({
  prefix,
  items,
}: {
  prefix: string;
  items: readonly PreviewTooltipItem[];
}) {
  return (
    <>
      {items.map((item) => {
        const { id, anchorName } = makeTooltipBinding(prefix, item.key);
        return (
          <div
            key={item.key}
            id={id}
            role="tooltip"
            {...({ popover: 'hint' } as Record<string, string>)}
            style={{ positionAnchor: anchorName } as CSSProperties}
            className="buddy-toolbar-tooltip"
          >
            <div className="text-[12px] leading-snug font-medium text-ink">{item.title}</div>
            {item.description ? (
              <div className="mt-0.5 text-[11px] leading-snug text-ink-tertiary">
                {item.description}
              </div>
            ) : null}
          </div>
        );
      })}
    </>
  );
}
