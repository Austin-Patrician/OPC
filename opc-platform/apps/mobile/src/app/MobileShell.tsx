import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useId,
  useRef,
  useState,
} from 'react';
import { Loader2, RefreshCw, WifiOff } from 'lucide-react';
import { Outlet, useLocation, useNavigate } from 'react-router-dom';
import { BuddyHeaderStage } from '../components/BuddyHeaderStage';
import { MobileNavigationDrawer } from '../components/MobileNavigationDrawer';
import { MobileSearchSheet } from '../components/MobileSearchSheet';
import { hapticTap } from '../native/androidBridge';
import { useMobileI18n } from '../shared/mobileI18n';
import { resolveConnectionBannerMode } from './MobileApp';
import { getOrderedTabs } from './mobileNavigation';
import { useRemote } from './RemoteContext';

const DockVisibleContext = createContext(false);
const OpenDrawerContext = createContext<() => void>(() => undefined);

export function useDockVisible(): boolean {
  return useContext(DockVisibleContext);
}

export function useOpenDrawer(): () => void {
  return useContext(OpenDrawerContext);
}

export function shouldShowBottomDock(input: {
  pathname: string;
  navMode: 'drawer' | 'dock';
  keyboardOpen: boolean;
}): boolean {
  if (input.navMode !== 'dock' || input.keyboardOpen) return false;
  if (input.pathname.startsWith('/settings')) return false;
  return true;
}

