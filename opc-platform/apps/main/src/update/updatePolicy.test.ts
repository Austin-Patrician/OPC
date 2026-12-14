import { describe, expect, it } from 'vitest';
import type { AppUpdatePreferences, AppUpdateRelease } from '@opc/shared/domain';
import {
  compareVersions,
  isDesktopReleaseTag,
  parseSha256Sums,
  resolveInstallMode,
  selectNewestStableRelease,
  selectPlatformInstallerAsset,
  shouldPromptUpdate,
} from './updatePolicy';

function makeRelease(
  version: string,
  overrides: Partial<AppUpdateRelease> = {},
): AppUpdateRelease {
  return {
    version,
    title: `Buddy v${version}`,
    notes: '',
    publishedAt: '2026-11-30T10:00:00Z',
    htmlUrl: `https://github.com/Austin-Patrician/OPC/releases/tag/v${version}`,
    prerelease: false,
    ...overrides,
  };
}

describe('compareVersions & selectNewestStableRelease', () => {
  it('orders semver versions properly and prefers stable over same prerelease', () => {
    expect(compareVersions('0.2.0', '0.1.9')).toBe(1);
    expect(compareVersions('v0.1.0', '0.1.0')).toBe(0);
    expect(compareVersions('0.2.0-beta.1', '0.2.0')).toBe(-1);
    expect(compareVersions('0.2.0-rc.1', '0.2.0-beta.5')).toBe(1);
    expect(compareVersions('0.2.0-beta.10', '0.2.0-beta.2')).toBe(1);
  });

  it('ignores pre-releases and non-desktop tags (android-v*, relay-v*, relay-latest) when selecting Desktop updates', () => {
    expect(isDesktopReleaseTag('v0.2.9')).toBe(true);
    expect(isDesktopReleaseTag('android-v0.9.0')).toBe(false);
    expect(isDesktopReleaseTag('relay-v0.9.0')).toBe(false);
    expect(isDesktopReleaseTag('relay-latest')).toBe(false);

    const releases = [
      makeRelease('0.3.0-beta.1', { prerelease: true }),
      { ...makeRelease('0.9.0'), tagName: 'android-v0.9.0' },
      { ...makeRelease('0.9.1'), tagName: 'relay-v0.9.1' },
      { ...makeRelease('relay-latest'), tagName: 'relay-latest' },
      { ...makeRelease('0.1.5'), tagName: 'v0.1.5' },
      { ...makeRelease('0.2.1'), tagName: 'v0.2.1' },
      { ...makeRelease('0.2.0'), tagName: 'v0.2.0' },
    ];
    expect(selectNewestStableRelease(releases, '0.1.0')?.version).toBe('0.2.1');
    expect(selectNewestStableRelease(releases, '0.2.1')).toBeUndefined();
  });
});

describe('selectPlatformInstallerAsset & resolveInstallMode', () => {
  const assets = [
    { name: 'Buddy-0.2.0-mac-arm64.dmg' },
    { name: 'Buddy-0.2.0-mac-x64.dmg' },
    { name: 'Buddy-0.2.0-win-x64.exe' },
    { name: 'Buddy-0.2.0-linux-x64.AppImage' },
    { name: 'Buddy-0.2.0-linux-x64.deb' },
  ];

  it('selects matching asset names across darwin, win32, and linux', () => {
    expect(
      selectPlatformInstallerAsset(assets, { version: '0.2.0', platform: 'darwin', arch: 'arm64' })
        ?.name,
    ).toBe('Buddy-0.2.0-mac-arm64.dmg');
    expect(
      selectPlatformInstallerAsset(assets, { version: '0.2.0', platform: 'win32', arch: 'x64' })
        ?.name,
    ).toBe('Buddy-0.2.0-win-x64.exe');
    expect(
      selectPlatformInstallerAsset(assets, {
        version: '0.2.0',
        platform: 'linux',
        arch: 'x64',
        appImagePath: '/tmp/Buddy.AppImage',
      })?.name,
    ).toBe('Buddy-0.2.0-linux-x64.AppImage');
  });

  it('resolves install mode cleanly per OS and packaging state', () => {
    expect(resolveInstallMode('darwin', undefined, true)).toBe('manual-dmg');
    expect(resolveInstallMode('darwin', undefined, false)).toBe('manual-dmg');
    expect(resolveInstallMode('win32', undefined, true)).toBe('auto');
    expect(resolveInstallMode('win32', undefined, false)).toBe('installer');
    expect(resolveInstallMode('linux', '/home/u/Buddy.AppImage', true)).toBe('auto');
    expect(resolveInstallMode('linux', '/home/u/Buddy.AppImage', false)).toBe('installer');
    expect(resolveInstallMode('linux', undefined, true)).toBe('release-page');
  });
});

describe('parseSha256Sums & shouldPromptUpdate', () => {
  it('parses standard GNU sha256sum lines including binary asterisk prefix', () => {
    const hash = 'a'.repeat(64);
    const sums = `${hash}  Buddy-0.2.0-win-x64.exe\n${'b'.repeat(64)} *Buddy-0.2.0-mac-arm64.dmg\n`;
    expect(parseSha256Sums(sums, 'Buddy-0.2.0-win-x64.exe')).toBe(hash);
    expect(parseSha256Sums(sums, 'Buddy-0.2.0-mac-arm64.dmg')).toBe('b'.repeat(64));
    expect(parseSha256Sums(sums, 'missing.zip')).toBeUndefined();
  });

  it('respects skippedVersion and remindAfter while allowing manual prompts', () => {
    const basePrefs: AppUpdatePreferences = {
      autoCheck: true,
      skippedVersion: '0.2.0',
      remindAfter: null,
    };
    expect(shouldPromptUpdate({ availableVersion: '0.2.0', prefs: basePrefs, now: 1_000 })).toBe(
      false,
    );
    expect(shouldPromptUpdate({ availableVersion: '0.3.0', prefs: basePrefs, now: 1_000 })).toBe(
      true,
    );

    const snoozedPrefs: AppUpdatePreferences = {
      autoCheck: true,
      skippedVersion: null,
      remindAfter: 10_000,
    };
    expect(
      shouldPromptUpdate({ availableVersion: '0.2.0', prefs: snoozedPrefs, now: 5_000 }),
    ).toBe(false);
    expect(
      shouldPromptUpdate({ availableVersion: '0.2.0', prefs: snoozedPrefs, now: 10_000 }),
    ).toBe(true);
    expect(
      shouldPromptUpdate({
        availableVersion: '0.2.0',
        prefs: basePrefs,
        now: 1_000,
        manual: true,
      }),
    ).toBe(true);
  });
});
