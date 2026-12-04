import { useCallback, useEffect, useId, useRef } from 'react';
import {
  CalendarClock,
  Globe,
  MessageCircle,
  Monitor,
  RefreshCw,
  SlidersHorizontal,
  X,
} from 'lucide-react';
import { useLocation, useNavigate } from 'react-router-dom';
import { useRemote } from '../app/RemoteContext';
import { hapticTap } from '../native/androidBridge';
import { MobileBuddyMark } from './MobileBuddyMark';

interface MobileNavigationDrawerProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

const NAV_ITEMS = [
  { path: '/chat', label: '对话画布', subtitle: '与助手即时协作与语音交流', icon: MessageCircle },
  { path: '/schedules', label: '定时计划', subtitle: '自动化巡检与周期简报', icon: CalendarClock },
  { path: '/browser', label: '远程浏览器', subtitle: '直接点选桌面 Chrome 画面', icon: Globe },
  { path: '/settings', label: '外观与通用设置', subtitle: '字体、字号、主题、桌宠与手感', icon: SlidersHorizontal },
  { path: '/host', label: '电脑主机与连接', subtitle: '局域网直连、中继与配对安全', icon: Monitor },
] as const;

/**
 * Swipe-driven native <dialog> navigation drawer following Modern Web Guidance
 * (`navigation-drawer`: scroll-snap-type x mandatory + IntersectionObserver + scroll-timeline fallback).
 */
