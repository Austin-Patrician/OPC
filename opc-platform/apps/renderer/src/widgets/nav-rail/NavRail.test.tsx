import { renderToStaticMarkup } from 'react-dom/server';
import { I18nextProvider } from 'react-i18next';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import i18n from '@/shared/i18n';
import { NavRail } from './NavRail';

describe('Desktop NavRail library integration', () => {
  it('renders the Library nav item alongside Chat and Schedules and marks it active on /library', () => {
    const zh = i18n.cloneInstance({ lng: 'zh-CN' });
    const zhHtml = renderToStaticMarkup(
      <I18nextProvider i18n={zh}>
        <MemoryRouter initialEntries={['/library']}>
          <NavRail />
        </MemoryRouter>
      </I18nextProvider>,
    );
    expect(zhHtml).toContain('aria-label="对话"');
    expect(zhHtml).toContain('aria-label="定时计划"');
    expect(zhHtml).toContain('aria-label="产出库"');
    expect(zhHtml).toContain('aria-current="page"');

    const en = i18n.cloneInstance({ lng: 'en-US' });
    const enHtml = renderToStaticMarkup(
      <I18nextProvider i18n={en}>
        <MemoryRouter initialEntries={['/library']}>
          <NavRail />
        </MemoryRouter>
      </I18nextProvider>,
    );
    expect(enHtml).toContain('aria-label="Library"');
    expect(enHtml).toContain('aria-current="page"');
  });
});
