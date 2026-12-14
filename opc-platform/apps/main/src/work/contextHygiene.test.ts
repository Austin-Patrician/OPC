import type { ContextView, EntryId } from '@earendil-works/pi-durable';
import type { CompactionSettings, ProviderConfig } from '@opc/shared/domain';
import { describe, expect, it } from 'vitest';
import {
  buildCrossTurnImageEvictionEdits,
  buildRouterCompactionSettings,
  buildWorkerCompactionSettings,
  capWorkerThinkingLevel,
  createWorkerContextHygieneExtension,
  estimateActiveContextTokens,
  pruneToolImagesInMessages,
  type ContextMessage,
} from './contextHygiene';

function assistantToolCall(id: string, path: string): ContextMessage {
  return {
    role: 'assistant',
    content: [{ type: 'toolCall', id, name: 'read', arguments: { path } }],
    api: 'openai-completions',
    provider: 'p',
    model: 'm',
    usage: {
      input: 100,
      output: 20,
      cacheRead: 0,
      cacheWrite: 0,
      totalTokens: 120,
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
    },
    stopReason: 'toolUse',
    timestamp: 1,
  };
}

function toolResultWithImage(toolCallId: string, base64Len = 100_000): ContextMessage {
  return {
    role: 'toolResult',
    toolCallId,
    toolName: 'read',
    content: [{ type: 'image', data: 'a'.repeat(base64Len), mimeType: 'image/png' }],
    isError: false,
    timestamp: 2,
  };
}

function userWithImage(base64Len = 100_000): ContextMessage {
  return {
    role: 'user',
    content: [
      { type: 'text', text: '看看这张参考图' },
      { type: 'image', data: 'u'.repeat(base64Len), mimeType: 'image/png' },
    ],
    timestamp: 0,
  };
}

