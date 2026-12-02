import { useEffect, useRef, type ReactNode } from 'react';
import { cn } from '@/shared/lib/cn';

/**
 * Native `<dialog>` modal shell for MCP setup, service management, and custom server creation.
 *
 * Uses `showModal()` for built-in top-layer rendering, inert background, focus containment,
 * `Esc` dismissal, and `closedby="any"` light-dismiss with a pointerdown/pointerup outside-box
 * fallback when `closedBy` is unsupported.
 */
export function McpModalDialog({
  open,
  labelledBy,
  onClose,
  maxWidthClass = 'w-[min(34rem,calc(100vw-2rem))]',
  children,
}: {
  open: boolean;
  labelledBy: string;
  onClose: () => void;
  maxWidthClass?: string;
  children: ReactNode;
}) {
  const dialogRef = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    if (open) {
      if (!dialog.open && typeof dialog.showModal === 'function') {
        dialog.showModal();
      }
    } else if (dialog.open) {
      dialog.close();
    }
  }, [open]);

  // Mandatory fallback for engines lacking native `closedby="any"`.
  useEffect(() => {
    if (!open) return undefined;
    const dialog = dialogRef.current;
    if (!dialog || typeof HTMLDialogElement === 'undefined') return undefined;
    if ('closedBy' in HTMLDialogElement.prototype) return undefined;

    const isOutside = (event: PointerEvent) => {
      const rect = dialog.getBoundingClientRect();
      return (
        event.clientX < rect.left ||
        event.clientX > rect.right ||
        event.clientY < rect.top ||
        event.clientY > rect.bottom
      );
    };

    let pressedOutside = false;
    const handlePointerDown = (event: PointerEvent) => {
      pressedOutside = isOutside(event);
    };
    const handlePointerUp = (event: PointerEvent) => {
      if (pressedOutside && isOutside(event) && dialog.open) {
        dialog.close();
      }
      pressedOutside = false;
    };

    dialog.addEventListener('pointerdown', handlePointerDown);
    dialog.addEventListener('pointerup', handlePointerUp);
    return () => {
      dialog.removeEventListener('pointerdown', handlePointerDown);
      dialog.removeEventListener('pointerup', handlePointerUp);
    };
  }, [open]);

  if (!open) return null;

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={labelledBy}
      {...({ closedby: 'any' } as Record<string, string>)}
      onClose={(event) => {
        event.currentTarget.returnValue = '';
        onClose();
      }}
      className={cn('mcp-modal-dialog', maxWidthClass)}
    >
      {children}
    </dialog>
  );
}
