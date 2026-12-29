import {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
  type ClipboardEvent,
  type KeyboardEvent,
} from 'react';
import type { MessageInlineQuote } from '@opc/shared/domain';
import {
  MAX_MESSAGE_INLINE_QUOTES,
  createComposerQuote,
  formatInlineQuoteToken,
  formatQuotePreview,
  splitBodyWithInlineQuotes,
  type ComposerQuoteItem,
} from '../model/composerQuotes';

export const INLINE_CHIP_SENTINEL = '\uFFFC';

export interface InlineQuoteDraft {
  /** Plain serialized body text (`“<preview>”` for each inline quote chip). */
  bodyText: string;
  /** Exact offset spans for each inline quote chip inside `bodyText`. */
  inlineQuotes: MessageInlineQuote[];
  /** Linear text using `\uFFFC` (length 1) per inline chip, for caret & live voice offsets. */
  linearText: string;
  /** True when the editor contains neither characters nor inline chips. */
  isEmpty: boolean;
}

export interface InlineQuoteEditorHandle {
  focus(): void;
  focusAtEnd(): void;
  getDraft(): InlineQuoteDraft;
  insertInlineQuote(item: ComposerQuoteItem): InlineQuoteDraft;
  setContent(bodyText: string, inlineQuotes?: readonly MessageInlineQuote[]): InlineQuoteDraft;
  getLinearSelection(): { start: number; end: number };
  applyLinearText(nextLinearText: string, caretOffset?: number): InlineQuoteDraft;
  isCaretAtStart(): boolean;
  isFocused(): boolean;
}

export interface InlineQuoteEditorProps {
  placeholder: string;
  hasTopQuote?: boolean;
  removeChipLabel: string;
  formatSourceLabel?: (source: string) => string;
  autoFocus?: boolean;
  onDraftChange: (draft: InlineQuoteDraft) => void;
  onSubmit: () => void;
  onSpecialKeyDown?: (event: KeyboardEvent<HTMLDivElement>) => void;
  onPasteFiles?: (event: ClipboardEvent<HTMLDivElement>) => boolean;
}

const EMPTY_DRAFT: InlineQuoteDraft = {
  bodyText: '',
  inlineQuotes: [],
  linearText: '',
  isEmpty: true,
};

function isChipElement(node: Node | null | undefined): node is HTMLElement {
  return (
    node != null &&
    node.nodeType === Node.ELEMENT_NODE &&
    Boolean((node as HTMLElement).dataset?.inlineQuoteId)
  );
}

function createSvgIcon(paths: readonly string[], size: number, strokeWidth = 2): SVGSVGElement {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('width', String(size));
  svg.setAttribute('height', String(size));
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', String(strokeWidth));
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('aria-hidden', 'true');
  for (const d of paths) {
    const path = document.createElementNS(ns, 'path');
    path.setAttribute('d', d);
    svg.appendChild(path);
  }
  return svg;
}

const SPEECH_ICON_PATHS = [
  'M7.9 20A9 9 0 1 0 4 16.1L2 22Z',
  'M8 12h.01',
  'M12 12h.01',
  'M16 12h.01',
] as const;

const CLOSE_ICON_PATHS = ['M18 6 6 18', 'm6 6 12 12'] as const;

