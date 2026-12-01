import fs from 'node:fs';
import path from 'node:path';
import type { ShortcutDetails } from 'electron';

export const APP_USER_MODEL_ID = 'com.buddy.desktop';
export const DEV_APP_USER_MODEL_ID = 'com.buddy.desktop.dev';
export const APP_PRODUCT_NAME = 'Buddy';
export const LEGACY_APP_PRODUCT_NAME = 'OPC Agent 工作台';
const LEGACY_APP_USER_MODEL_ID = 'com.opc.agent.workspace';

/**
 * Keeps packaged builds and unpackaged Electron dev launches on distinct Windows
 * AppUserModelIDs so clicking a packaged Toast notification never launches dev `electron.exe`.
 */
export function resolveWindowsAppUserModelId(packaged: boolean): string {
  return packaged ? APP_USER_MODEL_ID : DEV_APP_USER_MODEL_ID;
}

function windowsStartMenuProgramsDir(appDataDir: string): string {
  return path.join(appDataDir, 'Microsoft', 'Windows', 'Start Menu', 'Programs');
}

/** Removes the obsolete toast shortcut that launched Electron without Buddy's entry point. */
export function removeLegacyWindowsToastShortcut(
  appDataDir: string,
  readShortcutLink: (shortcutPath: string) => ShortcutDetails,
  unlinkSync: (shortcutPath: string) => void = fs.unlinkSync,
): void {
  const shortcutPath = path.join(windowsStartMenuProgramsDir(appDataDir), 'Electron.lnk');
  try {
    const shortcut = readShortcutLink(shortcutPath);
    if (
      shortcut.appUserModelId === LEGACY_APP_USER_MODEL_ID &&
      path.win32.basename(shortcut.target).toLowerCase() === 'electron.exe' &&
      !shortcut.args?.trim()
    ) {
      unlinkSync(shortcutPath);
    }
  } catch {
    // The shortcut may be missing, unreadable, or locked during startup.
  }
}

export interface BrandIconResolveOptions {
  mainDir: string;
  appPath: string;
  resourcesPath?: string;
  packaged: boolean;
  existsSync?: (candidate: string) => boolean;
}

/**
 * Resolves the desktop brand icon path across Electron Vite dev (`out/main`) and
 * packaged (`resources/brand`, outside `app.asar` so Windows Shell / Toast can read it).
 */
export function resolveBrandIconPath(
  kind: 'ico' | 'png' | 'tray-template',
  options: BrandIconResolveOptions,
): string | undefined {
  const exists = options.existsSync ?? fs.existsSync;
  const filename = kind === 'tray-template' ? 'trayTemplate.png' : `icon.${kind}`;

  const candidates: string[] = [];
  if (options.packaged && options.resourcesPath) {
    candidates.push(path.join(options.resourcesPath, 'brand', filename));
  }
  // `mainDir` is `<repo>/out/main` in dev/preview builds.
  candidates.push(path.resolve(options.mainDir, '../../build', filename));
  candidates.push(path.join(options.appPath, 'build', filename));
  if (options.resourcesPath) {
    candidates.push(path.join(options.resourcesPath, 'brand', filename));
  }

  if (kind === 'png') {
    candidates.push(
      path.join(options.mainDir, '../renderer/favicon.png'),
      path.resolve(options.mainDir, '../../apps/renderer/public/favicon.png'),
      path.join(options.appPath, 'apps/renderer/public/favicon.png'),
    );
  }

  for (const candidate of candidates) {
    if (exists(candidate)) return candidate;
  }
  return undefined;
}

export interface EnsureWindowsDevShortcutOptions {
  platform: NodeJS.Platform;
  packaged: boolean;
  headless: boolean;
  appDataDir: string;
  execPath: string;
  appPath: string;
  cwd: string;
  scriptArg?: string;
  iconPath?: string;
  existsSync?: (target: string) => boolean;
  mkdirSync?: (dir: string, opts: { recursive: boolean }) => unknown;
  unlinkSync?: (target: string) => void;
  readShortcutLink?: (shortcutPath: string) => ShortcutDetails;
  writeShortcutLink?: (
    shortcutPath: string,
    operation: 'create' | 'update' | 'replace',
    details: ShortcutDetails,
  ) => boolean;
}

/**
 * Registers/updates a Start Menu shortcut for unpackaged Windows dev runs using
 * `DEV_APP_USER_MODEL_ID` so dev Toasts show Buddy branding without colliding with
 * installed packaged shortcuts.
 */
export function ensureWindowsDevStartMenuShortcut(
  options: EnsureWindowsDevShortcutOptions,
): boolean {
  if (
    options.platform !== 'win32' ||
    options.packaged ||
    options.headless ||
    !options.iconPath ||
    !options.readShortcutLink ||
    !options.writeShortcutLink
  ) {
    return false;
  }

  const exists = options.existsSync ?? fs.existsSync;
  const mkdir = options.mkdirSync ?? fs.mkdirSync;
  const unlink = options.unlinkSync ?? fs.unlinkSync;
  const programsDir = windowsStartMenuProgramsDir(options.appDataDir);
  const shortcutPath = path.join(programsDir, `${APP_PRODUCT_NAME} (Dev).lnk`);
  const legacyShortcutPath = path.join(programsDir, `${LEGACY_APP_PRODUCT_NAME} (Dev).lnk`);

  if (exists(legacyShortcutPath)) {
    try {
      unlink(legacyShortcutPath);
    } catch {
      // Ignore locked/missing legacy shortcut cleanup errors.
    }
  }

  const entryTarget =
    options.scriptArg && options.scriptArg.trim().length > 0 && !options.scriptArg.startsWith('-')
      ? path.resolve(options.scriptArg)
      : path.resolve(options.appPath);
  const args = `"${entryTarget}"`;
  const icon = path.resolve(options.iconPath);
  const details: ShortcutDetails = {
    target: options.execPath,
    args,
    cwd: options.cwd,
    icon,
    iconIndex: 0,
    appUserModelId: DEV_APP_USER_MODEL_ID,
    description: `${APP_PRODUCT_NAME} (Dev)`,
  };

  try {
    const alreadyExists = exists(shortcutPath);
    if (alreadyExists) {
      try {
        const current = options.readShortcutLink(shortcutPath);
        if (
          current.target.toLowerCase() === options.execPath.toLowerCase() &&
          (current.args ?? '') === args &&
          (current.icon ?? '').toLowerCase() === icon.toLowerCase() &&
          current.appUserModelId === DEV_APP_USER_MODEL_ID
        ) {
          return true;
        }
      } catch {
        // Re-write broken/unreadable shortcut link below.
      }
    } else {
      mkdir(programsDir, { recursive: true });
    }
    return options.writeShortcutLink(
      shortcutPath,
      alreadyExists ? 'replace' : 'create',
      details,
    );
  } catch {
    return false;
  }
}
