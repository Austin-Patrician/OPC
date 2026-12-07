export const LIBRARY_PINS_STORAGE_KEY = 'buddy.mobile.library_pins.v1';
export const LIBRARY_HIDDEN_STORAGE_KEY = 'buddy.mobile.library_hidden.v1';
const MAX_HIDDEN_KEYS = 2000;

/** Reads pinned library item keys safely across SSR and WebView storage restrictions. */
export function readLibraryPins(): string[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = globalThis.localStorage?.getItem(LIBRARY_PINS_STORAGE_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((item): item is string => typeof item === 'string' && item.length > 0);
  } catch {
    return [];
  }
}

/** Persists pinned library item keys safely without throwing in private/SSR contexts. */
export function writeLibraryPins(keys: string[]): void {
  if (typeof window === 'undefined') return;
  try {
    const deduped = Array.from(new Set(keys.filter((item) => item.length > 0)));
    globalThis.localStorage?.setItem(LIBRARY_PINS_STORAGE_KEY, JSON.stringify(deduped));
  } catch {
    // Ignore storage quota or security errors in restricted WebViews.
  }
}

/** Reads hidden library item keys safely across SSR and WebView storage restrictions. */
export function readLibraryHiddenKeys(): string[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = globalThis.localStorage?.getItem(LIBRARY_HIDDEN_STORAGE_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((item): item is string => typeof item === 'string' && item.length > 0);
  } catch {
    return [];
  }
}

/** Persists hidden library item keys safely without throwing in private/SSR contexts. */
export function writeLibraryHiddenKeys(keys: readonly string[]): void {
  if (typeof window === 'undefined') return;
  try {
    const deduped = Array.from(
      new Set(keys.filter((item): item is string => typeof item === 'string' && item.length > 0)),
    ).slice(-MAX_HIDDEN_KEYS);
    globalThis.localStorage?.setItem(LIBRARY_HIDDEN_STORAGE_KEY, JSON.stringify(deduped));
  } catch {
    // Ignore storage quota or security errors in restricted WebViews.
  }
}

/** Formats playback seconds as M:SS (e.g. 0 -> '0:00', 65 -> '1:05'). */
export function formatMediaDuration(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) return '0:00';
  const total = Math.floor(seconds);
  const mins = Math.floor(total / 60);
  const secs = total % 60;
  return `${mins}:${secs.toString().padStart(2, '0')}`;
}

/** Decodes a base64 payload string into a byte array. */
export function decodeBase64ToBytes(base64: string): Uint8Array {
  const binary = atob(base64);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

function clickDownloadAnchor(href: string, fileName: string, openBlank = false): void {
  if (typeof document === 'undefined') return;
  const anchor = document.createElement('a');
  anchor.href = href;
  anchor.download = fileName || 'download';
  if (openBlank) {
    anchor.target = '_blank';
    anchor.rel = 'noreferrer';
  }
  anchor.style.display = 'none';
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
}

/**
 * Downloads a file from a Blob, text payload, or URL cleanly on both desktop Chromium
 * and Android WebView/iOS Safari without navigating away from the active page.
 */
export async function triggerFileDownload(input: {
  url?: string | null;
  blob?: Blob | null;
  text?: string | null;
  mimeType?: string;
  fileName: string;
}): Promise<boolean> {
  if (typeof document === 'undefined') return false;
  const safeName = input.fileName.trim() || 'download';

  const triggerBlob = (blob: Blob): boolean => {
    if (typeof URL === 'undefined' || typeof URL.createObjectURL !== 'function') return false;
    const objUrl = URL.createObjectURL(blob);
    try {
      clickDownloadAnchor(objUrl, safeName);
      window.setTimeout(() => {
        URL.revokeObjectURL(objUrl);
      }, 1500);
      return true;
    } catch {
      URL.revokeObjectURL(objUrl);
      return false;
    }
  };

  if (input.blob) {
    return triggerBlob(input.blob);
  }

  if (input.text !== undefined && input.text !== null) {
    const blob = new Blob([input.text], {
      type: input.mimeType || 'text/plain;charset=utf-8',
    });
    return triggerBlob(blob);
  }

  const rawUrl = input.url?.trim();
  if (!rawUrl) return false;

  if (/^https?:/i.test(rawUrl)) {
    try {
      const resp = await fetch(rawUrl);
      if (resp.ok) {
        const blob = await resp.blob();
        if (blob.size > 0 && triggerBlob(blob)) {
          return true;
        }
      }
    } catch {
      // Fall back to direct anchor click when CORS/streaming prevents fetch-to-Blob.
    }
  }

  try {
    clickDownloadAnchor(rawUrl, safeName, /^https?:/i.test(rawUrl));
    return true;
  } catch {
    return false;
  }
}

/**
 * Shares an item via Web Share API when supported, otherwise falls back to copying
 * its text/URL/title into the system clipboard.
 */
export async function shareOrCopyItem(input: {
  title: string;
  text?: string;
  url?: string;
}): Promise<'shared' | 'copied' | 'cancelled' | 'failed'> {
  if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
    try {
      const shareData: ShareData = { title: input.title };
      if (input.text) shareData.text = input.text;
      if (input.url && /^https?:/i.test(input.url)) shareData.url = input.url;
      await navigator.share(shareData);
      return 'shared';
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError') {
        return 'cancelled';
      }
      // Fall through to clipboard copy if share rejects for unsupported context.
    }
  }

  const copyPayload = input.text || input.url || input.title;
  if (!copyPayload) return 'failed';
  try {
    if (typeof navigator === 'undefined' || !navigator.clipboard?.writeText) {
      return 'failed';
    }
    await navigator.clipboard.writeText(copyPayload);
    return 'copied';
  } catch {
    return 'failed';
  }
}
