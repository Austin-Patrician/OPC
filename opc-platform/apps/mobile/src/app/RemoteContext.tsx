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
import type { ChatAttachmentRef, CompanyProfile, Message, WorkTask, WorkerProgressEvent } from '@opc/shared/domain';
import type { ResolvedTheme } from '@opc/shared/themePresets';
import type { ChatMessagePage, ChatSnapshot } from '@opc/shared/ipc';
import {
  applyChatDelta,
  type ChatDeltaPayload,
  type ChatSnapshotSyncResponse,
} from '@opc/remote-protocol';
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
import { invalidateHttpMediaUrls } from '../shared/mediaUrlCache';
import { applyMobileAppearance } from '../styles/mobileAppearance';
import { ensureMobileFontLoaded } from '../styles/mobileFontLoader';

export interface IncomingSharePayload {
  text?: string;
  url?: string;
  fileName?: string;
  mimeType?: string;
  dataBase64?: string;
}

export interface PendingOutboxItem {
  clientMessageId: string;
  conversationId?: string;
  text: string;
  attachments?: ChatAttachmentRef[];
  createdAt: number;
  status: 'queued' | 'sending' | 'failed';
  error?: string;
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
  prefs: MobilePrefs;
  resolvedTheme: ResolvedTheme;
  keyboardOpen: boolean;
  pendingShare: IncomingSharePayload | null;
  outbox: PendingOutboxItem[];
  enqueueOutgoingMessage: (input: {
    conversationId?: string;
    text: string;
    attachments?: ChatAttachmentRef[];
  }) => Promise<boolean>;
  retryOutboxItem: (clientMessageId: string) => void;
  cancelOutboxItem: (clientMessageId: string) => void;
  consumePendingShare: () => void;
  updatePrefs: (patch: Partial<MobilePrefs>) => void;
  refreshChat: (options?: { forceFull?: boolean }) => Promise<void>;
  loadOlderMessages: (conversationId: string) => Promise<number>;
  loadingOlder: boolean;
  refreshTasks: () => Promise<void>;
  signalBuddyTyping: () => void;
  signalBuddySent: () => void;
}

const OUTBOX_STORAGE_KEY = 'buddy.mobile.chat_outbox.v1';
const MAX_OUTBOX_ITEMS = 20;
const OUTBOX_MAX_AGE_MS = 24 * 60 * 60_000;

