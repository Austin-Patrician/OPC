import { execFile } from 'node:child_process';
import { app, Menu, nativeImage, Tray, type BrowserWindow, type Event } from 'electron';

const LINUX_TRAY_CHECK_INTERVAL_MS = 10_000;
const STATUS_NOTIFIER_WATCHER = 'org.kde.StatusNotifierWatcher';

function hasLinuxTrayHost(): Promise<boolean> {
  return new Promise((resolve) => {
    execFile('gdbus', [
      'call', '--session', '--dest', STATUS_NOTIFIER_WATCHER,
      '--object-path', '/StatusNotifierWatcher', '--method', 'org.freedesktop.DBus.Properties.Get',
      STATUS_NOTIFIER_WATCHER, 'IsStatusNotifierHostRegistered',
    ], { encoding: 'utf8', timeout: 1_000 }, (error, stdout) => {
      resolve(!error && /^\(<true>,\s*\)$/.test(stdout.trim()));
    });
  });
}

interface MainWindowTrayOptions {
  platform: NodeJS.Platform;
  iconPath: string | undefined;
  locale: string;
  showWindow: () => void;
  onHiddenChanged: (hidden: boolean) => void;
}

/** Keeps the main window alive while it is hidden behind a system tray entry. */
export class MainWindowTray {
  private tray: Tray | null = null;
  private window: BrowserWindow | null = null;
  private hidden = false;
  private disposed = false;
  private pollTimer: ReturnType<typeof setTimeout> | undefined;

  constructor(private readonly options: MainWindowTrayOptions) {
    app.once('before-quit', this.dispose);
    if (!options.iconPath) return;
    if (options.platform === 'linux') {
      void this.refreshLinuxTray();
    } else {
      this.createTray(options.iconPath);
    }
  }

  attachWindow(win: BrowserWindow): void {
    if (this.disposed || this.window === win) return;
    this.detachWindow();
    this.window = win;
    win.on('close', this.onWindowClose);
    win.on('show', this.onWindowShown);
    win.on('restore', this.onWindowShown);
    win.once('closed', this.detachWindow);
    if (this.options.platform === 'win32') win.once('session-end', this.dispose);
  }

  dispose = (): void => {
    if (this.disposed) return;
    this.disposed = true;
    app.off('before-quit', this.dispose);
    clearTimeout(this.pollTimer);
    this.detachWindow();
    this.destroyTray();
  };

  private onWindowClose = (event: Event): void => {
    if (!this.window || this.disposed) return;
    event.preventDefault();
    this.hideToTray(this.window);
  };

  private hideToTray(win: BrowserWindow): void {
    if (win.isDestroyed()) return;
    if (!this.hideWindow(win)) win.minimize();
  }

  private onWindowShown = (): void => {
    if (this.window?.isVisible()) this.setHidden(false);
  };

  private detachWindow = (): void => {
    const win = this.window;
    this.window = null;
    if (win && !win.isDestroyed()) {
      win.off('close', this.onWindowClose);
      win.off('show', this.onWindowShown);
      win.off('restore', this.onWindowShown);
      win.off('closed', this.detachWindow);
      if (this.options.platform === 'win32') win.off('session-end', this.dispose);
    }
    this.setHidden(false);
  };

  private hideWindow(win: BrowserWindow): boolean {
    if (this.disposed || !this.tray || this.tray.isDestroyed() || win.isDestroyed()) return false;
    if (this.hidden) return true;
    this.setHidden(true);
    win.hide();
    return true;
  }

  private setHidden(hidden: boolean): void {
    if (this.hidden === hidden) return;
    this.hidden = hidden;
    this.options.onHiddenChanged(hidden);
  }

  private async refreshLinuxTray(): Promise<void> {
    const hasHost = await hasLinuxTrayHost();
    if (this.disposed) return;

    const { iconPath } = this.options;
    if (hasHost && iconPath && (!this.tray || this.tray.isDestroyed())) {
      this.createTray(iconPath);
    }
    if (!hasHost) this.destroyTray();
    if (!this.tray || this.tray.isDestroyed()) this.returnWindowToTaskbar();

    this.pollTimer = setTimeout(() => void this.refreshLinuxTray(), LINUX_TRAY_CHECK_INTERVAL_MS);
    this.pollTimer.unref();
  }

  private returnWindowToTaskbar(): void {
    const win = this.window;
    if (!this.hidden || !win || win.isDestroyed()) return;
    if (win.isMinimized()) win.restore();
    if (!win.isVisible()) win.show();
    win.minimize();
    this.setHidden(false);
  }

  private createTray(iconPath: string): void {
    let tray: Tray | undefined;
    try {
      const icon = nativeImage.createFromPath(iconPath);
      if (icon.isEmpty()) return;
      tray = new Tray(icon);
      const zh = this.options.locale.toLowerCase().startsWith('zh');
      tray.setToolTip('Buddy');
      tray.setContextMenu(Menu.buildFromTemplate([
        { label: zh ? '打开 Buddy' : 'Open Buddy', click: this.options.showWindow },
        { label: zh ? '退出 Buddy' : 'Quit Buddy', click: () => app.quit() },
      ]));
      if (this.options.platform !== 'darwin') tray.on('click', this.options.showWindow);
      this.tray = tray;
    } catch {
      tray?.destroy();
    }
  }

  private destroyTray(): void {
    if (this.tray && !this.tray.isDestroyed()) this.tray.destroy();
    this.tray = null;
  }
}
