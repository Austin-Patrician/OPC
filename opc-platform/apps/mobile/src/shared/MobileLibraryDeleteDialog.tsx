import { useEffect, useId, useRef } from 'react';
import { createPortal } from 'react-dom';
import { Loader2, Trash2 } from 'lucide-react';
import { useMobileI18n } from './mobileI18n';

export interface MobileLibraryDeleteConfirmPayload {
  total: number;
  artifactCount: number;
  referenceCount: number;
  singleName?: string;
  singleKind?: 'file' | 'media';
}

interface MobileLibraryDeleteDialogProps {
  payload: MobileLibraryDeleteConfirmPayload | null;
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
 * Native modal `<dialog>` confirming Library deletions on Mobile.
 * Uses `showModal()`, `autoFocus` on the safe Cancel action, `closedby="any"`
 * with pointer-rect fallback, and resets `returnValue` cleanly on close.
 */
export function MobileLibraryDeleteDialog({
  payload,
  deleting,
  onConfirm,
  onCancel,
}: MobileLibraryDeleteDialogProps) {
  const { t } = useMobileI18n();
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
        ? t('将此媒体移到回收站？', 'Move this media item to Trash?')
        : t('将此文件移到回收站？', 'Move this file to Trash?');
    description = t(
      `「${payload.singleName ?? ''}」将移入电脑系统回收站，可随时在回收站还原；聊天记录中的文字会保留，但该文件将无法再预览。`,
      `"${payload.singleName ?? ''}" will be moved to your desktop system Trash and can be restored from there. Chat text stays intact, though this file will no longer preview.`,
    );
    confirmLabel = t('移到回收站', 'Move to Trash');
  } else if (isSingle && isReferenceOnly) {
    title = t('从产出库移除？', 'Remove from Library?');
    description = t(
      `仅将「${payload.singleName ?? ''}」从手机端产出库隐藏，不会删除电脑上的原文件，也不影响聊天记录。`,
      `"${payload.singleName ?? ''}" will be hidden from mobile Library only. Original files on your computer and chat history are not affected.`,
    );
    confirmLabel = t('从产出库移除', 'Remove from Library');
  } else if (isArtifactOnly) {
    title = t(
      `将已选 ${payload.total} 项移到回收站？`,
      `Move ${payload.total} selected items to Trash?`,
    );
    description = t(
      '所选任务产物将移入电脑系统回收站，可随时在回收站还原；聊天记录中的文字会保留。',
      'Selected task deliverables will be moved to your desktop system Trash and can be restored from there. Chat text stays intact.',
    );
    confirmLabel = t(`移到回收站（${payload.total}）`, `Move to Trash (${payload.total})`);
  } else if (isReferenceOnly) {
    title = t(
      `从产出库移除已选 ${payload.total} 项？`,
      `Remove ${payload.total} selected items from Library?`,
    );
    description = t(
      '仅将所选条目从手机端产出库隐藏，不会删除电脑上的原文件，也不影响聊天记录。',
      'Selected items will only be hidden from mobile Library. Original files on your computer and chat history are not affected.',
    );
    confirmLabel = t(`从产出库移除（${payload.total}）`, `Remove (${payload.total})`);
  } else {
    title = t(`清理已选 ${payload.total} 项？`, `Delete or remove ${payload.total} selected items?`);
    description = t(
      `其中 ${payload.artifactCount} 项任务产物将移入电脑系统回收站；另外 ${payload.referenceCount} 项对话附件或外部媒体仅从手机端产出库隐藏，不会删除电脑上的原文件。`,
      `${payload.artifactCount} task deliverable(s) will be moved to desktop Trash, and ${payload.referenceCount} chat attachment(s) or external media link(s) will only be hidden from mobile Library without touching original files.`,
    );
    confirmLabel = t(`确认清理（${payload.total}）`, `Delete / Remove (${payload.total})`);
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
      data-testid="mobile-library-delete-confirm-dialog"
      className="m-auto w-[min(92vw,390px)] rounded-[24px] border border-[var(--m-border)] bg-[var(--m-surface)] p-5 text-[var(--m-ink)] shadow-[var(--m-shadow-popover)] backdrop:bg-black/50 backdrop:backdrop-blur-[2px]"
    >
      <div className="flex items-start gap-3">
        <span
          aria-hidden="true"
          className="inline-flex size-10 shrink-0 items-center justify-center rounded-full bg-red-500/12 text-[var(--m-danger)]"
        >
          <Trash2 size={18} strokeWidth={1.9} />
        </span>
        <div className="min-w-0 flex-1">
          <h1 id={titleId} className="text-[15.5px] font-semibold leading-snug text-[var(--m-ink)]">
            {title}
          </h1>
          <p id={descId} className="mt-1.5 text-[13px] leading-relaxed text-[var(--m-ink-secondary)]">
            {description}
          </p>
        </div>
      </div>

      <div className="mt-5 flex items-center justify-end gap-2.5">
        <button
          type="button"
          autoFocus
          disabled={deleting}
          onClick={onCancel}
          className="inline-flex h-10 items-center justify-center rounded-2xl border border-[var(--m-border)] bg-[var(--m-surface)] px-4 text-[13.5px] font-medium text-[var(--m-ink)] transition active:bg-[var(--m-surface-hover)] disabled:cursor-not-allowed disabled:opacity-50"
        >
          {t('取消', 'Cancel')}
        </button>
        <button
          type="button"
          disabled={deleting}
          onClick={onConfirm}
          className="inline-flex h-10 items-center justify-center gap-1.5 rounded-2xl bg-[var(--m-danger)] px-4 text-[13.5px] font-semibold text-white transition active:brightness-95 disabled:cursor-not-allowed disabled:opacity-60"
        >
          {deleting ? <Loader2 size={14} className="animate-spin" aria-hidden="true" /> : null}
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
