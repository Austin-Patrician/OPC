import { describe, expect, it } from 'vitest';
import {
  extractLeadingQuote,
  formatQuotePreview,
  normalizeMessageInlineQuotes,
  resolveQuotedMessageTarget,
  splitBodyWithInlineQuotes,
  type QuoteLookupMessage,
} from './quotes';

describe('shared quote helpers', () => {
  it('extracts a single leading markdown blockquote and preserves the remaining body', () => {
    expect(extractLeadingQuote('> 第一行\n> 第二行\n\n请帮我解释一下')).toEqual({
      quote: '第一行\n第二行',
      body: '请帮我解释一下',
    });
  });

  it('handles quote-only messages and nested blockquotes', () => {
    expect(extractLeadingQuote('> > nested quote line')).toEqual({
      quote: '> nested quote line',
      body: '',
    });
  });

  it('returns null quote for regular messages or empty leading markers', () => {
    expect(extractLeadingQuote('普通消息内容')).toEqual({
      quote: null,
      body: '普通消息内容',
    });
    expect(extractLeadingQuote('>   \n>')).toEqual({
      quote: null,
      body: '>   \n>',
    });
  });

  it('preserves subsequent blockquotes inside the body', () => {
    expect(extractLeadingQuote('> First\n\n> Second\n\nQuestion')).toEqual({
      quote: 'First',
      body: '> Second\n\nQuestion',
    });
  });

  it('collapses blank lines and newlines into compact flowing preview text', () => {
    const raw = '理解，但你这个号的风险其实很低，\r\n\r\n理由很具体：\n  - 真实信用卡、正常使用\n  - 历史记录干净';
    expect(formatQuotePreview(raw)).toBe(
      '理解，但你这个号的风险其实很低， 理由很具体： - 真实信用卡、正常使用 - 历史记录干净',
    );
  });

  it('trims whitespace-only previews to empty string', () => {
    expect(formatQuotePreview('  \n\t\n  ')).toBe('');
  });

  it('resolves exact quoteMeta.messageId even when the target is outside loaded messages', () => {
    const messages: QuoteLookupMessage[] = [
      { id: 'm-10', senderId: 'user', text: '> 旧消息片段\n\n追问一下' },
    ];
    expect(
      resolveQuotedMessageTarget(messages, 'm-10', '旧消息片段', {
        actor: 'assistant',
        messageId: 'm-older-1',
      }),
    ).toBe('m-older-1');
  });

  it('falls back to matching earlier assistant/user messages for historical quotes without messageId', () => {
    const messages: QuoteLookupMessage[] = [
      {
        id: 'm-1',
        senderId: 'router',
        content: [
          {
            type: 'markdown',
            text: '理解，但你这个号的风险其实很低，\n\n理由很具体：\n- 真实信用卡、正常使用',
          },
        ],
      },
      {
        id: 'm-2',
        senderId: 'user',
        text: '> 理解，但你这个号的风险其实很低，\n\n太好了',
      },
      {
        id: 'm-3',
        senderId: 'user',
        text: '周五下午把复盘发给团队',
      },
      {
        id: 'm-4',
        senderId: 'user',
        text: '> 理解，但你这个号的风险其实很低，\n> 理由很具体：\n\n再确认一下',
      },
      {
        id: 'm-5',
        senderId: 'user',
        text: '> 周五下午把复盘发给团队\n\n记得附图表',
      },
    ];

    // Skips intermediate user message m-2 whose own quote echoed m-1, landing directly on original m-1.
    expect(
      resolveQuotedMessageTarget(messages, 'm-4', '理解，但你这个号的风险其实很低，\n理由很具体：'),
    ).toBe('m-1');

    // Matches earlier user message when no assistant message contains the quoted text.
    expect(resolveQuotedMessageTarget(messages, 'm-5', '周五下午把复盘发给团队')).toBe('m-3');

    // Returns null when no earlier message matches.
    expect(resolveQuotedMessageTarget(messages, 'm-5', '不存在的历史内容')).toBeNull();
  });

  it('matches clipped long excerpts ending with ellipsis against original message', () => {
    const original =
      '这是一段非常长而且包含完整上下文信息的原始回复内容，用来验证超长引用截断末尾带省略号时依然可以匹配回原消息。';
    const messages: QuoteLookupMessage[] = [
      { id: 'm-a1', senderId: 'router', text: original },
      { id: 'm-u1', senderId: 'user', text: '> clipped\n\n追问' },
    ];
    const clipped = `${original.slice(0, 32)}…`;
    expect(resolveQuotedMessageTarget(messages, 'm-u1', clipped)).toBe('m-a1');
  });

  it('normalizes and splits multiple non-overlapping inline selection quotes while rejecting invalid spans', () => {
    const body = '帮我对比 “方案A” 和 “方案B” 的优缺点';
    const startA = body.indexOf('“方案A”');
    const endA = startA + '“方案A”'.length;
    const startB = body.indexOf('“方案B”');
    const endB = startB + '“方案B”'.length;

    const normalized = normalizeMessageInlineQuotes(
      [
        { start: startB, end: endB, text: '方案B', actor: 'assistant', messageId: 'msg-2' },
        { start: startA, end: endA, text: '方案A', actor: 'assistant', messageId: 'msg-1' },
        // Overlapping & out-of-bounds spans are dropped safely.
        { start: startA + 1, end: endA + 1, text: '重叠', actor: 'assistant' },
        { start: 0, end: 999, text: '越界' },
        { start: 2, end: 2, text: '空范围' },
      ],
      body.length,
    );

    expect(normalized).toEqual([
      { start: startA, end: endA, text: '方案A', actor: 'assistant', messageId: 'msg-1' },
      { start: startB, end: endB, text: '方案B', actor: 'assistant', messageId: 'msg-2' },
    ]);

    const segments = splitBodyWithInlineQuotes(body, normalized);
    expect(segments).toEqual([
      { kind: 'text', value: '帮我对比 ' },
      { kind: 'inline-quote', quote: normalized![0]!, raw: '“方案A”' },
      { kind: 'text', value: ' 和 ' },
      { kind: 'inline-quote', quote: normalized![1]!, raw: '“方案B”' },
      { kind: 'text', value: ' 的优缺点' },
    ]);
  });
});
