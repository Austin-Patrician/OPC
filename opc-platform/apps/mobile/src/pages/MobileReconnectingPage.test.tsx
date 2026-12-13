import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { resolveConnectionBannerMode, resolveMobileGateView } from '../app/MobileApp';
import { DEFAULT_MOBILE_PREFS, type MobileLanguage } from '../styles/mobileAppearance';
import type { ConnectionPhase } from '../transport/remoteOpcBridge';
import { MobileReconnectingPage } from './MobileReconnectingPage';
import { PairingPage } from './PairingPage';

const mockRemoteState: {
  phase: ConnectionPhase;
  hostName: string | null;
  lastError: string | null;
  language: MobileLanguage;
} = {
  phase: 'reconnecting',
  hostName: 'Mac Studio',
  lastError: null,
  language: 'zh-CN',
};

vi.mock('../app/RemoteContext', () => ({
  useBuddyListening: () => false,
  useRemote: () => ({
    bridge: {
      call: vi.fn(async () => ({})),
      on: vi.fn(() => () => undefined),
      reconnectNow: vi.fn(async () => undefined),
    },
    connection: {
      phase: mockRemoteState.phase,
      host: mockRemoteState.hostName
        ? {
            hostId: 'host-1',
            hostName: mockRemoteState.hostName,
            hostSignPub: 'pub',
            tier: 'standard',
            endpoints: [],
            pairedAt: 1,
          }
        : null,
      activeEndpoint: null,
      tier: 'standard',
      rttMs: null,
      lastError: mockRemoteState.lastError,
    },
    assistantDisplayName: 'Buddy',
    prefs: {
      ...DEFAULT_MOBILE_PREFS,
      language: mockRemoteState.language,
    },
  }),
}));

