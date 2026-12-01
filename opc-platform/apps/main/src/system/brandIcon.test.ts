import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import {
  APP_PRODUCT_NAME,
  APP_USER_MODEL_ID,
  DEV_APP_USER_MODEL_ID,
  LEGACY_APP_PRODUCT_NAME,
  ensureWindowsDevStartMenuShortcut,
  removeLegacyWindowsToastShortcut,
  resolveBrandIconPath,
  resolveWindowsAppUserModelId,
} from './brandIcon';

describe('resolveWindowsAppUserModelId', () => {
  it('separates packaged and unpackaged dev AppUserModelIDs', () => {
    expect(resolveWindowsAppUserModelId(true)).toBe(APP_USER_MODEL_ID);
    expect(resolveWindowsAppUserModelId(false)).toBe(DEV_APP_USER_MODEL_ID);
    expect(APP_USER_MODEL_ID).not.toBe(DEV_APP_USER_MODEL_ID);
  });
});

describe('removeLegacyWindowsToastShortcut', () => {
  const appDataDir = path.resolve('AppData', 'Roaming');
  const shortcutPath = path.join(appDataDir, 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'Electron.lnk');
  const legacyShortcut = {
    appUserModelId: 'com.opc.agent.workspace',
    target: 'C:\\repo\\node_modules\\electron\\dist\\electron.exe',
    args: '',
  };

  it('removes the shortcut that starts Electron with no app argument', () => {
    const read = vi.fn(() => legacyShortcut);
    const unlink = vi.fn();

    removeLegacyWindowsToastShortcut(appDataDir, read, unlink);

    expect(read).toHaveBeenCalledWith(shortcutPath);
    expect(unlink).toHaveBeenCalledExactlyOnceWith(shortcutPath);
  });

  it.each([
    { ...legacyShortcut, appUserModelId: APP_USER_MODEL_ID },
    { ...legacyShortcut, appUserModelId: DEV_APP_USER_MODEL_ID },
    { ...legacyShortcut, target: 'C:\\Buddy\\Buddy.exe' },
    { ...legacyShortcut, args: '"C:\\repo"' },
  ])('preserves unrelated shortcuts matching %j', (shortcut) => {
    const unlink = vi.fn();

    removeLegacyWindowsToastShortcut(appDataDir, () => shortcut, unlink);

    expect(unlink).not.toHaveBeenCalled();
  });

  it('continues startup when the shortcut cannot be read or removed', () => {
    const unavailable = () => {
      throw new Error('Shortcut unavailable');
    };
    const unlink = vi.fn();

    expect(() => removeLegacyWindowsToastShortcut(appDataDir, unavailable, unlink)).not.toThrow();
    expect(unlink).not.toHaveBeenCalled();
    expect(() => removeLegacyWindowsToastShortcut(appDataDir, () => legacyShortcut, unavailable)).not.toThrow();
  });
});

describe('resolveBrandIconPath', () => {
  it('prefers resources/brand when packaged and repo build/icon in dev', () => {
    const prodPath = path.join('C:', 'App', 'resources', 'brand', 'icon.ico');
    expect(
      resolveBrandIconPath('ico', {
        mainDir: path.join('C:', 'App', 'resources', 'app.asar', 'out', 'main'),
        appPath: path.join('C:', 'App', 'resources', 'app.asar'),
        resourcesPath: path.join('C:', 'App', 'resources'),
        packaged: true,
        existsSync: (candidate) => candidate === prodPath,
      }),
    ).toBe(prodPath);

    const devIco = path.resolve('/repo/out/main', '../../build', 'icon.ico');
    expect(
      resolveBrandIconPath('ico', {
        mainDir: '/repo/out/main',
        appPath: '/repo/out/main',
        packaged: false,
        existsSync: (candidate) => candidate === devIco,
      }),
    ).toBe(devIco);

    const devFavicon = path.resolve('/repo/out/main', '../../apps/renderer/public/favicon.png');
    expect(
      resolveBrandIconPath('png', {
        mainDir: '/repo/out/main',
        appPath: '/repo/out/main',
        packaged: false,
        existsSync: (candidate) => candidate === devFavicon,
      }),
    ).toBe(devFavicon);
  });
});

