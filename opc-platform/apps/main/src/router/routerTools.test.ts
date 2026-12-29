import { createRegistry } from '@earendil-works/pi-durable';
import { describe, expect, it } from 'vitest';
import type { ChatContentBlock, RealtimeFlow, RealtimeFlowSpec, RouterResponse, TodoItem } from '@opc/shared/domain';
import type { RouterToolDeps } from './routerTools';
import { createRouterTools } from './routerTools';
import type { RouterWorkerCapability } from './routerCapabilities';

/**
 * Router 的工具带。
 *
 * 这里锁的是 §2.1 那条边界：**Router 是序点，不是人手**。它没有 bash、没有
 * 文件读写——如果哪天有人图省事把它和执行体的注册表合并，这个用例会先炸。
 *
 * 它也锁 Router 唯一的外观信道：只有 `reply_to_user` 能让你看见它。没有这个
 * 约束，Router 的推理很容易漏进聊天，v1 的"单会话阻塞"就是这么回来的。
 */
function host(
  overrides: {
    steerLine?: () => Promise<{ ok: boolean; reason?: string; live: number; queued: number }>;
    reply?: (text: string, target?: string, content?: ChatContentBlock[]) => void;
    workerCapabilities?: () => readonly RouterWorkerCapability[] | Promise<readonly RouterWorkerCapability[]>;
    schedules?: RouterToolDeps['schedules'];
    todos?: RouterToolDeps['todos'];
    realtimeFlows?: RouterToolDeps['realtimeFlows'];
  } = {},
) {
  const calls: string[] = [];
  const replies: string[] = [];
  const steered: string[] = [];
  const remembered: string[] = [];
  const forgotten: string[] = [];
  const extension = createRouterTools({
    openLine: (input) => {
      calls.push(`open:${input.contract.objective}`);
      return { ok: true, threadId: 'th-1', workerId: 'w-1', taskId: 'task-1' };
    },
    reply: (response: string | RouterResponse, target, content) => {
      const text = typeof response === 'string'
        ? response
        : response.blocks.filter((block): block is Extract<ChatContentBlock, { type: 'markdown' }> => block.type === 'markdown').map((block) => block.text).join('\n\n');
      replies.push(text);
      overrides.reply?.(text, target, content);
    },
    recall: (id) => `thread ${id}`,
    lines: () => [
      {
        threadId: 'th-1',
        title: '整理财报',
        state: 'running',
        attention: 'silent',
        lastActivityAt: 0,
        latestReport: null,
      },
    ],
    steerLine:
      overrides.steerLine ??
      ((threadId) => {
        steered.push(threadId);
        return Promise.resolve({ ok: true, live: 1, queued: 0 });
      }),
    askUser: () => ({ ok: true }),
    closeLine: () => ({ ok: true }),
    remember: (text, options) => {
      remembered.push(options?.standing ? `[常驻] ${text}` : text);
      return Promise.resolve({ ok: true, id: 'mem-1' });
    },
    forget: (id) => {
      forgotten.push(id);
      return Promise.resolve({ ok: id.startsWith('mem-') });
    },
    recallMemory: (query) =>
      Promise.resolve(
        query.includes('没有')
          ? { ok: true, items: [] }
          : {
              ok: true,
              items: [
                {
                  id: 'mem-1',
                  kind: 'preference',
                  content: '他说文档放 README 里',
                  createdAt: 1_700_000_000_000,
                  sourceType: 'consolidation',
                  relevance: 0.4,
                },
              ],
            },
      ),
    workerCapabilities: overrides.workerCapabilities,
    schedules: overrides.schedules ?? {
      create: (draft) => ({ id: 'schedule-1', title: draft.title, instruction: draft.instruction,
        rule: draft.rule, timezone: draft.timezone ?? 'UTC', status: 'active', nextRunAt: 1,
        lastRunAt: null, createdAt: 1, updatedAt: 1 }),
      list: () => [], update: () => { throw new Error('not implemented'); },
      cancel: () => { throw new Error('not implemented'); },
    },
    ...(overrides.todos ? { todos: overrides.todos } : {}),
    ...(overrides.realtimeFlows ? { realtimeFlows: overrides.realtimeFlows } : {}),
  });
  const registry = createRegistry();
  registry.install(extension);
  return { registry, extension, calls, replies, steered, remembered, forgotten };
}

