import type {
  AppUpdateInstallMode,
  AppUpdatePreferences,
  AppUpdateRelease,
} from '@opc/shared/domain';

export const DEFAULT_REMIND_LATER_MS = 24 * 60 * 60 * 1_000;

export interface ParsedVersion {
  major: number;
  minor: number;
  patch: number;
  prerelease: string[];
}

/** Parses `vX.Y.Z` or `X.Y.Z-prerelease` strings into comparable semver components. */
export function parseVersion(raw: string): ParsedVersion {
  const cleaned = raw.trim().replace(/^v/i, '');
  const [core = '0', prereleasePart = ''] = cleaned.split('-', 2);
  const parts = core.split('.').map((segment) => {
    const num = Number.parseInt(segment, 10);
    return Number.isFinite(num) && num >= 0 ? num : 0;
  });
  return {
    major: parts[0] ?? 0,
    minor: parts[1] ?? 0,
    patch: parts[2] ?? 0,
    prerelease: prereleasePart ? prereleasePart.split('.').filter(Boolean) : [],
  };
}

/** Compares two semver strings (`< 0`, `0`, `> 0`), treating stable releases as newer than pre-releases of the same version. */
export function compareVersions(left: string, right: string): number {
  const a = parseVersion(left);
  const b = parseVersion(right);
  const coreDiffs = [a.major - b.major, a.minor - b.minor, a.patch - b.patch];
  for (const diff of coreDiffs) {
    if (diff !== 0) return diff < 0 ? -1 : 1;
  }

  if (a.prerelease.length === 0 && b.prerelease.length === 0) return 0;
  if (a.prerelease.length === 0) return 1;
  if (b.prerelease.length === 0) return -1;

  const maxLen = Math.max(a.prerelease.length, b.prerelease.length);
  for (let i = 0; i < maxLen; i += 1) {
    const leftId = a.prerelease[i];
    const rightId = b.prerelease[i];
    if (leftId === undefined) return -1;
    if (rightId === undefined) return 1;
    const leftNum = /^\d+$/.test(leftId) ? Number(leftId) : null;
    const rightNum = /^\d+$/.test(rightId) ? Number(rightId) : null;
    if (leftNum !== null && rightNum !== null) {
      if (leftNum !== rightNum) return leftNum < rightNum ? -1 : 1;
    } else if (leftNum !== null) {
      return -1;
    } else if (rightNum !== null) {
      return 1;
    } else if (leftId !== rightId) {
      return leftId < rightId ? -1 : 1;
    }
  }
  return 0;
}

/**
 * Identifies Desktop release tags (`vX.Y.Z[-prerelease]`) while excluding component-scoped
 * tags such as `android-v*`, `relay-v*`, and rolling pointers like `relay-latest`.
 * Legacy fixtures without `tagName` default to `true`.
 */
export function isDesktopReleaseTag(tagName?: string): boolean {
  if (!tagName) return true;
  return /^v\d/i.test(tagName.trim());
}

/** Picks the highest stable (non-prerelease) Desktop release strictly newer than `currentVersion`. */
export function selectNewestStableRelease<T extends AppUpdateRelease & { tagName?: string }>(
  releases: readonly T[],
  currentVersion: string,
): T | undefined {
  return releases
    .filter(
      (release) =>
        isDesktopReleaseTag(release.tagName) &&
        !release.prerelease &&
        compareVersions(release.version, currentVersion) > 0,
    )
    .sort((left, right) => compareVersions(right.version, left.version))
    .at(0);
}

/**
 * Determines how updates are installed per OS:
 * - Packaged Windows (NSIS) & Linux AppImage: `'auto'` (silent in-place update via `electron-updater`).
 * - Unpackaged dev builds on Windows / Linux AppImage: `'installer'` (manual installer download fallback).
 * - macOS: `'manual-dmg'` (ad-hoc signed builds keep manual DMG drag-to-replace to avoid TCC resets).
 * - Linux `.deb` / `.rpm` (no `APPIMAGE`): `'release-page'`.
 */
export function resolveInstallMode(
  platform: NodeJS.Platform,
  appImagePath?: string,
  packaged = true,
): AppUpdateInstallMode {
  if (platform === 'darwin') return 'manual-dmg';
  if (platform === 'win32') return packaged ? 'auto' : 'installer';
  if (platform === 'linux' && appImagePath) return packaged ? 'auto' : 'installer';
  return 'release-page';
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** Matches release assets produced by `.github/workflows/release-desktop.yml`. */
export function selectPlatformInstallerAsset<T extends { name: string }>(
  assets: readonly T[],
  options: {
    version: string;
    platform: NodeJS.Platform;
    arch: string;
    appImagePath?: string;
  },
): T | undefined {
  const cleanVersion = options.version.replace(/^v/i, '');
  const escaped = escapeRegExp(cleanVersion);
  const arch = options.arch.toLowerCase();

  if (options.platform === 'darwin') {
    const exact = new RegExp(`^Buddy-${escaped}-mac-${escapeRegExp(arch)}\\.dmg$`, 'i');
    const universal = new RegExp(`^Buddy-${escaped}-mac-universal\\.dmg$`, 'i');
    return (
      assets.find((asset) => exact.test(asset.name)) ??
      assets.find((asset) => universal.test(asset.name))
    );
  }

  if (options.platform === 'win32') {
    const exact = new RegExp(`^Buddy-${escaped}-win-${escapeRegExp(arch)}\\.exe$`, 'i');
    const fallbackX64 = new RegExp(`^Buddy-${escaped}-win-x64\\.exe$`, 'i');
    return (
      assets.find((asset) => exact.test(asset.name)) ??
      assets.find((asset) => fallbackX64.test(asset.name))
    );
  }

  if (options.platform === 'linux') {
    const appImage = new RegExp(`^Buddy-${escaped}-linux-(?:x64|${escapeRegExp(arch)})\\.AppImage$`, 'i');
    const deb = new RegExp(`^Buddy-${escaped}-linux-(?:x64|${escapeRegExp(arch)})\\.deb$`, 'i');
    if (options.appImagePath) {
      return assets.find((asset) => appImage.test(asset.name));
    }
    return (
      assets.find((asset) => appImage.test(asset.name)) ??
      assets.find((asset) => deb.test(asset.name))
    );
  }

  return undefined;
}

/** Extracts the lowercase SHA-256 hex digest for `assetName` from a `SHA256SUMS.txt` manifest. */
export function parseSha256Sums(checksumsText: string, assetName: string): string | undefined {
  const target = assetName.trim();
  for (const rawLine of checksumsText.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;
    const parts = line.split(/\s+/);
    const hash = parts[0]?.toLowerCase();
    const file = parts[parts.length - 1]?.replace(/^\*/, '');
    if (file === target && hash && /^[a-f0-9]{64}$/.test(hash)) {
      return hash;
    }
  }
  return undefined;
}

/** Returns whether an available update should surface OS notification and in-app modal prompts. */
export function shouldPromptUpdate(input: {
  availableVersion?: string;
  prefs: AppUpdatePreferences;
  now: number;
  manual?: boolean;
}): boolean {
  if (!input.availableVersion) return false;
  if (input.manual) return true;
  if (input.prefs.skippedVersion === input.availableVersion) return false;
  if (input.prefs.remindAfter !== null && input.now < input.prefs.remindAfter) return false;
  return true;
}
