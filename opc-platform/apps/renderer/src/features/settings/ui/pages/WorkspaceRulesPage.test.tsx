import { renderToStaticMarkup } from 'react-dom/server';
import { I18nextProvider } from 'react-i18next';
import { describe, expect, it } from 'vitest';
import i18n from '@/shared/i18n';
import { WorkspaceRuleRow, WorkspaceRulesPage } from './WorkspaceRulesPage';

describe('WorkspaceRulesPage', () => {
  it.each([
    ['zh-CN', '工作台的规矩', '还没有定过任何规矩。', '保存'],
    ['en-US', 'Workspace rules', 'No rules yet.', 'Save'],
  ] as const)(
    'renders accessible rule form and localization in %s',
    (locale, title, emptyLabel, saveLabel) => {
      const html = renderToStaticMarkup(
        <I18nextProvider i18n={i18n.cloneInstance({ lng: locale })}>
          <WorkspaceRulesPage />
        </I18nextProvider>,
      );

      expect(html).toContain(title);
      expect(html).toContain(emptyLabel);
      expect(html).toContain(saveLabel);
      expect(html).toContain('data-testid="fact-subject"');
      expect(html).toContain('data-testid="fact-object"');
      expect(html).toContain('type="submit"');
      expect(html).toContain('<form');
      expect(html).toContain('<label for=');
      expect(html).not.toMatch(/settings\.facts\.[a-z]+/i);
    },
  );

  it('renders WorkspaceRuleRow horizontally centered with a direct delete button', () => {
    const html = renderToStaticMarkup(
      <I18nextProvider i18n={i18n.cloneInstance({ lng: 'zh-CN' })}>
        <ul>
          <WorkspaceRuleRow
            fact={{
              id: 'fact-1',
              scopeType: 'global',
              scopeId: 'company-local',
              subject: 'smoke',
              predicate: 'is',
              object: '规矩写进去就能读回来',
              statement: 'smoke is 规矩写进去就能读回来',
              confidence: 1,
              validFrom: 1_700_000_000_000,
            }}
            busy={false}
            onDelete={() => undefined}
          />
        </ul>
      </I18nextProvider>,
    );

    expect(html).toContain('data-testid="fact-row"');
    expect(html).toContain('flex items-center gap-3');
    expect(html).toContain('smoke');
    expect(html).toContain('规矩写进去就能读回来');
    expect(html).toContain('data-testid="fact-delete"');
    expect(html).toContain('aria-label="删除 smoke"');
    expect(html).not.toContain('fact-archive');
  });
});
