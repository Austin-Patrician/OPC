import { useEffect, useState } from 'react';
import { Check, Copy, LoaderCircle, RefreshCw } from 'lucide-react';
import { useTranslation } from 'react-i18next';

interface HtmlPreviewViewerProps {
  docUrl: string;
  fileName?: string;
}

/**
 * Sandboxed live HTML preview with rendered/source view switching.
 * Renders the HTML document inside an opaque-origin iframe (`allow-scripts`
 * without `allow-same-origin`) so interactive pages work without touching host IPC/DOM.
 */
export default function HtmlPreviewViewer({ docUrl, fileName }: HtmlPreviewViewerProps) {
  const { t } = useTranslation();
  const [view, setView] = useState<'rendered' | 'source'>('rendered');
  const [reloadKey, setReloadKey] = useState(0);
  const [iframeLoading, setIframeLoading] = useState(true);
  const [sourceText, setSourceText] = useState<string | null>(null);
  const [sourceLoading, setSourceLoading] = useState(false);
  const [sourceError, setSourceError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    setView('rendered');
    setIframeLoading(true);
    setSourceText(null);
    setSourceLoading(false);
    setSourceError(null);
  }, [docUrl]);

  useEffect(() => {
    if (view !== 'source' || sourceText !== null) return undefined;
    const controller = new AbortController();
    let alive = true;
    setSourceLoading(true);
    setSourceError(null);

    void fetch(docUrl, { signal: controller.signal })
      .then((res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return res.text();
      })
      .then((value) => {
        if (alive) setSourceText(value);
      })
      .catch((caught: unknown) => {
        if (!alive || controller.signal.aborted) return;
        setSourceError(caught instanceof Error ? caught.message : String(caught));
      })
      .finally(() => {
        if (alive) setSourceLoading(false);
      });

    return () => {
      alive = false;
      controller.abort();
    };
  }, [docUrl, sourceText, view]);

  const reloadPreview = () => {
    setIframeLoading(true);
    setReloadKey((prev) => prev + 1);
  };

  const copySource = async () => {
    let text = sourceText;
    if (text === null) {
      try {
        const res = await fetch(docUrl);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        text = await res.text();
        setSourceText(text);
      } catch {
        setCopied(false);
        return;
      }
    }
    try {
      await navigator.clipboard?.writeText(text);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    } catch {
      setCopied(false);
    }
  };

  return (
    <div className="flex h-full min-h-0 flex-col bg-surface">
      <div className="flex h-9 shrink-0 items-center justify-between gap-2 border-b border-line bg-surface-muted/50 px-3 text-xs">
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => setView('rendered')}
            className={`rounded px-2 py-0.5 text-[11px] font-medium transition ${
              view === 'rendered' ? 'bg-surface text-ink shadow-card' : 'text-ink-tertiary hover:text-ink'
            }`}
          >
            {t('docPreview.renderedView')}
          </button>
          <button
            type="button"
            onClick={() => setView('source')}
            className={`rounded px-2 py-0.5 text-[11px] font-medium transition ${
              view === 'source' ? 'bg-surface text-ink shadow-card' : 'text-ink-tertiary hover:text-ink'
            }`}
          >
            {t('docPreview.sourceView')}
          </button>
          <span className="hidden rounded bg-surface px-1.5 py-0.5 font-mono text-[10px] text-ink-tertiary sm:inline-block">
            {t('docPreview.htmlSandboxBadge')}
          </span>
        </div>

        <div className="flex items-center gap-1">
          {view === 'rendered' ? (
            <button
              type="button"
              onClick={reloadPreview}
              aria-label={t('docPreview.refreshPreview')}
              title={t('docPreview.refreshPreview')}
              className="inline-flex items-center gap-1 rounded px-2 py-0.5 text-[11px] font-medium text-ink-secondary transition hover:bg-surface-hover hover:text-ink"
            >
              <RefreshCw size={12} className={iframeLoading ? 'animate-spin' : undefined} />
              <span>{t('docPreview.refreshPreview')}</span>
            </button>
          ) : null}
          <button
            type="button"
            onClick={() => void copySource()}
            className="inline-flex items-center gap-1 rounded px-2 py-0.5 text-[11px] font-medium text-ink-secondary transition hover:bg-surface-hover hover:text-ink"
          >
            {copied ? <Check size={12} className="text-success" /> : <Copy size={12} />}
            <span>{copied ? t('chat.codeCopied') : t('chat.copyCode')}</span>
          </button>
        </div>
      </div>

      {view === 'rendered' ? (
        <div className="relative min-h-0 flex-1 bg-white">
          {iframeLoading ? (
            <div className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center gap-2 bg-surface/80 text-xs text-ink-tertiary">
              <LoaderCircle size={16} className="animate-spin" />
              <span>{t('docPreview.loading')}</span>
            </div>
          ) : null}
          <iframe
            key={`${docUrl}:${reloadKey}`}
            src={docUrl}
            title={fileName ?? 'HTML'}
            sandbox="allow-scripts allow-forms allow-popups allow-popups-to-escape-sandbox"
            referrerPolicy="no-referrer"
            onLoad={() => setIframeLoading(false)}
            className="h-full w-full border-0 bg-white"
          />
        </div>
      ) : sourceLoading ? (
        <div className="flex h-full items-center justify-center gap-2 text-xs text-ink-tertiary">
          <LoaderCircle size={16} className="animate-spin" />
          <span>{t('docPreview.loading')}</span>
        </div>
      ) : sourceError ? (
        <div className="flex h-full items-center justify-center px-6 text-center text-xs text-danger">
          {sourceError}
        </div>
      ) : (
        <div className="min-h-0 flex-1 overflow-auto p-5">
          <pre className="mx-auto max-w-5xl font-mono text-[12.5px] leading-relaxed whitespace-pre-wrap break-words text-ink select-text">
            {sourceText ?? ''}
          </pre>
        </div>
      )}
    </div>
  );
}
