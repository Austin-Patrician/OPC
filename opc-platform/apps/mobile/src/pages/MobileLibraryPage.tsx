import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowUpDown,
  Check,
  CheckSquare,
  Download,
  Eye,
  FolderOpen,
  Image as ImageIcon,
  MoreHorizontal,
  MoreVertical,
  Pin,
  PinOff,
  Play,
  RefreshCw,
  Search,
  Share2,
  Trash2,
  Volume2,
  X,
} from 'lucide-react';
import { formatFileSize } from '@opc/shared/fileIcons';
import {
  buildLibraryDeleteConfirmPayload,
  executeLibraryDeletion,
  isLibraryTaskArtifact,
  normalizeArtifactRelPath,
} from '@opc/shared';
import type {
  ArtifactBatchDeleteResult,
  ArtifactDeleteResult,
  DocPreviewOpenResult,
  DocPreviewSource,
} from '@opc/shared/ipc';
import { useDockVisible, useOpenDrawer } from '../app/MobileShell';
import { useRemote } from '../app/RemoteContext';
import { BuddyHeaderStage } from '../components/BuddyHeaderStage';
import { classifyMediaFileName } from '../components/MessageBlocks';
import { hapticTap } from '../native/androidBridge';
import { DocPreviewDialog } from '../shared/DocPreviewDialog';
import { mediaUrlCache } from '../shared/mediaUrlCache';
import { MobileFileIcon } from '../shared/MobileFileIcon';
import {
  MobileLibraryDeleteDialog,
  type MobileLibraryDeleteConfirmPayload,
} from '../shared/MobileLibraryDeleteDialog';
import {
  MobileMediaPreviewDialog,
  type MobileMediaPreviewItem,
} from '../shared/MobileMediaPreviewDialog';
import {
  decodeBase64ToBytes,
  readLibraryHiddenKeys,
  readLibraryPins,
  shareOrCopyItem,
  triggerFileDownload,
  writeLibraryHiddenKeys,
  writeLibraryPins,
} from '../shared/mobileFileActions';
import { useMobileI18n } from '../shared/mobileI18n';
import { useAnchoredPopover } from '../shared/useAnchoredPopover';
import { useRemoteMediaSource } from '../shared/useRemoteMedia';

type LibraryTab = 'files' | 'media';
type LibrarySortMode = 'recent' | 'name';

export interface LibraryMenuCopy {
  optionsLabel: string;
  moreOptionsLabel: string;
  searchShow: string;
  searchHide: string;
  sortRecent: string;
  sortName: string;
  refresh: string;
  preview: string;
  download: string;
  pin: string;
  unpin: string;
  share: string;
  batchManage: string;
  done: string;
  selectAll: string;
  deselectAll: string;
  deleteSelected: string;
  moveToTrash: string;
  removeFromLibrary: string;
}

/** Localized labels for Library top-right `•••` sort/filter menu and per-row `⋮` action menus. */
export function getLibraryMenuCopy(isEn: boolean): LibraryMenuCopy {
  if (isEn) {
    return {
      optionsLabel: 'Library options',
      moreOptionsLabel: 'More library options',
      searchShow: 'Search files & media',
      searchHide: 'Hide search',
      sortRecent: 'Sort by newest',
      sortName: 'Sort by name',
      refresh: 'Refresh library',
      preview: 'Preview',
      download: 'Download',
      pin: 'Pin',
      unpin: 'Unpin',
      share: 'Share',
      batchManage: 'Select items',
      done: 'Done',
      selectAll: 'Select all',
      deselectAll: 'Deselect all',
      deleteSelected: 'Delete selected',
      moveToTrash: 'Move to Trash',
      removeFromLibrary: 'Remove from Library',
    };
  }
  return {
    optionsLabel: '产出库选项',
    moreOptionsLabel: '产出库更多选项',
    searchShow: '搜索文件与媒体',
    searchHide: '收起搜索栏',
    sortRecent: '按最新排序',
    sortName: '按名称排序',
    refresh: '刷新产出库',
    preview: '预览',
    download: '下载',
    pin: '置顶',
    unpin: '取消置顶',
    share: '分享',
    batchManage: '批量管理',
    done: '完成',
    selectAll: '全选',
    deselectAll: '取消全选',
    deleteSelected: '删除所选',
    moveToTrash: '移到回收站',
    removeFromLibrary: '从产出库移除',
  };
}

interface LibraryFileEntry {
  key: string;
  name: string;
  subtitle: string;
  sizeBytes?: number;
  orderIndex: number;
  taskId?: string;
  relPath?: string;
  previewSource: DocPreviewSource;
}

interface LibraryMediaEntry extends MobileMediaPreviewItem {
  orderIndex: number;
}

