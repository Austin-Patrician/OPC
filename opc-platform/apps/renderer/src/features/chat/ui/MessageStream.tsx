import {
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { Virtuoso, type Components, type VirtuosoHandle } from 'react-virtuoso';
import { ArrowDown, Check, ChevronDown, ChevronUp, Copy, LoaderCircle, MessageCircleMore, Quote, Reply, RotateCw, Search, X } from 'lucide-react';
import { Avatar } from '@/entities/agent/ui/Avatar';
import { assistantName, userName } from '@/entities/company/model/options';
import { useCompanyProfile } from '@/entities/company/model/useCompany';
import { BuddyMark } from '@/shared/ui/BuddyMark';
import { emitBuddySignal } from '@/shared/ui/buddyEvents';
import { useCopyFeedback } from '@/shared/ui/ChatEntityChips';
import {
  FOCUSGROUP_TOOLBAR_ATTR,
  useToolbarFocusgroupFallback,
} from '@/shared/ui/ToolbarTooltip';
import type { Agent } from '@/entities/agent/model/types';
import type { Message } from '@/entities/message/model/types';
import type { ChatAttachmentRef, MessageInlineQuote, MessageQuoteActor, MessageQuoteMeta } from '@opc/shared/domain';
import type { ChatMessagePage } from '@opc/shared/ipc';
import { formatFileSize, getFileIcon } from '@/shared/file-icon/file-icons';
import { openDocPreview } from '@/shared/model/docPreviewStore';
import { notifyMainWindowReady } from '@/shared/lib/windowReady';
import { RichText } from '@/entities/message/ui/RichText';
import {
  extractLeadingQuote,
  formatQuotePreview,
  resolveQuotedMessageTarget,
  splitBodyWithInlineQuotes,
} from '../model/composerQuotes';
import {
  filterResolvedActionBlocks,
  isActionCardBlock,
  isLocallyResolvedEmptyActionMessage,
  isVisibleChatMessage,
} from '../lib/messageList';
import {
  applySearchHighlights,
  clearSearchHighlights,
  computeCenteredScrollTop,
  computeGlobalMatchPosition,
  createSearchJumpNonce,
  findMessageHighlightRanges,
  getPrimaryRangeRect,
  isRectInComfortableBand,
  prefersReducedMotion,
  scrollElementToAsync,
  scrollHorizontalAncestorsIntoView,
  stepHistoryMatch,
  type HistoryMatchEntry,
  type SearchJumpTarget,
} from '../lib/searchHighlight';
import { AssistantContent } from './AssistantContent';
import { MessageReactionsBar, ReactionPickerTrigger } from './MessageReactions';
import { SpeakButton } from './SpeakButton';
import { TypingIndicator } from './TypingIndicator';
import { useTranslation } from 'react-i18next';

interface MessageStreamProps {
  conversationId: string;
  messages: readonly Message[];
  firstItemIndex: number;
  agents: readonly Agent[];
  typingNames: readonly string[];
  hasOlderMessages: boolean;
  onLoadOlder: (beforeMessageId: string) => Promise<ChatMessagePage>;
  searchJump?: SearchJumpTarget | null;
  historyMatches?: readonly HistoryMatchEntry[];
  historyTruncated?: boolean;
  historyLoading?: boolean;
  onNavigateSearchJump?: (next: SearchJumpTarget) => void;
  onReconcileMatchCount?: (messageId: string, liveMatchCount: number) => void;
  onClearSearchJump?: () => void;
  onJumpToMessage?: (messageId: string) => void;
  onAtBottomChange?: (atBottom: boolean) => void;
  onToggleReaction?: (messageId: string, emoji: string) => void;
}

interface StreamVirtuosoContext {
  loadingOlder: boolean;
  loadError: boolean;
  typingNames: readonly string[];
  onRetryLoadOlder: () => void;
  historyLoadingLabel: string;
  historyLoadFailedLabel: string;
}

const COLLAPSED_USER_MESSAGE_HEIGHT = 192;
const VIEWPORT_OVERSCAN = { top: 600, bottom: 600 };

const StreamHeader = memo(function StreamHeader({ context }: { context: StreamVirtuosoContext }) {
  return (
    <div className="flex h-9 items-center justify-center" role="status" aria-live="polite">
      {context.loadingOlder ? (
        <LoaderCircle size={15} className="animate-spin text-ink-tertiary" aria-label={context.historyLoadingLabel} />
      ) : null}
      {context.loadError ? (
        <button
          type="button"
          onClick={context.onRetryLoadOlder}
          className="rounded p-1 text-ink-tertiary hover:bg-surface-hover hover:text-ink"
          title={context.historyLoadFailedLabel}
          aria-label={context.historyLoadFailedLabel}
        >
          <RotateCw size={15} />
        </button>
      ) : null}
    </div>
  );
});

const StreamFooter = memo(function StreamFooter({ context }: { context: StreamVirtuosoContext }) {
  return (
    <div className="buddy-message-gutter min-w-0 max-w-full px-6 pt-3 pb-6">
      <TypingIndicator names={context.typingNames} />
    </div>
  );
});

const VIRTUOSO_COMPONENTS: Components<Message, StreamVirtuosoContext> = {
  Header: StreamHeader,
  Footer: StreamFooter,
};

function getMessageKey(_: number, message: Message): string {
  return message.id;
}

function findMessageElements(
  scroller: HTMLElement,
  messageId: string,
): { rowEl: HTMLElement; bodyEl: HTMLElement } | null {
  const escaped =
    typeof CSS !== 'undefined' && typeof CSS.escape === 'function'
      ? CSS.escape(messageId)
      : messageId.replaceAll('"', '\\"');
  const rowEl = scroller.querySelector<HTMLElement>(`[data-message-id="${escaped}"]`);
  if (!rowEl) return null;
  const bodyEl = rowEl.querySelector<HTMLElement>('[data-message-body="true"]') ?? rowEl;
  return { rowEl, bodyEl };
}

function collectVisibleHighlightRanges(
  scroller: HTMLElement,
  query: string,
  matchedIds: ReadonlySet<string>,
  activeMessageId: string,
): { allRanges: Range[]; activeMessageRanges: Range[] } {
  const allRanges: Range[] = [];
  let activeMessageRanges: Range[] = [];
  const rows = scroller.querySelectorAll<HTMLElement>('[data-message-id]');
  for (let i = 0; i < rows.length; i += 1) {
    const row = rows[i]!;
    const msgId = row.dataset.messageId;
    if (!msgId || !matchedIds.has(msgId)) continue;
    const bodyEl = row.querySelector<HTMLElement>('[data-message-body="true"]') ?? row;
    const ranges = findMessageHighlightRanges(bodyEl, query);
    if (ranges.length > 0) {
      allRanges.push(...ranges);
      if (msgId === activeMessageId) {
        activeMessageRanges = ranges;
      }
    }
  }
  return { allRanges, activeMessageRanges };
}

function resolveOccurrenceIndex(requested: number | 'first' | 'last', length: number): number {
  if (length <= 0) return 0;
  if (requested === 'first') return 0;
  if (requested === 'last') return length - 1;
  return ((requested % length) + length) % length;
}

function waitAnimationFrame(): Promise<void> {
  return new Promise((resolve) => {
    window.requestAnimationFrame(() => resolve());
  });
}

/**
 * Virtualized message list. Only the visible window is mounted, so a
 * conversation with thousands of turns keeps a flat memory profile.
 */
export function MessageStream({
  conversationId,
  messages,
  firstItemIndex,
  agents,
  typingNames,
  hasOlderMessages,
  onLoadOlder,
  searchJump,
  historyMatches,
  historyTruncated = false,
  historyLoading = false,
  onNavigateSearchJump,
  onReconcileMatchCount,
  onClearSearchJump,
  onJumpToMessage,
  onAtBottomChange,
  onToggleReaction,
}: MessageStreamProps) {
  const { t } = useTranslation();
  const profile = useCompanyProfile();
  // Preserve stable Map identity across structured-cloned streaming snapshots when
  // agent metadata hasn't changed, preventing Virtuoso itemContent invalidation.
  const agentMapCacheRef = useRef<{ key: string; map: Map<string, Agent> }>({
    key: '',
    map: new Map(),
  });
  const agentById = useMemo(() => {
    const key = agents
      .map((agent) => `${agent.id}\0${agent.name}\0${agent.role ?? ''}\0${agent.avatarUrl ?? ''}`)
      .join('\n');
    if (agentMapCacheRef.current.key === key) {
      return agentMapCacheRef.current.map;
    }
    const next = new Map(agents.map((agent) => [agent.id, agent]));
    agentMapCacheRef.current = { key, map: next };
    return next;
  }, [agents]);
  const currentUserName = userName(profile, t('company.userFallback'));
  const currentAssistantName = assistantName(profile, t('company.assistantFallback'));
  const [resolvedReportIds, setResolvedReportIds] = useState<Set<string>>(() => new Set());
  const handleActionCardResolved = useCallback((reportId: string) => {
    setResolvedReportIds((prev) => {
      if (prev.has(reportId)) return prev;
      const next = new Set(prev);
      next.add(reportId);
      return next;
    });
  }, []);
  const visibleMessages = useMemo(
    () => messages.filter(
      (message) => isVisibleChatMessage(message) && !isLocallyResolvedEmptyActionMessage(message, resolvedReportIds),
    ),
    [messages, resolvedReportIds],
  );
  const quoteJumpCacheRef = useRef<{
    nonStreamingCount: number;
    firstId: string | undefined;
    map: Map<string, string>;
  }>({ nonStreamingCount: -1, firstId: undefined, map: new Map() });
  const quoteJumpTargetByMessageId = useMemo(() => {
    let nonStreamingCount = 0;
    for (let i = 0; i < visibleMessages.length; i += 1) {
      if (!visibleMessages[i]!.streaming) nonStreamingCount += 1;
    }
    const firstId = visibleMessages[0]?.id;
    if (
      quoteJumpCacheRef.current.nonStreamingCount === nonStreamingCount &&
      quoteJumpCacheRef.current.firstId === firstId
    ) {
      return quoteJumpCacheRef.current.map;
    }
    const map = new Map<string, string>();
    for (let i = 0; i < visibleMessages.length; i += 1) {
      const msg = visibleMessages[i]!;
      if (msg.senderId !== 'user' || !msg.text?.startsWith('>')) continue;
      const explicitId = msg.quoteMeta?.messageId?.trim();
      if (explicitId && explicitId !== msg.id) {
        map.set(msg.id, explicitId);
        continue;
      }
      const parsed = extractLeadingQuote(msg.text);
      if (!parsed.quote) continue;
      const resolved = resolveQuotedMessageTarget(
        visibleMessages,
        msg.id,
        parsed.quote,
        msg.quoteMeta,
      );
      if (resolved) map.set(msg.id, resolved);
    }
    quoteJumpCacheRef.current = { nonStreamingCount, firstId, map };
    return map;
  }, [visibleMessages]);
  const [initialTopMostItemIndex] = useState<{ index: number; align: 'center' | 'end' }>(() => {
    if (searchJump?.messageId) {
      const targetIdx = visibleMessages.findIndex((message) => message.id === searchJump.messageId);
      if (targetIdx >= 0) {
        return { index: targetIdx, align: 'center' };
      }
    }
    return { index: Math.max(0, visibleMessages.length - 1), align: 'end' };
  });
  const [hasMore, setHasMore] = useState(hasOlderMessages);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [atBottom, setAtBottom] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const [initialStreamReady, setInitialStreamReady] = useState(
    () => visibleMessages.length <= 1 || Boolean(searchJump?.messageId),
  );
  const initialSettleTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const loadingRef = useRef(false);
  const jumpingRef = useRef(false);
  const userScrolledUpRef = useRef(false);
  const atBottomRef = useRef(true);
  const streamScrollRafRef = useRef<number | null>(null);
  const lastScrollerTopRef = useRef(0);
  const [scrollerEl, setScrollerEl] = useState<HTMLElement | null>(null);
  const virtuosoRef = useRef<VirtuosoHandle>(null);
  const completedJumpNonceRef = useRef<string | null>(null);
  const jumpOpIdRef = useRef(0);
  const activeRangesRef = useRef<Range[]>([]);
  const highlightTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [highlightedMessageId, setHighlightedMessageId] = useState<string | null>(null);
  const [matchState, setMatchState] = useState<{ total: number; activeIndex: number; resolved: boolean }>({
    total: 0,
    activeIndex: 0,
    resolved: false,
  });
  const matchedMessageIds = useMemo(() => {
    const ids = new Set<string>();
    if (historyMatches) {
      for (const entry of historyMatches) {
        ids.add(entry.messageId);
      }
    }
    if (searchJump?.messageId) {
      ids.add(searchJump.messageId);
    }
    return ids;
  }, [historyMatches, searchJump?.messageId]);
  const matchedMessageIdsRef = useRef<ReadonlySet<string>>(matchedMessageIds);
  matchedMessageIdsRef.current = matchedMessageIds;
  const lastTailIdRef = useRef<string | undefined>(visibleMessages.at(-1)?.id);

  useEffect(() => setHasMore(hasOlderMessages), [hasOlderMessages]);

  const handleScrollerRef = useCallback((ref: HTMLElement | Window | null) => {
    setScrollerEl(ref instanceof HTMLElement ? ref : null);
  }, []);

  useEffect(() => {
    if (!scrollerEl) return undefined;
    lastScrollerTopRef.current = scrollerEl.scrollTop;
    let lastTouchY: number | null = null;
    const onWheel = (event: WheelEvent) => {
      if (event.deltaY < 0) {
        userScrolledUpRef.current = true;
      }
    };
    const onTouchStart = (event: TouchEvent) => {
      lastTouchY = event.touches[0]?.clientY ?? null;
    };
    const onTouchMove = (event: TouchEvent) => {
      const currentY = event.touches[0]?.clientY;
      if (lastTouchY !== null && currentY !== undefined && currentY > lastTouchY) {
        userScrolledUpRef.current = true;
      }
      if (currentY !== undefined) lastTouchY = currentY;
    };
    const onScroll = () => {
      const currentTop = scrollerEl.scrollTop;
      if (currentTop < lastScrollerTopRef.current - 2) {
        userScrolledUpRef.current = true;
      }
      lastScrollerTopRef.current = currentTop;
    };
    scrollerEl.addEventListener('wheel', onWheel, { passive: true });
    scrollerEl.addEventListener('touchstart', onTouchStart, { passive: true });
    scrollerEl.addEventListener('touchmove', onTouchMove, { passive: true });
    scrollerEl.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      scrollerEl.removeEventListener('wheel', onWheel);
      scrollerEl.removeEventListener('touchstart', onTouchStart);
      scrollerEl.removeEventListener('touchmove', onTouchMove);
      scrollerEl.removeEventListener('scroll', onScroll);
    };
  }, [scrollerEl]);

  const tailMessage = visibleMessages.at(-1);
  const isStreamingTail = Boolean(tailMessage?.streaming);
  const streamingTailTextLength = isStreamingTail ? (tailMessage?.text?.length ?? 0) : 0;

  // Fluid per-frame scroll pinning while the assistant streams at the bottom:
  // eliminates Virtuoso's 48px `atBottomThreshold` dead-zone jumps and stacked
  // 100ms `SIZE_INCREASED` timers while strictly honoring `userScrolledUpRef`.
  useEffect(() => {
    if (!isStreamingTail || !scrollerEl || userScrolledUpRef.current || !atBottomRef.current) {
      return undefined;
    }
    if (streamScrollRafRef.current !== null) {
      return undefined;
    }
    streamScrollRafRef.current = window.requestAnimationFrame(() => {
      streamScrollRafRef.current = null;
      if (userScrolledUpRef.current || !atBottomRef.current) return;
      const targetTop = Math.max(0, scrollerEl.scrollHeight - scrollerEl.clientHeight);
      if (targetTop > scrollerEl.scrollTop + 1) {
        lastScrollerTopRef.current = targetTop;
        scrollerEl.scrollTop = targetTop;
      }
    });
    return undefined;
  }, [isStreamingTail, scrollerEl, streamingTailTextLength]);

  useEffect(
    () => () => {
      if (streamScrollRafRef.current !== null) {
        window.cancelAnimationFrame(streamScrollRafRef.current);
        streamScrollRafRef.current = null;
      }
    },
    [],
  );

  useEffect(() => {
    const tail = visibleMessages.at(-1);
    if (!tail) {
      lastTailIdRef.current = undefined;
      return;
    }
    if (tail.id !== lastTailIdRef.current) {
      lastTailIdRef.current = tail.id;
      if (tail.senderId === 'user') {
        userScrolledUpRef.current = false;
        virtuosoRef.current?.scrollToIndex({
          index: visibleMessages.length - 1,
          align: 'end',
          behavior: 'smooth',
        });
      }
    }
  }, [visibleMessages]);

  const flashRowHighlight = useCallback(
    (messageId: string, durationMs: number, onComplete?: () => void) => {
      setHighlightedMessageId(messageId);
      if (highlightTimerRef.current) clearTimeout(highlightTimerRef.current);
      highlightTimerRef.current = setTimeout(() => {
        setHighlightedMessageId((current) => (current === messageId ? null : current));
        highlightTimerRef.current = null;
        onComplete?.();
      }, durationMs);
    },
    [],
  );

  const alignToSearchMatch = useCallback(
    async (params: {
      messageId: string;
      query: string;
      rowIndex: number;
      requestedMatch: number | 'first' | 'last';
      flashRow: boolean;
      reason?: 'search' | 'quote';
    }) => {
      const scroller = scrollerEl;
      if (!scroller) return;

      const opId = ++jumpOpIdRef.current;
      jumpingRef.current = true;
      userScrolledUpRef.current = true;

      const releaseJumpGuard = () => {
        window.setTimeout(() => {
          if (opId === jumpOpIdRef.current) {
            jumpingRef.current = false;
          }
        }, 140);
      };

      try {
        let found = findMessageElements(scroller, params.messageId);
        if (!found) {
          virtuosoRef.current?.scrollToIndex({
            index: params.rowIndex,
            align: 'center',
            behavior: 'auto',
          });
          for (let frame = 0; frame < 36; frame += 1) {
            await waitAnimationFrame();
            if (opId !== jumpOpIdRef.current) return;
            found = findMessageElements(scroller, params.messageId);
            if (found) break;
            if (frame === 10 || frame === 22) {
              virtuosoRef.current?.scrollToIndex({
                index: params.rowIndex,
                align: 'center',
                behavior: 'auto',
              });
            }
          }
        }

        if (!found || opId !== jumpOpIdRef.current) return;

        // Allow expanded long user messages and freshly mounted Markdown blocks to flush layout.
        await waitAnimationFrame();
        await waitAnimationFrame();
        if (opId !== jumpOpIdRef.current) return;

        found = findMessageElements(scroller, params.messageId);
        if (!found) return;

        const trimmedQuery = params.query.trim();
        const { allRanges, activeMessageRanges } = trimmedQuery
          ? collectVisibleHighlightRanges(
              scroller,
              trimmedQuery,
              matchedMessageIdsRef.current,
              params.messageId,
            )
          : { allRanges: [], activeMessageRanges: [] };
        activeRangesRef.current = allRanges;

        if (activeMessageRanges.length > 0) {
          const resolvedIndex = resolveOccurrenceIndex(
            params.requestedMatch,
            activeMessageRanges.length,
          );
          const activeRange = activeMessageRanges[resolvedIndex]!;
          applySearchHighlights(allRanges, activeRange);
          onReconcileMatchCount?.(params.messageId, activeMessageRanges.length);
          setMatchState({
            total: activeMessageRanges.length,
            activeIndex: resolvedIndex,
            resolved: true,
          });

          scrollHorizontalAncestorsIntoView(activeRange, found.bodyEl);
          const rangeRect = getPrimaryRangeRect(activeRange);
          if (rangeRect) {
            const scrollerRect = scroller.getBoundingClientRect();
            const targetTop = computeCenteredScrollTop({
              scrollerTop: scrollerRect.top,
              scrollerHeight: scrollerRect.height,
              scrollerScrollTop: scroller.scrollTop,
              scrollerScrollHeight: scroller.scrollHeight,
              targetTop: rangeRect.top,
              targetHeight: rangeRect.height,
            });
            await scrollElementToAsync(scroller, {
              top: targetTop,
              behavior: prefersReducedMotion() ? 'auto' : 'smooth',
            });
            if (opId !== jumpOpIdRef.current) return;

            // Re-verify once after smooth scroll settles in case images/code blocks adjusted heights.
            await waitAnimationFrame();
            if (opId !== jumpOpIdRef.current) return;

            const settledFound = findMessageElements(scroller, params.messageId);
            if (settledFound) {
              const settled = collectVisibleHighlightRanges(
                scroller,
                trimmedQuery,
                matchedMessageIdsRef.current,
                params.messageId,
              );
              activeRangesRef.current = settled.allRanges;
              const freshIndex = Math.min(
                resolvedIndex,
                Math.max(0, settled.activeMessageRanges.length - 1),
              );
              const freshRange = settled.activeMessageRanges[freshIndex] ?? null;
              applySearchHighlights(settled.allRanges, freshRange);
              if (settled.activeMessageRanges.length > 0) {
                onReconcileMatchCount?.(params.messageId, settled.activeMessageRanges.length);
              }
              if (freshRange) {
                scrollHorizontalAncestorsIntoView(freshRange, settledFound.bodyEl);
                const settledRect = getPrimaryRangeRect(freshRange);
                const settledScrollerRect = scroller.getBoundingClientRect();
                if (settledRect && !isRectInComfortableBand(settledScrollerRect, settledRect)) {
                  const correctedTop = computeCenteredScrollTop({
                    scrollerTop: settledScrollerRect.top,
                    scrollerHeight: settledScrollerRect.height,
                    scrollerScrollTop: scroller.scrollTop,
                    scrollerScrollHeight: scroller.scrollHeight,
                    targetTop: settledRect.top,
                    targetHeight: settledRect.height,
                  });
                  scroller.scrollTo({ top: correctedTop, behavior: 'auto' });
                }
              }
            }
          }

          if (params.flashRow) {
            flashRowHighlight(params.messageId, 1_800);
          }
          return;
        }

        // No text match inside body (e.g., date/sender-only filter): align the message row itself.
        if (allRanges.length > 0) {
          applySearchHighlights(allRanges, null);
        } else {
          clearSearchHighlights();
        }
        setMatchState({ total: 0, activeIndex: 0, resolved: true });
        const rowRect = found.rowEl.getBoundingClientRect();
        const scrollerRect = scroller.getBoundingClientRect();
        const isTallMessage = rowRect.height > scrollerRect.height * 0.75;
        const targetTop = isTallMessage
          ? Math.max(0, Math.round(scroller.scrollTop + (rowRect.top - scrollerRect.top) - 24))
          : computeCenteredScrollTop({
              scrollerTop: scrollerRect.top,
              scrollerHeight: scrollerRect.height,
              scrollerScrollTop: scroller.scrollTop,
              scrollerScrollHeight: scroller.scrollHeight,
              targetTop: rowRect.top,
              targetHeight: rowRect.height,
            });
        await scrollElementToAsync(scroller, {
          top: targetTop,
          behavior: prefersReducedMotion() ? 'auto' : 'smooth',
        });
        if (opId !== jumpOpIdRef.current) return;
        flashRowHighlight(
          params.messageId,
          params.reason === 'quote' ? 2_200 : 4_000,
          trimmedQuery ? undefined : () => onClearSearchJump?.(),
        );
      } finally {
        releaseJumpGuard();
      }
    },
    [flashRowHighlight, onClearSearchJump, onReconcileMatchCount, scrollerEl],
  );

  useEffect(() => {
    if (!searchJump) {
      completedJumpNonceRef.current = null;
      jumpOpIdRef.current += 1;
      jumpingRef.current = false;
      activeRangesRef.current = [];
      clearSearchHighlights();
      setHighlightedMessageId(null);
      setMatchState({ total: 0, activeIndex: 0, resolved: false });
      if (highlightTimerRef.current) clearTimeout(highlightTimerRef.current);
      highlightTimerRef.current = null;
      return;
    }
    if (!scrollerEl) return;
    if (completedJumpNonceRef.current === searchJump.nonce) return;

    const index = visibleMessages.findIndex((message) => message.id === searchJump.messageId);
    if (index < 0) return;

    completedJumpNonceRef.current = searchJump.nonce;
    setMatchState({ total: 0, activeIndex: 0, resolved: false });
    void alignToSearchMatch({
      messageId: searchJump.messageId,
      query: searchJump.query,
      rowIndex: index,
      requestedMatch: searchJump.matchPosition ?? 'first',
      flashRow: true,
      reason: searchJump.reason,
    });
  }, [alignToSearchMatch, scrollerEl, searchJump, visibleMessages]);

  // Keep Custom Highlight ranges synchronized across all mounted matching messages as
  // Virtuoso virtualizes rows in/out or async Markdown/Mermaid blocks finish rendering.
  useEffect(() => {
    if (!scrollerEl || !searchJump?.query.trim()) return undefined;
    const messageId = searchJump.messageId;
    const query = searchJump.query.trim();
    const activeIndex = matchState.activeIndex;
    let rafId: number | null = null;

    const resync = () => {
      rafId = null;
      if (jumpingRef.current) return;
      const { allRanges, activeMessageRanges } = collectVisibleHighlightRanges(
        scrollerEl,
        query,
        matchedMessageIdsRef.current,
        messageId,
      );
      activeRangesRef.current = allRanges;
      const clampedIndex = Math.min(activeIndex, Math.max(0, activeMessageRanges.length - 1));
      const activeRange = activeMessageRanges[clampedIndex] ?? null;
      applySearchHighlights(allRanges, activeRange);
      if (activeMessageRanges.length > 0) {
        onReconcileMatchCount?.(messageId, activeMessageRanges.length);
        setMatchState((current) =>
          current.total === activeMessageRanges.length &&
          current.activeIndex === clampedIndex &&
          current.resolved
            ? current
            : { total: activeMessageRanges.length, activeIndex: clampedIndex, resolved: true },
        );
      }
    };

    // Immediately highlight neighboring visible matching messages once historyMatches finishes indexing.
    if (!jumpingRef.current) {
      rafId = window.requestAnimationFrame(resync);
    }

    const observer = new MutationObserver((records) => {
      if (rafId !== null || jumpingRef.current) return;
      const hasDisconnected =
        activeRangesRef.current.length === 0 ||
        activeRangesRef.current.some(
          (range) => !range.startContainer.isConnected || !range.endContainer.isConnected,
        );
      let touchedMatchingRow = hasDisconnected;
      if (!touchedMatchingRow) {
        for (let i = 0; i < records.length; i += 1) {
          const record = records[i]!;
          const targetEl =
            record.target.nodeType === Node.ELEMENT_NODE
              ? (record.target as Element)
              : record.target.parentElement;
          const nearestRow = targetEl?.closest<HTMLElement>('[data-message-id]');
          if (nearestRow?.dataset.messageId && matchedMessageIdsRef.current.has(nearestRow.dataset.messageId)) {
            touchedMatchingRow = true;
            break;
          }
          for (let j = 0; j < record.addedNodes.length; j += 1) {
            const added = record.addedNodes[j];
            if (!(added instanceof HTMLElement)) continue;
            if (added.dataset.messageId && matchedMessageIdsRef.current.has(added.dataset.messageId)) {
              touchedMatchingRow = true;
              break;
            }
            const nested = added.querySelector<HTMLElement>('[data-message-id]');
            if (nested?.dataset.messageId && matchedMessageIdsRef.current.has(nested.dataset.messageId)) {
              touchedMatchingRow = true;
              break;
            }
          }
          if (touchedMatchingRow) break;
        }
      }
      if (!touchedMatchingRow) return;
      rafId = window.requestAnimationFrame(resync);
    });

    observer.observe(scrollerEl, { childList: true, subtree: true });
    return () => {
      observer.disconnect();
      if (rafId !== null) window.cancelAnimationFrame(rafId);
    };
  }, [matchState.activeIndex, matchedMessageIds, onReconcileMatchCount, scrollerEl, searchJump]);

  const handleDismissSearchJump = useCallback(() => {
    jumpOpIdRef.current += 1;
    jumpingRef.current = false;
    activeRangesRef.current = [];
    clearSearchHighlights();
    setHighlightedMessageId(null);
    setMatchState({ total: 0, activeIndex: 0, resolved: false });
    onClearSearchJump?.();
  }, [onClearSearchJump]);

  useEffect(() => {
    if (!searchJump?.query.trim()) return undefined;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      if (document.querySelector('[role="dialog"], dialog[open]')) return;
      handleDismissSearchJump();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [handleDismissSearchJump, searchJump]);

  const effectiveOccurrenceIndex =
    !matchState.resolved && searchJump?.matchPosition === 'last'
      ? Number.MAX_SAFE_INTEGER
      : matchState.activeIndex;

  const globalMatchPosition = useMemo(() => {
    if (!searchJump?.query.trim()) return null;
    return computeGlobalMatchPosition(
      historyMatches ?? [],
      searchJump.messageId,
      effectiveOccurrenceIndex,
    );
  }, [effectiveOccurrenceIndex, historyMatches, searchJump]);

  const displayTotalMatches = globalMatchPosition ? globalMatchPosition.total : matchState.total;
  const displayCurrentMatch = globalMatchPosition
    ? globalMatchPosition.current
    : matchState.total > 0
      ? matchState.activeIndex + 1
      : 0;

  const stepSearchMatch = useCallback(
    (delta: -1 | 1) => {
      if (!searchJump?.query.trim()) return;
      const entries = historyMatches ?? [];
      if (entries.length > 0) {
        const currentEntry = entries.find((entry) => entry.messageId === searchJump.messageId);
        const clampedOccurrence =
          currentEntry
            ? Math.max(0, Math.min(Math.max(1, currentEntry.matchCount) - 1, effectiveOccurrenceIndex))
            : matchState.activeIndex;
        const step = stepHistoryMatch(
          entries,
          searchJump.messageId,
          clampedOccurrence,
          delta,
        );
        if (!step) return;
        if (step.kind === 'same-message') {
          const rowIndex = visibleMessages.findIndex((message) => message.id === step.messageId);
          if (rowIndex < 0) return;
          void alignToSearchMatch({
            messageId: step.messageId,
            query: searchJump.query,
            rowIndex,
            requestedMatch: step.occurrenceIndex,
            flashRow: false,
          });
          return;
        }
        onNavigateSearchJump?.({
          messageId: step.messageId,
          query: searchJump.query,
          nonce: createSearchJumpNonce(),
          ...(searchJump.filters ? { filters: searchJump.filters } : {}),
          matchPosition: step.matchPosition,
        });
        return;
      }

      const rowIndex = visibleMessages.findIndex((message) => message.id === searchJump.messageId);
      if (rowIndex < 0) return;
      void alignToSearchMatch({
        messageId: searchJump.messageId,
        query: searchJump.query,
        rowIndex,
        requestedMatch: matchState.activeIndex + delta,
        flashRow: false,
      });
    },
    [
      alignToSearchMatch,
      effectiveOccurrenceIndex,
      historyMatches,
      matchState.activeIndex,
      onNavigateSearchJump,
      searchJump,
      visibleMessages,
    ],
  );

  useEffect(() => () => {
    if (highlightTimerRef.current) clearTimeout(highlightTimerRef.current);
    clearSearchHighlights();
  }, []);

  const followOutput = useCallback((isAtBottom: boolean) => {
    if (!isAtBottom || userScrolledUpRef.current) return false;
    return 'auto' as const;
  }, []);

  const handleAtBottomChange = useCallback((next: boolean) => {
    atBottomRef.current = next;
    setAtBottom(next);
    if (next) {
      userScrolledUpRef.current = false;
    }
    onAtBottomChange?.(next);
  }, [onAtBottomChange]);

  const markInitialStreamReady = useCallback(() => {
    if (initialSettleTimerRef.current) {
      clearTimeout(initialSettleTimerRef.current);
      initialSettleTimerRef.current = null;
    }
    setInitialStreamReady(true);
  }, []);

  const handleTotalListHeightChanged = useCallback(() => {
    if (initialStreamReady) return;
    if (initialSettleTimerRef.current) {
      clearTimeout(initialSettleTimerRef.current);
    }
    // Use a plain timer rather than rAF so hidden-window startup on macOS
    // settles promptly before `BrowserWindow.show()` instead of stalling on throttled rAF.
    initialSettleTimerRef.current = setTimeout(() => {
      initialSettleTimerRef.current = null;
      setInitialStreamReady(true);
    }, 60);
  }, [initialStreamReady]);

  useEffect(() => {
    if (initialStreamReady) {
      notifyMainWindowReady();
      return undefined;
    }
    const fallback = setTimeout(markInitialStreamReady, 420);
    return () => {
      clearTimeout(fallback);
      if (initialSettleTimerRef.current) {
        clearTimeout(initialSettleTimerRef.current);
        initialSettleTimerRef.current = null;
      }
    };
  }, [initialStreamReady, markInitialStreamReady]);

  const oldestVisibleMessageId = visibleMessages[0]?.id;
  const loadOlder = useCallback(async () => {
    if (!hasMore || loadingRef.current || jumpingRef.current) return;
    if (!oldestVisibleMessageId) return;
    loadingRef.current = true;
    setLoadingOlder(true);
    setLoadError(false);
    try {
      const page = await onLoadOlder(oldestVisibleMessageId);
      setHasMore(page.hasMore);
    } catch {
      setLoadError(true);
    } finally {
      loadingRef.current = false;
      setLoadingOlder(false);
    }
  }, [hasMore, oldestVisibleMessageId, onLoadOlder]);

  const handleRetryLoadOlder = useCallback(() => {
    void loadOlder();
  }, [loadOlder]);

  const handleStartReached = useCallback(() => {
    void loadOlder();
  }, [loadOlder]);

  const virtuosoContext = useMemo<StreamVirtuosoContext>(() => ({
    loadingOlder,
    loadError,
    typingNames,
    onRetryLoadOlder: handleRetryLoadOlder,
    historyLoadingLabel: t('chat.historyLoading'),
    historyLoadFailedLabel: t('chat.historyLoadFailed'),
  }), [loadingOlder, loadError, typingNames, handleRetryLoadOlder, t]);

  const jumpTargetMessageId = searchJump?.messageId;

  const renderItem = useCallback((_: number, message: Message) => (
    <div
      data-message-id={message.id}
      className={`buddy-message-gutter min-w-0 max-w-full rounded-xl px-6 py-3 transition-colors duration-300 ${message.id === highlightedMessageId ? 'bg-amber-400/15 ring-1 ring-amber-400/30' : ''}`}
    >
      <MessageRow
        conversationId={conversationId}
        message={message}
        agent={agentById.get(message.senderId)}
        userName={currentUserName}
        assistantName={currentAssistantName}
        forceExpandUserText={message.id === jumpTargetMessageId}
        resolvedReportIds={resolvedReportIds}
        onActionCardResolved={handleActionCardResolved}
        quoteJumpTargetId={quoteJumpTargetByMessageId.get(message.id)}
        onJumpToMessage={onJumpToMessage}
        onToggleReaction={onToggleReaction}
      />
    </div>
  ), [agentById, conversationId, currentAssistantName, currentUserName, handleActionCardResolved, highlightedMessageId, jumpTargetMessageId, onJumpToMessage, onToggleReaction, quoteJumpTargetByMessageId, resolvedReportIds]);

  const jumpToLatest = useCallback(() => {
    userScrolledUpRef.current = false;
    atBottomRef.current = true;
    if (searchJump) {
      handleDismissSearchJump();
    }
    virtuosoRef.current?.scrollToIndex({
      index: visibleMessages.length - 1,
      align: 'end',
      behavior: 'smooth',
    });
  }, [handleDismissSearchJump, searchJump, visibleMessages.length]);

  return (
    <div className="buddy-stream-wrap relative min-h-0 min-w-0 max-w-full flex-1 overflow-x-hidden">
      <div
        aria-hidden="true"
        className="buddy-stream-fade pointer-events-none absolute inset-x-0 top-0 z-10 h-5 bg-gradient-to-b from-[var(--panel-bg-base)] to-transparent"
      />
      {searchJump?.query.trim() ? (
        <div
          role="region"
          aria-label={t('chat.search.matchBarLabel')}
          className="buddy-search-match-bar absolute top-3 left-1/2 z-20 flex max-w-[min(92%,460px)] -translate-x-1/2 items-center gap-1.5 rounded-full border border-line bg-surface/95 px-3 py-1.5 text-xs text-ink shadow-popover backdrop-blur-md"
        >
          <Search
            size={13}
            className="shrink-0 text-amber-600 [[data-theme='dark']_&]:text-amber-400"
            aria-hidden="true"
          />
          <span className="min-w-0 truncate font-medium" title={searchJump.query}>
            “{searchJump.query}”
          </span>
          <span className="shrink-0 tabular-nums text-ink-tertiary" role="status" aria-live="polite">
            {displayTotalMatches > 0
              ? t('chat.search.matchCount', {
                  current: displayCurrentMatch,
                  total: historyTruncated ? `${displayTotalMatches}+` : displayTotalMatches,
                })
              : historyLoading || !matchState.resolved
                ? '…'
                : t('chat.search.matchNotVisible')}
          </span>
          {historyLoading ? (
            <LoaderCircle size={12} className="shrink-0 animate-spin text-ink-tertiary" aria-hidden="true" />
          ) : null}
          {displayTotalMatches > 1 ? (
            <span className="flex shrink-0 items-center gap-0.5 border-l border-line pl-1.5">
              <button
                type="button"
                onClick={() => stepSearchMatch(-1)}
                aria-label={t('chat.search.prevMatch')}
                title={t('chat.search.prevMatch')}
                className="inline-flex size-6 items-center justify-center rounded-full text-ink-secondary transition-colors hover:bg-surface-hover hover:text-ink focus-visible:outline-2 focus-visible:outline-accent"
              >
                <ChevronUp size={14} />
              </button>
              <button
                type="button"
                onClick={() => stepSearchMatch(1)}
                aria-label={t('chat.search.nextMatch')}
                title={t('chat.search.nextMatch')}
                className="inline-flex size-6 items-center justify-center rounded-full text-ink-secondary transition-colors hover:bg-surface-hover hover:text-ink focus-visible:outline-2 focus-visible:outline-accent"
              >
                <ChevronDown size={14} />
              </button>
            </span>
          ) : null}
          <button
            type="button"
            onClick={handleDismissSearchJump}
            aria-label={t('chat.search.clearHighlight')}
            title={t('chat.search.clearHighlight')}
            className="inline-flex size-6 shrink-0 items-center justify-center rounded-full text-ink-tertiary transition-colors hover:bg-surface-hover hover:text-ink focus-visible:outline-2 focus-visible:outline-accent"
          >
            <X size={13} />
          </button>
        </div>
      ) : null}
      <Virtuoso<Message, StreamVirtuosoContext>
        ref={virtuosoRef}
        scrollerRef={handleScrollerRef}
        data={visibleMessages}
        context={virtuosoContext}
        firstItemIndex={firstItemIndex}
        className={`h-full min-w-0 max-w-full overflow-x-hidden ${initialStreamReady ? 'opacity-100' : 'opacity-0'}`}
        defaultItemHeight={96}
        atBottomThreshold={48}
        followOutput={followOutput}
        atBottomStateChange={handleAtBottomChange}
        totalListHeightChanged={handleTotalListHeightChanged}
        startReached={handleStartReached}
        initialTopMostItemIndex={initialTopMostItemIndex}
        computeItemKey={getMessageKey}
        increaseViewportBy={VIEWPORT_OVERSCAN}
        components={VIRTUOSO_COMPONENTS}
        itemContent={renderItem}
      />
      <div
        aria-hidden="true"
        className="buddy-stream-fade pointer-events-none absolute inset-x-0 bottom-0 z-10 h-6 bg-gradient-to-t from-[var(--panel-bg-base)] to-transparent"
      />
      {initialStreamReady && !atBottom && visibleMessages.length > 0 ? (
        <button
          type="button"
          onClick={jumpToLatest}
          className="buddy-jump-to-bottom absolute bottom-4 left-1/2 z-20 inline-flex h-8 -translate-x-1/2 items-center gap-1.5 rounded-full border border-line bg-surface px-3.5 text-xs font-medium text-ink-secondary shadow-popover transition hover:border-line-strong hover:bg-surface-hover hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/40"
        >
          <ArrowDown size={14} strokeWidth={2} />
          {t('chat.jumpToLatest')}
        </button>
      ) : null}
    </div>
  );
}

export function resolveUserQuoteText(text?: string): string | undefined {
  if (!text?.trim()) return undefined;
  const parsed = extractLeadingQuote(text);
  return parsed.body.trim() || parsed.quote?.trim() || undefined;
}

export const MessageRow = memo(function MessageRow({
  conversationId,
  message,
  agent,
  userName,
  assistantName: assistantDisplayName,
  forceExpandUserText,
  resolvedReportIds,
  onActionCardResolved,
  quoteJumpTargetId,
  onJumpToMessage,
  onToggleReaction,
}: {
  conversationId: string;
  message: Message;
  agent?: Agent;
  userName: string;
  assistantName: string;
  forceExpandUserText?: boolean;
  resolvedReportIds: ReadonlySet<string>;
  onActionCardResolved: (reportId: string) => void;
  quoteJumpTargetId?: string;
  onJumpToMessage?: (messageId: string) => void;
  onToggleReaction?: (messageId: string, emoji: string) => void;
}) {
  const { t } = useTranslation();
  const [speakError, setSpeakError] = useState<string | null>(null);
  useEffect(() => {
    setSpeakError(null);
  }, [message.id]);
  const handleToggleReaction = useCallback(
    (emoji: string) => {
      onToggleReaction?.(message.id, emoji);
    },
    [message.id, onToggleReaction],
  );
  const userReactedEmojis = useMemo(() => {
    const set = new Set<string>();
    for (const reaction of message.reactions ?? []) {
      if (reaction.actor === 'user') set.add(reaction.emoji);
    }
    return set;
  }, [message.reactions]);
  const filteredBlocks = useMemo(
    () => (
      message.content?.length
        ? filterResolvedActionBlocks(message.content, resolvedReportIds)
        : [{ type: 'markdown' as const, text: message.text ?? '' }]
    ),
    [message.content, message.text, resolvedReportIds],
  );

  if (message.kind === 'system') {
    return (
      <div className="flex justify-center py-1">
        <span
          data-message-body="true"
          className="rounded-full border border-line/80 bg-surface-muted px-3 py-1 text-xs-plus text-ink-tertiary"
        >
          {message.text}
        </span>
      </div>
    );
  }

  const isRouter = message.senderId === 'router';
  const displayName =
    message.senderId === 'user'
      ? userName
      : isRouter
        ? assistantDisplayName
        : message.senderName;
  const displayRole = isRouter ? undefined : message.senderRole;
  const avatarUrl = message.senderAvatarUrl ?? agent?.avatarUrl;
  const isStreaming = Boolean(message.streaming);
  const containsActionCard = filteredBlocks.some(isActionCardBlock);

  if (!isVisibleChatMessage(message)) return null;
  if (isLocallyResolvedEmptyActionMessage(message, resolvedReportIds)) return null;

  if (message.senderId === 'user') {
    const channelMeta = message.channelMeta;
    const userQuoteText = resolveUserQuoteText(message.text);
    const hasUserActions = Boolean(message.text?.trim() || onToggleReaction);
    return (
      <div className="min-w-0 max-w-full space-y-2.5">
        {message.timeHeader ? <TimeHeader value={message.timeHeader} /> : null}
        <div className="group flex min-w-0 max-w-full flex-col items-end">
          {channelMeta ? (
            <span className="mb-1 inline-flex items-center gap-1 rounded-full border border-line/80 bg-surface px-2 py-0.5 text-[11px] text-ink-tertiary">
              <span>{t('chat.channelMeta.from', { channel: channelMeta.channelName })}</span>
              {channelMeta.chatKind === 'group' ? (
                <span>· {t('chat.channelMeta.group')}</span>
              ) : null}
            </span>
          ) : null}
          <UserMessageBubbleStack
            conversationId={conversationId}
            messageId={message.id}
            text={message.text}
            quoteMeta={message.quoteMeta}
            inlineQuotes={message.inlineQuotes}
            attachments={message.attachments}
            userDisplayName={displayName}
            assistantDisplayName={assistantDisplayName}
            forceExpand={forceExpandUserText}
            jumpTargetMessageId={quoteJumpTargetId}
            onJumpToMessage={onJumpToMessage}
            sideActions={
              hasUserActions ? (
                <UserMessageActions
                  text={message.text?.trim() ? message.text : undefined}
                  quoteText={userQuoteText}
                  sourceLabel={displayName}
                  messageId={message.id}
                  activeUserEmojis={userReactedEmojis}
                  onReact={onToggleReaction ? handleToggleReaction : undefined}
                />
              ) : null
            }
          />
          {onToggleReaction ? (
            <MessageReactionsBar
              reactions={message.reactions}
              align="end"
              assistantLabel={assistantDisplayName}
              onToggle={handleToggleReaction}
            />
          ) : null}
        </div>
      </div>
    );
  }

  const hasAssistantText = Boolean(message.text?.trim());
  const canShowAssistantActions = !containsActionCard && hasAssistantText;
  const showAssistantActions = canShowAssistantActions && !isStreaming;

  return (
    <div className="min-w-0 max-w-full space-y-1.5">
      {message.timeHeader ? <TimeHeader value={message.timeHeader} /> : null}
      <div className="group flex min-w-0 max-w-full flex-col items-start">
        <div className="mb-1.5 flex items-center gap-2">
          {isRouter ? (
            <span className="inline-flex origin-left scale-[0.82] items-center">
              <BuddyMark size="xs" animated={isStreaming} />
            </span>
          ) : (
            <Avatar
              name={displayName}
              src={avatarUrl}
              size="sm"
              className="size-6"
            />
          )}
          <span className="text-[12.5px] font-medium text-ink-secondary">{displayName}</span>
          {displayRole ? (
            <span className="rounded bg-surface-muted px-1.5 py-px text-2xs text-ink-tertiary">
              {displayRole}
            </span>
          ) : null}
          {message.channelMeta ? (
            <span className="rounded bg-accent-soft px-1.5 py-px text-[11px] font-medium text-accent-ink">
              {t('chat.channelMeta.syncedTo', { channel: message.channelMeta.channelName })}
            </span>
          ) : null}
          <span className="text-[11px] text-ink-quaternary">{message.timestamp}</span>
        </div>
        {containsActionCard ? (
          <div
            data-message-body="true"
            data-streaming={isStreaming ? 'true' : undefined}
            data-translatable={isStreaming ? undefined : 'true'}
            data-quotable={isStreaming ? undefined : 'true'}
            data-quote-source={displayName}
            data-quote-actor={isRouter ? 'assistant' : 'agent'}
            data-quote-message-id={message.id}
            className="w-full min-w-0 max-w-full overflow-hidden text-[15px] leading-[1.72] break-words text-ink"
          >
            <AssistantContent
              blocks={filteredBlocks}
              streaming={isStreaming}
              onActionCardResolved={onActionCardResolved}
            />
            {isStreaming ? (
              <span
                aria-label="正在生成"
                className="ml-1 inline-block h-4 w-1.5 translate-y-0.5 animate-pulse rounded-sm bg-accent/80 align-middle"
              />
            ) : null}
          </div>
        ) : (
          <div className="buddy-agent-row flex w-full min-w-0 max-w-full items-end gap-2">
            <div
              data-message-body="true"
              data-streaming={isStreaming ? 'true' : undefined}
              data-translatable={isStreaming ? undefined : 'true'}
              data-quotable={isStreaming ? undefined : 'true'}
              data-quote-source={displayName}
              data-quote-actor={isRouter ? 'assistant' : 'agent'}
              data-quote-message-id={message.id}
              className={
                canShowAssistantActions
                  ? 'buddy-agent-bubble w-fit min-w-0 max-w-[min(calc(100%-7rem),37.5rem)] overflow-hidden text-[15px] leading-[1.72] break-words text-ink'
                  : 'buddy-agent-bubble w-fit min-w-0 max-w-full overflow-hidden text-[15px] leading-[1.72] break-words text-ink'
              }
            >
              <AssistantContent
                blocks={filteredBlocks}
                streaming={isStreaming}
                onActionCardResolved={onActionCardResolved}
              />
              {isStreaming ? (
                <span
                  aria-label="正在生成"
                  className="ml-1 inline-block h-4 w-1.5 translate-y-0.5 animate-pulse rounded-sm bg-accent/80 align-middle"
                />
              ) : null}
            </div>
            {showAssistantActions && message.text ? (
              <AssistantMessageActions
                text={message.text}
                sourceLabel={displayName}
                quoteActor={isRouter ? 'assistant' : 'agent'}
                messageId={message.id}
                activeUserEmojis={userReactedEmojis}
                onReact={onToggleReaction ? handleToggleReaction : undefined}
                onSpeakError={setSpeakError}
              />
            ) : null}
          </div>
        )}
        {speakError ? (
          <p role="status" className="mt-1 max-w-full text-2xs text-danger">
            {speakError}
          </p>
        ) : null}
        {!isStreaming && onToggleReaction ? (
          <MessageReactionsBar
            reactions={message.reactions}
            align="start"
            assistantLabel={assistantDisplayName}
            onToggle={handleToggleReaction}
          />
        ) : null}
      </div>
    </div>
  );
});

export interface UserMessageBubbleStackProps {
  conversationId: string;
  messageId: string;
  text?: string;
  quoteMeta?: MessageQuoteMeta;
  inlineQuotes?: readonly MessageInlineQuote[];
  attachments?: readonly ChatAttachmentRef[];
  userDisplayName: string;
  assistantDisplayName: string;
  forceExpand?: boolean;
  jumpTargetMessageId?: string;
  onJumpToMessage?: (messageId: string) => void;
  sideActions?: ReactNode;
}

export const UserMessageBubbleStack = memo(function UserMessageBubbleStack({
  conversationId,
  messageId,
  text,
  quoteMeta,
  inlineQuotes,
  attachments,
  userDisplayName,
  assistantDisplayName,
  forceExpand = false,
  jumpTargetMessageId,
  onJumpToMessage,
  sideActions,
}: UserMessageBubbleStackProps) {
  const { t } = useTranslation();
  const parsed = useMemo(
    () => (text?.trim() ? extractLeadingQuote(text) : { quote: null, body: '' }),
    [text],
  );
  const quotePreview = useMemo(
    () => (parsed.quote ? formatQuotePreview(parsed.quote) : ''),
    [parsed.quote],
  );

  const quoteActor: MessageQuoteActor = quoteMeta?.actor ?? 'assistant';
  const quoteSourceAttr =
    quoteActor === 'user'
      ? userDisplayName
      : quoteActor === 'agent'
        ? quoteMeta?.sourceLabel?.trim() || assistantDisplayName
        : assistantDisplayName;
  const replyCaption =
    quoteActor === 'user'
      ? t('chat.quoteReplyHeader.repliedToSelf')
      : t('chat.quoteReplyHeader.repliedTo', { source: quoteSourceAttr });

  const resolvedJumpTargetId =
    jumpTargetMessageId?.trim() ||
    (quoteMeta?.messageId?.trim() && quoteMeta.messageId.trim() !== messageId
      ? quoteMeta.messageId.trim()
      : undefined);
  const isJumpable = Boolean(resolvedJumpTargetId && onJumpToMessage);
  const handleJumpToQuote = useCallback(() => {
    if (!resolvedJumpTargetId || !onJumpToMessage) return;
    const selected =
      typeof window !== 'undefined' ? window.getSelection()?.toString().trim() : '';
    if (selected) return;
    onJumpToMessage(resolvedJumpTargetId);
  }, [onJumpToMessage, resolvedJumpTargetId]);

  const hasBody = Boolean(parsed.body.trim());
  const hasAttachments = Boolean(attachments?.length);
  const hasMainBubble = hasBody || hasAttachments || !parsed.quote;

  const quoteBlock = parsed.quote ? (
    <blockquote
      data-testid="user-message-quote"
      data-stacked={hasMainBubble ? 'true' : 'false'}
      data-jumpable={isJumpable ? 'true' : undefined}
      data-translatable="true"
      data-quotable="true"
      data-quote-source={quoteSourceAttr}
      data-quote-actor={quoteActor}
      data-quote-message-id={quoteMeta?.messageId}
      title={isJumpable ? undefined : parsed.quote}
      className="buddy-reply-quote-bubble"
    >
      {isJumpable ? (
        <button
          type="button"
          data-testid="user-message-quote-jump"
          data-allow-selection-actions="true"
          aria-description={t('chat.quoteReplyHeader.jumpToOriginal')}
          title={parsed.quote}
          onClick={handleJumpToQuote}
          className="buddy-reply-quote-trigger"
        >
          <span className="buddy-reply-quote-clamp">{quotePreview}</span>
        </button>
      ) : (
        <div className="buddy-reply-quote-clamp">{quotePreview}</div>
      )}
    </blockquote>
  ) : null;

  return (
    <div data-message-body="true" className="flex w-full min-w-0 max-w-full flex-col items-end">
      {parsed.quote ? (
        <>
          <div
            data-testid="user-reply-caption"
            data-search-ignore="true"
            className="buddy-reply-caption"
          >
            <Reply className="size-3 shrink-0" strokeWidth={2} aria-hidden="true" />
            <span>{replyCaption}</span>
          </div>
          {hasMainBubble ? (
            quoteBlock
          ) : (
            <div
              data-quote-only="true"
              className="buddy-user-row flex w-full min-w-0 max-w-full items-end justify-end gap-1.5"
            >
              {sideActions}
              {quoteBlock}
            </div>
          )}
        </>
      ) : null}
      {hasMainBubble ? (
        <div
          data-has-quote={parsed.quote ? 'true' : undefined}
          className="buddy-user-row flex w-full min-w-0 max-w-full items-end justify-end gap-1.5"
        >
          {sideActions}
          <div
            data-has-quote={parsed.quote ? 'true' : undefined}
            className="buddy-user-bubble min-w-0 max-w-[min(calc(100%-5.5rem),82%,560px)] rounded-[20px] rounded-br-[6px] px-4 py-2.5 text-[14.5px] leading-[1.62] break-words"
          >
            {hasBody ? (
              <UserMessageText
                text={parsed.body}
                inlineQuotes={inlineQuotes}
                quoteSource={userDisplayName}
                quoteActor="user"
                quoteMessageId={messageId}
                forceExpand={forceExpand}
                onJumpToMessage={onJumpToMessage}
              />
            ) : null}
            <AttachmentList
              conversationId={conversationId}
              messageId={messageId}
              attachments={attachments}
            />
          </div>
        </div>
      ) : null}
    </div>
  );
});

function hasLikelyLongUserText(text: string): boolean {
  return text.length > 260 || text.split('\n').length >= 8;
}

const UserMessageText = memo(function UserMessageText({
  text,
  inlineQuotes,
  quoteSource,
  quoteActor,
  quoteMessageId,
  forceExpand = false,
  onJumpToMessage,
}: {
  text: string;
  inlineQuotes?: readonly MessageInlineQuote[];
  quoteSource?: string;
  quoteActor?: MessageQuoteActor;
  quoteMessageId?: string;
  forceExpand?: boolean;
  onJumpToMessage?: (messageId: string) => void;
}) {
  const { t } = useTranslation();
  const contentRef = useRef<HTMLDivElement>(null);
  const [expanded, setExpanded] = useState(forceExpand);
  const [isLong, setIsLong] = useState(() => hasLikelyLongUserText(text));
  const bodySegments = useMemo(
    () => splitBodyWithInlineQuotes(text, inlineQuotes),
    [inlineQuotes, text],
  );

  useEffect(() => {
    if (forceExpand) {
      setExpanded(true);
    }
  }, [forceExpand]);

  useLayoutEffect(() => {
    const content = contentRef.current;
    if (!content) return undefined;

    const measure = () => {
      const next = content.scrollHeight > COLLAPSED_USER_MESSAGE_HEIGHT;
      setIsLong((current) => current === next ? current : next);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(content);
    return () => observer.disconnect();
  }, [text, inlineQuotes]);

  const handleJumpInlineQuote = useCallback(
    (targetId: string) => {
      if (!onJumpToMessage) return;
      const selected =
        typeof window !== 'undefined' ? window.getSelection()?.toString().trim() : '';
      if (selected) return;
      onJumpToMessage(targetId);
    },
    [onJumpToMessage],
  );

  return (
    <>
      <div className="relative">
        <div
          ref={contentRef}
          data-translatable="true"
          data-quotable="true"
          data-quote-source={quoteSource}
          data-quote-actor={quoteActor}
          data-quote-message-id={quoteMessageId}
          className={`min-w-0 w-full max-w-[42em] whitespace-pre-wrap [overflow-wrap:anywhere] ${isLong && !expanded ? 'max-h-48 overflow-hidden' : ''}`}
        >
          {bodySegments.map((segment, index) => {
            if (segment.kind === 'text') {
              return <RichText key={`t-${index}`} text={segment.value} />;
            }
            const item = segment.quote;
            const preview = formatQuotePreview(item.text);
            const fullTitle = item.sourceLabel
              ? `${t('chat.quoteTray.fromSource', { source: item.sourceLabel })}: ${item.text}`
              : item.text;
            const targetId =
              item.messageId?.trim() && item.messageId.trim() !== quoteMessageId
                ? item.messageId.trim()
                : undefined;
            const content = (
              <>
                <span className="buddy-sent-inline-quote-icon" aria-hidden="true">
                  <MessageCircleMore className="size-3" strokeWidth={1.9} />
                </span>
                <span className="buddy-inline-quote-chip-text">
                  <span className="buddy-quote-mark" aria-hidden="true">“</span>
                  <span className="buddy-inline-quote-chip-snippet">{preview}</span>
                  <span className="buddy-quote-mark" aria-hidden="true">”</span>
                </span>
              </>
            );
            if (targetId && onJumpToMessage) {
              return (
                <button
                  key={`iq-${index}-${item.start}`}
                  type="button"
                  data-testid="user-inline-quote-jump"
                  data-allow-selection-actions="true"
                  aria-description={t('chat.quoteReplyHeader.jumpToOriginal')}
                  title={fullTitle}
                  onClick={() => handleJumpInlineQuote(targetId)}
                  className="buddy-sent-inline-quote buddy-sent-inline-quote-jumpable"
                >
                  {content}
                </button>
              );
            }
            return (
              <span
                key={`iq-${index}-${item.start}`}
                data-testid="user-inline-quote"
                title={fullTitle}
                className="buddy-sent-inline-quote"
              >
                {content}
              </span>
            );
          })}
        </div>
        {isLong && !expanded ? (
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-x-0 bottom-0 h-8 bg-gradient-to-t from-[var(--bubble-user)] to-transparent"
          />
        ) : null}
      </div>
      {isLong ? (
        <button
          type="button"
          aria-expanded={expanded}
          onClick={() => setExpanded((current) => !current)}
          className="mt-2 inline-flex min-h-7 items-center gap-1 rounded-md px-1 text-xs-plus font-medium text-accent-ink transition-colors hover:text-accent focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
        >
          {expanded ? <><ChevronUp className="size-3.5" aria-hidden="true" />收起</> : <><ChevronDown className="size-3.5" aria-hidden="true" />展开全文</>}
        </button>
      ) : null}
    </>
  );
});

const AttachmentList = memo(function AttachmentList({
  conversationId,
  messageId,
  attachments,
}: {
  conversationId: string;
  messageId: string;
  attachments?: readonly ChatAttachmentRef[];
}) {
  const { t } = useTranslation();
  if (!attachments?.length) return null;
  return (
    <div
      className="buddy-sent-attachments"
      data-multi={attachments.length > 1 ? 'true' : undefined}
      aria-label={`已发送 ${attachments.length} 个附件`}
    >
      {attachments.map((file) => {
        const extension = file.name.includes('.') ? file.name.split('.').pop() : undefined;
        const missing = file.availability === 'missing';
        if (missing) {
          return (
            <div key={file.id} className="buddy-sent-attachment buddy-sent-attachment-missing">
              <span className="buddy-sent-attachment-icon" dangerouslySetInnerHTML={{ __html: getFileIcon(extension, file.name) }} aria-hidden="true" />
              <span className="buddy-sent-attachment-meta">
                <span className="buddy-sent-attachment-name" title={file.name}>{file.name}</span>
                <span className="buddy-sent-attachment-detail">{formatFileSize(file.size)} · 文件不可用</span>
              </span>
            </div>
          );
        }
        return (
          <button
            key={file.id}
            type="button"
            title={t('chat.artifact.preview')}
            onClick={() =>
              openDocPreview({
                source: {
                  kind: 'attachment',
                  conversationId,
                  messageId,
                  attachmentId: file.id,
                },
                fileName: file.name,
                bytes: file.size,
              })
            }
            className="buddy-sent-attachment cursor-pointer transition-colors hover:border-line-strong hover:bg-surface-hover/60"
          >
            <span className="buddy-sent-attachment-icon" dangerouslySetInnerHTML={{ __html: getFileIcon(extension, file.name) }} aria-hidden="true" />
            <span className="buddy-sent-attachment-meta">
              <span className="buddy-sent-attachment-name" title={file.name}>{file.name}</span>
              <span className="buddy-sent-attachment-detail">{formatFileSize(file.size)}</span>
            </span>
          </button>
        );
      })}
    </div>
  );
});

const UserMessageActions = memo(function UserMessageActions({
  text,
  quoteText,
  sourceLabel,
  messageId,
  activeUserEmojis,
  onReact,
}: {
  text?: string;
  quoteText?: string;
  sourceLabel?: string;
  messageId?: string;
  activeUserEmojis?: ReadonlySet<string>;
  onReact?: (emoji: string) => void;
}) {
  const { t } = useTranslation();
  const toolbarRef = useRef<HTMLDivElement>(null);
  const { state, announcement, triggerCopy } = useCopyFeedback(
    t('chat.entity.copied'),
    t('chat.entity.copyFailed'),
  );
  useToolbarFocusgroupFallback(
    toolbarRef,
    `${Boolean(text)}:${Boolean(quoteText)}:${Boolean(onReact)}`,
  );

  return (
    <>
      <div
        ref={toolbarRef}
        role="toolbar"
        aria-label={t('chat.messageActions')}
        data-search-ignore="true"
        data-testid="user-message-actions"
        {...FOCUSGROUP_TOOLBAR_ATTR}
        className="buddy-message-actions buddy-message-actions-user"
      >
        {text ? (
          <button
            type="button"
            onClick={() => void triggerCopy(text)}
            data-copied={state === 'copied' ? '' : undefined}
            aria-label={t('chat.copyMessage')}
            title={t(state === 'copied' ? 'chat.entity.copied' : 'chat.copyMessage')}
            className="buddy-message-action-btn"
          >
            {state === 'copied' ? (
              <Check className="size-3.5 text-success" aria-hidden="true" />
            ) : (
              <Copy className="size-3.5" aria-hidden="true" />
            )}
          </button>
        ) : null}
        {quoteText ? (
          <button
            type="button"
            onClick={() =>
              emitBuddySignal({
                kind: 'quote',
                mode: 'reply',
                text: quoteText,
                ...(sourceLabel ? { sourceLabel } : {}),
                actor: 'user',
                ...(messageId ? { messageId } : {}),
              })
            }
            aria-label={t('chat.quoteReply')}
            title={t('chat.quoteReply')}
            className="buddy-message-action-btn"
          >
            <Quote className="size-3.5 -scale-x-100" aria-hidden="true" />
          </button>
        ) : null}
        {onReact ? (
          <ReactionPickerTrigger
            align="end"
            activeUserEmojis={activeUserEmojis}
            onSelect={onReact}
          />
        ) : null}
      </div>
      <span className="sr-only" role="status">
        {announcement}
      </span>
    </>
  );
});

const AssistantMessageActions = memo(function AssistantMessageActions({
  text,
  sourceLabel,
  quoteActor,
  messageId,
  activeUserEmojis,
  onReact,
  onSpeakError,
}: {
  text: string;
  sourceLabel?: string;
  quoteActor?: MessageQuoteActor;
  messageId?: string;
  activeUserEmojis?: ReadonlySet<string>;
  onReact?: (emoji: string) => void;
  onSpeakError: (error: string | null) => void;
}) {
  const { t } = useTranslation();
  const toolbarRef = useRef<HTMLDivElement>(null);
  const { state, announcement, triggerCopy } = useCopyFeedback(
    t('chat.responseCopied'),
    t('chat.entity.copyFailed'),
  );
  useToolbarFocusgroupFallback(toolbarRef, Boolean(onReact));

  return (
    <>
      <div
        ref={toolbarRef}
        role="toolbar"
        aria-label={t('chat.messageActions')}
        data-search-ignore="true"
        data-testid="assistant-message-actions"
        {...FOCUSGROUP_TOOLBAR_ATTR}
        className="buddy-message-actions buddy-message-actions-agent"
      >
        <button
          type="button"
          onClick={() => void triggerCopy(text)}
          data-copied={state === 'copied' ? '' : undefined}
          aria-label={t('chat.copyResponse')}
          title={t(state === 'copied' ? 'chat.responseCopied' : 'chat.copyResponse')}
          className="buddy-message-action-btn"
        >
          {state === 'copied' ? (
            <Check className="size-3.5 text-success" aria-hidden="true" />
          ) : (
            <Copy className="size-3.5" aria-hidden="true" />
          )}
        </button>
        <button
          type="button"
          onClick={() =>
            emitBuddySignal({
              kind: 'quote',
              mode: 'reply',
              text,
              ...(sourceLabel ? { sourceLabel } : {}),
              ...(quoteActor ? { actor: quoteActor } : {}),
              ...(messageId ? { messageId } : {}),
            })
          }
          aria-label={t('chat.quoteReply')}
          title={t('chat.quoteReply')}
          className="buddy-message-action-btn"
        >
          <Quote className="size-3.5" aria-hidden="true" />
        </button>
        <SpeakButton text={text} onError={onSpeakError} />
        {onReact ? (
          <ReactionPickerTrigger
            align="start"
            activeUserEmojis={activeUserEmojis}
            onSelect={onReact}
          />
        ) : null}
      </div>
      <span className="sr-only" role="status">
        {announcement}
      </span>
    </>
  );
});

const TimeHeader = memo(function TimeHeader({ value }: { value: string }) {
  return <div className="py-3 text-center text-[11.5px] font-medium text-ink-quaternary select-none">{value}</div>;
});
