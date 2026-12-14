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
import type {
  AppUpdatePreferences,
  AppUpdatePreferencesPatch,
  AppUpdateSnapshot,
} from '@opc/shared/domain';
import type {
  NativeAutoUpdater,
  NativeDownloadProgress,
  NativeUpdateInfo,
} from './electronAutoUpdater';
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

function bytesResponse(
  content: string | Buffer,
  status = 200,
  headers: Record<string, string> = {},
) {
  const buffer = typeof content === 'string' ? Buffer.from(content, 'utf8') : content;
  return new Response(new Uint8Array(buffer), {
    status,
    headers: {
      'content-length': String(buffer.byteLength),
      ...headers,
    },
  });
}

function createFakeNativeUpdater() {
  const progressListeners = new Set<(p: NativeDownloadProgress) => void>();
  const downloadedListeners = new Set<(info: NativeUpdateInfo) => void>();
  const errorListeners = new Set<(error: Error) => void>();

  const checkForUpdates = vi.fn<NativeAutoUpdater['checkForUpdates']>();
  const downloadUpdate = vi.fn<NativeAutoUpdater['downloadUpdate']>();
  const quitAndInstall = vi.fn<NativeAutoUpdater['quitAndInstall']>();
  const dispose = vi.fn<NativeAutoUpdater['dispose']>();

  const updater: NativeAutoUpdater = {
    checkForUpdates,
    downloadUpdate,
    quitAndInstall,
    onProgress: (listener) => {
      progressListeners.add(listener);
      return () => progressListeners.delete(listener);
    },
    onDownloaded: (listener) => {
      downloadedListeners.add(listener);
      return () => downloadedListeners.delete(listener);
    },
    onError: (listener) => {
      errorListeners.add(listener);
      return () => errorListeners.delete(listener);
    },
    dispose,
  };

  return {
    updater,
    checkForUpdates,
    downloadUpdate,
    quitAndInstall,
    dispose,
    emitProgress: (percent: number) => {
      for (const listener of progressListeners) listener({ percent });
    },
    emitDownloaded: (info: NativeUpdateInfo) => {
      for (const listener of downloadedListeners) listener(info);
    },
    emitError: (error: Error) => {
      for (const listener of errorListeners) listener(error);
    },
  };
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

describe('AppUpdateService', () => {
  it('uses electron-updater for silent in-place updates on Windows/Linux AppImage and disposes tray before quitAndInstall', async () => {
    const root = makeTempDir('buddy-auto-updater-');
    const userData = path.join(root, 'userData');
    mkdirSync(userData, { recursive: true });

    const native = createFakeNativeUpdater();
    let apiShouldFail = false;

    const fakeNetwork = {
      fetch: vi.fn(async () => {
        if (apiShouldFail) {
          return bytesResponse('rate limited', 403);
        }
        return bytesResponse(
          JSON.stringify([
            {
              tag_name: 'v0.2.0',
              name: 'Buddy 0.2.0',
              body: '## What is new\n- Seamless in-place update',
              published_at: '2026-12-01T08:00:00Z',
              html_url: 'https://github.com/Austin-Patrician/OPC/releases/tag/v0.2.0',
              draft: false,
              prerelease: false,
              assets: [],
            },
          ]),
          200,
          { 'content-type': 'application/json' },
        );
      }),
    };

    const callOrder: string[] = [];
    const onBeforeQuitForInstall = vi.fn(() => callOrder.push('before-quit'));
    native.quitAndInstall.mockImplementation(() => callOrder.push('quit-and-install'));

    let nowMs = 5_000_000;
    const prompts: AppUpdateSnapshot[] = [];
    const service = new AppUpdateService({
      currentVersion: '0.1.0',
      platform: 'win32',
      arch: 'x64',
      packaged: true,
      prefsStore: createMemoryPrefsStore(),
      releaseClient: new ReleaseClient({
        userDataPath: userData,
        network: fakeNetwork,
        now: () => nowMs,
      }),
      nativeUpdater: native.updater,
      now: () => nowMs,
      onBeforeQuitForInstall,
      onUpdatePrompt: (snap) => prompts.push(snap),
    });

    expect(service.getSnapshot().installMode).toBe('auto');

    // No published releases error maps gracefully to up-to-date.
    const noReleaseErr = Object.assign(new Error('No published versions on GitHub'), {
      code: 'ERR_UPDATER_NO_PUBLISHED_VERSIONS',
    });
    native.checkForUpdates.mockRejectedValueOnce(noReleaseErr);
    expect((await service.check({ manual: false })).state).toBe('up-to-date');

    // Check discovers v0.2.0 via electron-updater and enriches Markdown notes via ReleaseClient.
    native.checkForUpdates.mockResolvedValue({
      isUpdateAvailable: true,
      updateInfo: {
        version: '0.2.0',
        releaseName: 'Buddy 0.2.0',
        releaseNotes: '<p>HTML fallback notes</p>',
        releaseDate: '2026-12-01T08:00:00Z',
        files: [{ url: 'Buddy-0.2.0-win-x64.exe', size: 120_000_000 }],
      },
    });
    const found = await service.check({ manual: false });
    expect(found.state).toBe('available');
    expect(found.installMode).toBe('auto');
    expect(found.availableVersion).toBe('0.2.0');
    expect(found.releaseNotes).toBe('## What is new\n- Seamless in-place update');
    expect(found.assetName).toBe('Buddy-0.2.0-win-x64.exe');
    expect(found.promptVisible).toBe(true);
    expect(prompts).toHaveLength(1);

    // Download streams progress through electron-updater and transitions to ready.
    const seenProgress: number[] = [];
    const unsubscribe = service.subscribe((snap) => {
      if (snap.state === 'downloading' && typeof snap.progress === 'number') {
        seenProgress.push(snap.progress);
      }
    });
    native.downloadUpdate.mockImplementationOnce(async () => {
      native.emitProgress(35.4);
      native.emitProgress(82.9);
      native.emitDownloaded({ version: '0.2.0' });
      return ['C:/Users/demo/AppData/Local/buddy-updater/pending/Buddy-0.2.0-win-x64.exe'];
    });
    const readySnap = await service.download();
    unsubscribe();
    expect(seenProgress).toContain(35);
    expect(seenProgress).toContain(83);
    expect(readySnap.state).toBe('ready');
    expect(readySnap.progress).toBe(100);

    // Re-checking while the same version is already downloaded preserves ready state even if REST API fails.
    apiShouldFail = true;
    nowMs += 20 * 60 * 1_000;
    const rechecked = await service.check({ manual: true });
    expect(rechecked.state).toBe('ready');
    expect(rechecked.releaseNotes).toBe('HTML fallback notes');

    // Installing tears down tray close interception before invoking silent in-place quitAndInstall(true, true).
    const installRes = await service.install();
    expect(installRes).toEqual({ ok: true });
    expect(callOrder).toEqual(['before-quit', 'quit-and-install']);
    expect(native.quitAndInstall).toHaveBeenCalledWith(true, true);

    // Async post-install spawn errors are surfaced in snapshot state.
    native.emitError(new Error('EACCES: installer elevation cancelled'));
    expect(service.getSnapshot().state).toBe('error');
    expect(service.getSnapshot().error).toContain('EACCES');

    service.dispose();
    expect(native.dispose).toHaveBeenCalledTimes(1);
  });

  it('keeps macOS on manual DMG download flow without touching electron-updater or auto-quitting', async () => {
    const root = makeTempDir('buddy-mac-updater-');
    const userData = path.join(root, 'userData');
    const downloadsDir = path.join(root, 'downloads');
    mkdirSync(userData, { recursive: true });

    const dmgPayload = Buffer.from('fake-dmg-image');
    const dmgHash = createHash('sha256').update(dmgPayload).digest('hex');

    const fakeNetwork = {
      fetch: vi.fn(async (input: string | URL | Request) => {
        const url = String(input);
        if (url.includes('api.github.com')) {
          return bytesResponse(
            JSON.stringify([
              {
                tag_name: 'v0.2.0',
                name: 'Buddy 0.2.0',
                body: 'macOS release',
                published_at: '2026-12-01T08:00:00Z',
                html_url: 'https://github.com/Austin-Patrician/OPC/releases/tag/v0.2.0',
                draft: false,
                prerelease: false,
                assets: [
                  {
                    name: 'Buddy-0.2.0-mac-arm64.dmg',
                    size: dmgPayload.byteLength,
                    browser_download_url: 'https://downloads.example/0.2.0/Buddy.dmg',
                  },
                  {
                    name: 'SHA256SUMS.txt',
                    size: 128,
                    browser_download_url: 'https://downloads.example/0.2.0/SHA256SUMS.txt',
                  },
                ],
              },
            ]),
            200,
            { 'content-type': 'application/json' },
          );
        }
        if (url.endsWith('SHA256SUMS.txt')) {
          return bytesResponse(`${dmgHash}  Buddy-0.2.0-mac-arm64.dmg\n`);
        }
        if (url.endsWith('Buddy.dmg')) {
          return bytesResponse(dmgPayload);
        }
        return bytesResponse('not found', 404);
      }),
    };

    const openPath = vi.fn(async () => '');
    const requestQuit = vi.fn();

    const service = new AppUpdateService({
      currentVersion: '0.1.0',
      platform: 'darwin',
      arch: 'arm64',
      downloadsDir,
      packaged: true,
      prefsStore: createMemoryPrefsStore(),
      releaseClient: new ReleaseClient({ userDataPath: userData, network: fakeNetwork }),
      openPath,
      requestQuit,
    });

    expect(service.getSnapshot().installMode).toBe('manual-dmg');
    expect((await service.check({ manual: true })).state).toBe('available');
    const downloaded = await service.download();
    expect(downloaded.state).toBe('ready');
    const savedDmg = path.join(downloadsDir, 'Buddy-0.2.0-mac-arm64.dmg');
    expect(existsSync(savedDmg)).toBe(true);

    expect(await service.install()).toEqual({ ok: true });
    expect(openPath).toHaveBeenCalledWith(savedDmg);
    expect(requestQuit).not.toHaveBeenCalled();

    service.dispose();
  });

  it('checks releases, enforces skip/snooze persistence, downloads with sha256 verification, and launches win32 fallback installer when nativeUpdater is disabled', async () => {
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
                tag_name: 'android-v0.9.9',
                name: 'Buddy Android 0.9.9',
                body: 'Android only',
                published_at: '2026-12-01T10:00:00Z',
                html_url: 'https://github.com/Austin-Patrician/OPC/releases/tag/android-v0.9.9',
                draft: false,
                prerelease: false,
                assets: [
                  {
                    name: 'Buddy-0.9.9-android.apk',
                    size: 20_000_000,
                    browser_download_url: 'https://downloads.example/0.9.9/Buddy-0.9.9-android.apk',
                  },
                ],
              },
              {
                tag_name: 'relay-latest',
                name: 'Buddy Relay Latest (0.9.9)',
                body: 'Rolling relay pointer',
                published_at: '2026-12-01T10:00:00Z',
                html_url: 'https://github.com/Austin-Patrician/OPC/releases/tag/relay-latest',
                draft: false,
                prerelease: false,
                assets: [],
              },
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
    const onBeforeQuitForInstall = vi.fn();
    const requestQuit = vi.fn();

    const service = new AppUpdateService({
      currentVersion: '0.1.0',
      platform: 'win32',
      arch: 'x64',
      downloadsDir,
      packaged: false,
      nativeUpdater: null,
      prefsStore: createMemoryPrefsStore(),
      releaseClient: new ReleaseClient({
        userDataPath: userData,
        network: fakeNetwork,
        now: () => nowMs,
      }),
      now: () => nowMs,
      openPath,
      onBeforeQuitForInstall,
      requestQuit,
      onUpdatePrompt: (snap) => prompts.push(snap),
    });

    // Initial background check discovers v0.2.0 and notifies once (ignoring android-v0.9.9 & relay-latest).
    const first = await service.check({ manual: false });
    expect(first.state).toBe('available');
    expect(first.availableVersion).toBe('0.2.0');
    const desktopReleases = await service.listReleases(false);
    expect(desktopReleases.map((item) => item.version)).toEqual(['0.2.0']);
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
    expect(onBeforeQuitForInstall).toHaveBeenCalledTimes(1);
    expect(requestQuit).toHaveBeenCalledTimes(1);

    service.dispose();
  });
});
