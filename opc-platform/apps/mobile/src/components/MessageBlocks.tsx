import { useEffect, useRef, useState, type ReactNode } from 'react';
import ReactMarkdown from 'react-markdown';
import rehypeHighlight from 'rehype-highlight';
import rehypeKatex from 'rehype-katex';
import remarkGfm from 'remark-gfm';
import remarkMath from 'remark-math';
import 'katex/dist/katex.min.css';
import {
  AlertTriangle,
  Check,
  ChevronsUpDown,
  Copy,
  Download,
  FileText,
  Film,
  Globe,
  Info,
  Lightbulb,
  Loader2,
  Maximize2,
  Paperclip,
  ShieldAlert,
  Sparkles,
  Square,
  Table2,
  Volume2,
  WrapText,
} from 'lucide-react';
import type { ChatAttachmentRef, ChatContentBlock } from '@opc/shared/domain';
import type { DocPreviewSource } from '@opc/shared/ipc';
import { useRemote } from '../app/RemoteContext';
import { hapticTap } from '../native/androidBridge';

type MediaChatBlock = Extract<ChatContentBlock, { type: 'image' | 'video' | 'audio' }>;

const IMAGE_EXT_RE = /\.(png|jpe?g|webp|gif|bmp|svg|avif)$/i;
const VIDEO_EXT_RE = /\.(mp4|webm|ogv|mov|m4v)$/i;
const AUDIO_EXT_RE = /\.(mp3|wav|ogg|m4a|aac|flac)$/i;
const COLLAPSE_LINE_THRESHOLD = 26;

export function classifyMediaFileName(
  fileName?: string,
  mimeType?: string,
): 'image' | 'video' | 'audio' | null {
  const mime = mimeType?.toLowerCase() ?? '';
  if (mime.startsWith('image/')) return 'image';
  if (mime.startsWith('video/')) return 'video';
  if (mime.startsWith('audio/')) return 'audio';
  const name = (fileName ?? '').trim();
  if (IMAGE_EXT_RE.test(name)) return 'image';
  if (VIDEO_EXT_RE.test(name)) return 'video';
  if (AUDIO_EXT_RE.test(name)) return 'audio';
  return null;
}

const mediaUrlCache = new Map<string, string>();

/**
 * Resolves and renders images, videos, and audio clips synced from desktop history or live streams.
 * Falls back cleanly to encrypted WebSocket RPC (`artifacts.read`) when connected via Relay without HTTP base URL.
 */
