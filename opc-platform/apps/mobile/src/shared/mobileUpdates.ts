import type { AndroidApkReleaseInfo } from '@opc/shared/ipc';
import type { RemoteOpcBridge } from '../transport/remoteOpcBridge';

const GITHUB_RELEASES_API = 'https://api.github.com/repos/Austin-Patrician/OPC/releases?per_page=30';
const ANDROID_APK_PATTERN = /^Buddy-(.+)-android\.apk$/i;
const SEMVER_PATTERN = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/;

export function extractAndroidVersion(tagName?: string, assetName?: string): string {
  const fromTag = (tagName ?? '').trim().replace(/^(?:android-)?v/i, '');
  if (SEMVER_PATTERN.test(fromTag)) return fromTag;
  const fromAsset = (assetName ?? '').match(ANDROID_APK_PATTERN)?.[1]?.trim().replace(/^v/i, '');
  if (fromAsset && SEMVER_PATTERN.test(fromAsset)) return fromAsset;
  return fromTag;
}

export interface MobileUpdateCheckResult {
  currentVersion: string;
  latestVersion?: string;
  fileName?: string;
  hasUpdate: boolean;
  available: boolean;
  size?: number;
  notes?: string;
  releaseUrl?: string;
  githubDownloadUrl?: string;
  lanDownloadUrl?: string;
  source: 'desktop' | 'github' | 'none';
  error?: string;
}

export const AUTO_UPDATE_CHECK_INTERVAL_MS = 6 * 60 * 60_000;
const LAST_UPDATE_CHECK_KEY = 'buddy.mobile.last_update_check_at.v1';
const DISMISSED_UPDATE_VERSION_KEY = 'buddy.mobile.dismissed_update_version.v1';

export function shouldAutoCheckMobileUpdate(
  lastCheckedAt: number,
  now = Date.now(),
  intervalMs = AUTO_UPDATE_CHECK_INTERVAL_MS,
): boolean {
  if (!Number.isFinite(lastCheckedAt) || lastCheckedAt <= 0) return true;
  return now - lastCheckedAt >= intervalMs;
}

export function loadLastMobileUpdateCheckAt(): number {
  try {
    const raw = globalThis.localStorage?.getItem(LAST_UPDATE_CHECK_KEY);
    const parsed = raw ? Number(raw) : 0;
    return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
  } catch {
    return 0;
  }
}

export function saveLastMobileUpdateCheckAt(at: number): void {
  try {
    globalThis.localStorage?.setItem(LAST_UPDATE_CHECK_KEY, String(at));
  } catch {
    // Ignore storage errors.
  }
}

export function loadDismissedMobileUpdateVersion(): string | null {
  try {
    const raw = globalThis.localStorage?.getItem(DISMISSED_UPDATE_VERSION_KEY)?.trim();
    return raw || null;
  } catch {
    return null;
  }
}

export function saveDismissedMobileUpdateVersion(version: string | null): void {
  try {
    if (!version) {
      globalThis.localStorage?.removeItem(DISMISSED_UPDATE_VERSION_KEY);
    } else {
      globalThis.localStorage?.setItem(DISMISSED_UPDATE_VERSION_KEY, version.trim());
    }
  } catch {
    // Ignore storage errors.
  }
}

/** Strict SemVer comparison (`a > b => 1`, `a < b => -1`, `a == b => 0`). */
export function compareMobileSemver(a: string, b: string): number {
  const parse = (raw: string) => {
    const clean = raw.trim().replace(/^v/i, '');
    const [core, pre = ''] = clean.split('-', 2);
    const nums = (core ?? '0.0.0').split('.').map((n) => Number.parseInt(n, 10) || 0);
    return { nums, pre };
  };
  const pa = parse(a);
  const pb = parse(b);
  for (let i = 0; i < 3; i += 1) {
    const diff = (pa.nums[i] ?? 0) - (pb.nums[i] ?? 0);
    if (diff !== 0) return diff > 0 ? 1 : -1;
  }
  if (!pa.pre && pb.pre) return 1;
  if (pa.pre && !pb.pre) return -1;
  if (pa.pre === pb.pre) return 0;
  return pa.pre.localeCompare(pb.pre, 'en', { numeric: true });
}

