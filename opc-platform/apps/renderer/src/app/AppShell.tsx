import { useLocation, useNavigate, useOutlet } from 'react-router-dom';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { AssistantActivity, BuddyOverlayState, RemoteBrowserTakeoverView } from '@opc/shared/ipc';
import { useCompanySync } from '@/entities/company/model/useCompany';
import { useBillingSync } from '@/entities/billing/model/useBilling';
import { BackgroundLayer } from '@/shared/ui/BackgroundLayer';
import { FestivalAmbientLayer } from '@/shared/ui/FestivalAmbientLayer';
import { useUiPrefs } from '@/shared/prefs/useUiPrefs';
import { useResolvedFestivalTheme } from '@/shared/theme/useResolvedFestivalTheme';
import { subscribeBuddySignal } from '@/shared/ui/buddyEvents';
import { NavRail } from '@/widgets/nav-rail/NavRail';
import { TitleBar } from '@/widgets/title-bar/TitleBar';
import { BuddyCompanion } from '@/widgets/buddy-companion/BuddyCompanion';
import { ChatSearchModal } from '@/features/chat/ui/ChatSearchModal';
import { NewChatConfirmModal } from '@/features/chat/ui/NewChatConfirmModal';
import { OfficePreviewModal } from '@/features/doc-preview/ui/OfficePreviewModal';
import { SelectionTranslateLayer } from '@/features/translation/ui/SelectionTranslateLayer';
import { useAppUpdatesSync } from '@/features/updates/model/useAppUpdates';
import { AppUpdateModal } from '@/features/updates/ui/AppUpdateModal';
import { useOnboardingOpen } from '@/features/onboarding/model/onboardingStore';
import { useAppShortcuts } from '@/shared/shortcuts/useAppShortcuts';
import { useShortcutsSync } from '@/shared/shortcuts/useShortcuts';

const DARK_MEDIA_QUERY = '(prefers-color-scheme: dark)';

/**
 * One rounded desktop window contains the navigation rail and routed content.
 * The title bar belongs to the content column so it doesn't split the rail away
 * from the page. `min-h-0` keeps chat scrolling independent from the composer.
 */
