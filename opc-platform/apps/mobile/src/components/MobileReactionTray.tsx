import { memo, useEffect, useMemo, useRef, useState } from 'react';
import { Search, SmilePlus, X } from 'lucide-react';
import type { MessageReaction } from '@opc/shared/domain';
import {
  QUICK_REACTION_EMOJIS,
  REACTION_EMOJI_CATEGORIES,
  groupMessageReactions,
  normalizeReactionEmoji,
} from '@opc/shared/reactions';
import { hapticTap } from '../native/androidBridge';
import { useMobileI18n } from '../shared/mobileI18n';

interface MobileReactionsBarProps {
  reactions?: readonly MessageReaction[];
  align: 'start' | 'end';
  onToggle: (emoji: string) => void;
  onOpenPicker: () => void;
  showAddButton?: boolean;
}

export const MobileReactionsBar = memo(function MobileReactionsBar({
  reactions,
  align,
  onToggle,
  onOpenPicker,
  showAddButton = true,
}: MobileReactionsBarProps) {
  const { t } = useMobileI18n();
  const grouped = useMemo(() => groupMessageReactions(reactions), [reactions]);
  if (grouped.length === 0 && !showAddButton) return null;

  return (
    <div
      role="group"
      aria-label={t('消息表情回应', 'Message reactions')}
      className={
        align === 'end'
          ? `relative z-[2] flex max-w-[85%] flex-wrap items-center justify-end gap-1 ${
              grouped.length > 0 ? '-mt-2 mr-1.5' : 'mt-1 mr-1'
            }`
          : 'mt-2 flex flex-wrap items-center justify-start gap-1'
      }
    >
      {grouped.map((group) => (
        <button
          key={group.emoji}
          type="button"
          aria-pressed={group.reactedByUser}
          aria-label={
            group.reactedByUser
              ? t(`你回应了 ${group.emoji}，点击取消`, `You reacted ${group.emoji}, tap to remove`)
              : t(`回应 ${group.emoji}，点击 +1`, `Reacted ${group.emoji}, tap to +1`)
          }
          data-active={group.reactedByUser ? 'true' : undefined}
          onClick={() => {
            void hapticTap('light');
            onToggle(group.emoji);
          }}
          className="m-reaction-pill"
        >
          <span className="text-[14px] leading-none" aria-hidden="true">
            {group.emoji}
          </span>
          {group.count > 1 ? (
            <span className="text-[11px] font-semibold tabular-nums">{group.count}</span>
          ) : null}
        </button>
      ))}
      {showAddButton ? (
        <button
          type="button"
          aria-label={t('添加表情回应', 'Add reaction')}
          onClick={() => {
            void hapticTap('light');
            onOpenPicker();
          }}
          className={
            grouped.length > 0
              ? 'm-reaction-add-pill'
              : 'inline-flex size-6 items-center justify-center rounded-full text-[var(--m-ink-quaternary)] transition active:scale-90 active:bg-[var(--m-surface-muted)]'
          }
        >
          <SmilePlus size={13} aria-hidden="true" />
        </button>
      ) : null}
    </div>
  );
});

interface MobileReactionSheetProps {
  open: boolean;
  activeUserEmojis: ReadonlySet<string>;
  onSelect: (emoji: string) => void;
  onClose: () => void;
}

