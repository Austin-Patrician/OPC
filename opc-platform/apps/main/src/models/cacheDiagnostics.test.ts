import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AssistantMessage } from '@earendil-works/pi-ai';
import {
  createCacheDiagnosticsExtension,
  resetCacheDiagnosticsState,
} from './cacheDiagnostics';

function makeMessage(usage: { input: number; cacheRead: number; cacheWrite?: number }): AssistantMessage {
  return {
    role: 'assistant',
    content: [{ type: 'text', text: 'ok' }],
    api: 'openai-completions',
    provider: 'custom-relay',
    model: 'deepseek-v4.1-flash',
    usage: {
      input: usage.input,
      output: 50,
      cacheRead: usage.cacheRead,
      cacheWrite: usage.cacheWrite ?? 0,
      totalTokens: usage.input + 50 + usage.cacheRead + (usage.cacheWrite ?? 0),
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
    },
    stopReason: 'stop',
    timestamp: Date.now(),
  };
}

describe('cacheDiagnostics', () => {
  const originalFlag = process.env.OPC_DEBUG_CACHE;

  afterEach(() => {
    if (originalFlag === undefined) delete process.env.OPC_DEBUG_CACHE;
    else process.env.OPC_DEBUG_CACHE = originalFlag;
    resetCacheDiagnosticsState();
  });

  it('is a zero-log no-op when OPC_DEBUG_CACHE is not enabled', () => {
    delete process.env.OPC_DEBUG_CACHE;
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    try {
      const ext = createCacheDiagnosticsExtension('worker');
      const hookEntry = ext.hooks![0] as unknown as {
        handlers: {
          beforeProviderRequest: (req: { model: unknown; payload: unknown }, api: { conversationId: number }) => undefined;
          afterResponse: (msg: AssistantMessage, api: { conversationId: number }) => void;
        };
      };
      hookEntry.handlers.beforeProviderRequest(
        { model: {}, payload: { tools: [], messages: [{ role: 'system', content: 'sys' }] } },
        { conversationId: 1 },
      );
      hookEntry.handlers.afterResponse(makeMessage({ input: 1000, cacheRead: 0 }), { conversationId: 1 });
      expect(warnSpy).not.toHaveBeenCalled();
    } finally {
      warnSpy.mockRestore();
    }
  });

  it('tracks cold, unchanged, and mutated(tools) prefix states when OPC_DEBUG_CACHE=1', () => {
    process.env.OPC_DEBUG_CACHE = '1';
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    try {
      const ext = createCacheDiagnosticsExtension('worker');
      const hookEntry = ext.hooks![0] as unknown as {
        handlers: {
          beforeProviderRequest: (req: { model: unknown; payload: unknown }, api: { conversationId: number }) => undefined;
          afterResponse: (msg: AssistantMessage, api: { conversationId: number }) => void;
        };
      };
      const api = { conversationId: 7 };
      const sysMsg = { role: 'system', content: 'stable system' };
      const user1 = { role: 'user', content: 'step 1' };
      const assistant1 = { role: 'assistant', content: 'ok' };
      const user2 = { role: 'user', content: 'step 2' };

      // Turn 1: cold
      hookEntry.handlers.beforeProviderRequest(
        { model: {}, payload: { prompt_cache_key: 'sess-1', tools: [{ name: 'bash' }], messages: [sysMsg, user1] } },
        api,
      );
      hookEntry.handlers.afterResponse(makeMessage({ input: 2000, cacheRead: 0 }), api);

      // Turn 2: unchanged prefix
      hookEntry.handlers.beforeProviderRequest(
        {
          model: {},
          payload: {
            prompt_cache_key: 'sess-1',
            tools: [{ name: 'bash' }],
            messages: [sysMsg, user1, assistant1, user2],
          },
        },
        api,
      );
      hookEntry.handlers.afterResponse(makeMessage({ input: 400, cacheRead: 1600 }), api);

      // Turn 3: tools mutated
      hookEntry.handlers.beforeProviderRequest(
        {
          model: {},
          payload: {
            prompt_cache_key: 'sess-1',
            tools: [{ name: 'bash' }, { name: 'browser_open' }],
            messages: [sysMsg, user1, assistant1, user2],
          },
        },
        api,
      );
      hookEntry.handlers.afterResponse(makeMessage({ input: 2400, cacheRead: 0 }), api);

      expect(warnSpy).toHaveBeenCalledTimes(3);
      expect(warnSpy).toHaveBeenNthCalledWith(1, expect.stringContaining('prefix=cold cacheKey=yes'));
      expect(warnSpy).toHaveBeenNthCalledWith(2, expect.stringContaining('prefix=unchanged cacheKey=yes'));
      expect(warnSpy).toHaveBeenNthCalledWith(2, expect.stringContaining('hitRate=80.0%'));
      expect(warnSpy).toHaveBeenNthCalledWith(3, expect.stringContaining('prefix=mutated(tools)'));
    } finally {
      warnSpy.mockRestore();
    }
  });
});
