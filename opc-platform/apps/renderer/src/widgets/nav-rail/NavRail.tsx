import { useEffect, useRef, useState } from 'react';
import {
  CalendarClock,
  LayoutGrid,
  MessageCircle,
  Settings,
  Smartphone,
} from 'lucide-react';
import type { RemoteStatusView } from '@opc/shared/ipc';
import { useTranslation } from 'react-i18next';
import { useLocation, useNavigate } from 'react-router-dom';
import { assistantName, userName } from '@/entities/company/model/options';
import { useCompany, useCompanyProfile } from '@/entities/company/model/useCompany';
import { Avatar } from '@/entities/agent/ui/Avatar';
import { cn } from '@/shared/lib/cn';
import { BuddyMark } from '@/shared/ui/BuddyMark';
import { emitBuddySignal } from '@/shared/ui/buddyEvents';
import { IdentityPopover } from '@/widgets/title-bar/IdentityPopover';
import { hasPendingUpdateBadge, useAppUpdates } from '@/features/updates/model/useAppUpdates';
import { appendShortcutHint } from '@/shared/shortcuts/matcher';
import { useEffectiveShortcuts } from '@/shared/shortcuts/useShortcuts';

export function NavRail() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const location = useLocation();
  const [identityOpen, setIdentityOpen] = useState(false);
  const [brandPulseCount, setBrandPulseCount] = useState(0);
  const [brandBouncing, setBrandBouncing] = useState(false);
  const brandBounceTimerRef = useRef<number | null>(null);
  const identityRef = useRef<HTMLDivElement>(null);
  const profile = useCompanyProfile();
  const updateProfile = useCompany((state) => state.update);
  const name = userName(profile, t('company.userFallback'));
  const currentAssistantName = assistantName(profile, t('company.assistantFallback'));
  const chatActive = location.pathname.startsWith('/chat') || location.pathname === '/';
  const schedulesActive = location.pathname.startsWith('/schedules');
  const libraryActive = location.pathname.startsWith('/library');
  const isSettingsRoute = location.pathname.startsWith('/settings');
  const remoteActive =
    isSettingsRoute && new URLSearchParams(location.search).get('page') === 'remote';
  const settingsActive = isSettingsRoute && !remoteActive;
  const [remoteStatus, setRemoteStatus] = useState<RemoteStatusView | null>(null);
  const updateSnapshot = useAppUpdates((state) => state.snapshot);
  const showUpdateDot = hasPendingUpdateBadge(updateSnapshot);
  const shortcuts = useEffectiveShortcuts();

  useEffect(() => {
    const api = typeof window !== 'undefined' ? window.opc?.remote : undefined;
    if (!api) return undefined;
    let active = true;
    void api
      .getStatus()
      .then((status) => {
        if (active) setRemoteStatus(status);
      })
      .catch(() => undefined);
    const unsubChanged = api.onChanged((status) => {
      if (active) setRemoteStatus(status);
    });
    return () => {
      active = false;
      unsubChanged();
    };
  }, []);

  const remotePendingCount = remoteStatus?.pendingPairings.length ?? 0;
  const remoteOnlineCount = remoteStatus?.onlineDeviceIds.length ?? 0;
  const remoteRelayUpdate = Boolean(remoteStatus?.relayUpdateAvailable);
  const remoteTooltip =
    remotePendingCount > 0
      ? t('nav.remotePendingPairing', { count: remotePendingCount })
      : remoteOnlineCount > 0
        ? t('nav.remoteOnline', { count: remoteOnlineCount })
        : remoteRelayUpdate
          ? t('nav.remoteRelayUpdate')
          : t('nav.remote');
  const remoteDotClass =
    remotePendingCount > 0
      ? 'bg-warning'
      : remoteOnlineCount > 0
        ? 'bg-emerald-500'
        : remoteRelayUpdate
          ? 'bg-accent'
          : null;

  useEffect(() => {
    return () => {
      if (brandBounceTimerRef.current !== null) {
        window.clearTimeout(brandBounceTimerRef.current);
      }
    };
  }, []);

  const handleBrandClick = () => {
    navigate('/chat');
    emitBuddySignal({ kind: 'brand-summon' });
    setBrandBouncing(false);
    setBrandPulseCount((count) => count + 1);
    window.requestAnimationFrame(() => {
      setBrandBouncing(true);
    });
    if (brandBounceTimerRef.current !== null) {
      window.clearTimeout(brandBounceTimerRef.current);
    }
    brandBounceTimerRef.current = window.setTimeout(() => {
      brandBounceTimerRef.current = null;
      setBrandBouncing(false);
    }, 540);
  };

  useEffect(() => {
    if (!identityOpen) return;
    const onPointerDown = (event: PointerEvent) => {
      if (!identityRef.current?.contains(event.target as Node)) setIdentityOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setIdentityOpen(false);
    };
    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [identityOpen]);

  return (
    <aside className="buddy-rail relative z-40 flex w-[64px] shrink-0 flex-col items-center justify-between py-3.5 select-none">
      <div className="flex flex-col items-center">
        <div className="buddy-traffic mb-4 flex items-center gap-[6px]" aria-hidden>
          <span className="size-[10px] rounded-full bg-[#ff5f57]" />
          <span className="size-[10px] rounded-full bg-[#febc2e]" />
          <span className="size-[10px] rounded-full bg-[#28c840]" />
        </div>
        <button
          type="button"
          onClick={handleBrandClick}
          className={cn(
            'buddy-brand-btn relative flex size-9 items-center justify-center rounded-xl transition hover:bg-surface-hover',
            brandBouncing && 'buddy-brand-bouncing',
          )}
          title={currentAssistantName}
          aria-label={currentAssistantName}
        >
          {brandBouncing ? (
            <span
              key={brandPulseCount}
              className="buddy-brand-ring pointer-events-none absolute inset-0 rounded-xl"
              aria-hidden
            />
          ) : null}
          <span className="buddy-brand-inner inline-flex">
            <BuddyMark size="sm" animated={false} />
          </span>
        </button>
        <div className="mt-4 flex flex-col items-center gap-2">
          <button
            type="button"
            onClick={() => navigate('/chat')}
            aria-label={t('nav.im')}
            aria-current={chatActive ? 'page' : undefined}
            title={appendShortcutHint(t('nav.im'), shortcuts.goChat)}
            className={cn('buddy-rail-button relative', chatActive && 'buddy-rail-button-active')}
          >
            <MessageCircle size={19} strokeWidth={1.75} />
          </button>
          <button
            type="button"
            onClick={() => navigate('/schedules')}
            aria-label={t('nav.schedules')}
            aria-current={schedulesActive ? 'page' : undefined}
            title={appendShortcutHint(t('nav.schedules'), shortcuts.goSchedules)}
            className={cn('buddy-rail-button relative', schedulesActive && 'buddy-rail-button-active')}
          >
            <CalendarClock size={18} strokeWidth={1.75} />
          </button>
          <button
            type="button"
            onClick={() => navigate('/library')}
            aria-label={t('nav.library')}
            aria-current={libraryActive ? 'page' : undefined}
            title={t('nav.library')}
            className={cn('buddy-rail-button relative', libraryActive && 'buddy-rail-button-active')}
          >
            <LayoutGrid size={18} strokeWidth={1.75} />
          </button>
        </div>
      </div>

      <div className="relative flex flex-col items-center gap-2">
        <button
          type="button"
          onClick={() => navigate('/settings?page=remote')}
          aria-label={t('nav.remote')}
          aria-current={remoteActive ? 'page' : undefined}
          title={remoteTooltip}
          className={cn('buddy-rail-button relative', remoteActive && 'buddy-rail-button-active')}
        >
          <Smartphone size={18} strokeWidth={1.75} />
          {remoteDotClass ? (
            <span
              aria-hidden
              className={cn(
                'absolute right-2 top-2 size-2 rounded-full ring-2 ring-surface',
                remoteDotClass,
              )}
            />
          ) : null}
        </button>
        <button
          type="button"
          onClick={() => navigate('/settings')}
          aria-label={t('common.settings')}
          aria-current={settingsActive ? 'page' : undefined}
          title={appendShortcutHint(t('common.settings'), shortcuts.goSettings)}
          className={cn('buddy-rail-button buddy-settings-button relative', settingsActive && 'buddy-rail-button-active')}
        >
          <Settings size={18} strokeWidth={1.75} />
          {showUpdateDot ? (
            <span
              aria-hidden
              className="absolute right-2 top-2 size-2 rounded-full bg-accent ring-2 ring-surface"
            />
          ) : null}
        </button>
        <div ref={identityRef} className="relative">
          <button
            type="button"
            data-testid="identity-trigger"
            onClick={() => setIdentityOpen((open) => !open)}
            aria-label={t('titleBar.profile')}
            aria-expanded={identityOpen}
            className="flex rounded-full border border-line shadow-card transition hover:ring-2 hover:ring-accent/25"
          >
            <Avatar name={name} src={profile.userAvatar} size="sm" className="size-8" />
          </button>
          {identityOpen ? (
            <IdentityPopover
              profile={profile}
              onRename={(next) => void updateProfile({ userName: next })}
            />
          ) : null}
        </div>
      </div>
    </aside>
  );
}
