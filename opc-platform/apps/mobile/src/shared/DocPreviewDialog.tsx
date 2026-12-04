import { useEffect, useId, useRef, useState } from 'react';
import { renderAsync } from 'docx-preview';
import { ExternalLink, FileText, Loader2, X } from 'lucide-react';
import type { DocPreviewOpenResult, DocPreviewSource, SpreadsheetPageResult } from '@opc/shared/ipc';
import { useRemote } from '../app/RemoteContext';

interface DocPreviewDialogProps {
  source: DocPreviewSource | null;
  title?: string;
  onClose: () => void;
}

export function DocPreviewDialog({ source, title, onClose }: DocPreviewDialogProps) {
  const { bridge } = useRemote();
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const docxHostRef = useRef<HTMLDivElement | null>(null);
  const titleId = useId();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [session, setSession] = useState<(DocPreviewOpenResult & { pdfjsBaseUrl?: string }) | null>(null);
  const [textContent, setTextContent] = useState<string | null>(null);
  const [sheetPage, setSheetPage] = useState<SpreadsheetPageResult | null>(null);
  const [sheetIndex, setSheetIndex] = useState(0);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!source) {
      if (dialog?.open) {
        dialog.close();
        dialog.returnValue = '';
      }
      return undefined;
    }
    if (dialog && !dialog.open) {
      dialog.showModal();
    }

    let cancelled = false;
    let openedSessionId: string | undefined;
    setLoading(true);
    setError(null);
    setSession(null);
    setTextContent(null);
    setSheetPage(null);
    setSheetIndex(0);

    void (async () => {
      try {
        const res = await bridge.call<DocPreviewOpenResult & { pdfjsBaseUrl?: string }>(
          'docPreview.openSession',
          source,
        );
        if (cancelled) return;
        if (!res.ok) {
          setError(res.error || '无法打开文档预览');
          return;
        }
        openedSessionId = res.sessionId;
        setSession(res);

        if (res.kind === 'spreadsheet' && res.sessionId) {
          const page = await bridge.call<SpreadsheetPageResult>('docPreview.readSpreadsheetPage', {
            sessionId: res.sessionId,
            sheetIndex: 0,
            offset: 0,
            limit: 120,
          });
          if (!cancelled) setSheetPage(page);
        } else if (res.kind === 'text' && res.docUrl) {
          const fullUrl = bridge.resolveAssetUrl(res.docUrl);
          const textRes = await fetch(fullUrl);
          if (!cancelled) setTextContent(await textRes.text());
        } else if (res.kind === 'docx' && res.docUrl) {
          const fullUrl = bridge.resolveAssetUrl(res.docUrl);
          const buf = await (await fetch(fullUrl)).arrayBuffer();
          if (!cancelled && docxHostRef.current) {
            docxHostRef.current.innerHTML = '';
            await renderAsync(buf, docxHostRef.current, undefined, {
              inWrapper: false,
              ignoreWidth: true,
              ignoreHeight: true,
            });
          }
        }
      } catch (err) {
        if (!cancelled) setError(err instanceof Error ? err.message : String(err));
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();

    return () => {
      cancelled = true;
      if (openedSessionId) {
        void bridge.call('docPreview.closeSession', { sessionId: openedSessionId }).catch(() => undefined);
      }
    };
  }, [bridge, source]);

  const handleSelectSheet = async (nextIndex: number) => {
    if (!session?.sessionId) return;
    setSheetIndex(nextIndex);
    setLoading(true);
    try {
      const page = await bridge.call<SpreadsheetPageResult>('docPreview.readSpreadsheetPage', {
        sessionId: session.sessionId,
        sheetIndex: nextIndex,
        offset: 0,
        limit: 120,
      });
      setSheetPage(page);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  };

  const fullDocUrl = session?.docUrl ? bridge.resolveAssetUrl(session.docUrl) : null;

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={titleId}
      onClose={() => {
        if (dialogRef.current) dialogRef.current.returnValue = '';
        onClose();
      }}
      className="m-0 h-dvh max-h-none w-screen max-w-none bg-[var(--m-bg)] p-0 text-[var(--m-ink)] backdrop:bg-black/60 open:flex open:flex-col"
    >
      <header className="mobile-safe-top flex shrink-0 items-center justify-between gap-2 border-b border-[var(--m-border)] bg-[var(--m-surface)] px-3 pb-2.5">
        <div className="flex min-w-0 items-center gap-2">
          <FileText size={18} className="shrink-0 text-[var(--m-accent)]" />
          <h1 id={titleId} className="truncate text-sm font-semibold">
            {session?.fileName || title || '成品预览'}
          </h1>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          {fullDocUrl ? (
            <a
              href={fullDocUrl}
              target="_blank"
              rel="noreferrer"
              aria-label="在系统浏览器打开或下载"
              className="mobile-touch-target inline-flex items-center justify-center rounded-lg px-2 text-[var(--m-ink-secondary)]"
            >
              <ExternalLink size={18} />
            </a>
          ) : null}
          <button
            type="button"
            aria-label="关闭预览"
            onClick={onClose}
            className="mobile-touch-target inline-flex items-center justify-center rounded-lg px-2 text-[var(--m-ink-secondary)]"
          >
            <X size={20} />
          </button>
        </div>
      </header>

      <div className="min-h-0 flex-1 overflow-auto p-3">
        {loading ? (
          <div className="flex h-60 items-center justify-center gap-2 text-sm text-[var(--m-ink-tertiary)]">
            <Loader2 size={18} className="animate-spin" />
            正在从电脑加载预览...
          </div>
        ) : null}

        {error ? (
          <div className="rounded-xl border border-red-500/30 bg-red-500/10 p-4 text-sm text-[var(--m-danger)]">
            {error}
          </div>
        ) : null}

        {!loading && !error && session?.kind === 'image' && fullDocUrl ? (
          <div className="flex min-h-full items-center justify-center">
            <img src={fullDocUrl} alt={session.fileName || '图片预览'} className="rounded-xl object-contain" />
          </div>
        ) : null}

        {!loading && !error && session?.kind === 'text' && textContent !== null ? (
          <pre className="whitespace-pre-wrap rounded-xl border border-[var(--m-border)] bg-[var(--m-surface)] p-3 font-mono text-xs leading-relaxed">
            {textContent}
          </pre>
        ) : null}

        {!loading && !error && (session?.kind === 'pdf' || session?.kind === 'html') && fullDocUrl ? (
          <iframe
            src={fullDocUrl}
            title={session.fileName || '文档预览'}
            className="h-[calc(100dvh-5.5rem)] w-full rounded-xl border border-[var(--m-border)] bg-white"
          />
        ) : null}

        <div
          ref={docxHostRef}
          className={
            session?.kind === 'docx'
              ? 'rounded-xl border border-[var(--m-border)] bg-white p-3 text-slate-900'
              : 'hidden'
          }
        />

        {!loading && !error && session?.kind === 'spreadsheet' && sheetPage ? (
          <div className="space-y-3">
            {sheetPage.sheets && sheetPage.sheets.length > 1 ? (
              <div className="flex gap-1.5 overflow-x-auto pb-1">
                {sheetPage.sheets.map((s) => (
                  <button
                    key={s.index}
                    type="button"
                    onClick={() => void handleSelectSheet(s.index)}
                    className={`mobile-touch-target shrink-0 rounded-lg px-3 text-xs font-medium ${
                      s.index === sheetIndex
                        ? 'buddy-send-button'
                        : 'border border-[var(--m-border)] bg-[var(--m-surface)] text-[var(--m-ink-secondary)]'
                    }`}
                  >
                    {s.name}
                  </button>
                ))}
              </div>
            ) : null}
            <div
              role="region"
              aria-label="表格内容"
              tabIndex={0}
              className="overflow-x-auto rounded-xl border border-[var(--m-border)] bg-[var(--m-surface)]"
            >
              <table className="w-full border-collapse text-xs">
                <tbody>
                  {(sheetPage.rows ?? []).map((row, rowIdx) => (
                    <tr key={rowIdx} className={rowIdx === 0 ? 'bg-[var(--m-surface-muted)] font-semibold' : ''}>
                      {row.map((cell, colIdx) => (
                        <td
                          key={colIdx}
                          className="border-b border-r border-[var(--m-border)] px-2.5 py-1.5 whitespace-nowrap"
                        >
                          {cell}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        ) : null}

        {!loading && !error && session && (session.kind === 'unsupported' || session.kind === 'pptx') ? (
          <div className="rounded-xl border border-[var(--m-border)] bg-[var(--m-surface)] p-5 text-center text-sm text-[var(--m-ink-secondary)]">
            <p>该文件格式（{session.ext || '未知'}）在手机上暂不支持内嵌排版预览。</p>
            {fullDocUrl ? (
              <a
                href={fullDocUrl}
                target="_blank"
                rel="noreferrer"
                className="buddy-send-button mt-3 inline-flex items-center gap-1.5 rounded-xl px-4 py-2.5 text-sm font-medium"
              >
                <ExternalLink size={15} />
                下载 / 用手机应用打开
              </a>
            ) : null}
          </div>
        ) : null}
      </div>
    </dialog>
  );
}
