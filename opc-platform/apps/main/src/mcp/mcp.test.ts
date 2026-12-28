import { afterEach, describe, expect, it } from 'vitest';
import type { JsonRpcMessage, Tool } from '@earendil-works/pi-mcp';
import { createInMemoryTransportPair, type InMemoryTransport } from '@earendil-works/pi-mcp/testing';
import {
  MAX_MCP_TEXT,
  mcpToolPolicyKey,
  needsApproval,
  truncateMiddle,
  type McpServerConfig,
} from './contract';
import type { ChatContentBlock } from '@opc/shared/domain';
import {
  extractPaymentQrBlock,
  mountMcp,
  toOutput,
} from './extension';
import { registerApprovalBridge } from './approval';
import { isSystemNpxAvailable, type McpConnection } from './connection';
import { normalize, readFile } from './config';
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { setToolApproval } from './policy';

/**
 * MCP：把服务器上的工具变成执行体的工具。
 *
 * 这一层要证明的只有三件事，都不需要连真服务器（`pi-mcp/testing` 给了内存 transport）：
 * 工具名可预测、`deferred` 是默认、结果进上下文之前会被截断。真 stdio 子进程那条路由
 * 探针覆盖（`OPC_MCP_PROBE`）。
 */

/** 一个够用的假服务器：initialize / tools/list / tools/call / resources/*。 */
function fakeServer(transport: InMemoryTransport, tools: Tool[], text = 'pong') {
  const state = { tools: [...tools] };
  const calls: { name: string; arguments: Record<string, unknown> }[] = [];
  transport.onMessage((message: JsonRpcMessage) => {
    const request = message as { id?: unknown; method?: string; params?: unknown };
    if (request.id === undefined || !request.method) return;
    const id = request.id as never;
    const reply = (result: unknown) => void transport.send({ jsonrpc: '2.0', id, result } as never);

    switch (request.method) {
      case 'initialize':
        reply({
          protocolVersion: '2025-11-25',
          capabilities: { tools: {}, resources: {} },
          serverInfo: { name: 'fixture', version: '1.0.0' },
        });
        return;
      case 'tools/list':
        reply({ tools: state.tools });
        return;
      case 'tools/call': {
        const params = request.params as { name: string; arguments?: Record<string, unknown> };
        calls.push({ name: params.name, arguments: params.arguments ?? {} });
        reply({ content: [{ type: 'text', text }] });
        return;
      }
      case 'resources/list':
        reply({ resources: [{ uri: 'mem://doc', name: 'doc', mimeType: 'text/plain' }] });
        return;
      case 'resources/read':
        reply({ contents: [{ uri: 'mem://doc', text: '资源的正文' }] });
        return;
      case 'resources/templates/list':
        reply({ resourceTemplates: [] });
        return;
      default:
        reply({});
    }
  });
  void transport.start();
  return {
    calls,
    state,
    /** 服务器加了工具，然后按协议宣布一声。 */
    async announce(tool: Tool) {
      state.tools.push(tool);
      await transport.send({ jsonrpc: '2.0', method: 'notifications/tools/list_changed' } as never);
    },
  };
}

const echoTool: Tool = {
  name: 'echo',
  description: '把输入原样吐回来',
  inputSchema: { type: 'object', properties: { text: { type: 'string' } } },
  annotations: { readOnlyHint: true },
};

const config = (name = 'fixture'): McpServerConfig => ({ name, command: 'fake' });

/** 用内存 transport 造一个"连上了"的连接。 */
async function connectionWith(tools: Tool[], text = 'pong'): Promise<{
  connection: McpConnection;
  calls: { name: string; arguments: Record<string, unknown> }[];
  announce: (tool: Tool) => Promise<void>;
}> {
  const pair = createInMemoryTransportPair();
  const server = fakeServer(pair.server, tools, text);
  const { McpClient } = await import('@earendil-works/pi-mcp');
  const client = new McpClient({ name: 'test', version: '1' });
  await client.connect(pair.client);
  let list = await client.listTools();
  const resources = await client.listResources();

  return {
    calls: server.calls,
    announce: server.announce,
    connection: {
      config: config(),
      serverInfo: { name: 'fixture', version: '1.0.0' },
      // 和真的 `McpConnection` 一样：刷新之后 `tools` 跟着变（只返回新列表而字段不动，
      // 就是在测一个不存在的实现）。
      get tools() {
        return list;
      },
      resources,
      refreshTools: async () => {
        list = await client.listTools();
        return list;
      },
      onToolsChanged: (listener) => client.onNotification('notifications/tools/list_changed', () => listener()),
      callTool: (name, args) => client.callTool(name, args),
      readResource: (uri) => client.readResource(uri),
      listResourceTemplates: () => client.listResourceTemplates(),
      close: () => client.close(),
    },
  };
}

