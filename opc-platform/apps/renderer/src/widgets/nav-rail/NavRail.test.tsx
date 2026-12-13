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

  it('renders the Mobile Remote shortcut above Settings and highlights only Mobile Remote on /settings?page=remote', () => {
    const zh = i18n.cloneInstance({ lng: 'zh-CN' });
    const html = renderToStaticMarkup(
      <I18nextProvider i18n={zh}>
        <MemoryRouter initialEntries={['/settings?page=remote']}>
          <NavRail />
        </MemoryRouter>
      </I18nextProvider>,
    );
    const remoteIdx = html.indexOf('aria-label="手机远程连接"');
    const settingsIdx = html.indexOf('aria-label="设置"');
    expect(remoteIdx).toBeGreaterThan(-1);
    expect(settingsIdx).toBeGreaterThan(remoteIdx);
    // Only the Mobile Remote button should be active on /settings?page=remote, not the generic Settings gear.
    expect(html).toContain('aria-label="手机远程连接" aria-current="page"');
    expect(html).not.toContain('aria-label="设置" aria-current="page"');

    const en = i18n.cloneInstance({ lng: 'en-US' });
    const enHtml = renderToStaticMarkup(
      <I18nextProvider i18n={en}>
        <MemoryRouter initialEntries={['/settings']}>
          <NavRail />
        </MemoryRouter>
      </I18nextProvider>,
    );
    expect(enHtml).toContain('aria-label="Mobile Remote"');
    expect(enHtml).not.toContain('aria-label="Mobile Remote" aria-current="page"');
    expect(enHtml).toContain('aria-label="Settings" aria-current="page"');
  });
});