function createChipElement(
  item: ComposerQuoteItem,
  removeLabel: string,
  tooltipText: string,
  onRemoveChip: (chipEl: HTMLElement) => void,
): HTMLSpanElement {
  const chip = document.createElement('span');
  chip.className = 'buddy-inline-quote-chip';
  chip.contentEditable = 'false';
  chip.dataset.inlineQuoteId = item.id;
  chip.title = tooltipText;

  const iconWrap = document.createElement('span');
  iconWrap.className = 'buddy-inline-quote-chip-icon';
  iconWrap.setAttribute('aria-hidden', 'true');
  iconWrap.appendChild(createSvgIcon(SPEECH_ICON_PATHS, 13, 1.9));

  const textWrap = document.createElement('span');
  textWrap.className = 'buddy-inline-quote-chip-text';

  const openMark = document.createElement('span');
  openMark.className = 'buddy-quote-mark';
  openMark.setAttribute('aria-hidden', 'true');
  openMark.textContent = '“';

  const snippet = document.createElement('span');
  snippet.className = 'buddy-inline-quote-chip-snippet';
  snippet.textContent = formatQuotePreview(item.text);

  const closeMark = document.createElement('span');
  closeMark.className = 'buddy-quote-mark';
  closeMark.setAttribute('aria-hidden', 'true');
  closeMark.textContent = '”';

  textWrap.append(openMark, snippet, closeMark);

  const removeBtn = document.createElement('button');
  removeBtn.type = 'button';
  removeBtn.className = 'buddy-inline-quote-chip-remove';
  removeBtn.tabIndex = -1;
  removeBtn.setAttribute('aria-label', removeLabel);
  removeBtn.title = removeLabel;
  removeBtn.appendChild(createSvgIcon(CLOSE_ICON_PATHS, 11, 2.2));
  removeBtn.addEventListener('mousedown', (event) => {
    event.preventDefault();
    event.stopPropagation();
  });
  removeBtn.addEventListener('click', (event) => {
    event.preventDefault();
    event.stopPropagation();
    onRemoveChip(chip);
  });

  chip.append(iconWrap, textWrap, removeBtn);
  return chip;
}

function readDraftFromElement(
  root: HTMLElement,
  quoteMap: Map<string, ComposerQuoteItem>,
): InlineQuoteDraft {
  const childNodes = Array.from(root.childNodes);
  // Chromium often keeps a single sentinel `<br>` inside an empty contenteditable.
  if (
    childNodes.length === 1 &&
    childNodes[0]!.nodeType === Node.ELEMENT_NODE &&
    (childNodes[0] as HTMLElement).tagName === 'BR'
  ) {
    quoteMap.clear();
    return EMPTY_DRAFT;
  }

  let bodyText = '';
  let linearText = '';
  const inlineQuotes: MessageInlineQuote[] = [];
  const liveIds = new Set<string>();

  const walk = (nodes: Node[], isRoot: boolean) => {
    for (let i = 0; i < nodes.length; i += 1) {
      const node = nodes[i]!;
      if (node.nodeType === Node.TEXT_NODE) {
        const value = (node.textContent ?? '').replace(/\r\n?/g, '\n');
        bodyText += value;
        linearText += value;
        continue;
      }
      if (node.nodeType !== Node.ELEMENT_NODE) continue;
      const el = node as HTMLElement;
      const chipId = el.dataset.inlineQuoteId;
      if (chipId) {
        const item = quoteMap.get(chipId);
        if (item) {
          liveIds.add(chipId);
          const token = formatInlineQuoteToken(item.text);
          if (token) {
            const start = bodyText.length;
            const end = start + token.length;
            bodyText += token;
            linearText += INLINE_CHIP_SENTINEL;
            inlineQuotes.push({
              start,
              end,
              text: item.text,
              ...(item.actor ? { actor: item.actor } : {}),
              ...(item.sourceLabel ? { sourceLabel: item.sourceLabel } : {}),
              ...(item.messageId ? { messageId: item.messageId } : {}),
            });
          }
        }
        continue;
      }
      if (el.tagName === 'BR') {
        const isTrailingSentinel =
          isRoot && i === nodes.length - 1 && (bodyText.endsWith('\n') || bodyText.length === 0);
        if (!isTrailingSentinel) {
          bodyText += '\n';
          linearText += '\n';
        }
        continue;
      }
      if (el.tagName === 'DIV' || el.tagName === 'P') {
        if (bodyText.length > 0 && !bodyText.endsWith('\n')) {
          bodyText += '\n';
          linearText += '\n';
        }
        walk(Array.from(el.childNodes), false);
        continue;
      }
      walk(Array.from(el.childNodes), false);
    }
  };

  walk(childNodes, true);

  for (const existingId of quoteMap.keys()) {
    if (!liveIds.has(existingId)) {
      quoteMap.delete(existingId);
    }
  }

  return {
    bodyText,
    inlineQuotes,
    linearText,
    isEmpty: bodyText.length === 0 && inlineQuotes.length === 0,
  };
}

