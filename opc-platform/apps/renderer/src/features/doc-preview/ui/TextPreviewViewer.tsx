import { memo, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Check, Copy, LoaderCircle } from 'lucide-react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { useTranslation } from 'react-i18next';
import {
  captureTextZoomAnchor,
  computeNextTextZoom,
  computePreviewZoomTransform,
  computeTextZoomScrollAdjustment,
  DEFAULT_TEXT_MAX_ZOOM,
  DEFAULT_TEXT_MIN_ZOOM,
  updatePreviewZoomAnchor,
  type TextZoomAnchor,
  type TextZoomPreviewTransform,
  type TextZoomRect,
} from '../model/textZoom';

interface TextPreviewViewerProps {
  docUrl: string;
  ext: string;
  zoom?: number;
  minZoom?: number;
  maxZoom?: number;
  onZoomChange?: (nextZoom: number) => void;
}

interface ActivePreviewState {
  baseContentRect: TextZoomRect;
  baseScrollerRect: TextZoomRect;
  baseZoom: number;
  baseLogicalWidth: number;
  anchor: TextZoomAnchor;
  prevTransform: TextZoomPreviewTransform;
}

const MARKDOWN_EXTS = new Set(['.md', '.markdown']);
const REMARK_PLUGINS = [remarkGfm];
const PREVIEW_SETTLE_MS = 140;
const IDENTITY_TRANSFORM: TextZoomPreviewTransform = { translateX: 0, translateY: 0, scale: 1 };

const MarkdownBody = memo(function MarkdownBody({ text }: { text: string }) {
  return <ReactMarkdown remarkPlugins={REMARK_PLUGINS}>{text}</ReactMarkdown>;
});

const SourceBody = memo(function SourceBody({ text }: { text: string }) {
  return <>{text}</>;
});

function clearContentTransform(el: HTMLElement | null): void {
  if (!el) return;
  el.style.transform = '';
  el.style.transformOrigin = '';
  el.style.willChange = '';
}

