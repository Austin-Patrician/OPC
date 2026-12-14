import { chmodSync, existsSync } from 'node:fs';
import path from 'node:path';
import { app, shell } from 'electron';
import type { AppUpdateRelease, AppUpdateSnapshot } from '@opc/shared/domain';
import {
  createElectronAutoUpdater,
  normalizeUpdaterReleaseNotes,
  type NativeAutoUpdater,
} from './electronAutoUpdater';
import { REPOSITORY_URL, type ReleaseClient, type ReleaseRecord } from './releaseClient';
import {
  DEFAULT_REMIND_LATER_MS,
  isDesktopReleaseTag,
  resolveInstallMode,
  selectNewestStableRelease,
  selectPlatformInstallerAsset,
  shouldPromptUpdate,
} from './updatePolicy';
import type { UpdatePrefsStore } from './updatePrefsStore';

export const STARTUP_UPDATE_DELAY_MS = 8_000;
export const PERIODIC_UPDATE_CHECK_MS = 6 * 60 * 60 * 1_000;

export interface AppUpdateServiceOptions {
  currentVersion?: string;
  platform?: NodeJS.Platform;
  arch?: string;
  appImagePath?: string;
  downloadsDir?: string;
  packaged?: boolean;
  prefsStore: UpdatePrefsStore;
  releaseClient: ReleaseClient;
  /** Optional injection point for `electron-updater` (pass `null` to disable native auto-update). */
  nativeUpdater?: NativeAutoUpdater | null;
  getProxyCredentials?: () => { username: string; password: string } | null;
  now?: () => number;
  openExternal?: (url: string) => Promise<void>;
  openPath?: (targetPath: string) => Promise<string>;
  showItemInFolder?: (targetPath: string) => void;
  /** Runs right before quitting to install (e.g. dispose tray close interception). */
  onBeforeQuitForInstall?: () => void;
  requestQuit?: () => void;
  onUpdatePrompt?: (snapshot: AppUpdateSnapshot) => void;
}

function isNoPublishedReleasesError(error: unknown): boolean {
  const code =
    typeof error === 'object' && error !== null && 'code' in error
      ? String((error as { code?: unknown }).code ?? '')
      : '';
  const message = error instanceof Error ? error.message : String(error);
  return (
    code === 'ERR_UPDATER_NO_PUBLISHED_VERSIONS' ||
    /No published versions on GitHub/i.test(message)
  );
}

function formatUpdaterError(error: unknown): string {
  const raw = error instanceof Error ? error.message : String(error);
  const firstLine = raw.split(/\r?\n/, 1)[0]?.trim() || raw.trim();
  return firstLine.length > 260 ? `${firstLine.slice(0, 257)}…` : firstLine;
}

/**
 * Coordinates release discovery, downloads, skip/snooze state, and prompt notifications.
 * - Packaged Windows (NSIS) & Linux AppImage use `electron-updater` for differential downloads
 *   and silent in-place updates + auto-relaunch.
 * - macOS intentionally stays on verified `.dmg` download & manual drag-to-replace.
 * - Linux `.deb` / `.rpm` opens the GitHub Release page.
 */
export class AppUpdateService {
  private readonly currentVersion: string;
  private readonly platform: NodeJS.Platform;
  private readonly arch: string;
  private readonly appImagePath: string | undefined;
  private readonly downloadsDir: string;
  private readonly packaged: boolean;
  private readonly prefsStore: UpdatePrefsStore;
  private readonly releaseClient: ReleaseClient;
  private readonly nativeUpdater: NativeAutoUpdater | null;
  private readonly now: () => number;
  private readonly openExternal: (url: string) => Promise<void>;
  private readonly openPath: (targetPath: string) => Promise<string>;
  private readonly showItemInFolder: (targetPath: string) => void;
  private readonly onBeforeQuitForInstall?: () => void;
  private readonly requestQuit: () => void;
  private readonly onUpdatePrompt?: (snapshot: AppUpdateSnapshot) => void;

