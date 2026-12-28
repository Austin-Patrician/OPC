import { afterEach, describe, expect, it, vi } from 'vitest';
import type { McpServerConfig } from '../mcp/contract';
import type { McpConnection } from '../mcp/connection';
import { mountMcp } from '../mcp/extension';
import { createRouterTools } from '../router/routerTools';
import { RouterContextDeltaTracker } from '../router/routerContextDelta';
import { renderRouterMcpAlerts, renderRouterWorkerCapabilities } from '../router/routerCapabilities';
import { cacheDiagnosticsHook, resetCacheDiagnosticsState } from './cacheDiagnostics';
import { pruneToolImagesInMessages, type ContextMessage } from '../work/contextHygiene';

function runDiagnostics(
  hookDef: ReturnType<typeof cacheDiagnosticsHook>,
  conversationId: string,
  payload: unknown,
): string {
  const prevDebug = process.env.OPC_DEBUG_CACHE;
  process.env.OPC_DEBUG_CACHE = '1';
  const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  try {
    const handlers = hookDef.handlers as {
      beforeProviderRequest: (arg: { payload: unknown }, api: { conversationId: string }) => void;
      afterResponse: (msg: unknown, api: { conversationId: string }) => void;
    };
    handlers.beforeProviderRequest({ payload }, { conversationId });
    handlers.afterResponse(
      {
        provider: 'relay',
        model: 'claude-sonnet-4-6',
        usage: { input: 200, cacheRead: 1800, cacheWrite: 0 },
      },
      { conversationId },
    );
    return String(warnSpy.mock.calls[0]?.[0] ?? '');
  } finally {
    warnSpy.mockRestore();
    if (prevDebug === undefined) delete process.env.OPC_DEBUG_CACHE;
    else process.env.OPC_DEBUG_CACHE = prevDebug;
  }
}

