import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
} from 'react';
import { createPortal } from 'react-dom';
import { X, ZoomIn, ZoomOut } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { getPlatform, isMacLike } from '@/shared/lib/platform';
import {
  IMAGE_DEFAULT_MAX_ZOOM,
  IMAGE_KEYBOARD_PAN_STEP,
  IMAGE_MIN_ZOOM,
} from './imageZoom';
import {
  ZoomableImageViewport,
  type ImageZoomController,
  type ImageZoomSnapshot,
} from './ZoomableImageViewport';

export interface ImageLightboxDialogProps {
  open: boolean;
  onClose: () => void;
  src: string;
  alt: string;
  title?: string;
  onError?: () => void;
  surface?: 'dark' | 'light' | 'muted';
  headerActions?: ReactNode;
  footerMeta?: ReactNode;
  testId?: string;
}

const INITIAL_SNAPSHOT: ImageZoomSnapshot = {
  scale: 1,
  minScale: IMAGE_MIN_ZOOM,
  maxScale: IMAGE_DEFAULT_MAX_ZOOM,
  actualSizeScale: 1,
  naturalWidth: 0,
  naturalHeight: 0,
  isActualSize: false,
  canPan: false,
};

function isPointerOutsideDialog(
  clientX: number,
  clientY: number,
  dialog: HTMLDialogElement,
): boolean {
  const rect = dialog.getBoundingClientRect();
  return (
    clientX < rect.left ||
    clientX > rect.right ||
    clientY < rect.top ||
    clientY > rect.bottom
  );
}

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable) return true;
  const tag = target.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';
}

function supportsNativeClosedBy(): boolean {
  return typeof HTMLDialogElement !== 'undefined' && 'closedBy' in HTMLDialogElement.prototype;
}

/**
 * Native modal `<dialog>` image lightbox with cursor-anchored `Ctrl/Cmd + wheel` local
 * magnification, drag-to-pan, 1:1 actual-size toggle, and keyboard zoom/pan navigation.
 */