function getNodeLinearLength(node: Node): number {
  if (node.nodeType === Node.TEXT_NODE) {
    return (node.textContent ?? '').length;
  }
  if (isChipElement(node)) return 1;
  if (node.nodeType === Node.ELEMENT_NODE && (node as HTMLElement).tagName === 'BR') return 1;
  let total = 0;
  for (const child of Array.from(node.childNodes)) {
    total += getNodeLinearLength(child);
  }
  return total;
}

function getLinearOffsetForPoint(root: HTMLElement, targetNode: Node, targetOffset: number): number {
  if (targetNode === root) {
    let total = 0;
    const count = Math.min(targetOffset, root.childNodes.length);
    for (let i = 0; i < count; i += 1) {
      total += getNodeLinearLength(root.childNodes[i]!);
    }
    return total;
  }

  let total = 0;
  let found = false;

  const visit = (parent: Node) => {
    for (const child of Array.from(parent.childNodes)) {
      if (found) return;
      if (child === targetNode) {
        if (child.nodeType === Node.TEXT_NODE) {
          total += targetOffset;
        } else if (isChipElement(child)) {
          total += targetOffset > 0 ? 1 : 0;
        } else {
          const count = Math.min(targetOffset, child.childNodes.length);
          for (let i = 0; i < count; i += 1) {
            total += getNodeLinearLength(child.childNodes[i]!);
          }
        }
        found = true;
        return;
      }
      if (child.contains(targetNode)) {
        if (isChipElement(child)) {
          total += 1;
          found = true;
          return;
        }
        visit(child);
        return;
      }
      total += getNodeLinearLength(child);
    }
  };

  visit(root);
  return total;
}

function setCaretAtLinearOffset(root: HTMLElement, linearOffset: number): void {
  const selection = window.getSelection();
  if (!selection) return;
  const clamped = Math.max(0, linearOffset);
  let remaining = clamped;
  const range = document.createRange();

  const children = Array.from(root.childNodes);
  for (let i = 0; i < children.length; i += 1) {
    const child = children[i]!;
    if (child.nodeType === Node.TEXT_NODE) {
      const len = (child.textContent ?? '').length;
      if (remaining <= len) {
        range.setStart(child, remaining);
        range.collapse(true);
        selection.removeAllRanges();
        selection.addRange(range);
        return;
      }
      remaining -= len;
      continue;
    }
    if (isChipElement(child)) {
      if (remaining === 0) {
        range.setStart(root, i);
        range.collapse(true);
        selection.removeAllRanges();
        selection.addRange(range);
        return;
      }
      if (remaining === 1) {
        range.setStart(root, i + 1);
        range.collapse(true);
        selection.removeAllRanges();
        selection.addRange(range);
        return;
      }
      remaining -= 1;
      continue;
    }
    const len = getNodeLinearLength(child);
    if (remaining <= len) {
      range.setStart(root, remaining === 0 ? i : i + 1);
      range.collapse(true);
      selection.removeAllRanges();
      selection.addRange(range);
      return;
    }
    remaining -= len;
  }

  range.selectNodeContents(root);
  range.collapse(false);
  selection.removeAllRanges();
  selection.addRange(range);
}

function findAdjacentChip(
  root: HTMLElement,
  range: Range,
  direction: 'backward' | 'forward',
): HTMLElement | null {
  if (!range.collapsed) return null;
  const { startContainer, startOffset } = range;

  if (startContainer === root) {
    const idx = direction === 'backward' ? startOffset - 1 : startOffset;
    const candidate = root.childNodes[idx] ?? null;
    return isChipElement(candidate) ? candidate : null;
  }

  if (startContainer.nodeType === Node.TEXT_NODE) {
    const text = startContainer.textContent ?? '';
    if (direction === 'backward' && startOffset > 0) return null;
    if (direction === 'forward' && startOffset < text.length) return null;
    let cursor: Node | null = startContainer;
    while (cursor && cursor.parentNode !== root) {
      cursor = cursor.parentNode;
    }
    if (!cursor) return null;
    let sibling = direction === 'backward' ? cursor.previousSibling : cursor.nextSibling;
    while (sibling && sibling.nodeType === Node.TEXT_NODE && (sibling.textContent ?? '').length === 0) {
      sibling = direction === 'backward' ? sibling.previousSibling : sibling.nextSibling;
    }
    return isChipElement(sibling) ? sibling : null;
  }

  return null;
}

