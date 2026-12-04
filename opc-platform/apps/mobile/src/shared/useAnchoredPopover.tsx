import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';

const GAP = 8;

export function useAnchoredPopover(side: 'above' | 'below', align: 'start' | 'center' | 'end') {
  const id = useId();
  const triggerRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const native = typeof HTMLElement !== 'undefined' && 'showPopover' in HTMLElement.prototype;
  const cssAnchor = native && CSS.supports('position-area', 'block-end') &&
    CSS.supports('position-try-fallbacks', 'flip-block');
  const [open, setOpen] = useState(false);

  const close = () => {
    if (native) panelRef.current?.hidePopover();
    else setOpen(false);
  };

  useEffect(() => {
    const panel = panelRef.current;
    if (!panel || cssAnchor || (!native && !open)) return undefined;
    const viewport = window.visualViewport;
    let frame: number | null = null;
    const place = () => {
      frame = null;
      const trigger = triggerRef.current;
      if (!trigger || (native && !panel.matches(':popover-open'))) return;
      const anchor = trigger.getBoundingClientRect();
      const left = (viewport?.offsetLeft ?? 0) + GAP;
      const top = (viewport?.offsetTop ?? 0) + GAP;
      const right = left + (viewport?.width ?? window.innerWidth) - 2 * GAP;
      const bottom = top + (viewport?.height ?? window.innerHeight) - 2 * GAP;
      panel.style.maxWidth = `${Math.max(0, right - left)}px`;
      const above = Math.max(0, anchor.top - GAP - top);
      const below = Math.max(0, bottom - anchor.bottom - GAP);
      const desiredHeight = panel.scrollHeight + panel.offsetHeight - panel.clientHeight;
      const preferred = side === 'above' ? above : below;
      const other = side === 'above' ? below : above;
      const placeAbove = preferred >= desiredHeight || preferred >= other
        ? side === 'above'
        : side === 'below';
      panel.style.maxHeight = `${placeAbove ? above : below}px`;
      const width = panel.offsetWidth;
      const x = align === 'start' ? anchor.left : align === 'end' ? anchor.right - width :
        (anchor.left + anchor.right - width) / 2;
      panel.style.left = `${Math.max(left, Math.min(x, right - width))}px`;
      panel.style.top = `${placeAbove ? anchor.top - GAP - panel.offsetHeight : anchor.bottom + GAP}px`;
      panel.dataset.positioned = '';
    };
    const schedule = () => {
      if (frame === null) frame = requestAnimationFrame(place);
    };
    const observer = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(schedule) : undefined;
    const observeSize = () => {
      observer?.disconnect();
      const trigger = triggerRef.current;
      if (!observer || !trigger) return;
      observer.observe(panel);
      observer.observe(trigger);
      if (trigger.offsetParent) observer.observe(trigger.offsetParent);
    };
    const onToggle = () => {
      if (panel.matches(':popover-open')) {
        observeSize();
        place();
      } else {
        observer?.disconnect();
        delete panel.dataset.positioned;
      }
    };
    const onOutside = (event: PointerEvent) => {
      const target = event.target as Node | null;
      if (!panel.contains(target) && !triggerRef.current?.contains(target)) setOpen(false);
    };
    const onEscape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      setOpen(false);
      triggerRef.current?.focus();
    };

    if (native) panel.addEventListener('toggle', onToggle);
    else {
      document.addEventListener('pointerdown', onOutside);
      document.addEventListener('keydown', onEscape);
      observeSize();
    }
    window.addEventListener('resize', schedule);
    window.addEventListener('scroll', schedule, { capture: true, passive: true });
    viewport?.addEventListener('resize', schedule);
    viewport?.addEventListener('scroll', schedule);
    place();
    return () => {
      if (frame !== null) cancelAnimationFrame(frame);
      observer?.disconnect();
      panel.removeEventListener('toggle', onToggle);
      document.removeEventListener('pointerdown', onOutside);
      document.removeEventListener('keydown', onEscape);
      window.removeEventListener('resize', schedule);
      window.removeEventListener('scroll', schedule, true);
      viewport?.removeEventListener('resize', schedule);
      viewport?.removeEventListener('scroll', schedule);
    };
  }, [align, cssAnchor, native, open, side]);

  return {
    triggerProps: native ? { ref: triggerRef, popoverTarget: id } : {
      ref: triggerRef,
      'aria-expanded': open,
      'aria-controls': open ? id : undefined,
      onClick: () => setOpen((current) => !current),
    },
    close,
    renderPanel(className: string, children: ReactNode) {
      if (!native && !open) return null;
      const panel = (
        <div
          ref={panelRef}
          id={id}
          popover={native ? 'auto' : undefined}
          data-side={side}
          data-align={align}
          className={`m-popover ${cssAnchor ? 'm-popover-anchor' : 'm-popover-measured'} ${native ? '' : 'm-popover-portal'} ${className}`}
        >
          {children}
        </div>
      );
      return native ? panel : createPortal(panel, document.body);
    },
  };
}