export function MobileReactionSheet({
  open,
  activeUserEmojis,
  onSelect,
  onClose,
}: MobileReactionSheetProps) {
  const { isEn, t } = useMobileI18n();
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const [activeCategory, setActiveCategory] = useState<string>(REACTION_EMOJI_CATEGORIES[0]!.id);
  const [query, setQuery] = useState('');

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open) {
      if (!dialog.open) dialog.showModal();
    } else if (dialog.open) {
      dialog.close();
      setQuery('');
    }
  }, [open]);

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

  const handlePick = (emoji: string) => {
    void hapticTap('light');
    onSelect(emoji);
    onClose();
  };

  return (
    <dialog
      ref={dialogRef}
      aria-label={t('选择表情回应', 'Pick a reaction')}
      {...({ closedby: 'any' } as Record<string, string>)}
      onClose={() => {
        if (dialogRef.current) dialogRef.current.returnValue = '';
        setQuery('');
        onClose();
      }}
      className="m-reaction-sheet"
    >
      {open ? (
        <div className="flex flex-col gap-3 px-4 pt-3 pb-[calc(env(safe-area-inset-bottom,0px)+1rem)]">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-[var(--m-ink-secondary)]">
              {t('表情回应', 'React')}
            </span>
            <button
              type="button"
              aria-label={t('关闭', 'Close')}
              onClick={onClose}
              className="inline-flex size-8 items-center justify-center rounded-full text-[var(--m-ink-tertiary)] active:bg-[var(--m-surface-muted)]"
            >
              <X size={16} />
            </button>
          </div>

          {/* Quick 8-emoji row */}
          <div className="grid grid-cols-8 gap-1">
            {QUICK_REACTION_EMOJIS.map((emoji) => {
              const active = activeUserEmojis.has(emoji);
              return (
                <button
                  key={emoji}
                  type="button"
                  aria-pressed={active}
                  aria-label={t(`回应 ${emoji}`, `React ${emoji}`)}
                  onClick={() => handlePick(emoji)}
                  className={`flex h-10 items-center justify-center rounded-xl text-[22px] transition active:scale-90 ${
                    active ? 'bg-[var(--m-action-soft)]' : 'bg-[var(--m-surface-muted)]/70'
                  }`}
                >
                  {emoji}
                </button>
              );
            })}
          </div>

          {/* Search or direct custom emoji input */}
          <div className="relative">
            <Search
              size={14}
              className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-[var(--m-ink-quaternary)]"
              aria-hidden="true"
            />
            <input
              type="text"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter' && visibleItems[0]) {
                  event.preventDefault();
                  handlePick(visibleItems[0].emoji);
                }
              }}
              placeholder={t('搜索或直接输入任意 Emoji…', 'Search or type any emoji…')}
              aria-label={t('搜索或直接输入任意 Emoji', 'Search or type any emoji')}
              className="h-9 w-full rounded-xl border border-[var(--m-border)] bg-[var(--m-surface-muted)] pr-8 pl-9 text-sm text-[var(--m-ink)] placeholder:text-[var(--m-ink-quaternary)] focus:border-[var(--m-action-link)] focus:outline-none"
            />
            {query ? (
              <button
                type="button"
                aria-label={t('清空', 'Clear')}
                onClick={() => setQuery('')}
                className="absolute top-1/2 right-2 inline-flex size-6 -translate-y-1/2 items-center justify-center rounded-full text-[var(--m-ink-tertiary)]"
              >
                <X size={13} />
              </button>
            ) : null}
          </div>

          {!trimmedQuery ? (
            <div role="tablist" className="grid grid-cols-6 gap-1">
              {REACTION_EMOJI_CATEGORIES.map((category) => {
                const selected = category.id === activeCategory;
                const label = isEn ? category.labelEn : category.labelZh;
                return (
                  <button
                    key={category.id}
                    type="button"
                    role="tab"
                    aria-selected={selected}
                    aria-label={label}
                    onClick={() => setActiveCategory(category.id)}
                    className={`flex h-8 items-center justify-center rounded-lg text-base transition ${
                      selected
                        ? 'bg-[var(--m-action-soft)] font-semibold'
                        : 'text-[var(--m-ink-tertiary)]'
                    }`}
                  >
                    <span aria-hidden="true">{category.icon}</span>
                  </button>
                );
              })}
            </div>
          ) : null}

          <div className="grid max-h-[210px] grid-cols-8 gap-1 overflow-y-auto">
            {visibleItems.length > 0 ? (
              visibleItems.map((item) => {
                const active = activeUserEmojis.has(item.emoji);
                return (
                  <button
                    key={item.emoji}
                    type="button"
                    aria-pressed={active}
                    aria-label={t(`回应 ${item.emoji}`, `React ${item.emoji}`)}
                    onClick={() => handlePick(item.emoji)}
                    className={`flex h-10 items-center justify-center rounded-xl text-[20px] transition active:scale-90 ${
                      active ? 'bg-[var(--m-action-soft)]' : ''
                    }`}
                  >
                    {item.emoji}
                  </button>
                );
              })
            ) : (
              <p className="col-span-8 py-5 text-center text-xs text-[var(--m-ink-tertiary)]">
                {t('未找到匹配表情，可直接输入任意 Emoji', 'No match—type any emoji directly')}
              </p>
            )}
          </div>
        </div>
      ) : null}
    </dialog>
  );
}
