import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ButtonHTMLAttributes,
} from 'react';
import {
  ArrowLeftRight,
  ChevronLeft,
  ChevronRight,
  Download,
  ExternalLink,
  FileWarning,
  LoaderCircle,
  PanelLeft,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { DocPreviewKind, DocPreviewOpenResult } from '@opc/shared/ipc';
import { getFileIcon } from '@/shared/file-icon/file-icons';
import { getPlatform, isMacLike } from '@/shared/lib/platform';
import { useDocPreviewStore } from '@/shared/model/docPreviewStore';
import {
  IMAGE_DEFAULT_MAX_ZOOM,
  IMAGE_KEYBOARD_PAN_STEP,
  IMAGE_MIN_ZOOM,
} from '@/shared/ui/imageZoom';
import {
  ZoomableImageViewport,
  type ImageZoomController,
  type ImageZoomSnapshot,
} from '@/shared/ui/ZoomableImageViewport';

const PdfPreviewViewer = lazy(() => import('./PdfPreviewViewer'));
const DocxPreviewViewer = lazy(() => import('./DocxPreviewViewer'));
const SpreadsheetPreviewViewer = lazy(() => import('./SpreadsheetPreviewViewer'));
const PptxPreviewViewer = lazy(() => import('./PptxPreviewViewer'));
const HtmlPreviewViewer = lazy(() => import('./HtmlPreviewViewer'));
const TextPreviewViewer = lazy(() => import('./TextPreviewViewer'));

const ZOOMABLE_KINDS: ReadonlySet<DocPreviewKind> = new Set(['pdf', 'docx', 'pptx', 'image', 'text']);
const MIN_ZOOM = 0.5;
const MAX_ZOOM = 2.5;
const INITIAL_IMAGE_ZOOM_SNAPSHOT: ImageZoomSnapshot = {
  scale: 1,
  minScale: IMAGE_MIN_ZOOM,
  maxScale: IMAGE_DEFAULT_MAX_ZOOM,
  actualSizeScale: 1,
  naturalWidth: 0,
  naturalHeight: 0,
  isActualSize: false,
  canPan: false,
};

function formatBytes(bytes?: number): string {
  if (typeof bytes !== 'number' || !Number.isFinite(bytes)) return '';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function OfficePreviewModal() {
  const { t } = useTranslation();
  const request = useDocPreviewStore((state) => state.request);
  const closePreview = useDocPreviewStore((state) => state.closePreview);

  const [session, setSession] = useState<DocPreviewOpenResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [zoom, setZoom] = useState(1);
  const [actionStatus, setActionStatus] = useState<string | null>(null);
  const [showThumbnails, setShowThumbnails] = useState(true);
  const [fitTrigger, setFitTrigger] = useState(0);
  const [pageState, setPageState] = useState<{ current: number; total: number } | null>(null);
  const [pageInput, setPageInput] = useState('1');
  const [jumpRequest, setJumpRequest] = useState<{ page: number; seq: number } | null>(null);
  const [imageZoomState, setImageZoomState] = useState<ImageZoomSnapshot>(
    INITIAL_IMAGE_ZOOM_SNAPSHOT,
  );
  const activeSessionIdRef = useRef<string | null>(null);
  const jumpSeqRef = useRef(0);
  const imageZoomControllerRef = useRef<ImageZoomController | null>(null);
  const macLike = useMemo(() => isMacLike(getPlatform()), []);

  const handleImageZoomState = useCallback((next: ImageZoomSnapshot) => {
    setImageZoomState(next);
    setZoom(next.scale);
  }, []);

  const handlePageStateChange = useCallback(
    (next: { current: number; total: number } | null) => {
      setPageState(next);
      if (next) {
        setPageInput(String(next.current));
      }
    },
    [],
  );

  const triggerJumpToPage = useCallback(
    (target: number) => {
      if (!pageState || pageState.total <= 0) return;
      const clamped = Math.max(1, Math.min(pageState.total, Math.floor(target)));
      setPageInput(String(clamped));
      setJumpRequest({ page: clamped, seq: ++jumpSeqRef.current });
    },
    [pageState],
  );

  const isImagePreview = Boolean(session?.ok && session.kind === 'image' && session.docUrl && !session.tooLargeForInApp);

  useEffect(() => {
    if (!request) return undefined;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        closePreview();
        return;
      }

      if (!isImagePreview || event.isComposing) return;
      const target = event.target;
      if (
        target instanceof HTMLElement &&
        (target.isContentEditable ||
          target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT')
      ) {
        return;
      }

      const controller = imageZoomControllerRef.current;
      if (!controller) return;

      const hasPrimaryMod = event.ctrlKey || event.metaKey;
      const noAlt = !event.altKey;

      if (noAlt && (event.key === '+' || event.key === '=')) {
        event.preventDefault();
        event.stopPropagation();
        controller.zoomIn();
      } else if (noAlt && (event.key === '-' || event.key === '_')) {
        event.preventDefault();
        event.stopPropagation();
        controller.zoomOut();
      } else if (noAlt && event.key === '0') {
        event.preventDefault();
        event.stopPropagation();
        controller.reset();
      } else if (
        !hasPrimaryMod &&
        noAlt &&
        !event.shiftKey &&
        event.key === '1' &&
        imageZoomState.actualSizeScale > 1.05
      ) {
        event.preventDefault();
        event.stopPropagation();
        controller.toggleActualSize();
      } else if (!hasPrimaryMod && noAlt && imageZoomState.canPan) {
        if (event.key === 'ArrowUp') {
          event.preventDefault();
          event.stopPropagation();
          controller.panBy(0, IMAGE_KEYBOARD_PAN_STEP);
        } else if (event.key === 'ArrowDown') {
          event.preventDefault();
          event.stopPropagation();
          controller.panBy(0, -IMAGE_KEYBOARD_PAN_STEP);
        } else if (event.key === 'ArrowLeft') {
          event.preventDefault();
          event.stopPropagation();
          controller.panBy(IMAGE_KEYBOARD_PAN_STEP, 0);
        } else if (event.key === 'ArrowRight') {
          event.preventDefault();
          event.stopPropagation();
          controller.panBy(-IMAGE_KEYBOARD_PAN_STEP, 0);
        }
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [closePreview, imageZoomState.actualSizeScale, imageZoomState.canPan, isImagePreview, request]);

  useEffect(() => {
    let alive = true;
    const closeActiveSession = () => {
      const id = activeSessionIdRef.current;
      activeSessionIdRef.current = null;
      if (id) {
        void window.opc?.docPreview.closeSession(id);
      }
    };

    closeActiveSession();
    setSession(null);
    setZoom(1);
    setImageZoomState(INITIAL_IMAGE_ZOOM_SNAPSHOT);
    setActionStatus(null);
    setShowThumbnails(true);
    setFitTrigger(0);
    setPageState(null);
    setPageInput('1');
    setJumpRequest(null);

    if (!request) {
      setLoading(false);
      return undefined;
    }

    const bridge = window.opc?.docPreview;
    if (!bridge) {
      setSession({ ok: false, error: t('chat.artifact.bridgeUnavailable') });
      setLoading(false);
      return undefined;
    }

    setLoading(true);
    void bridge
      .openSession(request.source)
      .then((res) => {
        if (!alive) {
          if (res.sessionId) void bridge.closeSession(res.sessionId);
          return;
        }
        if (res.sessionId) activeSessionIdRef.current = res.sessionId;
        setSession(res);
      })
      .catch((caught: unknown) => {
        if (!alive) return;
        setSession({
          ok: false,
          error: caught instanceof Error ? caught.message : String(caught),
        });
      })
      .finally(() => {
        if (alive) setLoading(false);
      });

    return () => {
      alive = false;
      closeActiveSession();
    };
  }, [request, t]);

  if (!request) return null;

  const fileName = session?.fileName ?? request.fileName;
  const extension = fileName.includes('.') ? fileName.split('.').pop() : undefined;
  const bytes = session?.bytes ?? request.bytes;
  const kind = session?.kind ?? 'unsupported';
  const activePreview = Boolean(session?.ok && session.docUrl && !session.tooLargeForInApp);
  const zoomable = Boolean(activePreview && ZOOMABLE_KINDS.has(kind));
  const supportsPagedSidebar = Boolean(activePreview && (kind === 'pdf' || kind === 'pptx'));
  const showPageControls = Boolean(activePreview && pageState && pageState.total > 0);

  const openExternal = async () => {
    setActionStatus(null);
    const res = await window.opc?.docPreview.openExternal(request.source);
    if (res && !res.ok && res.error) setActionStatus(res.error);
  };

  const saveAs = async () => {
    setActionStatus(null);
    const res = await window.opc?.docPreview.saveAs(request.source);
    if (res?.ok) setActionStatus(t('chat.artifact.saved'));
    else if (res?.error && res.error !== '已取消') setActionStatus(res.error);
  };

  return (
    <div
      data-testid="office-preview-modal"
      role="dialog"
      aria-modal="true"
      aria-label={fileName}
      className="fixed inset-0 z-[100] flex items-center justify-center bg-black/45 p-4 backdrop-blur-[3px] sm:p-6"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) closePreview();
      }}
    >
      <section className="flex h-[min(90dvh,880px)] w-[min(94vw,1160px)] flex-col overflow-hidden rounded-2xl border border-line bg-panel text-ink shadow-[0_28px_90px_rgba(0,0,0,.32)]">
        <header className="relative z-20 flex h-12 shrink-0 items-center justify-between gap-3 border-b border-line bg-surface px-4">
          <div className="flex min-w-0 flex-1 items-center gap-2">
            {supportsPagedSidebar ? (
              <HeaderTipButton
                label={t('docPreview.toggleThumbnails')}
                align="start"
                onClick={() => setShowThumbnails((prev) => !prev)}
                aria-pressed={showThumbnails}
                className={`inline-flex size-7 shrink-0 items-center justify-center rounded-lg border transition ${
                  showThumbnails
                    ? 'border-line bg-surface-muted text-ink'
                    : 'border-transparent text-ink-tertiary hover:bg-surface-hover hover:text-ink'
                }`}
              >
                <PanelLeft size={15} aria-hidden="true" />
              </HeaderTipButton>
            ) : null}

            <span
              className="flex size-6 shrink-0 items-center justify-center [&_svg]:size-full"
              dangerouslySetInnerHTML={{ __html: getFileIcon(extension, fileName) }}
              aria-hidden="true"
            />
            <h2
              className="truncate text-[13px] leading-[1.35] font-semibold text-ink"
              title={fileName}
            >
              {fileName}
            </h2>
            {typeof bytes === 'number' ? (
              <span className="shrink-0 text-[11px] leading-[1.35] tabular-nums text-ink-tertiary">
                {formatBytes(bytes)}
              </span>
            ) : null}
            {actionStatus ? (
              <span className="truncate text-[11px] leading-[1.35] text-accent-ink">
                {actionStatus}
              </span>
            ) : null}
          </div>

          <div className="flex shrink-0 items-center gap-1.5">
            {showPageControls && pageState ? (
              <>
                <div className="inline-flex items-center gap-1 text-ink-secondary">
                  {pageState.total > 1 ? (
                    <HeaderTipButton
                      label={t('docPreview.prevPage')}
                      disabled={pageState.current <= 1}
                      onClick={() => triggerJumpToPage(pageState.current - 1)}
                      className="inline-flex size-6 items-center justify-center rounded text-ink-secondary transition hover:bg-surface-hover hover:text-ink disabled:opacity-35"
                    >
                      <ChevronLeft size={14} aria-hidden="true" />
                    </HeaderTipButton>
                  ) : null}
                  <form
                    className="inline-flex items-center gap-1"
                    onSubmit={(event) => {
                      event.preventDefault();
                      const parsed = Number(pageInput);
                      if (Number.isFinite(parsed)) triggerJumpToPage(parsed);
                    }}
                  >
                    <input
                      type="text"
                      inputMode="numeric"
                      value={pageInput}
                      onChange={(event) => setPageInput(event.target.value)}
                      onFocus={(event) => event.currentTarget.select()}
                      onBlur={() => {
                        const parsed = Number(pageInput);
                        if (Number.isFinite(parsed) && parsed >= 1 && parsed <= pageState.total) {
                          if (Math.floor(parsed) !== pageState.current) {
                            triggerJumpToPage(parsed);
                          }
                        } else {
                          setPageInput(String(pageState.current));
                        }
                      }}
                      aria-label={t('docPreview.pageNumber')}
                      className="h-6 w-9 rounded border border-line bg-surface-muted px-1 text-center font-mono text-[11px] tabular-nums text-ink outline-none focus:border-accent"
                    />
                    <span className="font-mono text-[11px] tabular-nums text-ink-tertiary">
                      / {pageState.total}
                    </span>
                  </form>
                  {pageState.total > 1 ? (
                    <HeaderTipButton
                      label={t('docPreview.nextPage')}
                      disabled={pageState.current >= pageState.total}
                      onClick={() => triggerJumpToPage(pageState.current + 1)}
                      className="inline-flex size-6 items-center justify-center rounded text-ink-secondary transition hover:bg-surface-hover hover:text-ink disabled:opacity-35"
                    >
                      <ChevronRight size={14} aria-hidden="true" />
                    </HeaderTipButton>
                  ) : null}
                </div>
                <span className="mx-0.5 h-4 w-px bg-line" aria-hidden="true" />
              </>
            ) : null}

            {zoomable ? (
              <>
                <div className="inline-flex items-center gap-0.5 rounded-lg border border-line bg-surface-muted/60 px-1 py-0.5">
                  <HeaderTipButton
                    label={t('docPreview.zoomOut')}
                    aria-disabled={zoom <= (isImagePreview ? imageZoomState.minScale : MIN_ZOOM) + 0.001}
                    onClick={() => {
                      if (zoom <= (isImagePreview ? imageZoomState.minScale : MIN_ZOOM) + 0.001) return;
                      if (isImagePreview) {
                        imageZoomControllerRef.current?.zoomOut();
                      } else {
                        setZoom((z) => Math.max(MIN_ZOOM, Number((z - 0.15).toFixed(2))));
                      }
                    }}
                    className={`inline-flex size-6 items-center justify-center rounded text-ink-secondary transition hover:bg-surface-hover hover:text-ink ${
                      zoom <= (isImagePreview ? imageZoomState.minScale : MIN_ZOOM) + 0.001
                        ? 'cursor-not-allowed opacity-40 hover:bg-transparent hover:text-ink-secondary'
                        : ''
                    }`}
                  >
                    <ZoomOut size={13.5} aria-hidden="true" />
                  </HeaderTipButton>
                  <HeaderTipButton
                    label={t('docPreview.zoomReset')}
                    onClick={() => {
                      if (isImagePreview) {
                        imageZoomControllerRef.current?.reset();
                      } else {
                        setZoom(1);
                      }
                    }}
                    className="min-w-10 rounded px-1 py-0.5 text-center font-mono text-[11px] tabular-nums text-ink-secondary transition hover:text-ink"
                  >
                    {Math.round(zoom * 100)}%
                  </HeaderTipButton>
                  <HeaderTipButton
                    label={t('docPreview.zoomIn')}
                    aria-disabled={zoom >= (isImagePreview ? imageZoomState.maxScale : MAX_ZOOM) - 0.001}
                    onClick={() => {
                      if (zoom >= (isImagePreview ? imageZoomState.maxScale : MAX_ZOOM) - 0.001) return;
                      if (isImagePreview) {
                        imageZoomControllerRef.current?.zoomIn();
                      } else {
                        setZoom((z) => Math.min(MAX_ZOOM, Number((z + 0.15).toFixed(2))));
                      }
                    }}
                    className={`inline-flex size-6 items-center justify-center rounded text-ink-secondary transition hover:bg-surface-hover hover:text-ink ${
                      zoom >= (isImagePreview ? imageZoomState.maxScale : MAX_ZOOM) - 0.001
                        ? 'cursor-not-allowed opacity-40 hover:bg-transparent hover:text-ink-secondary'
                        : ''
                    }`}
                  >
                    <ZoomIn size={13.5} aria-hidden="true" />
                  </HeaderTipButton>
                  {isImagePreview && imageZoomState.actualSizeScale > 1.05 ? (
                    <>
                      <span className="mx-0.5 h-3.5 w-px bg-line" aria-hidden="true" />
                      <HeaderTipButton
                        label={t('chat.imagePreview.actualSize')}
                        aria-pressed={imageZoomState.isActualSize}
                        onClick={() => imageZoomControllerRef.current?.toggleActualSize()}
                        className={`inline-flex h-6 items-center justify-center rounded px-1.5 font-mono text-[11px] font-medium transition ${
                          imageZoomState.isActualSize
                            ? 'bg-accent-soft text-accent-ink'
                            : 'text-ink-secondary hover:bg-surface-hover hover:text-ink'
                        }`}
                      >
                        1:1
                      </HeaderTipButton>
                    </>
                  ) : null}
                  {supportsPagedSidebar ? (
                    <>
                      <span className="mx-0.5 h-3.5 w-px bg-line" aria-hidden="true" />
                      <HeaderTipButton
                        label={t('docPreview.fitWidth')}
                        onClick={() => setFitTrigger((n) => n + 1)}
                        className="inline-flex size-6 items-center justify-center rounded text-ink-secondary transition hover:bg-surface-hover hover:text-ink"
                      >
                        <ArrowLeftRight size={13} aria-hidden="true" />
                      </HeaderTipButton>
                    </>
                  ) : null}
                </div>
                <span className="mx-0.5 h-4 w-px bg-line" aria-hidden="true" />
              </>
            ) : null}

            <HeaderTipButton
              label={t('docPreview.openExternal')}
              align="end"
              onClick={() => void openExternal()}
              className="inline-flex size-7 items-center justify-center rounded-lg border border-line bg-surface text-ink-secondary transition hover:bg-surface-hover hover:text-ink"
            >
              <ExternalLink size={14} aria-hidden="true" />
            </HeaderTipButton>

            {session?.canSaveAs ? (
              <HeaderTipButton
                label={t('chat.artifact.save')}
                align="end"
                onClick={() => void saveAs()}
                className="inline-flex size-7 items-center justify-center rounded-lg border border-line bg-surface text-ink-secondary transition hover:bg-surface-hover hover:text-ink"
              >
                <Download size={14} aria-hidden="true" />
              </HeaderTipButton>
            ) : null}

            <HeaderTipButton
              label={t('common.close')}
              align="end"
              onClick={closePreview}
              className="inline-flex size-7 items-center justify-center rounded-lg text-ink-tertiary transition hover:bg-surface-hover hover:text-ink"
            >
              <X size={16} aria-hidden="true" />
            </HeaderTipButton>
          </div>
        </header>

        <div className="min-h-0 flex-1 overflow-hidden">
          {loading ? (
            <div className="flex h-full items-center justify-center gap-2 text-xs text-ink-tertiary">
              <LoaderCircle size={16} className="animate-spin" />
              <span>{t('docPreview.loading')}</span>
            </div>
          ) : !session?.ok ? (
            <FallbackView
              title={t('docPreview.loadFailed')}
              description={session?.error ?? t('docPreview.unavailable')}
              canSaveAs={false}
              onOpenExternal={() => void openExternal()}
              onSaveAs={() => void saveAs()}
            />
          ) : session.tooLargeForInApp ? (
            <FallbackView
              title={t('docPreview.tooLargeTitle')}
              description={t('docPreview.tooLargeDesc', {
                size: formatBytes(session.bytes),
              })}
              canSaveAs={Boolean(session.canSaveAs)}
              onOpenExternal={() => void openExternal()}
              onSaveAs={() => void saveAs()}
            />
          ) : session.kind === 'unsupported' || !session.docUrl || !session.sessionId ? (
            <FallbackView
              title={t('docPreview.unsupportedTitle')}
              description={session.error ?? t('docPreview.unsupportedDesc')}
              canSaveAs={Boolean(session.canSaveAs)}
              onOpenExternal={() => void openExternal()}
              onSaveAs={() => void saveAs()}
            />
          ) : session.kind === 'image' ? (
            <div className="flex h-full w-full flex-col overflow-hidden">
              <ZoomableImageViewport
                src={session.docUrl}
                alt={fileName}
                surface="muted"
                resetKey={session.sessionId}
                controllerRef={imageZoomControllerRef}
                onStateChange={handleImageZoomState}
                className="flex-1"
                imageClassName="rounded shadow-card"
              />
              <footer className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-t border-line bg-surface px-4 py-1.5 text-[11px] text-ink-tertiary">
                <span className="font-mono tabular-nums">
                  {imageZoomState.naturalWidth > 0 && imageZoomState.naturalHeight > 0
                    ? `${imageZoomState.naturalWidth} × ${imageZoomState.naturalHeight}`
                    : ''}
                </span>
                <span>
                  {macLike ? t('chat.imagePreview.hintMac') : t('chat.imagePreview.hint')}
                </span>
              </footer>
            </div>
          ) : (
            <Suspense
              fallback={
                <div className="flex h-full items-center justify-center gap-2 text-xs text-ink-tertiary">
                  <LoaderCircle size={16} className="animate-spin" />
                  <span>{t('docPreview.loadingEngine')}</span>
                </div>
              }
            >
              {session.kind === 'pdf' ? (
                <PdfPreviewViewer
                  docUrl={session.docUrl}
                  zoom={zoom}
                  showThumbnails={showThumbnails}
                  fitTrigger={fitTrigger}
                  requestedPage={jumpRequest}
                  onZoomChange={setZoom}
                  onPageStateChange={handlePageStateChange}
                />
              ) : session.kind === 'docx' ? (
                <DocxPreviewViewer docUrl={session.docUrl} zoom={zoom} />
              ) : session.kind === 'spreadsheet' ? (
                <SpreadsheetPreviewViewer sessionId={session.sessionId} />
              ) : session.kind === 'pptx' ? (
                <PptxPreviewViewer
                  docUrl={session.docUrl}
                  zoom={zoom}
                  showThumbnails={showThumbnails}
                  fitTrigger={fitTrigger}
                  requestedPage={jumpRequest}
                  onZoomChange={setZoom}
                  onPageStateChange={handlePageStateChange}
                />
              ) : session.kind === 'html' ? (
                <HtmlPreviewViewer docUrl={session.docUrl} fileName={fileName} />
              ) : (
                <TextPreviewViewer
                  docUrl={session.docUrl}
                  ext={session.ext ?? ''}
                  zoom={zoom}
                  minZoom={MIN_ZOOM}
                  maxZoom={MAX_ZOOM}
                  onZoomChange={setZoom}
                />
              )}
            </Suspense>
          )}
        </div>
      </section>
    </div>
  );
}

function HeaderTipButton({
  label,
  align = 'center',
  className = '',
  children,
  ...props
}: Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'aria-label' | 'title'> & {
  label: string;
  align?: 'start' | 'center' | 'end';
}) {
  const alignClass =
    align === 'start' ? 'left-0' : align === 'end' ? 'right-0' : 'left-1/2 -translate-x-1/2';

  return (
    <button
      type="button"
      aria-label={label}
      className={`group relative focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-accent ${className}`}
      {...props}
    >
      {children}
      <span
        role="tooltip"
        className={`pointer-events-none absolute top-full ${alignClass} z-30 mt-1.5 whitespace-nowrap rounded-md border border-line bg-surface px-2 py-1 text-[11px] font-medium leading-none text-ink opacity-0 shadow-popover transition-opacity duration-150 group-hover:opacity-100 group-focus-visible:opacity-100`}
      >
        {label}
      </span>
    </button>
  );
}

function FallbackView({
  title,
  description,
  canSaveAs,
  onOpenExternal,
  onSaveAs,
}: {
  title: string;
  description: string;
  canSaveAs: boolean;
  onOpenExternal: () => void;
  onSaveAs: () => void;
}) {
  const { t } = useTranslation();
  return (
    <div className="flex h-full flex-col items-center justify-center gap-3 px-6 text-center">
      <div className="flex size-12 items-center justify-center rounded-2xl border border-line bg-surface-muted text-ink-tertiary">
        <FileWarning size={22} />
      </div>
      <div className="space-y-1">
        <h3 className="text-sm font-semibold text-ink">{title}</h3>
        <p className="max-w-md text-xs leading-relaxed text-ink-tertiary">{description}</p>
      </div>
      <div className="mt-1 flex items-center gap-2">
        <button
          type="button"
          onClick={onOpenExternal}
          className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--primary-btn-bg)] px-3.5 py-1.5 text-xs font-medium text-[var(--primary-btn-text)] transition hover:bg-[var(--primary-btn-hover)]"
        >
          <ExternalLink size={13.5} />
          <span>{t('docPreview.openExternal')}</span>
        </button>
        {canSaveAs ? (
          <button
            type="button"
            onClick={onSaveAs}
            className="inline-flex items-center gap-1.5 rounded-lg border border-line bg-surface px-3.5 py-1.5 text-xs font-medium text-ink-secondary transition hover:bg-surface-hover hover:text-ink"
          >
            <Download size={13.5} />
            <span>{t('chat.artifact.save')}</span>
          </button>
        ) : null}
      </div>
    </div>
  );
}
