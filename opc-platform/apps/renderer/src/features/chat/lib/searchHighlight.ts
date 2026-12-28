export interface SearchFilterCriteria {
  senderId?: string;
  kind?: string;
  from?: string;
  to?: string;
}

export interface SearchJumpTarget {
  messageId: string;
  query: string;
  nonce: string;
  filters?: SearchFilterCriteria;
  /** When stepping upwards into an older message, land on its last match instead of the first. */
  matchPosition?: 'first' | 'last';
  /** Distinguishes quote-jump navigation from chat history search jumps. */
  reason?: 'search' | 'quote';
}

export interface HistoryMatchEntry {
  messageId: string;
  matchCount: number;
}

export interface GlobalMatchPosition {
  current: number;
  total: number;
  messageIndex: number;
  totalMessages: number;
}

export type HistoryStepResult =
  | { kind: 'same-message'; messageId: string; occurrenceIndex: number }
  | { kind: 'other-message'; messageId: string; matchPosition: 'first' | 'last' };

export function serializeSearchFilters(filters?: SearchFilterCriteria): string {
  if (!filters) return '';
  return [
    filters.senderId ?? '',
    filters.kind ?? '',
    filters.from ?? '',
    filters.to ?? '',
  ].join('|');
}

export interface SnippetSegment {
  text: string;
  matched: boolean;
}

export interface TextMatchOffset {
  start: number;
  end: number;
}

export interface IndexedTextSegment<T = Text> {
  node: T;
  start: number;
  end: number;
}

export interface MappedSegmentRange<T = Text> {
  startNode: T;
  startOffset: number;
  endNode: T;
  endOffset: number;
}

export interface CenteredScrollInput {
  scrollerTop: number;
  scrollerHeight: number;
  scrollerScrollTop: number;
  scrollerScrollHeight: number;
  targetTop: number;
  targetHeight: number;
}

export const SEARCH_MATCH_HIGHLIGHT_KEY = 'chat-search-match';
export const SEARCH_ACTIVE_HIGHLIGHT_KEY = 'chat-search-match-active';

let jumpNonceCounter = 0;

export function createSearchJumpNonce(): string {
  jumpNonceCounter += 1;
  return `${Date.now().toString(36)}-${jumpNonceCounter}`;
}

interface FoldedText {
  folded: string;
  sourceStarts: number[];
  sourceEnds: number[];
}

function foldCaseWithMap(text: string): FoldedText {
  const fast = text.toLowerCase();
  if (fast.length === text.length) {
    return { folded: fast, sourceStarts: [], sourceEnds: [] };
  }
  let folded = '';
  const sourceStarts: number[] = [];
  const sourceEnds: number[] = [];
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i]!;
    const low = ch.toLowerCase();
    for (let j = 0; j < low.length; j += 1) {
      folded += low[j]!;
      sourceStarts.push(i);
      sourceEnds.push(i + 1);
    }
  }
  return { folded, sourceStarts, sourceEnds };
}

function findDirectMatchOffsets(text: string, query: string): TextMatchOffset[] {
  const needle = query.toLowerCase();
  if (!needle) return [];
  const { folded, sourceStarts, sourceEnds } = foldCaseWithMap(text);
  const direct = sourceStarts.length === 0;
  const matches: TextMatchOffset[] = [];
  let cursor = 0;
  while (cursor <= folded.length - needle.length) {
    const idx = folded.indexOf(needle, cursor);
    if (idx === -1) break;
    const endIdx = idx + needle.length;
    const start = direct ? idx : (sourceStarts[idx] ?? idx);
    const end = direct ? endIdx : (sourceEnds[endIdx - 1] ?? endIdx);
    if (end > start) {
      matches.push({ start, end });
    }
    cursor = endIdx;
  }
  return matches;
}

