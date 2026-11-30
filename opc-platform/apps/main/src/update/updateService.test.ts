import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('electron', () => ({
  app: {
    getVersion: () => '0.1.0',
    getPath: () => '',
    isPackaged: false,
    quit: vi.fn(),
  },
  shell: {
    openExternal: vi.fn(),
    openPath: vi.fn(),
    showItemInFolder: vi.fn(),
  },
}));
import type { AppUpdatePreferences, AppUpdatePreferencesPatch, AppUpdateSnapshot } from '@opc/shared/domain';
import { ReleaseClient } from './releaseClient';
import { DEFAULT_APP_UPDATE_PREFERENCES, type UpdatePrefsStore } from './updatePrefsStore';
import { AppUpdateService } from './updateService';

const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(path.join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function createMemoryPrefsStore(): UpdatePrefsStore {
  let prefs: AppUpdatePreferences = { ...DEFAULT_APP_UPDATE_PREFERENCES };
  return {
    get: () => ({ ...prefs }),
    update: (patch: AppUpdatePreferencesPatch) => {
      prefs = { ...prefs, ...patch };
      return { ...prefs };
    },
    skipVersion: (version: string) => {
      prefs = { ...prefs, skippedVersion: version.replace(/^v/i, ''), remindAfter: null };
      return { ...prefs };
    },
    remindLater: (now: number, durationMs = 24 * 60 * 60 * 1_000) => {
      prefs = { ...prefs, remindAfter: now + durationMs };
      return { ...prefs };
    },
  } as unknown as UpdatePrefsStore;
}

function bytesResponse(content: string | Buffer, status = 200, headers: Record<string, string> = {}) {
  const buffer = typeof content === 'string' ? Buffer.from(content, 'utf8') : content;
  return new Response(new Uint8Array(buffer), {
    status,
    headers: {
      'content-length': String(buffer.byteLength),
      ...headers,
    },
  });
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

describe('AppUpdateService', () => {
  it('checks releases, enforces skip/snooze persistence, downloads with sha256 verification, and launches win32 installer', async () => {
    const root = makeTempDir('buddy-updater-');
    const userData = path.join(root, 'userData');
    const downloadsDir = path.join(root, 'downloads');
    mkdirSync(userData, { recursive: true });

    const installerPayload = Buffer.from('nsis-buddy-setup-binary');
    const installerHash = createHash('sha256').update(installerPayload).digest('hex');

    let releaseVersion = '0.2.0';
    let serveTampered = false;

    const fakeNetwork = {
      fetch: vi.fn(async (input: string | URL | Request) => {
        const url = String(input);
        if (url.includes('api.github.com')) {
          return bytesResponse(
            JSON.stringify([
              {
                tag_name: `v${releaseVersion}`,
                name: `Buddy ${releaseVersion}`,
                body: 'Fix & polish',
                published_at: '2026-11-30T10:00:00Z',
                html_url: `https://github.com/Austin-Patrician/OPC/releases/tag/v${releaseVersion}`,
                draft: false,
                prerelease: false,
                assets: [
                  {
                    name: `Buddy-${releaseVersion}-win-x64.exe`,
                    size: installerPayload.byteLength,
                    browser_download_url: `https://downloads.example/${releaseVersion}/setup.exe`,
                  },
                  {
                    name: 'SHA256SUMS.txt',
                    size: 128,
                    browser_download_url: `https://downloads.example/${releaseVersion}/SHA256SUMS.txt`,
                  },
                ],
              },
            ]),
            200,
            { 'content-type': 'application/json' },
          );
        }
        if (url.endsWith('SHA256SUMS.txt')) {
          return bytesResponse(`${installerHash}  Buddy-${releaseVersion}-win-x64.exe\n`);
        }
        if (url.endsWith('setup.exe')) {
          return bytesResponse(serveTampered ? 'corrupted-payload' : installerPayload);
        }
        return bytesResponse('not found', 404);
      }),
    };

    let nowMs = 1_000_000;
    const prompts: AppUpdateSnapshot[] = [];
    const openPath = vi.fn(async () => '');
    const requestQuit = vi.fn();

    const service = new AppUpdateService({
      currentVersion: '0.1.0',
      platform: 'win32',
      arch: 'x64',
      downloadsDir,
      packaged: true,
      prefsStore: createMemoryPrefsStore(),
      releaseClient: new ReleaseClient({
        userDataPath: userData,
        network: fakeNetwork,
        now: () => nowMs,
      }),
      now: () => nowMs,
      openPath,
      requestQuit,
      onUpdatePrompt: (snap) => prompts.push(snap),
    });

    // Initial background check discovers v0.2.0 and notifies once.
    const first = await service.check({ manual: false });
    expect(first.state).toBe('available');
    expect(first.availableVersion).toBe('0.2.0');
    expect(first.promptVisible).toBe(true);
    expect(prompts).toHaveLength(1);

    // Skipping v0.2.0 hides prompt and blocks re-prompting for v0.2.0.
    const skipped = service.skipVersion('0.2.0');
    expect(skipped.skippedVersion).toBe('0.2.0');
    expect(skipped.promptVisible).toBe(false);

    nowMs += 20 * 60 * 1_000; // past release cache TTL
    const recheckedSkipped = await service.check({ manual: false });
    expect(recheckedSkipped.promptVisible).toBe(false);
    expect(prompts).toHaveLength(1);

    // A newer release (v0.3.0) overrides skipped v0.2.0 cleanly.
    releaseVersion = '0.3.0';
    nowMs += 20 * 60 * 1_000;
    const newer = await service.check({ manual: false });
    expect(newer.availableVersion).toBe('0.3.0');
    expect(newer.promptVisible).toBe(true);
    expect(prompts).toHaveLength(2);

    // Clicking "Later" snoozes for 24h, then resumes after 24h.
    const snoozed = service.remindLater(24);
    expect(snoozed.promptVisible).toBe(false);
    nowMs += 2 * 60 * 60 * 1_000;
    expect((await service.check({ manual: false })).promptVisible).toBe(false);
    nowMs += 23 * 60 * 60 * 1_000;
    expect((await service.check({ manual: false })).promptVisible).toBe(true);

    // Corrupt checksum aborts download cleanly without leaving broken installer.
    serveTampered = true;
    const failedDownload = await service.download();
    expect(failedDownload.state).toBe('error');
    expect(failedDownload.error).toContain('SHA-256');
    expect(existsSync(path.join(downloadsDir, 'Buddy-0.3.0-win-x64.exe'))).toBe(false);

    // Valid download completes and verifies SHA-256, then installs & requests quit on Windows.
    serveTampered = false;
    const downloaded = await service.download();
    expect(downloaded.state).toBe('ready');
    expect(downloaded.progress).toBe(100);
    const savedExe = path.join(downloadsDir, 'Buddy-0.3.0-win-x64.exe');
    expect(existsSync(savedExe)).toBe(true);
    expect(readFileSync(savedExe)).toEqual(installerPayload);

    const installed = await service.install();
    expect(installed).toEqual({ ok: true });
    expect(openPath).toHaveBeenCalledWith(savedExe);
    expect(requestQuit).toHaveBeenCalledTimes(1);

    service.dispose();
  });
});
