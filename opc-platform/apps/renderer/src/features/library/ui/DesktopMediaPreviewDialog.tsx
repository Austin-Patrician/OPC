import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
} from 'react';
import { createPortal } from 'react-dom';
import {
  ChevronLeft,
  ChevronRight,
  Download,
  ExternalLink,
  FolderOpen,
  Image as ImageIcon,
  LoaderCircle,
  Pin,
  PinOff,
  RefreshCw,
  Trash2,
  Volume2,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { formatFileSize } from '@opc/shared/fileIcons';
import { mediaUrlCache } from '@/features/chat/lib/renderCache';
import { getPlatform, isMacLike } from '@/shared/lib/platform';
import {
  IMAGE_DEFAULT_MAX_ZOOM,
  IMAGE_KEYBOARD_PAN_STEP,
  IMAGE_MIN_ZOOM,
} from '@/shared/ui/imageZoom';
import {
  FOCUSGROUP_TOOLBAR_ATTR,
  makeTooltipBinding,
  ToolbarIconButton,
  ToolbarTooltipLayer,
  usePreviewToolbarInteractions,
  type PreviewTooltipItem,
} from '@/shared/ui/ToolbarTooltip';
import {
  ZoomableImageViewport,
  type ImageZoomController,
  type ImageZoomSnapshot,
} from '@/shared/ui/ZoomableImageViewport';
import {
  isLibraryTaskArtifact,
  type LibraryMediaEntry,
} from '../model/libraryEntries';

export interface DesktopMediaSourceOptions {
  enabled: boolean;
  cacheKey: string | null;
  kind?: 'image' | 'video' | 'audio';
  url?: string;
  taskId?: string;
  relPath?: string;
  messageId?: string;
  attachmentId?: string;
  conversationId?: string;
}

const INITIAL_ZOOM_SNAPSHOT: ImageZoomSnapshot = {
  scale: 1,
  minScale: IMAGE_MIN_ZOOM,
  maxScale: IMAGE_DEFAULT_MAX_ZOOM,
  actualSizeScale: 1,
  naturalWidth: 0,
  naturalHeight: 0,
  isActualSize: false,
  canPan: false,
};

function isDirectSafeMediaUrl(raw?: string): raw is string {
  if (!raw) return false;
  return /^(data:|blob:|opc-media:\/\/)/i.test(raw.trim());
}

function canRegisterSource(input: DesktopMediaSourceOptions): boolean {
  if (!input.cacheKey || !input.kind) return false;
  if (input.url) return true;
  if (input.messageId && input.attachmentId) return true;
  if (input.taskId && input.relPath) return true;
  return false;
}

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable) return true;
  const tag = target.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';
}

function isOutsideRect(x: number, y: number, rect: DOMRect): boolean {
  return x < rect.left || x > rect.right || y < rect.top || y > rect.bottom;
}

/**
 * Resolves `opc-media://` asset URLs via `window.opc.chatMedia.register` with bounded LRU caching,
 * direct safe URL passthrough (`data:`, `blob:`, `opc-media://`), and one-shot retry on load error.
 */