export function ImageLightboxDialog({
  open,
  onClose,
  src,
  alt,
  title,
  onError,
  surface = 'dark',
  headerActions,
  footerMeta,
  testId = 'image-lightbox-dialog',
}: ImageLightboxDialogProps) {
  const { t } = useTranslation();
  const dialogRef = useRef<HTMLDialogElement>(null);
  const controllerRef = useRef<ImageZoomController | null>(null);
  const pressedOutsideRef = useRef(false);
  const titleId = useId();
  const [snapshot, setSnapshot] = useState<ImageZoomSnapshot>(INITIAL_SNAPSHOT);
  const [openSession, setOpenSession] = useState(0);

  const macLike = useMemo(() => isMacLike(getPlatform()), []);
  const nativeClosedBy = useMemo(() => supportsNativeClosedBy(), []);

  useEffect(() => {
    if (!open) return undefined;
    setOpenSession((prev) => prev + 1);
    const dialog = dialogRef.current;
    if (!dialog) return undefined;
    if (!dialog.open) {
      dialog.showModal();
    }
    return () => {
      if (dialog.open) {
        dialog.close();
      }
    };
  }, [open]);

  const handleStateChange = useCallback((next: ImageZoomSnapshot) => {
    setSnapshot(next);
  }, []);

  if (!open || typeof document === 'undefined') return null;

  const resolvedTitle = title?.trim() || alt.trim() || t('chat.imagePreview.defaultTitle');
  const percent = Math.round(snapshot.scale * 100);
  const atMinZoom = snapshot.scale <= snapshot.minScale + 0.001;
  const atMaxZoom = snapshot.scale >= snapshot.maxScale - 0.001;
  const showActualSizeToggle = snapshot.actualSizeScale > 1.05;

  const handleKeyDown = (event: ReactKeyboardEvent<HTMLDialogElement>) => {
    if (event.nativeEvent.isComposing || isEditableTarget(event.target)) return;
    const controller = controllerRef.current;
    if (!controller) return;

    const hasPrimaryMod = event.ctrlKey || event.metaKey;
    const noAlt = !event.altKey;

    if (noAlt && (event.key === '+' || event.key === '=')) {
      event.preventDefault();
      event.stopPropagation();
      controller.zoomIn();
      return;
    }

    if (noAlt && (event.key === '-' || event.key === '_')) {
      event.preventDefault();
      event.stopPropagation();
      controller.zoomOut();
      return;
    }

    if (noAlt && event.key === '0') {
      event.preventDefault();
      event.stopPropagation();
      controller.reset();
      return;
    }

    if (!hasPrimaryMod && noAlt && !event.shiftKey && event.key === '1' && showActualSizeToggle) {
      event.preventDefault();
      event.stopPropagation();
      controller.toggleActualSize();
      return;
    }

    if (!hasPrimaryMod && noAlt && snapshot.canPan) {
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

  return createPortal(
    <dialog
      ref={dialogRef}
      data-testid={testId}
      aria-labelledby={titleId}
      {...({ closedby: 'any' } as Record<string, string>)}
      onClose={() => {
        if (dialogRef.current) dialogRef.current.returnValue = '';
        onClose();
      }}
      onKeyDown={handleKeyDown}
      onPointerDown={(event) => {
        if (nativeClosedBy || !dialogRef.current) return;
        pressedOutsideRef.current = isPointerOutsideDialog(
          event.clientX,
          event.clientY,
          dialogRef.current,
        );
      }}
      onPointerUp={(event) => {
        if (nativeClosedBy || !dialogRef.current) return;
        if (
          pressedOutsideRef.current &&
          isPointerOutsideDialog(event.clientX, event.clientY, dialogRef.current)
        ) {
          dialogRef.current.close();
        }
        pressedOutsideRef.current = false;
      }}
      className="opc-native-dialog m-auto h-[min(90dvh,860px)] w-[min(94vw,1200px)] max-h-[92dvh] max-w-[94vw] flex-col overflow-hidden rounded-2xl border border-line bg-surface p-0 text-ink shadow-popover open:flex"
    >
      <header className="flex shrink-0 items-center justify-between gap-3 border-b border-line bg-surface px-4 py-2.5">
        <div className="flex min-w-0 flex-1 items-center gap-2">
          <h1
            id={titleId}
            title={resolvedTitle}
            className="m-0 min-w-0 truncate text-[13px] font-semibold text-ink"
          >
            {resolvedTitle}
          </h1>
          {snapshot.naturalWidth > 0 && snapshot.naturalHeight > 0 ? (
            <span className="hidden shrink-0 rounded bg-surface-muted px-1.5 py-0.5 font-mono text-[11px] tabular-nums text-ink-tertiary sm:inline-block">
              {snapshot.naturalWidth} × {snapshot.naturalHeight}
            </span>
          ) : null}
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          <div
            role="group"
            aria-label={t('chat.imagePreview.zoomControls')}
            className="inline-flex items-center gap-0.5 rounded-lg border border-line bg-surface-muted/65 p-0.5"
          >
            <button
              type="button"
              aria-disabled={atMinZoom}
              onClick={() => {
                if (!atMinZoom) controllerRef.current?.zoomOut();
              }}
              aria-label={t('chat.zoomOut')}
              title={t('chat.zoomOut')}
              className={`inline-flex min-h-7 min-w-7 items-center justify-center rounded-md text-ink-secondary transition hover:bg-surface-hover hover:text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent ${
                atMinZoom ? 'cursor-not-allowed opacity-40 hover:bg-transparent hover:text-ink-secondary' : ''
              }`}
            >
              <ZoomOut className="size-3.5" aria-hidden="true" />
            </button>
            <button
              type="button"
              onClick={() => controllerRef.current?.reset()}
              aria-label={t('chat.imagePreview.zoomPercentReset', { percent })}
              title={t('chat.zoomReset')}
              className="inline-flex min-h-7 min-w-[3.25rem] items-center justify-center rounded-md px-1.5 font-mono text-[11.5px] tabular-nums text-ink-secondary transition hover:bg-surface-hover hover:text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
            >
              {percent}%
            </button>
            <button
              type="button"
              aria-disabled={atMaxZoom}
              onClick={() => {
                if (!atMaxZoom) controllerRef.current?.zoomIn();
              }}
              aria-label={t('chat.zoomIn')}
              title={t('chat.zoomIn')}
              className={`inline-flex min-h-7 min-w-7 items-center justify-center rounded-md text-ink-secondary transition hover:bg-surface-hover hover:text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent ${
                atMaxZoom ? 'cursor-not-allowed opacity-40 hover:bg-transparent hover:text-ink-secondary' : ''
              }`}
            >
              <ZoomIn className="size-3.5" aria-hidden="true" />
            </button>
            {showActualSizeToggle ? (
              <>
                <span className="mx-0.5 h-3.5 w-px bg-line" aria-hidden="true" />
                <button
                  type="button"
                  aria-pressed={snapshot.isActualSize}
                  onClick={() => controllerRef.current?.toggleActualSize()}
                  aria-label={t('chat.imagePreview.actualSize')}
                  title={t('chat.imagePreview.actualSize')}
                  className={`inline-flex min-h-7 items-center justify-center rounded-md px-2 font-mono text-[11px] font-medium transition focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent ${
                    snapshot.isActualSize
                      ? 'bg-accent-soft text-accent-ink'
                      : 'text-ink-secondary hover:bg-surface-hover hover:text-ink'
                  }`}
                >
                  1:1
                </button>
              </>
            ) : null}
          </div>

          {headerActions ? (
            <>
              <span className="mx-0.5 h-4 w-px bg-line" aria-hidden="true" />
              <div className="flex items-center gap-1.5">{headerActions}</div>
            </>
          ) : null}

          <form method="dialog" className="m-0">
            <button
              type="submit"
              autoFocus
              aria-label={t('chat.imagePreview.close')}
              title={t('chat.imagePreview.close')}
              className="inline-flex min-h-7 min-w-7 items-center justify-center rounded-md text-ink-tertiary transition hover:bg-surface-hover hover:text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
            >
              <X className="size-4" aria-hidden="true" />
            </button>
          </form>
        </div>
      </header>

      <div className="min-h-0 flex-1 overflow-hidden">
        <ZoomableImageViewport
          src={src}
          alt={alt}
          onError={onError}
          surface={surface}
          resetKey={openSession}
          controllerRef={controllerRef}
          onStateChange={handleStateChange}
        />
      </div>

      <footer className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-t border-line bg-surface px-4 py-1.5 text-[11px] text-ink-tertiary">
        <div className="flex min-w-0 items-center gap-2 truncate">{footerMeta ?? null}</div>
        <span className="shrink-0">
          {macLike ? t('chat.imagePreview.hintMac') : t('chat.imagePreview.hint')}
        </span>
      </footer>
    </dialog>,
    document.body,
  );
}
