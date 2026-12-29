import { renderToStaticMarkup } from 'react-dom/server';
import { I18nextProvider } from 'react-i18next';
import { describe, expect, it } from 'vitest';
import i18n from '@/shared/i18n';
import { UserMessageBubbleStack, type UserMessageBubbleStackProps } from './MessageStream';

function renderStack(
  props: Partial<UserMessageBubbleStackProps>,
  locale: 'zh-CN' | 'en-US' = 'zh-CN',
): string {
  return renderToStaticMarkup(
    <I18nextProvider i18n={i18n.cloneInstance({ lng: locale })}>
      <UserMessageBubbleStack
        conversationId="conv-1"
        messageId="msg-1"
        userDisplayName="我"
        assistantDisplayName="小助"
        {...props}
      />
    </I18nextProvider>,
  );
}

describe('UserMessageBubbleStack (Muse stacked quote UI)', () => {
  it('renders plain user bubble without reply caption when there is no leading quote', () => {
    const html = renderStack({ text: '直接发送一条普通消息' });

    expect(html).not.toContain('data-testid="user-reply-caption"');
    expect(html).not.toContain('data-testid="user-message-quote"');
    expect(html).not.toContain('data-has-quote="true"');
    expect(html).toContain('buddy-user-bubble');
    expect(html).toContain('直接发送一条普通消息');
  });

  it('renders top reply caption with dynamic assistant name, 2-line clamped quote, and stacked foreground bubble', () => {
    const html = renderStack({
      text: '> 理解，但你这个号的风险其实很低，\n>\n> 理由很具体：\n> - 真实信用卡、正常使用\n\n那就好，我真的担心号没了',
      quoteMeta: { actor: 'assistant', sourceLabel: '旧名字', messageId: 'msg-a1' },
      assistantDisplayName: '小助',
    });

    expect(html).toContain('data-testid="user-reply-caption"');
    expect(html).toContain('data-search-ignore="true"');
    expect(html).toContain('你回复了小助');
    expect(html).toContain('data-testid="user-message-quote"');
    expect(html).toContain('data-stacked="true"');
    expect(html).toContain('buddy-reply-quote-clamp');
    expect(html).toContain('理解，但你这个号的风险其实很低， 理由很具体： - 真实信用卡、正常使用');
    expect(html).toContain('data-has-quote="true"');
    expect(html).toContain('那就好，我真的担心号没了');
    // Caption and quote sit above the foreground user bubble in DOM order.
    expect(html.indexOf('data-testid="user-reply-caption"')).toBeLessThan(
      html.indexOf('data-testid="user-message-quote"'),
    );
    expect(html.indexOf('data-testid="user-message-quote"')).toBeLessThan(
      html.indexOf('buddy-user-bubble'),
    );
  });

  it('falls back to assistant name for historical quoted messages without quoteMeta', () => {
    const html = renderStack(
      {
        text: '> Legacy quoted snippet\n\nFollow-up question',
        assistantDisplayName: 'Buddy',
      },
      'en-US',
    );

    expect(html).toContain('You replied to Buddy');
    expect(html).toContain('Legacy quoted snippet');
    expect(html).toContain('Follow-up question');
  });

  it('renders self-reply label when quoting own message', () => {
    const zhHtml = renderStack({
      text: '> 我之前发的话\n\n补充一下',
      quoteMeta: { actor: 'user', sourceLabel: '我', messageId: 'msg-u0' },
    });
    const enHtml = renderStack(
      {
        text: '> Something I said\n\nOne more detail',
        quoteMeta: { actor: 'user', sourceLabel: 'Me', messageId: 'msg-u0' },
      },
      'en-US',
    );

    expect(zhHtml).toContain('你回复了自己');
    expect(enHtml).toContain('You replied to yourself');
  });

  it('renders standalone unstacked quote bubble without empty user bubble for quote-only messages', () => {
    const html = renderStack({
      text: '> 只引用一段内容，不写正文',
    });

    expect(html).toContain('data-testid="user-reply-caption"');
    expect(html).toContain('data-testid="user-message-quote"');
    expect(html).toContain('data-stacked="false"');
    expect(html).not.toContain('buddy-user-bubble');
  });

  it('keeps stacked user bubble when a quote-only message carries attachments', () => {
    const html = renderStack({
      text: '> 请看这份文档',
      attachments: [
        {
          id: 'att-1',
          name: 'report.pdf',
          path: '/tmp/report.pdf',
          size: 4096,
          source: 'file',
          availability: 'available',
        },
      ],
    });

    expect(html).toContain('data-stacked="true"');
    expect(html).toContain('data-has-quote="true"');
    expect(html).toContain('report.pdf');
  });

  it('renders a semantic jump button with aria-description when jump target and handler exist', () => {
    const jumpableZh = renderStack({
      text: '> 原消息内容\n\n追问一下',
      quoteMeta: { actor: 'assistant', messageId: 'msg-orig-1' },
      onJumpToMessage: () => {},
    });
    const jumpableEn = renderStack(
      {
        text: '> Original message\n\nFollow up',
        jumpTargetMessageId: 'msg-orig-2',
        onJumpToMessage: () => {},
      },
      'en-US',
    );
    const nonJumpable = renderStack({
      text: '> 没有目标 ID 的历史引用\n\n追问',
      onJumpToMessage: () => {},
    });

    expect(jumpableZh).toContain('data-jumpable="true"');
    expect(jumpableZh).toContain('data-testid="user-message-quote-jump"');
    expect(jumpableZh).toContain('aria-description="跳转到原消息"');
    expect(jumpableZh).toContain('data-allow-selection-actions="true"');
    expect(jumpableEn).toContain('aria-description="Jump to original message"');
    expect(nonJumpable).not.toContain('data-jumpable="true"');
    expect(nonJumpable).not.toContain('data-testid="user-message-quote-jump"');
  });

  it('renders multiple inline selection quote chips inside the user bubble and coexists with a top reply quote', () => {
    const body = '对比 “写，告诉我它指” 和 “第二段重点” 怎么理解';
    const s1 = body.indexOf('“写，告诉我它指”');
    const e1 = s1 + '“写，告诉我它指”'.length;
    const s2 = body.indexOf('“第二段重点”');
    const e2 = s2 + '“第二段重点”'.length;

    const html = renderStack({
      text: `> 顶部的整条消息引用\n\n${body}`,
      quoteMeta: { actor: 'assistant', messageId: 'msg-top' },
      inlineQuotes: [
        { start: s1, end: e1, text: '写，告诉我它指', actor: 'assistant', sourceLabel: '小助', messageId: 'msg-a1' },
        { start: s2, end: e2, text: '第二段重点', actor: 'assistant', sourceLabel: '小助' },
      ],
      onJumpToMessage: () => {},
    });

    expect(html).toContain('data-testid="user-reply-caption"');
    expect(html).toContain('data-testid="user-message-quote"');
    // Chip 1 has messageId -> renders as jumpable button; chip 2 has no messageId -> static inline chip.
    expect(html).toContain('data-testid="user-inline-quote-jump"');
    expect(html).toContain('data-testid="user-inline-quote"');
    expect(html).toContain('buddy-sent-inline-quote');
    expect(html).toContain('写，告诉我它指');
    expect(html).toContain('第二段重点');
    expect(html).toContain('对比 ');
    expect(html).toContain(' 怎么理解');
  });
});