  private readonly listeners = new Set<(snapshot: AppUpdateSnapshot) => void>();
  private readonly nativeUnsubscribes: Array<() => void> = [];
  private snapshot: AppUpdateSnapshot;
  private activeCheck: Promise<AppUpdateSnapshot> | null = null;
  private activeDownload: Promise<AppUpdateSnapshot> | null = null;
  private cachedLatestRelease: ReleaseRecord | null = null;
  private nativeAvailableVersion: string | null = null;
  private nativeDownloadedVersion: string | null = null;
  private installTriggered = false;
  private startupTimer: ReturnType<typeof setTimeout> | null = null;
  private periodicTimer: ReturnType<typeof setInterval> | null = null;

  constructor(options: AppUpdateServiceOptions) {
    this.currentVersion = options.currentVersion ?? app.getVersion();
    this.platform = options.platform ?? process.platform;
    this.arch = options.arch ?? process.arch;
    this.appImagePath = options.appImagePath ?? process.env.APPIMAGE;
    this.downloadsDir = options.downloadsDir ?? app.getPath('downloads');
    this.packaged = options.packaged ?? app.isPackaged;
    this.prefsStore = options.prefsStore;
    this.releaseClient = options.releaseClient;
    this.now = options.now ?? (() => Date.now());
    this.openExternal = options.openExternal ?? ((url) => shell.openExternal(url));
    this.openPath = options.openPath ?? ((targetPath) => shell.openPath(targetPath));
    this.showItemInFolder =
      options.showItemInFolder ?? ((targetPath) => shell.showItemInFolder(targetPath));
    this.onBeforeQuitForInstall = options.onBeforeQuitForInstall;
    this.requestQuit = options.requestQuit ?? (() => setTimeout(() => app.quit(), 350));
    this.onUpdatePrompt = options.onUpdatePrompt;

    this.nativeUpdater =
      options.nativeUpdater !== undefined
        ? options.nativeUpdater
        : createElectronAutoUpdater({
            platform: this.platform,
            ...(this.appImagePath ? { appImagePath: this.appImagePath } : {}),
            packaged: this.packaged,
            ...(options.getProxyCredentials
              ? { getProxyCredentials: options.getProxyCredentials }
              : {}),
          });

    const installMode = this.nativeUpdater
      ? 'auto'
      : resolveInstallMode(this.platform, this.appImagePath, false);

    const prefs = this.prefsStore.get();
    this.snapshot = {
      state: 'idle',
      currentVersion: this.currentVersion,
      installMode,
      autoCheck: prefs.autoCheck,
      skippedVersion: prefs.skippedVersion,
      remindAfter: prefs.remindAfter,
      promptVisible: false,
    };

    if (this.nativeUpdater) {
      this.attachNativeUpdaterListeners(this.nativeUpdater);
    }
  }

  private attachNativeUpdaterListeners(updater: NativeAutoUpdater): void {
    this.nativeUnsubscribes.push(
      updater.onProgress((progress) => {
        if (this.snapshot.state !== 'downloading') return;
        const pct = Math.max(0, Math.min(99, Math.round(progress.percent)));
        if (pct !== this.snapshot.progress) {
          this.emit({
            state: 'downloading',
            progress: pct,
            error: undefined,
          });
        }
      }),
      updater.onDownloaded((info) => {
        const cleanVersion = info.version.replace(/^v/i, '').trim();
        if (cleanVersion) {
          this.nativeDownloadedVersion = cleanVersion;
        }
      }),
      updater.onError((error) => {
        // Active `check()` / `download()` handle their rejected promises directly;
        // only report out-of-band errors (e.g. installer spawn failure after `quitAndInstall`).
        if (this.activeCheck || this.activeDownload || !this.installTriggered) return;
        this.installTriggered = false;
        this.emit({
          state: 'error',
          promptVisible: true,
          error: formatUpdaterError(error),
        });
      }),
    );
  }

