import { EventEmitter } from 'node:events';
import type { BrowserWindow, MenuItemConstructorOptions } from 'electron';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MainWindowTray } from './mainWindowTray';

const mocks = vi.hoisted(() => ({
  execFile: vi.fn(),
  quit: vi.fn(),
  nativeTray: vi.fn(),
  buildMenu: vi.fn<(items: MenuItemConstructorOptions[]) => unknown>(),
}));

vi.mock('node:child_process', () => ({ execFile: mocks.execFile }));
vi.mock('electron', async () => {
  const { EventEmitter } = await import('node:events');
  return {
    app: Object.assign(new EventEmitter(), { quit: mocks.quit }),
    nativeImage: { createFromPath: () => ({ isEmpty: () => false }) },
    Menu: { buildFromTemplate: mocks.buildMenu },
    Tray: mocks.nativeTray,
  };
});

class FakeWindow extends EventEmitter {
  visible = true;
  minimized = false;
  destroyed = false;
  isVisible = () => this.visible;
  isMinimized = () => this.minimized;
  isDestroyed = () => this.destroyed;
  hide = vi.fn(() => {
    this.visible = false;
  });
  minimize = vi.fn(() => {
    this.minimized = true;
    this.emit('minimize');
  });
  restore = vi.fn(() => {
    this.minimized = false;
    this.emit('restore');
  });
  show = vi.fn(() => {
    this.visible = true;
    this.emit('show');
  });

  close() {
    const event = { preventDefault: vi.fn() };
    this.emit('close', event);
    if (!event.preventDefault.mock.calls.length) {
      this.destroyed = true;
      this.emit('closed');
    }
    return event;
  }

  asBrowserWindow() {
    return this as unknown as BrowserWindow;
  }
}

class FakeTray extends EventEmitter {
  destroyed = false;
  isDestroyed = () => this.destroyed;
  destroy = vi.fn(() => {
    this.destroyed = true;
  });
  setToolTip = vi.fn();
  setContextMenu = vi.fn();
}