function createClientMessageId(): string {
  if (typeof globalThis.crypto?.randomUUID === 'function') {
    return `cmsg-${globalThis.crypto.randomUUID()}`;
  }
  return `cmsg-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

function loadPersistedOutbox(): PendingOutboxItem[] {
  try {
    const raw = globalThis.localStorage?.getItem(OUTBOX_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const cutoff = Date.now() - OUTBOX_MAX_AGE_MS;
    return parsed
      .filter(
        (item): item is PendingOutboxItem =>
          Boolean(item) &&
          typeof item.clientMessageId === 'string' &&
          typeof item.text === 'string' &&
          typeof item.createdAt === 'number' &&
          item.createdAt >= cutoff,
      )
      .slice(-MAX_OUTBOX_ITEMS)
      .map((item) => ({
        ...item,
        status: item.status === 'failed' ? 'failed' : 'queued',
      }));
  } catch {
    return [];
  }
}

function persistOutbox(items: readonly PendingOutboxItem[]): void {
  try {
    // Persist text-only queued items across app restarts (binary attachment refs are session-bound).
    const serializable = items
      .filter((item) => !item.attachments || item.attachments.length === 0)
      .slice(-MAX_OUTBOX_ITEMS)
      .map((item) => ({
        clientMessageId: item.clientMessageId,
        ...(item.conversationId ? { conversationId: item.conversationId } : {}),
        text: item.text,
        createdAt: item.createdAt,
        status: item.status === 'failed' ? 'failed' : 'queued',
        ...(item.error ? { error: item.error } : {}),
      }));
    if (serializable.length === 0) {
      globalThis.localStorage?.removeItem(OUTBOX_STORAGE_KEY);
    } else {
      globalThis.localStorage?.setItem(OUTBOX_STORAGE_KEY, JSON.stringify(serializable));
    }
  } catch {
    // Ignore storage quota errors.
  }
}

function isTransientSendError(error: unknown): boolean {
  const msg = error instanceof Error ? error.message : String(error);
  return /尚未连接|已中断|已断开|超时|休眠|恢复|network|socket/i.test(msg);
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
  const [prefs, setPrefs] = useState<MobilePrefs>(() => loadMobilePrefs());
  const [resolvedTheme, setResolvedTheme] = useState<ResolvedTheme>(() =>
    applyMobileAppearance(loadMobilePrefs()),
  );
  const [buddyListening, setBuddyListening] = useState(false);
  const [keyboardOpen, setKeyboardOpen] = useState(false);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [pendingShare, setPendingShare] = useState<IncomingSharePayload | null>(null);
  const [outbox, setOutbox] = useState<PendingOutboxItem[]>(() => loadPersistedOutbox());

  const prefsRef = useRef(prefs);
  prefsRef.current = prefs;
  const chatSnapshotRef = useRef<ChatSnapshot | null>(null);
  chatSnapshotRef.current = chatSnapshot;
  const chatRevRef = useRef<number>(0);
  const outboxRef = useRef<PendingOutboxItem[]>(outbox);
  outboxRef.current = outbox;
  const flushingOutboxRef = useRef(false);
  const syncingChatRef = useRef(false);
  const lastSyncedHostIdRef = useRef<string | null>(null);
  const prevHttpBaseRef = useRef<string | null>(null);

  const baseViewportHeightRef = useRef(
    typeof window !== 'undefined' ? window.innerHeight : 0,
  );
  const listenTimerRef = useRef<number | null>(null);
  const profileRequestRef = useRef(0);
  const prependedMessagesRef = useRef<Map<string, Message[]>>(new Map());
  const exhaustedOlderRef = useRef<Set<string>>(new Set());

  const updateOutboxState = useCallback(
    (updater: (prev: PendingOutboxItem[]) => PendingOutboxItem[]) => {
      setOutbox((prev) => {
        const next = updater(prev);
        outboxRef.current = next;
        persistOutbox(next);
        return next;
      });
    },
    [],
  );

  const maybeNotifyBackgroundMessage = useCallback(
    (prev: ChatSnapshot | null, merged: ChatSnapshot) => {
      if (
        !prev ||
        typeof document === 'undefined' ||
        document.visibilityState === 'visible' ||
        !prefsRef.current.notificationsEnabled
      ) {
        return;
      }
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
    },
    [],
  );

  const applySnapshot = useCallback(
    (rawSnap: ChatSnapshot) => {
      const mergeConv = (snap: ChatSnapshot): ChatSnapshot => {
        let changed = false;
        const conversations = snap.conversations.map((conv) => {
          const extra = prependedMessagesRef.current.get(conv.id);
          if (!extra || extra.length === 0) return conv;
          // If the conversation was cleared on desktop, drop stale prepended history too.
          if (conv.messages.length === 0) {
            prependedMessagesRef.current.delete(conv.id);
            exhaustedOlderRef.current.delete(conv.id);
            return conv;
          }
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
        maybeNotifyBackgroundMessage(prev, merged);
        chatSnapshotRef.current = merged;
        return merged;
      });
    },
    [maybeNotifyBackgroundMessage],
  );

  const syncChatFromHost = useCallback(
    async (options: { forceFull?: boolean } = {}) => {
      const state = bridge.getState();
      if (state.phase !== 'connected' || syncingChatRef.current) return;
      syncingChatRef.current = true;
      try {
        const supportsRev = Boolean(state.capabilities?.snapshotRevision);
        if (supportsRev) {
          const knownRev = options.forceFull || !chatSnapshotRef.current ? 0 : chatRevRef.current;
          const res = await bridge.call<ChatSnapshotSyncResponse<ChatSnapshot, Message>>(
            'chat.getSnapshot',
            { knownRev },
            { timeoutMs: 20_000, waitForConnectionMs: 3_000 },
          );
          if (res.mode === 'unchanged') {
            chatRevRef.current = res.rev;
            return;
          }
          if (res.mode === 'deltas' && chatSnapshotRef.current) {
            let working: ChatSnapshot | null = chatSnapshotRef.current;
            const preserveHead = prependedMessagesRef.current.size > 0;
            for (const delta of res.deltas) {
              if (!working) break;
              working = applyChatDelta(working, delta, { preserveHead });
            }
            if (working) {
              chatRevRef.current = res.rev;
              setChatSnapshot((prev) => {
                maybeNotifyBackgroundMessage(prev, working!);
                chatSnapshotRef.current = working!;
                return working!;
              });
              return;
            }
            // Delta mismatch -> fall through to explicit full fetch.
            const fallback = await bridge.call<ChatSnapshotSyncResponse<ChatSnapshot, Message>>(
              'chat.getSnapshot',
              { knownRev: 0 },
              { timeoutMs: 20_000, waitForConnectionMs: 3_000 },
            );
            if (fallback.mode === 'full') {
              chatRevRef.current = fallback.rev;
              applySnapshot(fallback.snapshot);
            }
            return;
          }
          if (res.mode === 'full') {
            chatRevRef.current = res.rev;
            applySnapshot(res.snapshot);
            return;
          }
        }

        // Legacy desktop host (no snapshotRevision capability).
        const snap = await bridge.call<ChatSnapshot>('chat.getSnapshot', undefined, {
          timeoutMs: 20_000,
          waitForConnectionMs: 3_000,
        });
        applySnapshot(snap);
      } catch {
        // Best-effort sync; next delta/reconnect will reconcile.
      } finally {
        syncingChatRef.current = false;
      }
    },
    [applySnapshot, bridge, maybeNotifyBackgroundMessage],
  );

  const flushOutbox = useCallback(async () => {
    if (flushingOutboxRef.current) return;
    if (bridge.getState().phase !== 'connected') return;
    flushingOutboxRef.current = true;
    try {
      while (bridge.getState().phase === 'connected') {
        const nextItem = outboxRef.current.find((item) => item.status === 'queued');
        if (!nextItem) break;

        updateOutboxState((prev) =>
          prev.map((item) =>
            item.clientMessageId === nextItem.clientMessageId
              ? { ...item, status: 'sending', error: undefined }
              : item,
          ),
        );

        try {
          const conversationId =
            nextItem.conversationId ||
            chatSnapshotRef.current?.conversations[0]?.id ||
            (await bridge.call<string>('chat.ensureAssistant', undefined, {
              timeoutMs: 15_000,
              waitForConnectionMs: 3_000,
            }));

          await bridge.call(
            'chat.sendMessage',
            {
              conversationId,
              text: nextItem.text,
              clientMessageId: nextItem.clientMessageId,
              ...(nextItem.attachments && nextItem.attachments.length > 0
                ? { attachments: nextItem.attachments }
                : {}),
            },
            { timeoutMs: 20_000, waitForConnectionMs: 3_000 },
          );

          updateOutboxState((prev) =>
            prev.filter((item) => item.clientMessageId !== nextItem.clientMessageId),
          );
        } catch (err) {
          if (isTransientSendError(err) || bridge.getState().phase !== 'connected') {
            // Re-queue for automatic idempotent retry once connection recovers.
            updateOutboxState((prev) =>
              prev.map((item) =>
                item.clientMessageId === nextItem.clientMessageId
                  ? { ...item, status: 'queued', error: undefined }
                  : item,
              ),
            );
            break;
          }
          const message = err instanceof Error ? err.message : String(err);
          updateOutboxState((prev) =>
            prev.map((item) =>
              item.clientMessageId === nextItem.clientMessageId
                ? { ...item, status: 'failed', error: message }
                : item,
            ),
          );
        }
      }
    } finally {
      flushingOutboxRef.current = false;
    }
  }, [bridge, updateOutboxState]);

  const enqueueOutgoingMessage = useCallback(
    async (input: {
      conversationId?: string;
      text: string;
      attachments?: ChatAttachmentRef[];
    }): Promise<boolean> => {
      const trimmed = input.text.trim();
      const attachments = input.attachments && input.attachments.length > 0 ? input.attachments : undefined;
      if (!trimmed && !attachments) return false;

      const state = bridge.getState();
      if (!state.host || state.phase === 'revoked' || state.phase === 'unpaired') {
        return false;
      }

      const item: PendingOutboxItem = {
        clientMessageId: createClientMessageId(),
        ...(input.conversationId ? { conversationId: input.conversationId } : {}),
        text: trimmed,
        ...(attachments ? { attachments } : {}),
        createdAt: Date.now(),
        status: 'queued',
      };

      updateOutboxState((prev) => [...prev, item].slice(-MAX_OUTBOX_ITEMS));

      if (state.phase === 'connected') {
        void flushOutbox();
      }
      return true;
    },
    [bridge, flushOutbox, updateOutboxState],
  );

  const retryOutboxItem = useCallback(
    (clientMessageId: string) => {
      updateOutboxState((prev) =>
        prev.map((item) =>
          item.clientMessageId === clientMessageId
            ? { ...item, status: 'queued', error: undefined }
            : item,
        ),
      );
      if (bridge.getState().phase === 'connected') {
        void flushOutbox();
      } else {
        void bridge.reconnectNow();
      }
    },
    [bridge, flushOutbox, updateOutboxState],
  );

  const cancelOutboxItem = useCallback(
    (clientMessageId: string) => {
      updateOutboxState((prev) => prev.filter((item) => item.clientMessageId !== clientMessageId));
    },
    [updateOutboxState],
  );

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
    const profile = await bridge
      .call<CompanyProfile>('company.get', undefined, { timeoutMs: 15_000, waitForConnectionMs: 3_000 })
      .catch(() => null);
    const current = bridge.getState();
    if (
      profile &&
      request === profileRequestRef.current &&
      current.phase === 'connected' &&
      current.host?.hostId === host.hostId
    ) {
      setHostProfile({ hostId: host.hostId, profile });
    }
  }, [bridge]);

  useEffect(() => {
    const unsubState = bridge.subscribeState((next) => {
      setConnection(next);
      // Invalidate private LAN HTTP signed media cache when roaming onto Relay-only transport.
      const nextHttpBase = next.activeEndpoint?.httpBaseUrl ?? null;
      if (prevHttpBaseRef.current && !nextHttpBase) {
        invalidateHttpMediaUrls();
      }
      if (next.phase === 'connected') {
        prevHttpBaseRef.current = nextHttpBase;
      }
      if (next.phase === 'offline' || next.phase === 'revoked') {
        setActiveThreads({});
      }
    });

    const unsubChat = bridge.on<ChatSnapshot>('chat:snapshot', (snap) => {
      applySnapshot(snap);
    });

    const unsubChatDelta = bridge.on<ChatDeltaPayload<Message, ChatSnapshot>>('chat:delta', (delta) => {
      if (!delta || typeof delta.rev !== 'number') return;
      if (delta.fullSnapshot) {
        chatRevRef.current = delta.rev;
        applySnapshot(delta.fullSnapshot);
        return;
      }
      const current = chatSnapshotRef.current;
      if (!current || (chatRevRef.current > 0 && delta.baseRev !== chatRevRef.current)) {
        // Missed a frame or fresh client -> resync via bounded delta catch-up / full snapshot.
        void syncChatFromHost();
        return;
      }
      const preserveHead = prependedMessagesRef.current.size > 0;
      const updated = applyChatDelta(current, delta, { preserveHead });
      if (!updated) {
        void syncChatFromHost({ forceFull: true });
        return;
      }
      chatRevRef.current = delta.rev;
      setChatSnapshot((prev) => {
        maybeNotifyBackgroundMessage(prev, updated);
        chatSnapshotRef.current = updated;
        return updated;
      });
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
      onAppStateChange: (isActive) => {
        bridge.setAppLifecycle(isActive, prefsRef.current.keepAliveEnabled);
      },
      onResume: () => {
        scheduleResumeKeyboardSync();
        if (bridge.getState().phase === 'connected') {
          bridge.probeConnection(2_500);
        } else if (loadPairedHost()) {
          void bridge.reconnectNow();
        }
      },
      onNetworkChange: (status) => {
        bridge.setNetworkStatus(status);
      },
      onShare: (payload) => {
        setPendingShare(payload);
      },
    });
    const onVisibility = () => {
      if (document.visibilityState === 'visible') {
        scheduleResumeKeyboardSync();
        if (!isAndroidNative()) {
          bridge.setAppLifecycle(true, prefsRef.current.keepAliveEnabled);
        }
      } else if (!isAndroidNative()) {
        bridge.setAppLifecycle(false, prefsRef.current.keepAliveEnabled);
      }
    };
    document.addEventListener('visibilitychange', onVisibility);

    return () => {
      if (resumeKeyboardTimer !== null) window.clearTimeout(resumeKeyboardTimer);
      profileRequestRef.current += 1;
      unsubState();
      unsubChat();
      unsubChatDelta();
      unsubCompany();
      unsubProgress();
      unsubTasks();
      unsubLifecycle();
      document.removeEventListener('visibilitychange', onVisibility);
      bridge.disconnect('offline');
    };
  }, [applySnapshot, bridge, maybeNotifyBackgroundMessage, refreshCompanyProfile, syncChatFromHost, syncViewportKeyboard]);

  const refreshTasks = useCallback(async () => {
    if (bridge.getState().phase !== 'connected') return;
    const list = await bridge
      .call<WorkTask[]>('work.listTasks', { limit: 30 }, { timeoutMs: 15_000, waitForConnectionMs: 3_000 })
      .catch(() => null);
    if (Array.isArray(list)) setTasks(list);
  }, [bridge]);

  // Sync state & drain Outbox on each connection epoch while preserving loaded history across roaming blips.
  useEffect(() => {
    if (connection.phase !== 'connected') return;
    const currentHostId = connection.host?.hostId ?? null;
    if (lastSyncedHostIdRef.current !== currentHostId) {
      lastSyncedHostIdRef.current = currentHostId;
      prependedMessagesRef.current.clear();
      exhaustedOlderRef.current.clear();
      chatRevRef.current = 0;
    }

    const isSeamless = connection.lastReconnectMode === 'seamless';
    const revMatches =
      connection.initialChatRev !== null &&
      chatRevRef.current > 0 &&
      connection.initialChatRev === chatRevRef.current &&
      Boolean(chatSnapshotRef.current);

    if (!(isSeamless && revMatches)) {
      void syncChatFromHost();
    }
    if (!isSeamless || !hostProfile) {
      void refreshCompanyProfile();
      void refreshTasks();
    }
    void flushOutbox();
  }, [
    connection.connectionEpoch,
    connection.host?.hostId,
    connection.initialChatRev,
    connection.lastReconnectMode,
    connection.phase,
    flushOutbox,
    hostProfile,
    refreshCompanyProfile,
    refreshTasks,
    syncChatFromHost,
  ]);

  useEffect(() => {
    const activeHostName = connection.host?.hostName || 'Buddy Desktop';
    const shouldKeepAlive =
      prefs.keepAliveEnabled && Boolean(connection.host) && connection.phase !== 'unpaired';
    void setAndroidKeepAlive(shouldKeepAlive, activeHostName);
    const isVisible = typeof document === 'undefined' || document.visibilityState === 'visible';
    bridge.setAppLifecycle(isVisible, prefs.keepAliveEnabled);
  }, [bridge, connection.host, connection.phase, prefs.keepAliveEnabled]);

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
        const page = await bridge.call<ChatMessagePage>(
          'chat.loadOlderMessages',
          {
            conversationId,
            beforeMessageId: earliestId,
          },
          { timeoutMs: 20_000, waitForConnectionMs: 4_000 },
        );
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
          const next = {
            ...prev,
            conversations,
            hasOlderMessagesByConversation: {
              ...prev.hasOlderMessagesByConversation,
              [conversationId]: page.hasMore,
            },
          };
          chatSnapshotRef.current = next;
          return next;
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
      prefs,
      resolvedTheme,
      keyboardOpen,
      pendingShare,
      outbox,
      enqueueOutgoingMessage,
      retryOutboxItem,
      cancelOutboxItem,
      consumePendingShare: () => setPendingShare(null),
      updatePrefs: (patch) => setPrefs(saveMobilePrefs(patch)),
      refreshChat: async (opts) => {
        await syncChatFromHost({ forceFull: opts?.forceFull ?? true });
      },
      loadOlderMessages,
      loadingOlder,
      refreshTasks,
      signalBuddyTyping,
      signalBuddySent,
    }),
    [
      activeThreads,
      assistantDisplayName,
      bridge,
      cancelOutboxItem,
      chatSnapshot,
      companyProfile,
      connection,
      enqueueOutgoingMessage,
      keyboardOpen,
      loadOlderMessages,
      loadingOlder,
      outbox,
      pendingShare,
      prefs,
      progress,
      refreshTasks,
      resolvedTheme,
      retryOutboxItem,
      signalBuddySent,
      signalBuddyTyping,
      syncChatFromHost,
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