function LibraryFileRowMenu({
  item,
  pinned,
  onPreview,
  onDownload,
  onTogglePin,
  onShare,
  onDelete,
}: {
  item: LibraryFileEntry;
  pinned: boolean;
  onPreview: () => void;
  onDownload: () => void;
  onTogglePin: () => void;
  onShare: () => void;
  onDelete: () => void;
}) {
  const { isEn, t } = useMobileI18n();
  const copy = getLibraryMenuCopy(isEn);
  const menu = useAnchoredPopover('below', 'end');
  const isArtifact = isLibraryTaskArtifact(item);

  return (
    <>
      <button
        type="button"
        aria-label={t(`更多操作 ${item.name}`, `More actions for ${item.name}`)}
        {...menu.triggerProps}
        onClick={(e) => {
          e.stopPropagation();
          void hapticTap('light');
          menu.triggerProps.onClick?.();
        }}
        className="mobile-touch-target inline-flex size-10 shrink-0 items-center justify-center rounded-full text-[var(--m-ink-tertiary)] transition active:bg-[var(--m-surface-hover)] active:text-[var(--m-ink)]"
      >
        <MoreVertical size={18} strokeWidth={1.9} />
      </button>

      {menu.renderPanel(
        'w-[216px] rounded-[24px] p-1.5',
        <div
          role="menu"
          aria-label={t(`${item.name} 操作菜单`, `${item.name} actions`)}
          className="space-y-0.5"
        >
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              menu.close();
              onPreview();
            }}
            className="flex h-10.5 w-full items-center gap-3 rounded-2xl px-3 text-left text-[14.5px] font-medium text-[var(--m-ink)] transition active:bg-[var(--m-surface-hover)]"
          >
            <Eye size={17} strokeWidth={1.85} className="text-[var(--m-ink-secondary)]" />
            <span>{copy.preview}</span>
          </button>
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              menu.close();
              onDownload();
            }}
            className="flex h-10.5 w-full items-center gap-3 rounded-2xl px-3 text-left text-[14.5px] font-medium text-[var(--m-ink)] transition active:bg-[var(--m-surface-hover)]"
          >
            <Download size={17} strokeWidth={1.85} className="text-[var(--m-ink-secondary)]" />
            <span>{copy.download}</span>
          </button>
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              menu.close();
              onTogglePin();
            }}
            className="flex h-10.5 w-full items-center gap-3 rounded-2xl px-3 text-left text-[14.5px] font-medium text-[var(--m-ink)] transition active:bg-[var(--m-surface-hover)]"
          >
            {pinned ? (
              <PinOff size={17} strokeWidth={1.85} className="text-[var(--m-ink-secondary)]" />
            ) : (
              <Pin size={17} strokeWidth={1.85} className="text-[var(--m-ink-secondary)]" />
            )}
            <span>{pinned ? copy.unpin : copy.pin}</span>
          </button>
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              menu.close();
              onShare();
            }}
            className="flex h-10.5 w-full items-center gap-3 rounded-2xl px-3 text-left text-[14.5px] font-medium text-[var(--m-ink)] transition active:bg-[var(--m-surface-hover)]"
          >
            <Share2 size={17} strokeWidth={1.85} className="text-[var(--m-ink-secondary)]" />
            <span>{copy.share}</span>
          </button>
          <div className="mx-2 my-1 h-px bg-[var(--m-border)]" />
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              menu.close();
              onDelete();
            }}
            className="flex h-10.5 w-full items-center gap-3 rounded-2xl px-3 text-left text-[14.5px] font-medium text-[var(--m-danger)] transition active:bg-red-500/10"
          >
            <Trash2 size={17} strokeWidth={1.85} />
            <span>{isArtifact ? copy.moveToTrash : copy.removeFromLibrary}</span>
          </button>
        </div>,
      )}
    </>
  );
}

function LibraryMediaTile({
  item,
  pinned,
  autoLoad,
  selectMode,
  selected,
  onSelect,
  onToggleSelect,
}: {
  item: LibraryMediaEntry;
  pinned: boolean;
  autoLoad: boolean;
  selectMode: boolean;
  selected: boolean;
  onSelect: () => void;
  onToggleSelect: () => void;
}) {
  const { bridge, connection } = useRemote();
  const { isEn, t } = useMobileI18n();
  const { src, failed, handleMediaError } = useRemoteMediaSource({
    enabled: autoLoad,
    cacheKey: item.cacheKey,
    kind: item.kind,
    url: item.url,
    taskId: item.taskId,
    relPath: item.relPath,
    messageId: item.messageId,
    attachmentId: item.attachmentId,
    conversationId: item.conversationId,
    bridge,
    connectionPhase: connection.phase,
  });

  const mediaTypeLabel =
    item.kind === 'video'
      ? isEn
        ? 'video'
        : '视频'
      : item.kind === 'audio'
        ? isEn
          ? 'audio'
          : '音频'
        : isEn
          ? 'image'
          : '图片';

  return (
    <button
      type="button"
      aria-label={t(`预览${mediaTypeLabel} ${item.title}`, `Preview ${mediaTypeLabel} ${item.title}`)}
      aria-pressed={selectMode ? selected : undefined}
      onClick={() => {
        void hapticTap('light');
        if (selectMode) onToggleSelect();
        else onSelect();
      }}
      className={`relative aspect-square w-full overflow-hidden rounded-[20px] bg-[var(--m-surface-muted)] text-left transition active:scale-[0.97] ${
        selectMode && selected ? 'ring-2 ring-[var(--m-accent)]' : ''
      }`}
    >
      {item.kind === 'audio' ? (
        <div className="flex size-full flex-col items-center justify-center gap-2 bg-[var(--m-surface-muted)] px-2.5 text-center">
          <div className="flex size-10 items-center justify-center rounded-full bg-[var(--m-surface)] text-[var(--m-ink)] shadow-[var(--m-shadow-card)]">
            <Volume2 size={18} />
          </div>
          <span className="line-clamp-2 w-full text-[11px] font-medium text-[var(--m-ink-secondary)]">
            {item.title}
          </span>
        </div>
      ) : !src || failed ? (
        <div className="flex size-full flex-col items-center justify-center gap-1.5 bg-[var(--m-surface-muted)] px-2 text-center text-[var(--m-ink-tertiary)]">
          {item.kind === 'video' ? (
            <Play size={24} fill="currentColor" className="opacity-70" />
          ) : (
            <ImageIcon size={22} strokeWidth={1.7} className="opacity-70" />
          )}
        </div>
      ) : item.kind === 'video' ? (
        <>
          <video
            src={src}
            preload="metadata"
            muted
            playsInline
            onError={handleMediaError}
            className="size-full bg-black object-cover"
          />
          <span
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 flex items-center justify-center bg-black/15"
          >
            <Play
              size={28}
              fill="white"
              className="translate-x-0.5 text-white drop-shadow-[0_2px_8px_rgba(0,0,0,0.45)]"
            />
          </span>
        </>
      ) : (
        <img
          src={src}
          alt={item.title}
          onError={handleMediaError}
          className="size-full object-cover"
        />
      )}

      {pinned ? (
        <span
          aria-label={t('已置顶', 'Pinned')}
          className="pointer-events-none absolute top-2 right-2 inline-flex size-6 items-center justify-center rounded-full bg-black/45 text-white backdrop-blur-xs"
        >
          <Pin size={12} />
        </span>
      ) : null}

      {selectMode ? (
        <span
          aria-hidden="true"
          className={`pointer-events-none absolute top-2 left-2 inline-flex size-6 items-center justify-center rounded-full border transition ${
            selected
              ? 'border-[var(--m-accent)] bg-[var(--m-accent)] text-white shadow-[var(--m-shadow-card)]'
              : 'border-white/75 bg-black/40 text-transparent backdrop-blur-xs'
          }`}
        >
          <Check size={13} strokeWidth={2.6} />
        </span>
      ) : null}
    </button>
  );
}