describe('MainWindowTray', () => {
  let tray: FakeTray;
  let controller: MainWindowTray | undefined;

  beforeEach(async () => {
    vi.useFakeTimers();
    tray = new FakeTray();
    mocks.nativeTray.mockReset();
    mocks.nativeTray.mockImplementation(function () {
      return tray;
    });
    mocks.buildMenu.mockReset();
    mocks.buildMenu.mockImplementation((items) => items);
    mocks.execFile.mockReset();
    mocks.quit.mockReset();
    const { app } = await import('electron');
    mocks.quit.mockImplementation(() => app.emit('before-quit'));
  });

  afterEach(() => {
    controller?.dispose();
    vi.useRealTimers();
  });

  function setup(platform: NodeJS.Platform) {
    const win = new FakeWindow();
    const showWindow = vi.fn(() => {
      if (win.isMinimized()) win.restore();
      if (!win.isVisible()) win.show();
    });
    const onHiddenChanged = vi.fn();
    controller = new MainWindowTray({ platform, iconPath: 'icon', locale: 'zh-CN', showWindow, onHiddenChanged });
    controller.attachWindow(win.asBrowserWindow());
    return { win, showWindow, onHiddenChanged, controller };
  }

  function menuItem(label: string) {
    const items = mocks.buildMenu.mock.lastCall?.[0];
    const item = items?.find((candidate) => candidate.label === label);
    expect(item?.click).toBeTypeOf('function');
    return item?.click as () => void;
  }

  function linuxHost(stdout: string, error?: Error) {
    mocks.execFile.mockImplementation((_file, _args, _options, callback) => callback(error, stdout));
  }

  it('keeps minimized windows on the taskbar/dock while parking closed windows in the tray', () => {
    const { win, onHiddenChanged, showWindow } = setup('win32');
    win.minimize();
    expect(win.isMinimized()).toBe(true);
    expect(win.isVisible()).toBe(true);
    expect(win.hide).not.toHaveBeenCalled();
    expect(onHiddenChanged).not.toHaveBeenCalled();

    tray.emit('click');
    expect(showWindow).toHaveBeenCalledTimes(1);
    expect(win.isMinimized()).toBe(false);
    expect(win.isVisible()).toBe(true);

    expect(win.close().preventDefault).toHaveBeenCalledTimes(1);
    expect(win.hide).toHaveBeenCalledTimes(1);
    expect(win.isVisible()).toBe(false);
    expect(win.isDestroyed()).toBe(false);

    menuItem('打开 Buddy')();
    expect(win.isVisible()).toBe(true);
    expect(win.isMinimized()).toBe(false);
    expect(onHiddenChanged.mock.calls).toEqual([[true], [false]]);
    expect(mocks.nativeTray).toHaveBeenCalledTimes(1);
  });

  it('uses the menu on macOS and releases the window for explicit quit', () => {
    const { win, showWindow } = setup('darwin');
    win.close();
    expect(tray.listenerCount('click')).toBe(0);
    menuItem('打开 Buddy')();
    expect(showWindow).toHaveBeenCalledTimes(1);

    menuItem('退出 Buddy')();
    expect(mocks.quit).toHaveBeenCalledTimes(1);
    expect(tray.destroy).toHaveBeenCalledTimes(1);
    expect(win.close().preventDefault).not.toHaveBeenCalled();
    expect(win.isDestroyed()).toBe(true);
  });

  it('lets Windows shutdown close the main window', () => {
    const { win } = setup('win32');
    win.emit('session-end');
    expect(tray.destroy).toHaveBeenCalledTimes(1);
    expect(win.close().preventDefault).not.toHaveBeenCalled();
  });

  it('keeps the Linux window accessible when the tray host disappears and later returns', async () => {
    linuxHost('(<true>,)\n');
    const { win } = setup('linux');
    await vi.advanceTimersByTimeAsync(0);
    const firstTray = tray;
    expect(win.close().preventDefault).toHaveBeenCalledTimes(1);
    expect(win.isVisible()).toBe(false);

    linuxHost('(<false>,)\n');
    await vi.advanceTimersByTimeAsync(10_000);
    expect(firstTray.destroy).toHaveBeenCalledTimes(1);
    expect(win.isVisible()).toBe(true);
    expect(win.isMinimized()).toBe(true);

    tray = new FakeTray();
    linuxHost('(<true>,)\n');
    await vi.advanceTimersByTimeAsync(10_000);
    menuItem('打开 Buddy')();
    expect(win.isMinimized()).toBe(false);
    expect(win.isVisible()).toBe(true);
    expect(win.close().preventDefault).toHaveBeenCalledTimes(1);
    expect(win.isVisible()).toBe(false);
  });

  it('falls back to system minimize for Linux without a tray host or D-Bus command', async () => {
    linuxHost('', new Error('D-Bus unavailable'));
    const { win } = setup('linux');
    await vi.advanceTimersByTimeAsync(0);
    expect(win.close().preventDefault).toHaveBeenCalledTimes(1);
    expect(win.minimize).toHaveBeenCalledTimes(1);
    expect(win.hide).not.toHaveBeenCalled();
    expect(mocks.nativeTray).not.toHaveBeenCalled();
  });

  it('falls back to normal minimize on tray creation failure and supports app quit', () => {
    mocks.nativeTray.mockImplementationOnce(function () {
      throw new Error('Tray unavailable');
    });
    const { win } = setup('win32');
    expect(win.close().preventDefault).toHaveBeenCalledTimes(1);
    expect(win.minimize).toHaveBeenCalledTimes(1);
    expect(win.hide).not.toHaveBeenCalled();

    mocks.quit();
    expect(win.close().preventDefault).not.toHaveBeenCalled();
  });
});