describe('Mobile connection gate & dedicated Reconnecting view', () => {
  it('resolves gate views across unpaired, cold reconnect, mid-session blip, connected, and forced pairing', () => {
    expect(
      resolveMobileGateView({
        paired: false,
        phase: 'unpaired',
        forcePairing: false,
        hasConnectedOnce: false,
        disconnectGraceElapsed: false,
      }),
    ).toBe('pairing');

    expect(
      resolveMobileGateView({
        paired: true,
        phase: 'revoked',
        forcePairing: false,
        hasConnectedOnce: true,
        disconnectGraceElapsed: false,
      }),
    ).toBe('pairing');

    expect(
      resolveMobileGateView({
        paired: true,
        phase: 'reconnecting',
        forcePairing: true,
        hasConnectedOnce: false,
        disconnectGraceElapsed: false,
      }),
    ).toBe('pairing');

    for (const phase of ['unpaired', 'connecting', 'authenticating', 'reconnecting', 'offline'] as const) {
      expect(
        resolveMobileGateView({
          paired: true,
          phase,
          forcePairing: false,
          hasConnectedOnce: false,
          disconnectGraceElapsed: false,
        }),
      ).toBe('reconnecting');
    }

    expect(
      resolveMobileGateView({
        paired: true,
        phase: 'connected',
        forcePairing: false,
        hasConnectedOnce: false,
        disconnectGraceElapsed: false,
      }),
    ).toBe('app');

    // Mid-session roaming/reconnecting after having connected stays in `'app'` (uses non-blocking top pill).
    expect(
      resolveMobileGateView({
        paired: true,
        phase: 'reconnecting',
        forcePairing: false,
        hasConnectedOnce: true,
        disconnectGraceElapsed: false,
      }),
    ).toBe('app');
    expect(
      resolveMobileGateView({
        paired: true,
        phase: 'reconnecting',
        forcePairing: false,
        hasConnectedOnce: true,
        disconnectGraceElapsed: true,
      }),
    ).toBe('app');
    expect(
      resolveMobileGateView({
        paired: true,
        phase: 'connecting',
        forcePairing: false,
        hasConnectedOnce: true,
      }),
    ).toBe('app');

    // Explicit offline switches to the dedicated full-screen reconnecting view.
    expect(
      resolveMobileGateView({
        paired: true,
        phase: 'offline',
        forcePairing: false,
        hasConnectedOnce: true,
        disconnectGraceElapsed: false,
      }),
    ).toBe('reconnecting');

    // Non-blocking connection banner stays silent during brief 1.5s handovers, then surfaces cleanly.
    expect(
      resolveConnectionBannerMode({
        phase: 'connected',
        networkOffline: false,
        graceElapsed: true,
        stalled: true,
      }),
    ).toBe('hidden');
    expect(
      resolveConnectionBannerMode({
        phase: 'reconnecting',
        networkOffline: false,
        graceElapsed: false,
        stalled: false,
      }),
    ).toBe('hidden');
    expect(
      resolveConnectionBannerMode({
        phase: 'reconnecting',
        networkOffline: true,
        graceElapsed: false,
        stalled: false,
      }),
    ).toBe('offline');
    expect(
      resolveConnectionBannerMode({
        phase: 'reconnecting',
        networkOffline: false,
        graceElapsed: true,
        stalled: false,
      }),
    ).toBe('reconnecting');
    expect(
      resolveConnectionBannerMode({
        phase: 'reconnecting',
        networkOffline: false,
        graceElapsed: true,
        stalled: true,
      }),
    ).toBe('stalled');
  });

  it('renders full-screen Reconnecting stage without bottom menu bar in zh-CN and en-US', () => {
    mockRemoteState.phase = 'reconnecting';
    mockRemoteState.hostName = 'MacBook Pro';
    mockRemoteState.lastError = null;
    mockRemoteState.language = 'zh-CN';

    const zhHtml = renderToStaticMarkup(<MobileReconnectingPage onOpenPairing={() => undefined} />);
    expect(zhHtml).toContain('m-reconnect-stage');
    expect(zhHtml).not.toContain('m-bottom-nav');
    expect(zhHtml).not.toContain('m-push-drawer');
    expect(zhHtml).toContain('aria-label="前往扫码重新设置连接"');
    expect(zhHtml).toContain('>重新配对<');
    expect(zhHtml).toContain('buddy-mark');
    expect(zhHtml).toContain('aria-label="轻戳 Buddy 桌宠互动"');
    expect(zhHtml).toContain('>重连中<');
    expect(zhHtml).toContain('MacBook Pro');
    expect(zhHtml).toContain('>立即重试<');

    mockRemoteState.language = 'en-US';
    mockRemoteState.phase = 'offline';
    mockRemoteState.hostName = null;
    mockRemoteState.lastError = 'Network unreachable';

    const enHtml = renderToStaticMarkup(
      <MobileReconnectingPage
        hostNameFallback="Office iMac"
        onOpenPairing={() => undefined}
      />,
    );
    expect(enHtml).toContain('aria-label="Open QR pairing setup"');
    expect(enHtml).toContain('>Re-pair<');
    expect(enHtml).toContain('aria-label="Tap Buddy to interact"');
    expect(enHtml).toContain('>Desktop offline<');
    expect(enHtml).toContain('Office iMac');
    expect(enHtml).toContain('Network unreachable');
    expect(enHtml).toContain('>Retry Now<');
  });

  it('renders PairingPage back button when onCancel is provided and supports zh-CN / en-US', () => {
    mockRemoteState.language = 'zh-CN';
    const noBackHtml = renderToStaticMarkup(<PairingPage onPaired={() => undefined} />);
    expect(noBackHtml).not.toContain('返回重连页面');
    expect(noBackHtml).toContain('连接你的电脑 Buddy');

    const withBackZh = renderToStaticMarkup(
      <PairingPage onPaired={() => undefined} onCancel={() => undefined} />,
    );
    expect(withBackZh).toContain('aria-label="返回重连页面"');

    mockRemoteState.language = 'en-US';
    const withBackEn = renderToStaticMarkup(
      <PairingPage onPaired={() => undefined} onCancel={() => undefined} />,
    );
    expect(withBackEn).toContain('aria-label="Back to reconnecting"');
    expect(withBackEn).toContain('Pair Desktop Buddy');
  });
});
