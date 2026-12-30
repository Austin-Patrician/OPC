import { useRef, type ComponentProps } from 'react';
import {
  AlertTriangle,
  Check,
  Copy,
  Languages,
  Loader2,
  Pin,
  PinOff,
  RefreshCw,
  Settings2,
  X,
} from 'lucide-react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { useTranslation } from 'react-i18next';
import {
  TRANSLATE_LANGUAGES,
  TRANSLATE_MAX_CHARS,
  type TranslateTargetLanguage,
} from '@opc/shared/domain';
import { cn } from '@/shared/lib/cn';
import { useCopyFeedback } from '@/shared/ui/ChatEntityChips';
import { Select, type SelectOption } from '@/shared/ui/Select';
import {
  clampFloatingPosition,
  suggestedQuickSwapTarget,
  type SourceLanguageHint,
} from '../model/selectionExtract';

export type TranslationCardStatus = 'awaiting-truncate' | 'translating' | 'done' | 'error';

const TRANSLATION_REMARK_PLUGINS = [remarkGfm];

export interface TranslationPopoverCardProps {
  charCount: number;
  sourceHint: SourceLanguageHint;
  targetLanguage: TranslateTargetLanguage;
  status: TranslationCardStatus;
  translatedText: string;
  error?: string;
  pinned: boolean;
  position: { left: number; top: number };
  onChangeTargetLanguage: (next: TranslateTargetLanguage) => void;
  onConfirmTruncate: () => void;
  onRetranslate: () => void;
  onTogglePin: () => void;
  onOpenModelSettings: () => void;
  onPositionChange: (next: { left: number; top: number }) => void;
  onClose: () => void;
}

const CARD_WIDTH = 340;
const CARD_MIN_HEIGHT = 170;

const SAFE_TRANSLATION_MARKDOWN_COMPONENTS: ComponentProps<typeof ReactMarkdown>['components'] = {
  a: ({ href, children, node: _node, ...props }) => {
    let safeHref: string | undefined;
    if (href) {
      try {
        const parsed = new URL(href);
        if (['https:', 'http:', 'mailto:'].includes(parsed.protocol)) {
          safeHref = parsed.href;
        }
      } catch {
        safeHref = undefined;
      }
    }
    return (
      <a
        href={safeHref}
        target="_blank"
        rel="noreferrer noopener"
        onClick={(event) => {
          const openExternal = window.opc?.app?.openExternal;
          if (!safeHref || !openExternal) return;
          event.preventDefault();
          void openExternal(safeHref);
        }}
        className="break-all text-accent-ink underline decoration-accent/40 underline-offset-2 hover:text-accent"
        {...props}
      >
        {children}
      </a>
    );
  },
  pre: ({ children }) => (
    <pre className="my-2 overflow-x-auto rounded-lg border border-line bg-[var(--code-bg)] p-2.5 font-mono text-xs leading-relaxed text-ink">
      {children}
    </pre>
  ),
  code: ({ children, className, node: _node, ...props }) => (
    <code
      className={cn(
        'rounded bg-surface-muted px-1 py-0.5 font-mono text-[0.88em] text-ink',
        className,
      )}
      {...props}
    >
      {children}
    </code>
  ),
};

const LANGUAGE_OPTIONS: readonly SelectOption[] = TRANSLATE_LANGUAGES.map((entry) => ({
  value: entry.code,
  label: entry.label,
}));

/**
 * Minimal Chrome-style floating translation card:
 * draggable header, clean target-language bar, direct streaming Markdown
 * translation output, 2,000-char over-limit prompt, and icon-only actions.
 */
