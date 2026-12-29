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
  FOCUSGROUP_TOOLBAR_ATTR,
  makeTooltipBinding,
  ToolbarIconButton,
  ToolbarTooltipLayer,
  usePreviewToolbarInteractions,
  type PreviewTooltipItem,
} from './ToolbarTooltip';
import {
  ZoomableImageViewport,
  type ImageZoomController,
  type ImageZoomSnapshot,
} from './ZoomableImageViewport';

export interface ImageLightboxActionItem {
  key: string;
  label: string;
  description: string;
  icon: ReactNode;
  disabled?: boolean;
  tone?: 'default' | 'danger';
  onClick: () => void;
}

export interface ImageLightboxDialogProps {
  open: boolean;
  onClose: () => void;
  src: string;
  alt: string;
  title?: string;
  onError?: () => void;
  surface?: 'dark' | 'light' | 'muted';
  headerActionItems?: readonly ImageLightboxActionItem[];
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
 * magnification, drag-to-pan, 1:1 actual-size toggle, keyboard zoom/pan navigation,
 * and icon-only toolbar actions with descriptive top-layer tooltips.
 */
export function ImageLightboxDialog({
  open,
  onClose,
  src,
  alt,
  title,
  onError,
  surface = 'dark',
  headerActionItems,
  footerMeta,
  testId = 'image-lightbox-dialog',
}: ImageLightboxDialogProps) {
  const { t } = useTranslation();
  const dialogRef = useRef<HTMLDialogElement>(null);
  const toolbarRef = useRef<HTMLDivElement>(null);
  const controllerRef = useRef<ImageZoomController | null>(null);
  const pressedOutsideRef = useRef(false);
  const titleId = useId();
  const tooltipPrefix = useId();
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

  usePreviewToolbarInteractions(
    dialogRef,
    toolbarRef,
    `${open}:${openSession}:${headerActionItems?.length ?? 0}`,
  );

  const handleStateChange = useCallback((next: ImageZoomSnapshot) => {
    setSnapshot(next);
  }, []);

  if (!open || typeof document === 'undefined') return null;

  const resolvedTitle = title?.trim() || alt.trim() || t('chat.imagePreview.defaultTitle');
  const percent = Math.round(snapshot.scale * 100);
  const atMinZoom = snapshot.scale <= snapshot.minScale + 0.001;
  const atMaxZoom = snapshot.scale >= snapshot.maxScale - 0.001;
  const showActualSizeToggle = snapshot.actualSizeScale > 1.05;

  const requestClose = () => {
    const dialog = dialogRef.current;
    if (dialog?.open) {
      dialog.close();
      return;
    }
    onClose();
  };

  const tooltipItems: PreviewTooltipItem[] = [
    {
      key: 'zoom-out',
      title: t('chat.zoomOut'),
      description: t('chat.imagePreview.zoomOutDesc'),
    },
    {
      key: 'zoom-reset',
      title: t('chat.zoomReset'),
      description: t('chat.imagePreview.zoomResetDesc'),
    },
    {
      key: 'zoom-in',
      title: t('chat.zoomIn'),
      description: t('chat.imagePreview.zoomInDesc'),
    },
  ];
  if (showActualSizeToggle) {
    tooltipItems.push({
      key: 'actual-size',
      title: t('chat.imagePreview.actualSizeShort'),
      description: t('chat.imagePreview.actualSize'),
    });
  }
  if (headerActionItems?.length) {
    for (const action of headerActionItems) {
      tooltipItems.push({
        key: `action-${action.key}`,
        title: action.label,
        description: action.description,
      });
    }
  }
  tooltipItems.push({
    key: 'close',
    title: t('chat.imagePreview.close'),
    description: t('chat.imagePreview.closeDesc'),
  });
  const bindTooltip = (key: string) => makeTooltipBinding(tooltipPrefix, key);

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

    const inToolbar = Boolean(
      toolbarRef.current &&
        event.target instanceof Node &&
        toolbarRef.current.contains(event.target),
    );
    if (!inToolbar && !hasPrimaryMod && noAlt && snapshot.canPan) {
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

        <div
          ref={toolbarRef}
          role="toolbar"
          aria-label={t('chat.imagePreview.toolbarLabel')}
          {...FOCUSGROUP_TOOLBAR_ATTR}
          className="buddy-preview-toolbar flex shrink-0 items-center gap-1"
        >
          <div
            role="group"
            aria-label={t('chat.imagePreview.zoomControls')}
            className="inline-flex items-center gap-0.5 rounded-lg border border-line bg-surface-muted/65 p-0.5"
          >
            <ToolbarIconButton
              binding={bindTooltip('zoom-out')}
              ariaLabel={t('chat.zoomOut')}
              fallbackTitle={`${t('chat.zoomOut')} — ${t('chat.imagePreview.zoomOutDesc')}`}
              hasDescription
              disabled={atMinZoom}
              onClick={() => controllerRef.current?.zoomOut()}
            >
              <ZoomOut className="size-3.5" aria-hidden="true" />
            </ToolbarIconButton>
            <ToolbarIconButton
              binding={bindTooltip('zoom-reset')}
              ariaLabel={t('chat.imagePreview.zoomPercentReset', { percent })}
              fallbackTitle={`${t('chat.zoomReset')} — ${t('chat.imagePreview.zoomResetDesc')}`}
              hasDescription
              onClick={() => controllerRef.current?.reset()}
              className="min-w-[3.25rem] px-1.5 font-mono text-[11.5px] tabular-nums"
            >
              {percent}%
            </ToolbarIconButton>
            <ToolbarIconButton
              binding={bindTooltip('zoom-in')}
              ariaLabel={t('chat.zoomIn')}
              fallbackTitle={`${t('chat.zoomIn')} — ${t('chat.imagePreview.zoomInDesc')}`}
              hasDescription
              disabled={atMaxZoom}
              onClick={() => controllerRef.current?.zoomIn()}
            >
              <ZoomIn className="size-3.5" aria-hidden="true" />
            </ToolbarIconButton>
            {showActualSizeToggle ? (
              <>
                <span
                  role="separator"
                  aria-orientation="vertical"
                  className="mx-0.5 h-3.5 shrink-0 border-l border-line"
                />
                <ToolbarIconButton
                  binding={bindTooltip('actual-size')}
                  ariaLabel={t('chat.imagePreview.actualSizeShort')}
                  fallbackTitle={t('chat.imagePreview.actualSize')}
                  hasDescription
                  pressed={snapshot.isActualSize}
                  onClick={() => controllerRef.current?.toggleActualSize()}
                  className="px-2 font-mono text-[11px] font-medium"
                >
                  1:1
                </ToolbarIconButton>
              </>
            ) : null}
          </div>

          {headerActionItems?.length ? (
            <>
              <span
                role="separator"
                aria-orientation="vertical"
                className="mx-1 h-4 shrink-0 border-l border-line"
              />
              <div
                role="group"
                aria-label={t('chat.imagePreview.actionsLabel')}
                className="inline-flex items-center gap-0.5"
              >
                {headerActionItems.map((action) => (
                  <ToolbarIconButton
                    key={action.key}
                    binding={bindTooltip(`action-${action.key}`)}
                    ariaLabel={action.label}
                    fallbackTitle={`${action.label} — ${action.description}`}
                    hasDescription
                    disabled={action.disabled}
                    tone={action.tone}
                    onClick={action.onClick}
                  >
                    {action.icon}
                  </ToolbarIconButton>
                ))}
              </div>
            </>
          ) : null}

          <span
            role="separator"
            aria-orientation="vertical"
            className="mx-1 h-4 shrink-0 border-l border-line"
          />

          <ToolbarIconButton
            binding={bindTooltip('close')}
            autoFocus
            ariaLabel={t('chat.imagePreview.close')}
            fallbackTitle={`${t('chat.imagePreview.close')} — ${t('chat.imagePreview.closeDesc')}`}
            hasDescription
            onClick={requestClose}
            className="text-ink-tertiary"
          >
            <X className="size-4" aria-hidden="true" />
          </ToolbarIconButton>
        </div>
      </header>

      <ToolbarTooltipLayer prefix={tooltipPrefix} items={tooltipItems} />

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