function collapseWhitespaceWithMap(text: string): {
  collapsed: string;
  sourceStarts: number[];
  sourceEnds: number[];
} {
  let collapsed = '';
  const sourceStarts: number[] = [];
  const sourceEnds: number[] = [];
  let i = 0;
  while (i < text.length) {
    const ch = text[i]!;
    if (/\s/.test(ch)) {
      const runStart = i;
      while (i < text.length && /\s/.test(text[i]!)) {
        i += 1;
      }
      collapsed += ' ';
      sourceStarts.push(runStart);
      sourceEnds.push(i);
    } else {
      collapsed += ch;
      sourceStarts.push(i);
      sourceEnds.push(i + 1);
      i += 1;
    }
  }
  return { collapsed, sourceStarts, sourceEnds };
}

/**
 * Finds all non-overlapping case-insensitive occurrences of `query` in `text`.
 * Falls back to whitespace-collapsed matching so queries containing line breaks
 * or repeated spaces still locate rendered HTML text.
 */
export function findTextMatchOffsets(text: string, query: string): TextMatchOffset[] {
  const trimmed = query.trim();
  if (!trimmed || !text) return [];

  const exact = findDirectMatchOffsets(text, trimmed);
  if (exact.length > 0) return exact;

  const collapsedQuery = trimmed.replace(/\s+/g, ' ');
  const { collapsed, sourceStarts, sourceEnds } = collapseWhitespaceWithMap(text);
  const collapsedMatches = findDirectMatchOffsets(collapsed, collapsedQuery);
  if (collapsedMatches.length === 0) return [];

  const mapped: TextMatchOffset[] = [];
  for (const match of collapsedMatches) {
    const start = sourceStarts[match.start];
    const end = sourceEnds[match.end - 1];
    if (start !== undefined && end !== undefined && end > start) {
      mapped.push({ start, end });
    }
  }
  return mapped;
}

/**
 * Builds a contextual preview centered around the first match in `text` and splits it
 * into plain/matched segments for rendering `<mark>` highlights in search results.
 */
export function buildSearchSnippetSegments(
  text: string,
  query: string,
  contextBefore = 28,
  maxLength = 240,
): SnippetSegment[] {
  const normalized = text.replace(/\s+/g, ' ').trim();
  if (!normalized) return [];

  const trimmedQuery = query.trim().replace(/\s+/g, ' ');
  if (!trimmedQuery) {
    return [{ text: normalized.slice(0, maxLength), matched: false }];
  }

  const allOffsets = findTextMatchOffsets(normalized, trimmedQuery);
  const firstMatch = allOffsets[0];
  if (!firstMatch) {
    return [{ text: normalized.slice(0, maxLength), matched: false }];
  }

  const sliceStart = firstMatch.start > contextBefore ? firstMatch.start - contextBefore : 0;
  const hasLeadingEllipsis = sliceStart > 0;
  const sliceEnd = Math.min(normalized.length, sliceStart + maxLength);
  const hasTrailingEllipsis = sliceEnd < normalized.length;
  const visible = normalized.slice(sliceStart, sliceEnd);
  const visibleOffsets = findTextMatchOffsets(visible, trimmedQuery);

  const segments: SnippetSegment[] = [];
  let cursor = 0;
  for (const match of visibleOffsets) {
    if (match.start > cursor) {
      const prefix = cursor === 0 && hasLeadingEllipsis ? '…' : '';
      segments.push({ text: `${prefix}${visible.slice(cursor, match.start)}`, matched: false });
    } else if (cursor === 0 && hasLeadingEllipsis) {
      segments.push({ text: '…', matched: false });
    }
    segments.push({ text: visible.slice(match.start, match.end), matched: true });
    cursor = match.end;
  }

  if (cursor < visible.length) {
    const prefix = cursor === 0 && hasLeadingEllipsis ? '…' : '';
    const suffix = hasTrailingEllipsis ? '…' : '';
    segments.push({ text: `${prefix}${visible.slice(cursor)}${suffix}`, matched: false });
  } else if (hasTrailingEllipsis) {
    segments.push({ text: '…', matched: false });
  }

  return segments;
}

/**
 * Maps character offsets in a concatenated text buffer back onto their originating
 * text-node segments so a single `Range` can span inline formatting boundaries.
 */