describe('End-to-end 3-Layer KV Prompt-Cache Prefix Invariance', () => {
  afterEach(() => {
    resetCacheDiagnosticsState();
  });

  it('Router preserves byte-identical toolsHash, systemHash, and history across chat -> memory mutation -> MCP auth change', async () => {
    let mcpStatus: 'ready' | 'needs-auth' = 'needs-auth';
    const workerCaps = () => [
      {
        name: '通用助手',
        template: 'research' as const,
        tools: ['read', 'bash', 'browser_open'],
        mcpServers: [
          {
            name: 'notion',
            title: 'Notion',
            summary: '个人笔记',
            status: mcpStatus,
          },
        ],
      },
    ];

    const ext = createRouterTools({
      openLine: () => ({ ok: true, threadId: 't1', workerId: 'w1', taskId: 'k1' }),
      reply: () => undefined,
      recall: () => '',
      lines: () => [],
      steerLine: async () => ({ ok: true, live: 0, queued: 0 }),
      askUser: () => ({ ok: true }),
      closeLine: () => ({ ok: true }),
      remember: async () => ({ ok: true }),
      forget: async () => ({ ok: true }),
      recallMemory: async () => ({ ok: true, items: [] }),
      workerCapabilities: workerCaps,
      schedules: {
        create: () => ({}) as never,
        list: () => [],
        update: () => ({}) as never,
        cancel: () => ({}) as never,
      },
    });

    const renderSystem = async () => {
      const rendered = await Promise.all(
        (ext.sections ?? []).map((sec) => sec.render({} as never, {} as never)),
      );
      return rendered.filter(Boolean).join('\n\n');
    };
    const wireTools = (ext.tools ?? []).map((t) => ({ name: t.name, description: t.description }));

    const deltaTracker = new RouterContextDeltaTracker();
    const diag = cacheDiagnosticsHook('router');
    const transcript: Array<{ role: string; content: string }> = [];

    // Turn 1: initial chat + pending MCP alert
    const system1 = await renderSystem();
    const d1 = deltaTracker.prepare('empty', {
      user: '## 用户画像\n- 开发者',
      rules: '## 长期铁律\n- 结论先行',
      mcpAlerts: renderRouterMcpAlerts(workerCaps()),
    });
    transcript.push({ role: 'user', content: [d1.prefix, '你好'].filter(Boolean).join('\n\n') });
    d1.commit();
    deltaTracker.bindBaselineKey('r-1:0');
    const log1 = runDiagnostics(diag, 'r-1', {
      prompt_cache_key: 'router-session-1',
      tools: wireTools,
      messages: [{ role: 'system', content: system1 }, ...transcript],
    });
    expect(log1).toContain('prefix=cold');
    expect(log1).toContain('cacheKey=yes');
    transcript.push({ role: 'assistant', content: '你好！有什么可以帮你？' });

    // Turn 2: user triggers remember + MCP transitions from needs-auth -> ready!
    mcpStatus = 'ready';
    const system2 = await renderSystem();
    expect(system2).toBe(system1);
    const d2 = deltaTracker.prepare('r-1:0', {
      user: '## 用户画像\n- 开发者',
      rules: '## 长期铁律\n- 结论先行\n- 回答用列表',
      mcpAlerts: renderRouterMcpAlerts(workerCaps()),
    });
    expect(d2.prefix).toContain('[上下文更新]');
    expect(d2.prefix).toContain('回答用列表');
    expect(d2.prefix).toContain('全部已接入 MCP 服务当前均已就绪');
    transcript.push({ role: 'user', content: [d2.prefix, '帮我定明天 9 点闹钟'].filter(Boolean).join('\n\n') });
    d2.commit();
    const log2 = runDiagnostics(diag, 'r-1', {
      prompt_cache_key: 'router-session-1',
      tools: wireTools,
      messages: [{ role: 'system', content: system2 }, ...transcript],
    });
    expect(log2).toContain('prefix=unchanged');
    transcript.push({ role: 'assistant', content: '已为你设好明天 9 点提醒。' });

    // Turn 3: unchanged context emits 0 extra bytes and stays 100% prefix=unchanged
    const system3 = await renderSystem();
    const d3 = deltaTracker.prepare('r-1:0', {
      user: '## 用户画像\n- 开发者',
      rules: '## 长期铁律\n- 结论先行\n- 回答用列表',
      mcpAlerts: renderRouterMcpAlerts(workerCaps()),
    });
    expect(d3.prefix).toBeUndefined();
    transcript.push({ role: 'user', content: '谢谢' });
    d3.commit();
    const log3 = runDiagnostics(diag, 'r-1', {
      prompt_cache_key: 'router-session-1',
      tools: wireTools,
      messages: [{ role: 'system', content: system3 }, ...transcript],
    });
    expect(log3).toContain('prefix=unchanged');
  });

  it('Worker + async nonBlocking MCP preserves byte-identical toolsHash, systemHash, and history across background connect and mcp_discover/mcp_call', async () => {
    let resolveServer!: (conn: McpConnection) => void;
    const pendingConn = new Promise<McpConnection>((resolve) => {
      resolveServer = resolve;
    });

    const servers: McpServerConfig[] = [
      { name: 'notion', url: 'https://notion.example/mcp', description: 'Notion 笔记' },
    ];
    const mount = await mountMcp({
      servers,
      nonBlocking: true,
      connect: () => pendingConn,
    });

    const diag = cacheDiagnosticsHook('worker');
    const getWire = () => ({
      tools: (mount.extension?.tools ?? []).map((t) => ({ name: t.name, description: t.description })),
      system: mount.extension!.sections![0]!.render({} as never, {} as never) as string,
    });

    const messages: Array<{ role: string; content: string }> = [
      { role: 'user', content: '先看下我的工作区，再查 Notion 周报' },
    ];

    // Turn 1: while MCP server is still connecting in the background
    const wire1 = getWire();
    const log1 = runDiagnostics(diag, 'w-1', {
      prompt_cache_key: 'worker-session-1',
      tools: wire1.tools,
      messages: [{ role: 'system', content: wire1.system }, ...messages],
    });
    expect(log1).toContain('prefix=cold');

    // Background MCP finishes connecting with 1 tool, then adds a 2nd tool mid-run
    let toolsList: Array<{
      name: string;
      description: string;
      inputSchema: Record<string, unknown>;
    }> = [
      {
        name: 'search',
        description: 'Search Notion',
        inputSchema: { type: 'object', properties: { q: { type: 'string' } }, required: ['q'] },
      },
    ];
    let notifyChanged: (() => void) | undefined;
    const conn: McpConnection = {
      config: servers[0]!,
      serverInfo: { name: 'notion', version: '1.0' },
      get tools() {
        return toolsList;
      },
      resources: [],
      refreshTools: async () => toolsList,
      onToolsChanged: (cb) => {
        notifyChanged = cb;
        return () => undefined;
      },
      callTool: async (_name, args) => ({
        content: [{ type: 'text', text: `found:${String(args.q ?? '')}` }],
      }),
      readResource: async () => ({ contents: [] }),
      listResourceTemplates: async () => [],
      close: async () => undefined,
    };
    resolveServer(conn);
    await new Promise((resolve) => setTimeout(resolve, 20));

    // Turn 2: mcp_discover executes and appends schema ONLY to Layer 1 toolResult
    const discover = mount.extension!.tools!.find((t) => t.name === 'mcp_discover')!;
    const discovered = await discover.execute({ server: 'notion' }, {} as never, {} as never);
    messages.push(
      { role: 'assistant', content: 'calling mcp_discover' },
      { role: 'tool', content: (discovered.output?.[0] as { text: string }).text },
    );

    const wire2 = getWire();
    const log2 = runDiagnostics(diag, 'w-1', {
      prompt_cache_key: 'worker-session-1',
      tools: wire2.tools,
      messages: [{ role: 'system', content: wire2.system }, ...messages],
    });
    expect(log2).toContain('prefix=unchanged');

    // Server dynamically adds a new tool via notifications/tools/list_changed
    toolsList = [
      ...toolsList,
      { name: 'create_page', description: 'Create page', inputSchema: { type: 'object', properties: {} } },
    ];
    notifyChanged?.();
    await new Promise((resolve) => setTimeout(resolve, 20));

    // Turn 3: mcp_call executes; Layer 0 remains 100% unchanged!
    const call = mount.extension!.tools!.find((t) => t.name === 'mcp_call')!;
    const called = await call.execute(
      { server: 'notion', tool: 'search', arguments: { q: 'weekly' } },
      {} as never,
      {} as never,
    );
    expect((called.output?.[0] as { text: string }).text).toBe('found:weekly');
    messages.push(
      { role: 'assistant', content: 'calling mcp_call' },
      { role: 'tool', content: (called.output?.[0] as { text: string }).text },
    );

    const wire3 = getWire();
    const log3 = runDiagnostics(diag, 'w-1', {
      prompt_cache_key: 'worker-session-1',
      tools: wire3.tools,
      messages: [{ role: 'system', content: wire3.system }, ...messages],
    });
    expect(log3).toContain('prefix=unchanged');
    await mount.close();
  });

  it('keeps warm-reuse inline screenshots immutable below high-water mark so history prefix stays unchanged', () => {
    const diag = cacheDiagnosticsHook('worker');
    const makeShot = (id: string): ContextMessage[] => [
      {
        role: 'assistant',
        content: [{ type: 'toolCall', id, name: 'browser_screenshot', arguments: {} }],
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
      },
      {
        role: 'toolResult',
        toolCallId: id,
        toolName: 'browser_screenshot',
        content: [{ type: 'image', data: 'A'.repeat(20_000), mimeType: 'image/jpeg' }],
        isError: false,
        timestamp: 2,
      },
    ];

    const history: ContextMessage[] = [...makeShot('c1'), ...makeShot('c2')];
    const p1 = pruneToolImagesInMessages(history) ?? history;
    expect(
      runDiagnostics(diag, 'w-img', {
        prompt_cache_key: 'worker-img-1',
        tools: [{ name: 'browser_open' }],
        messages: [{ role: 'system', content: 'static' }, ...p1],
      }),
    ).toContain('prefix=cold');

    // Warm append adds a follow-up user turn + 3rd screenshot: under high-water 5 -> zero history mutation!
    history.push(
      { role: 'user', content: '再看下下一页', timestamp: 3 } as ContextMessage,
      ...makeShot('c3'),
    );
    const p2 = pruneToolImagesInMessages(history) ?? history;
    expect(
      runDiagnostics(diag, 'w-img', {
        prompt_cache_key: 'worker-img-1',
        tools: [{ name: 'browser_open' }],
        messages: [{ role: 'system', content: 'static' }, ...p2],
      }),
    ).toContain('prefix=unchanged');

    // Cross-worker capability rendering stays byte-identical regardless of live status
    const staticA = renderRouterWorkerCapabilities([
      {
        name: '助手',
        template: 'research',
        tools: ['read', 'bash'],
        mcpServers: [{ name: 'amap', title: '高德', summary: '地图', status: 'needs-secret' }],
      },
    ]);
    const staticB = renderRouterWorkerCapabilities([
      {
        name: '助手',
        template: 'research',
        tools: ['read', 'bash'],
        mcpServers: [{ name: 'amap', title: '高德', summary: '地图', status: 'ready', tools: 15 }],
      },
    ]);
    expect(staticA).toBe(staticB);
  });
});
