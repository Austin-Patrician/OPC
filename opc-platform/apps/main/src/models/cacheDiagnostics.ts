import { createHash } from 'node:crypto';
import { defineExtension, GenerationTask, hook, type Extension } from '@earendil-works/pi-durable';
import type { AssistantMessage } from '@earendil-works/pi-ai';

interface PrefixSnapshot {
  turn: number;
  toolsHash: string;
  systemHash: string;
  messageHashes: string[];
  hasPromptCacheKey: boolean;
}

interface PendingAudit {
  turn: number;
  prefixStatus: string;
  hasPromptCacheKey: boolean;
}

const MAX_TRACKED_CONVERSATIONS = 128;
const snapshotsByKey = new Map<string, PrefixSnapshot>();
const pendingByKey = new Map<string, PendingAudit>();

function isCacheDebugEnabled(): boolean {
  return process.env.OPC_DEBUG_CACHE === '1';
}

function sha12(value: unknown): string {
  try {
    return createHash('sha256').update(JSON.stringify(value ?? null)).digest('hex').slice(0, 12);
  } catch {
    return 'unhashable';
  }
}

function extractWireParts(payload: unknown): {
  toolsHash: string;
  systemHash: string;
  messageHashes: string[];
  hasPromptCacheKey: boolean;
} {
  const record = payload && typeof payload === 'object' ? (payload as Record<string, unknown>) : {};
  const tools = record.tools ?? null;
  const messages = Array.isArray(record.messages) ? record.messages : [];
  // Anthropic uses top-level `system`, OpenAI-compat uses leading system/developer message.
  const leadingSystem =
    record.system !== undefined
      ? record.system
      : messages[0] &&
          typeof messages[0] === 'object' &&
          ((messages[0] as { role?: unknown }).role === 'system' ||
            (messages[0] as { role?: unknown }).role === 'developer')
        ? messages[0]
        : null;

  return {
    toolsHash: sha12(tools),
    systemHash: sha12(leadingSystem),
    messageHashes: messages.map((msg) => sha12(msg)),
    hasPromptCacheKey:
      typeof record.prompt_cache_key === 'string' && record.prompt_cache_key.length > 0,
  };
}

function boundMapSize<K, V>(map: Map<K, V>): void {
  while (map.size > MAX_TRACKED_CONVERSATIONS) {
    const oldest = map.keys().next().value;
    if (oldest === undefined) break;
    map.delete(oldest);
  }
}

/** Resets in-memory debug tracking state (for unit tests). */
export function resetCacheDiagnosticsState(): void {
  snapshotsByKey.clear();
  pendingByKey.clear();
}

/**
 * Lightweight, zero-overhead-when-disabled `GenerationTask` hook that compares
 * consecutive wire payloads (`tools`, `system`, and message prefix hashes) and
 * logs the resulting provider `cacheRead` hit rate when `OPC_DEBUG_CACHE=1`.
 */
export function cacheDiagnosticsHook(scope: 'worker' | 'router') {
  return hook(GenerationTask, {
    beforeProviderRequest: ({ payload }, api) => {
      if (!isCacheDebugEnabled()) return undefined;
      const key = `${scope}:${String(api.conversationId)}`;
      const current = extractWireParts(payload);
      const prev = snapshotsByKey.get(key);

      let prefixStatus = 'cold';
      let turn = 1;
      if (prev) {
        turn = prev.turn + 1;
        const mutated: string[] = [];
        if (prev.toolsHash !== current.toolsHash) mutated.push('tools');
        if (prev.systemHash !== current.systemHash) mutated.push('system');

        const compareLen = Math.min(prev.messageHashes.length, current.messageHashes.length);
        let historyChanged = current.messageHashes.length < prev.messageHashes.length;
        if (!historyChanged) {
          for (let i = 0; i < compareLen; i += 1) {
            if (prev.messageHashes[i] !== current.messageHashes[i]) {
              historyChanged = true;
              break;
            }
          }
        }
        if (historyChanged) mutated.push('history');
        prefixStatus = mutated.length === 0 ? 'unchanged' : `mutated(${mutated.join('+')})`;
      }

      snapshotsByKey.set(key, { turn, ...current });
      boundMapSize(snapshotsByKey);
      pendingByKey.set(key, {
        turn,
        prefixStatus,
        hasPromptCacheKey: current.hasPromptCacheKey,
      });
      boundMapSize(pendingByKey);
      return undefined;
    },
    afterResponse: (message: AssistantMessage, api) => {
      if (!isCacheDebugEnabled()) return;
      const key = `${scope}:${String(api.conversationId)}`;
      const pending = pendingByKey.get(key);
      pendingByKey.delete(key);

      const input = message.usage?.input ?? 0;
      const cacheRead = message.usage?.cacheRead ?? 0;
      const cacheWrite = message.usage?.cacheWrite ?? 0;
      const promptTotal = input + cacheRead + cacheWrite;
      const hitRate = promptTotal > 0 ? `${((cacheRead / promptTotal) * 100).toFixed(1)}%` : 'n/a';

      console.warn(
        `[cache-debug][${scope}] ${message.provider}/${message.model} conv=${String(api.conversationId)} turn=${pending?.turn ?? '?'} prefix=${pending?.prefixStatus ?? 'unknown'} cacheKey=${pending?.hasPromptCacheKey ? 'yes' : 'no'} input=${input} cacheRead=${cacheRead} cacheWrite=${cacheWrite} hitRate=${hitRate}`,
      );
    },
  });
}

/** Standalone extension installing `cacheDiagnosticsHook(scope)`. */
export function createCacheDiagnosticsExtension(scope: 'worker' | 'router'): Extension {
  return defineExtension({
    name: `opc.cache-diagnostics.${scope}`,
    hooks: [cacheDiagnosticsHook(scope)],
  });
}