export function MobileLibraryPage() {
  const { bridge, chatSnapshot, tasks = [], prefs, refreshTasks, refreshChat } = useRemote();
  const dockVisible = useDockVisible();
  const openDrawer = useOpenDrawer();
  const { lang, isEn, t } = useMobileI18n();
  const menuCopy = getLibraryMenuCopy(isEn);
  const headerMenu = useAnchoredPopover('below', 'end');
  const toastTimerRef = useRef<number | null>(null);

  const [tab, setTab] = useState<LibraryTab>('files');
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
  const [previewDoc, setPreviewDoc] = useState<{
    key: string;
    source: DocPreviewSource;
    title: string;
  } | null>(null);
  const [previewMedia, setPreviewMedia] = useState<LibraryMediaEntry | null>(null);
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

  const togglePin = useCallback(
    (key: string, silent = false) => {
      setPinnedKeys((prev) => {
        const exists = prev.includes(key);
        const next = exists ? prev.filter((item) => item !== key) : [key, ...prev];
        writeLibraryPins(next);
        if (!silent) {
          showToast(exists ? t('已取消置顶', 'Unpinned') : t('已置顶', 'Pinned'));
        }
        return next;
      });
    },
    [showToast, t],
  );

  const { fileEntries, mediaEntries } = useMemo(() => {
    const files: LibraryFileEntry[] = [];
    const media: LibraryMediaEntry[] = [];
    const seen = new Set<string>(hiddenKeys);
    const taskArtifactsById = new Map<string, Set<string>>();
    let order = 0;

    // 1. Task artifacts (newest updated tasks first)
    const sortedTasks = [...tasks].sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0));
    for (const task of sortedTasks) {
      const artifactPaths = new Set<string>();
      taskArtifactsById.set(task.id, artifactPaths);
      for (const art of task.artifacts ?? []) {
        const relPath = normalizeArtifactRelPath(art.relPath);
        artifactPaths.add(relPath);
        const name = relPath.split(/[\\/]/).pop() || relPath;
        const mediaKind = classifyMediaFileName(name);
        if (mediaKind) {
          const mediaKey = `media:artifact:${task.id}:${relPath}`;
          if (seen.has(mediaKey)) continue;
          seen.add(mediaKey);
          media.push({
            key: mediaKey,
            kind: mediaKind,
            title: name,
            subtitle: task.title || t('任务交付媒体', 'Task media'),
            cacheKey: `${mediaKind}:artifact:${task.id}:${relPath}`,
            taskId: task.id,
            relPath,
            orderIndex: order++,
          });
        } else {
          const docKey = `doc:artifact:${task.id}:${relPath}`;
          if (seen.has(docKey)) continue;
          seen.add(docKey);
          files.push({
            key: docKey,
            name,
            subtitle: task.title || t('任务交付产物', 'Task deliverable'),
            sizeBytes: art.bytes,
            orderIndex: order++,
            taskId: task.id,
            relPath,
            previewSource: {
              kind: 'artifact',
              taskId: task.id,
              relPath,
            },
          });
        }
      }
    }

    const isDeletedKnownTaskArtifact = (taskId?: string, relPath?: string): boolean => {
      if (!taskId || !relPath) return false;
      const knownPaths = taskArtifactsById.get(taskId);
      return Boolean(knownPaths && !knownPaths.has(relPath));
    };

    // 2. Chat conversation file blocks, media blocks, and attachments (newest messages first)
    const conv = chatSnapshot?.conversations[0];
    const messages = [...(conv?.messages ?? [])].reverse();
    for (const msg of messages) {
      for (const block of msg.content ?? []) {
        if (block.type === 'file') {
          const relPath = normalizeArtifactRelPath(block.source.relPath);
          if (isDeletedKnownTaskArtifact(block.source.taskId, relPath)) continue;
          const rawName = block.name || relPath;
          const name = rawName.split(/[\\/]/).pop() || rawName;
          const mediaKind = classifyMediaFileName(name);
          if (mediaKind) {
            const mediaKey = `media:artifact:${block.source.taskId}:${relPath}`;
            if (seen.has(mediaKey)) continue;
            seen.add(mediaKey);
            media.push({
              key: mediaKey,
              kind: mediaKind,
              title: name,
              subtitle: block.title || t('对话生成媒体', 'Chat media'),
              cacheKey: `${mediaKind}:artifact:${block.source.taskId}:${relPath}`,
              taskId: block.source.taskId,
              relPath,
              orderIndex: order++,
            });
          } else {
            const docKey = `doc:artifact:${block.source.taskId}:${relPath}`;
            if (seen.has(docKey)) continue;
            seen.add(docKey);
            files.push({
              key: docKey,
              name,
              subtitle: block.title || t('对话生成文件', 'Chat file'),
              orderIndex: order++,
              taskId: block.source.taskId,
              relPath,
              previewSource: {
                kind: 'artifact',
                taskId: block.source.taskId,
                relPath,
              },
            });
          }
        } else if (block.type === 'image' || block.type === 'video' || block.type === 'audio') {
          const isUrl = block.source.type === 'url';
          const url = isUrl ? (block.source as { type: 'url'; url: string }).url : undefined;
          const taskId = !isUrl
            ? (block.source as { type: 'artifact'; taskId: string; relPath: string }).taskId
            : undefined;
          const rawRelPath = !isUrl
            ? (block.source as { type: 'artifact'; taskId: string; relPath: string }).relPath
            : undefined;
          const relPath = rawRelPath ? normalizeArtifactRelPath(rawRelPath) : undefined;
          if (!isUrl && isDeletedKnownTaskArtifact(taskId, relPath)) continue;
          const mediaKey = isUrl ? `media:url:${url}` : `media:artifact:${taskId}:${relPath}`;
          if (seen.has(mediaKey)) continue;
          seen.add(mediaKey);
          const fallbackName = relPath?.split(/[\\/]/).pop();
          media.push({
            key: mediaKey,
            kind: block.type,
            title:
              block.alt ||
              block.title ||
              fallbackName ||
              (block.type === 'video'
                ? t('视频内容', 'Video')
                : block.type === 'audio'
                  ? t('音频内容', 'Audio')
                  : t('图片内容', 'Image')),
            subtitle: block.title || t('对话生成媒体', 'Chat media'),
            cacheKey: isUrl ? `${block.type}:url:${url}` : `${block.type}:artifact:${taskId}:${relPath}`,
            url,
            taskId,
            relPath,
            orderIndex: order++,
          });
        }
      }

      for (const att of msg.attachments ?? []) {
        if (att.availability === 'missing') continue;
        const mediaKind = classifyMediaFileName(att.name, att.mimeType);
        if (mediaKind) {
          const mediaKey = `media:att:${att.id}`;
          if (seen.has(mediaKey)) continue;
          seen.add(mediaKey);
          media.push({
            key: mediaKey,
            kind: mediaKind,
            title: att.name,
            subtitle: att.size
              ? t(`对话附件 · ${formatFileSize(att.size)}`, `Chat attachment · ${formatFileSize(att.size)}`)
              : t('对话附件', 'Chat attachment'),
            cacheKey: `att:${mediaKind}:${msg.id}:${att.id}`,
            messageId: msg.id,
            attachmentId: att.id,
            ...(conv?.id ? { conversationId: conv.id } : {}),
            orderIndex: order++,
          });
        } else {
          const docKey = `doc:att:${att.id}`;
          if (seen.has(docKey)) continue;
          seen.add(docKey);
          files.push({
            key: docKey,
            name: att.name,
            subtitle: t('对话附件', 'Chat attachment'),
            sizeBytes: att.size,
            orderIndex: order++,
            previewSource: {
              kind: 'attachment',
              messageId: msg.id,
              attachmentId: att.id,
              ...(conv?.id ? { conversationId: conv.id } : {}),
            },
          });
        }
      }
    }

    return { fileEntries: files, mediaEntries: media };
  }, [chatSnapshot?.conversations, hiddenKeys, t, tasks]);

  const pinSet = useMemo(() => new Set(pinnedKeys), [pinnedKeys]);
  const lower = query.trim().toLowerCase();

  const visibleFiles = useMemo(() => {
    const filtered = !lower
      ? fileEntries
      : fileEntries.filter(
          (item) =>
            item.name.toLowerCase().includes(lower) ||
            item.subtitle.toLowerCase().includes(lower),
        );
    return [...filtered].sort((a, b) => {
      const aPinned = pinSet.has(a.key);
      const bPinned = pinSet.has(b.key);
      if (aPinned !== bPinned) return aPinned ? -1 : 1;
      if (sortMode === 'name') return a.name.localeCompare(b.name, lang);
      return a.orderIndex - b.orderIndex;
    });
  }, [fileEntries, lang, lower, pinSet, sortMode]);

  const visibleMedia = useMemo(() => {
    const filtered = !lower
      ? mediaEntries
      : mediaEntries.filter(
          (item) =>
            item.title.toLowerCase().includes(lower) ||
            (item.subtitle?.toLowerCase().includes(lower) ?? false),
        );
    return [...filtered].sort((a, b) => {
      const aPinned = pinSet.has(a.key);
      const bPinned = pinSet.has(b.key);
      if (aPinned !== bPinned) return aPinned ? -1 : 1;
      if (sortMode === 'name') return a.title.localeCompare(b.title, lang);
      return a.orderIndex - b.orderIndex;
    });
  }, [lang, lower, mediaEntries, pinSet, sortMode]);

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

  const confirmPayload = useMemo<MobileLibraryDeleteConfirmPayload | null>(
    () => (pendingDeleteEntries ? buildLibraryDeleteConfirmPayload(pendingDeleteEntries) : null),
    [pendingDeleteEntries],
  );

  const handleConfirmDelete = useCallback(async () => {
    if (!pendingDeleteEntries || pendingDeleteEntries.length === 0 || deleting) return;
    setDeleting(true);

    const hadArtifacts = pendingDeleteEntries.some((entry) => isLibraryTaskArtifact(entry));
    const result = await executeLibraryDeletion(pendingDeleteEntries, {
      deleteOne: (taskId, relPath) =>
        bridge.call<ArtifactDeleteResult>('artifacts.delete', { taskId, relPath }),
      deleteBatch: (items) =>
        bridge.call<ArtifactBatchDeleteResult>('artifacts.deleteBatch', { items }),
    });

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

      setPreviewDoc((prev) => (prev && result.deletedEntryKeys.has(prev.key) ? null : prev));
      setPreviewMedia((prev) => (prev && result.deletedEntryKeys.has(prev.key) ? null : prev));

      if (hadArtifacts && result.succeededCount > 0) {
        void refreshTasks();
      }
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
        showToast(t('删除失败', 'Delete failed'));
        break;
      case 'single-trashed':
        showToast(t('已移入电脑回收站', 'Moved to desktop Trash'));
        break;
      case 'single-removed':
        showToast(t('已从产出库移除', 'Removed from Library'));
        break;
      case 'batch-all':
        showToast(
          t(`已清理 ${result.succeededCount} 项`, `Removed ${result.succeededCount} items`),
        );
        break;
      case 'batch-partial':
        showToast(
          t(
            `已清理 ${result.succeededCount} 项，${result.failedCount} 项失败`,
            `Removed ${result.succeededCount} items (${result.failedCount} failed)`,
          ),
        );
        break;
    }
  }, [bridge, deleting, pendingDeleteEntries, refreshTasks, showToast, t]);

  const activePreviewDoc =
    previewDoc && fileEntries.some((item) => item.key === previewDoc.key) ? previewDoc : null;
  const activePreviewMedia =
    previewMedia && mediaEntries.some((item) => item.key === previewMedia.key)
      ? previewMedia
      : null;

  const downloadFileEntry = useCallback(
    async (item: LibraryFileEntry) => {
      void hapticTap('light');
      let sessionId: string | undefined;
      try {
        const res = await bridge.call<DocPreviewOpenResult>(
          'docPreview.openSession',
          item.previewSource,
        );
        if (!res.ok) {
          showToast(res.error || t('无法读取文件', 'Unable to read file'));
          return;
        }
        sessionId = res.sessionId;
        const hasHttpBase = Boolean(bridge.getState().activeEndpoint?.httpBaseUrl);
        const fullDocUrl = res.docUrl && hasHttpBase ? bridge.resolveAssetUrl(res.docUrl) : null;
        const fileName = res.fileName || item.name;
        if (fullDocUrl) {
          const ok = await triggerFileDownload({ url: fullDocUrl, fileName });
          showToast(ok ? t('开始下载', 'Download started') : t('下载失败', 'Download failed'));
          return;
        }
        if (!res.sessionId) {
          showToast(t('当前环境暂不支持下载', 'Downloads unavailable here'));
          return;
        }
        const asset = await bridge.call<{ ok: boolean; mimeType?: string; base64?: string }>(
          'docPreview.readAsset',
          { sessionId: res.sessionId },
          35_000,
        );
        if (!asset.ok || !asset.base64) {
          showToast(t('无法读取文件内容', 'Unable to read file content'));
          return;
        }
        const bytes = decodeBase64ToBytes(asset.base64);
        const buf = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
        const blob = new Blob([buf], { type: asset.mimeType || 'application/octet-stream' });
        const ok = await triggerFileDownload({ blob, fileName });
        showToast(ok ? t('开始下载', 'Download started') : t('下载失败', 'Download failed'));
      } catch {
        showToast(t('下载失败', 'Download failed'));
      } finally {
        if (sessionId) {
          void bridge.call('docPreview.closeSession', { sessionId }).catch(() => undefined);
        }
      }
    },
    [bridge, showToast, t],
  );

  const shareFileEntry = useCallback(
    async (item: LibraryFileEntry) => {
      void hapticTap('light');
      const res = await shareOrCopyItem({
        title: item.name,
        text: isEn ? `${item.name} (${item.subtitle})` : `${item.name}（${item.subtitle}）`,
      });
      if (res === 'copied') showToast(t('已复制文件名称', 'Copied file name'));
      else if (res === 'failed') showToast(t('当前环境不支持分享', 'Sharing unavailable'));
    },
    [isEn, showToast, t],
  );

  const headerRightSlot = (
    <>
      <button
        type="button"
        aria-label={menuCopy.optionsLabel}
        {...headerMenu.triggerProps}
        onClick={() => {
          void hapticTap('light');
          headerMenu.triggerProps.onClick?.();
        }}
        className="m-float-btn inline-flex size-[44px] items-center justify-center rounded-full text-[var(--m-ink)] transition active:scale-95"
      >
        <MoreHorizontal size={20} strokeWidth={2} />
      </button>

      {headerMenu.renderPanel(
        'w-[228px] rounded-[24px] p-2',
        <div role="menu" aria-label={menuCopy.moreOptionsLabel} className="space-y-0.5">
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              headerMenu.close();
              setSearchOpen((prev) => {
                if (prev) setQuery('');
                return !prev;
              });
            }}
            className="flex h-11 w-full items-center gap-3 rounded-2xl px-3 text-left text-[15px] font-medium text-[var(--m-ink)] transition active:bg-[var(--m-surface-hover)]"
          >
            <Search size={17} strokeWidth={1.85} className="text-[var(--m-ink-secondary)]" />
            <span>{searchOpen ? menuCopy.searchHide : menuCopy.searchShow}</span>
          </button>

          <button
            type="button"
            role="menuitem"
            onClick={() => {
              headerMenu.close();
              setSortMode('recent');
            }}
            className="flex h-11 w-full items-center justify-between gap-3 rounded-2xl px-3 text-left text-[15px] font-medium text-[var(--m-ink)] transition active:bg-[var(--m-surface-hover)]"
          >
            <span className="flex items-center gap-3">
              <ArrowUpDown size={17} strokeWidth={1.85} className="text-[var(--m-ink-secondary)]" />
              <span>{menuCopy.sortRecent}</span>
            </span>
            {sortMode === 'recent' ? <Check size={16} className="text-[var(--m-ink)]" /> : null}
          </button>

          <button
            type="button"
            role="menuitem"
            onClick={() => {
              headerMenu.close();
              setSortMode('name');
            }}
            className="flex h-11 w-full items-center justify-between gap-3 rounded-2xl px-3 text-left text-[15px] font-medium text-[var(--m-ink)] transition active:bg-[var(--m-surface-hover)]"
          >
            <span className="flex items-center gap-3">
              <ArrowUpDown size={17} strokeWidth={1.85} className="text-[var(--m-ink-secondary)]" />
              <span>{menuCopy.sortName}</span>
            </span>
            {sortMode === 'name' ? <Check size={16} className="text-[var(--m-ink)]" /> : null}
          </button>

          <button
            type="button"
            role="menuitem"
            aria-disabled={!selectMode && activeItems.length === 0}
            onClick={() => {
              if (!selectMode && activeItems.length === 0) return;
              headerMenu.close();
              if (selectMode) exitSelectMode();
              else setSelectMode(true);
            }}
            className="flex h-11 w-full items-center gap-3 rounded-2xl px-3 text-left text-[15px] font-medium text-[var(--m-ink)] transition active:bg-[var(--m-surface-hover)] aria-disabled:cursor-not-allowed aria-disabled:opacity-45"
          >
            <CheckSquare size={17} strokeWidth={1.85} className="text-[var(--m-ink-secondary)]" />
            <span>{selectMode ? menuCopy.done : menuCopy.batchManage}</span>
          </button>

          <div className="mx-2 my-1 h-px bg-[var(--m-border)]" />

          <button
            type="button"
            role="menuitem"
            onClick={() => {
              headerMenu.close();
              setPinnedKeys(readLibraryPins());
              setHiddenKeys(readLibraryHiddenKeys());
              void refreshTasks();
              void refreshChat?.();
              showToast(t('正在刷新产出库…', 'Refreshing library…'));
            }}
            className="flex h-11 w-full items-center gap-3 rounded-2xl px-3 text-left text-[15px] font-medium text-[var(--m-ink)] transition active:bg-[var(--m-surface-hover)]"
          >
            <RefreshCw size={17} strokeWidth={1.85} className="text-[var(--m-ink-secondary)]" />
            <span>{menuCopy.refresh}</span>
          </button>
        </div>,
      )}
    </>
  );

  const showSearchInput = searchOpen || Boolean(query);
  const autoLoadMedia = prefs?.mediaAutoLoad ?? true;

  return (
    <div className="flex min-h-0 flex-1 flex-col bg-[var(--m-bg)] text-[var(--m-ink)]">
      {/* Meta Muse Top Header: '=' left | Centered Buddy Medallion + Name Pill | '•••' right */}
      <BuddyHeaderStage
        mode="buddy"
        floating={false}
        drawerOpen={false}
        onOpenDrawer={openDrawer}
        rightSlot={headerRightSlot}
      />

      <div
        className={`mobile-scroll-pane m-scroll min-h-0 flex-1 overflow-y-auto px-4 pt-1 ${
          dockVisible ? 'pb-24' : 'pb-28'
        }`}
      >
        <div className="mx-auto w-full max-w-2xl">
          {/* Optional Search Input (toggled via top-right '•••' menu) */}
          {showSearchInput ? (
            <div className="mb-3 flex h-11 items-center gap-2.5 rounded-full border border-[var(--m-border)] bg-[var(--m-surface-muted)] px-4">
              <Search size={16} className="shrink-0 text-[var(--m-ink-tertiary)]" />
              <input
                type="search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder={t('搜索文件、报告或媒体…', 'Search files, reports, or media…')}
                aria-label={t('搜索产出库', 'Search library')}
                className="min-w-0 flex-1 bg-transparent text-[14.5px] text-[var(--m-ink)] placeholder:text-[var(--m-ink-quaternary)] outline-none"
              />
              <button
                type="button"
                aria-label={query ? t('清空搜索', 'Clear search') : menuCopy.searchHide}
                onClick={() => {
                  if (query) setQuery('');
                  else setSearchOpen(false);
                }}
                className="inline-flex size-6 items-center justify-center rounded-full text-[var(--m-ink-tertiary)]"
              >
                <X size={14} />
              </button>
            </div>
          ) : null}

          {/* Meta Muse 2-Segment Pill Switcher: 文件 | 媒体 */}
          <div
            role="tablist"
            aria-label={t('产出库分类', 'Library sections')}
            className="grid h-[52px] grid-cols-2 items-center rounded-full border border-[var(--m-border)] bg-[var(--m-surface)] p-[4px]"
          >
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'files'}
              onClick={() => {
                void hapticTap('light');
                switchTab('files');
              }}
              className={`h-full rounded-full text-[15px] transition active:scale-[0.98] ${
                tab === 'files'
                  ? 'bg-[var(--m-surface-muted)] font-medium text-[var(--m-ink)]'
                  : 'font-medium text-[var(--m-ink-secondary)]'
              }`}
            >
              {t('文件', 'Files')}
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'media'}
              onClick={() => {
                void hapticTap('light');
                switchTab('media');
              }}
              className={`h-full rounded-full text-[15px] transition active:scale-[0.98] ${
                tab === 'media'
                  ? 'bg-[var(--m-surface-muted)] font-medium text-[var(--m-ink)]'
                  : 'font-medium text-[var(--m-ink-secondary)]'
              }`}
            >
              {t('媒体', 'Media')}
            </button>
          </div>

          {selectMode ? (
            <div
              role="toolbar"
              aria-label={menuCopy.batchManage}
              className="mt-3 flex flex-wrap items-center justify-between gap-2.5 rounded-[22px] border border-[var(--m-border)] bg-[var(--m-surface)] px-3.5 py-2.5 shadow-[var(--m-shadow-card)]"
            >
              <div className="flex items-center gap-2.5">
                <span className="text-[13px] font-medium text-[var(--m-ink)] tabular-nums">
                  {t(`已选 ${selectedEntries.length} 项`, `${selectedEntries.length} selected`)}
                </span>
                <button
                  type="button"
                  aria-disabled={activeItems.length === 0}
                  onClick={() => {
                    void hapticTap('light');
                    toggleSelectAll();
                  }}
                  className="rounded-xl px-2 py-1 text-[12.5px] font-medium text-[var(--m-ink-secondary)] active:bg-[var(--m-surface-hover)] aria-disabled:opacity-45"
                >
                  {allSelected ? menuCopy.deselectAll : menuCopy.selectAll}
                </button>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  aria-disabled={selectedEntries.length === 0 || deleting}
                  onClick={() => {
                    if (selectedEntries.length === 0 || deleting) return;
                    void hapticTap('light');
                    requestDeleteEntries(selectedEntries);
                  }}
                  className="inline-flex h-8.5 items-center gap-1.5 rounded-xl bg-[var(--m-danger)] px-3 text-[12.5px] font-semibold text-white transition active:brightness-95 aria-disabled:opacity-45"
                >
                  <Trash2 size={13.5} strokeWidth={2} />
                  <span>{menuCopy.deleteSelected}</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    void hapticTap('light');
                    exitSelectMode();
                  }}
                  className="inline-flex h-8.5 items-center rounded-xl border border-[var(--m-border)] bg-[var(--m-surface-muted)] px-3 text-[12.5px] font-medium text-[var(--m-ink)]"
                >
                  {menuCopy.done}
                </button>
              </div>
            </div>
          ) : null}

          {tab === 'files' ? (
            visibleFiles.length === 0 ? (
              <div className="flex flex-col items-center px-6 py-20 text-center">
                <div className="flex size-14 items-center justify-center rounded-full bg-[var(--m-surface-muted)] text-[var(--m-ink-tertiary)]">
                  <FolderOpen size={25} strokeWidth={1.6} />
                </div>
                <h2 className="mt-3.5 text-[16px] font-semibold text-[var(--m-ink)]">
                  {fileEntries.length === 0
                    ? t('暂无文件产物', 'No files yet')
                    : t('没有匹配的文件', 'No matching files')}
                </h2>
                <p className="mt-1.5 max-w-xs text-[13px] leading-relaxed text-[var(--m-ink-tertiary)]">
                  {t(
                    '电脑端生成的文档报告、Markdown 笔记、表格及附件都会自动整理在这里。',
                    'Documents, Markdown notes, spreadsheets, and attachments from desktop appear here automatically.',
                  )}
                </p>
              </div>
            ) : (
              <div className="mt-3 space-y-0.5">
                {visibleFiles.map((item) => {
                  const ext = item.name.includes('.') ? item.name.split('.').pop() : undefined;
                  const pinned = pinSet.has(item.key);
                  const selected = selectedKeys.has(item.key);
                  return (
                    <div
                      key={item.key}
                      className={`flex min-h-[66px] items-center gap-2 rounded-2xl px-1.5 py-2 transition ${
                        selectMode && selected
                          ? 'bg-[var(--m-accent-soft)] ring-1 ring-[var(--m-accent)]/40'
                          : 'active:bg-[var(--m-surface-hover)]'
                      }`}
                    >
                      <button
                        type="button"
                        aria-pressed={selectMode ? selected : undefined}
                        onClick={() => {
                          void hapticTap('light');
                          if (selectMode) {
                            toggleSelectKey(item.key);
                            return;
                          }
                          setPreviewDoc({
                            key: item.key,
                            source: item.previewSource,
                            title: item.name,
                          });
                        }}
                        className="flex min-w-0 flex-1 items-center gap-3.5 text-left"
                      >
                        {selectMode ? (
                          <span
                            aria-hidden="true"
                            className={`inline-flex size-5 shrink-0 items-center justify-center rounded-full border transition ${
                              selected
                                ? 'border-[var(--m-accent)] bg-[var(--m-accent)] text-white shadow-[var(--m-shadow-card)]'
                                : 'border-[var(--m-border-strong)] bg-[var(--m-surface)] text-transparent'
                            }`}
                          >
                            <Check size={12} strokeWidth={2.6} />
                          </span>
                        ) : null}
                        <MobileFileIcon
                          fileName={item.name}
                          extension={ext}
                          className="h-9 w-8 shrink-0"
                        />
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1.5">
                            <span className="truncate text-[16px] font-medium text-[var(--m-ink)]">
                              {item.name}
                            </span>
                            {pinned ? (
                              <Pin
                                size={12}
                                aria-label={t('已置顶', 'Pinned')}
                                className="shrink-0 text-[var(--m-ink-tertiary)]"
                              />
                            ) : null}
                          </div>
                          <div className="mt-0.5 truncate text-[13.5px] text-[var(--m-ink-tertiary)]">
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
                            setPreviewDoc({
                              key: item.key,
                              source: item.previewSource,
                              title: item.name,
                            })
                          }
                          onDownload={() => void downloadFileEntry(item)}
                          onTogglePin={() => togglePin(item.key)}
                          onShare={() => void shareFileEntry(item)}
                          onDelete={() => requestDeleteEntries([item])}
                        />
                      ) : null}
                    </div>
                  );
                })}
              </div>
            )
          ) : visibleMedia.length === 0 ? (
            <div className="flex flex-col items-center px-6 py-20 text-center">
              <div className="flex size-14 items-center justify-center rounded-full bg-[var(--m-surface-muted)] text-[var(--m-ink-tertiary)]">
                <ImageIcon size={25} strokeWidth={1.6} />
              </div>
              <h2 className="mt-3.5 text-[16px] font-semibold text-[var(--m-ink)]">
                {mediaEntries.length === 0
                  ? t('暂无媒体内容', 'No media yet')
                  : t('没有匹配的媒体', 'No matching media')}
              </h2>
              <p className="mt-1.5 max-w-xs text-[13px] leading-relaxed text-[var(--m-ink-tertiary)]">
                {t(
                  '生成的图片、图表、视频和音频附件会自动归纳在 3 列画廊网格中。',
                  'Generated images, charts, videos, and audio clips appear here in a 3-column gallery.',
                )}
              </p>
            </div>
          ) : (
            <div className="mt-4 grid grid-cols-3 gap-2.5">
              {visibleMedia.map((item) => (
                <LibraryMediaTile
                  key={item.key}
                  item={item}
                  pinned={pinSet.has(item.key)}
                  autoLoad={autoLoadMedia}
                  selectMode={selectMode}
                  selected={selectedKeys.has(item.key)}
                  onSelect={() => setPreviewMedia(item)}
                  onToggleSelect={() => toggleSelectKey(item.key)}
                />
              ))}
            </div>
          )}
        </div>
      </div>

      <DocPreviewDialog
        source={activePreviewDoc?.source ?? null}
        title={activePreviewDoc?.title}
        pinned={activePreviewDoc ? pinSet.has(activePreviewDoc.key) : false}
        onTogglePin={activePreviewDoc ? () => togglePin(activePreviewDoc.key, true) : undefined}
        onDelete={
          activePreviewDoc
            ? () => {
                const entry = fileEntries.find((item) => item.key === activePreviewDoc.key);
                if (entry) requestDeleteEntries([entry]);
              }
            : undefined
        }
        onClose={() => setPreviewDoc(null)}
      />

      <MobileMediaPreviewDialog
        item={activePreviewMedia}
        pinned={activePreviewMedia ? pinSet.has(activePreviewMedia.key) : false}
        onTogglePin={activePreviewMedia ? () => togglePin(activePreviewMedia.key, true) : undefined}
        onDelete={(target) => {
          const entry = mediaEntries.find((item) => item.key === target.key);
          if (entry) requestDeleteEntries([entry]);
        }}
        onClose={() => setPreviewMedia(null)}
      />

      <MobileLibraryDeleteDialog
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
          className="pointer-events-none fixed bottom-24 left-1/2 z-50 -translate-x-1/2 whitespace-nowrap rounded-full bg-[var(--m-ink)] px-4 py-2 text-xs font-medium text-[var(--m-bg)] shadow-[var(--m-shadow-popover)]"
        >
          {toast}
        </div>
      ) : null}
    </div>
  );
}
