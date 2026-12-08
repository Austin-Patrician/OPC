import { useCallback, useEffect, useRef, useState } from 'react';
import { Activity, Check, LoaderCircle, Play, Plus, Sparkles, X } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type {
  RealtimeFlow,
  RealtimeFlowDraft,
  RealtimeFlowDryRunResult,
  RealtimeFlowSpec,
} from '@opc/shared/domain';
import { cn } from '@/shared/lib/cn';
import { REALTIME_PRESETS } from '../lib/realtimeTemplates';

function isOutsideDialogRect(event: PointerEvent, dialog: HTMLDialogElement): boolean {
  const rect = dialog.getBoundingClientRect();
  return (
    event.clientX < rect.left ||
    event.clientX > rect.right ||
    event.clientY < rect.top ||
    event.clientY > rect.bottom
  );
}

interface RealtimeFlowDialogProps {
  open: boolean;
  editing: RealtimeFlow | null;
  busy: boolean;
  error: string;
  locale: string;
  onClose: () => void;
  onSave: (draft: RealtimeFlowDraft) => Promise<void>;
  onTest: (spec: RealtimeFlowSpec) => Promise<RealtimeFlowDryRunResult>;
}

export function RealtimeFlowDialog({
  open,
  editing,
  busy,
  error,
  locale,
  onClose,
  onSave,
  onTest,
}: RealtimeFlowDialogProps) {
  const { t } = useTranslation();
  const isZh = locale.startsWith('zh');
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const openRef = useRef(open);
  openRef.current = open;
  const busyRef = useRef(busy);
  busyRef.current = busy;

  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [specJson, setSpecJson] = useState('');
  const [localError, setLocalError] = useState('');
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<RealtimeFlowDryRunResult | null>(null);

  useEffect(() => {
    if (!open) return;
    setLocalError('');
    setTestResult(null);
    if (editing) {
      setTitle(editing.title);
      setDescription(editing.description ?? '');
      setSpecJson(JSON.stringify(editing.spec, null, 2));
    } else {
      const first = REALTIME_PRESETS[0]!;
      setTitle('');
      setDescription('');
      setSpecJson(JSON.stringify(first.spec, null, 2));
    }
  }, [editing, open]);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog || !open) return undefined;
    if (!dialog.open && typeof dialog.showModal === 'function') {
      dialog.showModal();
    }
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

  const parseSpec = (): RealtimeFlowSpec | null => {
    try {
      const parsed = JSON.parse(specJson) as RealtimeFlowSpec;
      if (!parsed || typeof parsed !== 'object') {
        setLocalError(isZh ? 'Spec JSON 必须是对象' : 'Spec JSON must be an object');
        return null;
      }
      setLocalError('');
      return parsed;
    } catch (err) {
      setLocalError(err instanceof Error ? err.message : String(err));
      return null;
    }
  };

  const handleDryRun = async () => {
    const spec = parseSpec();
    if (!spec) return;
    setTesting(true);
    try {
      const result = await onTest(spec);
      setTestResult(result);
    } catch (err) {
      setLocalError(err instanceof Error ? err.message : String(err));
    } finally {
      setTesting(false);
    }
  };

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    const spec = parseSpec();
    if (!spec) return;
    await onSave({
      title: title.trim(),
      ...(description.trim() ? { description: description.trim() } : {}),
      spec,
    });
  };

  const displayError = localError || error;

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby="realtime-dialog-title"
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
            <Activity size={16} />
          </span>
          <div>
            <h1 id="realtime-dialog-title" className="text-base font-semibold text-ink">
              {editing ? t('realtime.dialog.editTitle') : t('realtime.dialog.createTitle')}
            </h1>
            <p className="text-xs text-ink-tertiary">{t('realtime.dialog.subtitle')}</p>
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
          <X size={16} />
        </button>
      </header>

      <form onSubmit={(event) => void handleSubmit(event)} className="space-y-4 px-5 py-4">
        {!editing ? (
          <div>
            <div className="mb-1.5 flex items-center gap-1.5 text-2xs font-medium text-ink-tertiary">
              <Sparkles size={12} className="text-accent-ink" />
              <span>{t('realtime.dialog.presetsLabel')}</span>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {REALTIME_PRESETS.map((preset) => (
                <button
                  key={preset.id}
                  type="button"
                  onClick={() => {
                    setSpecJson(JSON.stringify(preset.spec, null, 2));
                    setTestResult(null);
                    setLocalError('');
                  }}
                  className="rounded-full border border-line bg-surface-muted/50 px-2.5 py-1 text-xs text-ink-secondary transition hover:border-accent/45 hover:bg-accent-soft hover:text-accent-ink"
                >
                  {isZh ? preset.titleZh : preset.titleEn}
                </button>
              ))}
            </div>
          </div>
        ) : null}

        <label className="block text-xs font-medium text-ink-secondary">
          {t('realtime.dialog.name')}
          <input
            required
            autoFocus
            value={title}
            placeholder={t('realtime.dialog.namePlaceholder')}
            onChange={(event) => setTitle(event.target.value)}
            className="mt-1.5 h-10 w-full rounded-lg border border-line bg-surface px-3 text-sm text-ink outline-none transition placeholder:text-ink-quaternary focus:border-accent focus:ring-2 focus:ring-accent/15"
          />
        </label>

        <label className="block text-xs font-medium text-ink-secondary">
          {t('realtime.dialog.description')}
          <input
            value={description}
            placeholder={t('realtime.dialog.descriptionPlaceholder')}
            onChange={(event) => setDescription(event.target.value)}
            className="mt-1.5 h-10 w-full rounded-lg border border-line bg-surface px-3 text-sm text-ink outline-none transition placeholder:text-ink-quaternary focus:border-accent focus:ring-2 focus:ring-accent/15"
          />
        </label>

        <label className="block text-xs font-medium text-ink-secondary">
          {t('realtime.dialog.specLabel')}
          <textarea
            required
            rows={11}
            spellCheck={false}
            value={specJson}
            onChange={(event) => setSpecJson(event.target.value)}
            className="mt-1.5 w-full resize-y rounded-lg border border-line bg-surface px-3 py-2.5 font-mono text-xs leading-relaxed text-ink outline-none transition placeholder:text-ink-quaternary focus:border-accent focus:ring-2 focus:ring-accent/15"
          />
        </label>

        {testResult ? (
          <div
            className={cn(
              'rounded-xl border px-3.5 py-2.5 text-xs leading-relaxed',
              testResult.ok
                ? 'border-success/35 bg-success/10 text-success'
                : 'border-danger/35 bg-danger/10 text-danger',
            )}
          >
            {testResult.ok ? (
              <>
                <div className="font-medium">
                  {t('realtime.probeSuccess', { ms: testResult.latencyMs })}
                </div>
                {testResult.webhookEndpointUrl ? (
                  <div className="mt-1 font-mono text-2xs text-ink">
                    {testResult.webhookEndpointUrl}
                  </div>
                ) : null}
                {testResult.sample ? (
                  <div className="mt-1 font-mono text-2xs text-ink">
                    {JSON.stringify(testResult.sample)}
                  </div>
                ) : null}
                {testResult.warnings.length > 0 ? (
                  <div className="mt-1 text-2xs text-warning">
                    {testResult.warnings.join('；')}
                  </div>
                ) : null}
              </>
            ) : (
              <div>{testResult.error}</div>
            )}
          </div>
        ) : null}

        {displayError ? (
          <p
            role="alert"
            className="rounded-lg border border-danger/35 bg-danger/10 px-3 py-2 text-xs text-danger"
          >
            {displayError}
          </p>
        ) : null}

        <footer className="flex flex-wrap items-center justify-between gap-2 border-t border-line pt-4">
          <button
            type="button"
            disabled={testing || busy}
            onClick={() => void handleDryRun()}
            className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-line bg-surface px-3.5 text-sm text-ink-secondary transition hover:border-line-strong hover:text-ink disabled:cursor-not-allowed disabled:opacity-45"
          >
            {testing ? (
              <LoaderCircle size={15} className="animate-spin" />
            ) : (
              <Play size={14} />
            )}
            <span>{t('realtime.dialog.testButton')}</span>
          </button>

          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={busy}
              onClick={requestClose}
              className="h-9 rounded-lg border border-line bg-surface px-3.5 text-sm text-ink-secondary transition hover:border-line-strong hover:text-ink disabled:cursor-not-allowed disabled:opacity-45"
            >
              {t('common.cancel', { defaultValue: 'Cancel' })}
            </button>
            <button
              type="submit"
              disabled={busy || !title.trim()}
              className="inline-flex h-9 min-w-28 items-center justify-center gap-2 rounded-lg bg-accent px-4 text-sm font-medium text-white transition hover:bg-accent-hover disabled:cursor-not-allowed disabled:opacity-45"
            >
              {busy ? (
                <LoaderCircle size={15} className="animate-spin" />
              ) : editing ? (
                <Check size={15} />
              ) : (
                <Plus size={15} />
              )}
              <span>
                {editing ? t('realtime.dialog.saveEdit') : t('realtime.dialog.createSubmit')}
              </span>
            </button>
          </div>
        </footer>
      </form>
    </dialog>
  );
}
