import { useEffect, useId, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Check,
  PlusSquare,
  Search,
  Settings,
  SquarePen,
} from 'lucide-react';
import { useLocation, useNavigate } from 'react-router-dom';
import { getOrderedTabs, navigateWithTransition } from '../app/mobileNavigation';
import { useRemote } from '../app/RemoteContext';
import { hapticTap } from '../native/androidBridge';
import { useMobileI18n } from '../shared/mobileI18n';
import type { MobileTabId } from '../styles/mobileAppearance';

interface MobileNavigationDrawerProps {
  open: boolean;
  onClose: () => void;
  onOpenSearch: () => void;
  onRequestNewChat: () => void;
}

const LONG_PRESS_MS = 280;

/**
 * Meta Muse push-reveal left navigation drawer:
 * - Bold assistant brand title + subtle single-line connection status
 * - Reorderable 5-tab list (`TABS` — long-press any item to reorder)
 * - Accent quick action (`+ 探索新灵感` / `Explore ideas`)
 * - Fixed bottom triple bar (`Settings` / `Search` pill / `New Chat`)
 */
export function MobileNavigationDrawer({
  open,
  onClose,
  onOpenSearch,
  onRequestNewChat,
}: MobileNavigationDrawerProps) {
  const location = useLocation();
  const navigate = useNavigate();
  const { connection, assistantDisplayName, prefs, updatePrefs, mobileUpdate } = useRemote();
  const hasAppUpdate = Boolean(mobileUpdate?.result?.hasUpdate);
  const { isEn, t } = useMobileI18n();

  const asideRef = useRef<HTMLElement | null>(null);
  const titleId = useId();

  const [reordering, setReordering] = useState(false);
  const [draggingTab, setDraggingTab] = useState<MobileTabId | null>(null);

  const pressTimerRef = useRef<number | null>(null);
  const pressOriginYRef = useRef(0);
  const listRef = useRef<HTMLDivElement | null>(null);

  // Keep closed drawer non-focusable (`inert`) so keyboard/screen-reader focus never enters off-stage.
  useEffect(() => {
    const aside = asideRef.current;
    if (!aside) return;
    aside.inert = !open;
    if (!open) {
      setReordering(false);
      setDraggingTab(null);
    }
  }, [open]);

  useEffect(() => {
    return () => {
      if (pressTimerRef.current !== null) window.clearTimeout(pressTimerRef.current);
    };
  }, []);

  const orderedTabs = getOrderedTabs(prefs.tabOrder);

  const moveTabByOffset = (tabId: MobileTabId, delta: -1 | 1) => {
    const current = orderedTabs.map((t) => t.id);
    const idx = current.indexOf(tabId);
    const target = idx + delta;
    if (idx < 0 || target < 0 || target >= current.length) return;
    const next = [...current];
    const [moved] = next.splice(idx, 1);
    if (!moved) return;
    next.splice(target, 0, moved);
    void hapticTap('light');
    updatePrefs({ tabOrder: next });
  };

  const clearLongPress = () => {
    if (pressTimerRef.current !== null) {
      window.clearTimeout(pressTimerRef.current);
      pressTimerRef.current = null;
    }
  };

  const handleRowPointerDown = (tabId: MobileTabId, clientY: number) => {
    if (reordering) {
      setDraggingTab(tabId);
      pressOriginYRef.current = clientY;
      return;
    }
    clearLongPress();
    pressOriginYRef.current = clientY;
    pressTimerRef.current = window.setTimeout(() => {
      pressTimerRef.current = null;
      void hapticTap('medium');
      setReordering(true);
      setDraggingTab(tabId);
    }, LONG_PRESS_MS);
  };

  const handleRowPointerMove = (clientY: number) => {
    if (!reordering && Math.abs(clientY - pressOriginYRef.current) > 10) {
      clearLongPress();
      return;
    }
    if (!reordering || !draggingTab || !listRef.current) return;
    const deltaY = clientY - pressOriginYRef.current;
    if (Math.abs(deltaY) < 42) return;
    moveTabByOffset(draggingTab, deltaY > 0 ? 1 : -1);
    pressOriginYRef.current = clientY;
  };

  const handleRowPointerUp = () => {
    clearLongPress();
    setDraggingTab(null);
  };

  const hostSummary =
    connection.phase === 'connected'
      ? `${connection.host?.hostName || 'Buddy Desktop'} · ${
          connection.activeEndpoint?.endpoint.kind === 'lan'
            ? connection.rttMs
              ? `${t('局域网', 'LAN')} ${connection.rttMs}ms`
              : t('局域网直连', 'LAN Direct')
            : connection.activeEndpoint?.endpoint.kind === 'relay'
              ? t('E2EE 中继', 'E2EE Relay')
              : t('已加密直连', 'Encrypted')
        }`
      : connection.phase === 'reconnecting'
        ? t('重连桌面主机中…', 'Reconnecting…')
        : t('未连接桌面主机', 'Desktop offline');

  return (
    <aside
      ref={asideRef}
      aria-label={t('导航侧边栏', 'Navigation drawer')}
      aria-labelledby={titleId}
      aria-hidden={!open}
      className="m-push-drawer mobile-safe-top mobile-safe-bottom px-5 pt-4 pb-3"
    >
      {/* Brand Title + Minimal Single-Line Status */}
      <div className="shrink-0 pt-1 pb-4">
        <h1
          id={titleId}
          className="truncate text-[26px] leading-tight font-bold tracking-[-0.025em] text-[var(--m-ink)]"
        >
          {assistantDisplayName}
        </h1>
        <div className="mt-1 flex items-center gap-1.5 text-[12px] text-[var(--m-ink-tertiary)]">
          <span
            className={`size-1.5 shrink-0 rounded-full ${
              connection.phase === 'connected'
                ? 'bg-[var(--m-success)]'
                : 'bg-[var(--m-warning)]'
            }`}
          />
          <span className="truncate">{hostSummary}</span>
        </div>
      </div>

      {/* Scrollable Drawer Content */}
      <div className="m-scroll min-h-0 flex-1 overflow-y-auto pr-0.5">
        {/* TABS Section */}
        <div>
          <div className="flex items-center justify-between">
            <span className="text-[11.5px] font-semibold tracking-[0.06em] text-[var(--m-ink-tertiary)] uppercase">
              {t('标签页', 'TABS')}
            </span>
            {reordering ? (
              <button
                type="button"
                onClick={() => {
                  void hapticTap('light');
                  setReordering(false);
                  setDraggingTab(null);
                }}
                className="inline-flex items-center gap-1 rounded-full bg-[var(--m-ink)] px-2.5 py-0.5 text-[11px] font-semibold text-[var(--m-bg)]"
              >
                <Check size={11} strokeWidth={2.6} />
                {t('完成', 'Done')}
              </button>
            ) : null}
          </div>
          <p className="mt-1 mb-2.5 text-[12.5px] text-[var(--m-ink-tertiary)]">
            {reordering
              ? t('拖动或点击箭头调整底部菜单顺序', 'Drag or tap arrows to reorder tabs')
              : t('长按标签可自由调整底部顺序', 'You can reorder with long press')}
          </p>

          <div
            ref={listRef}
            onPointerMove={(e) => handleRowPointerMove(e.clientY)}
            onPointerUp={handleRowPointerUp}
            onPointerCancel={handleRowPointerUp}
            className="space-y-1"
          >
            {orderedTabs.map((item, idx) => {
              const active =
                item.path === '/chat'
                  ? location.pathname === '/' || location.pathname.startsWith('/chat')
                  : location.pathname.startsWith(item.path);
              const Icon = item.icon;
              const isDragging = draggingTab === item.id;
              const displayLabel = isEn ? item.labelEn : item.label;
              return (
                <div
                  key={item.id}
                  onPointerDown={(e) => handleRowPointerDown(item.id, e.clientY)}
                  className={`flex min-h-[46px] items-center gap-3 rounded-2xl px-3 transition select-none ${
                    isDragging
                      ? 'scale-[1.01] bg-[var(--m-surface-muted)] shadow-sm'
                      : active && !reordering
                        ? 'bg-[var(--m-surface-muted)] font-semibold text-[var(--m-ink)]'
                        : 'text-[var(--m-ink)] hover:bg-[var(--m-surface-muted)]/60'
                  }`}
                >
                  <button
                    type="button"
                    aria-current={active ? 'page' : undefined}
                    onClick={() => {
                      if (reordering) return;
                      void hapticTap('light');
                      navigate(item.path);
                      onClose();
                    }}
                    className="flex min-w-0 flex-1 items-center gap-3.5 py-2 text-left"
                  >
                    <Icon
                      size={20}
                      strokeWidth={active ? 2.2 : 1.85}
                      fill={
                        active && (item.id === 'chat' || item.id === 'ideas')
                          ? 'currentColor'
                          : 'none'
                      }
                      className="text-[var(--m-ink)]"
                    />
                    <span className={`truncate text-[15.5px] ${active ? 'font-semibold' : 'font-medium'}`}>
                      {displayLabel}
                    </span>
                  </button>

                  {reordering ? (
                    <div className="flex shrink-0 items-center gap-1">
                      <button
                        type="button"
                        disabled={idx === 0}
                        aria-label={t(`上移 ${displayLabel}`, `Move ${displayLabel} up`)}
                        onClick={(e) => {
                          e.stopPropagation();
                          moveTabByOffset(item.id, -1);
                        }}
                        className="inline-flex size-8 items-center justify-center rounded-full bg-[var(--m-surface)] text-[var(--m-ink)] shadow-2xs disabled:opacity-30"
                      >
                        <ArrowUp size={14} />
                      </button>
                      <button
                        type="button"
                        disabled={idx === orderedTabs.length - 1}
                        aria-label={t(`下移 ${displayLabel}`, `Move ${displayLabel} down`)}
                        onClick={(e) => {
                          e.stopPropagation();
                          moveTabByOffset(item.id, 1);
                        }}
                        className="inline-flex size-8 items-center justify-center rounded-full bg-[var(--m-surface)] text-[var(--m-ink)] shadow-2xs disabled:opacity-30"
                      >
                        <ArrowDown size={14} />
                      </button>
                    </div>
                  ) : null}
                </div>
              );
            })}
          </div>
        </div>

        <div className="my-5 h-px bg-[var(--m-border)]" />

        {/* Accent Quick Action: Explore curated Ideas */}
        <div>
          <button
            type="button"
            onClick={() => {
              void hapticTap('light');
              navigate('/ideas');
              onClose();
            }}
            className="flex w-full items-center gap-3 py-1 text-left text-[15.5px] font-semibold text-[var(--m-action-link)] active:opacity-70"
          >
            <PlusSquare size={20} strokeWidth={1.9} />
            <span>{t('探索新灵感', 'Explore ideas')}</span>
          </button>
          <p className="mt-2 text-[13px] leading-relaxed text-[var(--m-ink-tertiary)]">
            {t(
              `随时让 ${assistantDisplayName} 帮你整理电脑文件、调研专题或定时推送，长按上方标签可定制底部顺序。`,
              `Browse ready-to-run workflows for ${assistantDisplayName}, or long-press any tab above to reorder.`,
            )}
          </p>
        </div>
      </div>

      {/* Fixed Bottom 3-Control Bar (Gear / Search Pill / Compose) */}
      <div className="flex shrink-0 items-center gap-2.5 pt-3">
        <button
          type="button"
          aria-label={
            hasAppUpdate ? t('打开设置（有可用更新）', 'Open settings (update available)') : t('打开设置', 'Open settings')
          }
          onClick={() => {
            void hapticTap('light');
            onClose();
            navigateWithTransition(navigate, '/settings', 'forward');
          }}
          className="relative inline-flex size-[46px] shrink-0 items-center justify-center rounded-full bg-[var(--m-surface-muted)] text-[var(--m-ink)] transition active:scale-95"
        >
          <Settings size={20} strokeWidth={1.85} />
          {hasAppUpdate ? (
            <span
              aria-hidden="true"
              className="absolute top-2 right-2 size-2.5 rounded-full bg-[var(--m-danger)] ring-2 ring-[var(--m-chrome)]"
            />
          ) : null}
        </button>

        <button
          type="button"
          aria-label={t('搜索', 'Search')}
          onClick={() => {
            void hapticTap('light');
            onClose();
            onOpenSearch();
          }}
          className="flex h-[46px] min-w-0 flex-1 items-center gap-2.5 rounded-full bg-[var(--m-surface-muted)] px-4 text-left text-[15px] text-[var(--m-ink-secondary)] transition active:scale-[0.99]"
        >
          <Search size={18} strokeWidth={1.9} className="shrink-0 text-[var(--m-ink)]" />
          <span className="truncate">{t('搜索', 'Search')}</span>
        </button>

        <button
          type="button"
          aria-label={t('开启新对话', 'New chat')}
          onClick={() => {
            void hapticTap('light');
            onClose();
            onRequestNewChat();
          }}
          className="inline-flex size-[46px] shrink-0 items-center justify-center rounded-full bg-[var(--m-surface-muted)] text-[var(--m-ink)] transition active:scale-95"
        >
          <SquarePen size={19} strokeWidth={1.85} />
        </button>
      </div>
    </aside>
  );
}
