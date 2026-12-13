import { describe, expect, it, vi } from 'vitest';
import {
  checkMobileUpdate,
  compareMobileSemver,
  resolveMobileUpdateDownloadUrl,
} from './mobileUpdates';

describe('mobileUpdates', () => {
  it('compares stable and prerelease SemVer cleanly', () => {
    expect(compareMobileSemver('0.2.0', '0.1.0')).toBeGreaterThan(0);
    expect(compareMobileSemver('0.2.0', '0.2.0-rc.1')).toBeGreaterThan(0);
    expect(compareMobileSemver('0.2.0-rc.2', '0.2.0-rc.1')).toBeGreaterThan(0);
    expect(compareMobileSemver('v1.0.0', '1.0.0')).toBe(0);
    expect(compareMobileSemver('0.1.0', '0.2.0')).toBeLessThan(0);
  });

  it('queries paired desktop first and prefers desktop LAN download when on Wi-Fi', async () => {
    const bridge = {
      getState: () => ({
        phase: 'connected' as const,
        host: null,
        activeEndpoint: {
          endpoint: { kind: 'lan' as const, url: 'http://192.168.1.5:18790' },
          httpBaseUrl: 'http://192.168.1.5:18790',
          wsUrl: 'ws://192.168.1.5:18790/ws',
          latencyMs: 3,
        },
        tier: 'standard' as const,
        rttMs: 3,
        lastError: null,
        reconnectAttempt: 0,
      }),
      call: vi.fn(async (method: string) => {
        if (method === 'app.getMobileRelease') {
          return {
            available: true,
            version: '0.3.0',
            githubDownloadUrl: 'https://github.com/Austin-Patrician/OPC/releases/download/v0.3.0/Buddy-0.3.0-android.apk',
          };
        }
        if (method === 'app.prepareMobileUpdate') {
          return {
            available: true,
            version: '0.3.0',
            lanDownloadUrl: 'http://192.168.1.5:18790/api/download/android-apk?token=abc',
          };
        }
        throw new Error(`unexpected ${method}`);
      }),
    };

    const checked = await checkMobileUpdate(bridge as never, '0.1.0', true);
    expect(checked.source).toBe('desktop');
    expect(checked.hasUpdate).toBe(true);
    expect(checked.latestVersion).toBe('0.3.0');

    const resolved = await resolveMobileUpdateDownloadUrl(bridge as never, checked);
    expect(resolved).toEqual({
      url: 'http://192.168.1.5:18790/api/download/android-apk?token=abc',
      viaLan: true,
    });
  });
});
