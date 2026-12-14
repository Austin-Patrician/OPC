import { describe, expect, it, vi } from 'vitest';
import type { AssistantMessage } from '@earendil-works/pi-ai';
import {
  createToolCallStopReasonCompatExtension,
  normalizeToolCallStopReason,
  resetToolCallCompatLogState,
} from './toolCallCompat';

function makeAssistantMessage(overrides: Partial<AssistantMessage> = {}): AssistantMessage {
  return {
    role: 'assistant',
    content: [],
    api: 'openai-completions',
    provider: 'wordless',
    model: 'deepseek-v4.1-flash',
    usage: {
      input: 100,
      output: 20,
      cacheRead: 0,
      cacheWrite: 0,
      totalTokens: 120,
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
    },
    stopReason: 'stop',
    timestamp: Date.now(),
    ...overrides,
  };
}

describe('normalizeToolCallStopReason', () => {
  it('promotes stopReason from stop to toolUse when valid toolCall blocks are present', () => {
    const message = makeAssistantMessage({
      stopReason: 'stop',
      content: [
        { type: 'thinking', thinking: 'Deciding to reply.' },
        {
          type: 'toolCall',
          id: 'call_00_abc',
          name: 'reply_to_user',
          arguments: { blocks: [{ type: 'markdown', text: '好的' }] },
        },
      ],
    });

    expect(normalizeToolCallStopReason(message)).toBe(true);
    expect(message.stopReason).toBe('toolUse');
  });

  it('leaves plain text stop messages untouched', () => {
    const message = makeAssistantMessage({
      stopReason: 'stop',
      content: [{ type: 'text', text: '普通文本回复' }],
    });

    expect(normalizeToolCallStopReason(message)).toBe(false);
    expect(message.stopReason).toBe('stop');
  });

  it('leaves already compliant toolUse responses untouched', () => {
    const message = makeAssistantMessage({
      stopReason: 'toolUse',
      content: [{ type: 'toolCall', id: 'call_1', name: 'reply_to_user', arguments: {} }],
    });

    expect(normalizeToolCallStopReason(message)).toBe(false);
    expect(message.stopReason).toBe('toolUse');
  });

  it.each(['length', 'error', 'aborted'] as const)(
    'does not rewrite %s stopReason even when toolCall blocks exist',
    (stopReason) => {
      const message = makeAssistantMessage({
        stopReason,
        content: [{ type: 'toolCall', id: 'call_1', name: 'reply_to_user', arguments: {} }],
      });

      expect(normalizeToolCallStopReason(message)).toBe(false);
      expect(message.stopReason).toBe(stopReason);
    },
  );

  it('ignores malformed toolCall blocks without id or name', () => {
    const message = makeAssistantMessage({
      stopReason: 'stop',
      content: [{ type: 'toolCall', id: '', name: 'reply_to_user', arguments: {} }],
    });

    expect(normalizeToolCallStopReason(message)).toBe(false);
    expect(message.stopReason).toBe('stop');
  });

  it('registers an afterResponse GenerationTask hook that normalizes stopReason and throttles repeated warnings per model', () => {
    resetToolCallCompatLogState();
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    try {
      const ext = createToolCallStopReasonCompatExtension();
      expect(ext.name).toBe('opc.tool-call-stop-reason-compat');
      expect(ext.hooks).toHaveLength(1);

      const hookEntry = ext.hooks![0] as unknown as {
        handlers: { afterResponse: (msg: AssistantMessage) => void };
      };
      for (let i = 1; i <= 25; i += 1) {
        const message = makeAssistantMessage({
          stopReason: 'stop',
          content: [{ type: 'toolCall', id: `call_${i}`, name: 'open_line_of_work', arguments: {} }],
        });
        hookEntry.handlers.afterResponse(message);
        expect(message.stopReason).toBe('toolUse');
      }
      // Logs on 1st occurrence and 25th summary only (2 calls total, not 25).
      expect(warnSpy).toHaveBeenCalledTimes(2);
      expect(warnSpy).toHaveBeenNthCalledWith(1, expect.stringContaining('open_line_of_work'));
      expect(warnSpy).toHaveBeenNthCalledWith(2, expect.stringContaining('累计已修正 25 次'));
    } finally {
      warnSpy.mockRestore();
      resetToolCallCompatLogState();
    }
  });
});
