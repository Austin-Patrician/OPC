import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { renderAsync } from 'docx-preview';
import {
  Check,
  ChevronLeft,
  Copy,
  Download,
  ExternalLink,
  Eye,
  FileCode2,
  Loader2,
  MoreHorizontal,
  Pin,
  PinOff,
  RefreshCw,
  Share2,
  Trash2,
} from 'lucide-react';
import type { DocPreviewOpenResult, DocPreviewSource, SpreadsheetPageResult } from '@opc/shared/ipc';
import { useRemote } from '../app/RemoteContext';
import { hapticTap } from '../native/androidBridge';
import { MarkdownProse } from './MarkdownProse';
import {
  decodeBase64ToBytes,
  shareOrCopyItem,
  triggerFileDownload,
} from './mobileFileActions';
import { useMobileI18n } from './mobileI18n';

interface DocPreviewDialogProps {
  source: DocPreviewSource | null;
  title?: string;
  pinned?: boolean;
  onTogglePin?: () => void;
  onDelete?: () => void;
  onClose: () => void;
}

const MARKDOWN_EXTS = new Set(['.md', '.markdown', '.mdx']);

/** Returns true when a previewed text document should default to formatted Markdown rendering. */
export function isMarkdownPreviewFile(ext?: string, fileName?: string): boolean {
  const normalizedExt = (ext ?? '').trim().toLowerCase();
  if (normalizedExt) {
    const dotted = normalizedExt.startsWith('.') ? normalizedExt : `.${normalizedExt}`;
    if (MARKDOWN_EXTS.has(dotted)) return true;
  }
  const lowerName = (fileName ?? '').trim().toLowerCase();
  return lowerName.endsWith('.md') || lowerName.endsWith('.markdown') || lowerName.endsWith('.mdx');
}

