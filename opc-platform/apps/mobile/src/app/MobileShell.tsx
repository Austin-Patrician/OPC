import { useRef, useState } from 'react';
import { CalendarClock, MessageCircle, SlidersHorizontal } from 'lucide-react';
import { Outlet, useLocation, useNavigate } from 'react-router-dom';
import { useRemote } from './RemoteContext';
import { BuddyHeaderStage } from '../components/BuddyHeaderStage';
import { MobileNavigationDrawer } from '../components/MobileNavigationDrawer';

const DOCK_TABS = [
  { path: '/chat', label: '对话', icon: MessageCircle },
  { path: '/schedules', label: '计划', icon: CalendarClock },
  { path: '/settings', label: '设置', icon: SlidersHorizontal },
] as const;

export function MobileShell() {
  const location = useLocation();
  const navigate = useNavigate();
  const { prefs, keyboardOpen } = useRemote();
  const [drawerOpen, setDrawerOpen] = useState(false);

  const edgeSwipeRef = useRef<{ x: number; y: number; active: boolean } | null>(null);

  const onTouchStart = (e: React.TouchEvent<HTMLDivElement>) => {
    if (drawerOpen) return;
    const t = e.touches[0];
    if (!t || t.clientX > 28) return;
    edgeSwipeRef.current = { x: t.clientX, y: t.clientY, active: true };
  };

  const onTouchMove = (e: React.TouchEvent<HTMLDivElement>) => {
    const start = edgeSwipeRef.current;
    const t = e.touches[0];
    if (!start?.active || !t) return;
    const dx = t.clientX - start.x;
    const dy = Math.abs(t.clientY - start.y);
    if (dy > 32) {
      edgeSwipeRef.current = null;
      return;
    }
    if (dx > 42) {
      edgeSwipeRef.current = null;
      setDrawerOpen(true);
    }
  };

  const onTouchEnd = () => {
    edgeSwipeRef.current = null;
  };

  const showOptionalDock = prefs.navMode === 'dock' && !keyboardOpen;

  return (
    <div
      onTouchStart={onTouchStart}
      onTouchMove={onTouchMove}
      onTouchEnd={onTouchEnd}
      className="flex h-dvh w-full flex-col overflow-hidden bg-[var(--m-bg)] text-[var(--m-ink)]"
    >
      <BuddyHeaderStage drawerOpen={drawerOpen} onOpenDrawer={() => setDrawerOpen(true)} />

      <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
        <Outlet />
      </div>

      {showOptionalDock ? (
        <div className="mobile-safe-bottom pointer-events-none shrink-0 px-4 pt-1">
          <nav
            aria-label="底部悬浮导航"
            className="pointer-events-auto mx-auto grid max-w-xs grid-cols-3 rounded-2xl border border-[var(--m-border)] bg-[var(--m-surface)]/95 p-1 shadow-[var(--m-shadow-popover)] backdrop-blur-md"
          >
            {DOCK_TABS.map((tab) => {
              const active = location.pathname.startsWith(tab.path);
              const Icon = tab.icon;
              return (
                <button
                  key={tab.path}
                  type="button"
                  aria-current={active ? 'page' : undefined}
                  onClick={() => navigate(tab.path)}
                  className={`mobile-touch-target flex flex-col items-center justify-center gap-0.5 rounded-xl text-[11px] font-medium transition ${
                    active
                      ? 'bg-[var(--m-accent-soft)] text-[var(--m-accent-text)]'
                      : 'text-[var(--m-ink-tertiary)]'
                  }`}
                >
                  <Icon size={18} strokeWidth={active ? 2.2 : 1.75} aria-hidden="true" />
                  <span>{tab.label}</span>
                </button>
              );
            })}
          </nav>
        </div>
      ) : null}

      <MobileNavigationDrawer open={drawerOpen} onOpenChange={setDrawerOpen} />
    </div>
  );
}
