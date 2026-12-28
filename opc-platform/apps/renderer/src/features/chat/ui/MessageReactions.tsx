import { memo, useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Plus, Search, SmilePlus, X } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { MessageReaction } from '@opc/shared/domain';
import {
  QUICK_REACTION_EMOJIS,
  REACTION_EMOJI_CATEGORIES,
  groupMessageReactions,
  normalizeReactionEmoji,
  type GroupedMessageReaction,
} from '@opc/shared/reactions';

interface MessageReactionsBarProps {
  reactions?: readonly MessageReaction[];
  align: 'start' | 'end';
  assistantLabel: string;
  onToggle: (emoji: string) => void;
}

function reactionTooltip(
  group: GroupedMessageReaction,
  assistantLabel: string,
  t: (key: string, params?: Record<string, string>) => string,
): string {
  if (group.reactedByUser && group.reactedByRouter) {
    return t('chat.reactions.byBoth', { assistant: assistantLabel, emoji: group.emoji });
  }
  if (group.reactedByUser) {
    return t('chat.reactions.byUser', { emoji: group.emoji });
  }
  return t('chat.reactions.byRouter', { assistant: assistantLabel, emoji: group.emoji });
}

/**
 * Compact pill cluster attached to the bottom corner of a chat bubble.
 * Clicking any pill toggles the user's own reaction (`+1` / remove).
 */
export const MessageReactionsBar = memo(function MessageReactionsBar({
  reactions,
  align,
  assistantLabel,
  onToggle,
}: MessageReactionsBarProps) {
  const { t } = useTranslation();
  const grouped = useMemo(() => groupMessageReactions(reactions), [reactions]);
  if (grouped.length === 0) return null;

  return (
    <div
      role="group"
      aria-label={t('chat.reactions.groupLabel')}
      data-testid="message-reactions-bar"
      className={
        align === 'end'
          ? 'buddy-reactions-row relative z-[2] -mt-2 mr-2 flex max-w-[min(82%,560px)] flex-wrap items-center justify-end gap-1'
          : 'buddy-reactions-row mt-2 flex flex-wrap items-center justify-start gap-1'
      }
    >
      {grouped.map((group) => {
        const title = reactionTooltip(group, assistantLabel, t);
        return (
          <button
            key={group.emoji}
            type="button"
            aria-pressed={group.reactedByUser}
            aria-label={title}
            title={title}
            data-active={group.reactedByUser ? 'true' : undefined}
            data-router={group.reactedByRouter ? 'true' : undefined}
            onClick={() => onToggle(group.emoji)}
            className="buddy-reaction-pill"
          >
            <span className="buddy-reaction-emoji" aria-hidden="true">
              {group.emoji}
            </span>
            {group.count > 1 ? (
              <span className="buddy-reaction-count">{group.count}</span>
            ) : null}
          </button>
        );
      })}
    </div>
  );
});

interface ReactionPickerTriggerProps {
  align: 'start' | 'end';
  activeUserEmojis?: ReadonlySet<string>;
  onSelect: (emoji: string) => void;
}

function supportsPositionArea(): boolean {
  return (
    typeof CSS !== 'undefined' &&
    typeof CSS.supports === 'function' &&
    CSS.supports('position-area: block-start')
  );
}

/**
 * Native Popover API (`popover="auto"`) reaction picker anchored to a subtle
 * trigger button. Renders in the browser top layer so it never clips inside
 * virtualized scroll containers, and degrades cleanly via `getBoundingClientRect`
 * when CSS Anchor Positioning is unavailable.
 */
