import { useCallback, useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { Bell, ListTodo, LoaderCircle, Plus, X } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { TodoDraft } from '@opc/shared/domain';

function isOutsideDialogRect(event: PointerEvent, dialog: HTMLDialogElement): boolean {
  const rect = dialog.getBoundingClientRect();
  return (
    event.clientX < rect.left ||
    event.clientX > rect.right ||
    event.clientY < rect.top ||
    event.clientY > rect.bottom
  );
}

function toLocalDateTimeInput(ts: number): string {
  const date = new Date(ts);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function parseLocalDateTimeInput(value: string): number | null {
  const trimmed = value.trim();
  if (!trimmed) return null;
  const parsed = new Date(trimmed).getTime();
  return Number.isFinite(parsed) ? parsed : null;
}

function computeTomorrowMorningMs(): number {
  const d = new Date();
  d.setDate(d.getDate() + 1);
  d.setHours(9, 0, 0, 0);
  return d.getTime();
}

export interface TodoDialogProps {
  open: boolean;
  assistantLabel: string;
  busy: boolean;
  error: string;
  onClose: () => void;
  onSave: (draft: TodoDraft) => Promise<void>;
}

export function TodoDialog({
  open,
  assistantLabel,
  busy,
  error,
  onClose,
  onSave,
}: TodoDialogProps) {
  const { t } = useTranslation();
  const titleId = useId();
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const titleInputRef = useRef<HTMLInputElement | null>(null);
  const openRef = useRef(open);
  openRef.current = open;
  const busyRef = useRef(busy);
  busyRef.current = busy;

  const [title, setTitle] = useState('');
  const [note, setNote] = useState('');
  const [remindInput, setRemindInput] = useState('');
  const [localError, setLocalError] = useState('');

  useEffect(() => {
    if (!open) return;
    setTitle('');
    setNote('');
    setRemindInput('');
    setLocalError('');
  }, [open]);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog || !open) return undefined;
    if (!dialog.open && typeof dialog.showModal === 'function') {
      dialog.showModal();
    }
    titleInputRef.current?.focus();
    return () => {
      if (dialog.open && typeof dialog.close === 'function') {
        dialog.close();
      }
    };
  }, [open]);

  // Fallback light-dismiss for engines without `closedby="any"`.
  useEffect(() => {
    if (!open) return undefined;
    const dialog = dialogRef.current;
    if (!dialog || typeof HTMLDialogElement === 'undefined') return undefined;
    if ('closedBy' in HTMLDialogElement.prototype) return undefined;

    let pressedOutside = false;
    const handlePointerDown = (event: PointerEvent) => {
      pressedOutside = isOutsideDialogRect(event, dialog);
    };
    const handlePointerUp = (event: PointerEvent) => {
      if (
        pressedOutside &&
        !busyRef.current &&
        isOutsideDialogRect(event, dialog) &&
        dialog.open
      ) {
        dialog.close();
      }
      pressedOutside = false;
    };

    dialog.addEventListener('pointerdown', handlePointerDown);
    dialog.addEventListener('pointerup', handlePointerUp);
    return () => {
      dialog.removeEventListener('pointerdown', handlePointerDown);
      dialog.removeEventListener('pointerup', handlePointerUp);
    };
  }, [open]);

  const requestClose = useCallback(() => {
    if (busyRef.current) return;
    const dialog = dialogRef.current;
    if (dialog && dialog.open && typeof dialog.close === 'function') {
      dialog.close();
      return;
    }
    onClose();
  }, [onClose]);

  if (!open) return null;

  const trimmedTitle = title.trim();
  const canSubmit = !busy && trimmedTitle.length > 0;
  const displayError = localError || error;

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (!trimmedTitle || busy) return;

    let remindAt: number | null = null;
    if (remindInput.trim()) {
      const parsed = parseLocalDateTimeInput(remindInput);
      if (parsed === null || parsed <= Date.now()) {
        setLocalError(t('todos.dialog.remindPastError'));
        return;
      }
      remindAt = parsed;
    }

    setLocalError('');
    await onSave({
      title: trimmedTitle,
      ...(note.trim() ? { note: note.trim() } : {}),
      ...(remindAt !== null ? { remindAt } : {}),
    });
  };

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={titleId}
      {...({ closedby: busy ? 'none' : 'any' } as Record<string, string>)}
      onCancel={(event) => {
        if (busyRef.current) {
          event.preventDefault();
        }
      }}
      onClose={(event) => {
        event.currentTarget.returnValue = '';
        if (!busyRef.current && openRef.current) {
          onClose();
        }
      }}
      className="sched-modal-dialog"
    >
      <header className="sticky top-0 z-10 flex items-center justify-between border-b border-line bg-surface/95 px-5 py-4 backdrop-blur-md">
        <div className="flex items-center gap-2.5">
          <span className="grid size-8 place-items-center rounded-lg border border-accent/20 bg-accent-soft text-accent-ink">
            <ListTodo size={16} aria-hidden="true" />
          </span>
          <div>
            <h1 id={titleId} className="text-base font-semibold text-ink">
              {t('todos.dialog.title')}
            </h1>
            <p className="text-xs text-ink-tertiary">
              {t('todos.dialog.subtitle', { assistant: assistantLabel })}
            </p>
          </div>
        </div>
        <button
          type="button"
          title={t('common.close')}
          aria-label={t('common.close')}
          onClick={requestClose}
          disabled={busy}
          className="grid size-8 place-items-center rounded-lg text-ink-tertiary transition hover:bg-surface-muted hover:text-ink disabled:opacity-40"
        >
          <X size={16} aria-hidden="true" />
        </button>
      </header>

      <form onSubmit={(event) => void handleSubmit(event)} className="space-y-4 px-5 py-4">
        <label className="block text-xs font-medium text-ink-secondary">
          {t('todos.dialog.titleLabel')}
          <input
            ref={titleInputRef}
            required
            autoFocus
            type="text"
            maxLength={500}
            value={title}
            placeholder={t('todos.dialog.titlePlaceholder')}
            onChange={(event) => setTitle(event.target.value)}
            className="mt-1.5 h-10 w-full rounded-lg border border-line bg-surface px-3 text-sm text-ink outline-none transition placeholder:text-ink-quaternary focus:border-accent focus:ring-2 focus:ring-accent/15"
          />
        </label>

        <label className="block text-xs font-medium text-ink-secondary">
          <span>{t('todos.dialog.noteLabel')}</span>
          <span className="ml-1.5 font-normal text-ink-quaternary">
            ({t('todos.dialog.optional')})
          </span>
          <textarea
            rows={2}
            maxLength={1000}
            value={note}
            placeholder={t('todos.dialog.notePlaceholder')}
            onChange={(event) => setNote(event.target.value)}
            className="mt-1.5 w-full resize-none rounded-lg border border-line bg-surface px-3 py-2 text-sm leading-relaxed text-ink outline-none transition placeholder:text-ink-quaternary focus:border-accent focus:ring-2 focus:ring-accent/15"
          />
        </label>

        <div>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 text-xs font-medium text-ink-secondary">
              <Bell size={12} className="text-ink-tertiary" aria-hidden="true" />
              <span>{t('todos.dialog.remindLabel')}</span>
              <span className="font-normal text-ink-quaternary">
                ({t('todos.dialog.optional')})
              </span>
            </span>
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => {
                  setLocalError('');
                  setRemindInput(toLocalDateTimeInput(Date.now() + 2 * 60 * 60_000));
                }}
                className="rounded-md px-1.5 py-0.5 text-3xs text-accent-ink transition hover:bg-accent-soft"
              >
                {t('todos.dialog.quickIn2h')}
              </button>
              <button
                type="button"
                onClick={() => {
                  setLocalError('');
                  setRemindInput(toLocalDateTimeInput(computeTomorrowMorningMs()));
                }}
                className="rounded-md px-1.5 py-0.5 text-3xs text-accent-ink transition hover:bg-accent-soft"
              >
                {t('todos.dialog.quickTomorrowMorning')}
              </button>
              {remindInput ? (
                <button
                  type="button"
                  onClick={() => {
                    setLocalError('');
                    setRemindInput('');
                  }}
                  className="rounded-md px-1.5 py-0.5 text-3xs text-ink-tertiary transition hover:bg-surface-muted hover:text-ink"
                >
                  {t('todos.dialog.clearRemind')}
                </button>
              ) : null}
            </div>
          </div>
          <input
            type="datetime-local"
            aria-label={t('todos.dialog.remindLabel')}
            value={remindInput}
            onChange={(event) => {
              setLocalError('');
              setRemindInput(event.target.value);
            }}
            className="mt-1.5 h-10 w-full rounded-lg border border-line bg-surface px-3 font-mono text-sm text-ink outline-none transition focus:border-accent focus:ring-2 focus:ring-accent/15"
          />
          <p className="mt-1.5 text-2xs text-ink-quaternary">
            {t('todos.dialog.remindHint', { assistant: assistantLabel })}
          </p>
        </div>

        {displayError ? (
          <p
            role="alert"
            className="rounded-lg border border-danger/35 bg-danger/10 px-3 py-2 text-xs text-danger"
          >
            {displayError}
          </p>
        ) : null}

        <footer className="flex justify-end gap-2 border-t border-line pt-4">
          <button
            type="button"
            onClick={requestClose}
            disabled={busy}
            className="h-9 rounded-lg border border-line bg-surface px-3.5 text-sm text-ink-secondary transition hover:border-line-strong hover:text-ink disabled:opacity-45"
          >
            {t('common.cancel')}
          </button>
          <button
            type="submit"
            disabled={!canSubmit}
            className="inline-flex h-9 min-w-28 items-center justify-center gap-1.5 rounded-lg bg-accent px-4 text-sm font-medium text-white transition hover:bg-accent-hover disabled:cursor-not-allowed disabled:opacity-45"
          >
            {busy ? (
              <LoaderCircle size={15} className="animate-spin" aria-hidden="true" />
            ) : (
              <Plus size={15} aria-hidden="true" />
            )}
            {t('todos.dialog.submit')}
          </button>
        </footer>
      </form>
    </dialog>
  );
}
