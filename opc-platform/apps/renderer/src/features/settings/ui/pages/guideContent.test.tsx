import { renderToStaticMarkup } from 'react-dom/server';
import { I18nextProvider } from 'react-i18next';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import i18n from '@/shared/i18n';
import { SETTINGS_PAGE_IDS, isSettingsPageId } from '../../model/settingsPages';
import {
  filterGuideFaqs,
  filterGuideItems,
  getGuideContent,
} from './guideContent';
import { GuidePage } from './GuidePage';

describe('guideContent', () => {
  it('keeps zh-CN and en-US chapters, quick steps, and FAQs in 1:1 parity', () => {
    const zh = getGuideContent('zh-CN');
    const en = getGuideContent('en-US');

    expect(zh.principles.map((p) => p.id)).toEqual(en.principles.map((p) => p.id));
    expect(zh.quickSteps.map((s) => s.id)).toEqual(en.quickSteps.map((s) => s.id));
    expect(zh.items.map((item) => item.id)).toEqual(en.items.map((item) => item.id));
    expect(zh.faqs.map((faq) => faq.id)).toEqual(en.faqs.map((faq) => faq.id));

    for (const content of [zh, en]) {
      const faqIds = new Set(content.faqs.map((faq) => faq.id));
      for (const item of content.items) {
        expect(item.title.trim().length).toBeGreaterThan(0);
        expect(item.shortDesc.trim().length).toBeGreaterThan(0);
        expect(item.summary.trim().length).toBeGreaterThan(0);
        expect(item.supports.length).toBeGreaterThan(0);
        for (const cap of item.supports) {
          expect(cap.name.trim().length).toBeGreaterThan(0);
          expect(cap.detail.trim().length).toBeGreaterThan(0);
        }
        expect(item.howToSteps.length).toBeGreaterThan(0);
        for (const step of item.howToSteps) {
          expect(step.title.trim().length).toBeGreaterThan(0);
          expect(step.detail.trim().length).toBeGreaterThan(0);
        }
        for (const faqId of item.faqIds ?? []) {
          expect(faqIds.has(faqId)).toBe(true);
        }
        expect(item.keywords.length).toBeGreaterThan(0);
        expect(item.targets.length).toBeGreaterThan(0);
      }
      for (const faq of content.faqs) {
        expect(faq.question.trim().length).toBeGreaterThan(0);
        expect(faq.cause.trim().length).toBeGreaterThan(0);
        expect(faq.steps.length).toBeGreaterThan(0);
        expect(faq.keywords.length).toBeGreaterThan(0);
      }
    }
  });

  it('links only to valid app/settings routes and covers all 32 configurable settings pages', () => {
    for (const locale of ['zh-CN', 'en-US'] as const) {
      const content = getGuideContent(locale);
      const linkedSettingsPages = new Set<string>();
      const allTargets = [
        ...content.quickSteps.map((step) => step.target),
        ...content.items.flatMap((item) => item.targets),
        ...content.faqs.flatMap((faq) => faq.targets ?? []),
      ];

      for (const target of allTargets) {
        expect(target.label.trim().length).toBeGreaterThan(0);
        if (target.to === '/chat' || target.to === '/schedules') continue;
        expect(target.to.startsWith('/settings?page=')).toBe(true);
        const pageId = target.to.slice('/settings?page='.length);
        expect(isSettingsPageId(pageId)).toBe(true);
        linkedSettingsPages.add(pageId);
      }

      for (const pageId of SETTINGS_PAGE_IDS) {
        if (pageId === 'guide') continue;
        expect(linkedSettingsPages.has(pageId)).toBe(true);
      }
    }
  });

  it('filters sections and FAQs accurately by category and keyword', () => {
    const zh = getGuideContent('zh-CN');
    expect(filterGuideItems(zh.items, 'all', 'Wordless').map((i) => i.id)).toEqual(['models-config']);
    expect(filterGuideItems(zh.items, 'all', 'skill-installer').map((i) => i.id)).toEqual([
      'skills-ecosystem',
    ]);
    expect(filterGuideItems(zh.items, 'integrations', '飞书').map((i) => i.id)).toEqual([
      'channels-im-github',
    ]);
    expect(filterGuideItems(zh.items, 'operations', '辅助功能').map((i) => i.id)).toEqual([
      'web-tools-computer-use',
    ]);
    expect(filterGuideFaqs(zh.faqs, 'model_error').map((f) => f.id)).toEqual(['faq-model-error']);
  });
});

describe('GuidePage rendering', () => {
  it.each([
    ['zh-CN', '使用说明', '快速上手', '模型与通用', '日常对话、附件与文档预览'],
    ['en-US', 'User guide', 'Quick start', 'Models &amp; core', 'Daily Chat, Attachments &amp; Previews'],
  ] as const)(
    'renders top module menu bar and quickstart long-form doc cleanly in %s',
    (locale, title, firstTab, secondTab, firstChapter) => {
      const html = renderToStaticMarkup(
        <MemoryRouter initialEntries={['/settings?page=guide']}>
          <I18nextProvider i18n={i18n.cloneInstance({ lng: locale })}>
            <GuidePage />
          </I18nextProvider>
        </MemoryRouter>,
      );

      expect(html).toContain(title);
      expect(html).toContain('role="tablist"');
      expect(html).toContain(firstTab);
      expect(html).toContain(secondTab);
      expect(html).toContain('data-testid="guide-module-quickstart"');
      expect(html).toContain(firstChapter);
      expect(html).toContain('<table');
      expect(html).not.toContain('重新查看新手引导');
      expect(html).not.toContain('Replay getting-started guide');
      expect(html).not.toMatch(/settings\.guide\.[a-z]/i);
      expect(html).not.toContain('{{');
    },
  );

  it.each([
    ['zh-CN', '模型接入中心', '配置项 / 能力', '配置与使用步骤'],
    ['en-US', 'Model Providers Hub', 'Feature / Setting', 'Configuration &amp; Usage'],
  ] as const)(
    'switches to the owning module tab and renders clean spec table when ?doc= is provided in %s',
    (locale, docTitle, featureCol, stepsHeading) => {
      const html = renderToStaticMarkup(
        <MemoryRouter initialEntries={['/settings?page=guide&doc=models-config']}>
          <I18nextProvider i18n={i18n.cloneInstance({ lng: locale })}>
            <GuidePage />
          </I18nextProvider>
        </MemoryRouter>,
      );

      expect(html).toContain('data-testid="guide-module-essentials"');
      expect(html).toContain(docTitle);
      expect(html).toContain(featureCol);
      expect(html).toContain(stepsHeading);
      expect(html).not.toMatch(/settings\.guide\.[a-z]/i);
      expect(html).not.toContain('{{');
    },
  );

  it('renders long-form FAQ tab without missing keys', () => {
    const html = renderToStaticMarkup(
      <MemoryRouter initialEntries={['/settings?page=guide&tab=faq']}>
        <I18nextProvider i18n={i18n.cloneInstance({ lng: 'zh-CN' })}>
          <GuidePage />
        </I18nextProvider>
      </MemoryRouter>,
    );

    expect(html).toContain('data-testid="guide-module-faq"');
    expect(html).toContain('model_error');
    expect(html).not.toMatch(/settings\.guide\.[a-z]/i);
    expect(html).not.toContain('{{');
  });
});