export function MobileShell() {
  const location = useLocation();
  const navigate = useNavigate();
  const { bridge, connection, outbox = [], prefs, keyboardOpen, refreshChat } = useRemote();
  const { isEn, t } = useMobileI18n();
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [bannerGraceElapsed, setBannerGraceElapsed] = useState(false);
  const [bannerStalled, setBannerStalled] = useState(false);

  const stageContentRef = useRef<HTMLDivElement | null>(null);
  const confirmResetDialogRef = useRef<HTMLDialogElement | null>(null);
  const confirmTitleId = useId();
  const swipeRef = useRef<{ x: number; y: number; active: boolean; mode: 'open' | 'close' } | null>(
    null,
  );

  // Silent grace window (1.5s) hides fast Wi-Fi <-> 5G handovers; after 15s escalates to stalled pill.
  useEffect(() => {
    if (connection.phase === 'connected') {
      setBannerGraceElapsed(false);
      setBannerStalled(false);
      return undefined;
    }
    const graceTimer = window.setTimeout(() => setBannerGraceElapsed(true), 1_500);
    const stallTimer = window.setTimeout(() => setBannerStalled(true), 15_000);
    return () => {
      window.clearTimeout(graceTimer);
      window.clearTimeout(stallTimer);
    };
  }, [connection.phase]);

  const connectionBannerMode = resolveConnectionBannerMode({
    phase: connection.phase,
    networkOffline: Boolean(connection.networkOffline),
    graceElapsed: bannerGraceElapsed,
    stalled: bannerStalled,
  });
  const queuedCount = outbox.filter((item) => item.status !== 'failed').length;

  const closeDrawer = useCallback(() => setDrawerOpen(false), []);
  const openDrawer = useCallback(() => setDrawerOpen(true), []);

  // Lock background stage focus & assistive tech navigation while drawer is pushed open.
  useEffect(() => {
    const el = stageContentRef.current;
    if (el) el.inert = drawerOpen;
  }, [drawerOpen]);

  // Dismiss push-reveal drawer cleanly on Escape key.
  useEffect(() => {
    if (!drawerOpen || typeof document === 'undefined') return undefined;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        setDrawerOpen(false);
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [drawerOpen]);

  const onTouchStart = (e: React.TouchEvent<HTMLDivElement>) => {
    const t = e.touches[0];
    if (!t) return;
    if (!drawerOpen && t.clientX <= 28) {
      swipeRef.current = { x: t.clientX, y: t.clientY, active: true, mode: 'open' };
    } else if (drawerOpen) {
      swipeRef.current = { x: t.clientX, y: t.clientY, active: true, mode: 'close' };
    }
  };

  const onTouchMove = (e: React.TouchEvent<HTMLDivElement>) => {
    const start = swipeRef.current;
    const t = e.touches[0];
    if (!start?.active || !t) return;
    const dx = t.clientX - start.x;
    const dy = Math.abs(t.clientY - start.y);
    if (dy > 36) {
      swipeRef.current = null;
      return;
    }
    if (start.mode === 'open' && dx > 42) {
      swipeRef.current = null;
      setDrawerOpen(true);
    } else if (start.mode === 'close' && dx < -42) {
      swipeRef.current = null;
      setDrawerOpen(false);
    }
  };

  const onTouchEnd = () => {
    swipeRef.current = null;
  };

  const requestNewChat = useCallback(() => {
    confirmResetDialogRef.current?.showModal();
  }, []);

  const confirmResetChat = async () => {
    confirmResetDialogRef.current?.close();
    void hapticTap('medium');
    await bridge.call('chat.resetContext', { clearHistory: true }).catch(() => undefined);
    await refreshChat?.().catch(() => undefined);
    navigate('/chat');
  };

  const isChatRoute = location.pathname === '/' || location.pathname.startsWith('/chat');
  const isSchedulesRoute = location.pathname.startsWith('/schedules');
  const isIdeasRoute = location.pathname.startsWith('/ideas');
  const isLibraryRoute = location.pathname.startsWith('/library');
  const isSettingsOrHostRoute =
    location.pathname.startsWith('/settings') || location.pathname.startsWith('/host');

  const showDock = shouldShowBottomDock({
    pathname: location.pathname,
    navMode: prefs.navMode,
    keyboardOpen,
  });

  const orderedTabs = getOrderedTabs(prefs.tabOrder);

  const dockBackdropClass = isSettingsOrHostRoute
    ? 'bg-[var(--m-settings-bg)]'
    : 'bg-[var(--m-bg)]';

  return (
    <DockVisibleContext.Provider value={showDock}>
      <OpenDrawerContext.Provider value={openDrawer}>
        <div
          onTouchStart={onTouchStart}
          onTouchMove={onTouchMove}
          onTouchEnd={onTouchEnd}
          className="m-push-shell"
        >
          {/* Underlying Left Drawer (revealed smoothly when stage pushes right) */}
          <MobileNavigationDrawer
            open={drawerOpen}
            onClose={closeDrawer}
            onOpenSearch={() => setSearchOpen(true)}
            onRequestNewChat={requestNewChat}
          />

          {/* Foreground Push-Reveal Stage */}
          <div className="m-push-stage" data-drawer-open={drawerOpen ? 'true' : 'false'}>
            <div
              ref={stageContentRef}
              className="flex min-h-0 flex-1 flex-col overflow-hidden"
            >
              {!isSettingsOrHostRoute && !isLibraryRoute && !isIdeasRoute && !isSchedulesRoute ? (
                <BuddyHeaderStage
                  floating={isChatRoute}
                  surface="default"
                  drawerOpen={drawerOpen}
                  onOpenDrawer={openDrawer}
                  onRequestNewChat={requestNewChat}
                />
              ) : null}

              {connectionBannerMode !== 'hidden' ? (
                <div
                  role="status"
                  aria-live="polite"
                  className="pointer-events-none fixed inset-x-0 top-[calc(env(safe-area-inset-top,0px)+3.5rem)] z-30 flex justify-center px-3"
                >
                  <div className="m-float-pill pointer-events-auto inline-flex max-w-full items-center gap-2 rounded-full border border-[var(--m-border)] bg-[var(--m-surface)]/95 px-3.5 py-1.5 text-[12px] font-medium text-[var(--m-ink)] shadow-[var(--m-shadow-popover)] backdrop-blur-md">
                    {connectionBannerMode === 'offline' ? (
                      <>
                        <WifiOff size={13} className="shrink-0 text-[var(--m-danger)]" aria-hidden="true" />
                        <span className="truncate">
                          {queuedCount > 0
                            ? t(`网络已断开，${queuedCount} 条消息待发送`, `Offline · ${queuedCount} message(s) queued`)
                            : t('网络已断开，恢复后自动重连', 'Network offline · Will reconnect automatically')}
                        </span>
                      </>
                    ) : connectionBannerMode === 'stalled' ? (
                      <>
                        <span aria-hidden="true" className="size-1.5 shrink-0 rounded-full bg-[var(--m-warning)]" />
                        <span className="truncate">
                          {queuedCount > 0
                            ? t(`暂未连上桌面端 · ${queuedCount} 条待发`, `Desktop unreachable · ${queuedCount} queued`)
                            : t('暂未连上桌面端', 'Desktop unreachable')}
                        </span>
                        <button
                          type="button"
                          onClick={() => {
                            void hapticTap('light');
                            void bridge.reconnectNow();
                          }}
                          className="inline-flex shrink-0 items-center gap-1 rounded-full bg-[var(--m-surface-muted)] px-2.5 py-0.5 text-[11.5px] font-semibold text-[var(--m-action-link)] active:scale-95"
                        >
                          <RefreshCw size={11} aria-hidden="true" />
                          {t('重试', 'Retry')}
                        </button>
                        {!location.pathname.startsWith('/host') ? (
                          <button
                            type="button"
                            onClick={() => {
                              void hapticTap('light');
                              navigate('/host');
                            }}
                            className="shrink-0 text-[11.5px] font-medium text-[var(--m-ink-secondary)] active:opacity-70"
                          >
                            {t('主机', 'Host')}
                          </button>
                        ) : null}
                      </>
                    ) : (
                      <>
                        <Loader2 size={13} className="shrink-0 animate-spin text-[var(--m-warning)]" aria-hidden="true" />
                        <span className="truncate">
                          {queuedCount > 0
                            ? t(`网络切换中，正在重连 · ${queuedCount} 条待发`, `Reconnecting · ${queuedCount} queued`)
                            : t('网络切换中，正在重连…', 'Switching network, reconnecting…')}
                        </span>
                        <button
                          type="button"
                          onClick={() => {
                            void hapticTap('light');
                            void bridge.reconnectNow();
                          }}
                          className="shrink-0 text-[11.5px] font-semibold text-[var(--m-action-link)] active:opacity-70"
                        >
                          {t('重试', 'Retry')}
                        </button>
                      </>
                    )}
                  </div>
                </div>
              ) : null}

              <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
                <Outlet />
              </div>

              {/* Open Borderless 5-Icon Bottom Bar (Meta Muse Attachment 1) */}
              {showDock ? (
                <div className={`mobile-safe-bottom shrink-0 pt-0.5 ${dockBackdropClass}`}>
                  <nav
                    aria-label={t('底部菜单栏', 'Bottom bar')}
                    className="m-bottom-nav mx-auto grid h-[52px] w-full max-w-md grid-cols-5 items-center px-2"
                  >
                    {orderedTabs.map((tab) => {
                      const active =
                        tab.path === '/chat'
                          ? isChatRoute
                          : location.pathname.startsWith(tab.path);
                      const Icon = tab.icon;
                      const showHostAlert = tab.id === 'host' && connection.phase !== 'connected';
                      const ariaTabLabel = isEn ? tab.shortLabelEn : tab.shortLabel;
                      return (
                        <button
                          key={tab.id}
                          type="button"
                          aria-label={ariaTabLabel}
                          aria-current={active ? 'page' : undefined}
                          onClick={() => {
                            void hapticTap('light');
                            navigate(tab.path);
                          }}
                          className={`mobile-touch-target relative flex h-[48px] items-center justify-center rounded-2xl transition-transform duration-150 active:scale-92 ${
                            active
                              ? 'text-[var(--m-ink)]'
                              : 'text-[var(--m-ink-tertiary)] hover:text-[var(--m-ink-secondary)]'
                          }`}
                        >
                          <Icon
                            size={23}
                            strokeWidth={active ? 2.2 : 1.75}
                            fill={
                              active && (tab.id === 'chat' || tab.id === 'ideas')
                                ? 'currentColor'
                                : 'none'
                            }
                            aria-hidden="true"
                          />
                          {showHostAlert ? (
                            <span
                              aria-hidden="true"
                              className="absolute top-2.5 right-[26%] size-1.5 rounded-full bg-[var(--m-warning)] ring-2 ring-[var(--m-bg)]"
                            />
                          ) : null}
                        </button>
                      );
                    })}
                  </nav>
                </div>
              ) : null}
            </div>

            {drawerOpen ? (
              <button
                type="button"
                aria-label={t('收起导航菜单', 'Close navigation drawer')}
                onClick={closeDrawer}
                className="m-push-scrim"
              />
            ) : null}
          </div>
        </div>

        <MobileSearchSheet open={searchOpen} onClose={() => setSearchOpen(false)} />

        {/* Shared Confirm New Chat Modal */}
        <dialog
          ref={confirmResetDialogRef}
          aria-labelledby={confirmTitleId}
          onClick={(e) => {
            const dialog = confirmResetDialogRef.current;
            if (!dialog) return;
            const rect = dialog.getBoundingClientRect();
            const inside =
              e.clientX >= rect.left &&
              e.clientX <= rect.right &&
              e.clientY >= rect.top &&
              e.clientY <= rect.bottom;
            if (!inside) dialog.close();
          }}
          onClose={() => {
            if (confirmResetDialogRef.current) confirmResetDialogRef.current.returnValue = '';
          }}
          className="m-auto w-[calc(100%-2.5rem)] max-w-sm rounded-[24px] bg-[var(--m-surface)] p-5 text-[var(--m-ink)] shadow-[var(--m-shadow-popover)] backdrop:bg-black/45"
        >
          <h1 id={confirmTitleId} className="text-base font-semibold">
            {t('开启新对话？', 'Start a new chat?')}
          </h1>
          <p className="mt-1.5 text-xs leading-relaxed text-[var(--m-ink-secondary)]">
            {t(
              '将开启一轮全新会话并清空当前对话窗口展示（桌面端长期记忆与产出文件都会完整保留）。',
              'Clears the current chat screen for a fresh thread. Your desktop memory and saved Library files stay intact.',
            )}
          </p>
          <div className="mt-4 flex items-center justify-end gap-2">
            <button
              type="button"
              autoFocus
              onClick={() => confirmResetDialogRef.current?.close()}
              className="mobile-touch-target rounded-full bg-[var(--m-surface-muted)] px-4 text-xs font-medium text-[var(--m-ink)]"
            >
              {t('保留当前', 'Keep current')}
            </button>
            <button
              type="button"
              onClick={() => void confirmResetChat()}
              className="mobile-touch-target rounded-full bg-[var(--m-primary-bg)] px-4 text-xs font-semibold text-[var(--m-primary-text)]"
            >
              {t('开启新对话', 'New chat')}
            </button>
          </div>
        </dialog>
      </OpenDrawerContext.Provider>
    </DockVisibleContext.Provider>
  );
}
