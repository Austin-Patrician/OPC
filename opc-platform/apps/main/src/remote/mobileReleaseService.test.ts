import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ReleaseRecord } from '../update/releaseClient';
import { MobileReleaseService, selectLatestAndroidRelease } from './mobileReleaseService';

const tempDirs: string[] = [];

function makeTempDir() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'buddy-mobile-release-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) fs.rmSync(dir, { recursive: true, force: true });
  }
});

const SAMPLE_RELEASES: ReleaseRecord[] = [
  {
    version: '0.3.0-beta.1',
    title: 'Buddy v0.3.0-beta.1',
    notes: 'beta',
    publishedAt: '2026-12-10T00:00:00Z',
    htmlUrl: 'https://github.com/Austin-Patrician/OPC/releases/tag/v0.3.0-beta.1',
    prerelease: true,
    assets: [
      {
        name: 'Buddy-0.3.0-beta.1-android.apk',
        size: 18_000_000,
        downloadUrl: 'https://example.com/Buddy-0.3.0-beta.1-android.apk',
      },
    ],
  },
  {
    version: '0.2.1',
    title: 'Buddy v0.2.1',
    notes: 'stable release',
    publishedAt: '2026-12-09T00:00:00Z',
    htmlUrl: 'https://github.com/Austin-Patrician/OPC/releases/tag/v0.2.1',
    prerelease: false,
    assets: [
      {
        name: 'Buddy-0.2.1-mac-arm64.dmg',
        size: 90_000_000,
        downloadUrl: 'https://example.com/mac.dmg',
      },
      {
        name: 'Buddy-0.2.1-android.apk',
        size: 20_480_000,
        downloadUrl: 'https://example.com/Buddy-0.2.1-android.apk',
      },
    ],
  },
];

describe('MobileReleaseService', () => {
  it('prefers newest stable release containing Buddy-*-android.apk', () => {
    const picked = selectLatestAndroidRelease(SAMPLE_RELEASES);
    expect(picked?.release.version).toBe('0.2.1');
    expect(picked?.asset.name).toBe('Buddy-0.2.1-android.apk');
  });

  it('downloads, caches, and issues verifiable short-lived LAN download tokens', async () => {
    const cacheDir = makeTempDir();
    const downloadVerifiedAsset = vi.fn(async ({ asset, downloadsDir }: { asset: { name: string }; downloadsDir: string }) => {
      const target = path.join(downloadsDir, asset.name);
      fs.writeFileSync(target, Buffer.from('fake-signed-apk-bytes'));
      return target;
    });

    const service = new MobileReleaseService({
      releaseClient: {
        fetchReleases: async () => SAMPLE_RELEASES,
        downloadVerifiedAsset,
      },
      cacheDir,
      getLanGatewayUrls: () => ['http://192.168.1.20:18790'],
      ensureLanGatewayUrls: async () => ['http://192.168.1.20:18790'],
    });

    const prepared = await service.prepareAndroidApkDownload(false);
    expect(prepared.available).toBe(true);
    expect(prepared.version).toBe('0.2.1');
    expect(prepared.cached).toBe(true);
    expect(prepared.lanDownloadUrl).toMatch(/^http:\/\/192\.168\.1\.20:18790\/api\/download\/android-apk\?token=/);
    expect(downloadVerifiedAsset).toHaveBeenCalledTimes(1);

    const token = new URL(prepared.lanDownloadUrl!).searchParams.get('token')!;
    const resolved = service.resolveDownloadToken(token);
    expect(resolved?.fileName).toBe('Buddy-0.2.1-android.apk');
    expect(service.resolveDownloadToken('invalid-token')).toBeNull();

    // Second call uses local cache without re-downloading.
    await service.prepareAndroidApkDownload(false);
    expect(downloadVerifiedAsset).toHaveBeenCalledTimes(1);
  });
});