export function RemoteMediaBlock({
  block,
  onPreview,
}: {
  block: MediaChatBlock;
  onPreview?: (src: string, title: string) => void;
}) {
  const { bridge, connection } = useRemote();
  const cacheKey =
    block.source.type === 'url'
      ? `${block.type}:url:${block.source.url}`
      : `${block.type}:artifact:${block.source.taskId}:${block.source.relPath}`;

  const [src, setSrc] = useState<string | null>(() => mediaUrlCache.get(cacheKey) ?? null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let active = true;
    const cached = mediaUrlCache.get(cacheKey);
    if (cached) {
      setSrc(cached);
      setFailed(false);
      return undefined;
    }

    setFailed(false);
    const params =
      block.source.type === 'url'
        ? { kind: block.type, url: block.source.url }
        : { kind: block.type, taskId: block.source.taskId, relPath: block.source.relPath };

    const loadMedia = async () => {
      try {
        const res = await bridge.call<{ ok: boolean; url?: string }>('chatMedia.register', params);
        if (!active) return;
        const hasHttpBase = Boolean(bridge.getState().activeEndpoint?.httpBaseUrl);
        if (res.ok && res.url && hasHttpBase) {
          const resolved = bridge.resolveAssetUrl(res.url);
          mediaUrlCache.set(cacheKey, resolved);
          setSrc(resolved);
          return;
        }
        // Fallback over Relay (where HTTP asset fetches have no direct host base) for artifact images.
        if (block.source.type === 'artifact' && block.type === 'image') {
          const imgRes = await bridge.call<{ ok: boolean; dataUrl?: string }>('artifacts.read', {
            taskId: block.source.taskId,
            relPath: block.source.relPath,
          });
          if (!active) return;
          if (imgRes.ok && imgRes.dataUrl) {
            mediaUrlCache.set(cacheKey, imgRes.dataUrl);
            setSrc(imgRes.dataUrl);
            return;
          }
        }
        if (res.ok && res.url) {
          const resolved = bridge.resolveAssetUrl(res.url);
          mediaUrlCache.set(cacheKey, resolved);
          setSrc(resolved);
          return;
        }
        setFailed(true);
      } catch {
        if (active) setFailed(true);
      }
    };

    if (connection.phase === 'connected') {
      void loadMedia();
    }
    return () => {
      active = false;
    };
  }, [block.source, block.type, bridge, cacheKey, connection.phase]);

  const label = block.alt || block.title || (block.type === 'video' ? '视频' : block.type === 'audio' ? '音频' : '图片');

  if (failed) {
    return (
      <div className="inline-flex items-center gap-2 rounded-xl border border-[var(--m-border)] bg-[var(--m-surface-muted)] px-3 py-2 text-xs text-[var(--m-ink-tertiary)]">
        {block.type === 'video' ? <Film size={14} /> : null}
        <span>{label} 暂不可预览</span>
      </div>
    );
  }
  if (!src) {
    return (
      <div
        aria-label={`加载${label}`}
        className="h-44 w-60 animate-pulse rounded-2xl bg-[var(--m-surface-muted)]"
      />
    );
  }

  if (block.type === 'video') {
    return (
      <div className="overflow-hidden rounded-2xl border border-[var(--m-border)] bg-black/95 shadow-[var(--m-shadow-card)]">
        <video
          controls
          playsInline
          preload="metadata"
          src={src}
          onError={() => {
            mediaUrlCache.delete(cacheKey);
            setFailed(true);
          }}
          className="max-h-80 w-full object-contain"
        >
          {label}
        </video>
      </div>
    );
  }

  if (block.type === 'audio') {
    return (
      <div className="rounded-2xl border border-[var(--m-border)] bg-[var(--m-surface)] p-2.5">
        {block.title ? (
          <div className="mb-1.5 truncate text-xs font-medium text-[var(--m-ink-secondary)]">
            {block.title}
          </div>
        ) : null}
        <audio
          controls
          preload="none"
          src={src}
          onError={() => {
            mediaUrlCache.delete(cacheKey);
            setFailed(true);
          }}
          className="w-full max-w-sm"
        />
      </div>
    );
  }

  return (
    <button
      type="button"
      onClick={() => onPreview?.(src, label)}
      className="group relative block max-w-full overflow-hidden rounded-2xl border border-[var(--m-border)] bg-[var(--m-surface)] text-left shadow-[var(--m-shadow-card)]"
    >
      <img
        src={src}
        alt={label}
        onError={() => {
          mediaUrlCache.delete(cacheKey);
          setFailed(true);
        }}
        className="max-h-80 max-w-full object-contain"
      />
      <span
        aria-hidden="true"
        className="pointer-events-none absolute right-2 bottom-2 inline-flex size-7 items-center justify-center rounded-lg bg-black/55 text-white shadow-sm"
      >
        <Maximize2 size={13} />
      </span>
    </button>
  );
}

/** Backwards-compatible alias for single-image imports. */
export const RemoteMediaImage = RemoteMediaBlock;

/**
 * Renders an inline image thumbnail or playable video/audio directly for desktop & mobile
 * message attachments (`msg.attachments`), falling back cleanly to a clickable chip for docs.
 */
