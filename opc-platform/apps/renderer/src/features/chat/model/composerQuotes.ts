import type { MessageInlineQuote, MessageQuoteActor, MessageQuoteMeta } from '@opc/shared/domain';
import {
  MAX_MESSAGE_INLINE_QUOTES,
  extractLeadingQuote,
  formatQuotePreview,
  normalizeMessageInlineQuotes,
  resolveQuotedMessageTarget,
  splitBodyWithInlineQuotes,
  type BodyInlineSegment,
  type ParsedQuotedMessage,
} from '@opc/shared/quotes';

export {
  MAX_MESSAGE_INLINE_QUOTES,
  extractLeadingQuote,
  formatQuotePreview,
  normalizeMessageInlineQuotes,
  resolveQuotedMessageTarget,
  splitBodyWithInlineQuotes,
  type BodyInlineSegment,
  type ParsedQuotedMessage,
};

export interface ComposerQuoteItem {
  id: string;
  text: string;
  /** Optional display label for the quoted source (e.g. assistant or user name). */
  sourceLabel?: string;
  /** Optional author category so sent bubbles can distinguish assistant vs self replies. */
  actor?: MessageQuoteActor;
  /** Optional originating message id. */
  messageId?: string;
}

export interface ComposerQuoteMetaOptions {
  actor?: MessageQuoteActor;
  messageId?: string;
}

export const MAX_COMPOSER_QUOTE_CHARS = 1200;

let nextQuoteSeq = 1;

function createQuoteId(): string {
  nextQuoteSeq += 1;
  return `quote-${Date.now().toString(36)}-${nextQuoteSeq.toString(36)}`;
}

