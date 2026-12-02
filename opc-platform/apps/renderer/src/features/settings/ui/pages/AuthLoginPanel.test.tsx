import { renderToStaticMarkup } from 'react-dom/server';
import { I18nextProvider } from 'react-i18next';
import { describe, expect, it } from 'vitest';
import i18n from '@/shared/i18n';
import { AuthLoginPanel } from './AuthLoginPanel';

describe('AuthLoginPanel', () => {
  it.each([
    ['zh-CN', '登录与凭证', 'OAuth 登录'],
    ['en-US', 'Sign-in &amp; credentials', 'Sign in with OAuth'],
  ] as const)('renders OAuth sign-in panel cleanly with zero missing i18n keys in %s', (locale, title, oauthLabel) => {
    const html = renderToStaticMarkup(
      <I18nextProvider i18n={i18n.cloneInstance({ lng: locale })}>
        <AuthLoginPanel providerId="openai" />
      </I18nextProvider>,
    );

    expect(html).toContain(title);
    expect(html).toContain(oauthLabel);
    expect(html).not.toMatch(/settings\.auth\.[a-z]/i);
  });
});
