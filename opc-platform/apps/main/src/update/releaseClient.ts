import { createHash } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { AppUpdateRelease } from '@opc/shared/domain';
import type { NetworkClient } from '../network/networkClient';
import { parseSha256Sums } from './updatePolicy';

export const RELEASES_API_URL = 'https://api.github.com/repos/Austin-Patrician/OPC/releases?per_page=30';
export const REPOSITORY_URL = 'https://github.com/Austin-Patrician/OPC';
const CACHE_MAX_AGE_MS = 15 * 60 * 1_000;

export interface ReleaseAssetRecord {
  name: string;
  size: number;
  downloadUrl: string;
}

export interface ReleaseRecord extends AppUpdateRelease {
  /** Raw GitHub release `tag_name` (e.g. `v0.2.9`, `android-v0.2.9`, `relay-v0.2.9`). */
  tagName?: string;
  assets: ReleaseAssetRecord[];
}

interface ReleaseCacheFile {
  etag?: string;
  fetchedAt: number;
  releases: ReleaseRecord[];
}

function validHttpUrl(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  try {
    const parsed = new URL(value);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

export function parseGithubReleasesPayload(payload: unknown): ReleaseRecord[] {
  if (!Array.isArray(payload)) {
    throw new Error('GitHub 返回了无效的版本列表格式');
  }
  return payload.flatMap((item) => {
    if (!item || typeof item !== 'object') return [];
    const raw = item as Record<string, unknown>;
    if (raw.draft === true || typeof raw.tag_name !== 'string' || !validHttpUrl(raw.html_url)) {
      return [];
    }
    const assets: ReleaseAssetRecord[] = Array.isArray(raw.assets)
      ? raw.assets.flatMap((candidate) => {
          if (!candidate || typeof candidate !== 'object') return [];
          const asset = candidate as Record<string, unknown>;
          if (typeof asset.name !== 'string' || !validHttpUrl(asset.browser_download_url)) {
            return [];
          }
          return [
            {
              name: asset.name,
              size: typeof asset.size === 'number' && asset.size >= 0 ? asset.size : 0,
              downloadUrl: asset.browser_download_url,
            },
          ];
        })
      : [];
    const tagName = raw.tag_name.trim();
    const version = tagName.replace(/^(?:(?:android|relay)-)?v/i, '').trim();
    if (!version) return [];
    const rawTitle = typeof raw.name === 'string' && raw.name.trim() ? raw.name.trim() : '';
    return [
      {
        version,
        tagName,
        title: rawTitle || `Buddy v${version}`,
        notes: typeof raw.body === 'string' ? raw.body : '',
        publishedAt: typeof raw.published_at === 'string' ? raw.published_at : '',
        htmlUrl: raw.html_url,
        prerelease: raw.prerelease === true,
        assets,
      },
    ];
  });
}

function requestHeaders(etag?: string): Record<string, string> {
  return {
    Accept: 'application/vnd.github+json',
    'User-Agent': 'Buddy-Desktop',
    'X-GitHub-Api-Version': '2022-11-28',
    ...(etag ? { 'If-None-Match': etag } : {}),
  };
}

/** Fetches Buddy GitHub Releases and streams verified installers through `NetworkClient`. */
export class ReleaseClient {
  private cache: ReleaseCacheFile | null = null;
  private readonly cachePath: string;
  private readonly apiUrl: string;
  private readonly now: () => number;

  constructor(options: {
    userDataPath: string;
    network: Pick<NetworkClient, 'fetch'>;
    apiUrl?: string;
    now?: () => number;
  }) {
    this.cachePath = path.join(options.userDataPath, 'updates', 'releases.json');
    this.network = options.network;
    this.apiUrl = options.apiUrl ?? RELEASES_API_URL;
    this.now = options.now ?? (() => Date.now());
  }

  private readonly network: Pick<NetworkClient, 'fetch'>;

  async fetchReleases(refresh = false): Promise<ReleaseRecord[]> {
    if (!this.cache) {
      this.cache = await this.readCache();
    }
    const now = this.now();
    if (!refresh && this.cache && now - this.cache.fetchedAt < CACHE_MAX_AGE_MS) {
      return this.cache.releases;
    }

    const etag = this.cache?.etag;
    const response = await this.network.fetch(
      this.apiUrl,
      { headers: requestHeaders(etag) },
      { purpose: 'tool', timeoutMs: 20_000 },
    );

    if (response.status === 304 && this.cache) {
      this.cache = { ...this.cache, fetchedAt: now };
      await this.writeCache(this.cache);
      return this.cache.releases;
    }
    if (response.status === 404) {
      this.cache = { fetchedAt: now, releases: [] };
      await this.writeCache(this.cache);
      return [];
    }
    if (!response.ok) {
      if (this.cache && !refresh) return this.cache.releases;
      throw new Error(`检查更新失败（GitHub HTTP ${response.status}）`);
    }

    const releases = parseGithubReleasesPayload(await response.json());
    this.cache = {
      ...(response.headers.get('etag') ? { etag: response.headers.get('etag')! } : {}),
      fetchedAt: now,
      releases,
    };
    await this.writeCache(this.cache);
    return releases;
  }

  async downloadVerifiedAsset(options: {
    release: ReleaseRecord;
    asset: ReleaseAssetRecord;
    downloadsDir: string;
    onProgress: (percent: number) => void;
    signal?: AbortSignal;
  }): Promise<string> {
    const expectedHash = await this.fetchExpectedSha256(options.release, options.asset.name);
    await mkdir(options.downloadsDir, { recursive: true });
    const safeName = path.basename(options.asset.name);
    const targetPath = path.join(options.downloadsDir, safeName);
    const tempPath = `${targetPath}.download`;

    await rm(tempPath, { force: true });
    try {
      const response = await this.network.fetch(
        options.asset.downloadUrl,
        {
          headers: requestHeaders(),
          redirect: 'follow',
          ...(options.signal ? { signal: options.signal } : {}),
        },
        { purpose: 'tool', timeoutMs: 30 * 60_000 },
      );
      if (!response.ok || !response.body) {
        throw new Error(`下载安装包失败（HTTP ${response.status}）`);
      }

      const contentLength = Number(response.headers.get('content-length')) || options.asset.size;
      const hash = createHash('sha256');
      const writer = createWriteStream(tempPath);
      const reader = response.body.getReader();
      let received = 0;
      let lastReported = -1;

      try {
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          if (!value || value.byteLength === 0) continue;
          const chunk = Buffer.from(value.buffer, value.byteOffset, value.byteLength);
          hash.update(chunk);
          received += chunk.byteLength;
          await writeChunk(writer, chunk);

          if (contentLength > 0) {
            const pct = Math.min(99, Math.round((received / contentLength) * 100));
            if (pct !== lastReported) {
              lastReported = pct;
              options.onProgress(pct);
            }
          }
        }
        await closeWriter(writer);
      } catch (err) {
        writer.destroy();
        throw err;
      }

      if (expectedHash && hash.digest('hex') !== expectedHash) {
        throw new Error('下载的安装包校验未通过（SHA-256 不匹配），已取消安装');
      }

      await rm(targetPath, { force: true });
      await rename(tempPath, targetPath);
      options.onProgress(100);
      return targetPath;
    } catch (error) {
      await rm(tempPath, { force: true }).catch(() => undefined);
      throw error;
    }
  }

  private async fetchExpectedSha256(
    release: ReleaseRecord,
    assetName: string,
  ): Promise<string | undefined> {
    const checksumAsset = release.assets.find((asset) => asset.name === 'SHA256SUMS.txt');
    if (!checksumAsset) return undefined;

    const response = await this.network.fetch(
      checksumAsset.downloadUrl,
      { headers: requestHeaders(), redirect: 'follow' },
      { purpose: 'tool', timeoutMs: 20_000 },
    );
    if (!response.ok) {
      throw new Error(`无法获取版本校验文件 SHA256SUMS.txt（HTTP ${response.status}）`);
    }
    const expected = parseSha256Sums(await response.text(), assetName);
    if (!expected) {
      throw new Error(`SHA256SUMS.txt 中缺少 ${assetName} 的校验摘要`);
    }
    return expected;
  }

  private async readCache(): Promise<ReleaseCacheFile | null> {
    try {
      const parsed = JSON.parse(await readFile(this.cachePath, 'utf8')) as ReleaseCacheFile;
      if (!Array.isArray(parsed.releases) || typeof parsed.fetchedAt !== 'number') {
        return null;
      }
      return parsed;
    } catch {
      return null;
    }
  }

  private async writeCache(cache: ReleaseCacheFile): Promise<void> {
    await mkdir(path.dirname(this.cachePath), { recursive: true });
    await writeFile(this.cachePath, JSON.stringify(cache), 'utf8').catch(() => undefined);
  }
}

function writeChunk(writer: ReturnType<typeof createWriteStream>, chunk: Buffer): Promise<void> {
  return new Promise((resolve, reject) => {
    const onError = (error: Error) => {
      writer.off('drain', onDrain);
      reject(error);
    };
    const onDrain = () => {
      writer.off('error', onError);
      resolve();
    };
    if (writer.write(chunk)) {
      writer.off('error', onError);
      resolve();
    } else {
      writer.once('error', onError);
      writer.once('drain', onDrain);
    }
  });
}

function closeWriter(writer: ReturnType<typeof createWriteStream>): Promise<void> {
  return new Promise((resolve, reject) => {
    writer.once('error', reject);
    writer.end(() => resolve());
  });
}