describe('ensureWindowsDevStartMenuShortcut', () => {
  it('is a no-op outside Windows unpackaged interactive launches', () => {
    const write = vi.fn(() => true);
    expect(
      ensureWindowsDevStartMenuShortcut({
        platform: 'darwin',
        packaged: false,
        headless: false,
        appDataDir: 'C:\\Users\\a\\AppData\\Roaming',
        execPath: 'C:\\electron.exe',
        appPath: 'E:\\repo\\out\\main',
        cwd: 'E:\\repo',
        iconPath: 'E:\\repo\\build\\icon.ico',
        readShortcutLink: vi.fn(),
        writeShortcutLink: write,
      }),
    ).toBe(false);
    expect(
      ensureWindowsDevStartMenuShortcut({
        platform: 'win32',
        packaged: true,
        headless: false,
        appDataDir: 'C:\\Users\\a\\AppData\\Roaming',
        execPath: 'C:\\app.exe',
        appPath: 'C:\\resources\\app.asar',
        cwd: 'C:\\',
        iconPath: 'C:\\resources\\brand\\icon.ico',
        readShortcutLink: vi.fn(),
        writeShortcutLink: write,
      }),
    ).toBe(false);
    expect(
      ensureWindowsDevStartMenuShortcut({
        platform: 'win32',
        packaged: false,
        headless: true,
        appDataDir: 'C:\\Users\\a\\AppData\\Roaming',
        execPath: 'C:\\electron.exe',
        appPath: 'E:\\repo\\out\\main',
        cwd: 'E:\\repo',
        iconPath: 'E:\\repo\\build\\icon.ico',
        readShortcutLink: vi.fn(),
        writeShortcutLink: write,
      }),
    ).toBe(false);
    expect(write).not.toHaveBeenCalled();
  });

  it('creates Buddy (Dev).lnk with DEV_APP_USER_MODEL_ID and removes legacy shortcut', () => {
    const icon = path.resolve('build/icon.ico');
    const script = path.resolve('out/main/index.js');
    const appDataDir = path.join('C:', 'Users', 'u', 'AppData', 'Roaming');
    const programsDir = path.join(appDataDir, 'Microsoft', 'Windows', 'Start Menu', 'Programs');
    const expectedShortcut = path.join(programsDir, `${APP_PRODUCT_NAME} (Dev).lnk`);
    const legacyShortcut = path.join(programsDir, `${LEGACY_APP_PRODUCT_NAME} (Dev).lnk`);

    const mkdir = vi.fn();
    const unlink = vi.fn();
    const write = vi.fn(() => true);
    const read = vi.fn(() => ({
      target: 'C:\\node_modules\\electron\\electron.exe',
      args: `"${script}"`,
      icon,
      appUserModelId: DEV_APP_USER_MODEL_ID,
    }));

    expect(
      ensureWindowsDevStartMenuShortcut({
        platform: 'win32',
        packaged: false,
        headless: false,
        appDataDir,
        execPath: 'C:\\node_modules\\electron\\electron.exe',
        appPath: 'E:\\repo\\out\\main',
        cwd: 'E:\\repo',
        scriptArg: script,
        iconPath: icon,
        existsSync: (target) => target === legacyShortcut,
        mkdirSync: mkdir,
        unlinkSync: unlink,
        readShortcutLink: read,
        writeShortcutLink: write,
      }),
    ).toBe(true);
    expect(unlink).toHaveBeenCalledWith(legacyShortcut);
    expect(mkdir).toHaveBeenCalledTimes(1);
    expect(write).toHaveBeenCalledWith(
      expectedShortcut,
      'create',
      expect.objectContaining({
        appUserModelId: DEV_APP_USER_MODEL_ID,
        icon,
        iconIndex: 0,
      }),
    );

    write.mockClear();
    // Matching shortcut does not rewrite.
    expect(
      ensureWindowsDevStartMenuShortcut({
        platform: 'win32',
        packaged: false,
        headless: false,
        appDataDir,
        execPath: 'C:\\node_modules\\electron\\electron.exe',
        appPath: 'E:\\repo\\out\\main',
        cwd: 'E:\\repo',
        scriptArg: script,
        iconPath: icon,
        existsSync: (target) => target === expectedShortcut,
        mkdirSync: mkdir,
        unlinkSync: unlink,
        readShortcutLink: read,
        writeShortcutLink: write,
      }),
    ).toBe(true);
    expect(write).not.toHaveBeenCalled();

    // Legacy APP_USER_MODEL_ID on Buddy (Dev).lnk gets replaced with DEV_APP_USER_MODEL_ID.
    read.mockReturnValueOnce({
      target: 'C:\\node_modules\\electron\\electron.exe',
      args: `"${script}"`,
      icon,
      appUserModelId: APP_USER_MODEL_ID,
    });
    expect(
      ensureWindowsDevStartMenuShortcut({
        platform: 'win32',
        packaged: false,
        headless: false,
        appDataDir,
        execPath: 'C:\\node_modules\\electron\\electron.exe',
        appPath: 'E:\\repo\\out\\main',
        cwd: 'E:\\repo',
        scriptArg: script,
        iconPath: icon,
        existsSync: (target) => target === expectedShortcut,
        mkdirSync: mkdir,
        unlinkSync: unlink,
        readShortcutLink: read,
        writeShortcutLink: write,
      }),
    ).toBe(true);
    expect(write).toHaveBeenCalledWith(expectedShortcut, 'replace', expect.any(Object));
  });
});
