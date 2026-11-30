import { chmodSync, existsSync } from 'node:fs';
import { app, shell } from 'electron';
import type { AppUpdateRelease, AppUpdateSnapshot } from '@opc/shared/domain';
import { REPOSITORY_URL, type ReleaseClient, type ReleaseRecord } from './releaseClient';
import {
  DEFAULT_REMIND_LATER_MS,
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
  now?: () => number;
  openExternal?: (url: string) => Promise<void>;
  openPath?: (targetPath: string) => Promise<string>;
  showItemInFolder?: (targetPath: string) => void;
  requestQuit?: () => void;
  onUpdatePrompt?: (snapshot: AppUpdateSnapshot) => void;
}

/** Coordinates release discovery, verified installer downloads, skip/snooze state, and prompt notifications. */
export class AppUpdateService {
  private readonly currentVersion: string;
  private readonly platform: NodeJS.Platform;
  private readonly arch: string;
  private readonly appImagePath: string | undefined;
  private readonly downloadsDir: string;
  private readonly packaged: boolean;
  private readonly prefsStore: UpdatePrefsStore;
  private readonly releaseClient: ReleaseClient;
  private readonly now: () => number;
  private readonly openExternal: (url: string) => Promise<void>;
  private readonly openPath: (targetPath: string) => Promise<string>;
  private readonly showItemInFolder: (targetPath: string) => void;
  private readonly requestQuit: () => void;
  private readonly onUpdatePrompt?: (snapshot: AppUpdateSnapshot) => void;

  private readonly listeners = new Set<(snapshot: AppUpdateSnapshot) => void>();
  private snapshot: AppUpdateSnapshot;
  private activeCheck: Promise<AppUpdateSnapshot> | null = null;
  private activeDownload: Promise<AppUpdateSnapshot> | null = null;
  private cachedLatestRelease: ReleaseRecord | null = null;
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
    this.showItemInFolder = options.showItemInFolder ?? ((targetPath) => shell.showItemInFolder(targetPath));
    this.requestQuit = options.requestQuit ?? (() => setTimeout(() => app.quit(), 350));
    this.onUpdatePrompt = options.onUpdatePrompt;

    const prefs = this.prefsStore.get();
    this.snapshot = {
      state: 'idle',
      currentVersion: this.currentVersion,
      installMode: resolveInstallMode(this.platform, this.appImagePath),
      autoCheck: prefs.autoCheck,
      skippedVersion: prefs.skippedVersion,
      remindAfter: prefs.remindAfter,
      promptVisible: false,
    };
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
    this.listeners.clear();
  };

  check = async (options: { manual?: boolean } = {}): Promise<AppUpdateSnapshot> => {
    const manual = options.manual === true;
    if (this.activeCheck) return this.activeCheck;
    if (this.snapshot.state === 'downloading') return this.getSnapshot();

    this.activeCheck = this.runCheck(manual).finally(() => {
      this.activeCheck = null;
    });
    return this.activeCheck;
  };

  private async runCheck(manual: boolean): Promise<AppUpdateSnapshot> {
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
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }

  download = async (): Promise<AppUpdateSnapshot> => {
    if (this.activeDownload) return this.activeDownload;
    if (this.snapshot.state === 'ready' && this.snapshot.downloadedPath && existsSync(this.snapshot.downloadedPath)) {
      return this.getSnapshot();
    }

    this.activeDownload = this.runDownload().finally(() => {
      this.activeDownload = null;
    });
    return this.activeDownload;
  };

  private async runDownload(): Promise<AppUpdateSnapshot> {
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
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }

  install = async (): Promise<{ ok: boolean; error?: string }> => {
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
        this.requestQuit();
      }
      return { ok: true };
    } catch (error) {
      return {
        ok: false,
        error: error instanceof Error ? error.message : String(error),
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
    const prefs = this.prefsStore.remindLater(this.now(), hours * 60 * 60 * 1_000 || DEFAULT_REMIND_LATER_MS);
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
    return releases.map(({ assets: _assets, ...summary }) => summary);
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
        error: error instanceof Error ? error.message : String(error),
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
