import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { ArrowRight, Check, Compass, Lightbulb, ListChecks } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { Agent } from '@/entities/agent/model/types';
import type { Conversation } from '@/entities/conversation/model/types';
import { Composer } from './Composer';
import { MessageStream } from './MessageStream';
import {
  INITIAL_FIRST_ITEM_INDEX,
  mergeSnapshotMessages,
  prependOlderMessages,
  type MessageStreamState,
} from '../lib/messageList';
import {
  buildHistoryMatchEntries,
  createSearchJumpNonce,
  reconcileHistoryMatchCount,
  serializeSearchFilters,
  type HistoryMatchEntry,
  type SearchJumpTarget,
} from '../lib/searchHighlight';
import { assistantName } from '@/entities/company/model/options';
import { useCompanyProfile } from '@/entities/company/model/useCompany';
import { getFestivalThemePreset } from '@/shared/theme/presets';
import { useResolvedFestivalTheme } from '@/shared/theme/useResolvedFestivalTheme';
import { BuddyMark } from '@/shared/ui/BuddyMark';
import { subscribeShortcutCommand } from '@/shared/shortcuts/shortcutEvents';
import type { ChatAttachmentRef, MessageQuoteMeta } from '@opc/shared/domain';
import { applyMessageReactionChange } from '@opc/shared/reactions';
import type { AssistantActivityPhase, ChatMessagePage, ChatSearchResult } from '@opc/shared/ipc';

const HISTORY_SEARCH_PAGE_SIZE = 200;
const MAX_HISTORY_SEARCH_MESSAGES = 2_000;

interface ChatPanelProps {
  conversation: Conversation;
  agents: readonly Agent[];
  typingNames: readonly string[];
  activityPhase?: AssistantActivityPhase;
  hasOlderMessages: boolean;
  loadOlderMessages: (beforeMessageId: string) => Promise<ChatMessagePage>;
  searchJump?: SearchJumpTarget | null;
  onNavigateSearchJump?: (next: SearchJumpTarget) => void;
  onClearSearchJump?: () => void;
  onWelcomeVisibilityChange?: (visible: boolean) => void;
  onSend: (
    text: string,
    mentionIds: string[],
    attachments?: ChatAttachmentRef[],
    quoteMeta?: MessageQuoteMeta,
  ) => void;
  onToggleReaction?: (messageId: string, emoji: string) => void;
}

const BUSY_PHASES: ReadonlySet<AssistantActivityPhase> = new Set([
  'thinking',
  'delegating',
  'working',
  'organizing',
  'typing',
]);

