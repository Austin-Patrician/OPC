import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { AndroidApkReleaseInfo } from '@opc/shared/ipc';
import type { ReleaseAssetRecord, ReleaseClient, ReleaseRecord } from '../update/releaseClient';
import { compareVersions } from '../update/updatePolicy';

const APK_TOKEN_TTL_MS = 15 * 60 * 1_000;
const ANDROID_APK_PATTERN = /^Buddy-(.+)-android\.apk$/i;
const SEMVER_PATTERN = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/;

export function resolveAndroidReleaseVersion(
  release: Pick<ReleaseRecord, 'version' | 'tagName'>,
  assetName: string,
): string {
  const fromTag = (release.tagName ?? release.version).trim().replace(/^(?:android-)?v/i, '');
  if (SEMVER_PATTERN.test(fromTag)) return fromTag;
  const fromAsset = assetName.match(ANDROID_APK_PATTERN)?.[1]?.trim().replace(/^v/i, '');
  if (fromAsset && SEMVER_PATTERN.test(fromAsset)) return fromAsset;
  return release.version.trim().replace(/^(?:android-)?v/i, '');
}

export interface MobileReleaseServiceDeps {
  releaseClient: Pick<ReleaseClient, 'fetchReleases' | 'downloadVerifiedAsset'>;
  cacheDir: string;
  ensureLanGatewayUrls: () => Promise<string[]>;
  getLanGatewayUrls: () => string[];
}

interface LanDownloadGrant {
  filePath: string;
  fileName: string;
  expiresAt: number;
}

export function selectLatestAndroidRelease(
  releases: readonly ReleaseRecord[],
): { release: ReleaseRecord; asset: ReleaseAssetRecord; version: string } | null {
  const candidates: Array<{ release: ReleaseRecord; asset: ReleaseAssetRecord; version: string }> = [];
  for (const release of releases) {
    const asset = release.assets.find((item) => ANDROID_APK_PATTERN.test(item.name));
    if (asset) {
      candidates.push({
        release,
        asset,
        version: resolveAndroidReleaseVersion(release, asset.name),
      });
    }
  }
  if (candidates.length === 0) return null;

  const stable = candidates.filter((entry) => !entry.release.prerelease);
  const pool = stable.length > 0 ? stable : candidates;
  pool.sort((a, b) => compareVersions(b.version, a.version));
  return pool[0] ?? null;
}

/**
 * Discovers, downloads, SHA-256 verifies, and locally serves Buddy Android APK releases
 * so mainland China users can scan a LAN QR code on Wi-Fi and install/update at LAN speed
 * without needing GitHub access on their phone.
 */
export class MobileReleaseService {
  private readonly grants = new Map<string, LanDownloadGrant>();
  private inFlightDownload: Promise<string> | null = null;

  constructor(private readonly deps: MobileReleaseServiceDeps) {}

  resolveDownloadToken(token: string): { filePath: string; fileName: string } | null {
    this.pruneExpiredGrants();
    if (!token) return null;
    const grant = this.grants.get(token);
    if (!grant || grant.expiresAt <= Date.now()) return null;
    if (!fs.existsSync(grant.filePath)) return null;
    return { filePath: grant.filePath, fileName: grant.fileName };
  }

  async getLatestAndroidApkInfo(refresh = false): Promise<AndroidApkReleaseInfo> {
    try {
      const releases = await this.deps.releaseClient.fetchReleases(refresh);
      const selected = selectLatestAndroidRelease(releases);
      if (!selected) {
        return {
          available: false,
          error: 'GitHub Releases 尚未发布安卓 APK 安装包',
        };
      }

      const cachedPath = path.join(this.deps.cacheDir, path.basename(selected.asset.name));
      const isCached = fs.existsSync(cachedPath) && fs.statSync(cachedPath).size > 0;
      const lanUrls = isCached ? this.deps.getLanGatewayUrls() : [];
      const grant = isCached && lanUrls.length > 0 ? this.issueGrant(cachedPath, selected.asset.name) : null;
      const lanDownloadUrls = grant
        ? lanUrls.map((base) => `${base.replace(/\/+$/, '')}/api/download/android-apk?token=${encodeURIComponent(grant.token)}`)
        : undefined;

      return {
        available: true,
        version: selected.version,
        fileName: selected.asset.name,
        size: selected.asset.size,
        releaseUrl: selected.release.htmlUrl,
        githubDownloadUrl: selected.asset.downloadUrl,
        notes: selected.release.notes,
        publishedAt: selected.release.publishedAt,
        cached: isCached,
        ...(lanDownloadUrls && lanDownloadUrls.length > 0
          ? {
              lanDownloadUrl: lanDownloadUrls[0],
              lanDownloadUrls,
              expiresAt: grant!.expiresAt,
            }
          : {}),
      };
    } catch (error) {
      return {
        available: false,
        error: error instanceof Error ? error.message : String(error),
      };
    }
  }

  async prepareAndroidApkDownload(refresh = false): Promise<AndroidApkReleaseInfo> {
    try {
      const releases = await this.deps.releaseClient.fetchReleases(refresh);
      const selected = selectLatestAndroidRelease(releases);
      if (!selected) {
        return {
          available: false,
          error: 'GitHub Releases 尚未发布安卓 APK 安装包',
        };
      }

      const cachedPath = path.join(this.deps.cacheDir, path.basename(selected.asset.name));
      let apkPath = cachedPath;
      if (!fs.existsSync(cachedPath) || fs.statSync(cachedPath).size === 0) {
        this.inFlightDownload ??= this.deps.releaseClient
          .downloadVerifiedAsset({
            release: selected.release,
            asset: selected.asset,
            downloadsDir: this.deps.cacheDir,
            onProgress: () => undefined,
          })
          .finally(() => {
            this.inFlightDownload = null;
          });
        apkPath = await this.inFlightDownload;
      }

      const lanBases = await this.deps.ensureLanGatewayUrls();
      const grant = this.issueGrant(apkPath, selected.asset.name);
      const lanDownloadUrls = lanBases.map(
        (base) => `${base.replace(/\/+$/, '')}/api/download/android-apk?token=${encodeURIComponent(grant.token)}`,
      );
      const sha256 = crypto.createHash('sha256').update(fs.readFileSync(apkPath)).digest('hex');

      return {
        available: true,
        version: selected.version,
        fileName: selected.asset.name,
        size: fs.statSync(apkPath).size,
        sha256,
        releaseUrl: selected.release.htmlUrl,
        githubDownloadUrl: selected.asset.downloadUrl,
        ...(lanDownloadUrls.length > 0 ? { lanDownloadUrl: lanDownloadUrls[0], lanDownloadUrls } : {}),
        expiresAt: grant.expiresAt,
        notes: selected.release.notes,
        publishedAt: selected.release.publishedAt,
        cached: true,
      };
    } catch (error) {
      return {
        available: false,
        error: error instanceof Error ? error.message : String(error),
      };
    }
  }

  private issueGrant(filePath: string, fileName: string): { token: string; expiresAt: number } {
    this.pruneExpiredGrants();
    const token = crypto.randomBytes(24).toString('base64url');
    const expiresAt = Date.now() + APK_TOKEN_TTL_MS;
    this.grants.set(token, { filePath, fileName, expiresAt });
    return { token, expiresAt };
  }

  private pruneExpiredGrants(): void {
    const now = Date.now();
    for (const [token, grant] of this.grants) {
      if (grant.expiresAt <= now) {
        this.grants.delete(token);
      }
    }
  }
}
