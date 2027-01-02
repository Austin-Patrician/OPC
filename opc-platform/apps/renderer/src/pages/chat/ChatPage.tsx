import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate, useOutletContext, useParams, useSearchParams } from 'react-router-dom';
import { ChatPanel } from '@/features/chat/ui/ChatPanel';
import { useChatRuntime } from '@/features/chat/model/useChatRuntime';
import { useResolvedFestivalTheme } from '@/shared/theme/useResolvedFestivalTheme';
import { FestivalAmbientLayer } from '@/shared/ui/FestivalAmbientLayer';
import { notifyMainWindowReady } from '@/shared/lib/windowReady';
import type { SearchFilterCriteria, SearchJumpTarget } from '@/features/chat/lib/searchHighlight';
import type { ChatAttachmentRef, MessageInlineQuote, MessageQuoteMeta } from '@opc/shared/domain';
import type { AssistantActivity } from '@opc/shared/ipc';

const EMPTY_TYPING_NAMES: readonly string[] = [];

interface LatchedSearchJump extends SearchJumpTarget {
  conversationId?: string;
}

function readLocationJumpNonce(state: unknown, fallbackKey: string): string {
  if (state && typeof state === 'object' && 'searchJumpNonce' in state) {
    const raw = (state as { searchJumpNonce?: unknown }).searchJumpNonce;
    if (typeof raw === 'string' && raw.length > 0) return raw;
  }
  return fallbackKey;
}

function readLocationSearchFilters(state: unknown): SearchFilterCriteria | undefined {
  if (!state || typeof state !== 'object' || !('searchFilters' in state)) return undefined;
  const raw = (state as { searchFilters?: unknown }).searchFilters;
  if (!raw || typeof raw !== 'object') return undefined;
  const candidate = raw as Record<string, unknown>;
  const filters: SearchFilterCriteria = {};
  if (typeof candidate.senderId === 'string' && candidate.senderId) filters.senderId = candidate.senderId;
  if (typeof candidate.kind === 'string' && candidate.kind) filters.kind = candidate.kind;
  if (typeof candidate.from === 'string' && candidate.from) filters.from = candidate.from;
  if (typeof candidate.to === 'string' && candidate.to) filters.to = candidate.to;
  return Object.keys(filters).length > 0 ? filters : undefined;
}

/**
 * 对话页。
 *
 * 这里曾经是「左边会话列表 + 右边聊天」。v2 之后没有列表了：你始终只在和
 * 一个助手说话（Super-agent 的连续感），任务结果和需要用户处理的动作都回到这条会话里。
 */
