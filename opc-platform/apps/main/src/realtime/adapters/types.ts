import crypto from 'node:crypto';
import type { RawObservation } from '../extractor';

export interface RealtimeAdapterCallbacks {
  onObservation: (observation: RawObservation) => void | Promise<void>;
  onNotModified?: (info: { checkedAt: number; latencyMs: number }) => void | Promise<void>;
  onError: (error: Error) => void | Promise<void>;
}

export interface RealtimeAdapterHandle {
  stop: () => Promise<void> | void;
}

export function createShortHash(input: string | Buffer): string {
  return crypto.createHash('sha256').update(input).digest('hex').slice(0, 16);
}

export function tryParseJsonText(
  text: string,
  contentType = '',
  mode: 'json' | 'text' | 'auto' = 'auto',
): { ok: true; value: unknown } | { ok: false; error?: string } {
  if (mode === 'text') return { ok: false };
  const trimmed = text.trim();
  const hintsJson =
    mode === 'json' ||
    contentType.toLowerCase().includes('json') ||
    trimmed.startsWith('{') ||
    trimmed.startsWith('[');
  if (!hintsJson || !trimmed) {
    if (mode === 'json') return { ok: false, error: '响应内容为空或不是有效 JSON' };
    return { ok: false };
  }
  try {
    return { ok: true, value: JSON.parse(trimmed) };
  } catch (err) {
    if (mode === 'json') {
      return {
        ok: false,
        error: `JSON 解析失败：${err instanceof Error ? err.message : String(err)}`,
      };
    }
    return { ok: false };
  }
}
