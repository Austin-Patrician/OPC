import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import { DEFAULT_MOBILE_PREFS, type MobileTabId } from '../styles/mobileAppearance';
import { MobileShell, shouldShowBottomDock } from './MobileShell';

const remoteState = {
  keyboardOpen: false,
  navMode: 'dock' as 'dock' | 'drawer',
  phase: 'connected' as 'connected' | 'offline',
  tabOrder: [...DEFAULT_MOBILE_PREFS.tabOrder] as MobileTabId[],
  hasUpdate: false,
};

vi.mock('./RemoteContext', () => ({
  useBuddyListening: () => false,
  useRemote: () => ({
    bridge: {
      call: vi.fn(),
      on: vi.fn(() => () => undefined),
      reconnectNow: vi.fn(),
    },
    connection: { phase: remoteState.phase, tier: 'standard', activeEndpoint: undefined },
    chatSnapshot: null,
    assistantDisplayName: 'Buddy',
    tasks: [],
    progress: null,
    prefs: {
      ...DEFAULT_MOBILE_PREFS,
      navMode: remoteState.navMode,
      tabOrder: remoteState.tabOrder,
    },
    keyboardOpen: remoteState.keyboardOpen,
    mobileUpdate: remoteState.hasUpdate
      ? {
          appVersion: '0.2.8',
          checking: false,
          result: {
            currentVersion: '0.2.8',
            latestVersion: '0.2.9',
            hasUpdate: true,
            available: true,
            source: 'desktop' as const,
          },
          phase: 'idle' as const,
          percent: null,
          receivedBytes: 0,
          totalBytes: 0,
          notice: null,
          viaLan: false,
          fallbackUrl: null,
          pendingFilePath: null,
          dismissedVersion: null,
        }
      : undefined,
    updatePrefs: vi.fn(),
    refreshTasks: vi.fn(),
  }),
}));

describe('MobileShell Meta Muse open 5-tab bar, header & push-reveal drawer', () => {
  it('computes bottom bar visibility across routes, drawer mode, and open soft keyboard', () => {
    expect(shouldShowBottomDock({ pathname: '/chat', navMode: 'dock', keyboardOpen: false })).toBe(true);
    expect(shouldShowBottomDock({ pathname: '/ideas', navMode: 'dock', keyboardOpen: false })).toBe(true);
    expect(shouldShowBottomDock({ pathname: '/schedules', navMode: 'dock', keyboardOpen: false })).toBe(true);
    expect(shouldShowBottomDock({ pathname: '/library', navMode: 'dock', keyboardOpen: false })).toBe(true);
    expect(shouldShowBottomDock({ pathname: '/host', navMode: 'dock', keyboardOpen: false })).toBe(true);
    expect(shouldShowBottomDock({ pathname: '/settings', navMode: 'dock', keyboardOpen: false })).toBe(false);
    expect(shouldShowBottomDock({ pathname: '/settings/appearance', navMode: 'dock', keyboardOpen: false })).toBe(false);
    expect(shouldShowBottomDock({ pathname: '/chat', navMode: 'dock', keyboardOpen: true })).toBe(false);
    expect(shouldShowBottomDock({ pathname: '/chat', navMode: 'drawer', keyboardOpen: false })).toBe(false);
  });

  it('renders open 5-icon bottom bar, push-reveal drawer, and chat new-chat pill', () => {
    remoteState.keyboardOpen = false;
    remoteState.navMode = 'dock';
    remoteState.phase = 'connected';
    remoteState.tabOrder = [...DEFAULT_MOBILE_PREFS.tabOrder];

    const html = renderToStaticMarkup(
      <MemoryRouter initialEntries={['/chat']}>
        <Routes>
          <Route element={<MobileShell />}>
            <Route path="/chat" element={<div>chat-body</div>} />
          </Route>
        </Routes>
      </MemoryRouter>,
    );
    expect(html).toContain('m-push-stage');
    expect(html).toContain('m-bottom-nav');
    expect(html).not.toContain('m-floating-dock');
    expect(html).toContain('aria-label="底部菜单栏"');
    expect(html).toContain('aria-label="对话"');
    expect(html).toContain('aria-label="灵感"');
    expect(html).toContain('aria-label="计划"');
    expect(html).toContain('aria-label="产出库"');
    expect(html).toContain('aria-label="主机"');
    expect(html).toContain('m-float-pill');
    expect(html).toContain('>新对话<');
    expect(html).toContain('标签页');
    expect(html).not.toContain('>排序<');
    expect(html).not.toContain('>Reorder<');
    expect(html).not.toContain('近期产出');
    expect(html).not.toContain('RECENT FILES');
    expect(html).toContain('aria-label="打开设置"');
    expect(html).toContain('aria-label="搜索"');
    expect(html).toContain('aria-label="开启新对话"');
  });

  it('respects custom tabOrder in both bottom bar and navigation drawer', () => {
    remoteState.keyboardOpen = false;
    remoteState.navMode = 'dock';
    remoteState.tabOrder = ['host', 'library', 'chat', 'ideas', 'schedules'];

    const html = renderToStaticMarkup(
      <MemoryRouter initialEntries={['/chat']}>
        <Routes>
          <Route element={<MobileShell />}>
            <Route path="/chat" element={<div>chat-body</div>} />
          </Route>
        </Routes>
      </MemoryRouter>,
    );

    const hostIdx = html.indexOf('aria-label="主机"');
    const libIdx = html.indexOf('aria-label="产出库"');
    const chatIdx = html.indexOf('aria-label="对话"');
    expect(hostIdx).toBeGreaterThan(-1);
    expect(libIdx).toBeGreaterThan(hostIdx);
    expect(chatIdx).toBeGreaterThan(libIdx);
    remoteState.tabOrder = [...DEFAULT_MOBILE_PREFS.tabOrder];
  });

  it('hides bottom bar immediately when soft keyboard opens', () => {
    remoteState.keyboardOpen = true;
    remoteState.navMode = 'dock';

    const html = renderToStaticMarkup(
      <MemoryRouter initialEntries={['/chat']}>
        <Routes>
          <Route element={<MobileShell />}>
            <Route path="/chat" element={<div>chat-body</div>} />
          </Route>
        </Routes>
      </MemoryRouter>,
    );
    expect(html).not.toContain('m-bottom-nav');
    remoteState.keyboardOpen = false;
  });

  it('shows a subtle settings badge in drawer when an Android update is available', () => {
    remoteState.keyboardOpen = false;
    remoteState.hasUpdate = true;
    const html = renderToStaticMarkup(
      <MemoryRouter initialEntries={['/chat']}>
        <Routes>
          <Route element={<MobileShell />}>
            <Route path="/chat" element={<div>chat-body</div>} />
          </Route>
        </Routes>
      </MemoryRouter>,
    );
    expect(html).toContain('aria-label="打开设置（有可用更新）"');
    remoteState.hasUpdate = false;
  });
});
