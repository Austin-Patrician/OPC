import { renderToStaticMarkup } from 'react-dom/server';
import { I18nextProvider } from 'react-i18next';
import { describe, expect, it, vi } from 'vitest';
import type { Message } from '@/entities/message/model/types';
import i18n from '@/shared/i18n';
import { MessageRow, resolveUserQuoteText } from './MessageStream';

function renderMessageRow(
  message: Message,
  options?: {
    locale?: 'zh-CN' | 'en-US';
    onToggleReaction?: (messageId: string, emoji: string) => void;
  },
): string {
  const locale = options?.locale ?? 'zh-CN';
  return renderToStaticMarkup(
    <I18nextProvider i18n={i18n.cloneInstance({ lng: locale })}>
      <MessageRow
        conversationId="conv-1"
        message={message}
        userName="我"
        assistantName="小助"
        resolvedReportIds={new Set()}
        onActionCardResolved={vi.fn()}
        onToggleReaction={options?.onToggleReaction ?? vi.fn()}
      />
    </I18nextProvider>,
  );
}

describe('Message side action toolbars (Plan A)', () => {
  it('renders user actions on the left of the user bubble in [copy, quote, reaction] order with live status outside toolbar', () => {
    const html = renderMessageRow({
      id: 'msg-u1',
      kind: 'text',
      senderId: 'user',
      senderName: '我',
      text: '我最近在做一个 AI 概念测试项目',
      timestamp: '15:30',
    });

    const toolbarStart = html.indexOf('data-testid="user-message-actions"');
    const copyIndex = html.indexOf('aria-label="复制消息"');
    const quoteIndex = html.indexOf('aria-label="引用回复"');
    const reactIndex = html.indexOf('aria-label="添加表情回应"');
    const bubbleIndex = html.indexOf('class="buddy-user-bubble ');
    const statusIndex = html.indexOf('role="status"');

    expect(toolbarStart).toBeGreaterThan(-1);
    expect(bubbleIndex).toBeGreaterThan(toolbarStart);
    // Order: Copy -> Quote -> Reaction (closest to the left edge of the bubble).
    expect(copyIndex).toBeGreaterThan(toolbarStart);
    expect(quoteIndex).toBeGreaterThan(copyIndex);
    expect(reactIndex).toBeGreaterThan(quoteIndex);
    expect(bubbleIndex).toBeGreaterThan(reactIndex);
    // User quote icon is horizontally mirrored to face the bubble on its right.
    expect(html.slice(quoteIndex, reactIndex)).toContain('-scale-x-100');
    // Toolbar semantics & focusgroup attribute.
    expect(html).toContain('role="toolbar"');
    expect(html).toContain('aria-label="消息操作"');
    expect(html).toContain('focusgroup="toolbar wrap"');
    expect(html).toContain('data-search-ignore="true"');
    // Live status region sits outside the toolbar element.
    const toolbarSlice = html.slice(toolbarStart, statusIndex);
    expect(toolbarSlice).toContain('</div>');
  });

  it('extracts only the user body when quoting a message that already contains a leading quote', () => {
    expect(resolveUserQuoteText('> 之前的引用内容\n\n我真正想追问的句子')).toBe('我真正想追问的句子');
    expect(resolveUserQuoteText('> 纯引用消息内容')).toBe('纯引用消息内容');
    expect(resolveUserQuoteText('普通用户消息')).toBe('普通用户消息');
    expect(resolveUserQuoteText('   ')).toBeUndefined();
  });

  it('aligns side actions beside the foreground bubble for quoted user messages and beside the quote block for quote-only messages', () => {
    const stackedHtml = renderMessageRow({
      id: 'msg-u2',
      kind: 'text',
      senderId: 'user',
      senderName: '我',
      text: '> 上文引用内容\n\n继续追问一下',
      quoteMeta: { actor: 'assistant', messageId: 'msg-a1' },
      timestamp: '15:31',
    });

    expect(stackedHtml.indexOf('data-testid="user-message-quote"')).toBeLessThan(
      stackedHtml.indexOf('data-testid="user-message-actions"'),
    );
    expect(stackedHtml.indexOf('data-testid="user-message-actions"')).toBeLessThan(
      stackedHtml.indexOf('class="buddy-user-bubble '),
    );
    expect(stackedHtml).toContain('buddy-user-row');

    const quoteOnlyHtml = renderMessageRow({
      id: 'msg-u3',
      kind: 'text',
      senderId: 'user',
      senderName: '我',
      text: '> 仅引用没有正文',
      timestamp: '15:32',
    });

    expect(quoteOnlyHtml).toContain('data-quote-only="true"');
    expect(quoteOnlyHtml.indexOf('data-testid="user-message-actions"')).toBeLessThan(
      quoteOnlyHtml.indexOf('data-testid="user-message-quote"'),
    );
  });

  it('renders router actions on the right of a fit-content bubble with stable SpeakButton aria-label and external live status', () => {
    const html = renderMessageRow({
      id: 'msg-a1',
      kind: 'text',
      senderId: 'router',
      senderName: '小助',
      text: '收到，马上帮你看。',
      timestamp: '15:33',
    });

    const bubbleIndex = html.indexOf('class="buddy-agent-bubble ');
    const toolbarStart = html.indexOf('data-testid="assistant-message-actions"');
    const statusIndex = html.indexOf('role="status"');

    expect(bubbleIndex).toBeGreaterThan(-1);
    expect(toolbarStart).toBeGreaterThan(bubbleIndex);
    expect(html).toContain('buddy-agent-bubble w-fit min-w-0 max-w-[min(calc(100%-7rem),37.5rem)]');
    expect(html).toContain('role="toolbar"');
    expect(html).toContain('focusgroup="toolbar wrap"');
    expect(html).toContain('aria-label="复制回复"');
    expect(html).toContain('aria-label="引用回复"');
    expect(html).toContain('aria-label="朗读"');
    expect(html).toContain('aria-pressed="false"');
    expect(html).toContain('aria-label="添加表情回应"');
    expect(statusIndex).toBeGreaterThan(toolbarStart);
    expect(html.slice(toolbarStart, statusIndex)).toContain('</div>');
  });

  it('keeps the same bubble max-width cap during streaming to prevent completion reflow and hides actions', () => {
    const html = renderMessageRow({
      id: 'msg-a2',
      kind: 'text',
      senderId: 'router',
      senderName: '小助',
      text: '正在输出的内容…',
      streaming: true,
      timestamp: '15:34',
    });

    expect(html).toContain('buddy-agent-bubble w-fit min-w-0 max-w-[min(calc(100%-7rem),37.5rem)]');
    expect(html).not.toContain('data-testid="assistant-message-actions"');
  });

  it('preserves full width for action-card messages without side actions', () => {
    const html = renderMessageRow({
      id: 'msg-a3',
      kind: 'text',
      senderId: 'router',
      senderName: '小助',
      text: '需要确认权限',
      content: [
        {
          type: 'approval',
          reportId: 'rep-1',
          threadId: 'thread-1',
          taskId: 'task-1',
          tool: 'shell',
          title: '运行命令',
          body: 'pnpm test',
          state: 'pending',
        },
      ],
      timestamp: '15:35',
    });

    expect(html).not.toContain('buddy-agent-bubble ');
    expect(html).not.toContain('data-testid="assistant-message-actions"');
  });
});
