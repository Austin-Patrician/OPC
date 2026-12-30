import { describe, expect, it, vi } from 'vitest';
import {
  Harness,
  createRegistry,
  defineExtension,
  defineTool,
  type Conversation,
  type Harness as HarnessType,
} from '@earendil-works/pi-durable';
import { Type } from 'typebox';
import { extractAssistantAnswer, RouterSession } from './routerSession';
import { createRouterStreamTracker, wrapModelsForRouterStream } from './routerStreamTap';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { BACKGROUND_CONTEXT } from '@earendil-works/chord/context';
import { openNodeSqliteDatabase } from '@earendil-works/chord/sqlite/node';
import { applySqliteMigrations, SQLITE_MIGRATIONS } from '@earendil-works/pi-durable/storage/sqlite';
import type { AssistantMessage, Model } from '@earendil-works/pi-ai';
import { createModels, createProvider } from '@earendil-works/pi-ai/models';
import { createAssistantMessageEventStream } from '@earendil-works/pi-ai/utils/event-stream';
import { openRouterStorage } from './routerStorage';

describe('RouterSession', () => {
  it('creates one root conversation when deliveries arrive concurrently', async () => {
    const conversation = {
      submit: vi.fn(async () => ({ wait: async () => ({ status: 'done' }) })),
    } as unknown as Conversation;
    const root = vi.fn(async () => conversation);
    const harness = { root } as unknown as HarnessType;
    const session = new RouterSession({
      harness: async () => harness,
      context: async () => ({}),
      model: () => null,
      thinking: () => 'low',
      cwd: () => '.',
    });

    await Promise.all([session.deliver('first'), session.deliver('second')]);

    expect(root).toHaveBeenCalledTimes(1);
    expect(conversation.submit).toHaveBeenCalledTimes(2);
  });

  it('repairs a Router database whose allocator collides with the reserved root ID', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'opc-router-storage-'));
    const file = path.join(dir, 'router.sqlite');
    try {
      const database = await openNodeSqliteDatabase(file);
      await applySqliteMigrations(database, SQLITE_MIGRATIONS);
      await database.run("UPDATE durable_metadata SET next_id = '1' WHERE singleton = 1");
      await database.close();

      const harness = await Harness.open(await openRouterStorage(file), {
        models: createModels(),
        registry: createRegistry(),
      }, BACKGROUND_CONTEXT);
      const root = await harness.root(BACKGROUND_CONTEXT);
      expect(root.id).toBe(1);
      await harness.close(BACKGROUND_CONTEXT);

      const verify = await openNodeSqliteDatabase(file);
      const metadata = await verify.get<{ next_id: string }>(
        'SELECT next_id FROM durable_metadata WHERE singleton = 1',
      );
      expect(Number(metadata?.next_id)).toBeGreaterThan(1);
      await verify.close();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('Router 软压缩跟随 272K 受控策略与配置开关，不再在 28K 提前抢压', async () => {
    let messageChars = 150_000; // ~50K tokens: > 28K old cap, < 222_848 Router background line
    const compact = vi.fn(async () => 'compact-1');
    const conversation = {
      context: vi.fn(async () => ({
        entries: [{ id: 1 as never, kind: 'pi.user' }],
        messages: [{ role: 'user', content: 'x'.repeat(messageChars) }],
      })),
      submit: vi.fn(async () => ({ wait: async () => ({ status: 'done' }) })),
      compact,
    } as unknown as Conversation;

    let enabled = true;
    const session = new RouterSession({
      harness: async () =>
        ({
          root: async () => conversation,
          waitForTask: async () => ({}),
        }) as unknown as HarnessType,
      context: async () => ({}),
      model: () => null,
      thinking: () => 'low',
      cwd: () => '.',
      contextWindow: () => 1_000_000,
      compaction: () => ({
        enabled,
        reserveTokens: 16_384,
        keepRecentTokens: 20_000,
        backgroundTokens: 32_768,
        safetyMarginPercent: 15,
      }),
    });

    await session.deliver('第一轮');
    expect(compact).not.toHaveBeenCalled();

    // Exceed Router background trigger (272_000 - 16_384 - 32_768 = 222_848 tokens)
    messageChars = 690_000; // ~230K tokens
    enabled = false;
    await session.deliver('禁用时不应自动压缩');
    expect(compact).not.toHaveBeenCalled();

    enabled = true;
    await session.deliver('达到 272K 后台线后压缩');
    await vi.waitFor(() => expect(compact).toHaveBeenCalledTimes(1));
  });

  it('Router 优先以 assistant 真实 usage 估算上下文，不因 JSON 字符偏长误触发早压', async () => {
    let usageCacheRead = 45_568;
    let usageInput = 109;
    const compact = vi.fn(async () => 'compact-usage');
    const conversation = {
      context: vi.fn(async () => ({
        entries: [
          { id: 1 as never, kind: 'pi.user' },
          { id: 2 as never, kind: 'pi.assistant' },
        ],
        messages: [
          // 原始字符数高达 270K（按 /3 误算为 ~90K，高于 128K 模型的 78.8K 后台压缩线），
          // 但最新 assistant usage 明确报告真实仅 45.7K token。
          { role: 'user', content: '汉'.repeat(270_000) },
          {
            role: 'assistant',
            content: [{ type: 'text', text: '已收到，正在处理' }],
            api: 'openai-completions',
            provider: 'wordless',
            model: 'kimi-k3.2-flash',
            usage: {
              input: usageInput,
              cacheRead: usageCacheRead,
              cacheWrite: 0,
              output: 50,
              totalTokens: usageInput + usageCacheRead + 50,
              cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
            },
            stopReason: 'stop',
            timestamp: 1,
          },
        ],
      })),
      submit: vi.fn(async () => ({ wait: async () => ({ status: 'done' }) })),
      compact,
    } as unknown as Conversation;

    const session = new RouterSession({
      harness: async () =>
        ({
          root: async () => conversation,
          waitForTask: async () => ({}),
        }) as unknown as HarnessType,
      context: async () => ({}),
      model: () => null,
      thinking: () => 'low',
      cwd: () => '.',
      contextWindow: () => 128_000,
      compaction: () => ({
        enabled: true,
        reserveTokens: 16_384,
        keepRecentTokens: 20_000,
        backgroundTokens: 32_768,
        safetyMarginPercent: 15,
      }),
    });

    await session.deliver('真实仅 45.7K 不应误压缩');
    expect(compact).not.toHaveBeenCalled();

    // 当真实 usage 确实超过 128K 模型的后台线（128000 - 16384 - 32768 = 78848）时才触发压缩
    usageCacheRead = 78_000;
    usageInput = 2_000;
    await session.deliver('真实超线后正常触发压缩');
    await vi.waitFor(() => expect(compact).toHaveBeenCalledTimes(1));
  });

  it('skips redundant conversation.configure calls when model/thinking/cwd/hiddenTools are unchanged', async () => {
    const configure = vi.fn(async () => undefined);
    const conversation = {
      configure,
      entries: vi.fn(async () => ({ items: [{ id: 10 as never }] })),
      submit: vi.fn(async () => ({ wait: async () => ({ status: 'done' }) })),
    } as unknown as Conversation;

    let thinking = 'low';
    const session = new RouterSession({
      harness: async () => ({ root: async () => conversation } as unknown as HarnessType),
      context: async () => ({}),
      model: () => ({ providerId: 'wordless', modelId: 'claude-sonnet-4-6' }),
      thinking: () => thinking,
      cwd: () => '/ws',
    });

    await session.deliver('first');
    await session.deliver('second');
    expect(configure).toHaveBeenCalledTimes(1);

    thinking = 'medium';
    await session.deliver('third');
    expect(configure).toHaveBeenCalledTimes(2);
  });

  it('extractAssistantAnswer 无损提取纯文本并在终止工具轮次抑制前导文本', () => {
    expect(
      extractAssistantAnswer({
        model: [
          {
            role: 'assistant',
            stopReason: 'stop',
            content: [
              { type: 'thinking', thinking: '内部思考不应输出' },
              { type: 'text', text: '第一段\n' },
              { type: 'text', text: '第二段结尾。' },
            ],
          },
        ],
      }),
    ).toEqual({
      text: '第一段\n第二段结尾。',
      isToolRound: false,
      stopReason: 'stop',
    });

    expect(
      extractAssistantAnswer({
        model: [
          {
            role: 'assistant',
            stopReason: 'toolUse',
            content: [
              { type: 'text', text: '我先帮您开启后台任务。' },
              { type: 'toolCall', id: 'call-1', name: 'open_line_of_work', arguments: {} },
            ],
          },
        ],
      }),
    ).toEqual({
      text: '',
      isToolRound: true,
      stopReason: 'toolUse',
    });

    expect(
      extractAssistantAnswer({
        model: [
          {
            role: 'assistant',
            stopReason: 'length',
            content: [{ type: 'text', text: '被输出上限截断的正文' }],
          },
        ],
      }),
    ).toEqual({
      text: '被输出上限截断的正文',
      isToolRound: false,
      stopReason: 'length',
    });

    expect(extractAssistantAnswer(undefined)).toBeNull();
    expect(extractAssistantAnswer({ model: [{ role: 'user', content: 'hi' }] })).toBeNull();
  });

  it('settled 含 answer 条目时通过单行 entries 读取权威回答，不依赖 conversation.watch', async () => {
    const watch = vi.fn();
    const conversation = {
      watch,
      entries: vi.fn(async () => ({
        items: [
          {
            id: 42 as never,
            conversationId: 1 as never,
            kind: 'pi.assistant',
            model: [
              {
                role: 'assistant',
                stopReason: 'stop',
                content: [{ type: 'text', text: '好的' }],
              },
            ],
          },
        ],
      })),
      submit: vi.fn(async () => ({
        wait: async () => ({ type: 'input', status: 'done', entry: 41, answer: 42 }),
      })),
    } as unknown as Conversation;

    const session = new RouterSession({
      harness: async () => ({ root: async () => conversation } as unknown as HarnessType),
      context: async () => ({}),
      model: () => null,
      thinking: () => 'low',
      cwd: () => '.',
    });

    await expect(session.deliver('再来一次')).resolves.toBe('好的');
    expect(watch).not.toHaveBeenCalled();
  });
});

