/** Default client-side cache window for gateway HMAC-signed media URLs (server TTL is 15m). */
export const SIGNED_MEDIA_CACHE_TTL_MS = 12 * 60_000;

interface CacheEntry {
  url: string;
  expiresAt: number;
}

const cacheStore = new Map<string, CacheEntry>();

export function getCachedMediaUrl(key: string): string | null {
  const entry = cacheStore.get(key);
  if (!entry) return null;
  if (entry.expiresAt <= Date.now()) {
    cacheStore.delete(key);
    return null;
  }
  return entry.url;
}

export function setCachedMediaUrl(
  key: string,
  url: string,
  ttlMs: number = url.startsWith('data:') ? Number.POSITIVE_INFINITY : SIGNED_MEDIA_CACHE_TTL_MS,
): void {
  const expiresAt = Number.isFinite(ttlMs) ? Date.now() + ttlMs : Number.POSITIVE_INFINITY;
  cacheStore.set(key, { url, expiresAt });
}

export function deleteCachedMediaUrl(key: string): void {
  cacheStore.delete(key);
}

/**
 * Evicts cached LAN/HTTP signed media URLs when roaming onto a Relay-only path
 * (preserving inline `data:` cache entries so images never flash broken before RPC fallback).
 */
export function invalidateHttpMediaUrls(): number {
  let removed = 0;
  for (const [key, entry] of cacheStore) {
    if (/^https?:\/\//i.test(entry.url)) {
      cacheStore.delete(key);
      removed += 1;
    }
  }
  return removed;
}

/** Backwards-compatible map view kept for tests/diagnostics. */
export const mediaUrlCache = {
  get: getCachedMediaUrl,
  set: (key: string, url: string) => setCachedMediaUrl(key, url),
  has: (key: string) => getCachedMediaUrl(key) !== null,
  delete: deleteCachedMediaUrl,
  clear: () => cacheStore.clear(),
};