export function AppShell() {
  const location = useLocation();
  const navigate = useNavigate();
  const isChat = location.pathname.startsWith('/chat') || location.pathname === '/';
  const isSettings = location.pathname.startsWith('/settings');
  const [searchOpen, setSearchOpen] = useState(false);
  const [newChatOpen, setNewChatOpen] = useState(false);
  const [chatActivity, setChatActivity] = useState<AssistantActivity>();
  const [welcomeVisible, setWelcomeVisible] = useState(false);
  const [remoteTakeover, setRemoteTakeover] = useState<RemoteBrowserTakeoverView>({ active: false });
  const outlet = useOutlet({ setChatActivity, setWelcomeVisible });
  // Keep the chat subtree mounted so Virtuoso retains its measured rows and scroll position.
  const cachedChatOutlet = useRef<ReactNode>(null);
  if (isChat && outlet) cachedChatOutlet.current = outlet;
  useCompanySync();
  useBillingSync();
  useAppUpdatesSync();
  useShortcutsSync();
  const background = useUiPrefs((state) => state.background);
  const themeMode = useUiPrefs((state) => state.themeMode);
  const locale = useUiPrefs((state) => state.locale);
  const festivalTheme = useResolvedFestivalTheme();
  const buddyCompanion = useUiPrefs((state) => state.buddyCompanion);
  const updateBuddyCompanion = useUiPrefs((state) => state.updateBuddyCompanion);
  const [prefersDark, setPrefersDark] = useState(
    () => typeof window !== 'undefined' && Boolean(window.matchMedia?.(DARK_MEDIA_QUERY).matches),
  );
  const isChatRef = useRef(isChat);
  isChatRef.current = isChat;

  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return undefined;
    const media = window.matchMedia(DARK_MEDIA_QUERY);
    const onChange = (event: MediaQueryListEvent) => setPrefersDark(event.matches);
    media.addEventListener('change', onChange);
    return () => media.removeEventListener('change', onChange);
  }, []);

  const resolvedTheme: 'light' | 'dark' =
    themeMode === 'dark' || (themeMode === 'system' && prefersDark) ? 'dark' : 'light';
  const useDesktopBuddyOverlay = Boolean(window.opc?.buddy) && buddyCompanion.desktopFloat;

  useEffect(() => {
    const bridge = window.opc?.buddy;
    if (!bridge) return;
    const payload: BuddyOverlayState = {
      enabled: buddyCompanion.enabled,
      desktopFloat: buddyCompanion.desktopFloat,
      alwaysOnTop: buddyCompanion.alwaysOnTop,
      size: buddyCompanion.size,
      dock: buddyCompanion.dock,
      ...(buddyCompanion.peekSide ? { peekSide: buddyCompanion.peekSide } : {}),
      bubbles: buddyCompanion.bubbles,
      anchorPosition: buddyCompanion.position,
      screenPosition: buddyCompanion.screenPosition,
      hidden: isChat && welcomeVisible,
      isOnChatPage: isChat,
      ...(chatActivity ? { activity: chatActivity } : {}),
      theme: resolvedTheme,
      festivalTheme,
      locale,
    };
    void bridge.syncState(payload);
  }, [buddyCompanion, chatActivity, festivalTheme, isChat, locale, resolvedTheme, welcomeVisible]);

  useEffect(() => {
    if (!useDesktopBuddyOverlay) return undefined;
    const bridge = window.opc?.buddy;
    if (!bridge) return undefined;
    let lastVoiceState: 'idle' | 'recording' | 'transcribing' | null = null;
    return subscribeBuddySignal((signal) => {
      if (
        signal.kind === 'typing' ||
        signal.kind === 'file-drag' ||
        signal.kind === 'file-drop' ||
        signal.kind === 'sent' ||
        signal.kind === 'brand-summon' ||
        signal.kind === 'tts'
      ) {
        void bridge.emitSignal(signal);
        return;
      }
      if (signal.kind === 'voice' && signal.state !== lastVoiceState) {
        lastVoiceState = signal.state;
        void bridge.emitSignal({ kind: 'voice', state: signal.state });
      }
    });
  }, [useDesktopBuddyOverlay]);

  useEffect(() => {
    const bridge = window.opc?.buddy;
    if (!bridge) return undefined;
    const unsubPrefs = bridge.onPrefsPatch((patch) => {
      updateBuddyCompanion(patch);
    });
    const unsubNav = bridge.onNavigate((route) => {
      if (route && route !== location.pathname) {
        navigate(route);
      }
    });
    return () => {
      unsubPrefs();
      unsubNav();
    };
  }, [location.pathname, navigate, updateBuddyCompanion]);

  useEffect(() => {
    void window.opc?.notifications?.setContext({
      route: isChat ? 'chat' : 'other',
      locale,
    });
  }, [isChat, locale]);

  useEffect(() => {
    const onAction = window.opc?.notifications?.onAction;
    if (!onAction) return undefined;
    return onAction((event) => {
      if (event.target.kind === 'update') return;
      if (!isChatRef.current) {
        navigate('/chat');
      }
    });
  }, [navigate]);

  useEffect(() => {
    const remote = window.opc?.remote;
    if (!remote) return undefined;
    void remote.getStatus().then((status) => {
      if (status?.browserTakeover) setRemoteTakeover(status.browserTakeover);
    }).catch(() => undefined);
    return remote.onBrowserTakeover((state) => setRemoteTakeover(state));
  }, []);

  const onboardingOpen = useOnboardingOpen();
  useAppShortcuts({
    isChat,
    welcomeVisible,
    searchOpen,
    newChatOpen,
    disabled: onboardingOpen,
    resolvedTheme,
    onToggleSearch: () => setSearchOpen((open) => !open),
    onOpenNewChat: () => setNewChatOpen(true),
  });

  return (
    <div className="buddy-viewport relative isolate flex h-full w-full overflow-hidden">
      <BackgroundLayer
        background={background}
        isOpaqueRoute={!isChat && !isSettings}
      />
      <div className="buddy-desktop relative z-10 flex h-full min-h-0 w-full min-w-0 flex-col overflow-hidden">
        <div className="buddy-layout relative flex min-h-0 flex-1 overflow-hidden">
          <FestivalAmbientLayer
            festivalTheme={festivalTheme}
            activeRouteIsChat={isChat}
            hasTransparentCanvas={isChat || isSettings}
          />
          <NavRail />
          <div className="buddy-main relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
            <TitleBar
              floating={!isChat}
              searchEnabled={isChat}
              onToggleSearch={() => setSearchOpen((open) => !open)}
              newChatEnabled={isChat}
              newChatDisabled={welcomeVisible}
              onNewChat={() => setNewChatOpen(true)}
              showChatStatus={isChat}
              chatActivity={isChat ? chatActivity : undefined}
            />
            {remoteTakeover.active ? (
              <div className="z-30 flex items-center justify-between gap-3 border-b border-warning/30 bg-warning/10 px-4 py-1.5 text-xs text-ink">
                <span className="truncate font-medium">
                  安卓设备「{remoteTakeover.deviceName || remoteTakeover.deviceId}」正在远程操控浏览器
                  {remoteTakeover.url ? ` · ${remoteTakeover.url}` : ''}
                </span>
                <button
                  type="button"
                  onClick={() => void window.opc?.remote?.disconnectBrowserTakeover()}
                  className="shrink-0 rounded-md border border-danger/40 bg-surface px-2.5 py-0.5 text-xs font-medium text-danger hover:bg-danger/10"
                >
                  立即切断
                </button>
              </div>
            ) : null}
            <div className="relative z-10 flex min-h-0 flex-1 overflow-hidden">
              <div className="relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
                <div
                  aria-hidden={!isChat}
                  inert={!isChat}
                  className={`absolute inset-0 flex min-h-0 min-w-0 flex-col overflow-hidden ${isChat ? 'visible' : 'invisible pointer-events-none'}`}
                >
                  {isChat ? outlet : cachedChatOutlet.current}
                </div>
                {!isChat ? (
                  <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
                    {outlet}
                  </div>
                ) : null}
              </div>
            </div>
          </div>
        </div>
        {!useDesktopBuddyOverlay ? (
          <BuddyCompanion
            activity={chatActivity}
            hidden={isChat && welcomeVisible}
            isOnChatPage={isChat}
          />
        ) : null}
      </div>
      {searchOpen ? <ChatSearchModal onClose={() => setSearchOpen(false)} /> : null}
      {newChatOpen ? <NewChatConfirmModal onClose={() => setNewChatOpen(false)} /> : null}
      <AppUpdateModal />
      <OfficePreviewModal />
      <SelectionTranslateLayer />
    </div>
  );
}
