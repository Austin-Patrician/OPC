import { describe, expect, it, vi } from 'vitest';
import { createAssistantMessageEventStream } from '@earendil-works/pi-ai/utils/event-stream';
import type { AssistantMessage } from '@earendil-works/pi-ai';
import {
  createRouterStreamTracker,
  tapAssistantMessageEventStream,
  wrapModelsForRouterStream,
} from './routerStreamTap';

function makeMessage(text: string): AssistantMessage {
  return {
    role: 'assistant',
    content: [{ type: 'text', text }],
    api: 'openai-completions',
    provider: 'test',
    model: 'test-model',
    usage: {
      input: 10,
      output: 10,
      cacheRead: 0,
      cacheWrite: 0,
      totalTokens: 20,
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
    },
    stopReason: 'stop',
    timestamp: Date.now(),
  };
}

describe('routerStreamTap', () => {
  it('synchronously emits text_delta, splits API wait / thinking / stream metrics, and suppresses post-toolcall text', async () => {
    let clock = 1_000;
    const deltas: string[] = [];
    const onToolRound = vi.fn();
    const onReset = vi.fn();
    const tracker = createRouterStreamTracker(
      {
        onReset,
        onTextDelta: (delta) => deltas.push(delta),
        onToolRound,
      },
      () => clock,
    );

    const stream = createAssistantMessageEventStream();
    const finalMsg = makeMessage('你好世界');
    const onEvent = tracker.beginCall();
    const tapped = tapAssistantMessageEventStream(stream, onEvent);

    const consume = (async () => {
      const seen: string[] = [];
      for await (const event of tapped) {
        seen.push(event.type);
      }
      return seen;
    })();

    const tick = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

    clock = 1_150;
    stream.push({ type: 'thinking_start', contentIndex: 0, partial: finalMsg });
    await tick();
    clock = 1_350;
    stream.push({ type: 'thinking_delta', contentIndex: 0, delta: '思考中', partial: finalMsg });
    await tick();
    clock = 1_450;
    stream.push({ type: 'thinking_end', contentIndex: 0, content: '思考中', partial: finalMsg });
    await tick();

    clock = 1_500;
    stream.push({ type: 'text_delta', contentIndex: 1, delta: '你好', partial: finalMsg });
    await tick();
    clock = 1_590;
    stream.push({ type: 'text_delta', contentIndex: 1, delta: '世界', partial: finalMsg });
    await tick();
    clock = 1_620;
    stream.push({ type: 'done', reason: 'stop', message: finalMsg });
    stream.end(finalMsg);

    const seen = await consume;
    expect(seen).toContain('text_delta');
    expect(await tapped.result()).toBe(finalMsg);
    expect(deltas).toEqual(['你好', '世界']);
    expect(onToolRound).not.toHaveBeenCalled();
    expect(onReset).not.toHaveBeenCalled();

    expect(tracker.getTelemetry()).toEqual({
      calls: 1,
      firstApiWaitMs: 150,
      thinkingDurationMs: 300,
      firstTextAt: 1_500,
      lastTextAt: 1_590,
      textChunks: 2,
      textChars: 4,
      maxChunkGapMs: 90,
    });
  });

  it('clears preamble on toolcall_start and triggers onReset when a second attempt retries after partial text', () => {
    const deltas: string[] = [];
    const onToolRound = vi.fn();
    const onReset = vi.fn();
    const tracker = createRouterStreamTracker({
      onReset,
      onTextDelta: (delta) => deltas.push(delta),
      onToolRound,
    });

    // Call 1: preamble followed by toolcall_start -> cleared via onToolRound, no further text leaked
    const call1 = tracker.beginCall();
    call1({ type: 'text_delta', delta: '我来查一下' });
    call1({ type: 'toolcall_start' });
    call1({ type: 'toolcall_delta', delta: '{"q":"x"}' });
    call1({ type: 'text_delta', delta: '不应泄漏' });
    expect(deltas).toEqual(['我来查一下']);
    expect(onToolRound).toHaveBeenCalledTimes(1);
    expect(onReset).not.toHaveBeenCalled();

    // Call 2: partial text then retry (Call 3) -> onReset clears stale partial
    const call2 = tracker.beginCall();
    call2({ type: 'text_delta', delta: '半截失败' });
    const call3 = tracker.beginCall();
    call3({ type: 'text_delta', delta: '重试成功' });
    expect(onReset).toHaveBeenCalledTimes(1);
    expect(deltas).toEqual(['我来查一下', '半截失败', '重试成功']);
  });

  it('wraps only streamSimple on Models and leaves completeSimple untouched', async () => {
    const deltas: string[] = [];
    const tracker = createRouterStreamTracker({
      onTextDelta: (delta) => deltas.push(delta),
    });

    const completeSimple = vi.fn(async () => makeMessage('compaction-summary'));
    const baseModels = {
      completeSimple,
      streamSimple: () => {
        const stream = createAssistantMessageEventStream();
        const finalMsg = makeMessage('ok');
        queueMicrotask(() => {
          stream.push({ type: 'text_delta', contentIndex: 0, delta: 'o', partial: finalMsg });
          stream.push({ type: 'text_delta', contentIndex: 0, delta: 'k', partial: finalMsg });
          stream.push({ type: 'done', reason: 'stop', message: finalMsg });
          stream.end(finalMsg);
        });
        return stream;
      },
    };

    const getWrapped = wrapModelsForRouterStream(() => baseModels, tracker);
    // Proxy identity is cached per underlying Models instance.
    expect(getWrapped()).toBe(getWrapped());

    await getWrapped().completeSimple();
    expect(completeSimple).toHaveBeenCalledTimes(1);
    expect(deltas).toEqual([]);

    const stream = getWrapped().streamSimple();
    for await (const _event of stream) {
      // drain
    }
    expect(deltas).toEqual(['o', 'k']);
  });
});