export function MobileNavigationDrawer({ open, onOpenChange }: MobileNavigationDrawerProps) {
  const location = useLocation();
  const navigate = useNavigate();
  const { bridge, connection, assistantDisplayName, prefs, updatePrefs } = useRemote();

  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const scrollerRef = useRef<HTMLDivElement | null>(null);
  const sheetRef = useRef<HTMLElement | null>(null);
  const titleId = useId();
  const onOpenChangeRef = useRef(onOpenChange);
  onOpenChangeRef.current = onOpenChange;
  const openingRef = useRef(false);
  const openTimerRef = useRef<number | null>(null);
  const closeFallbackRef = useRef<number | null>(null);

  const finalizeClose = useCallback(() => {
    if (openTimerRef.current !== null) {
      window.clearTimeout(openTimerRef.current);
      openTimerRef.current = null;
    }
    if (closeFallbackRef.current !== null) {
      window.clearTimeout(closeFallbackRef.current);
      closeFallbackRef.current = null;
    }
    const dialog = dialogRef.current;
    if (dialog) {
      dialog.removeAttribute('data-closing');
      if (dialog.open) {
        dialog.close();
        dialog.returnValue = '';
      }
    }
    onOpenChangeRef.current(false);
  }, []);

  const closeDrawer = useCallback(() => {
    openingRef.current = false;
    if (openTimerRef.current !== null) {
      window.clearTimeout(openTimerRef.current);
      openTimerRef.current = null;
    }
    const dialog = dialogRef.current;
    if (!dialog || !dialog.open) {
      finalizeClose();
      return;
    }
    const prefersReduced =
      typeof window !== 'undefined' &&
      Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches);
    if (prefersReduced) {
      finalizeClose();
      return;
    }
    dialog.setAttribute('data-closing', 'true');
    if (closeFallbackRef.current !== null) window.clearTimeout(closeFallbackRef.current);
    closeFallbackRef.current = window.setTimeout(finalizeClose, 200);
  }, [finalizeClose]);

  useEffect(() => {
    return () => {
      if (openTimerRef.current !== null) window.clearTimeout(openTimerRef.current);
      if (closeFallbackRef.current !== null) window.clearTimeout(closeFallbackRef.current);
    };
  }, []);

  // Observe sheet visibility inside dialog so swipe/programmatic close converge cleanly.
  useEffect(() => {
    const dialog = dialogRef.current;
    const sheet = sheetRef.current;
    const scroller = scrollerRef.current;
    if (!dialog || !sheet || !scroller) return undefined;

    const visibleThreshold = Math.max(0.01, 1 / Math.max(320, window.innerWidth));
    const observer = new IntersectionObserver(
      (entries) => {
        const entry = entries[entries.length - 1];
        if (!entry) return;
        if (entry.intersectionRatio >= visibleThreshold) {
          openingRef.current = false;
          return;
        }
        if (openingRef.current) return;
        if (entry.intersectionRatio < visibleThreshold && dialog.open) {
          finalizeClose();
        }
      },
      { root: dialog, threshold: [visibleThreshold, 1] },
    );
    observer.observe(sheet);

    const supportsScrollTimeline =
      typeof CSS !== 'undefined' && CSS.supports?.('animation-timeline: scroll()');
    const onScroll = () => {
      if (supportsScrollTimeline) return;
      const width = sheet.offsetWidth || 1;
      const ratio = Math.max(0, Math.min(1, 1 - scroller.scrollLeft / width));
      dialog.style.setProperty('--drawer-backdrop', String(ratio));
    };
    scroller.addEventListener('scroll', onScroll, { passive: true });

    return () => {
      observer.disconnect();
      scroller.removeEventListener('scroll', onScroll);
    };
  }, [finalizeClose]);

  // Open/close sync driven by React `open` prop.
  useEffect(() => {
    const dialog = dialogRef.current;
    const scroller = scrollerRef.current;
    if (!dialog || !scroller) return;

    if (open && !dialog.open) {
      let active = true;
      openingRef.current = true;
      dialog.removeAttribute('data-closing');
      dialog.showModal();
      // Reset scrollLeft synchronously and again post-layout so scroll-initial-target never hides the drawer.
      scroller.scrollTo({ left: 0, behavior: 'instant' });
      openTimerRef.current = window.setTimeout(() => {
        openTimerRef.current = null;
        if (active && dialog.open) {
          scroller.scrollTo({ left: 0, behavior: 'instant' });
          const supportsTimeline =
            typeof CSS !== 'undefined' && CSS.supports?.('animation-timeline', 'scroll()');
          if (!supportsTimeline) {
            dialog.style.setProperty('--drawer-backdrop', '1');
          }
          openingRef.current = false;
        }
      }, 24);
      return () => {
        active = false;
        if (openTimerRef.current !== null) {
          window.clearTimeout(openTimerRef.current);
          openTimerRef.current = null;
        }
      };
    } else if (!open && dialog.open) {
      closeDrawer();
    }
    return undefined;
  }, [open, closeDrawer]);

  const channelLabel =
    connection.phase === 'connected'
      ? connection.activeEndpoint?.endpoint.kind === 'lan'
        ? `局域网直连${connection.rttMs ? ` · ${connection.rttMs}ms` : ''}`
        : connection.activeEndpoint?.endpoint.kind === 'relay'
          ? 'E2EE 加密中继'
          : '外网直连'
      : connection.phase === 'reconnecting'
        ? '重连桌面主机中…'
        : '未连接到电脑端';

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={titleId}
      onClick={(event) => {
        if (sheetRef.current && !sheetRef.current.contains(event.target as Node)) {
          closeDrawer();
        }
      }}
      onCancel={(event) => {
        if (event.cancelable) {
          event.preventDefault();
          closeDrawer();
        }
      }}
      className="m-drawer"
    >
      <div ref={scrollerRef} className="m-drawer-scroller">
        <aside ref={sheetRef} className="m-drawer-sheet mobile-safe-top mobile-safe-bottom px-4 pt-3 pb-4">
          {/* Drawer Header & Host Summary */}
          <div className="flex items-center justify-between pb-3">
            <div className="flex min-w-0 items-center gap-2.5">
              <MobileBuddyMark size="sm" animated={prefs.buddyAnimated} showShadow={false} />
              <div className="min-w-0">
                <h1 id={titleId} className="truncate text-sm font-semibold text-[var(--m-ink)]">
                  {assistantDisplayName}
                </h1>
                <p className="truncate text-[11px] text-[var(--m-ink-tertiary)]">
                  {connection.host?.hostName || '桌面 Buddy'}
                </p>
              </div>
            </div>
            <button
              type="button"
              aria-label="关闭导航菜单"
              onClick={closeDrawer}
              className="mobile-touch-target inline-flex items-center justify-center rounded-xl text-[var(--m-ink-tertiary)] hover:bg-[var(--m-surface-hover)] hover:text-[var(--m-ink)]"
            >
              <X size={18} />
            </button>
          </div>

          {/* Connection status card */}
          <div className="mb-4 flex items-center justify-between gap-2 rounded-2xl border border-[var(--m-border)] bg-[var(--m-surface-muted)] px-3 py-2.5">
            <div className="flex min-w-0 items-center gap-2">
              <span
                className={`size-2 shrink-0 rounded-full ${
                  connection.phase === 'connected'
                    ? 'bg-[var(--m-success)]'
                    : 'bg-[var(--m-warning)]'
                }`}
              />
              <span className="truncate text-xs font-medium text-[var(--m-ink-secondary)]">
                {channelLabel}
              </span>
            </div>
            <button
              type="button"
              aria-label="重新连接桌面端"
              onClick={() => {
                void hapticTap('light');
                void bridge.reconnectNow();
              }}
              className="inline-flex size-8 shrink-0 items-center justify-center rounded-lg bg-[var(--m-surface)] text-[var(--m-ink-secondary)] shadow-2xs"
            >
              <RefreshCw size={14} />
            </button>
          </div>

          {/* Route Menu Items */}
          <nav aria-label="路由菜单栏" className="flex-1 space-y-1">
            {NAV_ITEMS.map((item) => {
              const active = location.pathname.startsWith(item.path);
              const Icon = item.icon;
              const disabledTakeover =
                item.path === '/browser' && connection.tier !== 'browser_takeover';
              return (
                <button
                  key={item.path}
                  type="button"
                  aria-current={active ? 'page' : undefined}
                  onClick={() => {
                    void hapticTap('light');
                    navigate(item.path);
                    closeDrawer();
                  }}
                  className={`mobile-touch-target flex w-full items-center gap-3 rounded-2xl px-3 py-2.5 text-left transition ${
                    active
                      ? 'bg-[var(--m-accent-soft)] text-[var(--m-accent-text)]'
                      : 'text-[var(--m-ink)] hover:bg-[var(--m-surface-hover)]'
                  }`}
                >
                  <span
                    className={`inline-flex size-9 shrink-0 items-center justify-center rounded-xl ${
                      active
                        ? 'bg-[var(--m-accent)] text-[var(--m-primary-text)]'
                        : 'bg-[var(--m-surface-muted)] text-[var(--m-ink-secondary)]'
                    }`}
                  >
                    <Icon size={17} strokeWidth={2} />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[13.5px] font-semibold">
                      {item.label}
                    </span>
                    <span className="block truncate text-[11px] text-[var(--m-ink-tertiary)]">
                      {disabledTakeover ? '需桌面端开启接管授权' : item.subtitle}
                    </span>
                  </span>
                </button>
              );
            })}
          </nav>

          {/* Quick Theme Switcher Footer */}
          <div className="mt-4 border-t border-[var(--m-border)] pt-3">
            <div className="mb-2 text-[11px] font-medium text-[var(--m-ink-tertiary)]">快速切换外观</div>
            <div className="grid grid-cols-3 gap-1 rounded-xl bg-[var(--m-surface-muted)] p-1">
              {(['system', 'light', 'dark'] as const).map((mode) => (
                <button
                  key={mode}
                  type="button"
                  aria-pressed={prefs.theme === mode}
                  onClick={() => {
                    void hapticTap('light');
                    updatePrefs({ theme: mode });
                  }}
                  className={`min-h-[34px] rounded-lg text-xs font-medium transition ${
                    prefs.theme === mode
                      ? 'bg-[var(--m-surface)] text-[var(--m-ink)] shadow-2xs'
                      : 'text-[var(--m-ink-tertiary)]'
                  }`}
                >
                  {mode === 'system' ? '跟随' : mode === 'light' ? '浅色' : '深色'}
                </button>
              ))}
            </div>
          </div>
        </aside>
      </div>
    </dialog>
  );
}