export default function TextPreviewViewer({
  docUrl,
  ext,
  zoom = 1,
  minZoom = DEFAULT_TEXT_MIN_ZOOM,
  maxZoom = DEFAULT_TEXT_MAX_ZOOM,
  onZoomChange,
}: TextPreviewViewerProps) {
  const { t } = useTranslation();
  const isMarkdown = MARKDOWN_EXTS.has(ext.toLowerCase());
  const [renderedMd, setRenderedMd] = useState(isMarkdown);
  const [text, setText] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [committedZoom, setCommittedZoom] = useState(zoom);
  const [lockedWidth, setLockedWidth] = useState<number | null>(null);

  const scrollRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLElement | null>(null);
  const setContentRef = useCallback((node: HTMLElement | null) => {
    contentRef.current = node;
  }, []);

  const committedZoomRef = useRef(committedZoom);
  const targetZoomRef = useRef(zoom);
  const lockedWidthRef = useRef<number | null>(lockedWidth);
  const pendingAnchorRef = useRef<TextZoomAnchor | null>(null);
  const previewStateRef = useRef<ActivePreviewState | null>(null);
  const emittedZoomsRef = useRef<number[]>([]);
  const lastSentZoomRef = useRef<number>(zoom);
  const rafRef = useRef<number | null>(null);
  const settleTimerRef = useRef<number | null>(null);
  const onZoomChangeRef = useRef(onZoomChange);

  useEffect(() => {
    onZoomChangeRef.current = onZoomChange;
  }, [onZoomChange]);

  useEffect(() => {
    lockedWidthRef.current = lockedWidth;
  }, [lockedWidth]);

  const cancelScheduled = useCallback(() => {
    if (rafRef.current !== null) {
      window.cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    if (settleTimerRef.current !== null) {
      window.clearTimeout(settleTimerRef.current);
      settleTimerRef.current = null;
    }
  }, []);

  const emitZoom = useCallback((nextZoom: number) => {
    if (Math.abs(lastSentZoomRef.current - nextZoom) < 1e-6) return;
    lastSentZoomRef.current = nextZoom;
    const queue = emittedZoomsRef.current;
    queue.push(nextZoom);
    if (queue.length > 32) queue.splice(0, queue.length - 32);
    onZoomChangeRef.current?.(nextZoom);
  }, []);

  const commitPreviewZoom = useCallback(() => {
    cancelScheduled();
    const state = previewStateRef.current;
    if (!state) return;
    previewStateRef.current = null;

    const finalZoom = targetZoomRef.current;
    const isSameZoom = Math.abs(finalZoom - state.baseZoom) < 1e-6;
    if (isSameZoom) {
      clearContentTransform(contentRef.current);
      return;
    }

    pendingAnchorRef.current = { ...state.anchor, targetZoom: finalZoom };
    const nextLockedWidth = Math.abs(finalZoom - 1) < 1e-6 ? null : state.baseLogicalWidth;
    lockedWidthRef.current = nextLockedWidth;
    setLockedWidth(nextLockedWidth);
    committedZoomRef.current = finalZoom;
    setCommittedZoom(finalZoom);
    emitZoom(finalZoom);
  }, [cancelScheduled, emitZoom]);

  // Keep `renderedMd` aligned when switching between Markdown and plain text files.
  useEffect(() => {
    setRenderedMd(isMarkdown);
  }, [isMarkdown]);

  // Reset gesture state when switching documents.
  useEffect(() => {
    cancelScheduled();
    previewStateRef.current = null;
    pendingAnchorRef.current = null;
    emittedZoomsRef.current = [];
    clearContentTransform(contentRef.current);
    lockedWidthRef.current = null;
    setLockedWidth(null);
  }, [cancelScheduled, docUrl]);

  // Clear active GPU transform if switching between Rendered and Source views.
  useEffect(() => {
    cancelScheduled();
    previewStateRef.current = null;
    pendingAnchorRef.current = null;
    clearContentTransform(contentRef.current);
  }, [cancelScheduled, renderedMd]);

  // Sync external zoom changes (toolbar - / 100% / + buttons or modal reset).
  useEffect(() => {
    const queue = emittedZoomsRef.current;
    const echoIdx = queue.findIndex((value) => Math.abs(value - zoom) < 1e-6);
    if (echoIdx !== -1) {
      queue.splice(0, echoIdx + 1);
      return;
    }

    cancelScheduled();
    const activePreview = previewStateRef.current;
    previewStateRef.current = null;
    pendingAnchorRef.current = null;
    clearContentTransform(contentRef.current);

    let nextLockedWidth = lockedWidthRef.current;
    if (Math.abs(zoom - 1) < 1e-6) {
      nextLockedWidth = null;
    } else if (nextLockedWidth === null) {
      if (activePreview) {
        nextLockedWidth = activePreview.baseLogicalWidth;
      } else if (contentRef.current) {
        const base = committedZoomRef.current > 0 ? committedZoomRef.current : 1;
        nextLockedWidth = contentRef.current.getBoundingClientRect().width / base;
      }
    }

    lockedWidthRef.current = nextLockedWidth;
    setLockedWidth(nextLockedWidth);
    targetZoomRef.current = zoom;
    lastSentZoomRef.current = zoom;
    committedZoomRef.current = zoom;
    setCommittedZoom(zoom);
  }, [cancelScheduled, zoom]);

  // Swap from GPU preview transform back to crisp CSS `zoom` and compensate scroll in the same frame.
  useLayoutEffect(() => {
    committedZoomRef.current = committedZoom;
    const content = contentRef.current;
    clearContentTransform(content);

    const pending = pendingAnchorRef.current;
    if (!pending) return;

    const scroller = scrollRef.current;
    if (scroller && content) {
      const { deltaX, deltaY } = computeTextZoomScrollAdjustment(
        pending,
        content.getBoundingClientRect(),
        scroller.getBoundingClientRect(),
        committedZoom,
      );
      if (deltaX !== 0) scroller.scrollLeft += deltaX;
      if (deltaY !== 0) scroller.scrollTop += deltaY;
    }

    if (Math.abs(committedZoom - pending.targetZoom) < 1e-6) {
      pendingAnchorRef.current = null;
    }
  }, [committedZoom, lockedWidth]);

  useEffect(() => cancelScheduled, [cancelScheduled]);

  const canAttachWheel = !loading && !error && Boolean(onZoomChange);

  // Non-passive wheel listener: previews zoom on the GPU compositor with zero Markdown/layout thrashing,
  // then commits crisp CSS `zoom` once the gesture settles.
  useEffect(() => {
    if (!canAttachWheel) return undefined;
    const scroller = scrollRef.current;
    if (!scroller) return undefined;

    const flushPreview = () => {
      rafRef.current = null;
      const state = previewStateRef.current;
      const content = contentRef.current;
      if (!state || !content) return;

      const targetZoom = targetZoomRef.current;
      const transform = computePreviewZoomTransform(
        state.anchor,
        state.baseContentRect,
        state.baseScrollerRect,
        state.baseZoom,
        targetZoom,
      );
      state.prevTransform = transform;

      content.style.transformOrigin = '0 0';
      content.style.willChange = 'transform';
      content.style.transform = `translate3d(${transform.translateX}px, ${transform.translateY}px, 0) scale(${transform.scale})`;
      emitZoom(targetZoom);
    };

    const onWheel = (event: WheelEvent) => {
      if (!event.ctrlKey && !event.metaKey) {
        if (previewStateRef.current) commitPreviewZoom();
        return;
      }

      event.preventDefault();
      event.stopPropagation();

      const currentZoom = targetZoomRef.current;
      const nextZoom = computeNextTextZoom(currentZoom, event.deltaY, event.deltaMode, {
        minZoom,
        maxZoom,
      });
      if (Math.abs(nextZoom - currentZoom) < 1e-6) return;

      const content = contentRef.current;
      if (!content) return;

      if (!previewStateRef.current) {
        const baseContentRect = content.getBoundingClientRect();
        const baseScrollerRect = scroller.getBoundingClientRect();
        const baseZoom = committedZoomRef.current > 0 ? committedZoomRef.current : 1;
        const baseLogicalWidth =
          lockedWidthRef.current ?? (baseContentRect.width > 0 ? baseContentRect.width / baseZoom : 0);

        previewStateRef.current = {
          baseContentRect: { left: baseContentRect.left, top: baseContentRect.top },
          baseScrollerRect: { left: baseScrollerRect.left, top: baseScrollerRect.top },
          baseZoom,
          baseLogicalWidth,
          anchor: captureTextZoomAnchor(
            baseContentRect,
            baseScrollerRect,
            event.clientX,
            event.clientY,
            baseZoom,
            nextZoom,
          ),
          prevTransform: IDENTITY_TRANSFORM,
        };
      } else {
        const state = previewStateRef.current;
        state.anchor = updatePreviewZoomAnchor(
          state.baseContentRect,
          state.baseScrollerRect,
          state.prevTransform,
          event.clientX,
          event.clientY,
          state.baseZoom,
          nextZoom,
        );
      }

      targetZoomRef.current = nextZoom;

      if (rafRef.current === null) {
        rafRef.current = window.requestAnimationFrame(flushPreview);
      }
      if (settleTimerRef.current !== null) {
        window.clearTimeout(settleTimerRef.current);
      }
      settleTimerRef.current = window.setTimeout(commitPreviewZoom, PREVIEW_SETTLE_MS);
    };

    const onScroll = () => {
      if (previewStateRef.current) commitPreviewZoom();
    };

    scroller.addEventListener('wheel', onWheel, { passive: false });
    scroller.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      scroller.removeEventListener('wheel', onWheel);
      scroller.removeEventListener('scroll', onScroll);
    };
  }, [canAttachWheel, commitPreviewZoom, emitZoom, maxZoom, minZoom]);

  useEffect(() => {
    const controller = new AbortController();
    let alive = true;
    setLoading(true);
    setError(null);

    void fetch(docUrl, { signal: controller.signal })
      .then((res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return res.text();
      })
      .then((value) => {
        if (alive) setText(value);
      })
      .catch((caught: unknown) => {
        if (!alive || controller.signal.aborted) return;
        setError(caught instanceof Error ? caught.message : String(caught));
      })
      .finally(() => {
        if (alive) setLoading(false);
      });

    return () => {
      alive = false;
      controller.abort();
    };
  }, [docUrl]);

  const copyAll = async () => {
    if (!text) return;
    try {
      await navigator.clipboard?.writeText(text);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    } catch {
      setCopied(false);
    }
  };

  if (loading) {
    return (
      <div className="flex h-full items-center justify-center gap-2 text-xs text-ink-tertiary">
        <LoaderCircle size={16} className="animate-spin" />
        <span>{t('docPreview.loading')}</span>
      </div>
    );
  }

  if (error) {
    return (
      <div className="flex h-full items-center justify-center px-6 text-center text-xs text-danger">
        {error}
      </div>
    );
  }

  const contentZoomStyle =
    committedZoom !== 1
      ? {
          zoom: committedZoom,
          ...(lockedWidth && lockedWidth > 0 ? { width: lockedWidth } : {}),
        }
      : undefined;

  return (
    <div className="flex h-full min-h-0 flex-col bg-surface">
      <div className="flex h-9 shrink-0 items-center justify-between border-b border-line bg-surface-muted/50 px-3 text-xs">
        <div className="flex items-center gap-1.5">
          {isMarkdown ? (
            <>
              <button
                type="button"
                onClick={() => setRenderedMd(true)}
                className={`rounded px-2 py-0.5 text-[11px] font-medium transition ${
                  renderedMd ? 'bg-surface text-ink shadow-card' : 'text-ink-tertiary hover:text-ink'
                }`}
              >
                {t('docPreview.renderedView')}
              </button>
              <button
                type="button"
                onClick={() => setRenderedMd(false)}
                className={`rounded px-2 py-0.5 text-[11px] font-medium transition ${
                  !renderedMd ? 'bg-surface text-ink shadow-card' : 'text-ink-tertiary hover:text-ink'
                }`}
              >
                {t('docPreview.sourceView')}
              </button>
            </>
          ) : (
            <span className="font-mono text-[11px] text-ink-tertiary">
              {ext ? ext.slice(1).toUpperCase() : 'TEXT'}
            </span>
          )}
        </div>
        <button
          type="button"
          onClick={() => void copyAll()}
          className="inline-flex items-center gap-1 rounded px-2 py-0.5 text-[11px] font-medium text-ink-secondary transition hover:bg-surface-hover hover:text-ink"
        >
          {copied ? <Check size={12} className="text-success" /> : <Copy size={12} />}
          <span>{copied ? t('chat.codeCopied') : t('chat.copyCode')}</span>
        </button>
      </div>

      <div ref={scrollRef} className="min-h-0 flex-1 overflow-auto">
        <div className="min-w-full w-fit p-5">
          {renderedMd ? (
            <article
              ref={setContentRef}
              data-translatable="true"
              style={contentZoomStyle}
              className="prose prose-sm mx-auto max-w-5xl text-sm leading-relaxed text-ink [&_a]:text-accent-ink [&_code]:rounded [&_code]:bg-surface-muted [&_code]:px-1 [&_code]:py-0.5 [&_h1]:mb-3 [&_h1]:text-lg [&_h1]:font-bold [&_h2]:mt-5 [&_h2]:mb-2 [&_h2]:text-base [&_h2]:font-semibold [&_p]:my-2 [&_pre]:overflow-x-auto [&_pre]:rounded-lg [&_pre]:bg-[var(--code-bg)] [&_pre]:p-3 [&_table]:w-full [&_table]:border-collapse [&_td]:border [&_td]:border-line [&_td]:px-2.5 [&_td]:py-1.5 [&_th]:border [&_th]:border-line [&_th]:bg-surface-muted [&_th]:px-2.5 [&_th]:py-1.5 [&_ul]:list-disc [&_ul]:pl-5"
            >
              <MarkdownBody text={text} />
            </article>
          ) : (
            <pre
              ref={setContentRef}
              data-translatable="true"
              style={contentZoomStyle}
              className="mx-auto max-w-5xl font-mono text-[12.5px] leading-relaxed whitespace-pre-wrap break-words text-ink select-text"
            >
              <SourceBody text={text} />
            </pre>
          )}
        </div>
      </div>
    </div>
  );
}
