import { useRef, useState, type ReactNode } from 'react';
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
  Info,
  Lightbulb,
  ShieldAlert,
  Sparkles,
  Table2,
  WrapText,
} from 'lucide-react';
import { useRemote } from '../app/RemoteContext';
import { hapticTap } from '../native/androidBridge';
import { useRemoteMediaSource } from './useRemoteMedia';

const COLLAPSE_LINE_THRESHOLD = 26;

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
  const cacheKey = raw && canProxy && !isData ? `md-img:${raw}` : null;
  const { src: proxied, failed: proxyFailed, handleMediaError } = useRemoteMediaSource({
    enabled: Boolean(cacheKey),
    cacheKey,
    kind: 'image',
    url: canProxy ? raw : undefined,
    directFallbackUrl: raw.startsWith('https://') ? raw : undefined,
    bridge,
    connectionPhase: connection.phase,
  });
  const [directFailed, setDirectFailed] = useState(false);

  const failed = isData ? directFailed : canProxy ? proxyFailed : directFailed;

  if (!raw || failed) {
    return (
      <span className="inline-flex items-center gap-1 rounded-lg bg-[var(--m-surface-muted)] px-2 py-0.5 text-xs text-[var(--m-ink-tertiary)]">
        {alt || '图片加载失败'}
      </span>
    );
  }
  if (!isData && canProxy && !proxied) {
    return <span className="inline-block h-24 w-36 animate-pulse rounded-xl bg-[var(--m-surface-muted)]" />;
  }
  const displaySrc = isData ? raw : canProxy ? proxied || raw : raw;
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
        onError={() => {
          if (canProxy && !isData) {
            handleMediaError();
          } else {
            setDirectFailed(true);
          }
        }}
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

/** Rich Markdown renderer shared across chat messages and document previews. */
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
