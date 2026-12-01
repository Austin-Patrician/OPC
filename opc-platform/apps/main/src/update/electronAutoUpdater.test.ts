import { describe, expect, it } from 'vitest';
import {
  normalizeUpdaterReleaseNotes,
  supportsElectronAutoUpdater,
} from './electronAutoUpdater';

describe('supportsElectronAutoUpdater', () => {
  it('enables electron-updater only for packaged Windows and Linux AppImage builds', () => {
    expect(supportsElectronAutoUpdater({ platform: 'win32', packaged: true })).toBe(true);
    expect(
      supportsElectronAutoUpdater({
        platform: 'linux',
        appImagePath: '/opt/Buddy-0.1.0-linux-x64.AppImage',
        packaged: true,
      }),
    ).toBe(true);

    // macOS stays manual DMG to avoid ad-hoc TCC permission resets.
    expect(supportsElectronAutoUpdater({ platform: 'darwin', packaged: true })).toBe(false);
    // Non-AppImage Linux (.deb/.rpm) defers to release page.
    expect(supportsElectronAutoUpdater({ platform: 'linux', packaged: true })).toBe(false);
    // Unpackaged dev builds do not run native auto-updates.
    expect(supportsElectronAutoUpdater({ platform: 'win32', packaged: false })).toBe(false);
    expect(
      supportsElectronAutoUpdater({
        platform: 'linux',
        appImagePath: '/tmp/Buddy.AppImage',
        packaged: false,
      }),
    ).toBe(false);
  });
});

describe('normalizeUpdaterReleaseNotes', () => {
  it('keeps plain markdown intact and converts GitHub Atom HTML into clean text', () => {
    expect(normalizeUpdaterReleaseNotes('## Highlights\n- Faster startup')).toBe(
      '## Highlights\n- Faster startup',
    );
    expect(
      normalizeUpdaterReleaseNotes(
        '<p>Bug fixes &amp; polish</p><ul><li>In-place updates</li><li>Less &lt;noise&gt;</li></ul>',
      ),
    ).toBe('Bug fixes & polish\n- In-place updates\n- Less <noise>');
    expect(
      normalizeUpdaterReleaseNotes([
        { version: '0.2.0', note: '<p>New feature</p>' },
        { version: '0.1.9', note: null },
      ]),
    ).toBe('### v0.2.0\nNew feature');
    expect(normalizeUpdaterReleaseNotes('')).toBeUndefined();
    expect(normalizeUpdaterReleaseNotes(null)).toBeUndefined();
  });
});