describe('RouterSession 权威结果读取与防尾部截断（真实 Harness）', () => {
  const TEST_PROVIDER = 'test-stream';
  const TEST_MODEL_ID = 'test-router-model';

  function buildAssistantMessage(
    content: AssistantMessage['content'],
    stopReason: AssistantMessage['stopReason'] = 'stop',
  ): AssistantMessage {
    return {
      role: 'assistant',
      content,
      api: 'openai-completions',
      provider: TEST_PROVIDER,
      model: TEST_MODEL_ID,
      usage: {
        input: 10,
        output: 20,
        cacheRead: 0,
        cacheWrite: 0,
        totalTokens: 30,
        cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
      },
      stopReason,
      timestamp: Date.now(),
    };
  }

  function createTestModel(): Model<'openai-completions'> {
    return {
      id: TEST_MODEL_ID,
      name: TEST_MODEL_ID,
      api: 'openai-completions',
      provider: TEST_PROVIDER,
      baseUrl: 'https://example.invalid/v1',
      input: ['text'],
      reasoning: false,
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
      contextWindow: 128_000,
      maxTokens: 16_000,
    };
  }

  async function withHarnessSession(
    options: {
      streamStep: () => ReturnType<typeof createAssistantMessageEventStream>;
      extraExtension?: ReturnType<typeof defineExtension>;
      onTextDelta?: (delta: string) => void;
      onTurn?: (info: { ok: boolean; error?: string; stopReason?: string }) => void;
    },
    run: (session: RouterSession, harness: HarnessType) => Promise<void>,
  ): Promise<void> {
    const dir = mkdtempSync(path.join(tmpdir(), 'opc-router-session-live-'));
    const registry = createRegistry();
    if (options.extraExtension) {
      registry.install(options.extraExtension);
    }
    const provider = createProvider({
      id: TEST_PROVIDER,
      name: TEST_PROVIDER,
      auth: {
        apiKey: {
          name: 'Test Key',
          resolve: async () => ({ auth: { apiKey: 'test-key' }, source: 'test' }),
        },
      },
      models: [createTestModel()],
      api: {
        stream: () => options.streamStep(),
        streamSimple: () => options.streamStep(),
      },
    });
    const baseModels = createModels();
    baseModels.setProvider(provider);
    const tracker = createRouterStreamTracker({
      ...(options.onTextDelta ? { onTextDelta: options.onTextDelta } : {}),
    });
    const models = wrapModelsForRouterStream(baseModels, tracker);
    const harness = await Harness.open(
      await openRouterStorage(path.join(dir, 'router.sqlite')),
      {
        models,
        registry,
        settings: () => ({
          progress: { partialIntervalMs: 1_000, outputIntervalMs: 500, persistWithinMs: 5_000 },
        }),
      },
      BACKGROUND_CONTEXT,
    );
    try {
      const session = new RouterSession({
        harness: async () => harness,
        context: async () => BACKGROUND_CONTEXT,
        model: () => ({ providerId: TEST_PROVIDER, modelId: TEST_MODEL_ID }),
        thinking: () => 'off',
        cwd: () => dir,
        ...(options.onTurn ? { onTurn: options.onTurn } : {}),
      });
      await run(session, harness);
      await harness.waitForIdle(BACKGROUND_CONTEXT);
    } finally {
      await harness.close(BACKGROUND_CONTEXT);
      rmSync(dir, { recursive: true, force: true });
    }
  }

  it('在放宽 pi.live 节流（1000ms）下仍实时收到所有流式分片且返回完整权威正文', async () => {
    const chunk1 = '前半段内容，立刻直出；';
    const chunk2 = '最后分片也零延迟实时直出。';
    const fullText = `${chunk1}${chunk2}`;

    const observedDeltas: string[] = [];

    await withHarnessSession(
      {
        onTextDelta: (delta) => {
          observedDeltas.push(delta);
        },
        streamStep: () => {
          const stream = createAssistantMessageEventStream();
          const finalMessage = buildAssistantMessage([{ type: 'text', text: fullText }], 'stop');
          const partial = buildAssistantMessage([{ type: 'text', text: '' }], 'pending');
          queueMicrotask(() => {
            stream.push({ type: 'start', partial: structuredClone(partial) });
            partial.content = [{ type: 'text', text: '' }];
            stream.push({ type: 'text_start', contentIndex: 0, partial: structuredClone(partial) });
            partial.content = [{ type: 'text', text: chunk1 }];
            stream.push({
              type: 'text_delta',
              contentIndex: 0,
              delta: chunk1,
              partial: structuredClone(partial),
            });
            partial.content = [{ type: 'text', text: fullText }];
            stream.push({
              type: 'text_delta',
              contentIndex: 0,
              delta: chunk2,
              partial: structuredClone(partial),
            });
            stream.push({
              type: 'text_end',
              contentIndex: 0,
              content: fullText,
              partial: structuredClone(partial),
            });
            stream.push({ type: 'done', reason: 'stop', message: finalMessage });
            stream.end(finalMessage);
          });
          return stream;
        },
      },
      async (session) => {
        const result = await session.deliver('请回复一段完整的话');
        expect(observedDeltas).toEqual([chunk1, chunk2]);
        expect(result).toBe(fullText);
      },
    );
  }, 15_000);

  it('在极快结束的短答复中仍同时收到实时 delta 并返回完整文本', async () => {
    const fullText = 'OK，已收到。';
    const onTextDelta = vi.fn();

    await withHarnessSession(
      {
        onTextDelta,
        streamStep: () => {
          const stream = createAssistantMessageEventStream();
          const finalMessage = buildAssistantMessage([{ type: 'text', text: fullText }], 'stop');
          const partial = buildAssistantMessage([{ type: 'text', text: '' }], 'pending');
          queueMicrotask(() => {
            stream.push({ type: 'start', partial: structuredClone(partial) });
            partial.content = [{ type: 'text', text: '' }];
            stream.push({ type: 'text_start', contentIndex: 0, partial: structuredClone(partial) });
            partial.content = [{ type: 'text', text: fullText }];
            stream.push({
              type: 'text_delta',
              contentIndex: 0,
              delta: fullText,
              partial: structuredClone(partial),
            });
            stream.push({
              type: 'text_end',
              contentIndex: 0,
              content: fullText,
              partial: structuredClone(partial),
            });
            stream.push({ type: 'done', reason: 'stop', message: finalMessage });
            stream.end(finalMessage);
          });
          return stream;
        },
      },
      async (session) => {
        const result = await session.deliver('快速确认');
        expect(onTextDelta).toHaveBeenCalledWith(fullText);
        expect(result).toBe(fullText);
      },
    );
  }, 15_000);

  it('连续两轮返回完全相同短句时不会把第二轮误过滤为空', async () => {
    const identical = '好的';
    let callCount = 0;

    await withHarnessSession(
      {
        onTextDelta: () => undefined,
        streamStep: () => {
          callCount += 1;
          const stream = createAssistantMessageEventStream();
          const finalMessage = buildAssistantMessage([{ type: 'text', text: identical }], 'stop');
          const partial = buildAssistantMessage([{ type: 'text', text: '' }], 'pending');
          queueMicrotask(() => {
            stream.push({ type: 'start', partial: structuredClone(partial) });
            partial.content = [{ type: 'text', text: '' }];
            stream.push({ type: 'text_start', contentIndex: 0, partial: structuredClone(partial) });
            partial.content = [{ type: 'text', text: identical }];
            stream.push({
              type: 'text_delta',
              contentIndex: 0,
              delta: identical,
              partial: structuredClone(partial),
            });
            stream.push({
              type: 'text_end',
              contentIndex: 0,
              content: identical,
              partial: structuredClone(partial),
            });
            stream.push({ type: 'done', reason: 'stop', message: finalMessage });
            stream.end(finalMessage);
          });
          return stream;
        },
      },
      async (session) => {
        expect(await session.deliver('第一句')).toBe(identical);
        expect(await session.deliver('第二句')).toBe(identical);
        expect(callCount).toBe(2);
      },
    );
  }, 15_000);

  it('工具轮次通过 control.terminate=true 结束时不会泄漏工具调用前导文本', async () => {
    const toolExtension = defineExtension({
      name: 'test.terminate-tool',
      tools: [
        defineTool({
          name: 'finish_action',
          description: 'terminating tool',
          parameters: Type.Object({}),
          execute: async () => ({
            output: [{ type: 'text', text: 'done' }],
            control: { terminate: true },
          }),
        }),
      ],
    });

    await withHarnessSession(
      {
        extraExtension: toolExtension,
        streamStep: () => {
          const stream = createAssistantMessageEventStream();
          const finalMessage = buildAssistantMessage(
            [
              { type: 'text', text: '我先启动后台任务' },
              { type: 'toolCall', id: 'tc-1', name: 'finish_action', arguments: {} },
            ],
            'toolUse',
          );
          const partial = buildAssistantMessage([{ type: 'text', text: '' }], 'pending');
          queueMicrotask(() => {
            stream.push({ type: 'start', partial: structuredClone(partial) });
            partial.content = [
              { type: 'text', text: '我先启动后台任务' },
              { type: 'toolCall', id: 'tc-1', name: 'finish_action', arguments: {} },
            ];
            stream.push({ type: 'done', reason: 'toolUse', message: finalMessage });
            stream.end(finalMessage);
          });
          return stream;
        },
      },
      async (session) => {
        const result = await session.deliver('执行一个终止工具');
        expect(result).toBe('');
      },
    );
  }, 15_000);

  it('模型触达输出上限（stopReason=length）时向 onTurn 透传 stopReason 且返回已生成正文', async () => {
    const partialText = '未完待续的一段输出';
    const onTurn = vi.fn();

    await withHarnessSession(
      {
        onTurn,
        streamStep: () => {
          const stream = createAssistantMessageEventStream();
          const finalMessage = buildAssistantMessage([{ type: 'text', text: partialText }], 'length');
          const partial = buildAssistantMessage([{ type: 'text', text: '' }], 'pending');
          queueMicrotask(() => {
            stream.push({ type: 'start', partial: structuredClone(partial) });
            partial.content = [{ type: 'text', text: partialText }];
            stream.push({
              type: 'text_delta',
              contentIndex: 0,
              delta: partialText,
              partial: structuredClone(partial),
            });
            stream.push({ type: 'done', reason: 'length', message: finalMessage });
            stream.end(finalMessage);
          });
          return stream;
        },
      },
      async (session) => {
        const result = await session.deliver('生成长输出');
        expect(result).toBe(partialText);
        expect(onTurn).toHaveBeenCalledWith({ ok: true, stopReason: 'length' });
      },
    );
  }, 15_000);
});
