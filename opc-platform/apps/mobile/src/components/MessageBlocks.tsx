import { useEffect, useRef, useState } from 'react';
import {
  Check,
  Copy,
  Eye,
  Film,
  Globe,
  Loader2,
  Maximize2,
  RefreshCw,
  ShieldAlert,
  Square,
  Volume2,
} from 'lucide-react';
import type { ChatAttachmentRef, ChatContentBlock } from '@opc/shared/domain';
import { formatFileSize } from '@opc/shared/fileIcons';
import type { DocPreviewSource } from '@opc/shared/ipc';
import { emitMobileBuddySignal } from '../app/buddySignals';
import { useRemote } from '../app/RemoteContext';
import { hapticTap } from '../native/androidBridge';
import { MarkdownProse } from '../shared/MarkdownProse';
import { MobileFileIcon } from '../shared/MobileFileIcon';
import { useRemoteMediaSource } from '../shared/useRemoteMedia';

export { MarkdownProse };

type MediaChatBlock = Extract<ChatContentBlock, { type: 'image' | 'video' | 'audio' }>;

const IMAGE_EXT_RE = /\.(png|jpe?g|webp|gif|bmp|svg|avif)$/i;
const VIDEO_EXT_RE = /\.(mp4|webm|ogv|mov|m4v)$/i;
const AUDIO_EXT_RE = /\.(mp3|wav|ogg|m4a|aac|flac)$/i;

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

/**
 * Resolves and renders images, videos, and audio clips synced from desktop history or live streams.
 * Supports signed LAN HTTP streaming, automatic token refresh, Chromium Blob fallback, and Relay E2EE RPC.
 */