function getPreviousChar(root: HTMLElement, range: Range): string {
  const { startContainer, startOffset } = range;
  if (startContainer.nodeType === Node.TEXT_NODE && startOffset > 0) {
    return (startContainer.textContent ?? '').charAt(startOffset - 1);
  }
  if (startContainer === root && startOffset > 0) {
    const prev = root.childNodes[startOffset - 1];
    if (prev?.nodeType === Node.TEXT_NODE) {
      const data = prev.textContent ?? '';
      return data.charAt(data.length - 1);
    }
    if (isChipElement(prev)) return INLINE_CHIP_SENTINEL;
  }
  return '';
}

function getNextChar(root: HTMLElement, range: Range): string {
  const { endContainer, endOffset } = range;
  if (endContainer.nodeType === Node.TEXT_NODE) {
    const data = endContainer.textContent ?? '';
    if (endOffset < data.length) return data.charAt(endOffset);
    const next = endContainer.nextSibling;
    if (next?.nodeType === Node.TEXT_NODE) return (next.textContent ?? '').charAt(0);
  }
  if (endContainer === root && endOffset < root.childNodes.length) {
    const next = root.childNodes[endOffset];
    if (next?.nodeType === Node.TEXT_NODE) return (next.textContent ?? '').charAt(0);
  }
  return '';
}

/**
 * Lightweight Chromium-native `contenteditable="plaintext-only"` composer surface
 * that supports multiple atomic inline quote chips mixed freely with user text,
 * IME composition, file/plain-text paste, live voice transcription, and history recall.
 */
