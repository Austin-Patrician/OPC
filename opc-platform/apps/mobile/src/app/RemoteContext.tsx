import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import {
  applyWorkerProgressToThreads,
  type ActiveThreadProgress,
} from '@opc/shared/buddyActions';
import type { CompanyProfile, Message, WorkTask, WorkerProgressEvent } from '@opc/shared/domain';
import type { ResolvedTheme } from '@opc/shared/themePresets';
import type { ChatMessagePage, ChatSnapshot } from '@opc/shared/ipc';
import type { RemoteBrowserTakeoverState } from '@opc/remote-protocol';
import {
  loadMobilePrefs,
  loadPairedHost,
  saveMobilePrefs,
  type MobilePrefs,
} from '../transport/endpointManager';
import { RemoteOpcBridge, type ConnectionSnapshot } from '../transport/remoteOpcBridge';
import {
  isAndroidNative,
  notifyMobileAlert,
  setAndroidKeepAlive,
  setHapticsPreference,
  subscribeAndroidKeyboard,
  subscribeAndroidLifecycle,
} from '../native/androidBridge';
import { applyMobileAppearance } from '../styles/mobileAppearance';
import { ensureMobileFontLoaded } from '../styles/mobileFontLoader';

export interface IncomingSharePayload {
  text?: string;
  url?: string;
  fileName?: string;
  mimeType?: string;
  dataBase64?: string;
}

interface RemoteContextValue {
  bridge: RemoteOpcBridge;
  connection: ConnectionSnapshot;
  chatSnapshot: ChatSnapshot | null;
  companyProfile: CompanyProfile | null;
  assistantDisplayName: string;
  tasks: WorkTask[];
  progress: WorkerProgressEvent | null;
  activeThreads: Readonly<Record<string, ActiveThreadProgress>>;
  browserTakeover: RemoteBrowserTakeoverState;
  prefs: MobilePrefs;
  resolvedTheme: ResolvedTheme;
  keyboardOpen: boolean;
  pendingShare: IncomingSharePayload | null;
  consumePendingShare: () => void;
  updatePrefs: (patch: Partial<MobilePrefs>) => void;
  refreshChat: () => Promise<void>;
  loadOlderMessages: (conversationId: string) => Promise<number>;
  loadingOlder: boolean;
  refreshTasks: () => Promise<void>;
  signalBuddyTyping: () => void;
  signalBuddySent: () => void;
}

const RemoteContext = createContext<RemoteContextValue | null>(null);
const BuddyListeningContext = createContext(false);