export function RemoteMediaBlock({
  block,
  onPreview,
  embedded = false,
}: {
  block: MediaChatBlock;
  onPreview?: (src: string, title: string) => void;
  embedded?: boolean;
}) {
  const { bridge, connection } = useRemote();
  const isUrl = block.source.type === 'url';
  const url = isUrl ? (block.source as { type: 'url'; url: string }).url : undefined;
  const taskId = !isUrl ? (block.source as { type: 'artifact'; taskId: string; relPath: string }).taskId : undefined;
  const relPath = !isUrl ? (block.source as { type: 'artifact'; taskId: string; relPath: string }).relPath : undefined;
  const cacheKey = isUrl ? `${block.type}:url:${url}` : `${block.type}:artifact:${taskId}:${relPath}`;

  const { src, failed, handleMediaError, retryLoad } = useRemoteMediaSource({
    cacheKey,
    kind: block.type,
    url,
    taskId,
    relPath,
    bridge,
    connectionPhase: connection.phase,
  });

  const label = block.alt || block.title || (block.type === 'video' ? '视频' : block.type === 'audio' ? '音频' : '图片');

  if (failed) {
    return (
      <button
        type="button"
        onClick={retryLoad}
        className={
          embedded
            ? 'flex h-28 w-full flex-col items-center justify-center gap-1.5 bg-[var(--m-surface-muted)]/60 px-3 text-center text-xs text-[var(--m-ink-tertiary)]'
            : 'inline-flex items-center gap-2 rounded-xl border border-[var(--m-border)] bg-[var(--m-surface-muted)] px-3 py-2 text-xs text-[var(--m-ink-tertiary)]'
        }
      >
        <span className="inline-flex items-center gap-1.5">
          {block.type === 'video' ? <Film size={14} /> : <RefreshCw size={13} />}
          <span>{embedded ? '预览暂未加载，点击重试' : `${label} 暂不可预览（点击重试）`}</span>
        </span>
      </button>
    );
  }
  if (!src) {
    return (
      <div
        aria-label={`加载${label}`}
        className={
          embedded
            ? 'h-40 w-full animate-pulse bg-[var(--m-surface-muted)]'
            : 'h-44 w-60 animate-pulse rounded-2xl bg-[var(--m-surface-muted)]'
        }
      />
    );
  }

  if (block.type === 'video') {
    return (
      <div
        className={
          embedded
            ? 'overflow-hidden bg-black/95'
            : 'overflow-hidden rounded-2xl border border-[var(--m-border)] bg-black/95 shadow-[var(--m-shadow-card)]'
        }
      >
        <video
          controls
          playsInline
          preload="metadata"
          src={src}
          onError={handleMediaError}
          className="max-h-80 w-full object-contain"
        >
          {label}
        </video>
      </div>
    );
  }

  if (block.type === 'audio') {
    return (
      <div
        className={
          embedded
            ? 'bg-[var(--m-surface)] p-2.5'
            : 'rounded-2xl border border-[var(--m-border)] bg-[var(--m-surface)] p-2.5'
        }
      >
        {!embedded && block.title ? (
          <div className="mb-1.5 truncate text-xs font-medium text-[var(--m-ink-secondary)]">
            {block.title}
          </div>
        ) : null}
        <audio
          controls
          preload="metadata"
          src={src}
          onError={handleMediaError}
          className="w-full max-w-sm"
        />
      </div>
    );
  }

  return (
    <button
      type="button"
      onClick={() => onPreview?.(src, label)}
      className={
        embedded
          ? 'group relative block w-full overflow-hidden bg-[var(--m-surface-muted)]/35 text-left'
          : 'group relative block max-w-full overflow-hidden rounded-2xl border border-[var(--m-border)] bg-[var(--m-surface)] text-left shadow-[var(--m-shadow-card)]'
      }
    >
      <img
        src={src}
        alt={label}
        onError={handleMediaError}
        className={embedded ? 'max-h-72 w-full object-contain' : 'max-h-80 max-w-full object-contain'}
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
 * message attachments (`msg.attachments`), falling back cleanly to a desktop-parity attachment card for docs.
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
  const missing = attachment.availability === 'missing';
  const mediaKind = missing ? null : classifyMediaFileName(attachment.name, attachment.mimeType);
  const cacheKey = mediaKind ? `att:${mediaKind}:${messageId}:${attachment.id}` : null;

  const { src, failed, handleMediaError } = useRemoteMediaSource({
    enabled: Boolean(mediaKind),
    cacheKey,
    kind: mediaKind ?? undefined,
    messageId,
    attachmentId: attachment.id,
    conversationId,
    bridge,
    connectionPhase: connection.phase,
  });

  if (mediaKind && !failed && !src && connection.phase === 'connected') {
    return (
      <div
        aria-label={`加载 ${attachment.name}`}
        className="h-36 w-52 animate-pulse rounded-2xl bg-[var(--m-surface-muted)]"
      />
    );
  }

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
          onError={handleMediaError}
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
          onError={handleMediaError}
          className="max-h-64 w-full object-contain"
        >
          {attachment.name}
        </video>
      </div>
    );
  }

  if (mediaKind === 'audio' && src && !failed) {
    return (
      <div className="w-full max-w-[280px] rounded-2xl border border-[var(--m-border)] bg-[var(--m-surface)] p-2.5 text-[var(--m-ink)] shadow-[var(--m-shadow-card)]">
        <div className="mb-1.5 truncate text-xs font-semibold text-[var(--m-ink)]">
          {attachment.name}
        </div>
        <audio controls preload="metadata" src={src} onError={handleMediaError} className="w-full" />
      </div>
    );
  }

  const sizeLabel = formatFileSize(attachment.size);
  if (missing) {
    return (
      <div className="buddy-sent-attachment buddy-sent-attachment-missing">
        <span className="buddy-sent-attachment-icon">
          <MobileFileIcon fileName={attachment.name} className="h-[28px] w-[26px]" />
        </span>
        <span className="buddy-sent-attachment-meta">
          <span className="buddy-sent-attachment-name" title={attachment.name}>{attachment.name}</span>
          <span className="buddy-sent-attachment-detail">{sizeLabel} · 文件不可用</span>
        </span>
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
      className="buddy-sent-attachment transition-colors hover:border-[var(--m-border-strong)] hover:bg-[var(--m-surface-hover)]"
    >
      <span className="buddy-sent-attachment-icon">
        <MobileFileIcon fileName={attachment.name} className="h-[28px] w-[26px]" />
      </span>
      <span className="buddy-sent-attachment-meta">
        <span className="buddy-sent-attachment-name" title={attachment.name}>{attachment.name}</span>
        <span className="buddy-sent-attachment-detail">{sizeLabel}</span>
      </span>
    </button>
  );
}