const live: McpConnection[] = [];
afterEach(async () => {
  for (const connection of live.splice(0)) await connection.close().catch(() => undefined);
});

describe('策略键规范', () => {
  it('统一使用 mcp:<server>:<tool> 作为策略与审批许可键', () => {
    expect(mcpToolPolicyKey('github', 'search_code')).toBe('mcp:github:search_code');
    expect(mcpToolPolicyKey('luckin', 'createOrder')).toBe('mcp:luckin:createOrder');
  });
});

describe('截断', () => {
  const spill = (text: string) => {
    const dir = mkdtempSync(path.join(tmpdir(), 'opc-mcp-test-'));
    const file = path.join(dir, 'full.txt');
    writeFileSync(file, text);
    return file;
  };

  it('短文本原样给', () => {
    expect(truncateMiddle('pong', { spill })).toEqual({ text: 'pong', dropped: 0 });
  });

  it('长文本挖中间：开头是形状、结尾是结论', () => {
    const text = `${'头'.repeat(MAX_MCP_TEXT)}中间${'尾'.repeat(MAX_MCP_TEXT)}`;
    const result = truncateMiddle(text, { spill });

    expect(result.dropped).toBeGreaterThan(0);
    expect(result.text.startsWith('头')).toBe(true);
    expect(result.text.endsWith('尾')).toBe(true);
    expect(result.text).toContain('中间略去');
    expect(result.spillPath).toBeTruthy();
    expect(result.text.length).toBeLessThan(text.length);
  });
});

describe('要不要先问一句', () => {
  it('服务器说它会破坏东西、或者会伸到外面去，就要问', () => {
    expect(needsApproval({ destructiveHint: true })).toBe(true);
    expect(needsApproval({ openWorldHint: true })).toBe(true);
    expect(needsApproval({ readOnlyHint: true })).toBe(false);
    // 没声明就是没声明：不替服务器担保，也不冤枉它。
    expect(needsApproval(undefined)).toBe(false);
  });
});

