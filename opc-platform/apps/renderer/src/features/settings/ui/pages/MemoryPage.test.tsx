import { renderToStaticMarkup } from 'react-dom/server';
import { I18nextProvider } from 'react-i18next';
import { describe, expect, it } from 'vitest';
import type { MemoryDocSummary } from '@opc/shared/ipc';
import i18n from '@/shared/i18n';
import {
  MarkdownEditorCard,
  MemoryPage,
  MemoryTopicsSidebar,
  TOPICS_PAGE_SIZE,
} from './MemoryPage';

const SAMPLE_MD = [
  '# 个人画像（USER.md）',
  '',
  '<!-- 注释在预览态不应展示 -->',
  '',
  '## 偏好设置',
  '',
  '- 回复语言：**中文**',
  '- [x] 默认开启 GFM 表格与代码块',
  '',
  '| 维度 | 值 |',
  '| :--- | :--- |',
  '| 系统 | Windows |',
  '',
  '```ts',
  'const answer = 42;',
  '```',
].join('\n');

describe('MemoryPage & MarkdownEditorCard two-mode view', () => {
  it('renders formatted Markdown preview by default with preview/edit segmented toggle', () => {
    const html = renderToStaticMarkup(
      <I18nextProvider i18n={i18n.cloneInstance({ lng: 'zh-CN' })}>
        <MarkdownEditorCard
          relPath="PLAYBOOK.md"
          updatedAt={1_700_000_000_000}
          chips={['偏好设置']}
          mode="preview"
          onModeChange={() => undefined}
          content={SAMPLE_MD}
          dirty={false}
          loading={false}
          saving={false}
          onChange={() => undefined}
          onSave={() => undefined}
          saveLabel="保存修改"
        />
      </I18nextProvider>,
    );

    expect(html).toContain('data-testid="memory-mode-preview"');
    expect(html).toContain('aria-pressed="true"');
    expect(html).toContain('data-testid="memory-mode-edit"');
    expect(html).toContain('data-testid="memory-markdown-preview"');
    expect(html).toContain('opc-assistant-content');
    expect(html).toContain('<h1>个人画像（USER.md）</h1>');
    expect(html).toContain('<h2>偏好设置</h2>');
    expect(html).toContain('<strong>中文</strong>');
    expect(html).toContain('<table');
    expect(html).not.toContain('data-testid="memory-markdown-editor"');
    expect(html).not.toContain('注释在预览态不应展示');
    expect(html).toContain('<button type="button"');
    expect(html).toContain('## 偏好设置');
  });

  it('renders empty state prompt with quick switch to edit when document is blank', () => {
    const html = renderToStaticMarkup(
      <I18nextProvider i18n={i18n.cloneInstance({ lng: 'zh-CN' })}>
        <MarkdownEditorCard
          relPath="USER.md"
          mode="preview"
          onModeChange={() => undefined}
          content="   "
          dirty={false}
          loading={false}
          saving={false}
          onChange={() => undefined}
          onSave={() => undefined}
          saveLabel="保存修改"
        />
      </I18nextProvider>,
    );

    expect(html).toContain('data-testid="memory-markdown-empty"');
    expect(html).toContain('去编辑');
  });

  it('renders accessible textarea editor, unsaved badge, and discard action in edit mode', () => {
    const html = renderToStaticMarkup(
      <I18nextProvider i18n={i18n.cloneInstance({ lng: 'zh-CN' })}>
        <MarkdownEditorCard
          relPath="USER.md"
          mode="edit"
          onModeChange={() => undefined}
          content={SAMPLE_MD}
          dirty
          loading={false}
          saving={false}
          onChange={() => undefined}
          onDiscard={() => undefined}
          onSave={() => undefined}
          saveLabel="保存修改"
        />
      </I18nextProvider>,
    );

    expect(html).toContain('data-testid="memory-markdown-editor"');
    expect(html).toContain('<label for=');
    expect(html).toContain('未保存');
    expect(html).toContain('放弃更改');
    expect(html).toContain('保存修改');
    expect(html).not.toContain('data-testid="memory-markdown-preview"');
  });

  it.each([
    ['zh-CN', '它记得什么', '预览', '编辑'],
    ['en-US', 'What it remembers', 'Preview', 'Edit'],
  ] as const)(
    'renders localized MemoryPage with accessible search landmark and IME-safe form in %s',
    (locale, pageTitle, previewLabel, editLabel) => {
      const html = renderToStaticMarkup(
        <I18nextProvider i18n={i18n.cloneInstance({ lng: locale })}>
          <MemoryPage />
        </I18nextProvider>,
      );

      expect(html).toContain(pageTitle);
      expect(html).toContain(previewLabel);
      expect(html).toContain(editLabel);
      expect(html).toContain('<search');
      expect(html).not.toMatch(/settings\.memory\.[a-z]+/i);
    },
  );

  it('paginates topic/daily doc list with height limit, auto-jumps to active page, and avoids transition flicker', () => {
    const docs: MemoryDocSummary[] = Array.from({ length: TOPICS_PAGE_SIZE + 3 }, (_, idx) => {
      const n = idx + 1;
      const isDaily = idx >= TOPICS_PAGE_SIZE;
      return {
        relPath: isDaily ? `daily/2026-12-0${n - TOPICS_PAGE_SIZE}.md` : `topics/topic-${n}.md`,
        category: isDaily ? 'daily' : 'topic',
        title: isDaily ? `日报 ${n}` : `专题 ${n}`,
        size: 120,
        updatedAt: 1_700_000_000_000 + n * 1000,
      };
    });

    const page1Html = renderToStaticMarkup(
      <I18nextProvider i18n={i18n.cloneInstance({ lng: 'zh-CN' })}>
        <MemoryTopicsSidebar
          docs={docs}
          activeRelPath="topics/topic-1.md"
          onToggleCreate={() => undefined}
          onNewTopicNameChange={() => undefined}
          onCreateTopic={() => undefined}
          onSelect={() => undefined}
          onDelete={() => undefined}
        />
      </I18nextProvider>,
    );

    expect(page1Html).toContain(`文档列表 · ${docs.length}`);
    expect(page1Html).toContain('flex h-full min-h-0 flex-col');
    expect(page1Html).toContain('overflow-y-auto');
    expect(page1Html).toContain('data-testid="memory-topics-pagination"');
    expect(page1Html).toContain('1 / 2 页');
    expect(page1Html).toContain('topics/topic-1.md');
    expect(page1Html).not.toContain('daily/2026-12-01.md');
    // Active row uses crisp selection without lingering color transitions or display-toggled delete button.
    expect(page1Html).toContain('data-active="true"');
    expect(page1Html).not.toContain('group-hover:block');

    const page2Html = renderToStaticMarkup(
      <I18nextProvider i18n={i18n.cloneInstance({ lng: 'zh-CN' })}>
        <MemoryTopicsSidebar
          docs={docs}
          activeRelPath="daily/2026-12-02.md"
          onToggleCreate={() => undefined}
          onNewTopicNameChange={() => undefined}
          onCreateTopic={() => undefined}
          onSelect={() => undefined}
          onDelete={() => undefined}
        />
      </I18nextProvider>,
    );

    expect(page2Html).toContain('2 / 2 页');
    expect(page2Html).toContain('daily/2026-12-02.md');
    expect(page2Html).toContain('aria-current="true"');
    expect(page2Html).not.toContain('topics/topic-1.md');

    const filledPreviewHtml = renderToStaticMarkup(
      <I18nextProvider i18n={i18n.cloneInstance({ lng: 'zh-CN' })}>
        <MarkdownEditorCard
          relPath="daily/2026-12-02.md"
          mode="preview"
          onModeChange={() => undefined}
          fillHeight
          content={SAMPLE_MD}
          dirty={false}
          loading={false}
          saving={false}
          onChange={() => undefined}
          onSave={() => undefined}
          saveLabel="保存修改"
        />
      </I18nextProvider>,
    );
    expect(filledPreviewHtml).toContain('flex h-full min-h-0 flex-col');
    expect(filledPreviewHtml).toContain('overflow-y-auto px-5 py-4 min-h-0 flex-1');
  });

  it('renders unified search bar inline archive toggle pill and archive category filter pills', () => {
    const pageHtml = renderToStaticMarkup(
      <I18nextProvider i18n={i18n.cloneInstance({ lng: 'zh-CN' })}>
        <MemoryPage />
      </I18nextProvider>,
    );
    expect(pageHtml).toContain('data-testid="memory-search-archive-toggle"');
    expect(pageHtml).toContain('aria-pressed="false"');
    expect(pageHtml).toContain('含归档');
    expect(pageHtml).not.toContain('type="checkbox"');

    const archiveDocs: MemoryDocSummary[] = [
      {
        relPath: 'topics/arch.md',
        category: 'topic',
        title: '架构',
        size: 120,
        updatedAt: 1_700_000_000_000,
      },
      {
        relPath: 'archive/PLAYBOOK.md',
        category: 'archive',
        title: '避坑归档冷库（PLAYBOOK.md）',
        size: 240,
        updatedAt: 1_700_000_001_000,
      },
    ];

    const sidebarHtml = renderToStaticMarkup(
      <I18nextProvider i18n={i18n.cloneInstance({ lng: 'zh-CN' })}>
        <MemoryTopicsSidebar
          docs={archiveDocs}
          activeRelPath="archive/PLAYBOOK.md"
          onToggleCreate={() => undefined}
          onNewTopicNameChange={() => undefined}
          onCreateTopic={() => undefined}
          onSelect={() => undefined}
          onDelete={() => undefined}
        />
      </I18nextProvider>,
    );
    expect(sidebarHtml).toContain('data-testid="memory-docs-filter-all"');
    expect(sidebarHtml).toContain('data-testid="memory-docs-filter-archive"');
    expect(sidebarHtml).toContain('archive/PLAYBOOK.md');
    expect(sidebarHtml).toContain('归档');
  });
});