  subscribe = (listener: (snapshot: AppUpdateSnapshot) => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  getSnapshot = (): AppUpdateSnapshot => ({ ...this.snapshot });

  startAutoCheck = (): void => {
    this.stopAutoCheck();
    const prefs = this.prefsStore.get();
    if (!prefs.autoCheck) return;
    if (!this.packaged && process.env.OPC_ENABLE_DEV_UPDATE_CHECK !== '1') return;

    this.startupTimer = setTimeout(() => {
      this.startupTimer = null;
      void this.check({ manual: false });
    }, STARTUP_UPDATE_DELAY_MS);
    this.startupTimer.unref?.();

    this.periodicTimer = setInterval(() => {
      if (this.prefsStore.get().autoCheck) {
        void this.check({ manual: false });
      }
    }, PERIODIC_UPDATE_CHECK_MS);
    this.periodicTimer.unref?.();
  };

  stopAutoCheck = (): void => {
    if (this.startupTimer) {
      clearTimeout(this.startupTimer);
      this.startupTimer = null;
    }
    if (this.periodicTimer) {
      clearInterval(this.periodicTimer);
      this.periodicTimer = null;
    }
  };

  dispose = (): void => {
    this.stopAutoCheck();
    while (this.nativeUnsubscribes.length > 0) {
      this.nativeUnsubscribes.pop()?.();
    }
    this.nativeUpdater?.dispose();
    this.listeners.clear();
  };

  check = async (options: { manual?: boolean } = {}): Promise<AppUpdateSnapshot> => {
    const manual = options.manual === true;
    if (this.activeCheck) return this.activeCheck;
    if (this.snapshot.state === 'downloading') return this.getSnapshot();

    const runner = this.nativeUpdater
      ? this.runNativeCheck(this.nativeUpdater, manual)
      : this.runManualCheck(manual);

    this.activeCheck = runner.finally(() => {
      this.activeCheck = null;
    });
    return this.activeCheck;
  };

  private async runNativeCheck(
    updater: NativeAutoUpdater,
    manual: boolean,
  ): Promise<AppUpdateSnapshot> {
    const prefs = this.prefsStore.get();
    this.emit({
      state: 'checking',
      error: undefined,
      skippedVersion: prefs.skippedVersion,
      remindAfter: prefs.remindAfter,
      autoCheck: prefs.autoCheck,
    });

    try {
      const result = await updater.checkForUpdates();
      const checkedAt = this.now();

      if (!result || !result.isUpdateAvailable) {
        this.nativeAvailableVersion = null;
        this.nativeDownloadedVersion = null;
        return this.emitUpToDate(checkedAt);
      }

      const version = result.updateInfo.version.replace(/^v/i, '').trim();
      if (!version) {
        this.nativeAvailableVersion = null;
        this.nativeDownloadedVersion = null;
        return this.emitUpToDate(checkedAt);
      }

      this.nativeAvailableVersion = version;
      if (this.nativeDownloadedVersion && this.nativeDownloadedVersion !== version) {
        this.nativeDownloadedVersion = null;
      }

      // Enrich with clean Markdown notes & metadata from GitHub Releases API (best-effort).
      let releaseMeta: ReleaseRecord | undefined;
      try {
        const releases = await this.releaseClient.fetchReleases(manual);
        releaseMeta = releases.find(
          (item) => isDesktopReleaseTag(item.tagName) && item.version === version,
        );
      } catch {
        // Ignore REST API failures (e.g. rate limits) and fall back to UpdateInfo metadata.
      }

      const primaryFile = result.updateInfo.files?.[0];
      const alreadyDownloaded = this.nativeDownloadedVersion === version;
      const shouldPrompt = shouldPromptUpdate({
        availableVersion: version,
        prefs,
        now: checkedAt,
        manual,
      });

      const next = this.emit({
        state: alreadyDownloaded ? 'ready' : 'available',
        checkedAt,
        availableVersion: version,
        releaseTitle:
          releaseMeta?.title || result.updateInfo.releaseName?.trim() || `Buddy v${version}`,
        releaseNotes:
          releaseMeta?.notes || normalizeUpdaterReleaseNotes(result.updateInfo.releaseNotes) || '',
        publishedAt: releaseMeta?.publishedAt || result.updateInfo.releaseDate || '',
        htmlUrl:
          releaseMeta?.htmlUrl || `${REPOSITORY_URL}/releases/tag/v${encodeURIComponent(version)}`,
        assetName: primaryFile?.url ? path.basename(primaryFile.url) : undefined,
        assetSize: primaryFile?.size,
        progress: alreadyDownloaded ? 100 : undefined,
        downloadedPath: alreadyDownloaded ? this.snapshot.downloadedPath : undefined,
        promptVisible: shouldPrompt,
        error: undefined,
      });

      if (!manual && shouldPrompt) {
        this.onUpdatePrompt?.(next);
      }
      return next;
    } catch (error) {
      if (isNoPublishedReleasesError(error)) {
        this.nativeAvailableVersion = null;
        this.nativeDownloadedVersion = null;
        return this.emitUpToDate(this.now());
      }
      return this.emit({
        state: 'error',
        checkedAt: this.now(),
        progress: undefined,
        promptVisible: manual ? this.snapshot.promptVisible : false,
        error: formatUpdaterError(error),
      });
    }
  }

  private async runManualCheck(manual: boolean): Promise<AppUpdateSnapshot> {
    const prefs = this.prefsStore.get();
    const previousReady =
      this.snapshot.state === 'ready' && this.snapshot.downloadedPath
        ? {
            version: this.snapshot.availableVersion,
            path: this.snapshot.downloadedPath,
            assetName: this.snapshot.assetName,
            assetSize: this.snapshot.assetSize,
          }
        : null;

    this.emit({
      state: 'checking',
      error: undefined,
      skippedVersion: prefs.skippedVersion,
      remindAfter: prefs.remindAfter,
      autoCheck: prefs.autoCheck,
    });

    try {
      const releases = await this.releaseClient.fetchReleases(manual);
      const newest = selectNewestStableRelease(releases, this.currentVersion);
      const checkedAt = this.now();

      if (!newest) {
        this.cachedLatestRelease = null;
        return this.emitUpToDate(checkedAt);
      }

      this.cachedLatestRelease = newest;
      const asset = selectPlatformInstallerAsset(newest.assets, {
        version: newest.version,
        platform: this.platform,
        arch: this.arch,
        ...(this.appImagePath ? { appImagePath: this.appImagePath } : {}),
      });
      const alreadyDownloaded =
        previousReady !== null &&
        previousReady.version === newest.version &&
        Boolean(previousReady.path && existsSync(previousReady.path));
      const shouldPrompt = shouldPromptUpdate({
        availableVersion: newest.version,
        prefs,
        now: checkedAt,
        manual,
      });

      const next = this.emit({
        state: alreadyDownloaded ? 'ready' : 'available',
        checkedAt,
        availableVersion: newest.version,
        releaseTitle: newest.title,
        releaseNotes: newest.notes,
        publishedAt: newest.publishedAt,
        htmlUrl: newest.htmlUrl,
        assetName: asset?.name,
        assetSize: asset?.size,
        progress: alreadyDownloaded ? 100 : undefined,
        downloadedPath: alreadyDownloaded ? previousReady?.path : undefined,
        promptVisible: shouldPrompt,
        error: undefined,
      });

      if (!manual && shouldPrompt) {
        this.onUpdatePrompt?.(next);
      }
      return next;
    } catch (error) {
      return this.emit({
        state: 'error',
        checkedAt: this.now(),
        progress: undefined,
        promptVisible: manual ? this.snapshot.promptVisible : false,
        error: formatUpdaterError(error),
      });
    }
  }

  private emitUpToDate(checkedAt: number): AppUpdateSnapshot {
    return this.emit({
      state: 'up-to-date',
      checkedAt,
      availableVersion: undefined,
      releaseTitle: undefined,
      releaseNotes: undefined,
      publishedAt: undefined,
      htmlUrl: undefined,
      assetName: undefined,
      assetSize: undefined,
      progress: undefined,
      downloadedPath: undefined,
      promptVisible: false,
      error: undefined,
    });
  }

  download = async (): Promise<AppUpdateSnapshot> => {
    if (this.activeDownload) return this.activeDownload;

    if (this.nativeUpdater) {
      if (
        this.snapshot.state === 'ready' &&
        this.nativeDownloadedVersion &&
        this.nativeDownloadedVersion === this.snapshot.availableVersion
      ) {
        return this.getSnapshot();
      }
      const updater = this.nativeUpdater;
      this.activeDownload = this.runNativeDownload(updater).finally(() => {
        this.activeDownload = null;
      });
      return this.activeDownload;
    }

    if (
      this.snapshot.state === 'ready' &&
      this.snapshot.downloadedPath &&
      existsSync(this.snapshot.downloadedPath)
    ) {
      return this.getSnapshot();
    }

    this.activeDownload = this.runManualDownload().finally(() => {
      this.activeDownload = null;
    });
    return this.activeDownload;
  };

  private async runNativeDownload(updater: NativeAutoUpdater): Promise<AppUpdateSnapshot> {
    if (!this.nativeAvailableVersion || !this.snapshot.availableVersion) {
      const checked = await this.check({ manual: true });
      if (checked.state === 'error' || checked.state === 'ready') {
        return checked;
      }
    }
    const targetVersion = this.nativeAvailableVersion;
    if (!targetVersion) {
      throw new Error('当前没有可下载的新版本');
    }

    // User explicitly accepted download -> clear any previous skip/snooze for this target.
    const prefs = this.prefsStore.update({ skippedVersion: null, remindAfter: null });
    this.emit({
      state: 'downloading',
      progress: 0,
      error: undefined,
      skippedVersion: prefs.skippedVersion,
      remindAfter: prefs.remindAfter,
      promptVisible: true,
    });

    try {
      const downloadedFiles = await updater.downloadUpdate();
      this.nativeDownloadedVersion = targetVersion;
      return this.emit({
        state: 'ready',
        progress: 100,
        downloadedPath: downloadedFiles[0] ?? this.snapshot.downloadedPath,
        promptVisible: true,
        error: undefined,
      });
    } catch (error) {
      return this.emit({
        state: 'error',
        progress: undefined,
        error: formatUpdaterError(error),
      });
    }
  }

  private async runManualDownload(): Promise<AppUpdateSnapshot> {
    if (!this.cachedLatestRelease || !this.snapshot.availableVersion) {
      await this.check({ manual: true });
    }
    const release = this.cachedLatestRelease;
    if (!release) {
      throw new Error('当前没有可下载的新版本');
    }

    const asset = selectPlatformInstallerAsset(release.assets, {
      version: release.version,
      platform: this.platform,
      arch: this.arch,
      ...(this.appImagePath ? { appImagePath: this.appImagePath } : {}),
    });

    if (!asset || this.snapshot.installMode === 'release-page') {
      await this.openReleasePage(release.version);
      return this.getSnapshot();
    }

    // User explicitly accepted download -> clear any previous skip/snooze for this target.
    const prefs = this.prefsStore.update({ skippedVersion: null, remindAfter: null });
    this.emit({
      state: 'downloading',
      progress: 0,
      error: undefined,
      skippedVersion: prefs.skippedVersion,
      remindAfter: prefs.remindAfter,
      promptVisible: true,
    });

    try {
      const downloadedPath = await this.releaseClient.downloadVerifiedAsset({
        release,
        asset,
        downloadsDir: this.downloadsDir,
        onProgress: (percent) => {
          this.emit({
            state: 'downloading',
            progress: percent,
            error: undefined,
          });
        },
      });

      if (this.platform === 'linux' && downloadedPath.endsWith('.AppImage')) {
        try {
          chmodSync(downloadedPath, 0o755);
        } catch {
          // Ignore chmod restrictions on filesystems without POSIX mode bits.
        }
      }

      return this.emit({
        state: 'ready',
        progress: 100,
        downloadedPath,
        assetName: asset.name,
        assetSize: asset.size,
        promptVisible: true,
        error: undefined,
      });
    } catch (error) {
      return this.emit({
        state: 'error',
        progress: undefined,
        error: formatUpdaterError(error),
      });
    }
  }

  install = async (): Promise<{ ok: boolean; error?: string }> => {
    if (this.nativeUpdater) {
      if (this.snapshot.state !== 'ready' || !this.nativeDownloadedVersion) {
        return { ok: false, error: '更新包尚未下载完成，请先下载更新' };
      }
      try {
        this.installTriggered = true;
        this.onBeforeQuitForInstall?.();
        // Silent in-place upgrade + automatic relaunch (`isSilent = true, isForceRunAfter = true`).
        this.nativeUpdater.quitAndInstall(true, true);
        return { ok: true };
      } catch (error) {
        this.installTriggered = false;
        return {
          ok: false,
          error: formatUpdaterError(error),
        };
      }
    }

    const targetPath = this.snapshot.downloadedPath;
    if (this.snapshot.installMode === 'release-page' && !targetPath) {
      await this.openReleasePage(this.snapshot.availableVersion);
      return { ok: true };
    }
    if (this.snapshot.state !== 'ready' || !targetPath || !existsSync(targetPath)) {
      return { ok: false, error: '安装包尚未下载完成，请先下载更新' };
    }

    try {
      if (this.platform === 'linux') {
        this.showItemInFolder(targetPath);
        return { ok: true };
      }

      const openError = await this.openPath(targetPath);
      if (openError) {
        return { ok: false, error: `无法打开安装包：${openError}` };
      }
      if (this.platform === 'win32') {
        this.onBeforeQuitForInstall?.();
        this.requestQuit();
      }
      return { ok: true };
    } catch (error) {
      return {
        ok: false,
        error: formatUpdaterError(error),
      };
    }
  };

  skipVersion = (version?: string): AppUpdateSnapshot => {
    const target = (version ?? this.snapshot.availableVersion)?.replace(/^v/i, '');
    if (!target) {
      return this.emit({ promptVisible: false });
    }
    const prefs = this.prefsStore.skipVersion(target);
    return this.emit({
      skippedVersion: prefs.skippedVersion,
      remindAfter: prefs.remindAfter,
      promptVisible: false,
    });
  };

  remindLater = (hours = 24): AppUpdateSnapshot => {
    const prefs = this.prefsStore.remindLater(
      this.now(),
      hours * 60 * 60 * 1_000 || DEFAULT_REMIND_LATER_MS,
    );
    return this.emit({
      remindAfter: prefs.remindAfter,
      promptVisible: false,
    });
  };

  dismissPrompt = (): AppUpdateSnapshot => {
    return this.emit({ promptVisible: false });
  };

  openPrompt = (): AppUpdateSnapshot => {
    if (!this.snapshot.availableVersion) return this.getSnapshot();
    return this.emit({ promptVisible: true });
  };

  setAutoCheck = (enabled: boolean): AppUpdateSnapshot => {
    const prefs = this.prefsStore.update({ autoCheck: Boolean(enabled) });
    if (prefs.autoCheck) {
      this.startAutoCheck();
    } else {
      this.stopAutoCheck();
    }
    return this.emit({
      autoCheck: prefs.autoCheck,
    });
  };

  listReleases = async (refresh = false): Promise<AppUpdateRelease[]> => {
    const releases = await this.releaseClient.fetchReleases(refresh);
    return releases
      .filter((release) => isDesktopReleaseTag(release.tagName))
      .map(({ assets: _assets, tagName: _tagName, ...summary }) => summary);
  };

  openReleasePage = async (version?: string): Promise<{ ok: boolean; error?: string }> => {
    try {
      const clean = version?.replace(/^v/i, '').trim();
      const url = clean
        ? `${REPOSITORY_URL}/releases/tag/v${encodeURIComponent(clean)}`
        : `${REPOSITORY_URL}/releases`;
      await this.openExternal(url);
      return { ok: true };
    } catch (error) {
      return {
        ok: false,
        error: formatUpdaterError(error),
      };
    }
  };

  private emit(patch: Partial<AppUpdateSnapshot>): AppUpdateSnapshot {
    this.snapshot = { ...this.snapshot, ...patch };
    const copy = this.getSnapshot();
    for (const listener of this.listeners) {
      listener(copy);
    }
    return copy;
  }
}