export function RemoteAttachmentMedia({
  conversationId,
  messageId,
  attachment,
  onPreviewImage,
  onOpenDoc,
}: {
  conversationId?: string;
  messageId: string;
  attachment: ChatAttachmentRef;
  onPreviewImage?: (src: string, title: string) => void;
  onOpenDoc: (source: DocPreviewSource, title: string) => void;
}) {
  const { bridge, connection } = useRemote();
  const mediaKind =
    attachment.availability === 'missing'
      ? null
      : classifyMediaFileName(attachment.name, attachment.mimeType);
  const cacheKey = mediaKind ? `att:${mediaKind}:${messageId}:${attachment.id}` : null;
  const [src, setSrc] = useState<string | null>(() => (cacheKey ? (mediaUrlCache.get(cacheKey) ?? null) : null));
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (!mediaKind || !cacheKey || connection.phase !== 'connected') return undefined;
    if (mediaUrlCache.has(cacheKey)) {
      setSrc(mediaUrlCache.get(cacheKey)!);
      setFailed(false);
      return undefined;
    }
    let active = true;
    void bridge
      .call<{ ok: boolean; url?: string }>('chatMedia.register', {
        kind: mediaKind,
        messageId,
        attachmentId: attachment.id,
        ...(conversationId ? { conversationId } : {}),
      })
      .then((res) => {
        if (!active) return;
        if (res.ok && res.url && bridge.getState().activeEndpoint?.httpBaseUrl) {
          const resolved = bridge.resolveAssetUrl(res.url);
          mediaUrlCache.set(cacheKey, resolved);
          setSrc(resolved);
        } else if (mediaKind === 'image') {
          // Relay fallback via signed doc preview asset or doc session
          setFailed(true);
        } else {
          setFailed(true);
        }
      })
      .catch(() => {
        if (active) setFailed(true);
      });
    return () => {
      active = false;
    };
  }, [attachment.id, bridge, cacheKey, connection.phase, conversationId, mediaKind, messageId]);

  if (mediaKind === 'image' && src && !failed) {
    return (
      <button
        type="button"
        onClick={() => onPreviewImage?.(src, attachment.name)}
        className="group relative block max-w-[260px] overflow-hidden rounded-2xl border border-[var(--m-border)] bg-[var(--m-surface)] text-left shadow-[var(--m-shadow-card)]"
      >
        <img
          src={src}
          alt={attachment.name}
          onError={() => {
            if (cacheKey) mediaUrlCache.delete(cacheKey);
            setFailed(true);
          }}
          className="max-h-64 w-full object-cover"
        />
        <span
          aria-hidden="true"
          className="pointer-events-none absolute right-2 bottom-2 inline-flex size-6 items-center justify-center rounded-md bg-black/55 text-white"
        >
          <Maximize2 size={12} />
        </span>
      </button>
    );
  }

  if (mediaKind === 'video' && src && !failed) {
    return (
      <div className="max-w-[300px] overflow-hidden rounded-2xl border border-[var(--m-border)] bg-black/95 shadow-[var(--m-shadow-card)]">
        <video
          controls
          playsInline
          preload="metadata"
          src={src}
          onError={() => {
            if (cacheKey) mediaUrlCache.delete(cacheKey);
            setFailed(true);
          }}
          className="max-h-64 w-full object-contain"
        >
          {attachment.name}
        </video>
      </div>
    );
  }

  if (mediaKind === 'audio' && src && !failed) {
    return (
      <div className="w-full max-w-[280px] rounded-2xl border border-[var(--m-border)] bg-[var(--m-surface)] p-2">
        <div className="mb-1 truncate text-[11px] font-medium text-[var(--m-ink-secondary)]">
          {attachment.name}
        </div>
        <audio controls preload="none" src={src} className="w-full" />
      </div>
    );
  }

  if (attachment.availability === 'missing') {
    return (
      <div className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--m-border)] bg-[var(--m-surface-muted)] px-2.5 py-1 text-[11px] text-[var(--m-ink-tertiary)] opacity-70">
        <Paperclip size={12} />
        <span className="max-w-[150px] truncate">{attachment.name}（文件不可用）</span>
      </div>
    );
  }

  return (
    <button
      type="button"
      onClick={() =>
        onOpenDoc(
          {
            kind: 'attachment',
            messageId,
            attachmentId: attachment.id,
            ...(conversationId ? { conversationId } : {}),
          },
          attachment.name,
        )
      }
      className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--m-border)] bg-[var(--m-surface)] px-2.5 py-1 text-[11px] font-medium text-[var(--m-ink-secondary)] shadow-2xs"
    >
      {mediaKind === 'video' ? <Film size={12} /> : <Paperclip size={12} />}
      <span className="max-w-[150px] truncate">{attachment.name}</span>
    </button>
  );
}

function extractText(node: ReactNode): string {
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(extractText).join('');
  if (typeof node === 'object' && node !== null && 'props' in node) {
    return extractText((node as { props?: { children?: ReactNode } }).props?.children);
  }
  return '';
}

function extractLang(node: ReactNode): string {
  if (typeof node === 'object' && node !== null && 'props' in node) {
    const cls = (node as { props?: { className?: string } }).props?.className ?? '';
    const m = /language-([a-z0-9_+-]+)/i.exec(cls);
    if (m?.[1]) return m[1].toLowerCase();
  }
  if (Array.isArray(node)) {
    for (const child of node) {
      const found = extractLang(child);
      if (found !== 'code') return found;
    }
  }
  return 'code';
}

function escapeCsvCell(text: string): string {
  const formulaSafe = /^[=+\-@\t\r]/.test(text) ? `'${text}` : text;
  return `"${formulaSafe.replaceAll('"', '""')}"`;
}

function readRenderedTableRows(table: HTMLTableElement | null): string[][] {
  if (!table) return [];
  const rows: string[][] = [];
  for (const row of table.rows) {
    const cells: string[] = [];
    for (const cell of row.cells) {
      cells.push((cell.innerText || cell.textContent || '').replace(/\s+/g, ' ').trim());
    }
    rows.push(cells);
  }
  return rows;
}

function triggerCsvDownload(csv: string, filename: string): void {
  try {
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  } catch {
    // Fallback quietly in restricted WebViews.
  }
}