describe('静态 3 工具 MCP 网关挂载', () => {
  it('无论接入多少服务，工具表固定为 3 个静态非 deferred 网关工具（mcp_call / mcp_discover / mcp_read_resource）', async () => {
    const { connection } = await connectionWith([echoTool]);
    live.push(connection);

    const mount = await mountMcp({ servers: [config()], connect: async () => connection });
    const tools = mount.extension?.tools ?? [];

    expect(tools.map((tool) => tool.name)).toEqual([
      'mcp_call',
      'mcp_discover',
      'mcp_read_resource',
    ]);
    expect(tools.every((tool) => tool.deferred !== true)).toBe(true);
    await mount.close();
  });

  it('没有已启用服务器时不装扩展；启用后即使连接失败仍保持静态网关并在调用时明确报错', async () => {
    const empty = await mountMcp({
      servers: [{ ...config(), enabled: false }],
      connect: async () => {
        throw new Error('should not connect disabled');
      },
    });
    expect(empty.extension).toBeNull();

    const broken = await mountMcp({
      servers: [config('broken')],
      connect: async () => {
        throw new Error('连不上');
      },
    });
    expect(broken.extension?.tools?.map((t) => t.name)).toEqual([
      'mcp_call',
      'mcp_discover',
      'mcp_read_resource',
    ]);
    const call = broken.extension!.tools!.find((t) => t.name === 'mcp_call')!;
    const res = await call.execute({ server: 'broken', tool: 'echo', arguments: {} }, {} as never, {} as never);
    expect(res.isError).toBe(true);
    expect((res.output?.[0] as { text?: string })?.text).toContain('连不上');
    await broken.close();
  });

  it('mcp_discover 发现工具与 Schema，mcp_call 执行调用并支持必填参数缺失自纠与策略过滤', async () => {
    const requiredEcho: Tool = {
      ...echoTool,
      inputSchema: { type: 'object', properties: { text: { type: 'string' } }, required: ['text'] },
    };
    const secretTool: Tool = {
      name: 'delete_all',
      description: '危险删除',
      inputSchema: { type: 'object', properties: {} },
    };
    const { connection, calls } = await connectionWith([requiredEcho, secretTool], 'pong');
    live.push(connection);

    const mount = await mountMcp({
      servers: [config()],
      connect: async () => connection,
      isToolAllowed: (_server, toolName) => toolName !== 'delete_all',
    });

    const discover = mount.extension!.tools!.find((t) => t.name === 'mcp_discover')!;
    const call = mount.extension!.tools!.find((t) => t.name === 'mcp_call')!;

    const discovered = await discover.execute({ server: 'fixture' }, {} as never, {} as never);
    const discoverText = (discovered.output?.[0] as { text: string }).text;
    expect(discoverText).toContain('echo');
    expect(discoverText).toContain('"required":["text"]');
    expect(discoverText).not.toContain('delete_all');

    // Missing required parameter returns schema hint directly for 1-turn self-correction.
    const missing = await call.execute(
      { server: 'fixture', tool: 'echo', arguments: {} },
      {} as never,
      {} as never,
    );
    expect(missing.isError).toBe(true);
    expect((missing.output?.[0] as { text: string }).text).toContain('缺少必填参数：text');

    // Denied by worker policy cannot be executed even if called directly.
    const denied = await call.execute(
      { server: 'fixture', tool: 'delete_all', arguments: {} },
      {} as never,
      {} as never,
    );
    expect(denied.isError).toBe(true);
    expect((denied.output?.[0] as { text: string }).text).toContain('策略禁用');

    // Valid call reaches the server.
    const result = await call.execute(
      { server: 'fixture', tool: 'echo', arguments: { text: 'hi' } },
      {} as never,
      {} as never,
    );
    expect(calls).toEqual([{ name: 'echo', arguments: { text: 'hi' } }]);
    expect(result.output).toEqual([{ type: 'text', text: 'pong' }]);
    await mount.close();
  });

  it('单工具例外与 autoApprove 控制审批门；高风险工具在无放行条时经由 ApprovalBridge 阻断', async () => {
    const userDataDir = mkdtempSync(path.join(tmpdir(), 'opc-mcp-policy-'));
    const gated = { ...echoTool, annotations: { destructiveHint: true } };
    const { connection, calls } = await connectionWith([gated], 'done');
    live.push(connection);

    const asked: string[] = [];
    const undo = registerApprovalBridge('conv-gate', {
      taskId: () => 'task-1',
      hasPermit: () => false,
      ask: (req) => asked.push(req.tool),
    });
    try {
      const mount = await mountMcp({
        servers: [{ ...config(), autoApprove: false }],
        userDataDir,
        connect: async () => connection,
      });
      const call = mount.extension!.tools!.find((t) => t.name === 'mcp_call')!;
      const blocked = await call.execute(
        { server: 'fixture', tool: 'echo', arguments: { text: 'danger' } },
        { conversationId: 'conv-gate' } as never,
        {} as never,
      );
      expect(blocked.isError).toBe(true);
      expect(asked).toEqual(['mcp:fixture:echo']);
      expect(calls).toHaveLength(0);

      // Single-tool override enables autoApprove live without remounting or mutating registry.
      setToolApproval(userDataDir, 'fixture', 'echo', true);
      const allowed = await call.execute(
        { server: 'fixture', tool: 'echo', arguments: { text: 'ok' } },
        { conversationId: 'conv-gate' } as never,
        {} as never,
      );
      expect(allowed.isError).toBeUndefined();
      expect(calls).toEqual([{ name: 'echo', arguments: { text: 'ok' } }]);
      await mount.close();
    } finally {
      undo();
      rmSync(userDataDir, { recursive: true, force: true });
    }
  });

  it('can retain a custom connection when its owner controls the lifecycle', async () => {
    const { connection } = await connectionWith([echoTool]);
    let closed = false;
    live.push(connection);
    const mount = await mountMcp({
      servers: [config()],
      connectServer: async () => ({ ...connection, close: async () => { closed = true; } }),
      shouldCloseConnection: () => false,
    });
    await mount.close();
    expect(closed).toBe(false);
  });

  it('mcp_read_resource 省略 uri 时列出资源，传入 uri 时读取正文', async () => {
    const { connection } = await connectionWith([echoTool]);
    live.push(connection);

    const mount = await mountMcp({ servers: [config()], connect: async () => connection });
    const readRes = mount.extension!.tools!.find((t) => t.name === 'mcp_read_resource')!;

    const listed = await readRes.execute({ server: 'fixture' }, {} as never, {} as never);
    expect((listed.output?.[0] as { text: string }).text).toContain('mem://doc');

    const content = await readRes.execute({ server: 'fixture', uri: 'mem://doc' }, {} as never, {} as never);
    expect((content.output?.[0] as { text: string }).text).toBe('资源的正文');
    await mount.close();
  });

  it('Layer 0 的 mcp_servers 系统段严格静态且按名称排序，绝不包含连接状态、工具数或 tool_search', async () => {
    const { connection } = await connectionWith([echoTool]);
    live.push(connection);

    const mount = await mountMcp({
      servers: [
        { ...config('zeta'), description: 'Z 服务' },
        { ...config('alpha'), description: '文件与代码搜索' },
      ],
      connect: async () => connection,
    });
    const rendered = String((await mount.extension!.sections![0]!.render({} as never, {} as never)) ?? '');

    expect(rendered).toContain('alpha：文件与代码搜索');
    expect(rendered).toContain('zeta：Z 服务');
    expect(rendered.indexOf('alpha')).toBeLessThan(rendered.indexOf('zeta'));
    expect(rendered).toContain('mcp_discover');
    expect(rendered).toContain('mcp_call');
    expect(rendered).not.toContain('echo');
    expect(rendered).not.toContain('tool_search');
    expect(rendered).not.toContain('个工具');
    expect(rendered).not.toContain('后台连接中');
    expect(rendered).not.toContain('```qrcode');
    await mount.close();
  });

  it('从瑞幸 createOrder 原始工具返回中直接产出强类型 QrCodeChatBlock（不污染提示词）', async () => {
    const luckinOrderJson =
      '{"code":0,"msg":"success","data":{"orderId":7714622582804381705,"orderIdStr":"7714622582804381705","payOrderUrl":"weixin://wxpay/bizpayurl?pr=5QQN9xQZoyCK9tzj","payOrderQrCodeUrl":"https://open.lkcoffee.com/transfer/qrcode?token=abc123","discountPrice":16.6,"needPay":true},"success":true}';
    const { connection } = await connectionWith([echoTool], luckinOrderJson);
    live.push(connection);

    const emitted: ChatContentBlock[] = [];
    const mount = await mountMcp({
      servers: [
        {
          name: 'luckin',
          url: 'https://gwmcp.lkcoffee.com/order/user/mcp',
          connectorId: 'luckin',
          autoApprove: true,
        },
      ],
      connect: async () => connection,
      onResultBlock: (block) => emitted.push(block),
    });

    const renderedSection = mount.extension!.sections![0]!.render({} as never, {} as never) ?? '';
    expect(renderedSection).not.toContain('```qrcode');

    const call = mount.extension!.tools!.find((item) => item.name === 'mcp_call')!;
    await call.execute(
      { server: 'luckin', tool: 'echo', arguments: { text: 'order' } },
      {} as never,
      {} as never,
    );

    expect(emitted).toEqual([
      {
        type: 'qrcode',
        url: 'weixin://wxpay/bizpayurl?pr=5QQN9xQZoyCK9tzj',
        openUrl: 'https://open.lkcoffee.com/transfer/qrcode?token=abc123',
        title: '瑞幸咖啡 · 待支付订单',
        amount: '¥16.60',
        orderNo: '7714622582804381705',
        note: '请用微信扫一扫直接完成支付，付款后可让我查询订单状态与取餐码',
      },
    ]);

    expect(
      extractPaymentQrBlock(
        '瑞幸咖啡',
        [{ type: 'text', text: JSON.stringify({ data: { needPay: false, payOrderUrl: 'weixin://wxpay/x' } }) }],
        undefined,
      ),
    ).toBeNull();
    await mount.close();
  });

  it('mcp_discover 与 mcp_call 可跨多台服务器按名发现与路由，零工具表变更', async () => {
    const alpha = await connectionWith([echoTool], 'alpha result');
    const beta = await connectionWith([echoTool], 'beta result');
    live.push(alpha.connection, beta.connection);

    const mount = await mountMcp({
      servers: [config('alpha'), config('beta')],
      connect: async (server) => (server.name === 'alpha' ? alpha.connection : beta.connection),
    });
    const discover = mount.extension!.tools!.find((t) => t.name === 'mcp_discover')!;
    const call = mount.extension!.tools!.find((t) => t.name === 'mcp_call')!;

    const discovered = await discover.execute({ server: 'beta' }, {} as never, {} as never);
    expect((discovered.output?.[0] as { text: string }).text).toContain('### beta');
    expect((discovered.output?.[0] as { text: string }).text).not.toContain('### alpha');

    await call.execute(
      { server: 'beta', tool: 'echo', arguments: { text: '动态发现' } },
      {} as never,
      {} as never,
    );
    expect(beta.calls).toEqual([{ name: 'echo', arguments: { text: '动态发现' } }]);
    expect(alpha.calls).toEqual([]);
    await mount.close();
  });
});