/** 直接调工具的 execute：这正是模型会做的事。 */
async function run(registry: ReturnType<typeof createRegistry>, name: string, args: unknown) {
  const found = registry
    .snapshot()
    .tools()
    .find((entry) => entry.tool.name === name);
  if (!found) throw new Error(`没有这个工具：${name}`);
  return (
    found.tool as unknown as {
      execute: (
        a: unknown,
      ) => Promise<{ output: { text: string }[]; control?: { terminate?: boolean } }>;
    }
  ).execute(args);
}

describe('Router 的工具带', () => {
  it('协调、记忆与计划工具不包含执行类工具', () => {
    const { registry } = host();
    const names = registry
      .snapshot()
      .tools()
      .map((entry) => entry.tool.name)
      .sort();

    expect(names).toEqual([
      'ask_user',
      'close_line',
      'forget_memory',
      'list_lines',
      'open_line_of_work',
      'recall',
      'recall_memory',
      'remember',
      'reply_to_user',
      'schedule',
      'steer_line',
    ]);

    // §2.1：Router 可以不配备 Bash 工具。这里它是真的没有——不是没调用，是不存在。
    expect(names.some((name) => /bash|shell|write|edit|read_file/i.test(name))).toBe(false);
  });

  it('把内部调度和执行体汇报隔离在用户可见回复之外，并以 delivery 语义协议表达文本优先直出', async () => {
    const { extension, registry } = host();
    const text = await extension.sections![0]!.render({} as never, {} as never);
    expect(text).toContain('不要向用户暴露 thread/worker/task/工具名或内部协议');
    expect(text).toContain('执行体汇报是内部材料');
    expect(text).toContain('不要发开始确认');
    expect(text).toContain('日常确认/状态汇报 1-3 句');
    expect(text).toContain('默认 `"text"`');
    expect(text).toContain('调研/对比/分析直接用结构化 Markdown 展开重点');
    expect(text).toContain('避免机械敷衍');
    expect(text).toContain('禁止只贴表情吞掉动作');
    expect(text).toContain('自动核销');

    const openTool = registry
      .snapshot()
      .tools()
      .find((entry) => entry.tool.name === 'open_line_of_work')?.tool as {
      parameters?: { properties?: Record<string, { description?: string }> };
    };
    const props = openTool?.parameters?.properties ?? {};
    expect(props.objective).toBeDefined();
    expect(props.delivery?.description).toContain('默认 "text"');
    expect(props.expected_files).toBeDefined();
    expect(props.contract).toBeUndefined();
  });

  it('把 Worker 的有效工具作为动态元数据提供给 Router，而不把工具装进 Router', async () => {
    const { extension, registry } = host({
      workerCapabilities: async () => [
        { name: '桌面执行体', template: 'ops', tools: ['desktop_list_apps', 'desktop_snapshot'] },
      ],
    });
    const capabilitySection = extension.sections?.find((section) => section.key === 'worker-capabilities');
    expect(capabilitySection).toBeDefined();
    const text = await capabilitySection!.render({} as never, {} as never);

    expect(text).toContain('桌面执行体 · ops：desktop_list_apps、desktop_snapshot');
    expect(registry.snapshot().tools().map((entry) => entry.tool.name)).not.toContain('desktop_snapshot');
  });

  it('在每次 prompt render 时重新读取 Worker 目录', async () => {
    let revision = 0;
    const { extension } = host({
      workerCapabilities: () => {
        revision += 1;
        return [{ name: `执行体-${revision}`, template: 'ops', tools: ['desktop_snapshot'] }];
      },
    });
    const capabilitySection = extension.sections?.find((section) => section.key === 'worker-capabilities');
    expect(capabilitySection).toBeDefined();
    if (!capabilitySection) throw new Error('缺少 Worker 能力目录 section');

    expect(await capabilitySection.render({} as never, {} as never)).toContain('执行体-1');
    expect(await capabilitySection.render({} as never, {} as never)).toContain('执行体-2');
  });

  it('向 Router 暴露单一 schedule 网关工具（覆盖 create/list/update/cancel 与规则校验）', async () => {
    const created: string[] = [];
    let cancelledId = '';
    const { registry } = host({
      schedules: {
        create: (draft) => {
          created.push(draft.instruction);
          return { id: 'schedule-x', title: draft.title, instruction: draft.instruction, rule: draft.rule,
            timezone: draft.timezone ?? 'Asia/Shanghai', status: 'active', nextRunAt: 1_800_000_000_000,
            lastRunAt: null, createdAt: 1, updatedAt: 1 };
        },
        list: () => [
          {
            id: 'schedule-x',
            title: '看邮件',
            instruction: '检查 Gmail 新邮件',
            rule: { kind: 'daily', time: '09:00' },
            timezone: 'Asia/Shanghai',
            status: 'active',
            nextRunAt: 1_800_000_000_000,
            lastRunAt: null,
            createdAt: 1,
            updatedAt: 1,
          },
        ],
        update: (id, patch) => ({
          id,
          title: patch.title ?? '看邮件',
          instruction: patch.instruction ?? '检查 Gmail 新邮件',
          rule: patch.rule ?? { kind: 'daily', time: '09:00' },
          timezone: patch.timezone ?? 'Asia/Shanghai',
          status: patch.status ?? 'paused',
          nextRunAt: 1_800_000_000_000,
          lastRunAt: null,
          createdAt: 1,
          updatedAt: 2,
        }),
        cancel: (id) => {
          cancelledId = id;
          return {
            id,
            title: '看邮件',
            instruction: '检查 Gmail 新邮件',
            rule: { kind: 'daily', time: '09:00' },
            timezone: 'Asia/Shanghai',
            status: 'cancelled',
            nextRunAt: null,
            lastRunAt: null,
            createdAt: 1,
            updatedAt: 3,
          };
        },
      },
    });
    await run(registry, 'schedule', {
      action: 'create',
      title: '看邮件',
      instruction: '检查 Gmail 新邮件',
      rule: { kind: 'daily', time: '09:00' },
      timezone: 'Asia/Shanghai',
    });
    expect(created).toEqual(['检查 Gmail 新邮件']);

    const badOnce = (await run(registry, 'schedule', {
      action: 'create',
      title: '无时区单次',
      instruction: '提醒',
      rule: { kind: 'once', at: '2026-06-20T09:00:00' },
    })) as { isError?: boolean; output: { text: string }[] };
    expect(badOnce.isError).toBe(true);
    expect(badOnce.output[0]!.text).toContain('时区偏移');

    const listed = await run(registry, 'schedule', { action: 'list' });
    expect(listed.output[0]!.text).toContain('schedule-x');
    expect(listed.output[0]!.text).toContain('看邮件');
    // Default list stays compact without dumping full instruction bodies
    expect(listed.output[0]!.text).not.toContain('检查 Gmail 新邮件');

    const detailed = await run(registry, 'schedule', {
      action: 'list',
      schedule_id: 'schedule-x',
    });
    expect(detailed.output[0]!.text).toContain('检查 Gmail 新邮件');

    const withInstr = await run(registry, 'schedule', {
      action: 'list',
      include_instruction: true,
    });
    expect(withInstr.output[0]!.text).toContain('检查 Gmail 新邮件');

    const updated = await run(registry, 'schedule', {
      action: 'update',
      schedule_id: 'schedule-x',
      status: 'paused',
    });
    expect(updated.output[0]!.text).toContain('paused');

    const cancelled = await run(registry, 'schedule', { action: 'cancel', schedule_id: 'schedule-x' });
    expect(cancelled.output[0]!.text).toContain('已取消');
    expect(cancelledId).toBe('schedule-x');
  });

  it('派活立刻返回 id，不返回任何执行结果', async () => {
    const { registry, calls } = host();
    const result = await run(registry, 'open_line_of_work', {
      objective: '整理 Q3 财报',
      thread_key: 'folder:inbox/q3.md',
    });

    expect(calls).toEqual(['open:整理 Q3 财报']);
    const text = result.output.map((block) => block.text).join('');
    expect(text).toContain('后台任务已启动');
    expect(text).toContain('不要发送开始确认');
    expect(text).not.toContain('th-1');
    expect(text).not.toContain('w-1');
    expect(text).not.toContain('task-1');
    expect(result.control?.terminate).toBe(true);
  });

  it('说话是唯一能让你看见它的动作', async () => {
    const { registry, replies } = host();
    const result = await run(registry, 'reply_to_user', { text: '三条线都在跑。' });
    expect(replies).toEqual(['三条线都在跑。']);
    expect(result.control?.terminate).toBe(true);
  });

  it('按顺序把富媒体内容块交给桌面回复出口，不拼进用户输入文本', async () => {
    const received: ChatContentBlock[][] = [];
    const { registry } = host({ reply: (text, _target, content) => {
      expect(text).toBe('图表在下面');
      if (content) received.push(content);
    } });
    const blocks = [
      { type: 'markdown', text: '先看结论' },
      { type: 'image', url: 'https://example.com/chart.png', alt: '图表' },
    ];
    await run(registry, 'reply_to_user', { text: '图表在下面', content: blocks });
    expect(received).toEqual([[
      { type: 'markdown', text: '先看结论' },
      { type: 'image', source: { type: 'url', url: 'https://example.com/chart.png' }, alt: '图表', title: undefined },
    ]]);
    expect(JSON.stringify(received)).not.toContain('opc-content-envelope');
  });

  it('可以把受信任的原始信道地址交给回复出口', async () => {
    const targets: (string | undefined)[] = [];
    const { registry } = host({ reply: (_text, target) => targets.push(target) });
    await run(registry, 'reply_to_user', { text: '回原处', reply_target: 'github:acme/api#12' });
    expect(targets).toEqual(['github:acme/api#12']);
  });

  it('recall 按 id 往下跳，不需要模型先知道全貌', async () => {
    const { registry } = host();
    const result = await run(registry, 'recall', { id: 'th-1' });
    expect(result.output.map((block) => block.text).join('')).toContain('thread th-1');
  });

  it('list_lines 给出全局：哪条线在动', async () => {
    const { registry } = host();
    const result = await run(registry, 'list_lines', {});
    const text = result.output.map((block) => block.text).join('');
    expect(text).toContain('整理财报');
    expect(text).toContain('running');
  });

  it('改方向走 steer_line，而且如实说这句话落在了哪里', async () => {
    const { registry, steered } = host();
    const result = await run(registry, 'steer_line', { thread_id: 'th-1', note: '用方案 B' });

    expect(steered).toEqual(['th-1']);
    const text = result.output.map((block) => block.text).join('');
    // live > 0：正在跑的活这一轮就能看到。
    expect(text).toContain('正在跑的活');
  });

  it('改不了方向时说清楚为什么，而不是假装带到了', async () => {
    const { registry } = host({
      steerLine: () =>
        Promise.resolve({ ok: false, reason: '这条线上的活已经收尾了', live: 0, queued: 0 }),
    });
    const result = (await run(registry, 'steer_line', { thread_id: 'th-1', note: '换个做法' })) as {
      isError?: boolean;
      output: { text: string }[];
    };

    expect(result.isError).toBe(true);
    expect(result.output.map((block) => block.text).join('')).toContain('已经收尾');
  });

  it('记忆的两个动作：记住一件事，再按一句话回想起来', async () => {
    const { registry, remembered } = host();

    const saved = await run(registry, 'remember', { text: '他说文档放 README 里就够了' });
    expect(remembered).toEqual(['他说文档放 README 里就够了']);
    expect(saved.output.map((block) => block.text).join('')).toContain('记住了');

    const found = await run(registry, 'recall_memory', { query: '文档放哪' });
    expect(found.output.map((block) => block.text).join('')).toContain('README');
  });

  it('常驻约束要显式开口：standing 不设就只是普通记忆', async () => {
    const { registry, remembered } = host();

    await run(registry, 'remember', { text: '回答不要客套' });
    await run(registry, 'remember', { text: '称呼用「你」', standing: true });

    // 常驻层每一轮都进上下文，位置有限——所以它不能是默认行为。
    expect(remembered).toEqual(['回答不要客套', '[常驻] 称呼用「你」']);
  });

  it('撤掉一条记忆：转给服务层，撤回执不撒谎', async () => {
    const { registry, forgotten } = host();

    await run(registry, 'forget_memory', { id: 'mem-1' });
    expect(forgotten).toEqual(['mem-1']);

    const missing = (await run(registry, 'forget_memory', { id: 'not-a-memory' })) as { isError?: boolean };
    expect(missing.isError).toBe(true);
  });

  it('想不起来就说没有，不编造一条', async () => {
    const { registry } = host();
    const result = await run(registry, 'recall_memory', { query: '没有相关的事' });
    expect(result.output.map((block) => block.text).join('')).toBe('没有相关的记录。');
  });

  it('提供泛型实时工作流工具且创建前默认强制干跑探测', async () => {
    const store = new Map<string, RealtimeFlow>();
    let probeShouldFail = true;
    const spec: RealtimeFlowSpec = {
      source: { kind: 'http', url: 'https://example.com/feed', intervalMs: 5_000 },
      extract: { fields: [{ name: 'v', kind: 'json_path', path: '$.v', coerce: 'number' }] },
      evaluate: { op: 'gt', field: 'v', value: 10 },
      reaction: { mode: 'router_analyze', urgency: 'high' },
    };

    const { registry } = host({
      realtimeFlows: {
        test: async () =>
          probeShouldFail
            ? { ok: false, error: '连接超时', warnings: [], latencyMs: 12 }
            : { ok: true, sample: { v: 5 }, matched: false, matchedReasons: [], warnings: [], latencyMs: 10 },
        create: (draft) => {
          const flow: RealtimeFlow = {
            id: 'rt-1',
            title: draft.title,
            status: 'active',
            spec: draft.spec,
            state: {
              lastSample: null,
              prevSample: null,
              isConditionMet: false,
              consecutiveMatches: 0,
              lastCheckedAt: null,
              lastTriggeredAt: null,
              consecutiveErrors: 0,
              lastError: null,
            },
            triggerCount: 0,
            createdAt: 1,
            updatedAt: 1,
          };
          store.set(flow.id, flow);
          return flow;
        },
        list: () => [...store.values()],
        update: (id, patch) => {
          const cur = store.get(id)!;
          const next = { ...cur, ...(patch.title ? { title: patch.title } : {}), ...(patch.status ? { status: patch.status } : {}) };
          store.set(id, next);
          return next;
        },
        pause: (id) => {
          const cur = store.get(id)!;
          const next = { ...cur, status: 'paused' as const };
          store.set(id, next);
          return next;
        },
        delete: (id) => store.delete(id),
      },
    });

    const toolNames = registry.snapshot().tools().map((t) => t.tool.name);
    expect(toolNames).toContain('realtime_flow');
    expect(toolNames).not.toContain('create_realtime_flow');
    expect(toolNames).not.toContain('test_realtime_flow');
    expect(toolNames.some((n) => /bash|shell|write|edit|read_file/i.test(n))).toBe(false);

    // Progressive Disclosure: help returns full spec reference on demand
    const help = await run(registry, 'realtime_flow', { action: 'help' });
    expect(help.output[0]!.text).toContain('RealtimeFlowSpec');
    expect(help.output[0]!.text).toContain('cross_below');

    // Dry-run gate blocks broken spec creation
    const blocked = (await run(registry, 'realtime_flow', {
      action: 'create',
      title: 'Test',
      spec,
    })) as {
      isError?: boolean;
      output: { text: string }[];
    };
    expect(blocked.isError).toBe(true);
    expect(store.size).toBe(0);

    // Passes once dry-run succeeds
    probeShouldFail = false;
    const tested = await run(registry, 'realtime_flow', { action: 'test', spec });
    expect(tested.output[0]!.text).toContain('试跑通过');

    const created = await run(registry, 'realtime_flow', {
      action: 'create',
      title: 'Metric Watch',
      spec,
    });
    expect(created.output[0]!.text).toContain('rt-1');
    expect(store.size).toBe(1);

    const listed = await run(registry, 'realtime_flow', { action: 'list' });
    expect(listed.output[0]!.text).toContain('Metric Watch');

    const paused = await run(registry, 'realtime_flow', { action: 'pause', flow_id: 'rt-1' });
    expect(paused.output[0]!.text).toContain('已暂停');
    expect(store.get('rt-1')?.status).toBe('paused');

    const updated = await run(registry, 'realtime_flow', {
      action: 'update',
      flow_id: 'rt-1',
      title: 'Metric Watch V2',
      status: 'active',
    });
    expect(updated.output[0]!.text).toContain('Metric Watch V2');

    const deleted = await run(registry, 'realtime_flow', { action: 'delete', flow_id: 'rt-1' });
    expect(deleted.output[0]!.text).toContain('已删除');
    expect(store.size).toBe(0);
  });

  it('react_to_message 收敛为单轮工具：无汇报时自动终结，有未交付汇报时不提前终结', async () => {
    const calls: Array<{ emoji: string; eventId?: string }> = [];
    let hasReports = false;
    const registry = createRegistry();
    registry.install(
      createRouterTools({
        openLine: () => ({ ok: true, threadId: 't', workerId: 'w', taskId: 'k' }),
        reply: () => undefined,
        reactToMessage: async (input) => {
          calls.push(input);
          if (input.emoji === 'invalid') {
            return { ok: false, reason: '无效的表情符号' };
          }
          return {
            ok: true,
            emoji: input.emoji,
            shouldTerminate: !hasReports,
          };
        },
        recall: () => '',
        lines: () => [],
        steerLine: async () => ({ ok: true, live: 0, queued: 0 }),
        askUser: () => ({ ok: true }),
        closeLine: () => ({ ok: true }),
        remember: async () => ({ ok: true }),
        forget: async () => ({ ok: true }),
        recallMemory: async () => ({ ok: true, items: [] }),
      }),
    );

    const pureEmoji = (await run(registry, 'react_to_message', {
      emoji: '🙏',
      event_id: 'evt-9',
    })) as {
      output: { text: string }[];
      control?: { terminate?: boolean };
    };
    expect(pureEmoji.output[0]!.text).toContain('🙏');
    expect(pureEmoji.control?.terminate).toBe(true);

    // When unannounced reports exist, reaction must not swallow report delivery.
    hasReports = true;
    const withReports = (await run(registry, 'react_to_message', { emoji: '🎉' })) as {
      output: { text: string }[];
      control?: { terminate?: boolean };
    };
    expect(withReports.output[0]!.text).toContain('待交付汇报');
    expect(withReports.control?.terminate).toBeUndefined();

    const bad = (await run(registry, 'react_to_message', { emoji: 'invalid' })) as {
      isError?: boolean;
      output: { text: string }[];
    };
    expect(bad.isError).toBe(true);
    expect(calls).toEqual([
      { emoji: '🙏', eventId: 'evt-9' },
      { emoji: '🎉' },
      { emoji: 'invalid' },
    ]);
  });

  it('向 Router 暴露单一 todo 网关工具（支持闭环管理、时区校验与 check-in 静默终止）', async () => {
    const store = new Map<string, TodoItem>();
    let seq = 0;
    let silentCheckin = false;
    const { registry } = host({
      todos: {
        list: () => [...store.values()],
        create: (draft) => {
          const item: TodoItem = {
            id: `td-${++seq}`,
            title: draft.title,
            note: draft.note ?? '',
            kind: draft.kind ?? (draft.threadId ? 'follow_up' : 'personal'),
            status: 'open',
            threadId: draft.threadId ?? null,
            remindAt: draft.remindAt ?? null,
            snoozedUntil: null,
            lastMentionedAt: null,
            mentionCount: 0,
            createdAt: 1,
            updatedAt: 1,
            completedAt: null,
          };
          store.set(item.id, item);
          return item;
        },
        update: (id, patch) => {
          const next = { ...store.get(id)!, ...patch };
          store.set(id, next);
          return next;
        },
        complete: (id) => {
          const next: TodoItem = { ...store.get(id)!, status: 'done', completedAt: 2 };
          store.set(id, next);
          return next;
        },
        snooze: (id, untilMs) => {
          const next: TodoItem = { ...store.get(id)!, snoozedUntil: untilMs };
          store.set(id, next);
          return next;
        },
        drop: (id) => {
          const next: TodoItem = { ...store.get(id)!, status: 'dropped', completedAt: 3 };
          store.set(id, next);
          return next;
        },
        shouldTerminateSilentCheckin: () => silentCheckin,
      },
    });

    const created = await run(registry, 'todo', {
      action: 'create',
      title: '给房东转账',
      remind_at: '2026-06-20T15:00:00+08:00',
    });
    expect(created.output[0]!.text).toContain('给房东转账');

    const badTz = (await run(registry, 'todo', {
      action: 'create',
      title: '无时区提醒',
      remind_at: '2026-06-20T15:00:00',
    })) as { isError?: boolean; output: { text: string }[] };
    expect(badTz.isError).toBe(true);
    expect(badTz.output[0]!.text).toContain('时区偏移');

    const listed = await run(registry, 'todo', { action: 'list' });
    expect(listed.output[0]!.text).toContain('td-1');

    // During check-in turn, snooze terminates cleanly without forcing a reply
    silentCheckin = true;
    const snoozed = await run(registry, 'todo', { action: 'snooze', todo_id: 'td-1', snooze_hours: 48 });
    expect(snoozed.control?.terminate).toBe(true);
    expect(store.get('td-1')?.snoozedUntil).toBeGreaterThan(Date.now());

    silentCheckin = false;
    const completed = await run(registry, 'todo', { action: 'complete', todo_id: 'td-1' });
    expect(completed.output[0]!.text).toContain('已完成');
    expect(completed.control?.terminate).toBeUndefined();
    expect(store.get('td-1')?.status).toBe('done');
  });

  it('全部已启用的 Router 工具均静态排序挂载、零 deferred，且总 Schema 体积控制在瘦身预算内', () => {
    const { registry } = host({
      todos: {
        list: () => [],
        create: () => { throw new Error('unused'); },
        update: () => { throw new Error('unused'); },
        complete: () => { throw new Error('unused'); },
        snooze: () => { throw new Error('unused'); },
        drop: () => { throw new Error('unused'); },
      },
      realtimeFlows: {
        test: async () => ({ ok: true, latencyMs: 1, warnings: [] }),
        create: () => { throw new Error('unused'); },
        list: () => [],
        update: () => { throw new Error('unused'); },
        pause: () => { throw new Error('unused'); },
        delete: () => false,
      },
    });
    const tools = registry.snapshot().tools().map((entry) => entry.tool);
    const names = tools.map((tool) => tool.name);

    expect(tools.every((tool) => tool.deferred !== true)).toBe(true);
    expect(names).toEqual([...names].sort((a, b) => a.localeCompare(b)));
    expect(names).toContain('open_line_of_work');
    expect(names).toContain('reply_to_user');
    expect(names).toContain('schedule');
    expect(names).toContain('todo');
    expect(names).toContain('realtime_flow');
    expect(names).toContain('recall');
    expect(names).toContain('remember');

    // Guard against re-introducing bloated nested JSON schemas into Layer 0.
    const schemaBytes = JSON.stringify(
      tools.map((t) => ({ name: t.name, description: t.description, parameters: t.parameters })),
    ).length;
    expect(schemaBytes).toBeLessThan(13_500);
  });
});