export function mapOffsetsToSegments<T>(
  segments: readonly IndexedTextSegment<T>[],
  offsets: readonly TextMatchOffset[],
): MappedSegmentRange<T>[] {
  if (segments.length === 0 || offsets.length === 0) return [];

  const mapped: MappedSegmentRange<T>[] = [];
  let segIndex = 0;

  for (const offset of offsets) {
    while (segIndex < segments.length && segments[segIndex]!.end <= offset.start) {
      segIndex += 1;
    }
    if (segIndex >= segments.length) break;

    const startSeg = segments[segIndex]!;
    if (startSeg.start >= offset.end) continue;

    let endSegIndex = segIndex;
    while (
      endSegIndex + 1 < segments.length &&
      segments[endSegIndex + 1]!.start < offset.end
    ) {
      endSegIndex += 1;
    }

    const endSeg = segments[endSegIndex]!;
    const startOffset = Math.max(0, offset.start - startSeg.start);
    const endOffset = Math.max(
      0,
      Math.min(endSeg.end - endSeg.start, offset.end - endSeg.start),
    );

    if (segIndex < endSegIndex || (segIndex === endSegIndex && endOffset > startOffset)) {
      mapped.push({
        startNode: startSeg.node,
        startOffset,
        endNode: endSeg.node,
        endOffset,
      });
    }
  }

  return mapped;
}

const IGNORED_TAGS = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE']);
const BLOCK_TAGS = new Set([
  'ADDRESS',
  'ARTICLE',
  'ASIDE',
  'BLOCKQUOTE',
  'DD',
  'DETAILS',
  'DIV',
  'DL',
  'DT',
  'FIGCAPTION',
  'FIGURE',
  'FOOTER',
  'H1',
  'H2',
  'H3',
  'H4',
  'H5',
  'H6',
  'HEADER',
  'HR',
  'LI',
  'MAIN',
  'NAV',
  'OL',
  'P',
  'PRE',
  'SECTION',
  'SUMMARY',
  'TABLE',
  'TBODY',
  'TD',
  'TFOOT',
  'TH',
  'THEAD',
  'TR',
  'UL',
]);

function isIgnoredElement(element: Element | null, boundary: HTMLElement): boolean {
  let current: Element | null = element;
  while (current && current !== boundary) {
    if (
      IGNORED_TAGS.has(current.tagName) ||
      current.hasAttribute('data-search-ignore') ||
      current.getAttribute('aria-hidden') === 'true' ||
      current.classList.contains('sr-only')
    ) {
      return true;
    }
    current = current.parentElement;
  }
  return false;
}

function findNearestBlockAncestor(node: Node, boundary: HTMLElement): Element {
  let current: Element | null = node.parentElement;
  while (current && current !== boundary) {
    if (BLOCK_TAGS.has(current.tagName)) return current;
    current = current.parentElement;
  }
  return boundary;
}

function hasPrecedingLineBreak(prevNode: Text, nextNode: Text, blockAncestor: Element): boolean {
  let cursor: Node | null = nextNode;
  while (cursor && cursor !== blockAncestor) {
    let sibling = cursor.previousSibling;
    while (sibling) {
      if (sibling === prevNode) return false;
      if (sibling.nodeType === Node.ELEMENT_NODE && (sibling as Element).tagName === 'BR') {
        return true;
      }
      if (sibling.contains(prevNode)) return false;
      sibling = sibling.previousSibling;
    }
    cursor = cursor.parentNode;
  }
  return false;
}

/**
 * Walks visible text nodes inside a message body using `TreeWalker` without touching the DOM.
 * Adjacent inline nodes concatenate seamlessly while separate block elements insert a `\n` sentinel.
 */