export function TranslationPopoverCard({
  charCount,
  sourceHint,
  targetLanguage,
  status,
  translatedText,
  error,
  pinned,
  position,
  onChangeTargetLanguage,
  onConfirmTruncate,
  onRetranslate,
  onTogglePin,
  onOpenModelSettings,
  onPositionChange,
  onClose,
}: TranslationPopoverCardProps) {
  const { t } = useTranslation();
  const dragOriginRef = useRef<{
    pointerX: number;
    pointerY: number;
    left: number;
    top: number;
  } | null>(null);
  const cardRef = useRef<HTMLDivElement>(null);

  const { state: copyState, announcement, triggerCopy } = useCopyFeedback(
    t('translation.copiedResult'),
    t('chat.entity.copyFailed'),
  );

  const quickSwap = suggestedQuickSwapTarget(sourceHint, targetLanguage);
  const quickSwapLabel = quickSwap
    ? TRANSLATE_LANGUAGES.find((entry) => entry.code === quickSwap)?.label ?? quickSwap
    : null;

  const beginDrag = (event: React.PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    event.preventDefault();
    dragOriginRef.current = {
      pointerX: event.clientX,
      pointerY: event.clientY,
      left: position.left,
      top: position.top,
    };
    const rect = cardRef.current?.getBoundingClientRect();
    const cardSize = {
      width: rect?.width || CARD_WIDTH,
      height: rect?.height || CARD_MIN_HEIGHT,
    };

    const onMove = (moveEvent: PointerEvent) => {
      const origin = dragOriginRef.current;
      if (!origin) return;
      const next = clampFloatingPosition(
        origin.left + (moveEvent.clientX - origin.pointerX),
        origin.top + (moveEvent.clientY - origin.pointerY),
        cardSize,
        {
          width: document.documentElement.clientWidth || window.innerWidth,
          height: window.innerHeight,
        },
      );
      onPositionChange(next);
    };

    const onUp = () => {
      dragOriginRef.current = null;
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
  };

  return (
    <div
      ref={cardRef}
      role="dialog"
      aria-label={t('translation.title')}
      data-translate-ui="true"
      data-testid="translation-popover-card"
      style={{ position: 'fixed', left: position.left, top: position.top }}
      className="fixed z-[115] flex max-h-[min(460px,calc(100vh-24px))] w-[340px] max-w-[calc(100vw-16px)] flex-col overflow-hidden rounded-xl border border-line bg-surface text-ink shadow-popover"
    >
      {/* Draggable header bar */}
      <div
        onPointerDown={beginDrag}
        className="flex shrink-0 cursor-grab items-center justify-between gap-2 border-b border-line/80 bg-surface-muted/40 px-3 py-2 active:cursor-grabbing select-none"
      >
        <div className="flex min-w-0 items-center gap-1.5">
          <Languages className="size-3.5 shrink-0 text-accent" aria-hidden="true" />
          <span className="truncate text-sm font-semibold text-ink">
            {t('translation.title')}
          </span>
        </div>

        <div
          className="flex shrink-0 items-center gap-0.5"
          onPointerDown={(event) => event.stopPropagation()}
        >
          <button
            type="button"
            onClick={onTogglePin}
            aria-pressed={pinned}
            title={t(pinned ? 'translation.unpin' : 'translation.pin')}
            aria-label={t(pinned ? 'translation.unpin' : 'translation.pin')}
            className={cn(
              'inline-flex size-6 items-center justify-center rounded-md transition-colors hover:bg-surface-hover hover:text-ink',
              pinned ? 'bg-accent-soft text-accent-ink' : 'text-ink-tertiary',
            )}
          >
            {pinned ? <Pin className="size-3.5" /> : <PinOff className="size-3.5" />}
          </button>
          <button
            type="button"
            onClick={onClose}
            aria-label={t('common.close')}
            title={t('common.close')}
            className="inline-flex size-6 items-center justify-center rounded-md text-ink-tertiary transition-colors hover:bg-surface-hover hover:text-ink"
          >
            <X className="size-3.5" />
          </button>
        </div>
      </div>

      {/* Clean target language bar */}
      <div className="flex shrink-0 items-center justify-between gap-2 border-b border-line/70 px-3 py-1.5 select-none">
        <div className="flex min-w-0 items-center gap-1.5">
          <span className="text-xs text-ink-tertiary">{t('translation.targetLabel')}</span>
          {quickSwap && quickSwapLabel ? (
            <button
              type="button"
              onClick={() => onChangeTargetLanguage(quickSwap)}
              className="truncate rounded px-1.5 py-0.5 text-2xs font-medium text-accent-ink transition-colors hover:bg-accent-soft/70"
            >
              {t('translation.quickSwapTo', { language: quickSwapLabel })}
            </button>
          ) : null}
        </div>

        <div className="w-[138px] shrink-0">
          <Select
            size="compact"
            ariaLabel={t('translation.targetLabel')}
            options={LANGUAGE_OPTIONS}
            value={targetLanguage}
            testId="translate-target-select"
            onValueChange={(value) => onChangeTargetLanguage(value as TranslateTargetLanguage)}
          />
        </div>
      </div>

      {/* Scrollable translation body */}
      <div className="min-h-[68px] flex-1 overflow-y-auto px-3.5 py-3 select-text">
        {status === 'awaiting-truncate' ? (
          <div
            role="alert"
            data-testid="translation-over-limit-banner"
            className="space-y-2.5 rounded-lg border border-warning/40 bg-warning/10 p-3 text-sm"
          >
            <div className="flex items-start gap-2 text-ink">
              <AlertTriangle className="mt-0.5 size-4 shrink-0 text-warning" aria-hidden="true" />
              <p className="text-xs-plus leading-relaxed">
                {t('translation.overLimitBanner', {
                  count: charCount,
                  limit: TRANSLATE_MAX_CHARS,
                })}
              </p>
            </div>
            <div className="flex justify-end">
              <button
                type="button"
                data-testid="translation-confirm-truncate"
                onClick={onConfirmTruncate}
                className="inline-flex items-center rounded-lg bg-[var(--primary-btn-bg)] px-3 py-1.5 text-xs font-medium text-[var(--primary-btn-text)] transition-colors hover:bg-[var(--primary-btn-hover)]"
              >
                {t('translation.translateTruncated', { limit: TRANSLATE_MAX_CHARS })}
              </button>
            </div>
          </div>
        ) : status === 'translating' && !translatedText ? (
          <div className="space-y-2 py-0.5" role="status" aria-live="polite">
            <div className="flex items-center gap-2 text-xs text-ink-tertiary">
              <Loader2 className="size-3.5 animate-spin text-accent" aria-hidden="true" />
              <span>{t('translation.translating')}</span>
            </div>
            <div className="h-3 w-4/5 animate-pulse rounded bg-ink/8" />
            <div className="h-3 w-3/5 animate-pulse rounded bg-ink/8" />
          </div>
        ) : status === 'error' ? (
          <div role="alert" className="space-y-2 text-xs text-danger">
            <p className="leading-relaxed">{error || t('translation.failed')}</p>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={onRetranslate}
                className="inline-flex items-center gap-1 rounded-md border border-line bg-surface px-2.5 py-1 text-2xs font-medium text-ink hover:bg-surface-hover"
              >
                <RefreshCw className="size-3" aria-hidden="true" />
                <span>{t('translation.retry')}</span>
              </button>
              <button
                type="button"
                onClick={onOpenModelSettings}
                className="inline-flex items-center gap-1 rounded-md border border-line bg-surface px-2.5 py-1 text-2xs font-medium text-accent-ink hover:bg-accent-soft/50"
              >
                <Settings2 className="size-3" aria-hidden="true" />
                <span>{t('translation.openModelSettings')}</span>
              </button>
            </div>
          </div>
        ) : (
          <div
            data-testid="translation-result-body"
            className="prose prose-sm max-w-none text-[13.5px] leading-[1.68] break-words text-ink [&_blockquote]:border-l-2 [&_blockquote]:border-line-strong [&_blockquote]:pl-3 [&_blockquote]:text-ink-secondary [&_li]:my-0.5 [&_ol]:list-decimal [&_ol]:pl-5 [&_p]:my-1.5 [&_p:first-child]:mt-0 [&_p:last-child]:mb-0 [&_table]:w-full [&_table]:border-collapse [&_td]:border [&_td]:border-line [&_td]:px-2 [&_td]:py-1 [&_th]:border [&_th]:border-line [&_th]:bg-surface-muted [&_th]:px-2 [&_th]:py-1 [&_ul]:list-disc [&_ul]:pl-5"
          >
            {translatedText ? (
              <ReactMarkdown
                remarkPlugins={TRANSLATION_REMARK_PLUGINS}
                components={SAFE_TRANSLATION_MARKDOWN_COMPONENTS}
              >
                {translatedText}
              </ReactMarkdown>
            ) : (
              <span className="text-xs text-ink-quaternary">{t('translation.emptyResult')}</span>
            )}
            {status === 'translating' ? (
              <span
                aria-hidden="true"
                className="ml-1 inline-block h-3.5 w-1 translate-y-0.5 animate-pulse rounded-sm bg-accent/80"
              />
            ) : null}
          </div>
        )}
      </div>

      {/* Minimal icon-only footer actions */}
      <div className="flex shrink-0 items-center justify-end gap-1 border-t border-line/80 bg-surface-muted/25 px-2.5 py-1.5 select-none">
        <button
          type="button"
          disabled={!translatedText}
          data-testid="translation-copy-button"
          aria-label={t(copyState === 'copied' ? 'translation.copiedResult' : 'translation.copyResult')}
          title={t(copyState === 'copied' ? 'translation.copiedResult' : 'translation.copyResult')}
          onClick={() => void triggerCopy(translatedText)}
          className="inline-flex size-7 items-center justify-center rounded-md text-ink-tertiary transition-colors hover:bg-surface-hover hover:text-ink focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-accent disabled:cursor-not-allowed disabled:opacity-40"
        >
          {copyState === 'copied' ? (
            <Check className="size-3.5 text-success" aria-hidden="true" />
          ) : (
            <Copy className="size-3.5" aria-hidden="true" />
          )}
        </button>

        {status !== 'awaiting-truncate' ? (
          <button
            type="button"
            data-testid="translation-retranslate-button"
            aria-label={t('translation.retranslate')}
            title={t('translation.retranslate')}
            onClick={onRetranslate}
            className="inline-flex size-7 items-center justify-center rounded-md text-ink-tertiary transition-colors hover:bg-surface-hover hover:text-ink focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-accent"
          >
            <RefreshCw
              className={cn('size-3.5', status === 'translating' && 'animate-spin')}
              aria-hidden="true"
            />
          </button>
        ) : null}

        <span className="sr-only" role="status">
          {announcement}
        </span>
      </div>
    </div>
  );
}
