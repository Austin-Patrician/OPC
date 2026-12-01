import { useEffect } from 'react';
import {
  AlertCircle,
  ArrowRight,
  Clock,
  Download,
  FolderOpen,
  RotateCcw,
  SkipForward,
  Sparkles,
  X,
} from 'lucide-react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { useTranslation } from 'react-i18next';
import { useOnboardingOpen } from '@/features/onboarding/model/onboardingStore';
import { cn } from '@/shared/lib/cn';
import { BuddyMark } from '@/shared/ui/BuddyMark';
import { useAppUpdates } from '../model/useAppUpdates';

/** Global non-intrusive update reminder modal supporting Download now, Skip this version, and Later. */
export function AppUpdateModal() {
  const { t, i18n } = useTranslation();
  const onboardingOpen = useOnboardingOpen();
  const snapshot = useAppUpdates((state) => state.snapshot);
  const actionError = useAppUpdates((state) => state.actionError);
  const download = useAppUpdates((state) => state.download);
  const install = useAppUpdates((state) => state.install);
  const skipVersion = useAppUpdates((state) => state.skipVersion);
  const remindLater = useAppUpdates((state) => state.remindLater);
  const dismissPrompt = useAppUpdates((state) => state.dismissPrompt);

  const visible = Boolean(!onboardingOpen && snapshot?.promptVisible && snapshot.availableVersion);
  const state = snapshot?.state ?? 'idle';
  const downloading = state === 'downloading';
  const ready = state === 'ready';
  const errorText = actionError ?? snapshot?.error;

  useEffect(() => {
    if (!visible) return undefined;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        void dismissPrompt();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [dismissPrompt, visible]);

  if (!visible || !snapshot || !snapshot.availableVersion) return null;

  const progress = Math.max(0, Math.min(100, snapshot.progress ?? 0));
  const installMode = snapshot.installMode;
  const formattedDate = snapshot.publishedAt
    ? new Intl.DateTimeFormat(i18n.language, {
        year: 'numeric',
        month: 'short',
        day: 'numeric',
      }).format(new Date(snapshot.publishedAt))
    : null;

  const installActionLabel =
    installMode === 'manual-dmg'
      ? t('updates.actions.openDmg')
      : installMode === 'release-page'
        ? t('updates.actions.openDownload')
        : t('updates.actions.installNow');

  const downloadLabel =
    installMode === 'release-page' ? t('updates.actions.goRelease') : t('updates.actions.downloadNow');

  return (
    <div
      className="fixed inset-0 z-[105] flex items-center justify-center bg-black/35 px-4 py-8 backdrop-blur-[3px]"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) {
          void dismissPrompt();
        }
      }}
    >
      <section
        role="dialog"
        aria-modal="true"
        aria-labelledby="app-update-modal-title"
        className="buddy-search-modal buddy-search-enter w-full max-w-[480px] overflow-hidden rounded-2xl border border-line bg-surface text-ink shadow-popover"
      >
        {/* Header */}
        <div className="flex items-start gap-3.5 border-b border-line/70 bg-gradient-to-br from-accent/[0.06] via-surface to-surface px-5 pt-5 pb-4">
          <div className="shrink-0 pt-0.5">
            <BuddyMark size="sm" animated={false} />
          </div>
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1 rounded-full bg-accent/12 px-2 py-0.5 text-[11px] font-medium text-accent-ink">
                <Sparkles className="size-3" />
                {t('updates.modal.badge')}
              </span>
              {formattedDate ? (
                <span className="text-2xs text-ink-tertiary">{formattedDate}</span>
              ) : null}
            </div>
            <h2
              id="app-update-modal-title"
              className="mt-1.5 text-[16px] font-semibold tracking-tight text-ink"
            >
              {t('updates.modal.title', { version: snapshot.availableVersion })}
            </h2>
            <div className="mt-1 flex items-center gap-1.5 font-mono text-2xs text-ink-tertiary">
              <span>v{snapshot.currentVersion}</span>
              <ArrowRight className="size-3 text-ink-quaternary" />
              <span className="font-semibold text-accent-ink">v{snapshot.availableVersion}</span>
            </div>
          </div>
          <button
            type="button"
            onClick={() => void dismissPrompt()}
            aria-label={t('common.close')}
            title={t('common.close')}
            className="flex size-7 shrink-0 items-center justify-center rounded-lg text-ink-tertiary transition hover:bg-surface-hover hover:text-ink"
          >
            <X size={16} />
          </button>
        </div>

        {/* Body */}
        <div className="space-y-3.5 px-5 py-4">
          {snapshot.releaseNotes?.trim() ? (
            <div className="max-h-52 overflow-y-auto rounded-xl border border-line bg-surface-muted/45 px-3.5 py-2.5 text-xs leading-relaxed text-ink-secondary [&_li]:my-0.5 [&_ol]:list-decimal [&_ol]:pl-4 [&_p]:my-1 [&_ul]:list-disc [&_ul]:pl-4">
              <ReactMarkdown
                remarkPlugins={[remarkGfm]}
                components={{
                  a: ({ href, children }) => (
                    <a
                      href={href}
                      className="text-accent-ink underline"
                      onClick={(event) => {
                        event.preventDefault();
                        if (href) void window.opc?.app.openExternal(href);
                      }}
                    >
                      {children}
                    </a>
                  ),
                }}
              >
                {snapshot.releaseNotes}
              </ReactMarkdown>
            </div>
          ) : (
            <p className="rounded-xl border border-line bg-surface-muted/45 px-3.5 py-2.5 text-xs leading-relaxed text-ink-secondary">
              {t('updates.modal.noNotes')}
            </p>
          )}

          {downloading ? (
            <div className="space-y-1.5 rounded-xl border border-line bg-surface-muted/60 px-3.5 py-3">
              <div className="flex items-center justify-between text-xs">
                <span className="font-medium text-ink">
                  {t('updates.status.downloading', { version: snapshot.availableVersion })}
                </span>
                <span className="font-mono text-ink-secondary">{progress}%</span>
              </div>
              <div className="h-1.5 w-full overflow-hidden rounded-full bg-surface-hover">
                <div
                  className="h-full rounded-full bg-accent transition-[width] duration-200"
                  style={{ width: `${progress}%` }}
                />
              </div>
            </div>
          ) : null}

          {ready ? (
            <div className="rounded-xl border border-success/30 bg-success/10 px-3.5 py-2.5 text-xs leading-relaxed text-ink">
              {installMode === 'auto'
                ? t('updates.readyHint.auto')
                : installMode === 'manual-dmg'
                  ? t('updates.readyHint.mac')
                  : installMode === 'release-page'
                    ? t('updates.readyHint.linux')
                    : t('updates.readyHint.win')}
            </div>
          ) : null}

          {errorText ? (
            <div className="flex items-start gap-2 rounded-xl border border-danger/35 bg-danger/10 px-3 py-2 text-xs text-danger">
              <AlertCircle className="mt-0.5 size-3.5 shrink-0" />
              <span className="min-w-0 flex-1 break-words">{errorText}</span>
            </div>
          ) : null}
        </div>

        {/* Actions */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line/70 bg-surface-muted/35 px-5 py-3.5">
          {!ready ? (
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                disabled={downloading}
                onClick={() => void skipVersion(snapshot.availableVersion)}
                className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-transparent px-2.5 text-xs font-medium text-ink-tertiary transition hover:bg-surface-hover hover:text-ink disabled:opacity-45"
              >
                <SkipForward className="size-3.5" />
                {t('updates.actions.skip')}
              </button>
              <button
                type="button"
                disabled={downloading}
                onClick={() => void remindLater(24)}
                className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-transparent px-2.5 text-xs font-medium text-ink-tertiary transition hover:bg-surface-hover hover:text-ink disabled:opacity-45"
              >
                <Clock className="size-3.5" />
                {t('updates.actions.later')}
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => void remindLater(24)}
              className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-transparent px-2.5 text-xs font-medium text-ink-tertiary transition hover:bg-surface-hover hover:text-ink"
            >
              <Clock className="size-3.5" />
              {t('updates.actions.later')}
            </button>
          )}

          {ready ? (
            <button
              type="button"
              onClick={() => void install()}
              className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-accent px-3.5 text-xs font-medium text-white shadow-card transition hover:brightness-105"
            >
              {installMode === 'manual-dmg' || installMode === 'release-page' ? (
                <FolderOpen className="size-3.5" />
              ) : (
                <RotateCcw className="size-3.5" />
              )}
              {installActionLabel}
            </button>
          ) : (
            <button
              type="button"
              disabled={downloading}
              onClick={() => void download()}
              className={cn(
                'inline-flex h-8 items-center gap-1.5 rounded-lg bg-accent px-3.5 text-xs font-medium text-white shadow-card transition hover:brightness-105 disabled:opacity-55',
              )}
            >
              <Download className="size-3.5" />
              {downloading
                ? t('updates.actions.downloadingPct', { percent: progress })
                : downloadLabel}
            </button>
          )}
        </div>
      </section>
    </div>
  );
}