export function ChatPage() {
  const { setChatActivity, setWelcomeVisible } = useOutletContext<{
    setChatActivity: (activity: AssistantActivity | undefined) => void;
    setWelcomeVisible: (visible: boolean) => void;
  }>();
  const { conversationId } = useParams<{ conversationId: string }>();
  const location = useLocation();
  const [searchParams] = useSearchParams();
  const urlMessageId = searchParams.get('message') ?? undefined;
  const urlQuery = searchParams.get('q')?.trim() ?? '';
  const urlFilters = readLocationSearchFilters(location.state);
  const urlNonce = urlMessageId
    ? `${readLocationJumpNonce(location.state, location.key)}:${urlMessageId}:${urlQuery}`
    : undefined;
  const lastConsumedNonceRef = useRef<string | undefined>(urlNonce);
  const [latchedJump, setLatchedJump] = useState<LatchedSearchJump | null>(() =>
    urlMessageId && urlNonce
      ? {
          conversationId,
          messageId: urlMessageId,
          query: urlQuery,
          nonce: urlNonce,
          ...(urlFilters ? { filters: urlFilters } : {}),
        }
      : null,
  );
  const navigate = useNavigate();
  const {
    conversations,
    agents,
    typingByConversation,
    activityByConversation,
    hasOlderMessagesByConversation,
    hydrated,
    sendMessage,
    toggleReaction,
    markRead,
    loadOlderMessages,
  } = useChatRuntime();

  const active = conversations.find((item) => item.id === conversationId) ?? conversations[0];
  const activeId = active?.id;
  const activeUnreadCount = active?.unreadCount ?? 0;
  const rawActivity = active ? activityByConversation[active.id] : undefined;
  // Stabilize activity object identity across streaming ChatSnapshots (which arrive
  // structured-cloned every 40ms) so AppShell, TitleBar, and BuddyCompanion do not
  // re-render or emit redundant `buddy.syncState` IPC calls while phase is unchanged.
  const activityPhase = rawActivity?.phase;
  const activityUpdatedAt = rawActivity?.updatedAt;
  const activityToolName = rawActivity?.toolName;
  const activityDetail = rawActivity?.detail;
  const activity = useMemo<AssistantActivity | undefined>(
    () =>
      activityPhase === undefined
        ? undefined
        : {
            phase: activityPhase,
            updatedAt: activityUpdatedAt ?? 0,
            ...(activityToolName ? { toolName: activityToolName } : {}),
            ...(activityDetail ? { detail: activityDetail } : {}),
          },
    [activityDetail, activityPhase, activityToolName, activityUpdatedAt],
  );
  const rawTypingNames = activeId ? typingByConversation[activeId] : undefined;
  const typingNamesKey = rawTypingNames?.join('\0') ?? '';
  const typingNames = useMemo<readonly string[]>(
    () => (typingNamesKey ? typingNamesKey.split('\0') : EMPTY_TYPING_NAMES),
    [typingNamesKey],
  );
  const [resolving, setResolving] = useState(false);
  const festivalTheme = useResolvedFestivalTheme();

  useEffect(() => {
    if (!urlMessageId || !urlNonce) return;
    if (lastConsumedNonceRef.current !== urlNonce) {
      lastConsumedNonceRef.current = urlNonce;
      setLatchedJump({
        conversationId: conversationId ?? activeId,
        messageId: urlMessageId,
        query: urlQuery,
        nonce: urlNonce,
        ...(urlFilters ? { filters: urlFilters } : {}),
      });
    }
    navigate(location.pathname, { replace: true, state: null });
  }, [activeId, conversationId, location.pathname, navigate, urlFilters, urlMessageId, urlNonce, urlQuery]);

  const handleClearSearchJump = useCallback(() => {
    setLatchedJump(null);
  }, []);

  const handleNavigateSearchJump = useCallback(
    (next: SearchJumpTarget) => {
      setLatchedJump((current) => ({
        ...next,
        conversationId: current?.conversationId ?? activeId,
      }));
    },
    [activeId],
  );

  const handleLoadOlderMessages = useCallback(
    (beforeMessageId: string) => {
      if (!activeId) return Promise.resolve({ messages: [], hasMore: false });
      return loadOlderMessages(activeId, beforeMessageId);
    },
    [activeId, loadOlderMessages],
  );

  const activeSearchJump = useMemo<SearchJumpTarget | null>(
    () =>
      latchedJump && (!latchedJump.conversationId || latchedJump.conversationId === activeId)
        ? {
            messageId: latchedJump.messageId,
            query: latchedJump.query,
            nonce: latchedJump.nonce,
            ...(latchedJump.filters ? { filters: latchedJump.filters } : {}),
            ...(latchedJump.matchPosition ? { matchPosition: latchedJump.matchPosition } : {}),
            ...(latchedJump.reason ? { reason: latchedJump.reason } : {}),
          }
        : null,
    [activeId, latchedJump],
  );

  const handleSend = useCallback(
    (
      text: string,
      mentionIds: string[],
      attachments?: ChatAttachmentRef[],
      quoteMeta?: MessageQuoteMeta,
      inlineQuotes?: MessageInlineQuote[],
    ) => {
      if (!activeId) return;
      sendMessage({ conversationId: activeId, text, mentionIds, attachments, quoteMeta, inlineQuotes });
    },
    [activeId, sendMessage],
  );

  const handleToggleReaction = useCallback(
    (messageId: string, emoji: string) => {
      if (!activeId) return;
      void toggleReaction({ conversationId: activeId, messageId, emoji });
    },
    [activeId, toggleReaction],
  );

  useEffect(() => {
    setChatActivity(activity);
    return () => setChatActivity(undefined);
  }, [activity, setChatActivity]);

  useEffect(() => {
    if (!activeId) setWelcomeVisible(false);
  }, [activeId, setWelcomeVisible]);

  // 没有会话就建一条：等首包快照到达后再判定，避免启动竞态重复调用 ensureAssistant。
  useEffect(() => {
    if (!hydrated || activeId || resolving) return;
    if (!window.opc?.chat.ensureAssistant) return;
    setResolving(true);
    void window.opc.chat
      .ensureAssistant()
      .then((id) => navigate(`/chat/${id}`, { replace: true }))
      .finally(() => setResolving(false));
  }, [activeId, hydrated, navigate, resolving]);

  useEffect(() => {
    if (!conversationId && activeId) {
      navigate(`/chat/${activeId}`, { replace: true });
    }
  }, [activeId, conversationId, navigate]);

  // Register active conversation on mount/switch, and only invoke `markRead` again
  // when unreadCount actually increases — never on every 40ms streaming chunk.
  useEffect(() => {
    if (activeId) markRead(activeId);
  }, [activeId, markRead]);

  useEffect(() => {
    if (activeId && activeUnreadCount > 0) markRead(activeId);
  }, [activeId, activeUnreadCount, markRead]);

  useEffect(() => {
    if (!active && hydrated && !resolving) {
      notifyMainWindowReady();
    }
  }, [active, hydrated, resolving]);

  if (!active) {
    // Avoid flashing the empty-assistant notice while the initial IPC snapshot
    // or automatic assistant creation is still in flight during app startup.
    if (!hydrated || resolving) {
      return (
        <main className="buddy-chat relative flex min-w-0 flex-1 overflow-hidden">
          <FestivalAmbientLayer festivalTheme={festivalTheme} />
        </main>
      );
    }
    return (
      <div className="flex flex-1 flex-col items-center justify-center gap-3 bg-panel px-6 text-center">
        <p className="text-sm-plus font-medium text-ink">还没有可以对话的执行体</p>
        <p className="max-w-[24rem] text-xs leading-relaxed text-ink-tertiary">
          配好模型之后，这里会直接出现和助手的对话——不需要先挑一个人。
        </p>
      </div>
    );
  }

  return (
    <ChatPanel
      key={active.id}
      conversation={active}
      agents={agents}
      typingNames={typingNames}
      activityPhase={activity?.phase}
      searchJump={activeSearchJump}
      onNavigateSearchJump={handleNavigateSearchJump}
      onClearSearchJump={handleClearSearchJump}
      hasOlderMessages={hasOlderMessagesByConversation[active.id] ?? false}
      loadOlderMessages={handleLoadOlderMessages}
      onWelcomeVisibilityChange={setWelcomeVisible}
      onSend={handleSend}
      onToggleReaction={handleToggleReaction}
    />
  );
}
