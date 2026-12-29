import type { MessageInlineQuote, MessageQuoteActor } from './domain';

export interface ParsedQuotedMessage {
  quote: string | null;
  body: string;
}

export const MAX_MESSAGE_INLINE_QUOTES = 20;
export const MAX_INLINE_QUOTE_TEXT_CHARS = 1200;

export type BodyInlineSegment =
  | { kind: 'text'; value: string }
  | { kind: 'inline-quote'; quote: MessageInlineQuote; raw: string };

function isValidQuoteActor(value: unknown): value is MessageQuoteActor {
  return value === 'assistant' || value === 'user' || value === 'agent';
}

/**
 * Validates, clips, sorts, and de-overlaps inline selection quote spans.
 * Safe to invoke on untrusted IPC/RPC payloads and persisted messages.
 */
export function normalizeMessageInlineQuotes(
  raw: unknown,
  bodyLength?: number,
): MessageInlineQuote[] | undefined {
  if (!Array.isArray(raw) || raw.length === 0) return undefined;

  const candidates: MessageInlineQuote[] = [];
  for (const entry of raw) {
    if (!entry || typeof entry !== 'object') continue;
    const item = entry as Record<string, unknown>;
    const start = item.start;
    const end = item.end;
    if (
      typeof start !== 'number' ||
      typeof end !== 'number' ||
      !Number.isInteger(start) ||
      !Number.isInteger(end) ||
      start < 0 ||
      end <= start
    ) {
      continue;
    }
    if (bodyLength !== undefined && end > bodyLength) continue;
    if (typeof item.text !== 'string') continue;
    const cleanText = item.text.replace(/\r\n?/g, '\n').trim();
    if (!cleanText) continue;
    const clippedText =
      Array.from(cleanText).length > MAX_INLINE_QUOTE_TEXT_CHARS
        ? `${Array.from(cleanText).slice(0, MAX_INLINE_QUOTE_TEXT_CHARS).join('').trimEnd()}…`
        : cleanText;
    const sourceLabel =
      typeof item.sourceLabel === 'string' && item.sourceLabel.trim()
        ? item.sourceLabel.trim().slice(0, 80)
        : undefined;
    const messageId =
      typeof item.messageId === 'string' && item.messageId.trim()
        ? item.messageId.trim().slice(0, 120)
        : undefined;

    candidates.push({
      start,
      end,
      text: clippedText,
      ...(isValidQuoteActor(item.actor) ? { actor: item.actor } : {}),
      ...(sourceLabel ? { sourceLabel } : {}),
      ...(messageId ? { messageId } : {}),
    });
    if (candidates.length >= MAX_MESSAGE_INLINE_QUOTES) break;
  }

  if (candidates.length === 0) return undefined;

  candidates.sort((a, b) => a.start - b.start || a.end - b.end);
  const resolved: MessageInlineQuote[] = [];
  let cursor = 0;
  for (const item of candidates) {
    if (item.start < cursor) continue;
    resolved.push(item);
    cursor = item.end;
  }
  return resolved.length > 0 ? resolved : undefined;
}

/**
 * Splits a user message body into alternating plain-text chunks and validated
 * inline selection-quote chips without dropping or duplicating any characters.
 */
export function splitBodyWithInlineQuotes(
  body: string,
  inlineQuotes?: readonly MessageInlineQuote[],
): BodyInlineSegment[] {
  if (!body) return [];
  const valid = normalizeMessageInlineQuotes(inlineQuotes, body.length);
  if (!valid || valid.length === 0) {
    return [{ kind: 'text', value: body }];
  }

  const segments: BodyInlineSegment[] = [];
  let cursor = 0;
  for (const quote of valid) {
    if (quote.start > cursor) {
      segments.push({ kind: 'text', value: body.slice(cursor, quote.start) });
    }
    segments.push({
      kind: 'inline-quote',
      quote,
      raw: body.slice(quote.start, quote.end),
    });
    cursor = quote.end;
  }
  if (cursor < body.length) {
    segments.push({ kind: 'text', value: body.slice(cursor) });
  }
  return segments;
}

