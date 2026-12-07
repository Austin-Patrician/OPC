import {
  memo,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import {
  ArrowUpDown,
  Check,
  CheckSquare,
  Copy,
  Download,
  ExternalLink,
  Eye,
  FolderOpen,
  Image as ImageIcon,
  Maximize2,
  MoreHorizontal,
  MoreVertical,
  Pin,
  PinOff,
  Play,
  RefreshCw,
  Search,
  Trash2,
  Volume2,
  X,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { Conversation, WorkTask } from '@opc/shared/domain';
import { formatFileSize } from '@opc/shared/fileIcons';
import type { DocPreviewSource } from '@opc/shared/ipc';
import { buildLibraryDeleteConfirmPayload, executeLibraryDeletion } from '@opc/shared';
import { mediaUrlCache } from '@/features/chat/lib/renderCache';
import { EMPTY_SNAPSHOT, getChatTransport, type ChatTransport } from '@/shared/api/chatTransport';
import { getWorkTransport, type WorkTransport } from '@/shared/api/workTransport';
import { getFileIcon } from '@/shared/file-icon/file-icons';
import { cn } from '@/shared/lib/cn';
import { copyTextToClipboard } from '@/shared/lib/clipboard';
import { openDocPreview } from '@/shared/model/docPreviewStore';
import {
  collectLibraryEntries,
  filterAndSortFiles,
  filterAndSortMedia,
  isLibraryTaskArtifact,
  readLibraryHiddenKeys,
  readLibraryPins,
  writeLibraryHiddenKeys,
  writeLibraryPins,
  type LibraryFileEntry,
  type LibraryMediaEntry,
  type LibrarySortMode,
  type LibrarySourceLabels,
  type LibraryTab,
} from '../model/libraryEntries';
import {
  DesktopMediaPreviewDialog,
  useDesktopMediaSource,
} from './DesktopMediaPreviewDialog';
import {
  LibraryDeleteConfirmDialog,
  type LibraryDeleteConfirmPayload,
} from './LibraryDeleteConfirmDialog';

const EMPTY_TASKS: readonly WorkTask[] = [];
const noopSubscribe = () => () => undefined;
const emptyChatSnapshot = () => EMPTY_SNAPSHOT;
const emptyWorkSnapshot = () => EMPTY_TASKS;

function tryGetChatTransport(): ChatTransport | null {
  try {
    return getChatTransport();
  } catch {
    return null;
  }
}

function tryGetWorkTransport(): WorkTransport | null {
  try {
    return getWorkTransport();
  } catch {
    return null;
  }
}

function useDismissibleMenu(open: boolean, onClose: () => void) {
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return undefined;
    const onPointerDown = (event: PointerEvent) => {
      if (!containerRef.current?.contains(event.target as Node)) {
        onClose();
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        onClose();
      }
    };
    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [onClose, open]);

  return containerRef;
}

function LibraryFileRowMenu({
  item,
  pinned,
  onPreview,
  onSaveAs,
  onReveal,
  onOpenExternal,
  onTogglePin,
  onCopyName,
  onDelete,
}: {
  item: LibraryFileEntry;
  pinned: boolean;
  onPreview: () => void;
  onSaveAs: () => void;
  onReveal: () => void;
  onOpenExternal: () => void;
  onTogglePin: () => void;
  onCopyName: () => void;
  onDelete: () => void;
}) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const closeMenu = useCallback(() => setOpen(false), []);
  const menuRef = useDismissibleMenu(open, closeMenu);
  const canReveal = Boolean((item.taskId && item.relPath) || item.localPath);
  const isArtifact = isLibraryTaskArtifact(item);

  return (
    <div ref={menuRef} className="relative shrink-0">
      <button
        type="button"
        aria-label={t('library.actions.moreFor', { name: item.name })}
        aria-expanded={open}
        onClick={(e) => {
          e.stopPropagation();
          setOpen((prev) => !prev);
        }}
        className="inline-flex size-9 items-center justify-center rounded-full text-ink-tertiary transition hover:bg-surface-hover hover:text-ink"
      >
        <MoreVertical size={17} strokeWidth={1.85} />
      </button>

      {open ? (
        <div
          role="menu"
          aria-label={t('library.actions.menuFor', { name: item.name })}
          onClick={(e) => e.stopPropagation()}
          className="absolute right-0 top-10 z-30 w-[212px] rounded-2xl border border-line bg-surface p-1.5 shadow-popover"
        >
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              closeMenu();
              onPreview();
            }}
            className="flex h-9.5 w-full items-center gap-2.5 rounded-xl px-3 text-left text-[13.5px] font-medium text-ink transition hover:bg-surface-hover"
          >
            <Eye size={15} strokeWidth={1.85} className="text-ink-secondary" />
            <span>{t('library.actions.preview')}</span>
          </button>
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              closeMenu();
              onSaveAs();
            }}
            className="flex h-9.5 w-full items-center gap-2.5 rounded-xl px-3 text-left text-[13.5px] font-medium text-ink transition hover:bg-surface-hover"
          >
            <Download size={15} strokeWidth={1.85} className="text-ink-secondary" />
            <span>{t('library.actions.saveAs')}</span>
          </button>
          {canReveal ? (
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                closeMenu();
                onReveal();
              }}
              className="flex h-9.5 w-full items-center gap-2.5 rounded-xl px-3 text-left text-[13.5px] font-medium text-ink transition hover:bg-surface-hover"
            >
              <FolderOpen size={15} strokeWidth={1.85} className="text-ink-secondary" />
              <span>{t('library.actions.revealInFolder')}</span>
            </button>
          ) : null}
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              closeMenu();
              onOpenExternal();
            }}
            className="flex h-9.5 w-full items-center gap-2.5 rounded-xl px-3 text-left text-[13.5px] font-medium text-ink transition hover:bg-surface-hover"
          >
            <ExternalLink size={15} strokeWidth={1.85} className="text-ink-secondary" />
            <span>{t('library.actions.openExternal')}</span>
          </button>

          <div className="mx-2 my-1 h-px bg-line" />

          <button
            type="button"
            role="menuitem"
            onClick={() => {
              closeMenu();
              onTogglePin();
            }}
            className="flex h-9.5 w-full items-center gap-2.5 rounded-xl px-3 text-left text-[13.5px] font-medium text-ink transition hover:bg-surface-hover"
          >
            {pinned ? (
              <PinOff size={15} strokeWidth={1.85} className="text-ink-secondary" />
            ) : (
              <Pin size={15} strokeWidth={1.85} className="text-ink-secondary" />
            )}
            <span>{pinned ? t('library.actions.unpin') : t('library.actions.pin')}</span>
          </button>
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              closeMenu();
              onCopyName();
            }}
            className="flex h-9.5 w-full items-center gap-2.5 rounded-xl px-3 text-left text-[13.5px] font-medium text-ink transition hover:bg-surface-hover"
          >
            <Copy size={15} strokeWidth={1.85} className="text-ink-secondary" />
            <span>{t('library.actions.copyName')}</span>
          </button>

          <div className="mx-2 my-1 h-px bg-line" />

          <button
            type="button"
            role="menuitem"
            onClick={() => {
              closeMenu();
              onDelete();
            }}
            className="flex h-9.5 w-full items-center gap-2.5 rounded-xl px-3 text-left text-[13.5px] font-medium text-danger transition hover:bg-danger/10"
          >
            <Trash2 size={15} strokeWidth={1.85} />
            <span>
              {isArtifact
                ? t('library.actions.moveToTrash')
                : t('library.actions.removeFromLibrary')}
            </span>
          </button>
        </div>
      ) : null}
    </div>
  );
}