describe('worker contextHygiene', () => {
  it('pruneToolImagesInMessages 在图片数未超过阈值且总字节满足预算时原样返回 undefined', () => {
    const messages: ContextMessage[] = [
      assistantToolCall('c1', 'output/p1.png'),
      toolResultWithImage('c1', 100_000),
      assistantToolCall('c2', 'output/p2.png'),
      toolResultWithImage('c2', 100_000),
    ];

    expect(pruneToolImagesInMessages(messages)).toBeUndefined();
    // 原消息内容未被原地修改
    expect((messages[1] as Extract<ContextMessage, { role: 'toolResult' }>).content[0]?.type).toBe('image');
  });

  it('pruneToolImagesInMessages 默认高水位（<=5 张且未超字节预算）下不改写历史以保护前缀缓存', () => {
    const messages: ContextMessage[] = [
      userWithImage(250_000),
      assistantToolCall('c1', 'output/p1.png'),
      toolResultWithImage('c1', 120_000),
      assistantToolCall('c2', 'output/p2.png'),
      toolResultWithImage('c2', 120_000),
      assistantToolCall('c3', 'output/p3.png'),
      toolResultWithImage('c3', 120_000),
      assistantToolCall('c4', 'output/p4.png'),
      toolResultWithImage('c4', 120_000),
      assistantToolCall('c5', 'output/p5.png'),
      toolResultWithImage('c5', 120_000),
    ];

    expect(pruneToolImagesInMessages(messages)).toBeUndefined();
  });

  it('pruneToolImagesInMessages 达到第 6 张图时一次性批量卸载前 4 张，第 7~9 张保持同一前缀不变，且绝不触碰 user 消息附件图', () => {
    const buildHistory = (count: number): ContextMessage[] => {
      const list: ContextMessage[] = [userWithImage(250_000)];
      for (let i = 1; i <= count; i += 1) {
        list.push(assistantToolCall(`c${i}`, `output/p${i}.png`));
        list.push(toolResultWithImage(`c${i}`, 120_000));
      }
      return list;
    };

    const pruned6 = pruneToolImagesInMessages(buildHistory(6))!;
    expect(pruned6).toBeDefined();
    // user 附件图完整保留
    expect((pruned6[0] as Extract<ContextMessage, { role: 'user' }>).content[1]).toMatchObject({
      type: 'image',
    });
    // 前 4 张（c1..c4）批量替换为占位文本，c5..c6 保留
    for (let i = 1; i <= 4; i += 1) {
      const content = (pruned6[i * 2] as Extract<ContextMessage, { role: 'toolResult' }>).content;
      expect(content[0]).toMatchObject({ type: 'text' });
      expect((content[0] as { text: string }).text).toContain(`output/p${i}.png`);
    }
    expect((pruned6[10] as Extract<ContextMessage, { role: 'toolResult' }>).content[0]?.type).toBe('image');
    expect((pruned6[12] as Extract<ContextMessage, { role: 'toolResult' }>).content[0]?.type).toBe('image');

    // 第 7 张图到来时，前 6 张的序列化前缀与第 6 轮完全一致（不重复改写 c5），保障缓存命中
    const pruned7 = pruneToolImagesInMessages(buildHistory(7))!;
    expect(pruned7.slice(0, pruned6.length)).toEqual(pruned6);
    expect((pruned7[14] as Extract<ContextMessage, { role: 'toolResult' }>).content[0]?.type).toBe('image');

    // 第 10 张图到来时，进入下一批次卸载前 8 张（保留 c9, c10）
    const pruned10 = pruneToolImagesInMessages(buildHistory(10))!;
    expect((pruned10[16] as Extract<ContextMessage, { role: 'toolResult' }>).content[0]?.type).toBe('text');
    expect((pruned10[18] as Extract<ContextMessage, { role: 'toolResult' }>).content[0]?.type).toBe('image');
    expect((pruned10[20] as Extract<ContextMessage, { role: 'toolResult' }>).content[0]?.type).toBe('image');
  });

  it('pruneToolImagesInMessages 超过字节硬预算时保底卸载最旧图片，仅保留最新可容纳图片', () => {
    const messages: ContextMessage[] = [
      assistantToolCall('c1', 'output/p1.png'),
      toolResultWithImage('c1', 1_500_000),
      assistantToolCall('c2', 'output/p2.png'),
      toolResultWithImage('c2', 1_500_000),
    ];

    const pruned = pruneToolImagesInMessages(messages);
    expect(pruned).toBeDefined();
    expect((pruned![1] as Extract<ContextMessage, { role: 'toolResult' }>).content[0]?.type).toBe('text');
    expect((pruned![3] as Extract<ContextMessage, { role: 'toolResult' }>).content[0]?.type).toBe('image');
  });

  it('createWorkerContextHygieneExtension 通过 beforeRequest hook 应用裁剪', async () => {
    const ext = createWorkerContextHygieneExtension({ maxImages: 1 });
    const hookDef = ext.hooks?.[0] as {
      handlers: { beforeRequest: (req: { messages: ContextMessage[] }) => { messages: ContextMessage[] } | undefined };
    };
    const messages: ContextMessage[] = [
      assistantToolCall('c1', 'output/p1.png'),
      toolResultWithImage('c1', 50_000),
      assistantToolCall('c2', 'output/p2.png'),
      toolResultWithImage('c2', 50_000),
    ];

    const res = hookDef.handlers.beforeRequest({ messages });
    expect(res?.messages).toBeDefined();
    expect((res!.messages[1] as Extract<ContextMessage, { role: 'toolResult' }>).content[0]?.type).toBe('text');
    expect((res!.messages[3] as Extract<ContextMessage, { role: 'toolResult' }>).content[0]?.type).toBe('image');
  });

  it('buildCrossTurnImageEvictionEdits 按 contributions 识别并卸载上一轮工具图片，跳过已卸载条目', () => {
    const call1 = assistantToolCall('c1', 'output/preview/page_1.png');
    const tr1 = toolResultWithImage('c1', 80_000);
    const alreadyReplaced: ContextMessage = {
      role: 'toolResult',
      toolCallId: 'c0',
      toolName: 'read',
      content: [{ type: 'text', text: '[上一轮任务已查看的图片已卸载]' }],
      isError: false,
      timestamp: 1,
    };

    const view: ContextView = {
      head: undefined,
      entries: [
        // 原始 entry.model 里仍带着 image，但 contributions[0] 已被旧 ContextEdit 替换成纯文本
        { id: 10 as EntryId, conversationId: 1 as never, kind: 'pi.tool-result', model: [tr1] },
        { id: 11 as EntryId, conversationId: 1 as never, kind: 'pi.assistant', model: [call1] },
        { id: 12 as EntryId, conversationId: 1 as never, kind: 'pi.tool-result', model: [tr1] },
      ],
      contributions: [[alreadyReplaced], [call1], [tr1]],
      messages: [alreadyReplaced, call1, tr1],
    };

    const edits = buildCrossTurnImageEvictionEdits(view);
    expect(edits).toHaveLength(1);
    expect(edits[0]?.target).toBe(12);
    expect(edits[0]?.action).toBe('replace');
    if (edits[0]?.action === 'replace') {
      const replaced = edits[0].messages[0] as Extract<ContextMessage, { role: 'toolResult' }>;
      expect(replaced.toolCallId).toBe('c1');
      expect(replaced.content[0]).toMatchObject({ type: 'text' });
      expect((replaced.content[0] as { text: string }).text).toContain('output/preview/page_1.png');
    }
  });

  it('estimateActiveContextTokens 结合最近 usage 与后续图片固定估算 token，不被 base64 字符数放大', () => {
    const view: ContextView = {
      head: undefined,
      entries: [],
      contributions: [],
      messages: [
        {
          role: 'assistant',
          content: [{ type: 'toolCall', id: 'c1', name: 'read', arguments: { path: 'a.png' } }],
          api: 'openai-completions',
          provider: 'p',
          model: 'm',
          usage: {
            input: 30_000,
            cacheRead: 10_000,
            output: 500,
            cacheWrite: 0,
            totalTokens: 40_500,
            cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
          },
          stopReason: 'toolUse',
          timestamp: 1,
        },
        toolResultWithImage('c1', 1_200_000),
      ],
    };

    const tokens = estimateActiveContextTokens(view);
    // 40500 + 24 + 1600 = 42124，而不会错误算成 40500 + 400000
    expect(tokens).toBeGreaterThan(40_500);
    expect(tokens).toBeLessThan(45_000);
  });

  it('buildWorkerCompactionSettings 按真实窗口 + 安全留白与页面参数计算 Worker 覆盖，不再硬锁 90K', () => {
    const base: CompactionSettings = {
      enabled: true,
      reserveTokens: 16_384,
      keepRecentTokens: 20_000,
      backgroundTokens: 32_768,
      safetyMarginPercent: 15,
    };
    const providers: ProviderConfig[] = [
      {
        id: 'relay',
        name: 'Relay',
        baseUrl: 'https://example.com',
        api: 'openai-completions',
        isCustom: true,
        hasKey: true,
        updatedAt: 0,
        models: [
          { id: 'claude-opus-5', name: 'Claude', capability: 'chat', contextWindow: 1_000_000 },
          { id: 'gpt-6-sol', name: 'GPT6', capability: 'chat', contextWindow: 272_000 },
          { id: 'small-128k', name: 'Small', capability: 'chat', contextWindow: 128_000 },
          { id: 'unset-zero', name: 'Manual', capability: 'chat', contextWindow: 0 },
        ],
      },
    ];

    const result = buildWorkerCompactionSettings(base, providers);
    expect(result.reserveTokens).toBe(16_384);
    expect(result.backgroundTokens).toBe(32_768);
    expect(result.modelOverrides?.['relay/small-128k']).toBeUndefined();
    expect(result.modelOverrides?.['relay/unset-zero']).toBeUndefined();

    const claudeOverride = result.modelOverrides?.['relay/claude-opus-5'];
    expect(claudeOverride?.reserveTokens).toBe(16_384 + 150_000);
    expect(claudeOverride?.backgroundTokens).toBeUndefined();
    const blocking1m = 1_000_000 - (claudeOverride?.reserveTokens ?? 0);
    const background1m = blocking1m - (result.backgroundTokens ?? 0);
    expect(blocking1m).toBe(833_616);
    expect(blocking1m).toBeLessThan(900_000);
    expect(background1m).toBe(800_848);

    const gpt6Override = result.modelOverrides?.['relay/gpt-6-sol'];
    expect(gpt6Override?.reserveTokens).toBe(16_384 + Math.round(272_000 * 0.15));

    // 用户调高 backgroundTokens 时 1:1 提前触发
    const tuned = buildWorkerCompactionSettings({ ...base, backgroundTokens: 120_000 }, providers);
    expect(tuned.backgroundTokens).toBe(120_000);
    expect(1_000_000 - (tuned.modelOverrides?.['relay/claude-opus-5']?.reserveTokens ?? 0) - 120_000).toBe(
      713_616,
    );
  });

  it('buildWorkerCompactionSettings 在禁用压缩时清空覆盖；backgroundTokens=0 仍保留安全留白阻塞线', () => {
    const providers: ProviderConfig[] = [
      {
        id: 'relay',
        name: 'Relay',
        baseUrl: 'https://example.com',
        api: 'openai-completions',
        isCustom: true,
        hasKey: true,
        updatedAt: 0,
        models: [{ id: 'big', name: 'Big', capability: 'chat', contextWindow: 1_000_000 }],
      },
    ];

    expect(
      buildWorkerCompactionSettings(
        {
          enabled: false,
          reserveTokens: 16_384,
          keepRecentTokens: 20_000,
          backgroundTokens: 32_768,
          safetyMarginPercent: 15,
        },
        providers,
      ).modelOverrides,
    ).toBeUndefined();

    const blockingOnly = buildWorkerCompactionSettings(
      {
        enabled: true,
        reserveTokens: 16_384,
        keepRecentTokens: 20_000,
        backgroundTokens: 0,
        safetyMarginPercent: 15,
      },
      providers,
    );
    expect(blockingOnly.backgroundTokens).toBe(0);
    expect(blockingOnly.modelOverrides?.['relay/big']?.reserveTokens).toBe(166_384);
  });

  it('buildRouterCompactionSettings 将 >272K 模型约束在 272K 有效上限内', () => {
    const base: CompactionSettings = {
      enabled: true,
      reserveTokens: 16_384,
      keepRecentTokens: 20_000,
      backgroundTokens: 32_768,
      safetyMarginPercent: 15,
    };
    const providers: ProviderConfig[] = [
      {
        id: 'relay',
        name: 'Relay',
        baseUrl: 'https://example.com',
        api: 'openai-completions',
        isCustom: true,
        hasKey: true,
        updatedAt: 0,
        models: [
          { id: 'big-1m', name: '1M', capability: 'chat', contextWindow: 1_000_000 },
          { id: 'gpt-6-sol', name: 'GPT6', capability: 'chat', contextWindow: 272_000 },
        ],
      },
    ];

    const result = buildRouterCompactionSettings(base, providers);
    expect(result.modelOverrides?.['relay/gpt-6-sol']).toBeUndefined();
    const override = result.modelOverrides?.['relay/big-1m'];
    expect(1_000_000 - (override?.reserveTokens ?? 0)).toBe(272_000 - 16_384);
  });

  it('capWorkerThinkingLevel 将 high/xhigh/max 限制为 medium，保留 low/minimal/off 并支持 uncap', () => {
    expect(capWorkerThinkingLevel('high')).toBe('medium');
    expect(capWorkerThinkingLevel('xhigh')).toBe('medium');
    expect(capWorkerThinkingLevel('max')).toBe('medium');
    expect(capWorkerThinkingLevel('medium')).toBe('medium');
    expect(capWorkerThinkingLevel('low')).toBe('low');
    expect(capWorkerThinkingLevel('minimal')).toBe('minimal');
    expect(capWorkerThinkingLevel('off')).toBe('off');
    expect(capWorkerThinkingLevel('high', { uncap: true })).toBe('high');
  });
});