export function normalizeQuoteText(raw: string): string {
  return raw
    .replace(/\r\n?/g, '\n')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export function clipQuoteText(text: string, maxChars = MAX_COMPOSER_QUOTE_CHARS): string {
  const chars = Array.from(text);
  if (chars.length <= maxChars) return text;
  return `${chars.slice(0, maxChars).join('').trimEnd()}…`;
}

/** Creates a normalized single quote item, or `null` when the input is blank. */
export function createComposerQuote(
  rawText: string,
  sourceLabel?: string,
  meta?: ComposerQuoteMetaOptions,
): ComposerQuoteItem | null {
  const normalized = normalizeQuoteText(rawText);
  if (!normalized) return null;
  const cleanSource = sourceLabel?.trim() || undefined;
  const cleanMessageId = meta?.messageId?.trim() || undefined;
  return {
    id: createQuoteId(),
    text: clipQuoteText(normalized),
    ...(cleanSource ? { sourceLabel: cleanSource } : {}),
    ...(meta?.actor ? { actor: meta.actor } : {}),
    ...(cleanMessageId ? { messageId: cleanMessageId } : {}),
  };
}

/**
 * Replaces the composer's single active quote with a new excerpt.
 * Blank input leaves the current quote untouched; identical text preserves the item id.
 */
export function replaceComposerQuote(
  current: ComposerQuoteItem | null,
  rawText: string,
  sourceLabel?: string,
  meta?: ComposerQuoteMetaOptions,
): ComposerQuoteItem | null {
  const normalized = normalizeQuoteText(rawText);
  if (!normalized) return current;

  const clipped = clipQuoteText(normalized);
  const cleanSource = sourceLabel?.trim() || undefined;
  const cleanActor = meta?.actor;
  const cleanMessageId = meta?.messageId?.trim() || undefined;
  if (current && current.text === clipped) {
    const nextSource = cleanSource ?? current.sourceLabel;
    const nextActor = cleanActor ?? current.actor;
    const nextMessageId = cleanMessageId ?? current.messageId;
    if (
      nextSource === current.sourceLabel &&
      nextActor === current.actor &&
      nextMessageId === current.messageId
    ) {
      return current;
    }
    return {
      ...current,
      ...(nextSource ? { sourceLabel: nextSource } : {}),
      ...(nextActor ? { actor: nextActor } : {}),
      ...(nextMessageId ? { messageId: nextMessageId } : {}),
    };
  }

  return {
    id: createQuoteId(),
    text: clipped,
    ...(cleanSource ? { sourceLabel: cleanSource } : {}),
    ...(cleanActor ? { actor: cleanActor } : {}),
    ...(cleanMessageId ? { messageId: cleanMessageId } : {}),
  };
}

/** Extracts persistent quote-source metadata for an outbound user message. */
export function toMessageQuoteMeta(quote: ComposerQuoteItem | null): MessageQuoteMeta | undefined {
  if (!quote) return undefined;
  const actor: MessageQuoteActor = quote.actor ?? 'assistant';
  const cleanSource = quote.sourceLabel?.trim() || undefined;
  const cleanMessageId = quote.messageId?.trim() || undefined;
  return {
    actor,
    ...(cleanSource ? { sourceLabel: cleanSource } : {}),
    ...(cleanMessageId ? { messageId: cleanMessageId } : {}),
  };
}

/** Formats a single quote excerpt as standard Markdown blockquote lines. */
export function formatQuoteAsMarkdown(text: string): string {
  const normalized = normalizeQuoteText(text);
  if (!normalized) return '';
  return normalized
    .split('\n')
    .map((line) => (line.length > 0 ? `> ${line}` : '>'))
    .join('\n');
}

/** Formats an inline selection quote chip into natural quoted text inside the message body. */
export function formatInlineQuoteToken(text: string): string {
  const preview = formatQuotePreview(text);
  return preview ? `“${preview}”` : '';
}

/**
 * Trims surrounding whitespace on the composed message body and shifts all
 * inline quote offsets by the exact number of trimmed leading characters.
 */
export function finalizeInlineDraft(
  rawBodyText: string,
  rawInlineQuotes: readonly MessageInlineQuote[],
): { bodyText: string; inlineQuotes?: MessageInlineQuote[] } {
  const trimmedStart = rawBodyText.trimStart();
  const leadingTrim = rawBodyText.length - trimmedStart.length;
  const bodyText = trimmedStart.trimEnd();
  if (!bodyText || rawInlineQuotes.length === 0) {
    return { bodyText };
  }

  const shifted = rawInlineQuotes
    .map((quote) => ({
      ...quote,
      start: quote.start - leadingTrim,
      end: quote.end - leadingTrim,
    }))
    .filter((quote) => quote.start >= 0 && quote.end <= bodyText.length && quote.end > quote.start);

  const inlineQuotes = normalizeMessageInlineQuotes(shifted, bodyText.length);
  return inlineQuotes ? { bodyText, inlineQuotes } : { bodyText };
}

/** Composes an optional top reply quote, inline selection chips, and user body text into one outbound payload. */
export function composeMessageWithQuotes(
  replyQuote: ComposerQuoteItem | null,
  rawBodyText: string,
  rawInlineQuotes: readonly MessageInlineQuote[] = [],
): {
  text: string;
  quoteMeta?: MessageQuoteMeta;
  inlineQuotes?: MessageInlineQuote[];
} {
  const { bodyText, inlineQuotes } = finalizeInlineDraft(rawBodyText, rawInlineQuotes);
  const text = composeMessageWithQuote(replyQuote, bodyText);
  const quoteMeta = toMessageQuoteMeta(replyQuote);
  return {
    text,
    ...(quoteMeta ? { quoteMeta } : {}),
    ...(inlineQuotes ? { inlineQuotes } : {}),
  };
}

/** Composes the optional attached quote and the user's question into one outbound message. */
export function composeMessageWithQuote(
  quote: ComposerQuoteItem | null,
  bodyText: string,
): string {
  const formattedQuote = quote ? formatQuoteAsMarkdown(quote.text) : '';
  const trimmedBody = bodyText.trim();
  if (!formattedQuote) return trimmedBody;
  if (!trimmedBody) return formattedQuote;
  return `${formattedQuote}\n\n${trimmedBody}`;
}