const LibraryMediaTile = memo(function LibraryMediaTile({
  item,
  pinned,
  selectMode,
  selected,
  onSelect,
  onToggleSelect,
  onRequestDelete,
}: {
  item: LibraryMediaEntry;
  pinned: boolean;
  selectMode: boolean;
  selected: boolean;
  onSelect: (item: LibraryMediaEntry) => void;
  onToggleSelect: (key: string) => void;
  onRequestDelete: (item: LibraryMediaEntry) => void;
}) {
  const { t } = useTranslation();
  const { src, loading, failed, handleMediaError } = useDesktopMediaSource({
    enabled: true,
    cacheKey: item.cacheKey,
    kind: item.kind,
    url: item.url,
    taskId: item.taskId,
    relPath: item.relPath,
    messageId: item.messageId,
    attachmentId: item.attachmentId,
    conversationId: item.conversationId,
  });

  const mediaTypeLabel =
    item.kind === 'video'
      ? t('library.sources.video')
      : item.kind === 'audio'
        ? t('library.sources.audio')
        : t('library.sources.image');

  return (
    <div
      className={cn(
        'group relative aspect-square w-full overflow-hidden rounded-[20px] border bg-surface-muted transition',
        selected
          ? 'border-accent ring-2 ring-accent/35'
          : 'border-line/70 hover:border-line-strong',
      )}
    >
      <button
        type="button"
        aria-label={t('library.media.previewAria', { kind: mediaTypeLabel, title: item.title })}
        aria-pressed={selectMode ? selected : undefined}
        onClick={() => (selectMode ? onToggleSelect(item.key) : onSelect(item))}
        className="relative block size-full text-left focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-accent active:scale-[0.98]"
      >
        {item.kind === 'audio' ? (
          <div className="flex size-full flex-col items-center justify-center gap-2 bg-surface-muted px-3 text-center">
            <div className="flex size-11 items-center justify-center rounded-full bg-surface text-ink shadow-card">
              <Volume2 size={18} />
            </div>
            <span className="line-clamp-2 w-full text-xs font-medium text-ink-secondary">
              {item.title}
            </span>
          </div>
        ) : loading ? (
          <div className="flex size-full animate-pulse flex-col items-center justify-center gap-1.5 bg-surface-muted px-3 text-center text-ink-tertiary">
            {item.kind === 'video' ? (
              <Play size={24} fill="currentColor" className="opacity-45" />
            ) : (
              <ImageIcon size={22} strokeWidth={1.65} className="opacity-45" />
            )}
            <span className="line-clamp-1 max-w-full text-[11px] text-ink-quaternary">
              {item.title}
            </span>
          </div>
        ) : !src || failed ? (
          <div className="flex size-full flex-col items-center justify-center gap-1.5 bg-surface-muted px-3 text-center text-ink-tertiary">
            {item.kind === 'video' ? (
              <Play size={26} fill="currentColor" className="opacity-70" />
            ) : (
              <ImageIcon size={24} strokeWidth={1.65} className="opacity-70" />
            )}
            <span className="line-clamp-1 max-w-full text-[11px] text-ink-quaternary">
              {item.title}
            </span>
          </div>
        ) : item.kind === 'video' ? (
          <>
            <video
              src={src}
              preload="metadata"
              muted
              playsInline
              onError={handleMediaError}
              className="size-full bg-black object-cover transition-transform duration-200 group-hover:scale-[1.03]"
            />
            <span
              aria-hidden="true"
              className="pointer-events-none absolute inset-0 flex items-center justify-center bg-black/15"
            >
              <Play
                size={30}
                fill="white"
                className="translate-x-0.5 text-white drop-shadow-[0_2px_10px_rgba(0,0,0,0.45)]"
              />
            </span>
          </>
        ) : (
          <img
            src={src}
            alt={item.title}
            onError={handleMediaError}
            className="size-full object-cover transition-transform duration-200 group-hover:scale-[1.03]"
          />
        )}

        {item.kind !== 'audio' ? (
          <span
            aria-hidden="true"
            className="pointer-events-none absolute inset-x-0 bottom-0 flex items-end justify-between gap-2 bg-gradient-to-t from-black/65 via-black/20 to-transparent px-3 pt-7 pb-2.5 opacity-0 transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100"
          >
            <span className="truncate text-[11px] font-medium text-white drop-shadow-[0_1px_2px_rgba(0,0,0,0.6)]">
              {item.title}
            </span>
            {!selectMode ? <Maximize2 size={13} className="shrink-0 text-white/95" /> : null}
          </span>
        ) : null}

        {pinned ? (
          <span
            aria-label={t('library.media.pinned')}
            className="pointer-events-none absolute top-2.5 right-2.5 inline-flex size-6 items-center justify-center rounded-full bg-black/50 text-white backdrop-blur-xs"
          >
            <Pin size={12} />
          </span>
        ) : null}

        {selectMode ? (
          <span
            aria-hidden="true"
            className={cn(
              'pointer-events-none absolute top-2.5 left-2.5 inline-flex size-6 items-center justify-center rounded-full border transition',
              selected
                ? 'border-accent bg-accent text-white shadow-card'
                : 'border-white/75 bg-black/40 text-transparent backdrop-blur-xs',
            )}
          >
            <Check size={13} strokeWidth={2.6} />
          </span>
        ) : null}
      </button>

      {!selectMode ? (
        <button
          type="button"
          aria-label={t('library.actions.deleteFor', { name: item.title })}
          title={
            isLibraryTaskArtifact(item)
              ? t('library.actions.moveToTrash')
              : t('library.actions.removeFromLibrary')
          }
          onClick={(event) => {
            event.stopPropagation();
            onRequestDelete(item);
          }}
          className="absolute top-2.5 left-2.5 inline-flex size-7 items-center justify-center rounded-full bg-black/55 text-white opacity-0 backdrop-blur-xs transition hover:bg-danger focus-visible:opacity-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent group-hover:opacity-100"
        >
          <Trash2 size={13} strokeWidth={2} />
        </button>
      ) : null}
    </div>
  );
});