export const ReactionPickerTrigger = memo(function ReactionPickerTrigger({
  align,
  activeUserEmojis,
  onSelect,
}: ReactionPickerTriggerProps) {
  const { t, i18n } = useTranslation();
  const rawId = useId();
  const popoverId = `reaction-picker-${rawId.replace(/[^a-zA-Z0-9_-]/g, '')}`;
  const triggerRef = useRef<HTMLButtonElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);

  const [isOpen, setIsOpen] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [activeCategory, setActiveCategory] = useState<string>(REACTION_EMOJI_CATEGORIES[0]!.id);
  const [query, setQuery] = useState('');
  const [fallbackPos, setFallbackPos] = useState<{ top: number; left: number } | null>(null);

  const isEn = i18n.language.toLowerCase().startsWith('en');

  const computeFallbackPosition = useCallback(
    (isExpandedPanel: boolean) => {
      if (supportsPositionArea()) {
        setFallbackPos(null);
        return;
      }
      const trigger = triggerRef.current;
      if (!trigger) return;
      const rect = trigger.getBoundingClientRect();
      const panelWidth = isExpandedPanel ? 312 : 292;
      const panelHeight = isExpandedPanel ? 300 : 46;
      const pad = 10;
      const preferAbove = rect.top > panelHeight + 16;
      const top = preferAbove
        ? Math.max(pad, rect.top - panelHeight - 8)
        : Math.min(window.innerHeight - panelHeight - pad, rect.bottom + 8);
      const rawLeft = align === 'end' ? rect.right - panelWidth : rect.left;
      const left = Math.max(pad, Math.min(window.innerWidth - panelWidth - pad, rawLeft));
      setFallbackPos({ top, left });
    },
    [align],
  );

  useEffect(() => {
    const el = popoverRef.current;
    if (!el) return undefined;
    const onBeforeToggle = (event: Event) => {
      const opening =
        'newState' in event ? (event as ToggleEvent).newState === 'open' : !el.matches(':popover-open');
      if (opening) {
        computeFallbackPosition(false);
      }
    };
    const onToggle = (event: Event) => {
      const nextOpen =
        'newState' in event
          ? (event as ToggleEvent).newState === 'open'
          : el.matches(':popover-open');
      setIsOpen(nextOpen);
      if (nextOpen) {
        computeFallbackPosition(false);
      } else {
        setExpanded(false);
        setQuery('');
      }
    };
    el.addEventListener('beforetoggle', onBeforeToggle);
    el.addEventListener('toggle', onToggle);
    return () => {
      el.removeEventListener('beforetoggle', onBeforeToggle);
      el.removeEventListener('toggle', onToggle);
    };
  }, [computeFallbackPosition]);

  useEffect(() => {
    if (!isOpen || supportsPositionArea()) return undefined;
    const handleViewportChange = () => computeFallbackPosition(expanded);
    window.addEventListener('resize', handleViewportChange, { passive: true });
    window.addEventListener('scroll', handleViewportChange, { capture: true, passive: true });
    return () => {
      window.removeEventListener('resize', handleViewportChange);
      window.removeEventListener('scroll', handleViewportChange, true);
    };
  }, [computeFallbackPosition, expanded, isOpen]);

  useEffect(() => {
    if (isOpen && expanded) {
      computeFallbackPosition(true);
      searchInputRef.current?.focus();
    }
  }, [computeFallbackPosition, expanded, isOpen]);

  const closePopover = useCallback(() => {
    const el = popoverRef.current as (HTMLDivElement & { hidePopover?: () => void }) | null;
    try {
      el?.hidePopover?.();
    } catch {
      setIsOpen(false);
    }
  }, []);

  const handleTriggerClick = useCallback(() => {
    const el = popoverRef.current as
      | (HTMLDivElement & { togglePopover?: () => void; showPopover?: () => void })
      | null;
    if (!el) return;
    // Fallback for test environments (jsdom/happy-dom) where popovertarget doesn't natively toggle.
    if (typeof el.togglePopover !== 'function') {
      setIsOpen((prev) => {
        const next = !prev;
        if (next) computeFallbackPosition(false);
        else {
          setExpanded(false);
          setQuery('');
        }
        return next;
      });
    }
  }, [computeFallbackPosition]);

  const handlePick = useCallback(
    (emoji: string) => {
      onSelect(emoji);
      closePopover();
    },
    [closePopover, onSelect],
  );

  const trimmedQuery = query.trim().toLowerCase();
  const directEmoji = useMemo(
    () => (query.trim() ? normalizeReactionEmoji(query.trim()) : null),
    [query],
  );

  const visibleItems = useMemo(() => {
    if (!trimmedQuery) {
      return (
        REACTION_EMOJI_CATEGORIES.find((cat) => cat.id === activeCategory)?.items ??
        REACTION_EMOJI_CATEGORIES[0]!.items
      );
    }
    const matches: Array<{ emoji: string; keywords: string }> = [];
    const seen = new Set<string>();
    for (const category of REACTION_EMOJI_CATEGORIES) {
      for (const item of category.items) {
        if (seen.has(item.emoji)) continue;
        if (
          item.emoji === query.trim() ||
          item.keywords.toLowerCase().includes(trimmedQuery)
        ) {
          seen.add(item.emoji);
          matches.push(item);
        }
      }
    }
    if (directEmoji && !seen.has(directEmoji)) {
      matches.unshift({ emoji: directEmoji, keywords: directEmoji });
    }
    return matches;
  }, [activeCategory, directEmoji, query, trimmedQuery]);

  const popoverNode = (
    <div
      ref={popoverRef}
      id={popoverId}
      popover="auto"
      data-align={align}
      data-expanded={expanded ? 'true' : undefined}
      data-fallback-open={isOpen && !supportsPositionArea() ? 'true' : undefined}
      style={
        fallbackPos
          ? { position: 'fixed', top: `${fallbackPos.top}px`, left: `${fallbackPos.left}px`, margin: 0 }
          : undefined
      }
      className="buddy-reaction-popover"
    >
      {/* Quick one-click reaction bar */}
      <div className="flex items-center gap-0.5">
        {QUICK_REACTION_EMOJIS.map((emoji) => {
          const active = activeUserEmojis?.has(emoji);
          return (
            <button
              key={emoji}
              type="button"
              aria-pressed={Boolean(active)}
              aria-label={t('chat.reactions.pickEmoji', { emoji })}
              data-active={active ? 'true' : undefined}
              onClick={() => handlePick(emoji)}
              className="buddy-reaction-quick-btn"
            >
              {emoji}
            </button>
          );
        })}
        <span className="mx-0.5 h-4 w-px bg-line/80" aria-hidden="true" />
        <button
          type="button"
          aria-expanded={expanded}
          aria-label={expanded ? t('chat.reactions.lessEmojis') : t('chat.reactions.moreEmojis')}
          title={expanded ? t('chat.reactions.lessEmojis') : t('chat.reactions.moreEmojis')}
          onClick={() => setExpanded((prev) => !prev)}
          className="buddy-reaction-more-btn"
        >
          {expanded ? <X className="size-3.5" /> : <Plus className="size-3.5" />}
        </button>
      </div>

      {/* Expandable searchable categorized emoji palette */}
      {expanded ? (
        <div className="mt-2 border-t border-line/80 pt-2">
          <div className="relative mb-2">
            <Search
              className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-ink-quaternary"
              aria-hidden="true"
            />
            <input
              ref={searchInputRef}
              type="text"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter' && visibleItems[0]) {
                  event.preventDefault();
                  handlePick(visibleItems[0].emoji);
                }
              }}
              placeholder={t('chat.reactions.searchPlaceholder')}
              aria-label={t('chat.reactions.searchPlaceholder')}
              className="h-7 w-full rounded-lg border border-line bg-surface-muted/70 pr-7 pl-8 text-xs text-ink placeholder:text-ink-quaternary focus:border-accent focus:outline-none"
            />
            {query ? (
              <button
                type="button"
                aria-label={t('chat.reactions.clearSearch')}
                onClick={() => {
                  setQuery('');
                  searchInputRef.current?.focus();
                }}
                className="absolute top-1/2 right-1.5 inline-flex size-5 -translate-y-1/2 items-center justify-center rounded text-ink-tertiary hover:bg-surface-hover hover:text-ink"
              >
                <X className="size-3" />
              </button>
            ) : null}
          </div>

          {!trimmedQuery ? (
            <div
              role="tablist"
              aria-label={t('chat.reactions.categories')}
              className="mb-1.5 flex items-center gap-0.5"
            >
              {REACTION_EMOJI_CATEGORIES.map((category) => {
                const selected = category.id === activeCategory;
                const label = isEn ? category.labelEn : category.labelZh;
                return (
                  <button
                    key={category.id}
                    type="button"
                    role="tab"
                    aria-selected={selected}
                    title={label}
                    aria-label={label}
                    onClick={() => setActiveCategory(category.id)}
                    className={`inline-flex h-6 flex-1 items-center justify-center rounded-md text-sm transition-colors ${
                      selected
                        ? 'bg-accent-soft text-accent-ink'
                        : 'text-ink-tertiary hover:bg-surface-hover'
                    }`}
                  >
                    <span aria-hidden="true">{category.icon}</span>
                  </button>
                );
              })}
            </div>
          ) : null}

          <div className="grid max-h-[168px] grid-cols-8 gap-0.5 overflow-y-auto pr-0.5">
            {visibleItems.length > 0 ? (
              visibleItems.map((item) => {
                const active = activeUserEmojis?.has(item.emoji);
                return (
                  <button
                    key={item.emoji}
                    type="button"
                    aria-pressed={Boolean(active)}
                    aria-label={t('chat.reactions.pickEmoji', { emoji: item.emoji })}
                    data-active={active ? 'true' : undefined}
                    onClick={() => handlePick(item.emoji)}
                    className="buddy-reaction-grid-btn"
                  >
                    {item.emoji}
                  </button>
                );
              })
            ) : (
              <p className="col-span-8 py-4 text-center text-xs text-ink-tertiary">
                {t('chat.reactions.emptySearch')}
              </p>
            )}
          </div>
        </div>
      ) : null}
    </div>
  );

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        popoverTarget={popoverId}
        popoverTargetAction="toggle"
        onClick={handleTriggerClick}
        data-picker-open={isOpen ? 'true' : undefined}
        aria-label={t('chat.reactions.add')}
        aria-expanded={isOpen}
        title={t('chat.reactions.add')}
        className="inline-flex size-6 items-center justify-center rounded-md text-ink-quaternary transition-colors hover:bg-surface-hover hover:text-ink focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-accent"
      >
        <SmilePlus className="size-3.5" aria-hidden="true" />
      </button>

      {typeof document !== 'undefined' ? createPortal(popoverNode, document.body) : popoverNode}
    </>
  );
});