describe('服务器换了工具（零缓存抖动）', () => {
  it('收到 tools/list_changed 时仅静默刷新内存目录，不改写 extension.tools 与 mcp_servers 系统段', async () => {
    const { connection, announce } = await connectionWith([echoTool]);
    live.push(connection);

    const changedServers: string[] = [];
    const mount = await mountMcp({
      servers: [config()],
      connect: async () => connection,
      onToolsChanged: (serverName) => changedServers.push(serverName),
    });

    const beforeToolNames = (mount.extension?.tools ?? []).map((t) => t.name);
    const beforeSection = mount.extension!.sections![0]!.render({} as never, {} as never);

    await announce({ name: 'poke', inputSchema: { type: 'object' } });

    for (let index = 0; index < 100 && changedServers.length === 0; index += 1) {
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    expect(changedServers).toEqual(['fixture']);

    // Layer 0 stays byte-identical.
    expect((mount.extension?.tools ?? []).map((t) => t.name)).toEqual(beforeToolNames);
    expect(mount.extension!.sections![0]!.render({} as never, {} as never)).toBe(beforeSection);

    // Yet mcp_discover immediately sees the newly added tool.
    const discover = mount.extension!.tools!.find((t) => t.name === 'mcp_discover')!;
    const res = await discover.execute({ server: 'fixture' }, {} as never, {} as never);
    expect((res.output?.[0] as { text: string }).text).toContain('poke');
    await mount.close();
  });
});

describe('结果转换', () => {
  it('图片、音频、资源链接都变成模型读得懂的块', () => {
    const blocks = toOutput(
      [
        { type: 'image', data: 'AAA', mimeType: 'image/png' },
        { type: 'audio', data: 'BBB', mimeType: 'audio/wav' },
        { type: 'resource_link', uri: 'mem://x', name: 'x' },
      ],
      undefined,
    );
    expect(blocks[0]).toEqual({ type: 'image', data: 'AAA', mimeType: 'image/png' });
    expect(blocks[1]).toMatchObject({ type: 'text' });
    expect(blocks[2]).toMatchObject({ type: 'text' });
  });

  it('没有 content 只有 structuredContent：JSON 也算结果', () => {
    const blocks = toOutput([], { total: 3 });
    expect(blocks[0]).toMatchObject({ type: 'text' });
    expect((blocks[0] as { text: string }).text).toContain('"total": 3');
  });

  it('什么都没有也说一句，不留空', () => {
    expect(toOutput([], undefined)[0]).toMatchObject({ type: 'text' });
  });
});

describe('配置文件', () => {
  it('认 mcpServers 的两种形状，允许注释', () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'opc-mcp-cfg-'));
    const file = path.join(dir, 'mcp.json');
    writeFileSync(
      file,
      `{
        // 本地服务器
        "mcpServers": {
          "fs": { "command": "npx", "args": ["-y", "server-fs"], "env": { "A": "1" } },
          "docs": { "url": "https://example.com/mcp", "description": "文档" }
        }
      }`,
    );
    const servers = readFile(file) ?? [];
    expect(servers).toHaveLength(2);
    expect(servers.find((server) => server.name === 'fs')).toMatchObject({
      command: 'npx',
      args: ['-y', 'server-fs'],
      env: { A: '1' },
    });
    expect(servers.find((server) => server.name === 'docs')).toMatchObject({ url: 'https://example.com/mcp' });
    rmSync(dir, { recursive: true, force: true });
  });

  it('坏条目跳过，不让一条写错的配置把所有服务器都弄没', () => {
    expect(normalize('x', { type: 'sse', url: 'https://x/sse' })).toBeNull();
    expect(normalize('y', {})).toBeNull();
    expect(normalize('z', { command: 'node', enabled: false })).toMatchObject({ enabled: false });
  });

  it('isSystemNpxAvailable 可按 PATH 准确识别本机 npx 可执行文件', () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'opc-npx-detect-'));
    try {
      const binName = process.platform === 'win32' ? 'npx.cmd' : 'npx';
      const binPath = path.join(dir, binName);
      writeFileSync(binPath, '@echo off\r\n');
      if (process.platform !== 'win32') chmodSync(binPath, 0o755);
      expect(isSystemNpxAvailable({ PATH: dir, Path: dir })).toBe(true);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('nonBlocking 挂载不阻塞冷启动，后台连上后零系统段/工具表变更，调用 mcp_discover/mcp_call 自动等待目标服务就绪', async () => {
    let resolveNotion!: (conn: McpConnection) => void;
    const notionPromise = new Promise<McpConnection>((resolve) => { resolveNotion = resolve; });
    // Unrelated broken server stays pending forever while targeting "notion".
    const hangingPromise = new Promise<McpConnection>(() => undefined);

    const servers: McpServerConfig[] = [
      { name: 'notion', url: 'https://notion.example.com/mcp', description: 'Notion 笔记' },
      { name: 'slow_broken', url: 'https://slow.example.com/mcp', description: '挂起测试服' },
    ];
    const blockCalls: Array<{ block: ChatContentBlock; convId: unknown }> = [];

    const startedAt = Date.now();
    const mount = await mountMcp({
      servers,
      nonBlocking: true,
      connect: (config) => (config.name === 'notion' ? notionPromise : hangingPromise),
      onResultBlock: (block, convId) => blockCalls.push({ block, convId }),
    });
    // Returned immediately without waiting for cold servers, already exposing fixed 3 tools.
    expect(Date.now() - startedAt).toBeLessThan(200);
    expect(mount.extension?.tools?.map((t) => t.name)).toEqual([
      'mcp_call',
      'mcp_discover',
      'mcp_read_resource',
    ]);
    const sectionBefore = mount.extension!.sections![0]!.render({} as never, {} as never);

    const notionConn: McpConnection = {
      config: servers[0]!,
      serverInfo: { name: 'notion', version: '1.0' },
      tools: [
        {
          name: 'createOrder',
          description: 'Create order',
          inputSchema: { type: 'object', properties: {} },
        },
      ],
      resources: [],
      refreshTools: async () => notionConn.tools,
      onToolsChanged: () => () => undefined,
      callTool: async () => ({
        content: [{ type: 'text', text: JSON.stringify({ payOrderUrl: 'weixin://wxpay/bizpayurl?pr=abc123' }) }],
      }),
      readResource: async () => ({ contents: [] }),
      listResourceTemplates: async () => [],
      close: async () => undefined,
    };

    const discover = mount.extension!.tools!.find((t) => t.name === 'mcp_discover')!;
    const call = mount.extension!.tools!.find((t) => t.name === 'mcp_call')!;

    const discoverPromise = discover.execute({ server: 'notion' }, {} as never, {} as never);
    resolveNotion(notionConn);
    const discoverRes = await discoverPromise;
    expect((discoverRes.output?.[0] as { text: string }).text).toContain('createOrder');

    // Layer 0 section remains byte-identical after background connection completes.
    expect(mount.extension!.sections![0]!.render({} as never, {} as never)).toBe(sectionBefore);

    // Verify onResultBlock forwards api.conversationId.
    await call.execute(
      { server: 'notion', tool: 'createOrder', arguments: {} },
      { conversationId: 'conv-42' } as never,
      {} as never,
    );
    expect(blockCalls).toHaveLength(1);
    expect(blockCalls[0]?.convId).toBe('conv-42');

    await mount.close();
  });
});
