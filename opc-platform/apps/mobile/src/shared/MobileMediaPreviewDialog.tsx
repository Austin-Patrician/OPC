import { useCallback, useEffect, useId, useRef, useState, type CSSProperties } from 'react';
import {
  Download,
  Loader2,
  MoreHorizontal,
  Pin,
  PinOff,
  Play,
  RefreshCw,
  Share2,
  Trash2,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { useRemote } from '../app/RemoteContext';
import { hapticTap } from '../native/androidBridge';
import {
  formatMediaDuration,
  shareOrCopyItem,
  triggerFileDownload,
} from './mobileFileActions';
import { useMobileI18n } from './mobileI18n';
import { useRemoteMediaSource } from './useRemoteMedia';

export interface MobileMediaPreviewItem {
  key: string;
  kind: 'image' | 'video' | 'audio';
  title: string;
  subtitle?: string;
  cacheKey: string;
  url?: string;
  taskId?: string;
  relPath?: string;
  messageId?: string;
  attachmentId?: string;
  conversationId?: string;
}

interface MobileMediaPreviewDialogProps {
  item: MobileMediaPreviewItem | null;
  pinned?: boolean;
  onTogglePin?: () => void;
  onDelete?: (item: MobileMediaPreviewItem) => void;
  onClose: () => void;
}

export function MobileMediaPreviewDialog({
  item,
  pinned = false,
  onTogglePin,
  onDelete,
  onClose,
}: MobileMediaPreviewDialogProps) {
  const { bridge, connection } = useRemote();
  const { t } = useMobileI18n();
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const toastTimerRef = useRef<number | null>(null);
  const titleId = useId();

  const [menuOpen, setMenuOpen] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [muted, setMuted] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [toast, setToast] = useState<string | null>(null);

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
      if (toastTimerRef.current !== null && typeof window !== 'undefined') {
        window.clearTimeout(toastTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!item) {
      if (dialog?.open) {
        dialog.close();
        dialog.returnValue = '';
      }
      setMenuOpen(false);
      setPlaying(false);
      setCurrentTime(0);
      setDuration(0);
      return;
    }
    setMenuOpen(false);
    setPlaying(false);
    setMuted(false);
    setCurrentTime(0);
    setDuration(0);
    if (dialog && !dialog.open) {
      dialog.showModal();
    }
  }, [item]);

  const { src, failed, handleMediaError, retryLoad } = useRemoteMediaSource({
    enabled: Boolean(item),
    cacheKey: item?.cacheKey ?? null,
    kind: item?.kind,
    url: item?.url,
    taskId: item?.taskId,
    relPath: item?.relPath,
    messageId: item?.messageId,
    attachmentId: item?.attachmentId,
    conversationId: item?.conversationId,
    bridge,
    connectionPhase: connection.phase,
  });

  const handleDownload = async () => {
    setMenuOpen(false);
    if (!item || !src) {
      showToast(t('媒体尚未加载完成', 'Media is still loading'));
      return;
    }
    void hapticTap('light');
    const ok = await triggerFileDownload({ url: src, fileName: item.title });
    showToast(ok ? t('开始下载', 'Download started') : t('下载失败', 'Download failed'));
  };

  const handleShare = async () => {
    setMenuOpen(false);
    if (!item) return;
    void hapticTap('light');
    const res = await shareOrCopyItem({
      title: item.title,
      url: src ?? undefined,
    });
    if (res === 'copied') showToast(t('已复制分享内容', 'Copied share content'));
    else if (res === 'failed') showToast(t('当前环境不支持分享', 'Sharing unavailable'));
  };

  const handlePin = () => {
    setMenuOpen(false);
    if (!onTogglePin) return;
    void hapticTap('light');
    onTogglePin();
    showToast(pinned ? t('已取消置顶', 'Unpinned') : t('已置顶到产出库', 'Pinned to Library'));
  };

  const togglePlay = () => {
    const video = videoRef.current;
    if (!video) return;
    void hapticTap('light');
    if (video.paused || video.ended) {
      void video.play().catch(() => undefined);
    } else {
      video.pause();
    }
  };

  const handleScrub = (nextValue: number) => {
    setCurrentTime(nextValue);
    if (videoRef.current && Number.isFinite(nextValue)) {
      videoRef.current.currentTime = nextValue;
    }
  };

  const pct = duration > 0 ? Math.min(100, Math.max(0, (currentTime / duration) * 100)) : 0;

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
      <h1 id={titleId} className="sr-only">
        {item?.title || t('媒体预览', 'Media Preview')}
      </h1>

      {/* Meta Muse Top Floating Bar: Left Circular X + Right Joined [Download | •••] Pill */}
      <header className="mobile-safe-top relative z-20 flex shrink-0 items-center justify-between px-4 pt-1 pb-2">
        <button
          type="button"
          aria-label={t('关闭媒体预览', 'Close media preview')}
          onClick={() => {
            void hapticTap('light');
            onClose();
          }}
          className="m-float-btn inline-flex size-[44px] items-center justify-center rounded-full text-[var(--m-ink)] transition active:scale-95"
        >
          <X size={20} strokeWidth={2} />
        </button>

        <div className="m-float-pill inline-flex h-[44px] items-center rounded-full px-1">
          <button
            type="button"
            aria-label={t('下载媒体', 'Download media')}
            onClick={() => void handleDownload()}
            className="inline-flex h-[38px] w-[42px] items-center justify-center rounded-full text-[var(--m-ink)] transition active:bg-[var(--m-surface-hover)]"
          >
            <Download size={19} strokeWidth={1.9} />
          </button>
          <button
            type="button"
            aria-label={t('更多媒体操作', 'More media actions')}
            aria-expanded={menuOpen}
            onClick={() => {
              void hapticTap('light');
              setMenuOpen((v) => !v);
            }}
            className="inline-flex h-[38px] w-[42px] items-center justify-center rounded-full text-[var(--m-ink)] transition active:bg-[var(--m-surface-hover)]"
          >
            <MoreHorizontal size={19} strokeWidth={2} />
          </button>
        </div>
      </header>

      {/* Center Media Showcase */}
      <div className="relative flex min-h-0 flex-1 items-center justify-center px-5 pb-10">
        {!item ? null : failed ? (
          <div className="flex max-w-xs flex-col items-center gap-3 rounded-[24px] border border-[var(--m-border)] bg-[var(--m-surface)] p-6 text-center shadow-[var(--m-shadow-card)]">
            <p className="text-sm text-[var(--m-ink-secondary)]">
              {t('媒体加载失败，请重试', 'Failed to load media. Please retry.')}
            </p>
            <button
              type="button"
              onClick={retryLoad}
              className="inline-flex items-center gap-1.5 rounded-full bg-[var(--m-primary-bg)] px-4 py-2 text-xs font-semibold text-[var(--m-primary-text)]"
            >
              <RefreshCw size={14} />
              {t('重新加载', 'Reload')}
            </button>
          </div>
        ) : !src ? (
          <div className="flex flex-col items-center gap-2.5 text-sm text-[var(--m-ink-tertiary)]">
            <Loader2 size={22} className="animate-spin" />
            <span>{t('正在加载媒体…', 'Loading media…')}</span>
          </div>
        ) : item.kind === 'video' ? (
          <div className="relative w-full max-w-lg overflow-hidden rounded-[22px] bg-black shadow-[0_14px_38px_rgba(0,0,0,0.16)]">
            <video
              ref={videoRef}
              src={src}
              playsInline
              muted={muted}
              onClick={togglePlay}
              onPlay={() => setPlaying(true)}
              onPause={() => setPlaying(false)}
              onEnded={() => setPlaying(false)}
              onLoadedMetadata={(e) => {
                const dur = e.currentTarget.duration;
                if (Number.isFinite(dur) && dur > 0) setDuration(dur);
              }}
              onTimeUpdate={(e) => {
                setCurrentTime(e.currentTarget.currentTime);
              }}
              onError={handleMediaError}
              className="max-h-[70dvh] w-full bg-black object-contain"
            />
            {!playing ? (
              <button
                type="button"
                aria-label={t('播放视频', 'Play video')}
                onClick={togglePlay}
                className="absolute inset-0 m-auto flex size-14 items-center justify-center rounded-full bg-black/45 text-white backdrop-blur-xs transition active:scale-95"
              >
                <Play size={26} fill="white" className="translate-x-0.5 text-white" />
              </button>
            ) : null}

            {/* Clean Meta Muse Bottom Overlay Scrubber */}
            <div className="absolute inset-x-0 bottom-0 flex items-center gap-3 bg-gradient-to-t from-black/70 via-black/30 to-transparent px-4 pt-8 pb-3">
              <span className="shrink-0 text-[13px] font-medium text-white tabular-nums">
                {formatMediaDuration(currentTime)}
              </span>
              <input
                type="range"
                min={0}
                max={duration > 0 ? duration : 0}
                step={0.1}
                value={Math.min(currentTime, duration || 0)}
                disabled={duration <= 0}
                aria-label={t('视频进度', 'Video progress')}
                onChange={(e) => handleScrub(Number(e.target.value))}
                style={{ '--scrub-pct': `${pct}%` } as CSSProperties}
                className="m-video-scrubber min-w-0 flex-1"
              />
              <button
                type="button"
                aria-label={muted ? t('取消静音', 'Unmute') : t('静音', 'Mute')}
                onClick={() => {
                  const next = !muted;
                  setMuted(next);
                  if (videoRef.current) videoRef.current.muted = next;
                }}
                className="inline-flex size-8 shrink-0 items-center justify-center rounded-full text-white transition active:scale-90"
              >
                {muted ? <VolumeX size={20} /> : <Volume2 size={20} />}
              </button>
            </div>
          </div>
        ) : item.kind === 'image' ? (
          <img
            src={src}
            alt={item.title}
            onError={handleMediaError}
            className="max-h-[76dvh] max-w-full rounded-[22px] object-contain shadow-[0_8px_28px_rgba(0,0,0,0.08)]"
          />
        ) : (
          <div className="w-full max-w-sm rounded-[26px] border border-[var(--m-border)] bg-[var(--m-surface)] p-6 text-center shadow-[var(--m-shadow-card)]">
            <div className="mx-auto flex size-16 items-center justify-center rounded-full bg-[var(--m-surface-muted)] text-[var(--m-ink)]">
              <Volume2 size={28} />
            </div>
            <div className="mt-4 truncate text-[16px] font-semibold text-[var(--m-ink)]">
              {item.title}
            </div>
            {item.subtitle ? (
              <div className="mt-1 truncate text-[13px] text-[var(--m-ink-tertiary)]">
                {item.subtitle}
              </div>
            ) : null}
            <audio
              controls
              src={src}
              onError={handleMediaError}
              className="mt-5 w-full"
            />
          </div>
        )}
      </div>

      {/* Floating More Menu Inside <dialog> Top Layer */}
      {menuOpen ? (
        <>
          <div
            aria-hidden="true"
            onClick={() => setMenuOpen(false)}
            className="fixed inset-0 z-30"
          />
          <div
            role="menu"
            aria-label={t('媒体更多操作', 'Media actions menu')}
            className="fixed top-[calc(max(0.5rem,env(safe-area-inset-top,0px))+3.5rem)] right-4 z-40 w-[220px] rounded-[26px] border border-[var(--m-border)] bg-[var(--m-surface)] p-2 shadow-[var(--m-shadow-popover)]"
          >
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
                retryLoad();
              }}
              className="flex h-11 w-full items-center gap-3 rounded-2xl px-3 text-left text-[15px] font-medium text-[var(--m-ink)] transition active:bg-[var(--m-surface-hover)]"
            >
              <RefreshCw size={18} strokeWidth={1.85} className="text-[var(--m-ink-secondary)]" />
              <span>{t('重新加载', 'Reload')}</span>
            </button>
            {onDelete && item ? (
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setMenuOpen(false);
                  void hapticTap('light');
                  onDelete(item);
                }}
                className="flex h-11 w-full items-center gap-3 rounded-2xl px-3 text-left text-[15px] font-medium text-[var(--m-danger)] transition active:bg-red-500/10"
              >
                <Trash2 size={18} strokeWidth={1.85} />
                <span>
                  {item.taskId && item.relPath
                    ? t('移到回收站', 'Move to Trash')
                    : t('从产出库移除', 'Remove from Library')}
                </span>
              </button>
            ) : null}
            {item?.subtitle || item?.title ? (
              <div className="mt-1 border-t border-[var(--m-border)] px-3 pt-2 pb-1">
                <div className="truncate text-[11.5px] font-medium text-[var(--m-ink-tertiary)]">
                  {item.title}
                </div>
                {item.subtitle ? (
                  <div className="truncate text-[11px] text-[var(--m-ink-quaternary)]">
                    {item.subtitle}
                  </div>
                ) : null}
              </div>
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
