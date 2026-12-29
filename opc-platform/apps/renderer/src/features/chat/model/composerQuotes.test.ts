import { describe, expect, it } from 'vitest';
import {
  MAX_COMPOSER_QUOTE_CHARS,
  clipQuoteText,
  composeMessageWithQuote,
  composeMessageWithQuotes,
  createComposerQuote,
  extractLeadingQuote,
  finalizeInlineDraft,
  formatInlineQuoteToken,
  formatQuoteAsMarkdown,
  replaceComposerQuote,
  toMessageQuoteMeta,
} from './composerQuotes';

describe('composerQuotes helpers', () => {
  it('normalizes, clips unicode safely, and keeps only one active quote by replacing', () => {
    const emojiOverLimit = '🚀'.repeat(MAX_COMPOSER_QUOTE_CHARS + 10);
    const clipped = clipQuoteText(emojiOverLimit);
    expect(Array.from(clipped)).toHaveLength(MAX_COMPOSER_QUOTE_CHARS + 1);
    expect(clipped.endsWith('…')).toBe(true);

    const first = createComposerQuote('  First snippet \r\n\r\n\r\nnext line  ', '助理');
    expect(first).not.toBeNull();
    expect(first?.text).toBe('First snippet\n\nnext line');
    expect(first?.sourceLabel).toBe('助理');

    // Blank input creates null and leaves the active quote unchanged when replacing.
    expect(createComposerQuote('   \n\t  ')).toBeNull();
    expect(replaceComposerQuote(first, '   \n\t  ')).toBe(first);

    // Same text keeps the same id and updates sourceLabel only when provided.
    const sameRef = replaceComposerQuote(first, 'First snippet\n\nnext line', '助理');
    expect(sameRef).toBe(first);
    const updatedSource = replaceComposerQuote(first, 'First snippet\n\nnext line', '林工');
    expect(updatedSource?.id).toBe(first?.id);
    expect(updatedSource?.sourceLabel).toBe('林工');

    // Quoting a new passage replaces the previous quote rather than accumulating multiple.
    const replaced = replaceComposerQuote(updatedSource, 'Second snippet', '助理');
    expect(replaced?.id).not.toBe(first?.id);
    expect(replaced?.text).toBe('Second snippet');
    expect(replaced?.sourceLabel).toBe('助理');
  });

  it('formats a single multi-paragraph quote into Markdown and preserves indentation on round-trip', () => {
    const raw = 'Para 1\n\nconst value = 42;\n  return value;';
    const quote = createComposerQuote(raw);

    expect(formatQuoteAsMarkdown(raw)).toBe('> Para 1\n>\n> const value = 42;\n>   return value;');

    const composed = composeMessageWithQuote(quote, '请解释一下这段代码');
    expect(composed).toBe('> Para 1\n>\n> const value = 42;\n>   return value;\n\n请解释一下这段代码');

    const parsed = extractLeadingQuote(composed);
    expect(parsed.quote).toBe(raw);
    expect(parsed.body).toBe('请解释一下这段代码');
  });

  it('handles quote-only, nested blockquote, plain text, empty quote, and multiple leading blocks', () => {
    const quoteOnly = composeMessageWithQuote(createComposerQuote('> nested quote line'), '   ');
    expect(quoteOnly).toBe('> > nested quote line');
    expect(extractLeadingQuote(quoteOnly)).toEqual({
      quote: '> nested quote line',
      body: '',
    });

    expect(composeMessageWithQuote(null, '  普通消息内容  ')).toBe('普通消息内容');
    expect(extractLeadingQuote('普通消息内容')).toEqual({
      quote: null,
      body: '普通消息内容',
    });

    expect(extractLeadingQuote('>   \n>')).toEqual({
      quote: null,
      body: '>   \n>',
    });

    // Only the first leading blockquote is parsed as the single quote; remaining text is preserved.
    expect(extractLeadingQuote('> First\n\n> Second\n\nQuestion')).toEqual({
      quote: 'First',
      body: '> Second\n\nQuestion',
    });
  });

  it('tracks optional quote actor & messageId and converts them into MessageQuoteMeta', () => {
    expect(toMessageQuoteMeta(null)).toBeUndefined();

    const assistantQuote = createComposerQuote('你好', '小助', {
      actor: 'assistant',
      messageId: 'msg-a1',
    });
    expect(toMessageQuoteMeta(assistantQuote)).toEqual({
      actor: 'assistant',
      sourceLabel: '小助',
      messageId: 'msg-a1',
    });

    const selfQuote = replaceComposerQuote(assistantQuote, '你好', '我', {
      actor: 'user',
      messageId: 'msg-u1',
    });
    expect(selfQuote?.id).toBe(assistantQuote?.id);
    expect(toMessageQuoteMeta(selfQuote)).toEqual({
      actor: 'user',
      sourceLabel: '我',
      messageId: 'msg-u1',
    });

    const recalledQuote = createComposerQuote('历史引文');
    expect(toMessageQuoteMeta(recalledQuote)).toEqual({
      actor: 'assistant',
    });
  });

  it('adjusts inline selection quote offsets after trimming and composes cleanly alongside a top reply quote', () => {
    expect(formatInlineQuoteToken('第一行\n第二行')).toBe('“第一行 第二行”');

    const rawBody = '  “写，告诉我它指” 和 “第二段”  ';
    const token1 = '“写，告诉我它指”';
    const token2 = '“第二段”';
    const rawStart1 = rawBody.indexOf(token1);
    const rawStart2 = rawBody.indexOf(token2);

    const finalized = finalizeInlineDraft(rawBody, [
      { start: rawStart1, end: rawStart1 + token1.length, text: '写，告诉我它指', messageId: 'm1' },
      { start: rawStart2, end: rawStart2 + token2.length, text: '第二段', messageId: 'm2' },
    ]);

    expect(finalized.bodyText).toBe('“写，告诉我它指” 和 “第二段”');
    expect(finalized.inlineQuotes).toHaveLength(2);
    expect(
      finalized.bodyText.slice(finalized.inlineQuotes![0]!.start, finalized.inlineQuotes![0]!.end),
    ).toBe(token1);
    expect(
      finalized.bodyText.slice(finalized.inlineQuotes![1]!.start, finalized.inlineQuotes![1]!.end),
    ).toBe(token2);

    const topReply = createComposerQuote('整条消息内容', '小助', {
      actor: 'assistant',
      messageId: 'm-top',
    });
    const payload = composeMessageWithQuotes(topReply, rawBody, [
      { start: rawStart1, end: rawStart1 + token1.length, text: '写，告诉我它指', messageId: 'm1' },
      { start: rawStart2, end: rawStart2 + token2.length, text: '第二段', messageId: 'm2' },
    ]);

    expect(payload.text).toBe('> 整条消息内容\n\n“写，告诉我它指” 和 “第二段”');
    expect(payload.quoteMeta).toEqual({
      actor: 'assistant',
      sourceLabel: '小助',
      messageId: 'm-top',
    });
    expect(payload.inlineQuotes).toEqual(finalized.inlineQuotes);
    const reparsedBody = extractLeadingQuote(payload.text).body;
    expect(
      reparsedBody.slice(payload.inlineQuotes![0]!.start, payload.inlineQuotes![0]!.end),
    ).toBe(token1);
  });
});