export function useDesktopMediaSource(input: DesktopMediaSourceOptions) {
  const {
    enabled,
    cacheKey,
    kind,
    url,
    taskId,
    relPath,
    messageId,
    attachmentId,
    conversationId,
  } = input;

  const directUrl = enabled && isDirectSafeMediaUrl(url) ? url.trim() : null;

  const [resolved, setResolved] = useState<{ key: string | null; src: string | null; failed: boolean }>(
    () => ({
      key: cacheKey,
      src: cacheKey && enabled && !directUrl ? (mediaUrlCache.get(cacheKey) ?? null) : null,
      failed: false,
    }),
  );
  const [retryState, setRetryState] = useState<{ key: string | null; count: number }>({
    key: null,
    count: 0,
  });
  const [directFailedKey, setDirectFailedKey] = useState<string | null>(null);

  const retryCount = retryState.key === cacheKey ? retryState.count : 0;
  const cachedHit =
    enabled && !directUrl && cacheKey && retryCount === 0
      ? (mediaUrlCache.get(cacheKey) ?? null)
      : null;

  useEffect(() => {
    if (
      !enabled ||
      directUrl ||
      !canRegisterSource({ enabled, cacheKey, kind, url, taskId, relPath, messageId, attachmentId, conversationId })
    ) {
      return undefined;
    }
    if (retryCount === 0 && cacheKey) {
      const existing = mediaUrlCache.get(cacheKey);
      if (existing) {
        return undefined;
      }
    }
    const bridge = typeof window !== 'undefined' ? window.opc?.chatMedia : undefined;
    if (!bridge || !kind || !cacheKey) {
      return undefined;
    }
    let alive = true;
    const payload = url
      ? { kind, url }
      : messageId && attachmentId
        ? {
            kind,
            messageId,
            attachmentId,
            ...(conversationId ? { conversationId } : {}),
          }
        : { kind, taskId: taskId!, relPath: relPath! };

    void bridge
      .register(payload)
      .then((res) => {
        if (!alive) return;
        if (res.ok && res.url) {
          mediaUrlCache.set(cacheKey, res.url);
          setResolved({ key: cacheKey, src: res.url, failed: false });
        } else {
          setResolved({ key: cacheKey, src: null, failed: true });
        }
      })
      .catch(() => {
        if (alive) setResolved({ key: cacheKey, src: null, failed: true });
      });

    return () => {
      alive = false;
    };
  }, [
    attachmentId,
    cacheKey,
    conversationId,
    directUrl,
    enabled,
    kind,
    messageId,
    relPath,
    retryCount,
    taskId,
    url,
  ]);

  const activeResolved =
    resolved.key === cacheKey ? resolved : { key: cacheKey, src: null, failed: false };
  const directFailed = Boolean(directUrl && directFailedKey && directFailedKey === cacheKey);
  const src = directUrl ? (directFailed ? null : directUrl) : (cachedHit ?? activeResolved.src);
  const bridgeMissing =
    enabled && !directUrl && !cachedHit && typeof window !== 'undefined' && !window.opc?.chatMedia;
  const unresolvable =
    enabled &&
    !directUrl &&
    !canRegisterSource({ enabled, cacheKey, kind, url, taskId, relPath, messageId, attachmentId, conversationId });
  const failed = Boolean(
    directUrl
      ? directFailed
      : cachedHit
        ? false
        : bridgeMissing || unresolvable || activeResolved.failed,
  );
  const loading = Boolean(enabled && !src && !failed);

  const handleMediaError = useCallback(() => {
    if (!cacheKey) return;
    if (directUrl) {
      setDirectFailedKey(cacheKey);
      return;
    }
    mediaUrlCache.delete(cacheKey);
    if (retryCount < 1) {
      setResolved({ key: cacheKey, src: null, failed: false });
      setRetryState({ key: cacheKey, count: retryCount + 1 });
      return;
    }
    setResolved({ key: cacheKey, src: null, failed: true });
  }, [cacheKey, directUrl, retryCount]);

  const retryLoad = useCallback(() => {
    if (!cacheKey) return;
    if (directUrl) {
      setDirectFailedKey(null);
      return;
    }
    mediaUrlCache.delete(cacheKey);
    setResolved({ key: cacheKey, src: null, failed: false });
    setRetryState((prev) => ({
      key: cacheKey,
      count: (prev.key === cacheKey ? prev.count : 0) + 1,
    }));
  }, [cacheKey, directUrl]);

  return { src, loading, failed, handleMediaError, retryLoad };
}

