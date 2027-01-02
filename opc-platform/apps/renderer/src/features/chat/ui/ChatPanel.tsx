import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { ArrowRight, Compass, Layers, Lightbulb, ListChecks } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { Agent } from '@/entities/agent/model/types';
import type { Conversation } from '@/entities/conversation/model/types';
import { Composer, type ComposerHistoryEntry } from './Composer';
import { MessageStream } from './MessageStream';
import {
  INITIAL_FIRST_ITEM_INDEX,
  isTailOnlyReferenceUpdate,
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
import { useResolvedFestivalTheme } from '@/shared/theme/useResolvedFestivalTheme';
import { BuddyMark } from '@/shared/ui/BuddyMark';
import { FestivalAmbientLayer } from '@/shared/ui/FestivalAmbientLayer';
import { notifyMainWindowReady } from '@/shared/lib/windowReady';
import { subscribeShortcutCommand } from '@/shared/shortcuts/shortcutEvents';
import type { ChatAttachmentRef, Message, MessageInlineQuote, MessageQuoteMeta } from '@opc/shared/domain';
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
    inlineQuotes?: MessageInlineQuote[],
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
  const mergedStreamCacheRef = useRef<{
    baseState: MessageStreamState;
    incoming: readonly Message[];
    result: MessageStreamState;
  } | null>(null);

  // Merge live snapshot updates synchronously during render instead of in a
  // post-commit useEffect, eliminating the 2x double-render waterfall on every
  // streaming frame while preserving pagination, sliding windows, and optimistic
  // reactions.
  const effectiveStreamState = useMemo<MessageStreamState>(() => {
    const prev = mergedStreamCacheRef.current;
    if (prev && prev.baseState === streamState && prev.incoming === conversation.messages) {
      return prev.result;
    }
    let result: MessageStreamState;
    if (prev && prev.incoming === conversation.messages && prev.baseState !== streamState) {
      // Local state update (loadOlder, bottom trim, or optimistic reaction)
      // while the live snapshot has not changed yet.
      result = streamState;
    } else {
      const base = prev && prev.baseState === streamState ? prev.result : streamState;
      if (conversation.messages.length === 0) {
        result =
          base.messages.length === 0 && base.firstItemIndex === INITIAL_FIRST_ITEM_INDEX
            ? base
            : { messages: [], firstItemIndex: INITIAL_FIRST_ITEM_INDEX };
      } else if (isTailOnlyReferenceUpdate(base.messages, conversation.messages)) {
        result = { messages: conversation.messages, firstItemIndex: base.firstItemIndex };
      } else {
        const merged = mergeSnapshotMessages(base.messages, conversation.messages);
        result = merged === base.messages ? base : { ...base, messages: merged };
      }
    }
    mergedStreamCacheRef.current = {
      baseState: streamState,
      incoming: conversation.messages,
      result,
    };
    return result;
  }, [conversation.messages, streamState]);

  const streamStateRef = useRef(effectiveStreamState);
  streamStateRef.current = effectiveStreamState;
  const [runningThreads, setRunningThreads] = useState<Record<string, true>>({});
  const festivalTheme = useResolvedFestivalTheme();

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
  const isWelcomeVisible = effectiveStreamState.messages.length === 0;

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
    if (conversation.messages.length === 0) {
      setTrimmedOlder(false);
    }
  }, [conversation.messages.length]);

  const handleLoadOlder = useCallback(async (beforeMessageId: string) => {
    const page = await loadOlderMessages(beforeMessageId);
    if (page.messages.length > 0) {
      setStreamState(() => {
        const next = prependOlderMessages(streamStateRef.current, page.messages);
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
  const hasLoadedMessages = effectiveStreamState.messages.length > 0;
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
          setStreamState(() => {
            const nextState = prependOlderMessages(streamStateRef.current, page.messages);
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
      setStreamState(() => {
        const current = streamStateRef.current;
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
      inlineQuotes?: MessageInlineQuote[],
    ) => {
      handleClearJump();
      onSend(text, mentionIds, attachments, quoteMeta, inlineQuotes);
    },
    [handleClearJump, onSend],
  );

  // Optimistically mirror user reaction toggles into loaded paginated history
  // (for older messages outside the 100-message live snapshot window).
  const handleToggleReaction = useCallback(
    (messageId: string, emoji: string) => {
      if (!onToggleReaction) return;
      setStreamState(() => {
        const current = streamStateRef.current;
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
  const sentHistoryRef = useRef<readonly ComposerHistoryEntry[]>([]);
  const sentHistory = useMemo(() => {
    const next: ComposerHistoryEntry[] = effectiveStreamState.messages
      .flatMap((message) =>
        message.senderId === 'user' && message.kind === 'text' && message.text?.trim()
          ? [
              {
                text: message.text,
                ...(message.quoteMeta ? { quoteMeta: message.quoteMeta } : {}),
                ...(message.inlineQuotes?.length ? { inlineQuotes: message.inlineQuotes } : {}),
              },
            ]
          : [],
      )
      .reverse();
    const prev = sentHistoryRef.current;
    if (
      prev.length === next.length &&
      prev.every(
        (entry, idx) =>
          entry.text === next[idx]?.text &&
          entry.quoteMeta?.messageId === next[idx]?.quoteMeta?.messageId &&
          (entry.inlineQuotes?.length ?? 0) === (next[idx]?.inlineQuotes?.length ?? 0),
      )
    ) {
      return prev;
    }
    sentHistoryRef.current = next;
    return next;
  }, [effectiveStreamState.messages]);

  useEffect(() => {
    if (effectiveStreamState.messages.length === 0) {
      notifyMainWindowReady();
    }
  }, [effectiveStreamState.messages.length]);

  return (
    <main className="buddy-chat relative flex min-w-0 flex-1 overflow-hidden">
      <FestivalAmbientLayer festivalTheme={festivalTheme} />
      <div className="relative z-10 flex min-w-0 flex-1 flex-col">
        {effectiveStreamState.messages.length === 0 ? (
          <WelcomeCanvas onSend={(text) => handleSendMessage(text, [])} />
        ) : (
          <MessageStream
            conversationId={conversation.id}
            messages={effectiveStreamState.messages}
            firstItemIndex={effectiveStreamState.firstItemIndex}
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
  const currentAssistantName = assistantName(profile, t('company.assistantFallback'));

  const starterItems = [
    {
      key: 'plan',
      icon: <Compass size={17} strokeWidth={1.8} aria-hidden="true" />,
      title: t('chat.welcome.prompts.plan.title'),
      description: t('chat.welcome.prompts.plan.description'),
      message: t('chat.welcome.prompts.plan.message'),
    },
    {
      key: 'organize',
      icon: <Layers size={17} strokeWidth={1.8} aria-hidden="true" />,
      title: t('chat.welcome.prompts.organize.title'),
      description: t('chat.welcome.prompts.organize.description'),
      message: t('chat.welcome.prompts.organize.message'),
    },
    {
      key: 'ideas',
      icon: <Lightbulb size={17} strokeWidth={1.8} aria-hidden="true" />,
      title: t('chat.welcome.prompts.ideas.title'),
      description: t('chat.welcome.prompts.ideas.description'),
      message: t('chat.welcome.prompts.ideas.message'),
    },
    {
      key: 'task',
      icon: <ListChecks size={17} strokeWidth={1.8} aria-hidden="true" />,
      title: t('chat.welcome.prompts.task.title'),
      description: t('chat.welcome.prompts.task.description'),
      message: t('chat.welcome.prompts.task.message'),
    },
  ] as const;

  return (
    <div className="buddy-welcome min-h-0 flex-1 overflow-y-auto px-6">
      <div className="mx-auto flex min-h-full w-full max-w-[680px] flex-col items-center justify-center py-4 text-center">
        <div className="relative mb-2.5">
          <div className="buddy-welcome-halo absolute -inset-5 rounded-full blur-xl" />
          <BuddyMark size="2xl" interactive />
        </div>
        <div className="buddy-online-badge inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-medium">
          <span className="size-1.5 rounded-full bg-success" />
          <span>{t('chat.welcome.online')}</span>
        </div>
        <h1 className="buddy-welcome-title mt-2.5 text-[21px] font-bold tracking-tight">
          {t('chat.welcome.title', { name: currentAssistantName })}
        </h1>
        <p className="buddy-welcome-copy mt-1 max-w-[460px] text-[13px] leading-relaxed">
          {t('chat.welcome.description')}
        </p>

        <div className="mt-5 w-full space-y-2 text-left">
          <p className="buddy-welcome-label px-1 text-[11.5px] font-medium">
            {t('chat.welcome.tryOne')}
          </p>
          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
            {starterItems.map((item) => (
              <StarterPrompt
                key={item.key}
                icon={item.icon}
                title={item.title}
                description={item.description}
                onClick={() => onSend(item.message)}
              />
            ))}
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
      className="buddy-starter group flex w-full items-center gap-3 rounded-xl border px-3.5 py-3 text-left transition-all focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
    >
      <span className="buddy-starter-icon flex size-9 shrink-0 items-center justify-center rounded-lg">
        {icon}
      </span>
      <span className="min-w-0 flex-1">
        <span className="buddy-starter-title block truncate text-[13px] font-medium leading-snug">
          {title}
        </span>
        <span className="buddy-starter-description mt-0.5 line-clamp-1 block text-[11.5px] leading-relaxed">
          {description}
        </span>
      </span>
      <ArrowRight
        size={14}
        aria-hidden="true"
        className="buddy-starter-arrow shrink-0 opacity-0 transition-all group-hover:translate-x-0.5 group-hover:opacity-100 group-focus-visible:opacity-100"
      />
    </button>
  );
}
