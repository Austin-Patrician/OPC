import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import type {
  AppImageUpdater as ElectronAppImageUpdater,
  AppUpdater,
  NsisUpdater as ElectronNsisUpdater,
  ProgressInfo,
  UpdateInfo,
} from 'electron-updater';

interface ElectronUpdaterModule {
  NsisUpdater: new () => ElectronNsisUpdater;
  AppImageUpdater: new () => ElectronAppImageUpdater;
}

export const GITHUB_UPDATE_FEED = {
  provider: 'github' as const,
  owner: 'Austin-Patrician',
  repo: 'OPC',
  releaseType: 'release' as const,
};

export interface NativeUpdateInfo {
  version: string;
  releaseName?: string | null;
  releaseNotes?: string | Array<{ version: string; note: string | null }> | null;
  releaseDate?: string;
  files?: Array<{ url: string; size?: number }>;
}

export interface NativeDownloadProgress {
  percent: number;
  bytesPerSecond?: number;
  transferred?: number;
  total?: number;
}

export interface NativeAutoUpdater {
  checkForUpdates(): Promise<{ isUpdateAvailable: boolean; updateInfo: NativeUpdateInfo } | null>;
  downloadUpdate(): Promise<string[]>;
  quitAndInstall(isSilent: boolean, isForceRunAfter: boolean): void;
  onProgress(listener: (progress: NativeDownloadProgress) => void): () => void;
  onDownloaded(listener: (info: NativeUpdateInfo) => void): () => void;
  onError(listener: (error: Error) => void): () => void;
  dispose(): void;
}

export interface CreateElectronAutoUpdaterOptions {
  platform: NodeJS.Platform;
  appImagePath?: string;
  packaged: boolean;
  resourcesPath?: string;
  getProxyCredentials?: () => { username: string; password: string } | null;
}

/** Whether this platform/runtime supports in-place silent updates via `electron-updater`. */
export function supportsElectronAutoUpdater(options: {
  platform: NodeJS.Platform;
  appImagePath?: string;
  packaged: boolean;
}): boolean {
  if (!options.packaged) return false;
  if (options.platform === 'win32') return true;
  if (options.platform === 'linux' && Boolean(options.appImagePath)) return true;
  // macOS intentionally stays on manual DMG updates (ad-hoc signed builds would reset TCC permissions).
  // Non-AppImage Linux (.deb/.rpm) defers to package manager / GitHub Release page.
  return false;
}

/** Converts GitHub Atom HTML or structured release notes from `electron-updater` into readable fallback text. */
export function normalizeUpdaterReleaseNotes(
  raw: NativeUpdateInfo['releaseNotes'],
): string | undefined {
  if (!raw) return undefined;
  const text = Array.isArray(raw)
    ? raw
        .map((entry) => {
          const note = entry.note?.trim() ?? '';
          return note ? `### v${entry.version}\n${note}` : '';
        })
        .filter(Boolean)
        .join('\n\n')
    : raw;

  const trimmed = text.trim();
  if (!trimmed) return undefined;
  if (!/<[a-z][\s\S]*>/i.test(trimmed)) return trimmed;

  const plain = trimmed
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|li|h[1-6]|tr)>/gi, '\n')
    .replace(/<li[^>]*>/gi, '- ')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  return plain || undefined;
}

function toNativeUpdateInfo(info: UpdateInfo): NativeUpdateInfo {
  return {
    version: info.version,
    releaseName: info.releaseName ?? null,
    releaseNotes:
      typeof info.releaseNotes === 'string' || Array.isArray(info.releaseNotes)
        ? info.releaseNotes
        : null,
    releaseDate: info.releaseDate,
    files: Array.isArray(info.files)
      ? info.files.map((file) => ({
          url: file.url,
          ...(typeof file.size === 'number' ? { size: file.size } : {}),
        }))
      : undefined,
  };
}

/**
 * Instantiates a platform-scoped `electron-updater` (`NsisUpdater` on Windows,
 * `AppImageUpdater` on Linux AppImage). Never touches `MacUpdater` or `DebUpdater`.
 */
