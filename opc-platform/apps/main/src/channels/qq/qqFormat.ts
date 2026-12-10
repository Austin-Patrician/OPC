import path from 'node:path';
import type { ChatContentBlock } from '@opc/shared/domain';
import { withoutDesktopMediaUrls } from '../blockArtifacts';
import { buildWeComOutboundMessages, splitUtf8Chunks } from '../wecom/wecomFormat';

export const QQ_MAX_MESSAGE_BYTES = 2000;
export const QQ_MAX_MEDIA_BYTES = 10 * 1024 * 1024;

const IMAGE_EXTENSIONS = new Set(['.png', '.jpg', '.jpeg', '.gif', '.webp']);
const VIDEO_EXTENSIONS = new Set(['.mp4']);
const VOICE_EXTENSIONS = new Set(['.silk', '.mp3', '.wav', '.amr']);

export type QQParsedAddress = {
  chatKind: 'p2p' | 'group';
  targetId: string;
};

export interface QQInboundAttachment {
  url?: string;
  filename?: string;
  content_type?: string;
  size?: number;
}

export function formatQQAddress(chatKind: 'p2p' | 'group', targetId: string): string {
  return chatKind === 'group' ? `qq:group:${targetId}` : `qq:dm:${targetId}`;
}

export function parseQQAddress(address: string): QQParsedAddress | null {
  const trimmed = address.trim();
  if (!trimmed) return null;
  if (trimmed.startsWith('qq:dm:')) {
    const targetId = trimmed.slice('qq:dm:'.length).trim();
    return targetId ? { chatKind: 'p2p', targetId } : null;
  }
  if (trimmed.startsWith('qq:group:')) {
    const targetId = trimmed.slice('qq:group:'.length).trim();
    return targetId ? { chatKind: 'group', targetId } : null;
  }
  return null;
}

/** Strips QQ group @mention tags and leading bot mentions while preserving message newlines. */
export function stripQQAtMention(text: string): string {
  return text
    .replace(/<@!?\d+>/g, '')
    .replace(/^(?:@[^\s\u2005]+\s*)+/u, '')
    .replace(/[ \t]+\n/g, '\n')
    .trim();
}

/** Converts Markdown blocks into clean readable plain text when QQ Markdown mode is disabled. */
export function markdownToQQPlainText(markdown: string): string {
  return withoutDesktopMediaUrls(markdown)
    .replace(/```[^\n]*\n([\s\S]*?)```/g, '$1')
    .replace(/`([^`\n]+)`/g, '$1')
    .replace(/\[([^\]\n]+)\]\((https?:\/\/[^)\s]+)\)/g, '$1 ($2)')
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/\*\*(.+?)\*\*/g, '$1')
    .replace(/__(.+?)__/g, '$1')
    .replace(/~~(.+?)~~/g, '$1')
    .replace(/^>\s?/gm, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/** Renders Buddy response blocks into QQ outbound chunks respecting markdown toggle and byte limits. */
export function buildQQOutboundMessages(
  blocks?: readonly ChatContentBlock[],
  fallbackText?: string,
  options: { markdownEnabled?: boolean } = {},
): string[] {
  const markdownEnabled = options.markdownEnabled ?? true;
  const mdChunks = buildWeComOutboundMessages(blocks, fallbackText);
  if (mdChunks.length === 0) return [];
  const combined = mdChunks.join('\n\n');
  const text = markdownEnabled ? combined : markdownToQQPlainText(combined);
  if (!text) return [];
  return splitUtf8Chunks(text, QQ_MAX_MESSAGE_BYTES);
}

/** Maps a local outbound attachment to QQ OpenAPI v2 rich-media `file_type` (`1`..`4`). */
export function detectQQMediaType(
  filePath: string,
  sizeBytes: number,
): { kind: 'upload'; fileType: 1 | 2 | 3 | 4 } | { kind: 'too_large' } {
  if (!Number.isFinite(sizeBytes) || sizeBytes <= 0 || sizeBytes > QQ_MAX_MEDIA_BYTES) {
    return { kind: 'too_large' };
  }
  const ext = path.extname(filePath).toLowerCase();
  if (IMAGE_EXTENSIONS.has(ext)) return { kind: 'upload', fileType: 1 };
  if (VIDEO_EXTENSIONS.has(ext)) return { kind: 'upload', fileType: 2 };
  if (VOICE_EXTENSIONS.has(ext)) return { kind: 'upload', fileType: 3 };
  return { kind: 'upload', fileType: 4 };
}

/** Normalizes QQ attachment URLs (including protocol-relative `//` CDN URLs). */
export function normalizeQQAttachmentUrl(rawUrl: string): string | null {
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;
  const candidate = trimmed.startsWith('//') ? `https:${trimmed}` : trimmed;
  try {
    const parsed = new URL(candidate);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
    return parsed.href;
  } catch {
    return null;
  }
}