/** Desktop-parity CodeBlock with line count, wrap toggle, collapse toggle (>26 lines), and copy. */
function MobileCodeBlock({ children }: { children: ReactNode }) {
  const [wrapped, setWrapped] = useState(false);
  const [collapsed, setCollapsed] = useState(false);
  const [copied, setCopied] = useState(false);
  const source = extractText(children).replace(/\n$/, '');
  const language = extractLang(children);
  const lineCount = source ? source.split('\n').length : 0;
  const collapsible = lineCount > COLLAPSE_LINE_THRESHOLD;

  return (
    <div className="my-3 overflow-hidden rounded-xl border border-[var(--m-border)] bg-[var(--m-code-bg)]">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--m-border)] bg-[var(--m-code-header)] px-3 py-1.5">
        <div className="flex items-center gap-2">
          <span className="font-mono text-[11px] font-medium text-[var(--m-ink-tertiary)]">{language}</span>
          {lineCount > 0 ? (
            <span className="text-[11px] tabular-nums text-[var(--m-ink-quaternary)]">{lineCount} 行</span>
          ) : null}
        </div>
        {source ? (
          <div className="flex items-center gap-1">
            {collapsible ? (
              <button
                type="button"
                onClick={() => setCollapsed((prev) => !prev)}
                aria-expanded={!collapsed}
                className="inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] font-medium text-[var(--m-ink-tertiary)] transition hover:bg-[var(--m-surface-hover)] hover:text-[var(--m-ink)]"
              >
                <ChevronsUpDown size={12} aria-hidden="true" />
                <span>{collapsed ? `展开 ${lineCount} 行` : '收起'}</span>
              </button>
            ) : null}
            <button
              type="button"
              onClick={() => setWrapped((prev) => !prev)}
              aria-pressed={wrapped}
              className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] font-medium transition ${
                wrapped
                  ? 'bg-[var(--m-surface)] text-[var(--m-ink)] shadow-2xs'
                  : 'text-[var(--m-ink-tertiary)] hover:bg-[var(--m-surface-hover)] hover:text-[var(--m-ink)]'
              }`}
            >
              <WrapText size={12} aria-hidden="true" />
              <span>{wrapped ? '不换行' : '折行'}</span>
            </button>
            <button
              type="button"
              onClick={() => {
                void navigator.clipboard?.writeText(source).catch(() => undefined);
                void hapticTap('light');
                setCopied(true);
                window.setTimeout(() => setCopied(false), 1600);
              }}
              className="inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] font-medium text-[var(--m-ink-tertiary)] transition hover:bg-[var(--m-surface-hover)] hover:text-[var(--m-ink)]"
            >
              {copied ? <Check size={12} className="text-[var(--m-success)]" /> : <Copy size={12} />}
              <span>{copied ? '已复制' : '复制'}</span>
            </button>
          </div>
        ) : null}
      </div>

      <div className={`relative ${collapsed ? 'max-h-44 overflow-hidden' : ''}`}>
        <pre
          className={`!m-0 max-w-full bg-transparent px-3.5 py-3 font-mono text-[12.5px] leading-[1.65] text-[var(--m-ink)] ${
            wrapped ? 'whitespace-pre-wrap break-words' : 'overflow-x-auto whitespace-pre'
          }`}
        >
          {children}
        </pre>
        {collapsed ? (
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-x-0 bottom-0 h-10 bg-gradient-to-t from-[var(--m-code-bg)] to-transparent"
          />
        ) : null}
      </div>
    </div>
  );
}

/** Desktop-parity Table card with TSV copy, CSV download, and touch horizontal scrolling. */
function MobileMarkdownTable({ children }: { children: ReactNode }) {
  const tableRef = useRef<HTMLTableElement | null>(null);
  const [copied, setCopied] = useState(false);

  const copyTsv = () => {
    const rows = readRenderedTableRows(tableRef.current);
    if (rows.length === 0) return;
    const tsv = rows.map((row) => row.map((cell) => cell.replaceAll('\t', ' ')).join('\t')).join('\n');
    void navigator.clipboard?.writeText(tsv).catch(() => undefined);
    void hapticTap('light');
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1600);
  };

  const exportCsv = () => {
    const rows = readRenderedTableRows(tableRef.current);
    if (rows.length === 0) return;
    const csv = rows.map((row) => row.map(escapeCsvCell).join(',')).join('\r\n');
    void hapticTap('light');
    triggerCsvDownload(`\uFEFF${csv}`, 'table-export.csv');
  };

  return (
    <div className="my-3 max-w-full overflow-hidden rounded-xl border border-[var(--m-border)] bg-[var(--m-surface)]">
      <div className="flex items-center justify-between gap-2 border-b border-[var(--m-border)] bg-[var(--m-surface-muted)]/55 px-3 py-1.5 text-[11px] text-[var(--m-ink-tertiary)]">
        <span className="inline-flex items-center gap-1.5 font-medium">
          <Table2 size={13} className="text-[var(--m-ink-quaternary)]" aria-hidden="true" />
          <span>表格</span>
        </span>
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={copyTsv}
            className="inline-flex items-center gap-1 rounded-md px-2 py-0.5 font-medium text-[var(--m-ink-tertiary)] transition hover:bg-[var(--m-surface-hover)] hover:text-[var(--m-ink)]"
          >
            {copied ? <Check size={12} className="text-[var(--m-success)]" /> : <Copy size={12} />}
            <span>{copied ? '已复制' : '复制表格'}</span>
          </button>
          <button
            type="button"
            onClick={exportCsv}
            className="inline-flex items-center gap-1 rounded-md px-2 py-0.5 font-medium text-[var(--m-ink-tertiary)] transition hover:bg-[var(--m-surface-hover)] hover:text-[var(--m-ink)]"
          >
            <Download size={12} aria-hidden="true" />
            <span>CSV</span>
          </button>
        </div>
      </div>
      <div role="region" aria-label="表格内容" className="max-w-full overflow-x-auto">
        <table ref={tableRef} className="w-full border-collapse text-[13px]">
          {children}
        </table>
      </div>
    </div>
  );
}

const CALLOUT_PREFIX_RE = /^\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\]\s*/i;
const CALLOUT_META: Record<string, { label: string; Icon: typeof Info; cls: string }> = {
  NOTE: {
    label: '说明',
    Icon: Info,
    cls: 'border-sky-500/30 bg-sky-500/[0.06] text-sky-700 dark:text-sky-300',
  },
  TIP: {
    label: '提示',
    Icon: Lightbulb,
    cls: 'border-[var(--m-success)]/30 bg-[var(--m-success)]/[0.06] text-[var(--m-success)]',
  },
  IMPORTANT: {
    label: '重要',
    Icon: Sparkles,
    cls: 'border-violet-500/30 bg-violet-500/[0.06] text-violet-700 dark:text-violet-300',
  },
  WARNING: {
    label: '注意',
    Icon: AlertTriangle,
    cls: 'border-[var(--m-warning)]/35 bg-[var(--m-warning)]/[0.07] text-[var(--m-warning)]',
  },
  CAUTION: {
    label: '警告',
    Icon: ShieldAlert,
    cls: 'border-[var(--m-danger)]/35 bg-[var(--m-danger)]/[0.07] text-[var(--m-danger)]',
  },
};

function MobileMarkdownBlockquote({ children }: { children?: ReactNode }) {
  const firstText = extractText(children).trimStart();
  const match = CALLOUT_PREFIX_RE.exec(firstText);
  if (match?.[1]) {
    const key = match[1].toUpperCase();
    const meta = CALLOUT_META[key];
    if (meta) {
      const Icon = meta.Icon;
      return (
        <div className={`my-3 rounded-xl border px-3.5 py-2.5 text-[14px] leading-relaxed ${meta.cls}`}>
          <div className="mb-1 flex items-center gap-1.5 text-xs font-semibold">
            <Icon size={14} aria-hidden="true" />
            <span>{meta.label}</span>
          </div>
          <div className="text-[var(--m-ink)] [&>p]:my-1">{children}</div>
        </div>
      );
    }
  }
  return <blockquote>{children}</blockquote>;
}

function MobileMarkdownImage({
  src,
  alt,
  onPreview,
}: {
  src?: string;
  alt?: string;
  onPreview?: (src: string, title: string) => void;
}) {
  const { bridge, connection } = useRemote();
  const raw = src?.trim() ?? '';
  const isData = raw.startsWith('data:image/');
  const canProxy =
    raw.startsWith('https://') ||
    raw.startsWith('opc-file://local?') ||
    raw.startsWith('file://');
  const cacheKey = raw ? `md-img:${raw}` : '';
  const [proxied, setProxied] = useState<string | null>(() =>
    isData ? raw : cacheKey ? (mediaUrlCache.get(cacheKey) ?? null) : null,
  );
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (!raw || isData || !canProxy) return undefined;
    if (mediaUrlCache.has(cacheKey)) {
      setProxied(mediaUrlCache.get(cacheKey)!);
      setFailed(false);
      return undefined;
    }
    if (connection.phase !== 'connected') return undefined;
    let active = true;
    void bridge
      .call<{ ok: boolean; url?: string }>('chatMedia.register', { kind: 'image', url: raw })
      .then((res) => {
        if (!active) return;
        if (res.ok && res.url && bridge.getState().activeEndpoint?.httpBaseUrl) {
          const full = bridge.resolveAssetUrl(res.url);
          mediaUrlCache.set(cacheKey, full);
          setProxied(full);
        } else if (raw.startsWith('https://')) {
          setProxied(raw);
        } else {
          setFailed(true);
        }
      })
      .catch(() => {
        if (active) {
          if (raw.startsWith('https://')) setProxied(raw);
          else setFailed(true);
        }
      });
    return () => {
      active = false;
    };
  }, [bridge, cacheKey, canProxy, connection.phase, isData, raw]);

  if (!raw || failed) {
    return (
      <span className="inline-flex items-center gap-1 rounded-lg bg-[var(--m-surface-muted)] px-2 py-0.5 text-xs text-[var(--m-ink-tertiary)]">
        {alt || '图片加载失败'}
      </span>
    );
  }
  if (!proxied && canProxy) {
    return <span className="inline-block h-24 w-36 animate-pulse rounded-xl bg-[var(--m-surface-muted)]" />;
  }
  const displaySrc = proxied || raw;
  const label = alt || '图片';
  return (
    <button
      type="button"
      onClick={() => onPreview?.(displaySrc, label)}
      className="my-1.5 inline-block max-w-full overflow-hidden rounded-xl border border-[var(--m-border)] bg-[var(--m-surface)] text-left"
    >
      <img
        src={displaySrc}
        alt={label}
        onError={() => setFailed(true)}
        className="max-h-72 max-w-full object-contain"
      />
    </button>
  );
}

function transformMobileUrl(url: string): string {
  const trimmed = url.trim();
  if (/^(?:https?:|mailto:|file:|opc-file:|data:image\/)/i.test(trimmed)) return trimmed;
  if (trimmed.startsWith('#') || trimmed.startsWith('/')) return trimmed;
  return '';
}

export function MarkdownProse({
  content,
  onPreviewImage,
}: {
  content: string;
  onPreviewImage?: (src: string, title: string) => void;
}) {
  return (
    <div className="mobile-prose">
      <ReactMarkdown
        remarkPlugins={[remarkGfm, remarkMath]}
        rehypePlugins={[[rehypeKatex, { strict: 'ignore' }], rehypeHighlight]}
        urlTransform={transformMobileUrl}
        components={{
          pre: ({ children }) => <MobileCodeBlock>{children}</MobileCodeBlock>,
          table: ({ children }) => <MobileMarkdownTable>{children}</MobileMarkdownTable>,
          blockquote: ({ children }) => <MobileMarkdownBlockquote>{children}</MobileMarkdownBlockquote>,
          img: ({ src, alt }) => (
            <MobileMarkdownImage src={src} alt={alt} onPreview={onPreviewImage} />
          ),
          a({ href, children, ...rest }) {
            return (
              <a
                href={href}
                target="_blank"
                rel="noreferrer"
                className="font-medium text-[var(--m-accent-text)] underline decoration-[var(--m-accent)]/40 underline-offset-2"
                {...rest}
              >
                {children}
              </a>
            );
          },
        }}
      >
        {content}
      </ReactMarkdown>
    </div>
  );
}

export function ArtifactFileButton({
  block,
  onOpenPreview,
  onPreviewImage,
}: {
  block: Extract<ChatContentBlock, { type: 'file' }>;
  onOpenPreview: (source: DocPreviewSource, title: string) => void;
  onPreviewImage?: (src: string, title: string) => void;
}) {
  const fileName = block.name || block.source.relPath;
  const mediaKind = classifyMediaFileName(fileName);

  // If a worker delivered an image or video via a `file` block, render inline media + quick doc button cleanly!
  if (mediaKind) {
    return (
      <div className="space-y-1.5">
        <RemoteMediaBlock
          block={{
            type: mediaKind,
            source: block.source,
            alt: fileName,
            title: block.title || fileName,
          }}
          onPreview={onPreviewImage}
        />
        <button
          type="button"
          onClick={() => {
            void hapticTap('light');
            onOpenPreview(
              {
                kind: 'artifact',
                taskId: block.source.taskId,
                relPath: block.source.relPath,
              },
              fileName,
            );
          }}
          className="inline-flex items-center gap-1.5 rounded-lg px-1.5 py-0.5 text-[11px] font-medium text-[var(--m-ink-tertiary)] hover:text-[var(--m-ink)]"
        >
          <FileText size={12} />
          <span className="max-w-[220px] truncate">{fileName}</span>
        </button>
      </div>
    );
  }

  return (
    <button
      type="button"
      onClick={() => {
        void hapticTap('light');
        onOpenPreview(
          {
            kind: 'artifact',
            taskId: block.source.taskId,
            relPath: block.source.relPath,
          },
          fileName,
        );
      }}
      className="mobile-touch-target flex w-full max-w-sm items-center gap-3 rounded-2xl border border-[var(--m-border)] bg-[var(--m-surface)] px-3.5 py-2.5 text-left shadow-2xs transition hover:bg-[var(--m-surface-hover)]"
    >
      <span className="inline-flex size-9 shrink-0 items-center justify-center rounded-xl bg-[var(--m-accent-soft)] text-[var(--m-accent-text)]">
        <FileText size={18} />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[13px] font-semibold text-[var(--m-ink)]">{fileName}</span>
        <span className="block text-[11px] text-[var(--m-ink-tertiary)]">点击预览桌面交付成品</span>
      </span>
    </button>
  );
}

export function ApprovalBlockCard({
  block,
  canBrowserTakeover,
  onOpenTakeover,
}: {
  block: Extract<ChatContentBlock, { type: 'approval' }>;
  canBrowserTakeover: boolean;
  onOpenTakeover: () => void;
}) {
  const { bridge, refreshChat } = useRemote();
  const [busy, setBusy] = useState(false);

  const respond = async (allow: boolean, scope?: 'once' | 'task') => {
    setBusy(true);
    void hapticTap('medium');
    try {
      await bridge.call('threads.answer', {
        reportId: block.reportId,
        text: allow ? '手机端已允许' : '手机端已拒绝',
        allow,
        ...(scope ? { scope } : {}),
      });
      await refreshChat().catch(() => undefined);
    } finally {
      setBusy(false);
    }
  };

  const pending = block.state === 'pending';
  const isBrowserCard = Boolean(block.browser || /browser/i.test(block.tool));

  return (
    <div className="my-2 overflow-hidden rounded-2xl border border-[var(--m-border)] border-l-[3px] border-l-[var(--m-warning)] bg-[var(--m-surface)] p-3.5 shadow-[var(--m-shadow-card)]">
      <div className="flex items-start gap-2.5">
        <ShieldAlert size={18} className="mt-0.5 shrink-0 text-[var(--m-warning)]" />
        <div className="min-w-0 flex-1">
          <div className="text-[13.5px] font-semibold text-[var(--m-ink)]">{block.title}</div>
          {block.body ? (
            <p className="mt-1 whitespace-pre-wrap text-xs leading-relaxed text-[var(--m-ink-secondary)]">
              {block.body}
            </p>
          ) : null}
        </div>
      </div>

      {block.browser?.screenshot ? (
        <div className="mt-2.5">
          <RemoteMediaBlock
            block={{
              type: 'image',
              source: {
                type: 'artifact',
                taskId: block.browser.screenshot.taskId,
                relPath: block.browser.screenshot.relPath,
              },
              alt: '浏览器当前画面截图',
            }}
          />
        </div>
      ) : null}

      {pending ? (
        <div className="mt-3 flex flex-wrap gap-2">
          {isBrowserCard && canBrowserTakeover ? (
            <button
              type="button"
              onClick={onOpenTakeover}
              className="mobile-touch-target inline-flex flex-1 items-center justify-center gap-1.5 rounded-xl bg-[var(--m-primary-bg)] px-3 text-xs font-semibold text-[var(--m-primary-text)]"
            >
              <Globe size={15} />
              接管浏览器画面
            </button>
          ) : null}
          <button
            type="button"
            disabled={busy}
            onClick={() => void respond(true, 'once')}
            className="mobile-touch-target inline-flex flex-1 items-center justify-center gap-1 rounded-xl bg-[var(--m-accent)] px-3 text-xs font-semibold text-[var(--m-primary-text)] disabled:opacity-50"
          >
            <Check size={15} />
            {isBrowserCard ? '已完成，继续' : '允许本次'}
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => void respond(false)}
            className="mobile-touch-target inline-flex items-center justify-center rounded-xl border border-[var(--m-border)] bg-[var(--m-surface-muted)] px-3.5 text-xs font-medium text-[var(--m-danger)] disabled:opacity-50"
          >
            拒绝
          </button>
        </div>
      ) : (
        <div className="mt-2 text-[11px] font-medium text-[var(--m-ink-tertiary)]">
          状态：{block.state === 'allowed' ? '已允许执行' : '已拒绝'}
        </div>
      )}
    </div>
  );
}

export function QuestionBlockCard({ block }: { block: Extract<ChatContentBlock, { type: 'workflow' }> }) {
  const { bridge, refreshChat } = useRemote();
  const [answer, setAnswer] = useState('');
  const [sending, setSending] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!answer.trim()) return;
    setSending(true);
    void hapticTap('light');
    try {
      await bridge.call('threads.answer', { reportId: block.reportId, text: answer.trim() });
      setAnswer('');
      await refreshChat().catch(() => undefined);
    } finally {
      setSending(false);
    }
  };

  return (
    <div className="my-2 rounded-2xl border border-[var(--m-border)] border-l-[3px] border-l-[var(--m-accent)] bg-[var(--m-surface)] p-3.5 shadow-[var(--m-shadow-card)]">
      <div className="text-[13.5px] font-semibold text-[var(--m-ink)]">{block.title}</div>
      {block.body ? (
        <p className="mt-1 whitespace-pre-wrap text-xs leading-relaxed text-[var(--m-ink-secondary)]">
          {block.body}
        </p>
      ) : null}
      {block.state === 'pending' ? (
        <form onSubmit={(e) => void handleSubmit(e)} className="mt-2.5 flex gap-2">
          <input
            type="text"
            value={answer}
            onChange={(e) => setAnswer(e.target.value)}
            placeholder="输入你的回复…"
            className="mobile-touch-target min-w-0 flex-1 rounded-xl border border-[var(--m-border)] bg-[var(--m-bg)] px-3 text-sm text-[var(--m-ink)] outline-none focus:border-[var(--m-border-strong)]"
          />
          <button
            type="submit"
            disabled={sending || !answer.trim()}
            className="mobile-touch-target rounded-xl bg-[var(--m-primary-bg)] px-4 text-xs font-semibold text-[var(--m-primary-text)] disabled:opacity-40"
          >
            回复
          </button>
        </form>
      ) : (
        <div className="mt-1.5 text-[11px] font-medium text-[var(--m-ink-tertiary)]">已回复</div>
      )}
    </div>
  );
}

export function AssistantMessageFooter({
  plainText,
  onError,
}: {
  plainText: string;
  onError: (msg: string) => void;
}) {
  const { bridge } = useRemote();
  const [copied, setCopied] = useState(false);
  const [speaking, setSpeaking] = useState(false);
  const [loadingAudio, setLoadingAudio] = useState(false);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const objectUrlRef = useRef<string | null>(null);

  useEffect(() => {
    return () => {
      audioRef.current?.pause();
      if (objectUrlRef.current) URL.revokeObjectURL(objectUrlRef.current);
    };
  }, []);

  if (!plainText.trim()) return null;

  const handleCopy = () => {
    void navigator.clipboard?.writeText(plainText).catch(() => undefined);
    void hapticTap('light');
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1600);
  };

  const handleSpeak = async () => {
    if (speaking) {
      audioRef.current?.pause();
      setSpeaking(false);
      return;
    }
    setLoadingAudio(true);
    void hapticTap('light');
    try {
      const res = await bridge.call<{
        ok: boolean;
        audioBase64?: string;
        mimeType?: string;
        error?: string;
      }>('speech.synthesize', { text: plainText.slice(0, 1500) });
      if (!res.ok || !res.audioBase64) {
        onError(res.error || '语音合成未配置（请先在桌面端设置 → 模型 → Voice 配置语音输出）');
        return;
      }
      const bin = atob(res.audioBase64);
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i += 1) bytes[i] = bin.charCodeAt(i);
      const url = URL.createObjectURL(new Blob([bytes], { type: res.mimeType || 'audio/mpeg' }));
      if (objectUrlRef.current) URL.revokeObjectURL(objectUrlRef.current);
      objectUrlRef.current = url;
      const audio = new Audio(url);
      audioRef.current = audio;
      audio.onended = () => setSpeaking(false);
      audio.onerror = () => setSpeaking(false);
      setSpeaking(true);
      await audio.play();
    } catch (err) {
      onError(err instanceof Error ? err.message : String(err));
      setSpeaking(false);
    } finally {
      setLoadingAudio(false);
    }
  };

  return (
    <div className="mt-1.5 flex items-center gap-1 opacity-75">
      <button
        type="button"
        aria-label="复制消息内容"
        onClick={handleCopy}
        className="inline-flex min-h-[32px] items-center gap-1 rounded-lg px-2 text-[11px] font-medium text-[var(--m-ink-tertiary)] hover:bg-[var(--m-surface-hover)] hover:text-[var(--m-ink)]"
      >
        {copied ? <Check size={12} className="text-[var(--m-success)]" /> : <Copy size={12} />}
        {copied ? '已复制' : '复制'}
      </button>
      <button
        type="button"
        aria-label={speaking ? '停止朗读' : '语音朗读'}
        disabled={loadingAudio}
        onClick={() => void handleSpeak()}
        className="inline-flex min-h-[32px] items-center gap-1 rounded-lg px-2 text-[11px] font-medium text-[var(--m-ink-tertiary)] hover:bg-[var(--m-surface-hover)] hover:text-[var(--m-ink)] disabled:opacity-50"
      >
        {loadingAudio ? (
          <Loader2 size={12} className="animate-spin" />
        ) : speaking ? (
          <Square size={10} fill="currentColor" className="text-[var(--m-accent)]" />
        ) : (
          <Volume2 size={12} />
        )}
        {speaking ? '停止' : '朗读'}
      </button>
    </div>
  );
}