export function collectMessageTextSegments(root: HTMLElement): {
  text: string;
  segments: IndexedTextSegment<Text>[];
} {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
    acceptNode(node) {
      if (!node.nodeValue) return NodeFilter.FILTER_REJECT;
      return isIgnoredElement(node.parentElement, root)
        ? NodeFilter.FILTER_REJECT
        : NodeFilter.FILTER_ACCEPT;
    },
  });

  const segments: IndexedTextSegment<Text>[] = [];
  let text = '';
  let prevBlock: Element | null = null;
  let prevNode: Text | null = null;

  for (let current = walker.nextNode(); current; current = walker.nextNode()) {
    const textNode = current as Text;
    const value = textNode.nodeValue ?? '';
    if (!value) continue;

    const block = findNearestBlockAncestor(textNode, root);
    if (
      prevBlock !== null &&
      (block !== prevBlock || (prevNode !== null && hasPrecedingLineBreak(prevNode, textNode, block)))
    ) {
      text += '\n';
    }

    const start = text.length;
    text += value;
    segments.push({ node: textNode, start, end: text.length });
    prevBlock = block;
    prevNode = textNode;
  }

  return { text, segments };
}

export function findMessageHighlightRanges(root: HTMLElement, query: string): Range[] {
  const trimmed = query.trim();
  if (!trimmed) return [];

  const { text, segments } = collectMessageTextSegments(root);
  if (!text || segments.length === 0) return [];

  const offsets = findTextMatchOffsets(text, trimmed);
  if (offsets.length === 0) return [];

  const mapped = mapOffsetsToSegments(segments, offsets);
  const ranges: Range[] = [];
  for (const entry of mapped) {
    try {
      const range = new Range();
      range.setStart(entry.startNode, entry.startOffset);
      range.setEnd(entry.endNode, entry.endOffset);
      ranges.push(range);
    } catch {
      // Ignore stale or out-of-range node offsets if DOM mutated concurrently.
    }
  }
  return ranges;
}

export function supportsCustomHighlights(): boolean {
  return (
    typeof CSS !== 'undefined' &&
    'highlights' in CSS &&
    typeof CSS.highlights !== 'undefined' &&
    typeof Highlight !== 'undefined'
  );
}

export function clearSearchHighlights(): void {
  if (!supportsCustomHighlights()) return;
  CSS.highlights.delete(SEARCH_MATCH_HIGHLIGHT_KEY);
  CSS.highlights.delete(SEARCH_ACTIVE_HIGHLIGHT_KEY);
}

/**
 * Converts newest-first backend search hits into chronological (oldest -> newest)
 * history entries aligned with the top-to-bottom order of the chat stream.
 */
export function buildHistoryMatchEntries(
  resultsNewestFirst: readonly { message: { id: string; text?: string } }[],
  query: string,
): HistoryMatchEntry[] {
  const trimmed = query.trim();
  const seen = new Set<string>();
  const ordered: HistoryMatchEntry[] = [];

  for (let i = resultsNewestFirst.length - 1; i >= 0; i -= 1) {
    const message = resultsNewestFirst[i]?.message;
    if (!message || seen.has(message.id)) continue;
    seen.add(message.id);
    const count = trimmed
      ? Math.max(1, findTextMatchOffsets(message.text ?? '', trimmed).length)
      : 1;
    ordered.push({ messageId: message.id, matchCount: count });
  }

  return ordered;
}

export function reconcileHistoryMatchCount(
  entries: readonly HistoryMatchEntry[],
  messageId: string,
  liveMatchCount: number,
): readonly HistoryMatchEntry[] {
  const normalized = Math.max(1, liveMatchCount);
  const idx = entries.findIndex((entry) => entry.messageId === messageId);
  if (idx < 0 || entries[idx]!.matchCount === normalized) return entries;
  return entries.map((entry, index) =>
    index === idx ? { ...entry, matchCount: normalized } : entry,
  );
}

