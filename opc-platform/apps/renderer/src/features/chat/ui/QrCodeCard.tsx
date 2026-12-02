import { memo, useEffect, useId, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Check,
  Copy,
  ExternalLink,
  Maximize2,
  QrCode,
  ShieldCheck,
  X,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { QrCodeChatBlock } from '@opc/shared/domain';
import { cn } from '@/shared/lib/cn';
import { useCopyFeedback } from '@/shared/ui/ChatEntityChips';
import { buildQrSvgModel, validateQrCodeBlock, type QrSvgModel } from '../lib/qrCodeBlock';

function QrSvg({ model, className }: { model: QrSvgModel; className?: string }) {
  return (
    <svg
      viewBox={`0 0 ${model.viewBoxSize} ${model.viewBoxSize}`}
      shapeRendering="crispEdges"
      role="img"
      aria-hidden="true"
      className={cn('block select-none', className)}
    >
      <rect width={model.viewBoxSize} height={model.viewBoxSize} fill="#FFFFFF" />
      <path d={model.path} fill="#111827" />
    </svg>
  );
}

function isPointerOutside(clientX: number, clientY: number, el: HTMLDialogElement): boolean {
  const rect = el.getBoundingClientRect();
  return (
    clientX < rect.left ||
    clientX > rect.right ||
    clientY < rect.top ||
    clientY > rect.bottom
  );
}

/**
 * Local-only QR code card for payment links, pending orders, and scan-to-open URLs.
 *
 * Security & usability guarantees:
 * - Generated 100% locally as inline SVG (never sends order/payment URLs to third-party APIs).
 * - Always renders black modules on a white card with a 4-module quiet zone, even in dark mode.
 * - Displays the verified target domain/scheme alongside the QR code so users can check it before scanning.
 */
export const QrCodeCard = memo(function QrCodeCard({ block }: { block: QrCodeChatBlock }) {
  const { t } = useTranslation();
  const [zoomOpen, setZoomOpen] = useState(false);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const pressedOutsideRef = useRef(false);
  const dialogTitleId = useId();

  const parsed = useMemo(() => validateQrCodeBlock(block), [block]);
  const svgModel = useMemo(
    () => (parsed ? buildQrSvgModel(parsed.value, 4) : null),
    [parsed],
  );

  const { state: copyState, announcement, triggerCopy } = useCopyFeedback(
    t('chat.entity.copied'),
    t('chat.entity.copyFailed'),
  );

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (zoomOpen) {
      if (!dialog.open) dialog.showModal();
    } else if (dialog.open) {
      dialog.close();
    }
  }, [zoomOpen]);

  if (!parsed || !svgModel) {
    return null;
  }

  const title = parsed.title || (parsed.amount || parsed.scheme === 'weixin' || parsed.scheme === 'alipays' ? t('chat.qr.defaultPayTitle') : t('chat.qr.defaultTitle'));
  const note = parsed.note || (parsed.amount || parsed.scheme === 'weixin' || parsed.scheme === 'alipays' ? t('chat.qr.defaultPayHint') : t('chat.qr.defaultHint'));
  const verifiedTarget = parsed.host ?? (parsed.scheme ? `${parsed.scheme}://` : null);
  const browserHref = parsed.openUrl ?? (parsed.isOpenableHttpUrl ? parsed.value : undefined);

  const openInBrowser = () => {
    if (!browserHref) return;
    if (window.opc?.app?.openExternal) {
      void window.opc.app.openExternal(browserHref);
      return;
    }
    window.open(browserHref, '_blank', 'noopener,noreferrer');
  };

  return (
    <section
      aria-label={title}
      data-testid="chat-qrcode-card"
      className="my-3.5 max-w-[460px] rounded-2xl border border-line bg-surface p-4 shadow-[0_1px_2px_rgba(0,0,0,0.03)]"
    >
      <div className="flex flex-col items-center gap-4 sm:flex-row sm:items-stretch">
        <div className="relative shrink-0">
          <button
            type="button"
            onClick={() => setZoomOpen(true)}
            aria-label={t('chat.qr.zoom')}
            title={t('chat.qr.zoom')}
            className="group relative block rounded-xl bg-white p-2 ring-1 ring-black/10 transition hover:ring-accent/50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
          >
            <QrSvg model={svgModel} className="size-[136px] rounded-[6px]" />
            <span
              aria-hidden="true"
              className="pointer-events-none absolute right-1.5 bottom-1.5 inline-flex size-6 items-center justify-center rounded-md bg-black/70 text-white opacity-0 transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100"
            >
              <Maximize2 className="size-3" />
            </span>
          </button>
        </div>

        <div className="flex min-w-0 flex-1 flex-col justify-between gap-3 text-center sm:text-left">
          <div className="space-y-1.5">
            <div className="flex flex-wrap items-center justify-center gap-2 sm:justify-between">
              <div className="inline-flex min-w-0 items-center gap-1.5 text-[14px] font-semibold tracking-[-0.01em] text-ink">
                <QrCode className="size-4 shrink-0 text-accent-ink" aria-hidden="true" />
                <span className="truncate">{title}</span>
              </div>
              {parsed.amount ? (
                <span className="shrink-0 rounded-full bg-accent-soft px-2.5 py-0.5 font-mono text-xs font-semibold tabular-nums text-accent-ink">
                  {parsed.amount}
                </span>
              ) : null}
            </div>

            {parsed.orderNo ? (
              <p className="truncate font-mono text-[11.5px] text-ink-tertiary" title={parsed.orderNo}>
                {t('chat.qr.orderNo', { orderNo: parsed.orderNo })}
              </p>
            ) : null}

            <p className="text-[12.5px] leading-relaxed text-ink-secondary">{note}</p>

            {verifiedTarget ? (
              <div
                className="inline-flex max-w-full items-center gap-1 rounded-md bg-surface-muted/80 px-2 py-0.5 text-[11px] text-ink-tertiary"
                title={parsed.value}
              >
                <ShieldCheck className="size-3 shrink-0 text-success" aria-hidden="true" />
                <span className="truncate font-mono">{verifiedTarget}</span>
              </div>
            ) : null}
          </div>

          <div className="flex flex-wrap items-center justify-center gap-2 pt-0.5 sm:justify-start">
            {parsed.isOpenableHttpUrl ? (
              <button
                type="button"
                onClick={openInBrowser}
                className="inline-flex min-h-7 min-w-7 items-center gap-1.5 rounded-lg border border-line bg-surface px-2.5 py-1 text-xs font-medium text-ink-secondary transition hover:border-line-strong hover:bg-surface-hover hover:text-ink"
              >
                <ExternalLink className="size-3.5" aria-hidden="true" />
                <span>{t('chat.qr.openLink')}</span>
              </button>
            ) : null}

            <button
              type="button"
              onClick={() => void triggerCopy(parsed.value)}
              data-copied={copyState === 'copied' ? '' : undefined}
              data-failed={copyState === 'failed' ? '' : undefined}
              className="inline-flex min-h-7 min-w-7 items-center gap-1.5 rounded-lg border border-line bg-surface px-2.5 py-1 text-xs font-medium text-ink-secondary transition hover:border-line-strong hover:bg-surface-hover hover:text-ink"
            >
              {copyState === 'copied' ? (
                <Check className="size-3.5 text-success" aria-hidden="true" />
              ) : (
                <Copy className="size-3.5" aria-hidden="true" />
              )}
              <span>
                {copyState === 'copied'
                  ? t('chat.entity.copied')
                  : copyState === 'failed'
                    ? t('chat.entity.copyFailed')
                    : parsed.isOpenableHttpUrl || parsed.scheme
                      ? t('chat.entity.copyUrl')
                      : t('chat.qr.copyContent')}
              </span>
            </button>
            <span className="sr-only" role="status">
              {announcement}
            </span>
          </div>
        </div>
      </div>

      {typeof document !== 'undefined'
        ? createPortal(
            <dialog
              ref={dialogRef}
              aria-labelledby={dialogTitleId}
              {...({ closedby: 'any' } as Record<string, string>)}
              onClose={() => setZoomOpen(false)}
              onPointerDown={(event) => {
                if (dialogRef.current) {
                  pressedOutsideRef.current = isPointerOutside(
                    event.clientX,
                    event.clientY,
                    dialogRef.current,
                  );
                }
              }}
              onPointerUp={(event) => {
                if (
                  pressedOutsideRef.current &&
                  dialogRef.current &&
                  isPointerOutside(event.clientX, event.clientY, dialogRef.current)
                ) {
                  setZoomOpen(false);
                }
                pressedOutsideRef.current = false;
              }}
              className="opc-native-dialog m-auto w-[min(90vw,360px)] max-w-[90vw] flex-col overflow-hidden rounded-2xl border border-line bg-surface p-0 text-ink shadow-popover open:flex"
            >
              <div className="flex items-center justify-between gap-2 border-b border-line px-4 py-3">
                <h2 id={dialogTitleId} className="m-0 truncate text-sm font-semibold text-ink">
                  {title}
                </h2>
                <form method="dialog">
                  <button
                    type="submit"
                    aria-label={t('chat.mermaidClose')}
                    title={t('chat.mermaidClose')}
                    className="rounded-md p-1.5 text-ink-tertiary hover:bg-surface-hover hover:text-ink"
                  >
                    <X className="size-4" aria-hidden="true" />
                  </button>
                </form>
              </div>

              <div className="flex flex-col items-center gap-3 p-5 text-center">
                <div className="rounded-2xl bg-white p-3 ring-1 ring-black/10">
                  <QrSvg model={svgModel} className="size-[248px] rounded-lg" />
                </div>
                {parsed.amount ? (
                  <p className="font-mono text-base font-semibold tabular-nums text-ink">
                    {parsed.amount}
                  </p>
                ) : null}
                <p className="text-xs leading-relaxed text-ink-secondary">{note}</p>
                {verifiedTarget ? (
                  <span className="inline-flex max-w-full items-center gap-1 rounded-md bg-surface-muted px-2 py-0.5 font-mono text-[11px] text-ink-tertiary">
                    <ShieldCheck className="size-3 shrink-0 text-success" aria-hidden="true" />
                    <span className="truncate">{verifiedTarget}</span>
                  </span>
                ) : null}
              </div>
            </dialog>,
            document.body,
          )
        : null}
    </section>
  );
});
