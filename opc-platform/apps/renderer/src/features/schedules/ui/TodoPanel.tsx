import { useState } from 'react';
import { Bell, Check, ChevronRight, Clock, GitBranch, Plus, Trash2 } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { TodoItem } from '@opc/shared/domain';
import { BuddyMark } from '@/shared/ui/BuddyMark';
import { formatRelativeCountdown } from '../lib/scheduleTime';

export interface TodoPanelProps {
  assistantLabel: string;
  locale: string;
  nowMs: number;
  todos: readonly TodoItem[];
  error: string;
  onOpenCreate: () => void;
  onComplete: (id: string) => Promise<void>;
  onReopen: (id: string) => Promise<void>;
  onSnoozeTomorrow: (id: string) => Promise<void>;
  onDelete: (id: string) => Promise<void>;
}

function formatShortDateTime(ts: number, locale: string): string {
  try {
    return new Intl.DateTimeFormat(locale, {
      month: 'numeric',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).format(new Date(ts));
  } catch {
    return new Date(ts).toLocaleString();
  }
}

/**
 * Serene checklist for personal todos and open work-thread follow-ups.
 * Items are primarily captured and auto-resolved through natural conversation with
 * Router, while offering one-click check-off, one-tap snooze, and a lightweight modal
 * for manual entry.
 */
export function TodoPanel({
  assistantLabel,
  locale,
  nowMs,
  todos,
  error,
  onOpenCreate,
  onComplete,
  onReopen,
  onSnoozeTomorrow,
  onDelete,
}: TodoPanelProps) {
  const { t } = useTranslation();
  const [busyId, setBusyId] = useState<string | null>(null);

  const openTodos = todos.filter((item) => item.status === 'open');
  const finishedTodos = todos.filter((item) => item.status !== 'open');

  const runItemAction = async (id: string, fn: () => Promise<void>) => {
    if (busyId) return;
    setBusyId(id);
    try {
      await fn();
    } finally {
      setBusyId(null);
    }
  };

  return (
    <section aria-label={t('todos.title')} className="space-y-5">
      {error ? (
        <p
          role="alert"
          className="rounded-xl border border-danger/35 bg-danger/10 px-4 py-2.5 text-xs text-danger backdrop-blur-sm"
        >
          {error}
        </p>
      ) : null}

      {/* Open checklist */}
      {openTodos.length > 0 ? (
        <ul className="space-y-2" aria-label={t('todos.openSectionTitle')}>
          {openTodos.map((item) => {
            const isBusy = busyId === item.id;
            const isSnoozed = Boolean(item.snoozedUntil && item.snoozedUntil > nowMs);
            const hasMeta = item.kind === 'follow_up' || Boolean(item.remindAt) || isSnoozed;
            const hasSecondary = Boolean(item.note) || hasMeta;

            return (
              <li
                key={item.id}
                className="group rounded-xl border border-line/75 bg-surface/82 px-4 py-3 backdrop-blur-md transition hover:border-line-strong hover:bg-surface"
              >
                <div className="flex min-h-7 items-center gap-3">
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => void runItemAction(item.id, () => onComplete(item.id))}
                    aria-label={t('todos.markDone', { title: item.title })}
                    className="grid size-5 shrink-0 place-items-center rounded-full border border-line-strong text-transparent transition hover:border-accent hover:bg-accent/10 hover:text-accent-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:opacity-40"
                  >
                    <Check size={12} strokeWidth={2.5} aria-hidden="true" />
                  </button>

                  <p className="min-w-0 flex-1 text-sm leading-5 font-medium text-ink break-words">
                    {item.title}
                  </p>

                  <div className="flex shrink-0 items-center gap-1 opacity-0 transition-opacity group-hover:opacity-100 group-focus-within:opacity-100">
                    {!item.remindAt ? (
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => void runItemAction(item.id, () => onSnoozeTomorrow(item.id))}
                        title={t('todos.snoozeTomorrow')}
                        className="inline-flex h-7 items-center gap-1 rounded-full border border-line/80 bg-surface/80 px-2.5 text-2xs leading-none text-ink-secondary transition hover:border-line-strong hover:text-ink disabled:opacity-40"
                      >
                        <Clock size={12} className="shrink-0" aria-hidden="true" />
                        <span>{t('todos.snoozeTomorrow')}</span>
                      </button>
                    ) : null}
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => void runItemAction(item.id, () => onDelete(item.id))}
                      aria-label={t('todos.deleteItem', { title: item.title })}
                      title={t('todos.delete')}
                      className="grid size-7 place-items-center rounded-full text-ink-quaternary transition hover:bg-danger/10 hover:text-danger disabled:opacity-40"
                    >
                      <Trash2 size={13} aria-hidden="true" />
                    </button>
                  </div>
                </div>

                {hasSecondary ? (
                  <div className="mt-1.5 space-y-1.5 pl-8">
                    {item.note ? (
                      <p className="text-xs leading-relaxed text-ink-tertiary break-words">
                        {item.note}
                      </p>
                    ) : null}
                    {hasMeta ? (
                      <div className="flex flex-wrap items-center gap-1.5 text-3xs">
                        {item.kind === 'follow_up' ? (
                          <span className="inline-flex items-center gap-1 rounded-full border border-accent/25 bg-accent/10 px-2 py-0.5 font-medium text-accent-ink">
                            <GitBranch size={11} aria-hidden="true" />
                            <span>{t('todos.kindFollowUp')}</span>
                          </span>
                        ) : null}
                        {item.remindAt ? (
                          <span className="inline-flex items-center gap-1 rounded-full border border-line/80 bg-surface-muted/70 px-2 py-0.5 font-mono text-ink-secondary tabular-nums">
                            <Bell size={11} aria-hidden="true" />
                            <span>{formatShortDateTime(item.remindAt, locale)}</span>
                            <span className="text-accent-ink">
                              · {formatRelativeCountdown(item.remindAt, nowMs, locale)}
                            </span>
                          </span>
                        ) : null}
                        {isSnoozed && item.snoozedUntil ? (
                          <span className="inline-flex items-center gap-1 rounded-full border border-line/70 bg-surface-muted/50 px-2 py-0.5 text-ink-tertiary tabular-nums">
                            <Clock size={11} aria-hidden="true" />
                            <span>
                              {t('todos.snoozedUntil', {
                                time: formatShortDateTime(item.snoozedUntil, locale),
                              })}
                            </span>
                          </span>
                        ) : null}
                      </div>
                    ) : null}
                  </div>
                ) : null}
              </li>
            );
          })}
        </ul>
      ) : (
        <div className="rounded-xl border border-line/75 bg-surface/82 px-6 py-10 text-center backdrop-blur-md">
          <div className="mx-auto flex max-w-md flex-col items-center">
            <BuddyMark size="lg" phase="idle" interactive />
            <h2 className="mt-2.5 text-base font-semibold text-ink">{t('todos.emptyTitle')}</h2>
            <p className="mt-1.5 text-xs-plus leading-relaxed text-ink-tertiary">
              {t('todos.emptySubtitle', { assistant: assistantLabel })}
            </p>
            <button
              type="button"
              onClick={onOpenCreate}
              className="mt-5 inline-flex h-9 items-center gap-1.5 rounded-full bg-primary-btn px-5 text-sm font-medium text-primary-btn-text transition hover:bg-primary-btn-hover"
            >
              <Plus size={15} aria-hidden="true" />
              {t('todos.newTodo')}
            </button>
          </div>
        </div>
      )}

      {/* Native <details> disclosure for resolved items (no heading inside <summary>) */}
      {finishedTodos.length > 0 ? (
        <details className="group/details">
          <summary className="flex cursor-pointer list-none items-center gap-2 px-1 py-1 text-2xs font-medium text-ink-tertiary transition hover:text-ink-secondary [&::-webkit-details-marker]:hidden">
            <ChevronRight
              size={13}
              aria-hidden="true"
              className="shrink-0 transition-transform duration-150 group-open/details:rotate-90"
            />
            <span>{t('todos.finishedSectionTitle')}</span>
            <span className="rounded-full bg-surface-muted px-1.5 py-px font-mono text-3xs font-semibold text-ink-tertiary tabular-nums">
              {finishedTodos.length}
            </span>
            <span className="h-px flex-1 bg-line/70" />
          </summary>

          <ul className="mt-2 space-y-1.5">
            {finishedTodos.map((item) => {
              const isBusy = busyId === item.id;
              return (
                <li
                  key={item.id}
                  className="group flex min-h-7 items-center gap-3 rounded-xl border border-line/60 bg-surface/55 px-4 py-2.5 backdrop-blur-sm transition hover:bg-surface/80"
                >
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => void runItemAction(item.id, () => onReopen(item.id))}
                    aria-label={t('todos.reopenItem', { title: item.title })}
                    className="grid size-5 shrink-0 place-items-center rounded-full border border-success/40 bg-success/15 text-success transition hover:border-line-strong hover:bg-surface-muted hover:text-ink-tertiary disabled:opacity-40"
                  >
                    <Check size={12} strokeWidth={2.5} aria-hidden="true" />
                  </button>
                  <span className="min-w-0 flex-1 truncate text-sm leading-5 text-ink-tertiary line-through">
                    {item.title}
                  </span>
                  {item.status === 'dropped' ? (
                    <span className="shrink-0 rounded-full bg-surface-muted px-2 py-0.5 text-3xs text-ink-quaternary">
                      {t('todos.statusDropped')}
                    </span>
                  ) : null}
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => void runItemAction(item.id, () => onDelete(item.id))}
                    aria-label={t('todos.deleteItem', { title: item.title })}
                    className="grid size-7 shrink-0 place-items-center rounded-full text-ink-quaternary opacity-0 transition hover:bg-danger/10 hover:text-danger group-hover:opacity-100 group-focus-within:opacity-100 disabled:opacity-40"
                  >
                    <Trash2 size={13} aria-hidden="true" />
                  </button>
                </li>
              );
            })}
          </ul>
        </details>
      ) : null}
    </section>
  );
}