export function computeGlobalMatchPosition(
  entries: readonly HistoryMatchEntry[],
  currentMessageId: string,
  currentOccurrenceIndex: number,
): GlobalMatchPosition | null {
  if (entries.length === 0) return null;

  let total = 0;
  let beforeCurrent = 0;
  let messageIndex = -1;
  let currentMessageCount = 1;

  for (let i = 0; i < entries.length; i += 1) {
    const entry = entries[i]!;
    const count = Math.max(1, entry.matchCount);
    if (entry.messageId === currentMessageId) {
      messageIndex = i;
      beforeCurrent = total;
      currentMessageCount = count;
    }
    total += count;
  }

  if (messageIndex < 0) return null;
  const clampedOccurrence = Math.max(0, Math.min(currentMessageCount - 1, currentOccurrenceIndex));
  return {
    current: beforeCurrent + clampedOccurrence + 1,
    total,
    messageIndex,
    totalMessages: entries.length,
  };
}

/**
 * Steps to the previous (`-1`, visually upward / older) or next (`+1`, visually downward / newer)
 * occurrence across all matching messages in the conversation history, wrapping at both ends.
 */
export function stepHistoryMatch(
  entries: readonly HistoryMatchEntry[],
  currentMessageId: string,
  currentOccurrenceIndex: number,
  delta: -1 | 1,
): HistoryStepResult | null {
  if (entries.length === 0) return null;
  const msgIdx = entries.findIndex((entry) => entry.messageId === currentMessageId);
  if (msgIdx < 0) {
    const fallback = delta < 0 ? entries[entries.length - 1] : entries[0];
    return fallback
      ? {
          kind: 'other-message',
          messageId: fallback.messageId,
          matchPosition: delta < 0 ? 'last' : 'first',
        }
      : null;
  }

  const currentEntry = entries[msgIdx]!;
  const localCount = Math.max(1, currentEntry.matchCount);

  if (delta < 0) {
    if (currentOccurrenceIndex > 0) {
      return {
        kind: 'same-message',
        messageId: currentMessageId,
        occurrenceIndex: currentOccurrenceIndex - 1,
      };
    }
    if (entries.length > 1) {
      const prevIdx = (msgIdx - 1 + entries.length) % entries.length;
      return {
        kind: 'other-message',
        messageId: entries[prevIdx]!.messageId,
        matchPosition: 'last',
      };
    }
    if (localCount > 1) {
      return {
        kind: 'same-message',
        messageId: currentMessageId,
        occurrenceIndex: localCount - 1,
      };
    }
    return null;
  }

  if (currentOccurrenceIndex + 1 < localCount) {
    return {
      kind: 'same-message',
      messageId: currentMessageId,
      occurrenceIndex: currentOccurrenceIndex + 1,
    };
  }
  if (entries.length > 1) {
    const nextIdx = (msgIdx + 1) % entries.length;
    return {
      kind: 'other-message',
      messageId: entries[nextIdx]!.messageId,
      matchPosition: 'first',
    };
  }
  if (localCount > 1) {
    return {
      kind: 'same-message',
      messageId: currentMessageId,
      occurrenceIndex: 0,
    };
  }
  return null;
}

export function applySearchHighlights(
  ranges: readonly Range[],
  activeRangeOrIndex: Range | number | null,
): boolean {
  clearSearchHighlights();
  if (!supportsCustomHighlights()) return false;

  const connected = ranges.filter(
    (range) => range.startContainer.isConnected && range.endContainer.isConnected,
  );
  if (connected.length === 0) return false;

  const allHighlight = new Highlight(...connected);
  allHighlight.priority = 1;
  CSS.highlights.set(SEARCH_MATCH_HIGHLIGHT_KEY, allHighlight);

  let activeRange: Range | undefined;
  if (typeof activeRangeOrIndex === 'number') {
    const clampedIndex = Math.max(0, Math.min(connected.length - 1, activeRangeOrIndex));
    activeRange = connected[clampedIndex];
  } else if (
    activeRangeOrIndex &&
    activeRangeOrIndex.startContainer.isConnected &&
    activeRangeOrIndex.endContainer.isConnected
  ) {
    activeRange = activeRangeOrIndex;
  }

  if (activeRange) {
    const activeHighlight = new Highlight(activeRange);
    activeHighlight.priority = 2;
    CSS.highlights.set(SEARCH_ACTIVE_HIGHLIGHT_KEY, activeHighlight);
  }
  return true;
}

