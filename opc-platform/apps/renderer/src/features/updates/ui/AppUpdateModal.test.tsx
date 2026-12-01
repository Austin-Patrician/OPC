import { renderToStaticMarkup } from 'react-dom/server';
import { I18nextProvider } from 'react-i18next';
import { describe, expect, it, vi } from 'vitest';
import type { AppUpdateSnapshot } from '@opc/shared/domain';
import i18n from '@/shared/i18n';
import { AppUpdateModal } from './AppUpdateModal';

vi.mock('@/features/onboarding/model/onboardingStore', () => ({
  useOnboardingOpen: () => false,
}));

vi.mock('../model/useAppUpdates', () => {
  const snapshot: AppUpdateSnapshot = {
    state: 'downloading',
    currentVersion: '0.1.2',
    availableVersion: '0.1.3',
    progress: 42,
    installMode: 'installer',
    autoCheck: true,
    skippedVersion: null,
    remindAfter: null,
    promptVisible: true,
  };

  return {
    useAppUpdates: (select: (state: { snapshot: AppUpdateSnapshot }) => unknown) => select({ snapshot }),
  };
});

describe('AppUpdateModal download status', () => {
  it.each([
    ['zh-CN', '正在下载 v0.1.3 安装包'],
    ['en-US', 'Downloading Buddy v0.1.3'],
  ])('shows the target version and download progress in %s', (locale, status) => {
    const html = renderToStaticMarkup(
      <I18nextProvider i18n={i18n.cloneInstance({ lng: locale })}>
        <AppUpdateModal />
      </I18nextProvider>,
    );

    expect(html).toContain(status);
    expect(html).toContain('42%');
    expect(html).not.toContain('{{version}}');
  });
});