export function RemoteProvider({ children }: { children: ReactNode }) {
  const bridge = useMemo(() => new RemoteOpcBridge(), []);
  const [connection, setConnection] = useState<ConnectionSnapshot>(() => bridge.getState());
  const [chatSnapshot, setChatSnapshot] = useState<ChatSnapshot | null>(null);
  const [hostProfile, setHostProfile] = useState<{ hostId: string; profile: CompanyProfile } | null>(null);
  const [tasks, setTasks] = useState<WorkTask[]>([]);
  const [progress, setProgress] = useState<WorkerProgressEvent | null>(null);
  const [activeThreads, setActiveThreads] = useState<Record<string, ActiveThreadProgress>>({});
  const [browserTakeover, setBrowserTakeover] = useState<RemoteBrowserTakeoverState>({ active: false });
  const [prefs, setPrefs] = useState<MobilePrefs>(() => loadMobilePrefs());
  const [resolvedTheme, setResolvedTheme] = useState<ResolvedTheme>(() =>
    applyMobileAppearance(loadMobilePrefs()),
  );
  const [buddyListening, setBuddyListening] = useState(false);
  const [keyboardOpen, setKeyboardOpen] = useState(false);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [pendingShare, setPendingShare] = useState<IncomingSharePayload | null>(null);
  const prefsRef = useRef(prefs);
  prefsRef.current = prefs;
  const baseViewportHeightRef = useRef(
    typeof window !== 'undefined' ? window.innerHeight : 0,
  );
  const listenTimerRef = useRef<number | null>(null);
  const profileRequestRef = useRef(0);
  const prependedMessagesRef = useRef<Map<string, Message[]>>(new Map());
  const exhaustedOlderRef = useRef<Set<string>>(new Set());

  const applySnapshot = useCallback((rawSnap: ChatSnapshot) => {
    const mergeConv = (snap: ChatSnapshot): ChatSnapshot => {
      let changed = false;
      const conversations = snap.conversations.map((conv) => {
        const extra = prependedMessagesRef.current.get(conv.id);
        if (!extra || extra.length === 0) return conv;
        changed = true;
        const existingIds = new Set(conv.messages.map((m) => m.id));
        const older = extra.filter((m) => !existingIds.has(m.id));
        return { ...conv, messages: [...older, ...conv.messages] };
      });
      const hasOlder = { ...snap.hasOlderMessagesByConversation };
      for (const convId of exhaustedOlderRef.current) {
        if (convId in hasOlder) hasOlder[convId] = false;
      }
      return changed || exhaustedOlderRef.current.size > 0
        ? { ...snap, conversations, hasOlderMessagesByConversation: hasOlder }
        : snap;
    };

    setChatSnapshot((prev) => {
      const merged = mergeConv(rawSnap);
      if (
        prev &&
        document.visibilityState !== 'visible' &&
        prefsRef.current.notificationsEnabled
      ) {
        const prevCount = prev.conversations.reduce((n, c) => n + c.messages.length, 0);
        const nextCount = merged.conversations.reduce((n, c) => n + c.messages.length, 0);
        if (nextCount > prevCount) {
          const latestConv = merged.conversations[0];
          const latestMsg = latestConv?.messages[latestConv.messages.length - 1];
          const hasApproval = Boolean(
            latestMsg?.content?.some(
              (b) => (b.type === 'approval' || b.type === 'workflow') && b.state === 'pending',
            ),
          );
          if (!prefsRef.current.notifyApprovalsOnly || hasApproval) {
            void notifyMobileAlert({
              title: hasApproval ? 'Buddy 需要你确认' : 'Buddy 发来新回复',
              body: latestMsg?.text || '点击查看最新进展',
              urgent: hasApproval,
            });
          }
        }
      }
      return merged;
    });
  }, []);

  // Apply theme, palette, font scale, haptics & load required bundled font lazily.
  useEffect(() => {
    setHapticsPreference(prefs.hapticsEnabled);
    setResolvedTheme(applyMobileAppearance(prefs));
    void ensureMobileFontLoaded(prefs.fontFamily);
  }, [prefs]);

  // Listen to OS color-scheme changes while following system preference (MWG dark-mode).
  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return undefined;
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const onSchemeChange = () => {
      setResolvedTheme(applyMobileAppearance(prefs, { prefersDark: mq.matches }));
    };
    mq.addEventListener('change', onSchemeChange);
    return () => mq.removeEventListener('change', onSchemeChange);
  }, [prefs]);

  // Keep storage sync across windows if opened in browser tabs.
  useEffect(() => {
    const onStorage = (e: StorageEvent) => {
      if (e.key === 'buddy.mobile.prefs.v1') {
        setPrefs(loadMobilePrefs());
      }
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, []);

  const syncViewportKeyboard = useCallback(() => {
    if (typeof window === 'undefined') return;
    const vvHeight = window.visualViewport?.height ?? window.innerHeight;
    const liveHeight = Math.min(window.innerHeight, vvHeight);
    baseViewportHeightRef.current = Math.max(
      baseViewportHeightRef.current,
      window.innerHeight,
      vvHeight,
    );
    const shrunk = baseViewportHeightRef.current - liveHeight > 140;
    setKeyboardOpen(shrunk);
    if (!shrunk) {
      window.scrollTo(0, 0);
    }
  }, []);

  // Track mobile soft keyboard visibility (both window/visualViewport resize + native @capacitor/keyboard).
  useEffect(() => {
    const vv = window.visualViewport;
    vv?.addEventListener('resize', syncViewportKeyboard, { passive: true });
    window.addEventListener('resize', syncViewportKeyboard, { passive: true });
    const unsubNative = subscribeAndroidKeyboard((open) => {
      setKeyboardOpen(open);
      if (!open) window.scrollTo(0, 0);
    });
    return () => {
      vv?.removeEventListener('resize', syncViewportKeyboard);
      window.removeEventListener('resize', syncViewportKeyboard);
      unsubNative();
    };
  }, [syncViewportKeyboard]);

  useEffect(() => {
    return () => {
      if (listenTimerRef.current !== null) window.clearTimeout(listenTimerRef.current);
    };
  }, []);

  const refreshCompanyProfile = useCallback(async () => {
    const { phase, host } = bridge.getState();
    if (phase !== 'connected' || !host) return;
    const request = ++profileRequestRef.current;
    const profile = await bridge.call<CompanyProfile>('company.get').catch(() => null);
    const current = bridge.getState();
    if (profile && request === profileRequestRef.current &&
      current.phase === 'connected' && current.host?.hostId === host.hostId) {
      setHostProfile({ hostId: host.hostId, profile });
    }
  }, [bridge]);

  useEffect(() => {
    const unsubState = bridge.subscribeState((next) => {
      setConnection(next);
      if (next.phase === 'offline') {
        setActiveThreads({});
      }
    });

    const unsubChat = bridge.on<ChatSnapshot>('chat:snapshot', (snap) => {
      applySnapshot(snap);
    });
    const unsubCompany = bridge.on('company:changed', () => void refreshCompanyProfile());

    const unsubProgress = bridge.on<WorkerProgressEvent>('work:progress', (evt) => {
      setProgress(evt);
      setActiveThreads((prev) => applyWorkerProgressToThreads(prev, evt));
    });

    const unsubTasks = bridge.on<WorkTask>('work:taskChanged', (updated) => {
      setTasks((prev) => {
        const idx = prev.findIndex((t) => t.id === updated.id);
        if (idx === -1) return [updated, ...prev].slice(0, 40);
        const copy = [...prev];
        copy[idx] = updated;
        return copy;
      });
    });

    const unsubTakeover = bridge.on<RemoteBrowserTakeoverState>('remoteBrowser:state', (state) => {
      setBrowserTakeover(state);
    });

    const saved = loadPairedHost();
    if (saved) {
      void bridge.connect(saved);
    }

    let resumeKeyboardTimer: number | null = null;
    const scheduleResumeKeyboardSync = () => {
      if (resumeKeyboardTimer !== null) window.clearTimeout(resumeKeyboardTimer);
      resumeKeyboardTimer = window.setTimeout(() => {
        resumeKeyboardTimer = null;
        syncViewportKeyboard();
      }, 120);
    };

    const unsubLifecycle = subscribeAndroidLifecycle({
      onResume: () => {
        scheduleResumeKeyboardSync();
        if (bridge.getState().phase === 'connected') {
          void refreshCompanyProfile();
        } else if (loadPairedHost()) {
          void bridge.reconnectNow();
        }
      },
      onNetworkOnline: () => {
        if (loadPairedHost()) {
          void bridge.reconnectNow();
        }
      },
      onShare: (payload) => {
        setPendingShare(payload);
      },
    });
    const onVisibility = () => {
      if (document.visibilityState === 'visible') {
        scheduleResumeKeyboardSync();
        if (!isAndroidNative()) void refreshCompanyProfile();
      }
    };
    document.addEventListener('visibilitychange', onVisibility);

    return () => {
      if (resumeKeyboardTimer !== null) window.clearTimeout(resumeKeyboardTimer);
      profileRequestRef.current += 1;
      unsubState();
      unsubChat();
      unsubCompany();
      unsubProgress();
      unsubTasks();
      unsubTakeover();
      unsubLifecycle();
      document.removeEventListener('visibilitychange', onVisibility);
      bridge.disconnect('offline');
    };
  }, [applySnapshot, bridge, refreshCompanyProfile, syncViewportKeyboard]);

  const refreshTasks = useCallback(async () => {
    if (bridge.getState().phase !== 'connected') return;
    const list = await bridge.call<WorkTask[]>('work.listTasks', { limit: 30 }).catch(() => null);
    if (Array.isArray(list)) setTasks(list);
  }, [bridge]);

  useEffect(() => {
    if (connection.phase !== 'connected') return;
    prependedMessagesRef.current.clear();
    exhaustedOlderRef.current.clear();
    void bridge
      .call<ChatSnapshot>('chat.getSnapshot')
      .then((snap) => applySnapshot(snap))
      .catch(() => undefined);
    void refreshCompanyProfile();
    void refreshTasks();
  }, [applySnapshot, bridge, connection.phase, refreshCompanyProfile, refreshTasks]);

  useEffect(() => {
    const activeHostName = connection.host?.hostName || 'Buddy Desktop';
    const shouldKeepAlive =
      prefs.keepAliveEnabled && Boolean(connection.host) && connection.phase !== 'unpaired';
    void setAndroidKeepAlive(shouldKeepAlive, activeHostName);
  }, [connection.host, connection.phase, prefs.keepAliveEnabled]);

  const signalBuddyTyping = useCallback(() => {
    setBuddyListening(true);
    if (listenTimerRef.current !== null) window.clearTimeout(listenTimerRef.current);
    listenTimerRef.current = window.setTimeout(() => {
      listenTimerRef.current = null;
      setBuddyListening(false);
    }, 1400);
  }, []);

  const signalBuddySent = useCallback(() => {
    if (listenTimerRef.current !== null) {
      window.clearTimeout(listenTimerRef.current);
      listenTimerRef.current = null;
    }
    setBuddyListening(false);
  }, []);

  const loadOlderMessages = useCallback(
    async (conversationId: string): Promise<number> => {
      if (loadingOlder || bridge.getState().phase !== 'connected') return 0;
      const conv = chatSnapshot?.conversations.find((c) => c.id === conversationId);
      const earliestId = conv?.messages[0]?.id;
      if (!earliestId) return 0;
      setLoadingOlder(true);
      try {
        const page = await bridge.call<ChatMessagePage>('chat.loadOlderMessages', {
          conversationId,
          beforeMessageId: earliestId,
        });
        const existingPrepended = prependedMessagesRef.current.get(conversationId) ?? [];
        const seenIds = new Set(existingPrepended.map((m) => m.id));
        const uniqueOlder = page.messages.filter((m) => !seenIds.has(m.id));
        prependedMessagesRef.current.set(conversationId, [...uniqueOlder, ...existingPrepended]);
        if (!page.hasMore) exhaustedOlderRef.current.add(conversationId);
        setChatSnapshot((prev) => {
          if (!prev) return prev;
          const conversations = prev.conversations.map((c) => {
            if (c.id !== conversationId) return c;
            const currentIds = new Set(c.messages.map((m) => m.id));
            const toInsert = uniqueOlder.filter((m) => !currentIds.has(m.id));
            return { ...c, messages: [...toInsert, ...c.messages] };
          });
          return {
            ...prev,
            conversations,
            hasOlderMessagesByConversation: {
              ...prev.hasOlderMessagesByConversation,
              [conversationId]: page.hasMore,
            },
          };
        });
        return page.messages.length;
      } finally {
        setLoadingOlder(false);
      }
    },
    [bridge, chatSnapshot?.conversations, loadingOlder],
  );

  const companyProfile = hostProfile?.hostId === connection.host?.hostId ? hostProfile?.profile ?? null : null;
  const assistantDisplayName = companyProfile?.assistantName?.trim() || 'Buddy';

  const value = useMemo<RemoteContextValue>(
    () => ({
      bridge,
      connection,
      chatSnapshot,
      companyProfile,
      assistantDisplayName,
      tasks,
      progress,
      activeThreads,
      browserTakeover,
      prefs,
      resolvedTheme,
      keyboardOpen,
      pendingShare,
      consumePendingShare: () => setPendingShare(null),
      updatePrefs: (patch) => setPrefs(saveMobilePrefs(patch)),
      refreshChat: async () => {
        const snap = await bridge.call<ChatSnapshot>('chat.getSnapshot');
        applySnapshot(snap);
      },
      loadOlderMessages,
      loadingOlder,
      refreshTasks,
      signalBuddyTyping,
      signalBuddySent,
    }),
    [
      activeThreads,
      applySnapshot,
      assistantDisplayName,
      bridge,
      browserTakeover,
      chatSnapshot,
      companyProfile,
      connection,
      keyboardOpen,
      loadOlderMessages,
      loadingOlder,
      pendingShare,
      prefs,
      progress,
      refreshTasks,
      resolvedTheme,
      signalBuddySent,
      signalBuddyTyping,
      tasks,
    ],
  );

  return (
    <RemoteContext.Provider value={value}>
      <BuddyListeningContext.Provider value={buddyListening}>{children}</BuddyListeningContext.Provider>
    </RemoteContext.Provider>
  );
}

export function useBuddyListening(): boolean {
  return useContext(BuddyListeningContext);
}

export function useRemote(): RemoteContextValue {
  const ctx = useContext(RemoteContext);
  if (!ctx) throw new Error('useRemote 必须在 RemoteProvider 内使用');
  return ctx;
}
