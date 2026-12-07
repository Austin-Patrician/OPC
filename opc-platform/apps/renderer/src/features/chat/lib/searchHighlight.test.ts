import { describe, expect, it } from 'vitest';
import {
  buildHistoryMatchEntries,
  buildSearchSnippetSegments,
  computeCenteredScrollTop,
  computeGlobalMatchPosition,
  findTextMatchOffsets,
  isRectInComfortableBand,
  mapOffsetsToSegments,
  reconcileHistoryMatchCount,
  stepHistoryMatch,
  type IndexedTextSegment,
} from './searchHighlight';

describe('searchHighlight helpers', () => {
  it('finds all case-insensitive Chinese and ASCII occurrences without overlap', () => {
    const text = '我们讨论了10倍这个选择，后来再次复盘了 10倍这个选择 和 Alpha/alpha。';
    const zhMatches = findTextMatchOffsets(text, '10倍这个选择');
    expect(zhMatches).toEqual([
      { start: 5, end: 12 },
      { start: 21, end: 28 },
    ]);
    expect(zhMatches.map((m) => text.slice(m.start, m.end))).toEqual([
      '10倍这个选择',
      '10倍这个选择',
    ]);

    const asciiMatches = findTextMatchOffsets(text, 'ALPHA');
    expect(asciiMatches.map((m) => text.slice(m.start, m.end))).toEqual(['Alpha', 'alpha']);
  });

  it('falls back to whitespace-collapsed matching when line breaks or spaces differ', () => {
    const text = '核心结论是：\n  10倍\n   这个选择  能拉开差距';
    const matches = findTextMatchOffsets(text, '10倍 这个选择');
    expect(matches).toEqual([{ start: 9, end: 20 }]);
    expect(text.slice(matches[0]!.start, matches[0]!.end)).toBe('10倍\n   这个选择');
  });

  it('maps cross-inline-node matches onto exact start/end text segments', () => {
    // Simulates: <p>这是<strong>10倍</strong>这个选择的核心</p>
    const segments: IndexedTextSegment<string>[] = [
      { node: 't0', start: 0, end: 2 }, // "这是"
      { node: 't1', start: 2, end: 5 }, // "10倍"
      { node: 't2', start: 5, end: 12 }, // "这个选择的核心"
    ];
    const fullText = '这是10倍这个选择的核心';
    const offsets = findTextMatchOffsets(fullText, '10倍这个选择');
    expect(mapOffsetsToSegments(segments, offsets)).toEqual([
      { startNode: 't1', startOffset: 0, endNode: 't2', endOffset: 4 },
    ]);
  });

  it('does not falsely bridge separate block paragraphs separated by virtual newline', () => {
    // Simulates: <p>前一段结尾10倍</p>\n<p>这个选择在下一段</p>
    const segments: IndexedTextSegment<string>[] = [
      { node: 'p1', start: 0, end: 8 }, // "前一段结尾10倍"
      { node: 'p2', start: 9, end: 17 }, // "这个选择在下一段" (gap at index 8 is '\n')
    ];
    const fullText = '前一段结尾10倍\n这个选择在下一段';
    expect(findTextMatchOffsets(fullText, '10倍这个选择')).toEqual([]);
    // Explicit space-separated multi-paragraph query still maps cleanly onto real text nodes.
    const spaced = findTextMatchOffsets(fullText, '10倍 这个选择');
    expect(mapOffsetsToSegments(segments, spaced)).toEqual([
      { startNode: 'p1', startOffset: 5, endNode: 'p2', endOffset: 4 },
    ]);
  });

  it('builds a centered snippet with leading ellipsis and highlighted segments for long messages', () => {
    const prefix = '这是一段非常长的前置分析内容，包含了很多背景铺垫和前期数据调研细节，用来验证长消息预览不会截断关键词。';
    const body = `${prefix}最终我们认为10倍这个选择是长期最优解，因为10倍这个选择决定了上限。`;
    const segments = buildSearchSnippetSegments(body, '10倍这个选择', 12, 60);

    expect(segments.some((seg) => seg.matched && seg.text === '10倍这个选择')).toBe(true);
    expect(segments[0]?.text.startsWith('…')).toBe(true);
    expect(segments.map((seg) => seg.text).join('')).toContain('10倍这个选择');
  });

  it('computes centered scrollTop and clamps to valid scroll bounds', () => {
    expect(
      computeCenteredScrollTop({
        scrollerTop: 100,
        scrollerHeight: 600,
        scrollerScrollTop: 1000,
        scrollerScrollHeight: 4000,
        targetTop: 500,
        targetHeight: 24,
      }),
    ).toBe(1112);

    // Clamp to top bound (0)
    expect(
      computeCenteredScrollTop({
        scrollerTop: 100,
        scrollerHeight: 600,
        scrollerScrollTop: 20,
        scrollerScrollHeight: 4000,
        targetTop: 110,
        targetHeight: 20,
      }),
    ).toBe(0);

    // Clamp to bottom bound (scrollHeight - clientHeight)
    expect(
      computeCenteredScrollTop({
        scrollerTop: 100,
        scrollerHeight: 600,
        scrollerScrollTop: 3300,
        scrollerScrollHeight: 4000,
        targetTop: 680,
        targetHeight: 20,
      }),
    ).toBe(3400);
  });

  it('checks comfortable viewport visibility band accurately', () => {
    const scroller = { top: 0, bottom: 600, height: 600 };
    expect(isRectInComfortableBand(scroller, { top: 280, bottom: 304 })).toBe(true);
    expect(isRectInComfortableBand(scroller, { top: 10, bottom: 34 })).toBe(false);
    expect(isRectInComfortableBand(scroller, { top: 560, bottom: 584 })).toBe(false);
  });

  it('orders full-history matches chronologically and computes global match counts across messages', () => {
    const entries = buildHistoryMatchEntries(
      [
        // Newest-first as returned by chatService.searchMessages
        { message: { id: 'm3', text: '最新一条：10倍这个选择' } },
        { message: { id: 'm2', text: '中间一条：10倍这个选择，再次强调10倍这个选择' } },
        { message: { id: 'm1', text: '最早一条：10倍这个选择' } },
      ],
      '10倍这个选择',
    );
    expect(entries).toEqual([
      { messageId: 'm1', matchCount: 1 },
      { messageId: 'm2', matchCount: 2 },
      { messageId: 'm3', matchCount: 1 },
    ]);

    expect(computeGlobalMatchPosition(entries, 'm1', 0)).toEqual({
      current: 1,
      total: 4,
      messageIndex: 0,
      totalMessages: 3,
    });
    expect(computeGlobalMatchPosition(entries, 'm2', 0)).toEqual({
      current: 2,
      total: 4,
      messageIndex: 1,
      totalMessages: 3,
    });
    expect(computeGlobalMatchPosition(entries, 'm2', 1)).toEqual({
      current: 3,
      total: 4,
      messageIndex: 1,
      totalMessages: 3,
    });
    expect(computeGlobalMatchPosition(entries, 'm3', 0)).toEqual({
      current: 4,
      total: 4,
      messageIndex: 2,
      totalMessages: 3,
    });
  });

  it('steps smoothly within a message and across older/newer historical messages with wrap-around', () => {
    const entries = [
      { messageId: 'm1', matchCount: 1 },
      { messageId: 'm2', matchCount: 2 },
      { messageId: 'm3', matchCount: 1 },
    ];

    // Step down inside m2: occurrence 0 -> occurrence 1
    expect(stepHistoryMatch(entries, 'm2', 0, 1)).toEqual({
      kind: 'same-message',
      messageId: 'm2',
      occurrenceIndex: 1,
    });
    // Step down past end of m2 -> m3 first occurrence
    expect(stepHistoryMatch(entries, 'm2', 1, 1)).toEqual({
      kind: 'other-message',
      messageId: 'm3',
      matchPosition: 'first',
    });
    // Wrap down past newest (m3) -> oldest (m1) first occurrence
    expect(stepHistoryMatch(entries, 'm3', 0, 1)).toEqual({
      kind: 'other-message',
      messageId: 'm1',
      matchPosition: 'first',
    });
    // Step up from m3 -> m2 last occurrence
    expect(stepHistoryMatch(entries, 'm3', 0, -1)).toEqual({
      kind: 'other-message',
      messageId: 'm2',
      matchPosition: 'last',
    });
    // Step up inside m2: occurrence 1 -> occurrence 0
    expect(stepHistoryMatch(entries, 'm2', 1, -1)).toEqual({
      kind: 'same-message',
      messageId: 'm2',
      occurrenceIndex: 0,
    });
    // Wrap up past oldest (m1) -> newest (m3) last occurrence
    expect(stepHistoryMatch(entries, 'm1', 0, -1)).toEqual({
      kind: 'other-message',
      messageId: 'm3',
      matchPosition: 'last',
    });

    // Reconcile live DOM count preserves reference when unchanged and updates when changed
    expect(reconcileHistoryMatchCount(entries, 'm2', 2)).toBe(entries);
    const updated = reconcileHistoryMatchCount(entries, 'm2', 3);
    expect(updated).not.toBe(entries);
    expect(computeGlobalMatchPosition(updated, 'm3', 0)?.total).toBe(5);
  });
});