export interface LibraryViewProps {
  initialTab?: LibraryTab;
  tasksOverride?: readonly WorkTask[];
  conversationsOverride?: readonly Conversation[];
}

export function LibraryView({
  initialTab = 'files',
  tasksOverride,
  conversationsOverride,
}: LibraryViewProps = {}) {
  const { t, i18n } = useTranslation();
  const locale = i18n.language || 'zh-CN';
  const chatTransport = tryGetChatTransport();
  const workTransport = tryGetWorkTransport();

  const chatSnapshot = useSyncExternalStore(
    chatTransport ? chatTransport.subscribe : noopSubscribe,
    chatTransport ? chatTransport.getSnapshot : emptyChatSnapshot,
    chatTransport ? chatTransport.getSnapshot : emptyChatSnapshot,
  );
  const liveTasks = useSyncExternalStore(
    workTransport ? workTransport.subscribe : noopSubscribe,
    workTransport ? workTransport.getTasks : emptyWorkSnapshot,
    workTransport ? workTransport.getTasks : emptyWorkSnapshot,
  );

  const tasks = tasksOverride ?? liveTasks;
  const conversations = conversationsOverride ?? chatSnapshot.conversations;

  const [tab, setTab] = useState<LibraryTab>(initialTab);
  const [sortMode, setSortMode] = useState<LibrarySortMode>('recent');
  const [searchOpen, setSearchOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [pinnedKeys, setPinnedKeys] = useState<string[]>(readLibraryPins);
  const [hiddenKeys, setHiddenKeys] = useState<string[]>(readLibraryHiddenKeys);
  const [selectMode, setSelectMode] = useState(false);
  const [selectedKeys, setSelectedKeys] = useState<Set<string>>(() => new Set());
  const [pendingDeleteEntries, setPendingDeleteEntries] = useState<
    Array<LibraryFileEntry | LibraryMediaEntry> | null
  >(null);
  const [deleting, setDeleting] = useState(false);
  const [optionsOpen, setOptionsOpen] = useState(false);
  const [previewMedia, setPreviewMedia] = useState<LibraryMediaEntry | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const toastTimerRef = useRef<number | null>(null);

  const closeOptions = useCallback(() => setOptionsOpen(false), []);
  const optionsMenuRef = useDismissibleMenu(optionsOpen, closeOptions);

  const showToast = useCallback((message: string) => {
    setToast(message);
    if (toastTimerRef.current !== null && typeof window !== 'undefined') {
      window.clearTimeout(toastTimerRef.current);
    }
    if (typeof window !== 'undefined') {
      toastTimerRef.current = window.setTimeout(() => {
        toastTimerRef.current = null;
        setToast(null);
      }, 2000);
    }
  }, []);

  useEffect(() => {
    return () => {
      if (toastTimerRef.current !== null && typeof window !== 'undefined') {
        window.clearTimeout(toastTimerRef.current);
      }
    };
  }, []);

  const togglePin = useCallback(
    (key: string) => {
      setPinnedKeys((prev) => {
        const exists = prev.includes(key);
        const next = exists ? prev.filter((item) => item !== key) : [key, ...prev];
        writeLibraryPins(next);
        showToast(exists ? t('library.toast.unpinned') : t('library.toast.pinned'));
        return next;
      });
    },
    [showToast, t],
  );

  const labels = useMemo<LibrarySourceLabels>(
    () => ({
      taskDeliverable: t('library.sources.taskDeliverable'),
      taskMedia: t('library.sources.taskMedia'),
      chatFile: t('library.sources.chatFile'),
      chatMedia: t('library.sources.chatMedia'),
      chatAttachment: t('library.sources.chatAttachment'),
      image: t('library.sources.image'),
      video: t('library.sources.video'),
      audio: t('library.sources.audio'),
    }),
    [t],
  );

  const hiddenKeySet = useMemo(() => new Set(hiddenKeys), [hiddenKeys]);

  const { fileEntries, mediaEntries } = useMemo(
    () => collectLibraryEntries({ tasks, conversations, labels, hiddenKeys: hiddenKeySet }),
    [conversations, hiddenKeySet, labels, tasks],
  );

  const pinSet = useMemo(() => new Set(pinnedKeys), [pinnedKeys]);

  const visibleFiles = useMemo(
    () => filterAndSortFiles(fileEntries, { query, sortMode, pinSet, locale }),
    [fileEntries, locale, pinSet, query, sortMode],
  );

  const visibleMedia = useMemo(
    () => filterAndSortMedia(mediaEntries, { query, sortMode, pinSet, locale }),
    [locale, mediaEntries, pinSet, query, sortMode],
  );

  const activeItems = useMemo(
    () => (tab === 'files' ? visibleFiles : visibleMedia),
    [tab, visibleFiles, visibleMedia],
  );

  const selectedEntries = useMemo(
    () => activeItems.filter((item) => selectedKeys.has(item.key)),
    [activeItems, selectedKeys],
  );

  const allSelected = activeItems.length > 0 && selectedEntries.length === activeItems.length;

  const switchTab = useCallback((nextTab: LibraryTab) => {
    setTab(nextTab);
    setSelectedKeys(new Set());
  }, []);

  const toggleSelectKey = useCallback((key: string) => {
    setSelectedKeys((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }, []);

  const toggleSelectAll = useCallback(() => {
    if (activeItems.length === 0) return;
    setSelectedKeys((prev) => {
      const everyoneSelected = activeItems.every((item) => prev.has(item.key));
      return everyoneSelected ? new Set() : new Set(activeItems.map((item) => item.key));
    });
  }, [activeItems]);

  const exitSelectMode = useCallback(() => {
    setSelectMode(false);
    setSelectedKeys(new Set());
  }, []);

  const requestDeleteEntries = useCallback(
    (entries: ReadonlyArray<LibraryFileEntry | LibraryMediaEntry>) => {
      if (entries.length === 0 || deleting) return;
      setPendingDeleteEntries([...entries]);
    },
    [deleting],
  );

  const confirmPayload = useMemo<LibraryDeleteConfirmPayload | null>(
    () => (pendingDeleteEntries ? buildLibraryDeleteConfirmPayload(pendingDeleteEntries) : null),
    [pendingDeleteEntries],
  );

  const handleConfirmDelete = useCallback(async () => {
    if (!pendingDeleteEntries || pendingDeleteEntries.length === 0 || deleting) return;
    setDeleting(true);

    const bridge = typeof window !== 'undefined' ? window.opc?.artifacts : undefined;
    const result = await executeLibraryDeletion(
      pendingDeleteEntries,
      bridge
        ? {
            deleteOne: (taskId, relPath) => bridge.delete(taskId, relPath),
            deleteBatch: (items) => bridge.deleteBatch(items),
          }
        : null,
    );

    if (result.succeededCount > 0) {
      for (const cacheKey of result.cacheKeysToEvict) {
        mediaUrlCache.delete(cacheKey);
      }

      setHiddenKeys((prev) => {
        const next = Array.from(new Set([...prev, ...result.keysToHide]));
        writeLibraryHiddenKeys(next);
        return next;
      });

      setPinnedKeys((prev) => {
        if (!prev.some((key) => result.deletedEntryKeys.has(key))) return prev;
        const next = prev.filter((key) => !result.deletedEntryKeys.has(key));
        writeLibraryPins(next);
        return next;
      });

      setPreviewMedia((prev) => (prev && result.deletedEntryKeys.has(prev.key) ? null : prev));
    }

    if (result.failedCount === 0) {
      setSelectMode(false);
      setSelectedKeys(new Set());
    } else {
      setSelectedKeys(result.failedKeys);
    }

    setPendingDeleteEntries(null);
    setDeleting(false);

    switch (result.outcome) {
      case 'failed':
        showToast(t('library.toast.deleteFailed'));
        break;
      case 'single-trashed':
        showToast(t('library.toast.movedToTrash'));
        break;
      case 'single-removed':
        showToast(t('library.toast.removedFromLibrary'));
        break;
      case 'batch-all':
        showToast(t('library.toast.batchDeleted', { count: result.succeededCount }));
        break;
      case 'batch-partial':
        showToast(
          t('library.toast.batchDeletedPartial', {
            deleted: result.succeededCount,
            failed: result.failedCount,
          }),
        );
        break;
    }
  }, [deleting, pendingDeleteEntries, showToast, t]);

  const handleSaveAs = useCallback(
    async (source: DocPreviewSource | undefined, fallbackName?: string, resolvedSrc?: string | null) => {
      if (source && window.opc?.docPreview) {
        try {
          const res = await window.opc.docPreview.saveAs(source);
          if (res.ok) showToast(t('library.toast.saved'));
          else if (res.error && res.error !== '已取消') showToast(res.error);
        } catch {
          showToast(t('library.toast.saveFailed'));
        }
        return;
      }
      if (resolvedSrc && typeof document !== 'undefined') {
        const link = document.createElement('a');
        link.href = resolvedSrc;
        link.download = fallbackName?.trim() || 'media';
        link.style.display = 'none';
        document.body.appendChild(link);
        link.click();
        link.remove();
        showToast(t('library.toast.saved'));
        return;
      }
      showToast(t('library.toast.saveFailed'));
    },
    [showToast, t],
  );

  const handleRevealInFolder = useCallback(
    async (entry: { taskId?: string; relPath?: string; localPath?: string }) => {
      try {
        if (entry.taskId && entry.relPath && window.opc?.observatory) {
          const res = await window.opc.observatory.revealArtifact(entry.taskId, entry.relPath);
          if (!res.ok) showToast(res.error || t('library.toast.revealFailed'));
          return;
        }
        if (entry.localPath && window.opc?.app) {
          const res = await window.opc.app.revealLocalPath(entry.localPath);
          if (!res.ok) showToast(res.error || t('library.toast.revealFailed'));
          return;
        }
        showToast(t('library.toast.revealFailed'));
      } catch {
        showToast(t('library.toast.revealFailed'));
      }
    },
    [showToast, t],
  );

  const handleOpenExternal = useCallback(
    async (source: DocPreviewSource | undefined) => {
      if (!source || !window.opc?.docPreview) {
        showToast(t('library.toast.openFailed'));
        return;
      }
      try {
        const res = await window.opc.docPreview.openExternal(source);
        if (!res.ok) showToast(res.error || t('library.toast.openFailed'));
      } catch {
        showToast(t('library.toast.openFailed'));
      }
    },
    [showToast, t],
  );

  const handleCopyName = useCallback(
    async (name: string) => {
      const copied = await copyTextToClipboard(name);
      if (copied) showToast(t('library.toast.copiedName'));
    },
    [showToast, t],
  );

  const activePreviewMedia =
    previewMedia && mediaEntries.some((item) => item.key === previewMedia.key)
      ? previewMedia
      : null;

  const showSearchInput = searchOpen || Boolean(query);

  return (
    <main className="relative min-h-0 flex-1 overflow-y-auto bg-panel text-ink">
      <div className="mx-auto w-full max-w-[780px] px-6 pt-12 pb-14 sm:px-8">
        {/* Top Meta Muse Header */}
        <header className="flex items-center justify-between gap-4">
          <div className="min-w-0">
            <h1 className="text-[22px] font-bold tracking-tight text-ink">
              {t('library.title')}
            </h1>
            <p className="mt-0.5 text-xs-plus text-ink-tertiary tabular-nums">
              {t('library.subtitle', {
                files: fileEntries.length,
                media: mediaEntries.length,
              })}
            </p>
          </div>

          <div className="flex shrink-0 items-center gap-2">
            <button
              type="button"
              aria-label={selectMode ? t('library.actions.done') : t('library.actions.batchManage')}
              title={selectMode ? t('library.actions.done') : t('library.actions.batchManage')}
              aria-pressed={selectMode}
              aria-disabled={!selectMode && activeItems.length === 0}
              onClick={() => {
                if (selectMode) {
                  exitSelectMode();
                  return;
                }
                if (activeItems.length === 0) return;
                setSelectMode(true);
              }}
              className={cn(
                'inline-flex h-9 items-center justify-center gap-1.5 rounded-full border border-line bg-surface text-xs font-medium text-ink-secondary shadow-card transition hover:border-line-strong hover:text-ink aria-disabled:cursor-not-allowed aria-disabled:opacity-45',
                selectMode ? 'bg-surface-muted px-3.5 text-ink' : 'size-9',
              )}
            >
              {selectMode ? (
                <span>{t('library.actions.done')}</span>
              ) : (
                <CheckSquare size={16} strokeWidth={1.9} />
              )}
            </button>

            <button
              type="button"
              aria-label={searchOpen ? t('library.hideSearch') : t('library.showSearch')}
              title={searchOpen ? t('library.hideSearch') : t('library.showSearch')}
              onClick={() => {
                setSearchOpen((prev) => {
                  if (prev) setQuery('');
                  return !prev;
                });
              }}
              className={cn(
                'inline-flex size-9 items-center justify-center rounded-full border border-line bg-surface text-ink-secondary shadow-card transition hover:border-line-strong hover:text-ink',
                searchOpen && 'bg-surface-muted text-ink',
              )}
            >
              <Search size={16} strokeWidth={1.9} />
            </button>

            <div ref={optionsMenuRef} className="relative">
              <button
                type="button"
                aria-label={t('library.optionsAria')}
                aria-expanded={optionsOpen}
                onClick={() => setOptionsOpen((prev) => !prev)}
                className="inline-flex size-9 items-center justify-center rounded-full border border-line bg-surface text-ink-secondary shadow-card transition hover:border-line-strong hover:text-ink"
              >
                <MoreHorizontal size={17} strokeWidth={1.9} />
              </button>

              {optionsOpen ? (
                <div
                  role="menu"
                  aria-label={t('library.moreOptionsAria')}
                  className="absolute right-0 top-11 z-30 w-[224px] rounded-2xl border border-line bg-surface p-1.5 shadow-popover"
                >
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      closeOptions();
                      setSearchOpen((prev) => {
                        if (prev) setQuery('');
                        return !prev;
                      });
                    }}
                    className="flex h-9.5 w-full items-center gap-2.5 rounded-xl px-3 text-left text-[13.5px] font-medium text-ink transition hover:bg-surface-hover"
                  >
                    <Search size={15} strokeWidth={1.85} className="text-ink-secondary" />
                    <span>{searchOpen ? t('library.hideSearch') : t('library.showSearch')}</span>
                  </button>

                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      closeOptions();
                      setSortMode('recent');
                    }}
                    className="flex h-9.5 w-full items-center justify-between gap-2.5 rounded-xl px-3 text-left text-[13.5px] font-medium text-ink transition hover:bg-surface-hover"
                  >
                    <span className="flex items-center gap-2.5">
                      <ArrowUpDown size={15} strokeWidth={1.85} className="text-ink-secondary" />
                      <span>{t('library.sortRecent')}</span>
                    </span>
                    {sortMode === 'recent' ? <Check size={15} className="text-ink" /> : null}
                  </button>

                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      closeOptions();
                      setSortMode('name');
                    }}
                    className="flex h-9.5 w-full items-center justify-between gap-2.5 rounded-xl px-3 text-left text-[13.5px] font-medium text-ink transition hover:bg-surface-hover"
                  >
                    <span className="flex items-center gap-2.5">
                      <ArrowUpDown size={15} strokeWidth={1.85} className="text-ink-secondary" />
                      <span>{t('library.sortName')}</span>
                    </span>
                    {sortMode === 'name' ? <Check size={15} className="text-ink" /> : null}
                  </button>

                  <button
                    type="button"
                    role="menuitem"
                    aria-disabled={!selectMode && activeItems.length === 0}
                    onClick={() => {
                      if (!selectMode && activeItems.length === 0) return;
                      closeOptions();
                      if (selectMode) exitSelectMode();
                      else setSelectMode(true);
                    }}
                    className="flex h-9.5 w-full items-center gap-2.5 rounded-xl px-3 text-left text-[13.5px] font-medium text-ink transition hover:bg-surface-hover aria-disabled:cursor-not-allowed aria-disabled:opacity-45"
                  >
                    <CheckSquare size={15} strokeWidth={1.85} className="text-ink-secondary" />
                    <span>
                      {selectMode ? t('library.actions.done') : t('library.actions.batchManage')}
                    </span>
                  </button>

                  <div className="mx-2 my-1 h-px bg-line" />

                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      closeOptions();
                      setPinnedKeys(readLibraryPins());
                      setHiddenKeys(readLibraryHiddenKeys());
                      showToast(t('library.toast.refreshed'));
                    }}
                    className="flex h-9.5 w-full items-center gap-2.5 rounded-xl px-3 text-left text-[13.5px] font-medium text-ink transition hover:bg-surface-hover"
                  >
                    <RefreshCw size={15} strokeWidth={1.85} className="text-ink-secondary" />
                    <span>{t('library.refresh')}</span>
                  </button>
                </div>
              ) : null}
            </div>
          </div>
        </header>

        {/* Optional Pill Search Input */}
        {showSearchInput ? (
          <div className="mt-4 flex h-11 items-center gap-2.5 rounded-full border border-line bg-surface-muted px-4">
            <Search size={16} className="shrink-0 text-ink-tertiary" />
            <input
              type="search"
              autoFocus
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={t('library.searchPlaceholder')}
              aria-label={t('library.searchAria')}
              className="min-w-0 flex-1 bg-transparent text-sm text-ink placeholder:text-ink-quaternary outline-none"
            />
            <button
              type="button"
              aria-label={query ? t('library.clearSearch') : t('library.hideSearch')}
              onClick={() => {
                if (query) setQuery('');
                else setSearchOpen(false);
              }}
              className="inline-flex size-6 items-center justify-center rounded-full text-ink-tertiary hover:bg-surface-hover hover:text-ink"
            >
              <X size={14} />
            </button>
          </div>
        ) : null}

        {/* Meta Muse 2-Segment Pill Switcher: 文件 | 媒体 */}
        <div
          role="tablist"
          aria-label={t('library.sectionsLabel')}
          className="mt-5 grid h-[48px] grid-cols-2 items-center rounded-full border border-line bg-surface p-1 shadow-card"
        >
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'files'}
            onClick={() => switchTab('files')}
            className={cn(
              'flex h-full items-center justify-center gap-2 rounded-full text-[14.5px] transition active:scale-[0.99]',
              tab === 'files'
                ? 'bg-surface-muted font-semibold text-ink'
                : 'font-medium text-ink-secondary hover:text-ink',
            )}
          >
            <span>{t('library.tabs.files')}</span>
            <span className="text-xs font-normal tabular-nums text-ink-tertiary">
              {visibleFiles.length}
            </span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'media'}
            onClick={() => switchTab('media')}
            className={cn(
              'flex h-full items-center justify-center gap-2 rounded-full text-[14.5px] transition active:scale-[0.99]',
              tab === 'media'
                ? 'bg-surface-muted font-semibold text-ink'
                : 'font-medium text-ink-secondary hover:text-ink',
            )}
          >
            <span>{t('library.tabs.media')}</span>
            <span className="text-xs font-normal tabular-nums text-ink-tertiary">
              {visibleMedia.length}
            </span>
          </button>
        </div>

        {/* Batch Management Toolbar */}
        {selectMode ? (
          <div
            role="toolbar"
            aria-label={t('library.actions.batchManage')}
            className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-line bg-surface px-4 py-2.5 shadow-card"
          >
            <div className="flex items-center gap-3">
              <span className="text-[13px] font-medium text-ink tabular-nums">
                {t('library.actions.selectedCount', { count: selectedEntries.length })}
              </span>
              <button
                type="button"
                aria-disabled={activeItems.length === 0}
                onClick={toggleSelectAll}
                className="rounded-lg px-2 py-1 text-[12.5px] font-medium text-ink-secondary transition hover:bg-surface-hover hover:text-ink aria-disabled:cursor-not-allowed aria-disabled:opacity-45"
              >
                {allSelected ? t('library.actions.deselectAll') : t('library.actions.selectAll')}
              </button>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                aria-disabled={selectedEntries.length === 0 || deleting}
                onClick={() => {
                  if (selectedEntries.length === 0 || deleting) return;
                  requestDeleteEntries(selectedEntries);
                }}
                className="inline-flex h-8 items-center gap-1.5 rounded-xl bg-danger px-3 text-[12.5px] font-semibold text-white transition hover:brightness-95 aria-disabled:cursor-not-allowed aria-disabled:opacity-45"
              >
                <Trash2 size={13.5} strokeWidth={2} />
                <span>{t('library.actions.deleteSelected')}</span>
              </button>
              <button
                type="button"
                onClick={exitSelectMode}
                className="inline-flex h-8 items-center rounded-xl border border-line bg-surface-muted/70 px-3 text-[12.5px] font-medium text-ink transition hover:bg-surface-hover"
              >
                {t('library.actions.done')}
              </button>
            </div>
          </div>
        ) : null}

        {/* Content List / Gallery Grid */}
        {tab === 'files' ? (
          visibleFiles.length === 0 ? (
            <div className="flex flex-col items-center px-6 py-24 text-center">
              <div className="flex size-14 items-center justify-center rounded-full bg-surface-muted text-ink-tertiary">
                <FolderOpen size={25} strokeWidth={1.6} />
              </div>
              <h2 className="mt-3.5 text-base font-semibold text-ink">
                {fileEntries.length === 0
                  ? t('library.empty.noFilesTitle')
                  : t('library.empty.noFilesMatchTitle')}
              </h2>
              <p className="mt-1.5 max-w-sm text-xs-plus leading-relaxed text-ink-tertiary">
                {t('library.empty.noFilesDesc')}
              </p>
            </div>
          ) : (
            <div className="mt-4 space-y-1">
              {visibleFiles.map((item) => {
                const ext = item.name.includes('.') ? item.name.split('.').pop() : undefined;
                const pinned = pinSet.has(item.key);
                const selected = selectedKeys.has(item.key);
                return (
                  <div
                    key={item.key}
                    className={cn(
                      'flex min-h-[66px] items-center gap-2 rounded-2xl px-2.5 py-2 transition',
                      selectMode && selected
                        ? 'bg-accent/8 ring-1 ring-accent/35'
                        : 'hover:bg-surface-hover/70',
                    )}
                  >
                    <button
                      type="button"
                      aria-pressed={selectMode ? selected : undefined}
                      onClick={() => {
                        if (selectMode) {
                          toggleSelectKey(item.key);
                          return;
                        }
                        openDocPreview({
                          source: item.previewSource,
                          fileName: item.name,
                          bytes: item.sizeBytes,
                        });
                      }}
                      className="flex min-w-0 flex-1 items-center gap-3.5 text-left"
                    >
                      {selectMode ? (
                        <span
                          aria-hidden="true"
                          className={cn(
                            'inline-flex size-5 shrink-0 items-center justify-center rounded-full border transition',
                            selected
                              ? 'border-accent bg-accent text-white shadow-card'
                              : 'border-line-strong bg-surface text-transparent',
                          )}
                        >
                          <Check size={12} strokeWidth={2.6} />
                        </span>
                      ) : null}
                      <span
                        aria-hidden="true"
                        className="inline-flex h-10 w-9 shrink-0 items-center justify-center [&>svg]:size-full"
                        dangerouslySetInnerHTML={{ __html: getFileIcon(ext, item.name) }}
                      />
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5">
                          <span className="truncate text-[15px] font-medium text-ink">
                            {item.name}
                          </span>
                          {pinned ? (
                            <Pin
                              size={12}
                              aria-label={t('library.media.pinned')}
                              className="shrink-0 text-ink-tertiary"
                            />
                          ) : null}
                        </div>
                        <div className="mt-0.5 truncate text-[13px] text-ink-tertiary">
                          {item.subtitle}
                          {item.sizeBytes ? ` · ${formatFileSize(item.sizeBytes)}` : ''}
                        </div>
                      </div>
                    </button>

                    {!selectMode ? (
                      <LibraryFileRowMenu
                        item={item}
                        pinned={pinned}
                        onPreview={() =>
                          openDocPreview({
                            source: item.previewSource,
                            fileName: item.name,
                            bytes: item.sizeBytes,
                          })
                        }
                        onSaveAs={() => void handleSaveAs(item.previewSource, item.name)}
                        onReveal={() => void handleRevealInFolder(item)}
                        onOpenExternal={() => void handleOpenExternal(item.previewSource)}
                        onTogglePin={() => togglePin(item.key)}
                        onCopyName={() => void handleCopyName(item.name)}
                        onDelete={() => requestDeleteEntries([item])}
                      />
                    ) : null}
                  </div>
                );
              })}
            </div>
          )
        ) : visibleMedia.length === 0 ? (
          <div className="flex flex-col items-center px-6 py-24 text-center">
            <div className="flex size-14 items-center justify-center rounded-full bg-surface-muted text-ink-tertiary">
              <ImageIcon size={25} strokeWidth={1.6} />
            </div>
            <h2 className="mt-3.5 text-base font-semibold text-ink">
              {mediaEntries.length === 0
                ? t('library.empty.noMediaTitle')
                : t('library.empty.noMediaMatchTitle')}
            </h2>
            <p className="mt-1.5 max-w-sm text-xs-plus leading-relaxed text-ink-tertiary">
              {t('library.empty.noMediaDesc')}
            </p>
          </div>
        ) : (
          <div className="mt-5 grid grid-cols-3 gap-3 sm:grid-cols-4">
            {visibleMedia.map((item) => (
              <LibraryMediaTile
                key={item.key}
                item={item}
                pinned={pinSet.has(item.key)}
                selectMode={selectMode}
                selected={selectedKeys.has(item.key)}
                onSelect={() => setPreviewMedia(item)}
                onToggleSelect={toggleSelectKey}
                onRequestDelete={(target) => requestDeleteEntries([target])}
              />
            ))}
          </div>
        )}
      </div>

      <DesktopMediaPreviewDialog
        item={activePreviewMedia}
        items={visibleMedia}
        pinned={activePreviewMedia ? pinSet.has(activePreviewMedia.key) : false}
        onSelectItem={setPreviewMedia}
        onTogglePin={() => {
          if (activePreviewMedia) togglePin(activePreviewMedia.key);
        }}
        onSaveAs={(target, resolvedSrc) =>
          void handleSaveAs(target.previewSource, target.title, resolvedSrc)
        }
        onOpenExternal={(target) => void handleOpenExternal(target.previewSource)}
        onReveal={(target) => void handleRevealInFolder(target)}
        onDelete={(target) => requestDeleteEntries([target])}
        onClose={() => setPreviewMedia(null)}
      />

      <LibraryDeleteConfirmDialog
        payload={confirmPayload}
        deleting={deleting}
        onConfirm={() => void handleConfirmDelete()}
        onCancel={() => {
          if (!deleting) setPendingDeleteEntries(null);
        }}
      />

      {toast ? (
        <div
          role="status"
          className="pointer-events-none fixed bottom-6 left-1/2 z-50 -translate-x-1/2 whitespace-nowrap rounded-full bg-ink px-4 py-2 text-xs font-medium text-surface shadow-popover"
        >
          {toast}
        </div>
      ) : null}
    </main>
  );
}