export const InlineQuoteEditor = forwardRef<InlineQuoteEditorHandle, InlineQuoteEditorProps>(
  function InlineQuoteEditor(
    {
      placeholder,
      hasTopQuote = false,
      removeChipLabel,
      formatSourceLabel,
      autoFocus = false,
      onDraftChange,
      onSubmit,
      onSpecialKeyDown,
      onPasteFiles,
    },
    ref,
  ) {
    const editorRef = useRef<HTMLDivElement>(null);
    const quoteMapRef = useRef<Map<string, ComposerQuoteItem>>(new Map());
    const savedRangeRef = useRef<Range | null>(null);
    const insertingRef = useRef(false);
    const draftRef = useRef<InlineQuoteDraft>(EMPTY_DRAFT);
    const onDraftChangeRef = useRef(onDraftChange);
    onDraftChangeRef.current = onDraftChange;
    const removeChipLabelRef = useRef(removeChipLabel);
    removeChipLabelRef.current = removeChipLabel;
    const formatSourceLabelRef = useRef(formatSourceLabel);
    formatSourceLabelRef.current = formatSourceLabel;

    const [isEmpty, setIsEmpty] = useState(true);
    const [isComposing, setIsComposing] = useState(false);

    const buildTooltip = useCallback((item: ComposerQuoteItem) => {
      if (item.sourceLabel && formatSourceLabelRef.current) {
        return `${formatSourceLabelRef.current(item.sourceLabel)}: ${item.text}`;
      }
      return item.text;
    }, []);

    const captureSelection = useCallback(() => {
      if (insertingRef.current) return;
      const root = editorRef.current;
      if (!root || document.activeElement !== root) return;
      const selection = window.getSelection();
      if (!selection || selection.rangeCount === 0) return;
      const range = selection.getRangeAt(0);
      if (root.contains(range.startContainer) && root.contains(range.endContainer)) {
        savedRangeRef.current = range.cloneRange();
      }
    }, []);

    const syncFromDom = useCallback((): InlineQuoteDraft => {
      const root = editorRef.current;
      if (!root) return EMPTY_DRAFT;
      const next = readDraftFromElement(root, quoteMapRef.current);
      draftRef.current = next;
      setIsEmpty(next.isEmpty);
      onDraftChangeRef.current(next);
      return next;
    }, []);

    const removeChipNode = useCallback(
      (chipEl: HTMLElement) => {
        const root = editorRef.current;
        if (!root || !root.contains(chipEl)) return;
        const id = chipEl.dataset.inlineQuoteId;
        if (id) quoteMapRef.current.delete(id);

        const idx = Array.from(root.childNodes).indexOf(chipEl);
        const nextSibling = chipEl.nextSibling;
        chipEl.remove();

        // Collapse one trailing space that was auto-inserted after this chip when removing it.
        if (
          nextSibling &&
          nextSibling.nodeType === Node.TEXT_NODE &&
          (nextSibling.textContent ?? '').startsWith(' ') &&
          (idx === 0 ||
            (root.childNodes[idx - 1]?.nodeType === Node.TEXT_NODE &&
              /\s$/.test(root.childNodes[idx - 1]?.textContent ?? '')))
        ) {
          const rest = (nextSibling.textContent ?? '').slice(1);
          if (rest.length > 0) nextSibling.textContent = rest;
          else nextSibling.remove();
        }

        root.focus();
        const selection = window.getSelection();
        if (selection) {
          const range = document.createRange();
          const safeIdx = Math.max(0, Math.min(idx, root.childNodes.length));
          range.setStart(root, safeIdx);
          range.collapse(true);
          selection.removeAllRanges();
          selection.addRange(range);
          savedRangeRef.current = range.cloneRange();
        }
        syncFromDom();
      },
      [syncFromDom],
    );

    const makeChip = useCallback(
      (item: ComposerQuoteItem) =>
        createChipElement(item, removeChipLabelRef.current, buildTooltip(item), removeChipNode),
      [buildTooltip, removeChipNode],
    );

    useEffect(() => {
      if (autoFocus) {
        editorRef.current?.focus();
      }
    }, [autoFocus]);

    useEffect(() => {
      const onSelectionChange = () => captureSelection();
      document.addEventListener('selectionchange', onSelectionChange);
      return () => document.removeEventListener('selectionchange', onSelectionChange);
    }, [captureSelection]);

    useImperativeHandle(
      ref,
      () => ({
        focus() {
          editorRef.current?.focus();
        },
        focusAtEnd() {
          const root = editorRef.current;
          if (!root) return;
          root.focus();
          const selection = window.getSelection();
          if (!selection) return;
          const range = document.createRange();
          range.selectNodeContents(root);
          range.collapse(false);
          selection.removeAllRanges();
          selection.addRange(range);
          savedRangeRef.current = range.cloneRange();
        },
        getDraft() {
          const root = editorRef.current;
          if (!root) return draftRef.current;
          const next = readDraftFromElement(root, quoteMapRef.current);
          draftRef.current = next;
          return next;
        },
        insertInlineQuote(item: ComposerQuoteItem) {
          const root = editorRef.current;
          if (!root) return draftRef.current;
          if (quoteMapRef.current.size >= MAX_MESSAGE_INLINE_QUOTES) {
            root.focus();
            return draftRef.current;
          }

          // Clear Chromium's empty-editor `<br>` sentinel before inserting.
          if (
            root.childNodes.length === 1 &&
            root.firstChild?.nodeType === Node.ELEMENT_NODE &&
            (root.firstChild as HTMLElement).tagName === 'BR'
          ) {
            root.replaceChildren();
            savedRangeRef.current = null;
          }

          // Resolve the target insertion range BEFORE focusing `root`: calling
          // `root.focus()` after selection-clear causes Chromium to synthesize
          // a brand-new caret at `(root, 0)` (before existing text), which
          // would otherwise override the user's last caret in `savedRangeRef`.
          const currentSelection = window.getSelection();
          let range: Range;
          if (
            document.activeElement === root &&
            currentSelection &&
            currentSelection.rangeCount > 0 &&
            root.contains(currentSelection.getRangeAt(0).startContainer) &&
            root.contains(currentSelection.getRangeAt(0).endContainer)
          ) {
            range = currentSelection.getRangeAt(0).cloneRange();
          } else if (
            savedRangeRef.current &&
            root.contains(savedRangeRef.current.startContainer) &&
            root.contains(savedRangeRef.current.endContainer)
          ) {
            range = savedRangeRef.current.cloneRange();
          } else {
            range = document.createRange();
            range.selectNodeContents(root);
            range.collapse(false);
          }

          if (!range.collapsed) {
            range.deleteContents();
          }

          const prevChar = getPreviousChar(root, range);
          const nextChar = getNextChar(root, range);
          const needsLeadingSpace =
            prevChar.length > 0 && !/\s/.test(prevChar);
          const needsTrailingSpace = nextChar.length === 0 || !/\s/.test(nextChar);

          quoteMapRef.current.set(item.id, item);
          const chipEl = makeChip(item);
          const fragment = document.createDocumentFragment();
          if (needsLeadingSpace) {
            fragment.appendChild(document.createTextNode(' '));
          }
          fragment.appendChild(chipEl);
          const trailingSpace = needsTrailingSpace ? document.createTextNode(' ') : null;
          if (trailingSpace) {
            fragment.appendChild(trailingSpace);
          }

          range.insertNode(fragment);

          const caretRange = document.createRange();
          if (trailingSpace) {
            caretRange.setStart(trailingSpace, trailingSpace.data.length);
          } else {
            caretRange.setStartAfter(chipEl);
          }
          caretRange.collapse(true);

          insertingRef.current = true;
          try {
            root.focus();
            const liveSelection = window.getSelection();
            if (liveSelection) {
              liveSelection.removeAllRanges();
              liveSelection.addRange(caretRange);
            }
            savedRangeRef.current = caretRange.cloneRange();
          } finally {
            insertingRef.current = false;
          }
          return syncFromDom();
        },
        setContent(bodyText: string, inlineQuotes?: readonly MessageInlineQuote[]) {
          const root = editorRef.current;
          if (!root) return EMPTY_DRAFT;
          root.replaceChildren();
          quoteMapRef.current.clear();
          savedRangeRef.current = null;

          const segments = splitBodyWithInlineQuotes(bodyText, inlineQuotes);
          for (const segment of segments) {
            if (segment.kind === 'text') {
              if (segment.value) {
                root.appendChild(document.createTextNode(segment.value));
              }
            } else {
              const recreated = createComposerQuote(
                segment.quote.text,
                segment.quote.sourceLabel,
                {
                  actor: segment.quote.actor,
                  messageId: segment.quote.messageId,
                },
              );
              if (recreated) {
                quoteMapRef.current.set(recreated.id, recreated);
                root.appendChild(makeChip(recreated));
              }
            }
          }

          const endRange = document.createRange();
          endRange.selectNodeContents(root);
          endRange.collapse(false);
          savedRangeRef.current = endRange;

          return syncFromDom();
        },
        getLinearSelection() {
          const root = editorRef.current;
          if (!root) return { start: 0, end: 0 };
          const selection = window.getSelection();
          const range =
            selection &&
            selection.rangeCount > 0 &&
            root.contains(selection.getRangeAt(0).startContainer) &&
            root.contains(selection.getRangeAt(0).endContainer)
              ? selection.getRangeAt(0)
              : savedRangeRef.current &&
                  root.contains(savedRangeRef.current.startContainer) &&
                  root.contains(savedRangeRef.current.endContainer)
                ? savedRangeRef.current
                : null;
          if (!range) {
            const len = draftRef.current.linearText.length;
            return { start: len, end: len };
          }
          return {
            start: getLinearOffsetForPoint(root, range.startContainer, range.startOffset),
            end: getLinearOffsetForPoint(root, range.endContainer, range.endOffset),
          };
        },
        applyLinearText(nextLinearText: string, caretOffset?: number) {
          const root = editorRef.current;
          if (!root) return EMPTY_DRAFT;

          const liveChips: HTMLElement[] = [];
          for (const child of Array.from(root.childNodes)) {
            if (isChipElement(child)) liveChips.push(child);
          }

          const parts = nextLinearText.split(INLINE_CHIP_SENTINEL);
          const fragment = document.createDocumentFragment();
          for (let i = 0; i < parts.length; i += 1) {
            if (parts[i]) {
              fragment.appendChild(document.createTextNode(parts[i]!));
            }
            if (i < parts.length - 1 && liveChips[i]) {
              fragment.appendChild(liveChips[i]!);
            }
          }
          root.replaceChildren(fragment);

          if (caretOffset !== undefined && document.activeElement === root) {
            setCaretAtLinearOffset(root, caretOffset);
            captureSelection();
          }
          return syncFromDom();
        },
        isCaretAtStart() {
          const root = editorRef.current;
          if (!root) return true;
          const selection = window.getSelection();
          if (!selection || selection.rangeCount === 0) return true;
          const range = selection.getRangeAt(0);
          if (!range.collapsed || !root.contains(range.startContainer)) return false;
          return getLinearOffsetForPoint(root, range.startContainer, range.startOffset) === 0;
        },
        isFocused() {
          return Boolean(editorRef.current && document.activeElement === editorRef.current);
        },
      }),
      [captureSelection, makeChip, syncFromDom],
    );

    const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
      if (event.key === 'Enter' && !event.shiftKey) {
        event.preventDefault();
        if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) {
          return;
        }
        onSubmit();
        return;
      }

      if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return;

      const root = editorRef.current;
      if (root && (event.key === 'Backspace' || event.key === 'Delete')) {
        const selection = window.getSelection();
        if (selection && selection.rangeCount > 0 && selection.getRangeAt(0).collapsed) {
          const chip = findAdjacentChip(
            root,
            selection.getRangeAt(0),
            event.key === 'Backspace' ? 'backward' : 'forward',
          );
          if (chip) {
            event.preventDefault();
            removeChipNode(chip);
            return;
          }
        }
      }

      onSpecialKeyDown?.(event);
    };

    const handlePaste = (event: ClipboardEvent<HTMLDivElement>) => {
      if (onPasteFiles?.(event)) return;
      event.preventDefault();
      const plainText = event.clipboardData.getData('text/plain');
      if (!plainText) return;
      const root = editorRef.current;
      const selection = window.getSelection();
      if (!root || !selection || selection.rangeCount === 0) return;
      const range = selection.getRangeAt(0);
      if (!root.contains(range.startContainer) || !root.contains(range.endContainer)) return;
      range.deleteContents();
      const textNode = document.createTextNode(plainText.replace(/\r\n?/g, '\n'));
      range.insertNode(textNode);
      const nextRange = document.createRange();
      nextRange.setStart(textNode, textNode.data.length);
      nextRange.collapse(true);
      selection.removeAllRanges();
      selection.addRange(nextRange);
      savedRangeRef.current = nextRange.cloneRange();
      syncFromDom();
    };

    return (
      <div className="buddy-composer-editor-wrap relative z-10 w-full min-w-0">
        {isEmpty && !isComposing ? (
          <span
            aria-hidden="true"
            className={`buddy-composer-placeholder pointer-events-none absolute inset-x-4 select-none truncate text-[14.5px] leading-[1.55] ${hasTopQuote ? 'top-1.5' : 'top-3.5'}`}
          >
            {placeholder}
          </span>
        ) : null}
        <div
          ref={editorRef}
          role="textbox"
          aria-multiline="true"
          aria-label={placeholder}
          data-testid="composer-editor"
          contentEditable="plaintext-only"
          suppressContentEditableWarning
          spellCheck
          onInput={() => {
            captureSelection();
            syncFromDom();
          }}
          onKeyDown={handleKeyDown}
          onKeyUp={captureSelection}
          onMouseUp={captureSelection}
          onBlur={captureSelection}
          onPaste={handlePaste}
          onCompositionStart={() => setIsComposing(true)}
          onCompositionEnd={() => {
            setIsComposing(false);
            captureSelection();
            syncFromDom();
          }}
          className={`buddy-composer-editor buddy-composer-input w-full min-w-0 bg-transparent px-4 ${hasTopQuote ? 'pt-1.5' : 'pt-3.5'} pb-1.5 text-[14.5px] leading-[1.55] outline-none`}
        />
      </div>
    );
  },
);