export function getPrimaryRangeRect(range: Range): DOMRect | null {
  const rects = range.getClientRects();
  for (let i = 0; i < rects.length; i += 1) {
    const rect = rects[i];
    if (rect && (rect.width > 0 || rect.height > 0)) return rect;
  }
  const bounding = range.getBoundingClientRect();
  return bounding.width > 0 || bounding.height > 0 ? bounding : null;
}

export function computeCenteredScrollTop(input: CenteredScrollInput): number {
  const raw =
    input.scrollerScrollTop +
    (input.targetTop - input.scrollerTop) -
    (input.scrollerHeight - input.targetHeight) / 2;
  const maxScrollTop = Math.max(0, input.scrollerScrollHeight - input.scrollerHeight);
  return Math.max(0, Math.min(maxScrollTop, Math.round(raw)));
}

export function isRectInComfortableBand(
  scrollerRect: Pick<DOMRect, 'top' | 'bottom' | 'height'>,
  targetRect: Pick<DOMRect, 'top' | 'bottom'>,
  marginRatio = 0.16,
): boolean {
  const pad = Math.min(96, scrollerRect.height * marginRatio);
  return targetRect.top >= scrollerRect.top + pad && targetRect.bottom <= scrollerRect.bottom - pad;
}

/** Scrolls any horizontally overflowing ancestor (e.g., wide code block or table) so the match is visible. */
export function scrollHorizontalAncestorsIntoView(range: Range, boundary: HTMLElement): void {
  const rect = getPrimaryRangeRect(range);
  if (!rect) return;

  let current: HTMLElement | null =
    range.startContainer.nodeType === Node.ELEMENT_NODE
      ? (range.startContainer as HTMLElement)
      : range.startContainer.parentElement;

  while (current && current !== boundary) {
    if (current.scrollWidth > current.clientWidth + 1) {
      const style = window.getComputedStyle(current);
      if (style.overflowX === 'auto' || style.overflowX === 'scroll') {
        const containerRect = current.getBoundingClientRect();
        if (rect.left < containerRect.left + 16 || rect.right > containerRect.right - 16) {
          const targetLeft =
            current.scrollLeft +
            (rect.left - containerRect.left) -
            (current.clientWidth - rect.width) / 2;
          const maxLeft = Math.max(0, current.scrollWidth - current.clientWidth);
          current.scrollLeft = Math.max(0, Math.min(maxLeft, Math.round(targetLeft)));
        }
      }
    }
    current = current.parentElement;
  }
}

export function prefersReducedMotion(): boolean {
  return (
    typeof window !== 'undefined' &&
    Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches)
  );
}

/**
 * Programmatically scrolls a container and resolves once scrolling completes.
 * Awaits the native Promise returned by `scrollTo()` when supported, falling back
 * to `scrollend` + idle-timer detection in browsers where `scrollTo()` returns void.
 */
export function scrollElementToAsync(
  scroller: HTMLElement,
  options: ScrollToOptions,
): Promise<void> {
  const result: unknown = scroller.scrollTo(options);
  if (result instanceof Promise) {
    return result.then(() => undefined);
  }

  if (options.behavior !== 'smooth') {
    return Promise.resolve();
  }

  return new Promise<void>((resolve) => {
    let timeoutId: ReturnType<typeof setTimeout> | undefined;

    const finish = () => {
      if (timeoutId !== undefined) clearTimeout(timeoutId);
      scroller.removeEventListener('scrollend', finish);
      scroller.removeEventListener('scroll', onScroll);
      resolve();
    };

    const onScroll = () => {
      if (timeoutId !== undefined) clearTimeout(timeoutId);
      timeoutId = setTimeout(finish, 100);
    };

    scroller.addEventListener('scrollend', finish, { once: true });
    scroller.addEventListener('scroll', onScroll, { passive: true });
    timeoutId = setTimeout(finish, 100);
  });
}
