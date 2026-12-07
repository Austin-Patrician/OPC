import type { Conversation, WorkTask } from '@opc/shared/domain';
import { formatFileSize } from '@opc/shared/fileIcons';
import type { DocPreviewSource } from '@opc/shared/ipc';
import {
  getArtifactLibraryKeys,
  isLibraryTaskArtifact,
  normalizeArtifactRelPath,
} from '@opc/shared';

export { getArtifactLibraryKeys, isLibraryTaskArtifact };

export type LibraryTab = 'files' | 'media';
export type LibrarySortMode = 'recent' | 'name';

export interface LibraryFileEntry {
  key: string;
  name: string;
  subtitle: string;
  sizeBytes?: number;
  orderIndex: number;
  taskId?: string;
  relPath?: string;
  localPath?: string;
  previewSource: DocPreviewSource;
}

export interface LibraryMediaEntry {
  key: string;
  kind: 'image' | 'video' | 'audio';
  title: string;
  subtitle: string;
  sizeBytes?: number;
  cacheKey: string;
  url?: string;
  taskId?: string;
  relPath?: string;
  messageId?: string;
  attachmentId?: string;
  conversationId?: string;
  localPath?: string;
  previewSource?: DocPreviewSource;
  orderIndex: number;
}

export interface LibrarySourceLabels {
  taskDeliverable: string;
  taskMedia: string;
  chatFile: string;
  chatMedia: string;
  chatAttachment: string;
  image: string;
  video: string;
  audio: string;
}

const IMAGE_EXT_RE = /\.(png|jpe?g|webp|gif|bmp|svg|avif)$/i;
const VIDEO_EXT_RE = /\.(mp4|webm|ogv|mov|m4v)$/i;
const AUDIO_EXT_RE = /\.(mp3|wav|ogg|m4a|aac|flac)$/i;
const PIN_STORAGE_KEY = 'buddy.desktop.library_pins.v1';
const HIDDEN_STORAGE_KEY = 'buddy.desktop.library_hidden.v1';
const MAX_HIDDEN_KEYS = 2000;

/** Classifies a file or attachment MIME type / extension into a gallery media kind. */
export function classifyLibraryMedia(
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

function basenameFromPath(rawPath: string): string {
  return rawPath.split(/[\\/]/).pop() || rawPath;
}

const FENCED_CODE_BLOCK_RE = /(?:^|\n)[ \t]{0,3}(`{3,}|~{3,})[^\n]*[\s\S]*?(?:\n[ \t]{0,3}\1[ \t]*(?=\n|$)|$)/g;
const INLINE_CODE_SPAN_RE = /(`+)[\s\S]*?\1/g;
const MARKDOWN_IMAGE_RE = /!\[([^\]]*)\]\(([^)\s]+)(?:\s+["'][^"']*["'])?\)/g;

/** Extracts HTTPS inline images from Markdown while skipping code fences and inline code spans. */
export function extractMarkdownImages(markdown: string): Array<{ url: string; alt: string }> {
  if (!markdown || !markdown.includes('![')) return [];
  const stripped = markdown.replace(FENCED_CODE_BLOCK_RE, '\n').replace(INLINE_CODE_SPAN_RE, ' ');
  const results: Array<{ url: string; alt: string }> = [];
  let match: RegExpExecArray | null;
  MARKDOWN_IMAGE_RE.lastIndex = 0;
  while ((match = MARKDOWN_IMAGE_RE.exec(stripped)) !== null) {
    const rawAlt = match[1]?.trim() ?? '';
    let rawUrl = match[2]?.trim() ?? '';
    if (rawUrl.startsWith('<') && rawUrl.endsWith('>')) {
      rawUrl = rawUrl.slice(1, -1).trim();
    }
    if (!rawUrl) continue;
    try {
      const parsed = new URL(rawUrl);
      if (parsed.protocol === 'https:') {
        results.push({ url: parsed.href, alt: rawAlt });
      }
    } catch {
      // Ignore malformed URLs inside Markdown prose.
    }
  }
  return results;
}

