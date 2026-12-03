import { renderToStaticMarkup } from 'react-dom/server';
import { I18nextProvider } from 'react-i18next';
import { afterEach, describe, expect, it } from 'vitest';
import i18n from '@/shared/i18n';
import { mediaUrlCache } from '../lib/renderCache';
import { AssistantContent } from './AssistantContent';

describe('AssistantContent image preview triggers', () => {
  afterEach(() => {
    mediaUrlCache.clear();
  });

  it('renders chat image blocks and standalone Markdown images with accessible zoom triggers', () => {
    mediaUrlCache.set('image:url:https://example.com/diagram.png', 'opc-media://token/diagram');
    mediaUrlCache.set('md-image:https://example.com/inline.png', 'opc-media://token/inline');
    mediaUrlCache.set('md-image:https://example.com/badge.png', 'opc-media://token/badge');

    const html = renderToStaticMarkup(
      <I18nextProvider i18n={i18n.cloneInstance({ lng: 'zh-CN' })}>
        <AssistantContent
          blocks={[
            {
              type: 'image',
              alt: '架构大图',
              source: { type: 'url', url: 'https://example.com/diagram.png' },
            },
            {
              type: 'markdown',
              text: '![行情折线图](https://example.com/inline.png)\n\n[![锚点徽章](https://example.com/badge.png)](#docs)',
            },
          ]}
        />
      </I18nextProvider>,
    );

    expect(html).toContain('aria-label="放大查看图片：架构大图"');
    expect(html).toContain('aria-label="放大查看图片：行情折线图"');
    // Image nested inside a Markdown link must render plain <img> without nesting <button> inside <a>.
    expect(html).toContain('alt="锚点徽章"');
    expect(html).not.toContain('aria-label="放大查看图片：锚点徽章"');
    expect(html).not.toMatch(/chat\.imagePreview\.[a-z]/i);
  });
});