export interface DesktopMediaPreviewDialogProps {
  item: LibraryMediaEntry | null;
  items?: readonly LibraryMediaEntry[];
  pinned: boolean;
  onSelectItem?: (next: LibraryMediaEntry) => void;
  onTogglePin: () => void;
  onSaveAs: (item: LibraryMediaEntry, resolvedSrc?: string | null) => void;
  onOpenExternal?: (item: LibraryMediaEntry) => void;
  onReveal: (item: LibraryMediaEntry) => void;
  onDelete?: (item: LibraryMediaEntry) => void;
  onClose: () => void;
}

export function DesktopMediaPreviewDialog({
  item,
  items,
  pinned,
  onSelectItem,
  onTogglePin,
  onSaveAs,
  onOpenExternal,
  onReveal,
  onDelete,
  onClose,
}: DesktopMediaPreviewDialogProps) {
  const { t } = useTranslation();
  const dialogRef = useRef<HTMLDialogElement>(null);
  const toolbarRef = useRef<HTMLDivElement>(null);
  const controllerRef = useRef<ImageZoomController | null>(null);
  const pressedOutsideRef = useRef(false);
  const closingInternallyRef = useRef(false);
  const titleId = useId();
  const tooltipPrefix = useId();
  const [zoomState, setZoomState] = useState<{ key: string | null; snapshot: ImageZoomSnapshot }>(
    () => ({
      key: item?.key ?? null,
      snapshot: INITIAL_ZOOM_SNAPSHOT,
    }),
  );

  const macLike = useMemo(() => isMacLike(getPlatform()), []);
  const nativeClosedBy = useMemo(
    () => typeof HTMLDialogElement !== 'undefined' && 'closedBy' in HTMLDialogElement.prototype,
    [],
  );

  const { src, failed, handleMediaError, retryLoad } = useDesktopMediaSource({
    enabled: Boolean(item),
    cacheKey: item?.cacheKey ?? null,
    kind: item?.kind,
    url: item?.url,
    taskId: item?.taskId,
    relPath: item?.relPath,
    messageId: item?.messageId,
    attachmentId: item?.attachmentId,
    conversationId: item?.conversationId,
  });

  const hasItem = Boolean(item);
  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return undefined;
    if (hasItem) {
      if (!dialog.open) {
        closingInternallyRef.current = false;
        dialog.showModal();
      }
    } else if (dialog.open) {
      closingInternallyRef.current = true;
      dialog.close();
      dialog.returnValue = '';
    }
    return () => {
      if (dialog.open) {
        closingInternallyRef.current = true;
        dialog.close();
      }
    };
  }, [hasItem]);

  const itemKey = item?.key ?? null;
  usePreviewToolbarInteractions(
    dialogRef,
    toolbarRef,
    `${itemKey ?? 'closed'}:${Boolean(src)}:${Boolean(failed)}:${Boolean(onDelete)}:${Boolean(onOpenExternal)}`,
  );

  const handleZoomState = useCallback(
    (next: ImageZoomSnapshot) => {
      setZoomState({ key: itemKey, snapshot: next });
    },
    [itemKey],
  );

  if (!item) return null;

  const activeSnapshot =
    zoomState.key === item.key ? zoomState.snapshot : INITIAL_ZOOM_SNAPSHOT;
  const isImageReady = Boolean(item.kind === 'image' && src && !failed);
  const percent = Math.round(activeSnapshot.scale * 100);
  const atMinZoom = activeSnapshot.scale <= activeSnapshot.minScale + 0.001;
  const atMaxZoom = activeSnapshot.scale >= activeSnapshot.maxScale - 0.001;
  const showActualSizeToggle = activeSnapshot.actualSizeScale > 1.05;

  const galleryIndex = items?.length ? items.findIndex((entry) => entry.key === item.key) : -1;
  const totalItems = galleryIndex >= 0 ? items!.length : 0;
  const prevItem = galleryIndex > 0 ? items![galleryIndex - 1]! : null;
  const nextItem = galleryIndex >= 0 && galleryIndex < totalItems - 1 ? items![galleryIndex + 1]! : null;
  const showGalleryNav = Boolean(totalItems > 1 && onSelectItem);

  const canSaveAs = Boolean(item.previewSource || src);
  const canOpenExternal = Boolean(item.previewSource && onOpenExternal);
  const canReveal = Boolean((item.taskId && item.relPath) || item.localPath);

  const requestUserClose = () => {
    const dialog = dialogRef.current;
    if (dialog?.open) {
      closingInternallyRef.current = false;
      dialog.close();
      return;
    }
    onClose();
  };

  const handleKeyDown = (event: ReactKeyboardEvent<HTMLDialogElement>) => {
    if (event.nativeEvent.isComposing || isEditableTarget(event.target)) return;

    const hasPrimaryMod = event.ctrlKey || event.metaKey;
    const noAlt = !event.altKey;
    const controller = isImageReady ? controllerRef.current : null;

    if (controller && noAlt && (event.key === '+' || event.key === '=')) {
      event.preventDefault();
      event.stopPropagation();
      controller.zoomIn();
      return;
    }

    if (controller && noAlt && (event.key === '-' || event.key === '_')) {
      event.preventDefault();
      event.stopPropagation();
      controller.zoomOut();
      return;
    }

    if (controller && noAlt && event.key === '0') {
      event.preventDefault();
      event.stopPropagation();
      controller.reset();
      return;
    }

    if (
      controller &&
      !hasPrimaryMod &&
      noAlt &&
      !event.shiftKey &&
      event.key === '1' &&
      showActualSizeToggle
    ) {
      event.preventDefault();
      event.stopPropagation();
      controller.toggleActualSize();
      return;
    }

    if (controller && !hasPrimaryMod && noAlt && activeSnapshot.canPan) {
      if (event.key === 'ArrowUp') {
        event.preventDefault();
        event.stopPropagation();
        controller.panBy(0, IMAGE_KEYBOARD_PAN_STEP);
        return;
      }
      if (event.key === 'ArrowDown') {
        event.preventDefault();
        event.stopPropagation();
        controller.panBy(0, -IMAGE_KEYBOARD_PAN_STEP);
        return;
      }
      if (event.key === 'ArrowLeft') {
        event.preventDefault();
        event.stopPropagation();
        controller.panBy(IMAGE_KEYBOARD_PAN_STEP, 0);
        return;
      }
      if (event.key === 'ArrowRight') {
        event.preventDefault();
        event.stopPropagation();
        controller.panBy(-IMAGE_KEYBOARD_PAN_STEP, 0);
        return;
      }
    }

    const inToolbar = Boolean(
      toolbarRef.current &&
        event.target instanceof Node &&
        toolbarRef.current.contains(event.target),
    );
    if (
      !inToolbar &&
      !hasPrimaryMod &&
      noAlt &&
      !event.shiftKey &&
      onSelectItem &&
      !(event.target instanceof HTMLMediaElement)
    ) {
      if (event.key === 'ArrowLeft' && prevItem) {
        event.preventDefault();
        event.stopPropagation();
        onSelectItem(prevItem);
      } else if (event.key === 'ArrowRight' && nextItem) {
        event.preventDefault();
        event.stopPropagation();
        onSelectItem(nextItem);
      }
    }
  };

  const isArtifact = isLibraryTaskArtifact(item);
  const deleteLabel = isArtifact
    ? t('library.actions.moveToTrash')
    : t('library.actions.removeFromLibrary');
  const deleteDescription = isArtifact
    ? t('library.actionDescriptions.moveToTrash')
    : t('library.actionDescriptions.removeFromLibrary');

  const tooltipItems: PreviewTooltipItem[] = [];
  if (isImageReady) {
    tooltipItems.push(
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
    );
    if (showActualSizeToggle) {
      tooltipItems.push({
        key: 'actual-size',
        title: t('chat.imagePreview.actualSizeShort'),
        description: t('chat.imagePreview.actualSize'),
      });
    }
  }
  tooltipItems.push({
    key: 'pin',
    title: pinned ? t('library.actions.unpin') : t('library.actions.pin'),
    description: pinned
      ? t('library.actionDescriptions.unpin')
      : t('library.actionDescriptions.pin'),
  });
  if (canSaveAs) {
    tooltipItems.push({
      key: 'save-as',
      title: t('library.actions.saveAs'),
      description: t('library.actionDescriptions.saveAs'),
    });
  }
  if (canOpenExternal) {
    tooltipItems.push({
      key: 'open-external',
      title: t('library.actions.openExternal'),
      description: t('library.actionDescriptions.openExternal'),
    });
  }
  if (canReveal) {
    tooltipItems.push({
      key: 'reveal-folder',
      title: t('library.actions.revealInFolder'),
      description: t('library.actionDescriptions.revealInFolder'),
    });
  }
  if (onDelete) {
    tooltipItems.push({
      key: 'delete',
      title: deleteLabel,
      description: deleteDescription,
    });
  }
  tooltipItems.push(
    {
      key: 'reload',
      title: t('library.actions.reload'),
      description: t('library.actionDescriptions.reload'),
    },
    {
      key: 'close',
      title: t('library.media.closePreview'),
      description: t('library.actionDescriptions.closePreview'),
    },
  );
  const bindTooltip = (key: string) => makeTooltipBinding(tooltipPrefix, key);

  const dialogElement = (
    <dialog
      ref={dialogRef}
      data-testid="desktop-media-preview-dialog"
      aria-labelledby={titleId}
      {...({ closedby: 'any' } as Record<string, string>)}
      onClose={() => {
        if (dialogRef.current) dialogRef.current.returnValue = '';
        if (closingInternallyRef.current) {
          closingInternallyRef.current = false;
          return;
        }
        onClose();
      }}
      onKeyDown={handleKeyDown}
      onPointerDown={(e) => {
        if (nativeClosedBy || !dialogRef.current) return;
        pressedOutsideRef.current = isOutsideRect(
          e.clientX,
          e.clientY,
          dialogRef.current.getBoundingClientRect(),
        );
      }}
      onPointerUp={(e) => {
        if (nativeClosedBy || !dialogRef.current) return;
        if (
          pressedOutsideRef.current &&
          isOutsideRect(e.clientX, e.clientY, dialogRef.current.getBoundingClientRect())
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
            title={item.title}
            className="m-0 min-w-0 truncate text-[13.5px] font-semibold text-ink"
          >
            {item.title}
          </h1>
          {isImageReady && activeSnapshot.naturalWidth > 0 && activeSnapshot.naturalHeight > 0 ? (
            <span className="hidden shrink-0 rounded bg-surface-muted px-1.5 py-0.5 font-mono text-[11px] tabular-nums text-ink-tertiary sm:inline-block">
              {activeSnapshot.naturalWidth} × {activeSnapshot.naturalHeight}
            </span>
          ) : null}
          {totalItems > 1 ? (
            <span className="shrink-0 rounded-full bg-surface-muted px-2 py-0.5 font-mono text-[11px] tabular-nums text-ink-secondary">
              {t('library.media.counter', { current: galleryIndex + 1, total: totalItems })}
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
          {isImageReady ? (
            <>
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
                      pressed={activeSnapshot.isActualSize}
                      onClick={() => controllerRef.current?.toggleActualSize()}
                      className="px-2 font-mono text-[11px] font-medium"
                    >
                      1:1
                    </ToolbarIconButton>
                  </>
                ) : null}
              </div>
              <span
                role="separator"
                aria-orientation="vertical"
                className="mx-1 h-4 shrink-0 border-l border-line"
              />
            </>
          ) : null}

          <div
            role="group"
            aria-label={t('chat.imagePreview.actionsLabel')}
            className="inline-flex items-center gap-0.5"
          >
            <ToolbarIconButton
              binding={bindTooltip('pin')}
              ariaLabel={t('library.actions.pin')}
              fallbackTitle={
                pinned
                  ? `${t('library.actions.unpin')} — ${t('library.actionDescriptions.unpin')}`
                  : `${t('library.actions.pin')} — ${t('library.actionDescriptions.pin')}`
              }
              hasDescription
              pressed={pinned}
              onClick={onTogglePin}
            >
              {pinned ? (
                <PinOff className="size-4" aria-hidden="true" />
              ) : (
                <Pin className="size-4" aria-hidden="true" />
              )}
            </ToolbarIconButton>

            {canSaveAs ? (
              <ToolbarIconButton
                binding={bindTooltip('save-as')}
                ariaLabel={t('library.actions.saveAs')}
                fallbackTitle={`${t('library.actions.saveAs')} — ${t('library.actionDescriptions.saveAs')}`}
                hasDescription
                onClick={() => onSaveAs(item, src)}
              >
                <Download className="size-4" aria-hidden="true" />
              </ToolbarIconButton>
            ) : null}

            {canOpenExternal ? (
              <ToolbarIconButton
                binding={bindTooltip('open-external')}
                ariaLabel={t('library.actions.openExternal')}
                fallbackTitle={`${t('library.actions.openExternal')} — ${t('library.actionDescriptions.openExternal')}`}
                hasDescription
                onClick={() => onOpenExternal?.(item)}
              >
                <ExternalLink className="size-4" aria-hidden="true" />
              </ToolbarIconButton>
            ) : null}

            {canReveal ? (
              <ToolbarIconButton
                binding={bindTooltip('reveal-folder')}
                ariaLabel={t('library.actions.revealInFolder')}
                fallbackTitle={`${t('library.actions.revealInFolder')} — ${t('library.actionDescriptions.revealInFolder')}`}
                hasDescription
                onClick={() => onReveal(item)}
              >
                <FolderOpen className="size-4" aria-hidden="true" />
              </ToolbarIconButton>
            ) : null}

            {onDelete ? (
              <ToolbarIconButton
                binding={bindTooltip('delete')}
                ariaLabel={deleteLabel}
                fallbackTitle={`${deleteLabel} — ${deleteDescription}`}
                hasDescription
                tone="danger"
                onClick={() => onDelete(item)}
              >
                <Trash2 className="size-4" aria-hidden="true" />
              </ToolbarIconButton>
            ) : null}

            <ToolbarIconButton
              binding={bindTooltip('reload')}
              ariaLabel={t('library.actions.reload')}
              fallbackTitle={`${t('library.actions.reload')} — ${t('library.actionDescriptions.reload')}`}
              hasDescription
              onClick={retryLoad}
              className="text-ink-tertiary"
            >
              <RefreshCw className="size-3.5" aria-hidden="true" />
            </ToolbarIconButton>
          </div>

          <span
            role="separator"
            aria-orientation="vertical"
            className="mx-1 h-4 shrink-0 border-l border-line"
          />

          <ToolbarIconButton
            binding={bindTooltip('close')}
            autoFocus
            ariaLabel={t('library.media.closePreview')}
            fallbackTitle={`${t('library.media.closePreview')} — ${t('library.actionDescriptions.closePreview')}`}
            hasDescription
            onClick={requestUserClose}
            className="text-ink-tertiary"
          >
            <X className="size-4" aria-hidden="true" />
          </ToolbarIconButton>
        </div>
      </header>

      <ToolbarTooltipLayer prefix={tooltipPrefix} items={tooltipItems} />

      <div className="relative min-h-0 flex-1 overflow-hidden">
        {failed ? (
          <div className="flex size-full items-center justify-center bg-panel p-6">
            <div className="flex max-w-sm flex-col items-center gap-3 rounded-2xl border border-line bg-surface p-6 text-center shadow-card">
              <ImageIcon size={26} className="text-ink-tertiary" />
              <p className="text-sm text-ink-secondary">{t('library.media.loadFailed')}</p>
              <button
                type="button"
                onClick={retryLoad}
                className="inline-flex items-center gap-1.5 rounded-lg bg-primary-btn px-4 py-2 text-xs font-semibold text-primary-btn-text transition hover:bg-primary-btn-hover"
              >
                <RefreshCw size={13} />
                {t('library.actions.reload')}
              </button>
            </div>
          </div>
        ) : !src ? (
          <div className="flex size-full items-center justify-center bg-panel p-6">
            <div className="flex items-center gap-2 text-sm text-ink-tertiary">
              <LoaderCircle size={18} className="animate-spin" />
              <span>{t('library.media.loading')}</span>
            </div>
          </div>
        ) : item.kind === 'image' ? (
          <ZoomableImageViewport
            src={src}
            alt={item.title}
            surface="dark"
            resetKey={item.key}
            controllerRef={controllerRef}
            onStateChange={handleZoomState}
            onError={handleMediaError}
          />
        ) : item.kind === 'video' ? (
          <div className="flex size-full items-center justify-center bg-neutral-950/90 p-6">
            <video
              key={src}
              src={src}
              controls
              playsInline
              onError={handleMediaError}
              className="max-h-full max-w-full rounded-xl bg-black shadow-card"
            />
          </div>
        ) : (
          <div className="flex size-full items-center justify-center bg-panel p-6">
            <div className="w-full max-w-md rounded-2xl border border-line bg-surface p-6 text-center shadow-card">
              <div className="mx-auto flex size-16 items-center justify-center rounded-full bg-surface-muted text-ink">
                <Volume2 size={28} />
              </div>
              <div className="mt-4 truncate text-base font-semibold text-ink">{item.title}</div>
              {item.subtitle ? (
                <div className="mt-1 truncate text-xs text-ink-tertiary">{item.subtitle}</div>
              ) : null}
              <audio
                key={src}
                controls
                src={src}
                onError={handleMediaError}
                className="mt-5 w-full"
              />
            </div>
          </div>
        )}

        {showGalleryNav ? (
          <>
            <button
              type="button"
              disabled={!prevItem}
              aria-label={t('library.media.prev')}
              title={t('library.media.prev')}
              onClick={() => {
                if (prevItem) onSelectItem?.(prevItem);
              }}
              className="absolute top-1/2 left-3 z-10 inline-flex size-10 -translate-y-1/2 items-center justify-center rounded-full border border-white/15 bg-black/50 text-white backdrop-blur-xs transition hover:bg-black/70 disabled:pointer-events-none disabled:opacity-25"
            >
              <ChevronLeft size={20} />
            </button>
            <button
              type="button"
              disabled={!nextItem}
              aria-label={t('library.media.next')}
              title={t('library.media.next')}
              onClick={() => {
                if (nextItem) onSelectItem?.(nextItem);
              }}
              className="absolute top-1/2 right-3 z-10 inline-flex size-10 -translate-y-1/2 items-center justify-center rounded-full border border-white/15 bg-black/50 text-white backdrop-blur-xs transition hover:bg-black/70 disabled:pointer-events-none disabled:opacity-25"
            >
              <ChevronRight size={20} />
            </button>
          </>
        ) : null}
      </div>

      <footer className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-t border-line bg-surface px-4 py-1.5 text-[11px] text-ink-tertiary">
        <div className="flex min-w-0 items-center gap-2 truncate">
          <span className="truncate">
            {item.subtitle}
            {item.sizeBytes ? ` · ${formatFileSize(item.sizeBytes)}` : ''}
          </span>
        </div>
        {isImageReady ? (
          <span className="shrink-0">
            {macLike ? t('chat.imagePreview.hintMac') : t('chat.imagePreview.hint')}
          </span>
        ) : showGalleryNav ? (
          <span className="shrink-0">{t('library.media.zoomHintFallback')}</span>
        ) : null}
      </footer>
    </dialog>
  );

  if (typeof document === 'undefined') {
    return dialogElement;
  }

  return createPortal(dialogElement, document.body);
}