async function fetchLatestFromGitHubDirectly(): Promise<AndroidApkReleaseInfo> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8_000);
  try {
    const res = await fetch(GITHUB_RELEASES_API, {
      headers: { Accept: 'application/vnd.github+json' },
      signal: controller.signal,
    });
    if (!res.ok) {
      return { available: false, error: `GitHub HTTP ${res.status}` };
    }
    const list = (await res.json()) as Array<{
      draft?: boolean;
      prerelease?: boolean;
      tag_name?: string;
      html_url?: string;
      body?: string;
      published_at?: string;
      assets?: Array<{ name?: string; size?: number; browser_download_url?: string }>;
    }>;
    if (!Array.isArray(list)) {
      return { available: false, error: '无效的版本响应格式' };
    }
    const candidates = list
      .filter((item) => !item.draft && typeof item.tag_name === 'string')
      .map((item) => {
        const asset = item.assets?.find(
          (a) => typeof a.name === 'string' && ANDROID_APK_PATTERN.test(a.name) && a.browser_download_url,
        );
        return asset
          ? { item, asset, version: extractAndroidVersion(item.tag_name, asset.name) }
          : null;
      })
      .filter((entry): entry is NonNullable<typeof entry> => entry !== null);

    if (candidates.length === 0) {
      return { available: false, error: '暂未找到安卓发布版本' };
    }
    const stable = candidates.filter((entry) => !entry.item.prerelease);
    const pool = stable.length > 0 ? stable : candidates;
    pool.sort((x, y) => compareMobileSemver(y.version, x.version));
    const picked = pool[0]!;
    return {
      available: true,
      version: picked.version,
      fileName: picked.asset.name,
      size: picked.asset.size,
      releaseUrl: picked.item.html_url,
      githubDownloadUrl: picked.asset.browser_download_url,
      notes: picked.item.body,
      publishedAt: picked.item.published_at,
    };
  } catch (error) {
    return {
      available: false,
      error: error instanceof Error ? error.message : String(error),
    };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Checks for a newer Buddy Android release:
 * 1. Asks the paired Desktop host first over the E2EE channel (works even when the phone has no GitHub access).
 * 2. Falls back to direct GitHub Releases API when Desktop is offline.
 */
export async function checkMobileUpdate(
  bridge: Pick<RemoteOpcBridge, 'getState' | 'call'>,
  currentVersion: string,
  refresh = false,
): Promise<MobileUpdateCheckResult> {
  const state = bridge.getState();
  if (state.phase === 'connected') {
    try {
      const info = await bridge.call<AndroidApkReleaseInfo>('app.getMobileRelease', { refresh }, 15_000);
      if (info.available && info.version) {
        return {
          currentVersion,
          latestVersion: info.version,
          fileName: info.fileName,
          hasUpdate: compareMobileSemver(info.version, currentVersion) > 0,
          available: true,
          size: info.size,
          notes: info.notes,
          releaseUrl: info.releaseUrl,
          githubDownloadUrl: info.githubDownloadUrl,
          lanDownloadUrl: info.lanDownloadUrl,
          source: 'desktop',
        };
      }
      if (info.error) {
        return {
          currentVersion,
          hasUpdate: false,
          available: false,
          source: 'desktop',
          error: info.error,
        };
      }
    } catch {
      // Fall through to direct GitHub fallback.
    }
  }

  const direct = await fetchLatestFromGitHubDirectly();
  if (direct.available && direct.version) {
    return {
      currentVersion,
      latestVersion: direct.version,
      fileName: direct.fileName,
      hasUpdate: compareMobileSemver(direct.version, currentVersion) > 0,
      available: true,
      size: direct.size,
      notes: direct.notes,
      releaseUrl: direct.releaseUrl,
      githubDownloadUrl: direct.githubDownloadUrl,
      source: 'github',
    };
  }

  return {
    currentVersion,
    hasUpdate: false,
    available: false,
    source: 'none',
    error: direct.error ?? '检查更新失败，请连接桌面端或检查网络后重试',
  };
}

export interface ResolvedMobileUpdateDownload {
  url: string;
  viaLan: boolean;
  fileName?: string;
  sha256?: string;
}

/**
 * Prepares the fastest reachable APK download URL:
 * - On LAN Wi-Fi, asks Desktop to download & SHA-256 verify the APK and serve it over local HTTP.
 * - Otherwise returns the direct GitHub Release APK / release page URL.
 */
export async function resolveMobileUpdateDownloadUrl(
  bridge: Pick<RemoteOpcBridge, 'getState' | 'call'>,
  latestInfo: MobileUpdateCheckResult,
): Promise<ResolvedMobileUpdateDownload | null> {
  const state = bridge.getState();
  if (state.phase === 'connected' && state.activeEndpoint?.endpoint.kind === 'lan') {
    try {
      const prepared = await bridge.call<AndroidApkReleaseInfo>('app.prepareMobileUpdate', { refresh: false }, 90_000);
      if (prepared.lanDownloadUrl) {
        return {
          url: prepared.lanDownloadUrl,
          viaLan: true,
          ...(prepared.fileName ? { fileName: prepared.fileName } : {}),
          ...(prepared.sha256 ? { sha256: prepared.sha256 } : {}),
        };
      }
    } catch {
      // Fall back to direct GitHub URL below.
    }
  }
  const fallback = latestInfo.lanDownloadUrl ?? latestInfo.githubDownloadUrl ?? latestInfo.releaseUrl;
  return fallback
    ? {
        url: fallback,
        viaLan: Boolean(latestInfo.lanDownloadUrl),
        ...(latestInfo.fileName ? { fileName: latestInfo.fileName } : {}),
      }
    : null;
}