/** Center column: header, virtualized stream, composer. */
export function ChatPanel({
  conversation,
  agents,
  typingNames,
  activityPhase,
  hasOlderMessages,
  loadOlderMessages,
  searchJump,
  onNavigateSearchJump,
  onClearSearchJump,
  onWelcomeVisibilityChange,
  onSend,
  onToggleReaction,
}: ChatPanelProps) {
  const [streamState, setStreamState] = useState<MessageStreamState>(() => ({
    messages: conversation.messages,
    firstItemIndex: INITIAL_FIRST_ITEM_INDEX,
  }));
  const [trimmedOlder, setTrimmedOlder] = useState(false);
  const streamStateRef = useRef(streamState);
  streamStateRef.current = streamState;
  const [runningThreads, setRunningThreads] = useState<Record<string, true>>({});

  useEffect(() => {
    const onProgress = window.opc?.work?.onProgress;
    if (!onProgress) return undefined;
    return onProgress((event) => {
      setRunningThreads((current) => {
        const isRunning = event.state === 'running';
        const alreadyRunning = Boolean(current[event.threadId]);
        if (isRunning === alreadyRunning) return current;
        if (isRunning) return { ...current, [event.threadId]: true };
        const next = { ...current };
        delete next[event.threadId];
        return next;
      });
    });
  }, []);

  const hasRunningWorker = Object.keys(runningThreads).length > 0;
  const isBusy = Boolean(hasRunningWorker || (activityPhase && BUSY_PHASES.has(activityPhase)));
  const isWelcomeVisible = streamState.messages.length === 0;

  useEffect(() => {
    onWelcomeVisibilityChange?.(isWelcomeVisible);
    return () => onWelcomeVisibilityChange?.(false);
  }, [isWelcomeVisible, onWelcomeVisibilityChange]);

  const handleInterruptAll = useCallback(() => {
    void window.opc?.chat?.interrupt('用户点击停止');
  }, []);

  const isBusyRef = useRef(isBusy);
  isBusyRef.current = isBusy;
  useEffect(() => {
    return subscribeShortcutCommand((command) => {
      if (command === 'stop-generation' && isBusyRef.current) {
        handleInterruptAll();
      }
    });
  }, [handleInterruptAll]);

  useEffect(() => {
    setStreamState((current) => {
      if (conversation.messages.length === 0) {
        if (current.messages.length === 0 && current.firstItemIndex === INITIAL_FIRST_ITEM_INDEX) {
          return current;
        }
        const emptyState: MessageStreamState = {
          messages: [],
          firstItemIndex: INITIAL_FIRST_ITEM_INDEX,
        };
        setTrimmedOlder(false);
        streamStateRef.current = emptyState;
        return emptyState;
      }
      const merged = mergeSnapshotMessages(current.messages, conversation.messages);
      if (merged === current.messages) return current;
      const next = { ...current, messages: merged };
      streamStateRef.current = next;
      return next;
    });
  }, [conversation.messages]);

  const handleLoadOlder = useCallback(async (beforeMessageId: string) => {
    const page = await loadOlderMessages(beforeMessageId);
    if (page.messages.length > 0) {
      setStreamState((current) => {
        const next = prependOlderMessages(current, page.messages);
        streamStateRef.current = next;
        return next;
      });
    }
    return page;
  }, [loadOlderMessages]);

  const [locatingTarget, setLocatingTarget] = useState(false);
  const [localQuoteJump, setLocalQuoteJump] = useState<SearchJumpTarget | null>(null);
  const [historyMatches, setHistoryMatches] = useState<readonly HistoryMatchEntry[]>([]);
  const [historyTruncated, setHistoryTruncated] = useState(false);
  const [historyIndexing, setHistoryIndexing] = useState(false);
  const effectiveSearchJump = searchJump ?? localQuoteJump;
  const hasLoadedMessages = streamState.messages.length > 0;
  const targetMessageId = effectiveSearchJump?.messageId;
  const targetJumpNonce = effectiveSearchJump?.nonce;
  const searchQuery = effectiveSearchJump?.query.trim() ?? '';
  const searchFilters = effectiveSearchJump?.filters;
  const searchFiltersKey = serializeSearchFilters(searchFilters);
  const searchFiltersRef = useRef(searchFilters);
  searchFiltersRef.current = searchFilters;
  const reconciledCountsRef = useRef<Map<string, number>>(new Map());

  const handleClearJump = useCallback(() => {
    setLocalQuoteJump(null);
    onClearSearchJump?.();
  }, [onClearSearchJump]);

  const handleJumpToMessage = useCallback(
    (messageId: string) => {
      const nextTarget: SearchJumpTarget = {
        messageId,
        query: '',
        nonce: createSearchJumpNonce(),
        reason: 'quote',
      };
      if (onNavigateSearchJump) {
        setLocalQuoteJump(null);
        onNavigateSearchJump(nextTarget);
      } else {
        setLocalQuoteJump(nextTarget);
      }
    },
    [onNavigateSearchJump],
  );

  // Fetch all matching messages across the entire conversation history (beyond the modal's page size)
  // so the in-chat floating match bar can jump seamlessly across every historical match.
  useEffect(() => {
    reconciledCountsRef.current.clear();
    if (!searchQuery) {
      setHistoryMatches([]);
      setHistoryTruncated(false);
      setHistoryIndexing(false);
      return undefined;
    }

    const applyReconciled = (entries: readonly HistoryMatchEntry[]): readonly HistoryMatchEntry[] => {
      if (reconciledCountsRef.current.size === 0) return entries;
      return entries.map((entry) => {
        const known = reconciledCountsRef.current.get(entry.messageId);
        return known !== undefined && known !== entry.matchCount
          ? { ...entry, matchCount: known }
          : entry;
      });
    };

    let cancelled = false;
    const bridgeSearch = window.opc?.chat?.searchMessages;
    if (!bridgeSearch) {
      const localMatches = streamStateRef.current.messages
        .filter((message) => (message.text ?? '').toLowerCase().includes(searchQuery.toLowerCase()))
        .reverse()
        .map((message) => ({ message }));
      setHistoryMatches(applyReconciled(buildHistoryMatchEntries(localMatches, searchQuery)));
      setHistoryTruncated(false);
      setHistoryIndexing(false);
      return undefined;
    }

    setHistoryIndexing(true);
    setHistoryTruncated(false);
    void (async () => {
      try {
        const filters = searchFiltersRef.current;
        const collected: ChatSearchResult[] = [];
        let offset = 0;
        let truncated = false;

        while (!cancelled && collected.length < MAX_HISTORY_SEARCH_MESSAGES) {
          const page = await bridgeSearch({
            conversationId: conversation.id,
            query: searchQuery,
            ...(filters?.senderId ? { senderId: filters.senderId } : {}),
            ...(filters?.kind ? { kind: filters.kind } : {}),
            ...(filters?.from ? { from: filters.from } : {}),
            ...(filters?.to ? { to: filters.to } : {}),
            offset,
            limit: HISTORY_SEARCH_PAGE_SIZE,
          });
          if (cancelled) return;
          if (page.results.length === 0) break;
          collected.push(...page.results);
          setHistoryMatches(applyReconciled(buildHistoryMatchEntries(collected, searchQuery)));
          if (!page.hasMore) break;
          if (collected.length >= MAX_HISTORY_SEARCH_MESSAGES) {
            truncated = true;
            break;
          }
          offset += page.results.length;
        }

        if (!cancelled) {
          setHistoryMatches(applyReconciled(buildHistoryMatchEntries(collected, searchQuery)));
          setHistoryTruncated(truncated);
        }
      } catch {
        // Keep current message navigation functional even if background history indexing fails.
      } finally {
        if (!cancelled) setHistoryIndexing(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [conversation.id, searchFiltersKey, searchQuery]);

  const handleReconcileMatchCount = useCallback((messageId: string, liveMatchCount: number) => {
    reconciledCountsRef.current.set(messageId, Math.max(1, liveMatchCount));
    setHistoryMatches((current) => reconcileHistoryMatchCount(current, messageId, liveMatchCount));
  }, []);

  useEffect(() => {
    if (!targetMessageId || !hasLoadedMessages) {
      setLocatingTarget(false);
      return undefined;
    }
    if (streamStateRef.current.messages.some((message) => message.id === targetMessageId)) {
      setLocatingTarget(false);
      return undefined;
    }
    let cancelled = false;
    setLocatingTarget(true);
    void (async () => {
      try {
        const seenCursors = new Set<string>();
        let cursor = streamStateRef.current.messages[0]?.id;
        while (
          cursor &&
          !seenCursors.has(cursor) &&
          !streamStateRef.current.messages.some((message) => message.id === targetMessageId)
        ) {
          seenCursors.add(cursor);
          const page = await loadOlderMessages(cursor);
          if (cancelled || page.messages.length === 0) break;
          const foundInPage = page.messages.some((message) => message.id === targetMessageId);
          setStreamState((current) => {
            const nextState = prependOlderMessages(current, page.messages);
            streamStateRef.current = nextState;
            return nextState;
          });
          if (foundInPage || !page.hasMore) break;
          cursor = page.messages[0]?.id;
        }
        if (
          !cancelled &&
          !searchQuery &&
          !streamStateRef.current.messages.some((message) => message.id === targetMessageId)
        ) {
          handleClearJump();
        }
      } finally {
        if (!cancelled) setLocatingTarget(false);
      }
    })();
    return () => { cancelled = true; };
  }, [handleClearJump, hasLoadedMessages, loadOlderMessages, searchQuery, targetJumpNonce, targetMessageId]);

  // Reclaim memory from deeply scrolled / search-jumped history once the user returns to the bottom.
  const handleAtBottomChange = useCallback(
    (atBottom: boolean) => {
      if (!atBottom || locatingTarget || effectiveSearchJump) return;
      const MAX_RETAINED_AT_BOTTOM = 200;
      const KEEP_RECENT_MESSAGES = 120;
      if (streamStateRef.current.messages.length <= MAX_RETAINED_AT_BOTTOM) return;
      setStreamState((current) => {
        if (current.messages.length <= MAX_RETAINED_AT_BOTTOM) return current;
        const dropCount = current.messages.length - KEEP_RECENT_MESSAGES;
        const next: MessageStreamState = {
          messages: current.messages.slice(dropCount),
          firstItemIndex: current.firstItemIndex + dropCount,
        };
        streamStateRef.current = next;
        return next;
      });
      setTrimmedOlder(true);
    },
    [effectiveSearchJump, locatingTarget],
  );

  const handleSendMessage = useCallback(
    (
      text: string,
      mentionIds: string[],
      attachments?: ChatAttachmentRef[],
      quoteMeta?: MessageQuoteMeta,
    ) => {
      handleClearJump();
      onSend(text, mentionIds, attachments, quoteMeta);
    },
    [handleClearJump, onSend],
  );

  // Optimistically mirror user reaction toggles into loaded paginated history
  // (for older messages outside the 100-message live snapshot window).
  const handleToggleReaction = useCallback(
    (messageId: string, emoji: string) => {
      if (!onToggleReaction) return;
      setStreamState((current) => {
        const idx = current.messages.findIndex((item) => item.id === messageId);
        if (idx < 0) return current;
        const target = current.messages[idx]!;
        const nextChange = applyMessageReactionChange(target.reactions, {
          emoji,
          actor: 'user',
          mode: 'toggle',
        });
        if (!nextChange.ok || nextChange.action === 'unchanged') return current;
        const nextMessage = {
          ...target,
          ...(nextChange.reactions.length > 0 ? { reactions: nextChange.reactions } : {}),
        };
        if (nextChange.reactions.length === 0) {
          delete nextMessage.reactions;
        }
        const nextMessages = [...current.messages];
        nextMessages[idx] = nextMessage;
        const nextState = { ...current, messages: nextMessages };
        streamStateRef.current = nextState;
        return nextState;
      });
      onToggleReaction(messageId, emoji);
    },
    [onToggleReaction],
  );

  // Newest first; the composer walks it backwards on ArrowUp / ArrowDown.
  // Keep a stable array reference across assistant streaming updates so memoized
  // `Composer` never re-renders while the assistant streams tokens.
  const sentHistoryRef = useRef<readonly string[]>([]);
  const sentHistory = useMemo(() => {
    const next = streamState.messages
      .flatMap((message) =>
        message.senderId === 'user' && message.kind === 'text' && message.text?.trim() ? [message.text] : [],
      )
      .reverse();
    const prev = sentHistoryRef.current;
    if (prev.length === next.length && prev.every((entry, idx) => entry === next[idx])) {
      return prev;
    }
    sentHistoryRef.current = next;
    return next;
  }, [streamState.messages]);

  return (
    <main className="buddy-chat relative flex min-w-0 flex-1 overflow-hidden">
      <div className="flex min-w-0 flex-1 flex-col">
        {streamState.messages.length === 0 ? (
          <WelcomeCanvas onSend={(text) => handleSendMessage(text, [])} />
        ) : (
          <MessageStream
            conversationId={conversation.id}
            messages={streamState.messages}
            firstItemIndex={streamState.firstItemIndex}
            agents={agents}
            typingNames={typingNames}
            hasOlderMessages={hasOlderMessages || trimmedOlder}
            onLoadOlder={handleLoadOlder}
            onAtBottomChange={handleAtBottomChange}
            searchJump={effectiveSearchJump}
            historyMatches={historyMatches}
            historyTruncated={historyTruncated}
            historyLoading={locatingTarget || historyIndexing}
            onNavigateSearchJump={onNavigateSearchJump}
            onReconcileMatchCount={handleReconcileMatchCount}
            onClearSearchJump={handleClearJump}
            onJumpToMessage={handleJumpToMessage}
            onToggleReaction={onToggleReaction ? handleToggleReaction : undefined}
          />
        )}

        <Composer
          key={conversation.id}
          onSend={handleSendMessage}
          history={sentHistory}
          busy={isBusy}
          onStop={handleInterruptAll}
        />
      </div>
    </main>
  );
}

function WelcomeCanvas({ onSend }: { onSend: (text: string) => void }) {
  const { t } = useTranslation();
  const profile = useCompanyProfile();
  const festivalTheme = useResolvedFestivalTheme();
  const festivalPreset = festivalTheme !== 'none' ? getFestivalThemePreset(festivalTheme) : null;
  const currentAssistantName = assistantName(profile, t('company.assistantFallback'));
  return (
    <div className="buddy-welcome min-h-0 flex-1 overflow-y-auto px-6">
      <div className="mx-auto flex min-h-full w-full max-w-[720px] flex-col items-center justify-center py-6 text-center">
        <div className="relative mb-3">
          <div className="buddy-welcome-halo absolute -inset-5 rounded-full blur-xl" />
          <BuddyMark size="2xl" interactive />
        </div>
        <div className="buddy-online-badge inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-medium">
          <span className="size-1.5 rounded-full bg-success" />
          <span>{t('chat.welcome.online')}</span>
          {festivalPreset ? (
            <>
              <span aria-hidden className="opacity-45">·</span>
              <span>{t(festivalPreset.labelKey)}</span>
            </>
          ) : null}
        </div>
        <h1 className="buddy-welcome-title mt-3 text-[22px] font-bold tracking-tight">
          {t('chat.welcome.title', { name: currentAssistantName })}
        </h1>
        <p className="buddy-welcome-copy mt-1.5 max-w-[440px] text-[13.5px] leading-relaxed">
          {t('chat.welcome.description')}
        </p>

        <div className="mt-7 w-full space-y-3 text-left">
          <p className="buddy-welcome-label flex items-center justify-between px-1 text-[12px] font-medium">
            {t('chat.welcome.tryOne')}
          </p>
          <button type="button" onClick={() => onSend(t('chat.welcome.prompts.plan.message'))} className="buddy-starter group flex w-full flex-col items-center gap-4 rounded-[16px] border p-3.5 text-left transition-all sm:flex-row">
            <span className="flex size-12 shrink-0 items-center justify-center rounded-xl border border-line bg-surface-muted text-ink-secondary">
              <Compass size={22} strokeWidth={1.7} />
            </span>
            <span className="min-w-0 flex-1 space-y-2">
              <span className="buddy-starter-title block text-[14px] font-medium leading-snug">“{t('chat.welcome.prompts.plan.title')}”</span>
              <span className="flex items-center justify-between gap-2">
                <span className="buddy-welcome-result inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-[11.5px] font-medium"><span className="flex size-4 items-center justify-center rounded-full bg-success text-white"><Check size={10} strokeWidth={3} /></span>{t('chat.welcome.prompts.plan.description')}</span>
                <span className="buddy-welcome-action inline-flex shrink-0 items-center gap-1 rounded-md px-2 py-1 text-[12px] font-medium opacity-80 transition group-hover:translate-x-0.5 group-hover:opacity-100">{t('chat.welcome.tryIt')}<ArrowRight size={14} /></span>
              </span>
            </span>
          </button>
          <button type="button" onClick={() => onSend(t('chat.welcome.prompts.organize.message'))} className="buddy-starter group flex w-full flex-col items-center justify-between gap-4 rounded-[16px] border p-3.5 text-left transition-all sm:flex-row">
            <span className="min-w-0 flex-1 space-y-2">
              <span className="buddy-starter-title block text-[14px] font-medium leading-snug">“{t('chat.welcome.prompts.organize.title')}”</span>
              <span className="flex items-center justify-between gap-3">
                <span className="buddy-starter-description text-[12px]">{t('chat.welcome.prompts.organize.description')}</span>
                <span className="buddy-welcome-action inline-flex shrink-0 items-center gap-1 rounded-md px-2 py-1 text-[12px] font-medium opacity-80 transition group-hover:translate-x-0.5 group-hover:opacity-100">{t('chat.welcome.tryIt')}<ArrowRight size={14} /></span>
              </span>
            </span>
            <LandscapeIllustration className="h-[74px] w-[116px]" />
          </button>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <StarterPrompt icon={<Lightbulb size={19} />} title={t('chat.welcome.prompts.ideas.title')} description={t('chat.welcome.prompts.ideas.description')} onClick={() => onSend(t('chat.welcome.prompts.ideas.message'))} />
            <StarterPrompt icon={<ListChecks size={19} />} title={t('chat.welcome.prompts.task.title')} description={t('chat.welcome.prompts.task.description')} onClick={() => onSend(t('chat.welcome.prompts.task.message'))} />
          </div>
        </div>
      </div>
    </div>
  );
}

function StarterPrompt({
  icon,
  title,
  description,
  onClick,
}: {
  icon: ReactNode;
  title: string;
  description: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="buddy-starter group flex w-full items-start gap-3 rounded-[14px] border p-3.5 text-left transition-all"
    >
      <span className="buddy-starter-icon flex size-10 shrink-0 items-center justify-center rounded-[12px]">
        {icon}
      </span>
      <span className="min-w-0 flex-1">
        <span className="buddy-starter-title block text-[12.5px] font-medium leading-snug">
          {title}
        </span>
        <span className="buddy-starter-description mt-1 block text-[11px] leading-relaxed">
          {description}
        </span>
      </span>
    </button>
  );
}

function LandscapeIllustration({ className }: { className: string }) {
  return <span aria-hidden className={`buddy-landscape relative block shrink-0 overflow-hidden rounded-[11px] border ${className}`}>
    <svg viewBox="0 0 160 104" className="block size-full">
      <defs><linearGradient id="buddy-landscape-sky" x1="0" y1="0" x2="0" y2="1"><stop stopColor="#cbe2ee" /><stop offset="1" stopColor="#deeff5" /></linearGradient></defs>
      <rect width="160" height="104" fill="url(#buddy-landscape-sky)" /><circle cx="44" cy="30" r="10" fill="#eae6d3" />
      <path d="M108 36c0-6 6-10 12-8 3-6 13-6 17 0 5 0 9 4 9 9s-4 6-9 6h-24c-4 0-5-3-5-7Z" fill="white" />
      <path d="m58 104 48-62 50 62Z" fill="#78bca1" /><path d="m-8 104 50-56 56 56Z" fill="#59a889" />
      <path d="M-10 104q50-30 102-14 38 8 74-8v22Z" fill="#8ed1b5" opacity=".75" />
    </svg>
  </span>;
}