export type GroupedChatContentItem =
  | {
      kind: 'files';
      items: Array<{ block: Extract<ChatContentBlock, { type: 'file' }>; index: number }>;
      startIndex: number;
    }
  | { kind: 'single'; block: ChatContentBlock; index: number };

/** Groups consecutive `file` blocks so multi-file message artifacts can render 2-up per row. */
export function groupChatContentBlocks(
  blocks: readonly ChatContentBlock[],
): GroupedChatContentItem[] {
  const groups: GroupedChatContentItem[] = [];
  for (let index = 0; index < blocks.length; index += 1) {
    const block = blocks[index]!;
    if (block.type === 'file') {
      const last = groups[groups.length - 1];
      if (last && last.kind === 'files') {
        last.items.push({ block, index });
      } else {
        groups.push({ kind: 'files', items: [{ block, index }], startIndex: index });
      }
    } else {
      groups.push({ kind: 'single', block, index });
    }
  }
  return groups;
}

export function ArtifactFileButton({
  block,
  compact = false,
  onOpenPreview,
}: {
  block: Extract<ChatContentBlock, { type: 'file' }>;
  compact?: boolean;
  onOpenPreview: (source: DocPreviewSource, title: string) => void;
}) {
  const rawName = block.name || block.source.relPath;
  const fileName = rawName.split(/[\\/]/).pop() || rawName;
  const extension = fileName.includes('.') ? fileName.split('.').pop() : undefined;
  const subtitle =
    block.title && block.title.trim() && block.title.trim() !== fileName
      ? block.title.trim()
      : block.source.relPath;

  const openDoc = () => {
    void hapticTap('light');
    onOpenPreview(
      {
        kind: 'artifact',
        taskId: block.source.taskId,
        relPath: block.source.relPath,
      },
      fileName,
    );
  };

  return (
    <button
      type="button"
      onClick={openDoc}
      className={
        compact
          ? 'mobile-touch-target flex w-full min-w-0 items-center gap-2 rounded-xl border border-[var(--m-border)] bg-[var(--m-surface)] px-2.5 py-2 text-left shadow-[var(--m-shadow-card)] transition hover:border-[var(--m-border-strong)] hover:bg-[var(--m-surface-hover)]'
          : 'mobile-touch-target flex w-full max-w-[320px] items-center gap-2.5 rounded-xl border border-[var(--m-border)] bg-[var(--m-surface)] px-3 py-2 text-left shadow-[var(--m-shadow-card)] transition hover:border-[var(--m-border-strong)] hover:bg-[var(--m-surface-hover)]'
      }
    >
      <MobileFileIcon
        fileName={fileName}
        extension={extension}
        className={compact ? 'h-6 w-[22px]' : 'h-7 w-[26px]'}
      />
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[12px] font-semibold leading-tight text-[var(--m-ink)]">
          {fileName}
        </span>
        <span className="block truncate text-[10.5px] leading-tight text-[var(--m-ink-tertiary)]">
          {subtitle}
        </span>
      </span>
      {compact ? null : (
        <Eye size={14} className="shrink-0 text-[var(--m-ink-quaternary)]" aria-hidden="true" />
      )}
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
    <div className="my-2 overflow-hidden rounded-[18px] border border-dashed border-[var(--m-border-strong)] bg-[var(--m-surface)]/80 p-3.5">
      <div className="flex items-start gap-2.5">
        <ShieldAlert size={17} className="mt-0.5 shrink-0 text-[var(--m-warning)]" />
        <div className="min-w-0 flex-1">
          <div className="text-[14px] font-semibold text-[var(--m-ink)]">{block.title}</div>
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

      {block.douyin?.qrImage ? (
        <div className="mt-2.5 flex justify-center rounded-xl bg-white p-2">
          <RemoteMediaBlock
            block={{
              type: 'image',
              source: {
                type: 'artifact',
                taskId: block.douyin.qrImage.taskId,
                relPath: block.douyin.qrImage.relPath,
              },
              alt: '抖音扫码登录二维码',
            }}
          />
        </div>
      ) : null}

      {block.douyin?.verificationUrl ? (
        <a
          href={block.douyin.verificationUrl}
          target="_blank"
          rel="noreferrer"
          className="mt-2 block break-all rounded-xl border border-[var(--m-border)] bg-[var(--m-surface-muted)] px-3 py-2 font-mono text-[11px] text-[var(--m-accent-text)] underline"
        >
          {block.douyin.verificationUrl}
        </a>
      ) : null}

      {block.douyin?.commandPreview ? (
        <p className="mt-2 break-all rounded-xl border border-[var(--m-border)] bg-[var(--m-surface-muted)] px-3 py-2 font-mono text-[11px] text-[var(--m-ink)]">
          {block.douyin.commandPreview}
        </p>
      ) : null}

      {block.douyin?.mediaPreview ? (
        <div className="mt-2">
          <RemoteMediaBlock
            block={{
              type: block.douyin.mediaPreview.kind,
              source: {
                type: 'artifact',
                taskId: block.douyin.mediaPreview.taskId,
                relPath: block.douyin.mediaPreview.relPath,
              },
              alt: block.douyin.mediaPreview.relPath,
            }}
          />
        </div>
      ) : null}

      {block.douyin?.dryRunOutput ? (
        <pre className="mt-2 max-h-40 overflow-auto whitespace-pre-wrap break-all rounded-xl border border-[var(--m-border)] bg-[var(--m-surface-muted)] px-3 py-2 font-mono text-[11px] text-[var(--m-ink-secondary)]">
          {block.douyin.dryRunOutput}
        </pre>
      ) : null}

      {pending ? (
        <div className="mt-3 flex flex-wrap gap-2">
          {isBrowserCard && canBrowserTakeover ? (
            <button
              type="button"
              onClick={onOpenTakeover}
              className="mobile-touch-target inline-flex flex-1 items-center justify-center gap-1.5 rounded-full bg-[var(--m-primary-bg)] px-3.5 text-xs font-semibold text-[var(--m-primary-text)]"
            >
              <Globe size={15} />
              接管浏览器画面
            </button>
          ) : null}
          <button
            type="button"
            disabled={busy}
            onClick={() => void respond(true, 'once')}
            className="mobile-touch-target inline-flex flex-1 items-center justify-center gap-1 rounded-full bg-[var(--m-ink)] px-3.5 text-xs font-semibold text-[var(--m-bg)] disabled:opacity-50"
          >
            <Check size={15} />
            {block.douyin?.action === 'write'
              ? '确认执行（仅本次）'
              : isBrowserCard || block.douyin?.action === 'takeover'
                ? '已完成，继续'
                : '允许本次'}
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => void respond(false)}
            className="mobile-touch-target inline-flex items-center justify-center rounded-full bg-[var(--m-surface-muted)] px-4 text-xs font-medium text-[var(--m-danger)] disabled:opacity-50"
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
    <div className="my-2 rounded-[18px] border border-dashed border-[var(--m-border-strong)] bg-[var(--m-surface)]/80 p-3.5">
      <div className="text-[14px] font-semibold text-[var(--m-ink)]">{block.title}</div>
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
            className="mobile-touch-target min-w-0 flex-1 rounded-full bg-[var(--m-bg)] px-4 text-sm text-[var(--m-ink)] outline-none"
          />
          <button
            type="submit"
            disabled={sending || !answer.trim()}
            className="mobile-touch-target rounded-full bg-[var(--m-primary-bg)] px-4 text-xs font-semibold text-[var(--m-primary-text)] disabled:opacity-40"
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
    emitMobileBuddySignal({ kind: 'tts', speaking });
    return () => {
      if (speaking) emitMobileBuddySignal({ kind: 'tts', speaking: false });
    };
  }, [speaking]);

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
