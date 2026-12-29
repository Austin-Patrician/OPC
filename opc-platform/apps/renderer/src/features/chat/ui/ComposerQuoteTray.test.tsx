import { renderToStaticMarkup } from 'react-dom/server';
import { I18nextProvider } from 'react-i18next';
import { describe, expect, it, vi } from 'vitest';
import i18n from '@/shared/i18n';
import type { ComposerQuoteItem } from '../model/composerQuotes';
import { ComposerQuoteTray } from './Composer';

function renderTray(
  quote: ComposerQuoteItem | null,
  locale: 'zh-CN' | 'en-US' = 'zh-CN',
): string {
  return renderToStaticMarkup(
    <I18nextProvider i18n={i18n.cloneInstance({ lng: locale })}>
      <ComposerQuoteTray quote={quote} onRemove={vi.fn()} />
    </I18nextProvider>,
  );
}

describe('ComposerQuoteTray UI', () => {
  it('renders nothing when there is no active quote', () => {
    expect(renderTray(null)).toBe('');
  });

  it('renders a compact inline single-line quote strip with preserved closing quote mark and remove button', () => {
    const html = renderTray({
      id: 'q-1',
      text: '因为现在大家都很讨论人群的设计',
      sourceLabel: '小助',
    });

    expect(html).toContain('data-testid="composer-quote-tray"');
    expect(html).toContain('data-testid="composer-quote-text"');
    expect(html).toContain('buddy-quote-inline-text');
    expect(html).toContain('buddy-quote-snippet');
    expect(html).toContain('<span class="buddy-quote-mark" aria-hidden="true">“</span><span class="buddy-quote-snippet">因为现在大家都很讨论人群的设计</span><span class="buddy-quote-mark" aria-hidden="true">”</span>');
    expect(html).toContain('data-testid="composer-quote-remove"');
    expect(html).toContain('title="引用自 小助: 因为现在大家都很讨论人群的设计"');
    expect(html).not.toContain('buddy-quote-card');
    expect(html).not.toContain('buddy-quote-clamp');
    expect(html).not.toContain('data-testid="composer-quote-clear-all"');
  });

  it('collapses multi-line quotes into a single visual line while preserving full text in DOM and title', () => {
    const longText = 'Line 1\nLine 2\nLine 3\nLine 4\nLine 5';
    const html = renderTray({ id: 'q-2', text: longText, sourceLabel: 'Assistant' }, 'en-US');

    expect(html).toContain('<p data-testid="composer-quote-text"');
    expect(html).toContain('>Line 1 Line 2 Line 3 Line 4 Line 5<');
    expect(html).toContain('title="Quoted from Assistant: Line 1\nLine 2\nLine 3\nLine 4\nLine 5"');
    expect(html).not.toContain('aria-expanded');
    expect(html).not.toContain('Clear all');
  });
});
