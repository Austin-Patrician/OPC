import { useEffect, useId, useRef } from 'react';
import { createPortal } from 'react-dom';
import { LoaderCircle, Trash2 } from 'lucide-react';
import { useTranslation } from 'react-i18next';

export interface LibraryDeleteConfirmPayload {
  /** Number of selected entries total. */
  total: number;
  /** Number of Buddy-managed task workspace artifacts (moved to OS Trash). */
  artifactCount: number;
  /** Number of chat attachments / external URL entries (hidden from Library only). */
  referenceCount: number;
  /** Display name when deleting a single item. */
  singleName?: string;
  /** Whether a single item is media vs document file. */
  singleKind?: 'file' | 'media';
}

interface LibraryDeleteConfirmDialogProps {
  payload: LibraryDeleteConfirmPayload | null;
  deleting: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}

function isOutsideDialogRect(event: PointerEvent, dialog: HTMLDialogElement): boolean {
  const rect = dialog.getBoundingClientRect();
  return (
    event.clientX < rect.left ||
    event.clientX > rect.right ||
    event.clientY < rect.top ||
    event.clientY > rect.bottom
  );
}

/**
 * Native modal `<dialog>` confirming Library deletions.
 * Follows modern-web-guidance `dialog` semantics: no redundant ARIA modal roles,
 * `autoFocus` on the safe Cancel action, `closedby="any"` with pointer-rect
 * fallback, and clean `returnValue` reset on close.
 */
export function LibraryDeleteConfirmDialog({
  payload,
  deleting,
  onConfirm,
  onCancel,
}: LibraryDeleteConfirmDialogProps) {
  const { t } = useTranslation();
  const dialogRef = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const descId = useId();
  const deletingRef = useRef(deleting);
  deletingRef.current = deleting;

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (payload) {
      if (!dialog.open && typeof dialog.showModal === 'function') {
        dialog.showModal();
      }
    } else if (dialog.open) {
      dialog.close();
    }
  }, [payload]);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog || !payload) return undefined;

    const handleCancel = (event: Event) => {
      if (deletingRef.current) {
        event.preventDefault();
      }
    };

    const handleClose = () => {
      dialog.returnValue = '';
      if (!deletingRef.current) {
        onCancel();
      }
    };

    dialog.addEventListener('cancel', handleCancel);
    dialog.addEventListener('close', handleClose);

    // Progressive enhancement fallback for light-dismiss when `closedBy` is unsupported.
    let cleanupLightDismiss: (() => void) | undefined;
    if (typeof HTMLDialogElement !== 'undefined' && !('closedBy' in HTMLDialogElement.prototype)) {
      let pressedOutside = false;
      const onPointerDown = (event: PointerEvent) => {
        pressedOutside = isOutsideDialogRect(event, dialog);
      };
      const onPointerUp = (event: PointerEvent) => {
        if (pressedOutside && !deletingRef.current && isOutsideDialogRect(event, dialog)) {
          dialog.close();
        }
        pressedOutside = false;
      };
      dialog.addEventListener('pointerdown', onPointerDown);
      dialog.addEventListener('pointerup', onPointerUp);
      cleanupLightDismiss = () => {
        dialog.removeEventListener('pointerdown', onPointerDown);
        dialog.removeEventListener('pointerup', onPointerUp);
      };
    }

    return () => {
      dialog.removeEventListener('cancel', handleCancel);
      dialog.removeEventListener('close', handleClose);
      cleanupLightDismiss?.();
    };
  }, [onCancel, payload]);

  if (!payload) return null;

  const isSingle = payload.total === 1;
  const isArtifactOnly = payload.artifactCount > 0 && payload.referenceCount === 0;
  const isReferenceOnly = payload.artifactCount === 0 && payload.referenceCount > 0;

  let title: string;
  let description: string;
  let confirmLabel: string;

  if (isSingle && isArtifactOnly) {
    title =
      payload.singleKind === 'media'
        ? t('library.deleteConfirm.singleMediaTrashTitle')
        : t('library.deleteConfirm.singleFileTrashTitle');
    description = t('library.deleteConfirm.singleTrashDesc', {
      name: payload.singleName ?? '',
    });
    confirmLabel = t('library.actions.moveToTrash');
  } else if (isSingle && isReferenceOnly) {
    title = t('library.deleteConfirm.singleRemoveTitle');
    description = t('library.deleteConfirm.singleRemoveDesc', {
      name: payload.singleName ?? '',
    });
    confirmLabel = t('library.actions.removeFromLibrary');
  } else if (isArtifactOnly) {
    title = t('library.deleteConfirm.batchTrashTitle', { count: payload.total });
    description = t('library.deleteConfirm.batchTrashDesc', { count: payload.total });
    confirmLabel = t('library.actions.moveToTrashCount', { count: payload.total });
  } else if (isReferenceOnly) {
    title = t('library.deleteConfirm.batchRemoveTitle', { count: payload.total });
    description = t('library.deleteConfirm.batchRemoveDesc', { count: payload.total });
    confirmLabel = t('library.actions.removeFromLibraryCount', { count: payload.total });
  } else {
    title = t('library.deleteConfirm.batchMixedTitle', { count: payload.total });
    description = t('library.deleteConfirm.batchMixedDesc', {
      artifacts: payload.artifactCount,
      references: payload.referenceCount,
    });
    confirmLabel = t('library.actions.confirmDeleteCount', { count: payload.total });
  }

  const dialogProps = {
    closedby: deleting ? 'none' : 'any',
  } as Record<string, string>;

  const dialogNode = (
    <dialog
      ref={dialogRef}
      {...dialogProps}
      aria-labelledby={titleId}
      aria-describedby={descId}
      data-testid="library-delete-confirm-dialog"
      className="m-auto w-[min(92vw,420px)] rounded-2xl border border-line bg-surface p-6 text-ink shadow-popover backdrop:bg-black/45 backdrop:backdrop-blur-[2px]"
    >
      <div className="flex items-start gap-3.5">
        <span
          aria-hidden="true"
          className="inline-flex size-10 shrink-0 items-center justify-center rounded-full bg-danger/10 text-danger"
        >
          <Trash2 size={18} strokeWidth={1.9} />
        </span>
        <div className="min-w-0 flex-1">
          <h1 id={titleId} className="text-[15.5px] font-semibold leading-snug text-ink">
            {title}
          </h1>
          <p id={descId} className="mt-2 text-[13px] leading-relaxed text-ink-secondary">
            {description}
          </p>
        </div>
      </div>

      <div className="mt-6 flex items-center justify-end gap-2.5">
        <button
          type="button"
          autoFocus
          disabled={deleting}
          onClick={onCancel}
          className="inline-flex h-9 items-center justify-center rounded-xl border border-line bg-surface px-4 text-[13px] font-medium text-ink transition hover:bg-surface-hover disabled:cursor-not-allowed disabled:opacity-50"
        >
          {t('common.cancel')}
        </button>
        <button
          type="button"
          disabled={deleting}
          onClick={onConfirm}
          className="inline-flex h-9 items-center justify-center gap-1.5 rounded-xl bg-danger px-4 text-[13px] font-semibold text-white transition hover:brightness-95 disabled:cursor-not-allowed disabled:opacity-60"
        >
          {deleting ? <LoaderCircle size={14} className="animate-spin" aria-hidden="true" /> : null}
          <span>{confirmLabel}</span>
        </button>
      </div>
    </dialog>
  );

  if (typeof document === 'undefined') {
    return dialogNode;
  }

  return createPortal(dialogNode, document.body);
}