export interface QuoteLookupMessage {
  id: string;
  kind?: string;
  senderId: string;
  text?: string;
  content?: ReadonlyArray<{ type: string; text?: string }>;
  quoteMeta?: {
    actor: 'assistant' | 'user' | 'agent';
    sourceLabel?: string;
    messageId?: string;
  };
}

/**
 * Splits a single leading Markdown blockquote block (`> ...`) from the trailing
 * message body so user bubbles and recalled composer history can render it as a
 * distinct card without losing any subsequent text.
 */
export function extractLeadingQuote(rawText: string): ParsedQuotedMessage {
  if (!rawText.startsWith('>')) {
    return { quote: null, body: rawText };
  }

  const lines = rawText.replace(/\r\n?/g, '\n').split('\n');
  const blockLines: string[] = [];
  let index = 0;

  while (index < lines.length && lines[index]?.startsWith('>')) {
    blockLines.push(lines[index]!.replace(/^> ?/, ''));
    index += 1;
  }

  const quote = blockLines.join('\n').trim();
  if (!quote) {
    return { quote: null, body: rawText };
  }

  while (index < lines.length && lines[index]?.trim() === '') {
    index += 1;
  }

  const body = lines.slice(index).join('\n').trimStart();
  return { quote, body };
}

/**
 * Collapses paragraph breaks and redundant whitespace into a single flowing
 * preview string so 2-line CSS clamping never wastes line 2 on blank lines.
 */
export function formatQuotePreview(quoteText: string): string {
  return quoteText
    .replace(/\r\n?/g, '\n')
    .replace(/[ \t]*\n+[ \t]*/g, ' ')
    .replace(/[ \t]{2,}/g, ' ')
    .trim();
}

function extractMessageSearchableText(message: QuoteLookupMessage): string {
  if (message.content && message.content.length > 0) {
    const joined = message.content
      .map((block) => (block.type === 'markdown' && typeof block.text === 'string' ? block.text : ''))
      .filter(Boolean)
      .join('\n\n');
    if (joined) return joined;
  }
  return message.text ?? '';
}

/**
 * Resolves the target message id for jumping from a quoted reply bubble back to
 * its original message:
 * 1. Exact `quoteMeta.messageId` whenever persisted (works even for unloaded history).
 * 2. Fallback backwards scan over earlier loaded messages for historical quotes
 *    saved before `quoteMeta.messageId` existed.
 */
export function resolveQuotedMessageTarget(
  messages: readonly QuoteLookupMessage[],
  currentMessageId: string,
  quotedText: string,
  quoteMeta?: QuoteLookupMessage['quoteMeta'],
): string | null {
  const explicitId = quoteMeta?.messageId?.trim();
  if (explicitId && explicitId !== currentMessageId) return explicitId;

  const needle = formatQuotePreview(quotedText);
  if (!needle) return null;

  const currentIdx = messages.findIndex((item) => item.id === currentMessageId);
  const searchEnd = currentIdx >= 0 ? currentIdx - 1 : messages.length - 1;
  if (searchEnd < 0) return null;

  const searchNeedle =
    needle.endsWith('…') && needle.length > 24 ? needle.slice(0, -1).trimEnd() : needle;
  if (!searchNeedle) return null;

  const wantsUser = quoteMeta?.actor === 'user';
  let fallbackMatch: string | null = null;

  for (let i = searchEnd; i >= 0; i -= 1) {
    const candidate = messages[i]!;
    if (
      candidate.kind === 'system' ||
      candidate.kind === 'task' ||
      candidate.kind === 'deliverable'
    ) {
      continue;
    }
    const rawCandidateText = extractMessageSearchableText(candidate);
    if (!rawCandidateText) continue;

    const isCandidateUser = candidate.senderId === 'user' || candidate.senderId === 'boss';
    const effectiveText = isCandidateUser
      ? extractLeadingQuote(rawCandidateText).body || rawCandidateText
      : rawCandidateText;
    const haystack = formatQuotePreview(effectiveText);
    if (!haystack.includes(searchNeedle)) continue;

    if (wantsUser ? isCandidateUser : !isCandidateUser) {
      return candidate.id;
    }
    if (!fallbackMatch) fallbackMatch = candidate.id;
  }

  return fallbackMatch;
}