/** Collects and deduplicates task deliverables, chat files, and media newest-first. */
export function collectLibraryEntries(input: {
  tasks: readonly WorkTask[];
  conversations: readonly Conversation[];
  labels: LibrarySourceLabels;
  hiddenKeys?: ReadonlySet<string>;
}): { fileEntries: LibraryFileEntry[]; mediaEntries: LibraryMediaEntry[] } {
  const { tasks, conversations, labels, hiddenKeys } = input;
  const files: LibraryFileEntry[] = [];
  const media: LibraryMediaEntry[] = [];
  const seen = new Set<string>(hiddenKeys ?? []);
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
      const name = basenameFromPath(relPath);
      const mediaKind = classifyLibraryMedia(name);
      if (mediaKind) {
        const mediaKey = `media:artifact:${task.id}:${relPath}`;
        if (seen.has(mediaKey)) continue;
        seen.add(mediaKey);
        media.push({
          key: mediaKey,
          kind: mediaKind,
          title: name,
          subtitle: task.title || labels.taskMedia,
          sizeBytes: art.bytes,
          cacheKey: `${mediaKind}:artifact:${task.id}:${relPath}`,
          taskId: task.id,
          relPath,
          previewSource: { kind: 'artifact', taskId: task.id, relPath },
          orderIndex: order++,
        });
      } else {
        const docKey = `doc:artifact:${task.id}:${relPath}`;
        if (seen.has(docKey)) continue;
        seen.add(docKey);
        files.push({
          key: docKey,
          name,
          subtitle: task.title || labels.taskDeliverable,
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

  // 2. Chat conversation file blocks, media blocks, Markdown inline images, and attachments
  for (const conv of conversations) {
    const messages = [...(conv.messages ?? [])].reverse();
    for (const msg of messages) {
      for (const block of msg.content ?? []) {
        if (block.type === 'file') {
          const relPath = normalizeArtifactRelPath(block.source.relPath);
          if (isDeletedKnownTaskArtifact(block.source.taskId, relPath)) continue;
          const rawName = block.name || relPath;
          const name = basenameFromPath(rawName);
          const mediaKind = classifyLibraryMedia(name);
          if (mediaKind) {
            const mediaKey = `media:artifact:${block.source.taskId}:${relPath}`;
            if (seen.has(mediaKey)) continue;
            seen.add(mediaKey);
            media.push({
              key: mediaKey,
              kind: mediaKind,
              title: name,
              subtitle: block.title || labels.chatMedia,
              cacheKey: `${mediaKind}:artifact:${block.source.taskId}:${relPath}`,
              taskId: block.source.taskId,
              relPath,
              previewSource: {
                kind: 'artifact',
                taskId: block.source.taskId,
                relPath,
              },
              orderIndex: order++,
            });
          } else {
            const docKey = `doc:artifact:${block.source.taskId}:${relPath}`;
            if (seen.has(docKey)) continue;
            seen.add(docKey);
            files.push({
              key: docKey,
              name,
              subtitle: block.title || labels.chatFile,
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
          const url = isUrl
            ? (block.source as { type: 'url'; url: string }).url
            : undefined;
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
          const fallbackName = relPath ? basenameFromPath(relPath) : undefined;
          const fallbackKindLabel =
            block.type === 'video'
              ? labels.video
              : block.type === 'audio'
                ? labels.audio
                : labels.image;
          media.push({
            key: mediaKey,
            kind: block.type,
            title: block.alt || block.title || fallbackName || fallbackKindLabel,
            subtitle: block.title || labels.chatMedia,
            cacheKey: isUrl
              ? `${block.type}:url:${url}`
              : `${block.type}:artifact:${taskId}:${relPath}`,
            url,
            taskId,
            relPath,
            ...(taskId && relPath ? { previewSource: { kind: 'artifact', taskId, relPath } } : {}),
            orderIndex: order++,
          });
        } else if (block.type === 'markdown') {
          for (const mdImage of extractMarkdownImages(block.text)) {
            const mediaKey = `media:url:${mdImage.url}`;
            if (seen.has(mediaKey)) continue;
            seen.add(mediaKey);
            media.push({
              key: mediaKey,
              kind: 'image',
              title: mdImage.alt || labels.image,
              subtitle: labels.chatMedia,
              cacheKey: `md-image:${mdImage.url}`,
              url: mdImage.url,
              orderIndex: order++,
            });
          }
        }
      }

      for (const att of msg.attachments ?? []) {
        if (att.availability === 'missing') continue;
        const mediaKind = classifyLibraryMedia(att.name, att.mimeType);
        const previewSource: DocPreviewSource = {
          kind: 'attachment',
          messageId: msg.id,
          attachmentId: att.id,
          ...(conv.id ? { conversationId: conv.id } : {}),
        };
        if (mediaKind) {
          const mediaKey = `media:att:${att.id}`;
          if (seen.has(mediaKey)) continue;
          seen.add(mediaKey);
          media.push({
            key: mediaKey,
            kind: mediaKind,
            title: att.name,
            subtitle: att.size
              ? `${labels.chatAttachment} · ${formatFileSize(att.size)}`
              : labels.chatAttachment,
            sizeBytes: att.size,
            cacheKey: `att:${mediaKind}:${msg.id}:${att.id}`,
            messageId: msg.id,
            attachmentId: att.id,
            ...(conv.id ? { conversationId: conv.id } : {}),
            ...(att.path ? { localPath: att.path } : {}),
            previewSource,
            orderIndex: order++,
          });
        } else {
          const docKey = `doc:att:${att.id}`;
          if (seen.has(docKey)) continue;
          seen.add(docKey);
          files.push({
            key: docKey,
            name: att.name,
            subtitle: labels.chatAttachment,
            sizeBytes: att.size,
            orderIndex: order++,
            ...(att.path ? { localPath: att.path } : {}),
            previewSource,
          });
        }
      }
    }
  }

  return { fileEntries: files, mediaEntries: media };
}

/** Filters files by search query and orders pinned items first, then by recent or name. */
export function filterAndSortFiles(
  entries: readonly LibraryFileEntry[],
  opts: {
    query: string;
    sortMode: LibrarySortMode;
    pinSet: ReadonlySet<string>;
    locale: string;
  },
): LibraryFileEntry[] {
  const lower = opts.query.trim().toLowerCase();
  const filtered = !lower
    ? entries
    : entries.filter(
        (item) =>
          item.name.toLowerCase().includes(lower) ||
          item.subtitle.toLowerCase().includes(lower),
      );
  return [...filtered].sort((a, b) => {
    const aPinned = opts.pinSet.has(a.key);
    const bPinned = opts.pinSet.has(b.key);
    if (aPinned !== bPinned) return aPinned ? -1 : 1;
    if (opts.sortMode === 'name') return a.name.localeCompare(b.name, opts.locale);
    return a.orderIndex - b.orderIndex;
  });
}

/** Filters media entries by search query and orders pinned items first, then by recent or name. */
export function filterAndSortMedia(
  entries: readonly LibraryMediaEntry[],
  opts: {
    query: string;
    sortMode: LibrarySortMode;
    pinSet: ReadonlySet<string>;
    locale: string;
  },
): LibraryMediaEntry[] {
  const lower = opts.query.trim().toLowerCase();
  const filtered = !lower
    ? entries
    : entries.filter(
        (item) =>
          item.title.toLowerCase().includes(lower) ||
          item.subtitle.toLowerCase().includes(lower),
      );
  return [...filtered].sort((a, b) => {
    const aPinned = opts.pinSet.has(a.key);
    const bPinned = opts.pinSet.has(b.key);
    if (aPinned !== bPinned) return aPinned ? -1 : 1;
    if (opts.sortMode === 'name') return a.title.localeCompare(b.title, opts.locale);
    return a.orderIndex - b.orderIndex;
  });
}

export function readLibraryPins(): string[] {
  try {
    const raw = globalThis.localStorage?.getItem(PIN_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed)
      ? parsed.filter((v): v is string => typeof v === 'string')
      : [];
  } catch {
    return [];
  }
}

export function writeLibraryPins(keys: readonly string[]): void {
  try {
    globalThis.localStorage?.setItem(PIN_STORAGE_KEY, JSON.stringify(keys));
  } catch {
    // Ignore storage quota / SSR errors.
  }
}

export function readLibraryHiddenKeys(): string[] {
  try {
    const raw = globalThis.localStorage?.getItem(HIDDEN_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed)
      ? parsed.filter((v): v is string => typeof v === 'string')
      : [];
  } catch {
    return [];
  }
}

export function writeLibraryHiddenKeys(keys: readonly string[]): void {
  try {
    const deduped = Array.from(
      new Set(keys.filter((v): v is string => typeof v === 'string' && v.length > 0)),
    ).slice(-MAX_HIDDEN_KEYS);
    globalThis.localStorage?.setItem(HIDDEN_STORAGE_KEY, JSON.stringify(deduped));
  } catch {
    // Ignore storage quota / SSR errors.
  }
}
