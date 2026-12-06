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

  it('renders single file artifacts compactly and pairs consecutive file artifacts 2-up per row', () => {
    const singleHtml = renderToStaticMarkup(
      <I18nextProvider i18n={i18n.cloneInstance({ lng: 'zh-CN' })}>
        <AssistantContent
          blocks={[
            {
              type: 'file',
              name: 'summary.md',
              title: '工作总结',
              source: { type: 'artifact', taskId: 'task-1', relPath: 'output/summary.md' },
            },
          ]}
        />
      </I18nextProvider>,
    );
    expect(singleHtml).toContain('summary.md');
    expect(singleHtml).toContain('max-w-[20rem]');
    expect(singleHtml).not.toContain('sm:grid-cols-2');

    const groupedHtml = renderToStaticMarkup(
      <I18nextProvider i18n={i18n.cloneInstance({ lng: 'zh-CN' })}>
        <AssistantContent
          blocks={[
            {
              type: 'file',
              name: 'report.pdf',
              title: '季度报告',
              source: { type: 'artifact', taskId: 'task-1', relPath: 'output/report.pdf' },
            },
            {
              type: 'file',
              name: 'metrics.xlsx',
              title: '数据明细',
              source: { type: 'artifact', taskId: 'task-1', relPath: 'output/metrics.xlsx' },
            },
            {
              type: 'markdown',
              text: '中间一段说明文字',
            },
            {
              type: 'file',
              name: 'appendix.txt',
              title: '补充说明',
              source: { type: 'artifact', taskId: 'task-1', relPath: 'output/appendix.txt' },
            },
          ]}
        />
      </I18nextProvider>,
    );

    expect(groupedHtml).toContain('grid w-full max-w-[42rem] grid-cols-1 gap-2 sm:grid-cols-2');
    expect(groupedHtml).toContain('report.pdf');
    expect(groupedHtml).toContain('metrics.xlsx');
    expect(groupedHtml).toContain('中间一段说明文字');
    expect(groupedHtml).toContain('appendix.txt');
    // The standalone third file stays compact after the markdown separator while the paired grid appears once.
    expect(groupedHtml.match(/sm:grid-cols-2/g)).toHaveLength(1);
    expect(groupedHtml.match(/max-w-\[20rem\]/g)).toHaveLength(1);
  });
});