export function DocPreviewDialog({
  source,
  title,
  pinned = false,
  onTogglePin,
  onDelete,
  onClose,
}: DocPreviewDialogProps) {
  const { bridge } = useRemote();
  const { t } = useMobileI18n();
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const docxHostRef = useRef<HTMLDivElement | null>(null);
  const toastTimerRef = useRef<number | null>(null);
  const titleId = useId();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [session, setSession] = useState<(DocPreviewOpenResult & { pdfjsBaseUrl?: string }) | null>(null);
  const [textContent, setTextContent] = useState<string | null>(null);
  const [renderedMd, setRenderedMd] = useState(true);
  const [copiedText, setCopiedText] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [sheetPage, setSheetPage] = useState<SpreadsheetPageResult | null>(null);
  const [sheetIndex, setSheetIndex] = useState(0);
  const [imageSrc, setImageSrc] = useState<string | null>(null);
  const [imageLoading, setImageLoading] = useState(false);
  const [imageError, setImageError] = useState<string | null>(null);
  const [retrySeq, setRetrySeq] = useState(0);
  const imageBlobUrlRef = useRef<string | null>(null);
  const imageFallbackStepRef = useRef(0);

  const revokeImageBlob = useCallback(() => {
    if (imageBlobUrlRef.current) {
      URL.revokeObjectURL(imageBlobUrlRef.current);
      imageBlobUrlRef.current = null;
    }
  }, []);

  const showToast = useCallback((message: string) => {
    setToast(message);
    if (toastTimerRef.current !== null && typeof window !== 'undefined') {
      window.clearTimeout(toastTimerRef.current);
    }
    if (typeof window !== 'undefined') {
      toastTimerRef.current = window.setTimeout(() => {
        toastTimerRef.current = null;
        setToast(null);
      }, 1800);
    }
  }, []);

  useEffect(() => {
    return () => {
      revokeImageBlob();
      if (toastTimerRef.current !== null && typeof window !== 'undefined') {
        window.clearTimeout(toastTimerRef.current);
      }
    };
  }, [revokeImageBlob]);

  const resolvedTitle = session?.fileName || title || t('成品预览', 'Document Preview');
  const isMarkdown = isMarkdownPreviewFile(session?.ext, resolvedTitle);

  const resolveImageViaFallback = useCallback(
    async (
      openedSession: DocPreviewOpenResult,
      currentSource: DocPreviewSource,
      httpUrl: string | null,
      skipBlob: boolean,
    ): Promise<string | null> => {
      if (httpUrl && !skipBlob) {
        try {
          const resp = await fetch(httpUrl);
          if (resp.ok) {
            const blob = await resp.blob();
            if (blob.size > 0) {
              revokeImageBlob();
              const objUrl = URL.createObjectURL(blob);
              imageBlobUrlRef.current = objUrl;
              return objUrl;
            }
          }
        } catch {
          // Fall through to E2EE WebSocket RPC reads.
        }
      }
      if (openedSession.sessionId) {
        try {
          const assetRes = await bridge.call<{ ok: boolean; mimeType?: string; base64?: string }>(
            'docPreview.readAsset',
            { sessionId: openedSession.sessionId },
            35_000,
          );
          if (assetRes.ok && assetRes.base64) {
            const mime = assetRes.mimeType || 'image/png';
            return `data:${mime};base64,${assetRes.base64}`;
          }
        } catch {
          // Fall through to legacy artifact/media readers.
        }
      }
      if (currentSource.kind === 'artifact') {
        try {
          const imgRes = await bridge.call<{ ok: boolean; dataUrl?: string }>(
            'artifacts.read',
            { taskId: currentSource.taskId, relPath: currentSource.relPath },
            25_000,
          );
          if (imgRes.ok && imgRes.dataUrl) return imgRes.dataUrl;
        } catch {
          // Ignore and try next fallback.
        }
      }
      if (currentSource.kind === 'attachment') {
        try {
          const mediaRes = await bridge.call<{ ok: boolean; dataUrl?: string }>(
            'chatMedia.read',
            {
              kind: 'image',
              messageId: currentSource.messageId,
              attachmentId: currentSource.attachmentId,
              ...(currentSource.conversationId ? { conversationId: currentSource.conversationId } : {}),
            },
            35_000,
          );
          if (mediaRes.ok && mediaRes.dataUrl) return mediaRes.dataUrl;
        } catch {
          // Ignore and report image failure cleanly.
        }
      }
      return null;
    },
    [bridge, revokeImageBlob],
  );

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!source) {
      if (dialog?.open) {
        dialog.close();
        dialog.returnValue = '';
      }
      setMenuOpen(false);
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
    setRenderedMd(true);
    setCopiedText(false);
    setMenuOpen(false);
    setSheetPage(null);
    setSheetIndex(0);
    setImageSrc(null);
    setImageLoading(false);
    setImageError(null);
    imageFallbackStepRef.current = 0;
    revokeImageBlob();

    const readSessionBytes = async (sessionId: string | undefined, httpUrl: string | null): Promise<Uint8Array> => {
      if (httpUrl) {
        try {
          const resp = await fetch(httpUrl);
          if (resp.ok) {
            return new Uint8Array(await resp.arrayBuffer());
          }
        } catch {
          // Fall through to E2EE WebSocket RPC read for Relay or strict WebView.
        }
      }
      if (!sessionId) {
        throw new Error(t('缺少文档会话标识', 'Missing document session ID'));
      }
      const rpcRes = await bridge.call<{ ok: boolean; base64?: string; error?: string }>(
        'docPreview.readAsset',
        { sessionId },
        35_000,
      );
      if (!rpcRes.ok || !rpcRes.base64) {
        throw new Error(rpcRes.error || t('无法从电脑读取文件内容', 'Unable to read file from desktop'));
      }
      return decodeBase64ToBytes(rpcRes.base64);
    };

    void (async () => {
      try {
        const res = await bridge.call<DocPreviewOpenResult & { pdfjsBaseUrl?: string }>(
          'docPreview.openSession',
          source,
        );
        if (cancelled) return;
        if (!res.ok) {
          setError(res.error || t('无法打开文档预览', 'Unable to open document preview'));
          return;
        }
        openedSessionId = res.sessionId;
        setSession(res);
        setRenderedMd(isMarkdownPreviewFile(res.ext, res.fileName || title));

        if (res.tooLargeForInApp) {
          return;
        }

        const hasHttpBase = Boolean(bridge.getState().activeEndpoint?.httpBaseUrl);
        const httpUrl = res.docUrl && hasHttpBase ? bridge.resolveAssetUrl(res.docUrl) : null;

        if (res.kind === 'image') {
          if (httpUrl) {
            setImageSrc(httpUrl);
          } else {
            setImageLoading(true);
            const fallbackSrc = await resolveImageViaFallback(res, source, null, true);
            if (!cancelled) {
              if (fallbackSrc) setImageSrc(fallbackSrc);
              else {
                setImageError(
                  t('图片预览加载失败，请检查网络连接后重试', 'Failed to load image preview. Check connection and retry.'),
                );
              }
              setImageLoading(false);
            }
          }
        } else if (res.kind === 'spreadsheet' && res.sessionId) {
          const page = await bridge.call<SpreadsheetPageResult>('docPreview.readSpreadsheetPage', {
            sessionId: res.sessionId,
            sheetIndex: 0,
            offset: 0,
            limit: 120,
          });
          if (!cancelled) setSheetPage(page);
        } else if (res.kind === 'text') {
          const bytes = await readSessionBytes(res.sessionId, httpUrl);
          if (!cancelled) setTextContent(new TextDecoder().decode(bytes));
        } else if (res.kind === 'docx') {
          const bytes = await readSessionBytes(res.sessionId, httpUrl);
          if (!cancelled && docxHostRef.current) {
            docxHostRef.current.innerHTML = '';
            const buf = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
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
      revokeImageBlob();
      if (openedSessionId) {
        void bridge.call('docPreview.closeSession', { sessionId: openedSessionId }).catch(() => undefined);
      }
    };
  }, [bridge, resolveImageViaFallback, retrySeq, revokeImageBlob, source, t, title]);

  const handlePreviewImageError = () => {
    if (!session || !source) {
      setImageError(t('图片预览加载失败', 'Failed to load image preview'));
      return;
    }
    if (imageFallbackStepRef.current > 0) {
      setImageError(t('图片预览加载失败，请点击重试', 'Failed to load image preview. Tap Retry.'));
      setImageLoading(false);
      return;
    }
    imageFallbackStepRef.current = 1;
    const hasHttpBase = Boolean(bridge.getState().activeEndpoint?.httpBaseUrl);
    const httpUrl = session.docUrl && hasHttpBase ? bridge.resolveAssetUrl(session.docUrl) : null;
    setImageLoading(true);
    setImageError(null);
    void resolveImageViaFallback(session, source, httpUrl, false).then((fallbackSrc) => {
      if (fallbackSrc) {
        setImageSrc(fallbackSrc);
        setImageError(null);
      } else {
        setImageSrc(null);
        setImageError(t('图片预览加载失败，请点击重试', 'Failed to load image preview. Tap Retry.'));
      }
      setImageLoading(false);
    });
  };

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

  const hasHttpBase = Boolean(bridge.getState().activeEndpoint?.httpBaseUrl);
  const fullDocUrl = session?.docUrl && hasHttpBase ? bridge.resolveAssetUrl(session.docUrl) : null;

  const copyPlainText = async () => {
    setMenuOpen(false);
    if (textContent === null) return;
    try {
      await navigator.clipboard?.writeText(textContent);
      void hapticTap('light');
      setCopiedText(true);
      showToast(t('已复制正文', 'Copied text'));
      window.setTimeout(() => setCopiedText(false), 1500);
    } catch {
      setCopiedText(false);
      showToast(t('复制失败', 'Copy failed'));
    }
  };

  const handleShare = async () => {
    setMenuOpen(false);
    void hapticTap('light');
    const res = await shareOrCopyItem({
      title: resolvedTitle,
      text: textContent ?? undefined,
      url: fullDocUrl ?? undefined,
    });
    if (res === 'copied') showToast(t('已复制分享内容', 'Copied share content'));
    else if (res === 'failed') showToast(t('当前环境不支持分享', 'Sharing unavailable'));
  };

  const handleDownload = async () => {
    setMenuOpen(false);
    void hapticTap('light');
    if (fullDocUrl) {
      const ok = await triggerFileDownload({ url: fullDocUrl, fileName: resolvedTitle });
      showToast(ok ? t('开始下载', 'Download started') : t('下载失败', 'Download failed'));
      return;
    }
    if (textContent !== null) {
      const ok = await triggerFileDownload({
        text: textContent,
        mimeType: isMarkdown ? 'text/markdown;charset=utf-8' : 'text/plain;charset=utf-8',
        fileName: resolvedTitle,
      });
      showToast(ok ? t('开始下载', 'Download started') : t('下载失败', 'Download failed'));
      return;
    }
    if (session?.sessionId) {
      try {
        const res = await bridge.call<{ ok: boolean; mimeType?: string; base64?: string }>(
          'docPreview.readAsset',
          { sessionId: session.sessionId },
          35_000,
        );
        if (res.ok && res.base64) {
          const bytes = decodeBase64ToBytes(res.base64);
          const buf = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
          const blob = new Blob([buf], {
            type: res.mimeType || 'application/octet-stream',
          });
          const ok = await triggerFileDownload({ blob, fileName: resolvedTitle });
          showToast(ok ? t('开始下载', 'Download started') : t('下载失败', 'Download failed'));
          return;
        }
      } catch {
        // Report clean toast error below.
      }
    }
    if (imageSrc) {
      const ok = await triggerFileDownload({ url: imageSrc, fileName: resolvedTitle });
      showToast(ok ? t('开始下载', 'Download started') : t('下载失败', 'Download failed'));
      return;
    }
    showToast(t('当前文件暂无法下载', 'File is unavailable for download'));
  };

  const handlePin = () => {
    setMenuOpen(false);
    if (!onTogglePin) return;
    void hapticTap('light');
    onTogglePin();
    showToast(pinned ? t('已取消置顶', 'Unpinned') : t('已置顶到产出库', 'Pinned to Library'));
  };

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={titleId}
      onCancel={(e) => {
        if (menuOpen) {
          e.preventDefault();
          setMenuOpen(false);
        }
      }}
      onClose={() => {
        if (dialogRef.current) dialogRef.current.returnValue = '';
        setMenuOpen(false);
        onClose();
      }}
      className="m-0 h-dvh max-h-none w-screen max-w-none bg-[var(--m-bg)] p-0 text-[var(--m-ink)] backdrop:bg-black/60 open:flex open:flex-col"
    >
      {/* Meta Muse Reader Top Bar: Left Circular '<' + Centered Title + Right Circular '•••' */}
      <header className="mobile-safe-top relative z-20 shrink-0 bg-[var(--m-bg)] px-4 pt-1 pb-2.5">
        <div className="mx-auto grid max-w-2xl grid-cols-[44px_1fr_44px] items-center gap-2">
          <button
            type="button"
            aria-label={t('关闭预览', 'Close preview')}
            onClick={() => {
              void hapticTap('light');
              onClose();
            }}
            className="m-float-btn inline-flex size-[44px] items-center justify-center rounded-full text-[var(--m-ink)] transition active:scale-95"
          >
            <ChevronLeft size={21} strokeWidth={2} />
          </button>

          <h1
            id={titleId}
            className="truncate text-center text-[17px] font-semibold tracking-tight text-[var(--m-ink)]"
          >
            {resolvedTitle}
          </h1>

          <button
            type="button"
            aria-label={t('更多文档操作', 'More document actions')}
            aria-expanded={menuOpen}
            onClick={() => {
              void hapticTap('light');
              setMenuOpen((v) => !v);
            }}
            className="m-float-btn inline-flex size-[44px] items-center justify-center rounded-full text-[var(--m-ink)] transition active:scale-95"
          >
            <MoreHorizontal size={20} strokeWidth={2} />
          </button>
        </div>
      </header>

      {/* Borderless Editorial Reading Canvas */}
      <div className="mobile-scroll-pane m-scroll min-h-0 flex-1 overflow-y-auto px-4 pt-2 pb-12">
        {loading ? (
          <div className="flex h-60 items-center justify-center gap-2 text-sm text-[var(--m-ink-tertiary)]">
            <Loader2 size={18} className="animate-spin" />
            {t('正在从电脑加载预览...', 'Loading preview from desktop...')}
          </div>
        ) : null}

        {error ? (
          <div className="mx-auto max-w-2xl rounded-[22px] border border-red-500/25 bg-red-500/10 p-4 text-sm text-[var(--m-danger)]">
            {error}
          </div>
        ) : null}

        {!loading && !error && session?.tooLargeForInApp ? (
          <div className="mx-auto max-w-2xl rounded-[24px] border border-[var(--m-border)] bg-[var(--m-surface)] p-6 text-center text-sm text-[var(--m-ink-secondary)] shadow-[var(--m-shadow-card)]">
            <p>
              {t(
                '文件体积超过手机端内嵌预览上限，请在电脑端打开查看或直接下载。',
                'This file exceeds the mobile inline preview limit. Open it on your computer or download it directly.',
              )}
            </p>
            <button
              type="button"
              onClick={() => void handleDownload()}
              className="mt-4 inline-flex items-center gap-1.5 rounded-full bg-[var(--m-primary-bg)] px-5 py-2.5 text-sm font-medium text-[var(--m-primary-text)]"
            >
              <Download size={15} />
              {t('下载文件', 'Download file')}
            </button>
          </div>
        ) : null}

        {!loading && !error && !session?.tooLargeForInApp && session?.kind === 'image' ? (
          <div className="flex min-h-full items-center justify-center">
            {imageError ? (
              <div className="flex flex-col items-center gap-3 rounded-[24px] border border-[var(--m-border)] bg-[var(--m-surface)] p-6 text-center text-sm text-[var(--m-ink-secondary)]">
                <span>{imageError}</span>
                <button
                  type="button"
                  onClick={() => setRetrySeq((n) => n + 1)}
                  className="inline-flex items-center gap-1.5 rounded-full bg-[var(--m-primary-bg)] px-4 py-2 text-xs font-medium text-[var(--m-primary-text)]"
                >
                  <RefreshCw size={14} />
                  {t('重试加载', 'Retry')}
                </button>
              </div>
            ) : imageSrc ? (
              <img
                src={imageSrc}
                alt={session.fileName || t('图片预览', 'Image preview')}
                onError={handlePreviewImageError}
                className="max-h-[80dvh] rounded-[22px] object-contain shadow-[0_8px_28px_rgba(0,0,0,0.08)]"
              />
            ) : imageLoading ? (
              <div className="flex h-48 items-center justify-center gap-2 text-sm text-[var(--m-ink-tertiary)]">
                <Loader2 size={18} className="animate-spin" />
                {t('正在加载图片...', 'Loading image...')}
              </div>
            ) : null}
          </div>
        ) : null}

        {!loading && !error && session?.kind === 'text' && textContent !== null ? (
          isMarkdown && renderedMd ? (
            <div className="mx-auto w-full max-w-2xl px-1 pt-1">
              <MarkdownProse content={textContent} />
            </div>
          ) : (
            <div className="mx-auto w-full max-w-2xl rounded-[22px] bg-[var(--m-surface-muted)]/65 p-4">
              <pre className="whitespace-pre-wrap break-words font-mono text-[13px] leading-relaxed text-[var(--m-ink)] select-text">
                {textContent}
              </pre>
            </div>
          )
        ) : null}

        {!loading && !error && (session?.kind === 'pdf' || session?.kind === 'html') && fullDocUrl ? (
          <iframe
            src={fullDocUrl}
            title={session.fileName || t('文档预览', 'Document preview')}
            className="mx-auto block h-[calc(100dvh-6rem)] w-full max-w-3xl rounded-[22px] border border-[var(--m-border)] bg-white"
          />
        ) : null}

        <div
          ref={docxHostRef}
          className={
            session?.kind === 'docx'
              ? 'mx-auto w-full max-w-2xl rounded-[22px] bg-white p-4 text-slate-900 shadow-[var(--m-shadow-card)]'
              : 'hidden'
          }
        />

        {!loading && !error && session?.kind === 'spreadsheet' && sheetPage ? (
          <div className="mx-auto w-full max-w-3xl space-y-3">
            {sheetPage.sheets && sheetPage.sheets.length > 1 ? (
              <div className="flex gap-1.5 overflow-x-auto pb-1">
                {sheetPage.sheets.map((s) => (
                  <button
                    key={s.index}
                    type="button"
                    onClick={() => void handleSelectSheet(s.index)}
                    className={`mobile-touch-target shrink-0 rounded-full px-3.5 text-xs font-medium ${
                      s.index === sheetIndex
                        ? 'bg-[var(--m-primary-bg)] text-[var(--m-primary-text)]'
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
              aria-label={t('表格内容', 'Spreadsheet content')}
              tabIndex={0}
              className="overflow-x-auto rounded-[22px] border border-[var(--m-border)] bg-[var(--m-surface)]"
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
          <div className="mx-auto max-w-2xl rounded-[24px] border border-[var(--m-border)] bg-[var(--m-surface)] p-6 text-center text-sm text-[var(--m-ink-secondary)] shadow-[var(--m-shadow-card)]">
            <p>
              {t(
                `该文件格式（${session.ext || '未知'}）在手机上暂不支持内嵌排版预览。`,
                `Inline preview is unavailable on mobile for ${session.ext || 'this'} files.`,
              )}
            </p>
            <div className="mt-4 flex flex-wrap items-center justify-center gap-2.5">
              <button
                type="button"
                onClick={() => void handleDownload()}
                className="inline-flex items-center gap-1.5 rounded-full bg-[var(--m-primary-bg)] px-5 py-2.5 text-sm font-medium text-[var(--m-primary-text)]"
              >
                <Download size={15} />
                {t('下载文件', 'Download file')}
              </button>
              {fullDocUrl ? (
                <a
                  href={fullDocUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1.5 rounded-full border border-[var(--m-border)] bg-[var(--m-surface)] px-4 py-2.5 text-sm font-medium text-[var(--m-ink)]"
                >
                  <ExternalLink size={15} />
                  {t('系统浏览器打开', 'Open in browser')}
                </a>
              ) : null}
            </div>
          </div>
        ) : null}
      </div>

      {/* Meta Muse Floating Action Menu Inside <dialog> Top Layer */}
      {menuOpen ? (
        <>
          <div
            aria-hidden="true"
            onClick={() => setMenuOpen(false)}
            className="fixed inset-0 z-30"
          />
          <div
            role="menu"
            aria-label={t('文档操作菜单', 'Document actions menu')}
            className="fixed top-[calc(max(0.5rem,env(safe-area-inset-top,0px))+3.5rem)] right-4 z-40 w-[228px] rounded-[26px] border border-[var(--m-border)] bg-[var(--m-surface)] p-2 shadow-[var(--m-shadow-popover)]"
          >
            {isMarkdown && textContent !== null ? (
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  void hapticTap('light');
                  setRenderedMd((prev) => !prev);
                  setMenuOpen(false);
                }}
                className="flex h-11 w-full items-center gap-3 rounded-2xl px-3 text-left text-[15px] font-medium text-[var(--m-ink)] transition active:bg-[var(--m-surface-hover)]"
              >
                {renderedMd ? (
                  <FileCode2 size={18} strokeWidth={1.85} className="text-[var(--m-ink-secondary)]" />
                ) : (
                  <Eye size={18} strokeWidth={1.85} className="text-[var(--m-ink-secondary)]" />
                )}
                <span>{renderedMd ? t('切换为源码', 'View source') : t('切换为排版', 'View formatted')}</span>
              </button>
            ) : null}

            {textContent !== null ? (
              <button
                type="button"
                role="menuitem"
                onClick={() => void copyPlainText()}
                className="flex h-11 w-full items-center gap-3 rounded-2xl px-3 text-left text-[15px] font-medium text-[var(--m-ink)] transition active:bg-[var(--m-surface-hover)]"
              >
                {copiedText ? (
                  <Check size={18} strokeWidth={2} className="text-[var(--m-success)]" />
                ) : (
                  <Copy size={18} strokeWidth={1.85} className="text-[var(--m-ink-secondary)]" />
                )}
                <span>{t('复制正文', 'Copy text')}</span>
              </button>
            ) : null}

            <button
              type="button"
              role="menuitem"
              onClick={() => void handleShare()}
              className="flex h-11 w-full items-center gap-3 rounded-2xl px-3 text-left text-[15px] font-medium text-[var(--m-ink)] transition active:bg-[var(--m-surface-hover)]"
            >
              <Share2 size={18} strokeWidth={1.85} className="text-[var(--m-ink-secondary)]" />
              <span>{t('分享', 'Share')}</span>
            </button>

            <button
              type="button"
              role="menuitem"
              onClick={() => void handleDownload()}
              className="flex h-11 w-full items-center gap-3 rounded-2xl px-3 text-left text-[15px] font-medium text-[var(--m-ink)] transition active:bg-[var(--m-surface-hover)]"
            >
              <Download size={18} strokeWidth={1.85} className="text-[var(--m-ink-secondary)]" />
              <span>{t('下载', 'Download')}</span>
            </button>

            {onTogglePin ? (
              <button
                type="button"
                role="menuitem"
                onClick={handlePin}
                className="flex h-11 w-full items-center gap-3 rounded-2xl px-3 text-left text-[15px] font-medium text-[var(--m-ink)] transition active:bg-[var(--m-surface-hover)]"
              >
                {pinned ? (
                  <PinOff size={18} strokeWidth={1.85} className="text-[var(--m-ink-secondary)]" />
                ) : (
                  <Pin size={18} strokeWidth={1.85} className="text-[var(--m-ink-secondary)]" />
                )}
                <span>{pinned ? t('取消置顶', 'Unpin') : t('置顶到产出库', 'Pin to Library')}</span>
              </button>
            ) : null}

            <div className="mx-2 my-1 h-px bg-[var(--m-border)]" />

            <button
              type="button"
              role="menuitem"
              onClick={() => {
                setMenuOpen(false);
                setRetrySeq((n) => n + 1);
              }}
              className="flex h-11 w-full items-center gap-3 rounded-2xl px-3 text-left text-[15px] font-medium text-[var(--m-ink)] transition active:bg-[var(--m-surface-hover)]"
            >
              <RefreshCw size={18} strokeWidth={1.85} className="text-[var(--m-ink-secondary)]" />
              <span>{t('重新加载', 'Reload')}</span>
            </button>

            {onDelete ? (
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setMenuOpen(false);
                  void hapticTap('light');
                  onDelete();
                }}
                className="flex h-11 w-full items-center gap-3 rounded-2xl px-3 text-left text-[15px] font-medium text-[var(--m-danger)] transition active:bg-red-500/10"
              >
                <Trash2 size={18} strokeWidth={1.85} />
                <span>
                  {source?.kind === 'artifact'
                    ? t('移到回收站', 'Move to Trash')
                    : t('从产出库移除', 'Remove from Library')}
                </span>
              </button>
            ) : null}
          </div>
        </>
      ) : null}

      {toast ? (
        <div
          role="status"
          className="pointer-events-none fixed bottom-8 left-1/2 z-50 -translate-x-1/2 whitespace-nowrap rounded-full bg-[var(--m-ink)] px-4 py-2 text-xs font-medium text-[var(--m-bg)] shadow-[var(--m-shadow-popover)]"
        >
          {toast}
        </div>
      ) : null}
    </dialog>
  );
}