export function createElectronAutoUpdater(
  options: CreateElectronAutoUpdaterOptions,
): NativeAutoUpdater | null {
  if (!supportsElectronAutoUpdater(options)) {
    return null;
  }

  let updater: AppUpdater | null = null;
  let loadFailed = false;
  let disposed = false;

  const progressListeners = new Set<(progress: NativeDownloadProgress) => void>();
  const downloadedListeners = new Set<(info: NativeUpdateInfo) => void>();
  const errorListeners = new Set<(error: Error) => void>();

  const onLogin = (
    authInfo: { isProxy?: boolean },
    callback: (username?: string, password?: string) => void,
  ) => {
    if (authInfo?.isProxy === false) return;
    const creds = options.getProxyCredentials?.();
    if (!creds) return;
    callback(creds.username, creds.password);
  };

  const handleProgress = (progress: ProgressInfo) => {
    const normalized: NativeDownloadProgress = {
      percent: Number.isFinite(progress.percent) ? progress.percent : 0,
      bytesPerSecond: progress.bytesPerSecond,
      transferred: progress.transferred,
      total: progress.total,
    };
    for (const listener of progressListeners) {
      listener(normalized);
    }
  };

  const handleDownloaded = (info: UpdateInfo) => {
    const normalized = toNativeUpdateInfo(info);
    for (const listener of downloadedListeners) {
      listener(normalized);
    }
  };

  const handleError = (error: Error) => {
    const err = error instanceof Error ? error : new Error(String(error));
    for (const listener of errorListeners) {
      listener(err);
    }
  };

  /**
   * Loads `electron-updater` lazily on first update check/download instead of
   * synchronously during Electron startup (~100 ms + module heap saved at boot).
   */
  const ensureUpdater = (): AppUpdater | null => {
    if (disposed || loadFailed) return null;
    if (updater) return updater;

    try {
      const req = createRequire(import.meta.url);
      const mod = req('electron-updater') as ElectronUpdaterModule;
      updater =
        options.platform === 'win32'
          ? new mod.NsisUpdater()
          : new mod.AppImageUpdater();
    } catch (error) {
      loadFailed = true;
      console.warn('[OPC][Updater] 无法初始化 electron-updater，已回退到安装包下载模式', error);
      return null;
    }

    // Keep stdout clean for `--self-test` JSON output; route updater diagnostics to stderr.
    updater.logger = {
      info: (message?: unknown) => console.warn('[OPC][Updater]', message),
      warn: (message?: unknown) => console.warn('[OPC][Updater]', message),
      error: (message?: unknown) => console.error('[OPC][Updater]', message),
      debug: () => undefined,
    };

    updater.autoDownload = false;
    updater.autoInstallOnAppQuit = false;
    updater.allowPrerelease = false;
    updater.allowDowngrade = false;
    updater.disableWebInstaller = true;

    const resourcesPath = options.resourcesPath ?? process.resourcesPath;
    const hasAppUpdateYml = Boolean(
      resourcesPath && existsSync(path.join(resourcesPath, 'app-update.yml')),
    );
    if (!hasAppUpdateYml) {
      updater.setFeedURL(GITHUB_UPDATE_FEED);
    }

    updater.on('login', onLogin as (...args: unknown[]) => void);
    updater.on('download-progress', handleProgress);
    updater.on('update-downloaded', handleDownloaded);
    updater.on('error', handleError);
    return updater;
  };

  return {
    checkForUpdates: async () => {
      const active = ensureUpdater();
      if (!active) return null;
      const result = await active.checkForUpdates();
      if (!result) return null;
      return {
        isUpdateAvailable: Boolean(result.isUpdateAvailable),
        updateInfo: toNativeUpdateInfo(result.updateInfo),
      };
    },
    downloadUpdate: async () => {
      const active = ensureUpdater();
      if (!active) throw new Error('自动更新引擎不可用');
      return active.downloadUpdate();
    },
    quitAndInstall: (isSilent, isForceRunAfter) => {
      const active = ensureUpdater();
      active?.quitAndInstall(isSilent, isForceRunAfter);
    },
    onProgress: (listener) => {
      progressListeners.add(listener);
      return () => {
        progressListeners.delete(listener);
      };
    },
    onDownloaded: (listener) => {
      downloadedListeners.add(listener);
      return () => {
        downloadedListeners.delete(listener);
      };
    },
    onError: (listener) => {
      errorListeners.add(listener);
      return () => {
        errorListeners.delete(listener);
      };
    },
    dispose: () => {
      disposed = true;
      progressListeners.clear();
      downloadedListeners.clear();
      errorListeners.clear();
      if (updater) {
        updater.off('login', onLogin as (...args: unknown[]) => void);
        updater.off('download-progress', handleProgress);
        updater.off('update-downloaded', handleDownloaded);
        updater.off('error', handleError);
        updater = null;
      }
    },
  };
}
