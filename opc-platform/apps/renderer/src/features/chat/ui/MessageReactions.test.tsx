import { renderToStaticMarkup } from 'react-dom/server';
import { I18nextProvider } from 'react-i18next';
import { describe, expect, it, vi } from 'vitest';
import type { MessageReaction } from '@opc/shared/domain';
import i18n from '@/shared/i18n';
import { MessageReactionsBar, ReactionPickerTrigger } from './MessageReactions';

function renderReactions(
  reactions: readonly MessageReaction[] | undefined,
  align: 'start' | 'end' = 'end',
  locale: 'zh-CN' | 'en-US' = 'zh-CN',
): string {
  return renderToStaticMarkup(
    <I18nextProvider i18n={i18n.cloneInstance({ lng: locale })}>
      <MessageReactionsBar
        reactions={reactions}
        align={align}
        assistantLabel="小助"
        onToggle={vi.fn()}
      />
    </I18nextProvider>,
  );
}

describe('MessageReactions UI', () => {
  it('renders nothing when a message has no reactions', () => {
    expect(renderReactions(undefined)).toBe('');
    expect(renderReactions([])).toBe('');
  });

  it('renders grouped corner reaction pills with counts, aria-pressed, and localized tooltips', () => {
    const html = renderReactions([
      { emoji: '👌', actor: 'router', createdAt: 100 },
      { emoji: '👍', actor: 'router', createdAt: 200 },
      { emoji: '👍', actor: 'user', createdAt: 300 },
    ]);

    expect(html).toContain('data-testid="message-reactions-bar"');
    expect(html).toContain('-mt-2 mr-2');
    expect(html).toContain('👌');
    expect(html).toContain('👍');
    expect(html).toContain('>2<');
    expect(html).toContain('aria-pressed="false"');
    expect(html).toContain('aria-pressed="true"');
    expect(html).toContain('小助 回应了 👌 · 点击 +1');
    expect(html).toContain('你和 小助 回应了 👍 · 点击取消');
  });

  it('renders native popover="auto" quick reaction picker without ARIA menu role misuse', () => {
    const html = renderToStaticMarkup(
      <I18nextProvider i18n={i18n.cloneInstance({ lng: 'zh-CN' })}>
        <ReactionPickerTrigger
          align="end"
          activeUserEmojis={new Set(['👍'])}
          onSelect={vi.fn()}
        />
      </I18nextProvider>,
    );

    expect(html).toContain('popover="auto"');
    expect(html).toMatch(/popovertarget="/i);
    expect(html).not.toContain('role="menu"');
    expect(html).not.toContain('aria-haspopup');
    expect(html).toContain('👍');
    expect(html).toContain('👌');
    expect(html).toContain('🙏');
    expect(html).toContain('data-active="true"');
  });
});
