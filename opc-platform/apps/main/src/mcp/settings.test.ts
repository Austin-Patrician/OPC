import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  connectPresetServer,
  importServersFromJson,
  listServers,
  listTools,
  removeServer,
  saveServer,
  setAutoApprove,
  setServerEnabled,
  testServer,
} from './settings';
import type { McpConnection } from './connection';
import type { McpServerConfig } from './contract';
import type { McpCipher } from './auth';
import type { McpSecretCipher } from './secrets';

const xorCipher: McpCipher & McpSecretCipher = {
  encrypt: (plain) => Buffer.from([...Buffer.from(plain, 'utf8')].map((byte) => byte ^ 0x55)),
  decrypt: (ciphertext) =>
    Buffer.from([...ciphertext].map((byte) => byte ^ 0x55)).toString('utf8'),
};

let userData: string;
let home: string;

beforeEach(() => {
  userData = mkdtempSync(path.join(tmpdir(), 'opc-mcp-user-'));
  home = mkdtempSync(path.join(tmpdir(), 'opc-mcp-home-'));
});

afterEach(() => {
  rmSync(userData, { recursive: true, force: true });
  rmSync(home, { recursive: true, force: true });
});

const options = () => ({
  userDataDir: userData,
  homeDir: home,
  authCipher: xorCipher,
  secretCipher: xorCipher,
});

describe('服务器的增删改与启停', () => {
  it('写进去、读回来，形状不丢', () => {
    saveServer(options(), {
      name: 'fs',
      command: 'npx',
      args: ['-y', 'server-fs'],
      exposure: 'direct',
      description: '本机文件',
    });

    const { servers } = listServers(options());
    expect(servers).toHaveLength(1);
    expect(servers[0]).toMatchObject({
      name: 'fs',
      transport: 'stdio',
      target: 'npx -y server-fs',
      enabled: true,
      exposure: 'direct',
      description: '本机文件',
      authStatus: 'none',
    });
  });

  it('同名是改，不是加一条', () => {
    saveServer(options(), { name: 'fs', command: 'npx', args: ['a'] });
    saveServer(options(), { name: 'fs', command: 'node', args: ['b'] });
    expect(listServers(options()).servers).toHaveLength(1);
    expect(listServers(options()).servers[0]?.target).toBe('node b');
  });

  it('支持切换启用/停用而不丢失配置', () => {
    saveServer(options(), { name: 'docs', url: 'https://example.com/mcp', authMode: 'none' });
    const paused = setServerEnabled(options(), 'docs', false);
    expect(paused.servers[0]?.enabled).toBe(false);
    expect(paused.servers[0]?.authStatus).toBe('none');

    const resumed = setServerEnabled(options(), 'docs', true);
    expect(resumed.servers[0]?.enabled).toBe(true);
  });

  it('删掉最后一台，文件也不留，且清理加密凭据', () => {
    saveServer(
      options(),
      { name: 'amap', url: 'https://mcp.amap.com/mcp?key=${AMAP_KEY}', authMode: 'secret' },
      { AMAP_KEY: 'my-secret-amap-key' },
    );
    removeServer(options(), 'amap');
    expect(listServers(options()).servers).toHaveLength(0);
    expect(() => readFileSync(path.join(userData, 'mcp.json'), 'utf8')).toThrow();
    expect(() => readFileSync(path.join(userData, 'mcp-secrets.json'), 'utf8')).toThrow();
  });

  it('保存每台服务器的自动放行策略，并写回 mcp.json', () => {
    saveServer(options(), { name: 'search', url: 'https://example.com/mcp', autoApprove: true });
    const { servers } = listServers(options());
    expect(servers[0]).toMatchObject({ name: 'search', autoApprove: true });
    const raw = JSON.parse(readFileSync(path.join(userData, 'mcp.json'), 'utf8'));
    expect(raw.mcpServers.search.autoApprove).toBe(true);
  });

  it('已接入列表可切换本地配置的审批策略，来自 pi 的配置同样支持', () => {
    mkdirSync(path.join(home, '.pi', 'agent'), { recursive: true });
    writeFileSync(
      path.join(home, '.pi', 'agent', 'mcp.json'),
      JSON.stringify({
        mcpServers: {
          search: { url: 'https://example.com/mcp', headers: { authorization: 'secret' } },
        },
      }),
    );
    const enabled = setAutoApprove(options(), 'search', true);
    expect(enabled.servers[0]?.autoApprove).toBe(true);
    expect(enabled.servers[0]?.authStatus).toBe('secret-configured');
  });

  it('我们自己的配置文件赢过 pi 那一份（同名时）', () => {
    mkdirSync(path.join(home, '.pi', 'agent'), { recursive: true });
    writeFileSync(
      path.join(home, '.pi', 'agent', 'mcp.json'),
      JSON.stringify({ mcpServers: { fs: { command: 'pi-version' }, only: { command: 'x' } } }),
    );
    saveServer(options(), { name: 'fs', command: 'ours' });

    const { servers, sources } = listServers(options());
    expect(servers.find((server) => server.name === 'fs')?.target).toBe('ours');
    expect(servers.find((server) => server.name === 'only')).toBeTruthy();
    expect(sources).toHaveLength(2);
  });
});

describe('官方连接器一键接入、加密 Key 与 JSON 导入', () => {
  it('OAuth 预设首次接入若取消授权则自动回滚，不留半成品条目', async () => {
    const result = await connectPresetServer(
      options(),
      { presetId: 'dida365' },
      {
        openBrowser: () => undefined,
        runLogin: async () => ({ ok: false, cancelled: true, error: '已取消账号授权' }),
      },
    );
    expect(result.ok).toBe(false);
    expect(result.cancelled).toBe(true);
    expect(result.servers).toHaveLength(0);
    expect(() => readFileSync(path.join(userData, 'mcp.json'), 'utf8')).toThrow();
  });

  it('OAuth 预设授权成功后自动探测工具数并标记 signed-in', async () => {
    const result = await connectPresetServer(
      options(),
      { presetId: 'variflight' },
      {
        openBrowser: () => undefined,
        runLogin: async (_cfg, loginDeps) => {
          loginDeps.store.save({
            serverUrl: 'https://ai.variflight.com/servers/aviation/mcp',
            tokens: { access_token: 'vf-token', token_type: 'Bearer' } as never,
          });
          return { ok: true };
        },
        connect: async () => fakeConnection(12, 0),
      },
    );
    expect(result.ok).toBe(true);
    expect(result.server?.tools).toBe(12);
    expect(result.server?.authStatus).toBe('signed-in');
    expect(result.server?.connectorId).toBe('variflight');
  });

  it('官方 Key 预设将密钥加密写入 mcp-secrets.json，mcp.json 无明文且界面脱敏', async () => {
    const result = await connectPresetServer(
      options(),
      { presetId: 'amap', secretValue: 'amap-live-secret-key-999' },
      {
        openBrowser: () => undefined,
        connect: async () => fakeConnection(14, 0),
      },
    );
    expect(result.ok).toBe(true);
    expect(result.server?.authStatus).toBe('secret-configured');
    expect(result.server?.target).toBe('https://mcp.amap.com/mcp?key=***');
    expect(result.server?.target).not.toContain('amap-live-secret-key-999');

    const mcpJson = readFileSync(path.join(userData, 'mcp.json'), 'utf8');
    expect(mcpJson).toContain('${AMAP_KEY}');
    expect(mcpJson).not.toContain('amap-live-secret-key-999');

    const secretsRaw = readFileSync(path.join(userData, 'mcp-secrets.json'), 'utf8');
    expect(secretsRaw).not.toContain('amap-live-secret-key-999');
  });

  it('交易型官方预设（如麦当劳）即使服务端漏标注解也会被兜底审批护栏拦截', async () => {
    await connectPresetServer(
      options(),
      { presetId: 'mcdonalds', secretValue: 'mcd-token-abc' },
      {
        openBrowser: () => undefined,
        connect: async () =>
          fakeNamedConnection([
            { name: 'list_menu', inputSchema: { type: 'object' } },
            { name: 'create_order', inputSchema: { type: 'object' } },
          ]),
      },
    );

    const tools = await listTools(options(), 'mcdonalds', async () =>
      fakeNamedConnection([
        { name: 'list_menu', inputSchema: { type: 'object' } },
        { name: 'create_order', inputSchema: { type: 'object' } },
      ]),
    );
    expect(tools).toHaveLength(1);
    expect(tools[0]).toMatchObject({
      name: 'create_order',
      highImpact: true,
      risk: ['guard'],
      autoApprove: false,
    });
  });

  it('瑞幸咖啡预设保存加密 Bearer Token 并对下单工具施加交易护栏', async () => {
    const result = await connectPresetServer(
      options(),
      { presetId: 'luckin', secretValue: 'luckin-secret-token' },
      {
        openBrowser: () => undefined,
        connect: async () => fakeConnection(8, 0),
      },
    );
    expect(result.ok).toBe(true);
    expect(result.server).toMatchObject({
      name: 'luckin',
      connectorId: 'luckin',
      transport: 'http',
      authStatus: 'secret-configured',
      tools: 8,
    });
    const raw = JSON.parse(readFileSync(path.join(userData, 'mcp.json'), 'utf8'));
    expect(raw.mcpServers.luckin.headers.Authorization).toBe('Bearer ${LUCKIN_TOKEN}');
    expect(JSON.stringify(raw)).not.toContain('luckin-secret-token');

    const tools = await listTools(options(), 'luckin', async () =>
      fakeNamedConnection([
        { name: 'list_stores', inputSchema: { type: 'object' } },
        { name: 'create_order', inputSchema: { type: 'object' } },
      ]),
    );
    expect(tools).toHaveLength(1);
    expect(tools[0]).toMatchObject({ name: 'create_order', risk: ['guard'], autoApprove: false });
  });

  it('社区免费 stdio 预设（HowToCook）可零 Key 一键启用并写入标准 stdio 配置', async () => {
    let seenConfig: McpServerConfig | undefined;
    const result = await connectPresetServer(
      options(),
      { presetId: 'howtocook' },
      {
        openBrowser: () => undefined,
        connect: async (cfg) => {
          seenConfig = cfg;
          return fakeConnection(5, 0);
        },
      },
    );
    expect(result.ok).toBe(true);
    expect(seenConfig).toMatchObject({
      name: 'howtocook',
      command: 'npx',
      args: ['-y', 'howtocook-mcp'],
      connectorId: 'howtocook',
    });
    expect(result.server).toMatchObject({
      name: 'howtocook',
      connectorId: 'howtocook',
      transport: 'stdio',
      authStatus: 'none',
      tools: 5,
    });
  });

  it('官方免 Key Streamable HTTP 预设（Context7）可一键直连并返回工具数', async () => {
    let seenConfig: McpServerConfig | undefined;
    const result = await connectPresetServer(
      options(),
      { presetId: 'context7' },
      {
        openBrowser: () => undefined,
        connect: async (cfg) => {
          seenConfig = cfg;
          return fakeConnection(2, 0);
        },
      },
    );
    expect(result.ok).toBe(true);
    expect(seenConfig).toMatchObject({
      name: 'context7',
      url: 'https://mcp.context7.com/mcp',
      connectorId: 'context7',
      authMode: 'none',
    });
    expect(result.server).toMatchObject({
      name: 'context7',
      connectorId: 'context7',
      transport: 'http',
      authStatus: 'none',
      tools: 2,
    });
  });

  it('社区 stdio 预设（12306）首次启动失败时自动回滚，不残留半成品条目', async () => {
    const result = await connectPresetServer(
      options(),
      { presetId: '12306' },
      {
        openBrowser: () => undefined,
        connect: async () => {
          throw new Error('缺少本机 npx 环境');
        },
      },
    );
    expect(result.ok).toBe(false);
    expect(result.error).toContain('npx');
    expect(result.servers).toHaveLength(0);
    expect(() => readFileSync(path.join(userData, 'mcp.json'), 'utf8')).toThrow();
  });

  it('标准 mcp.json 导入可批量写入并明确跳过废弃的 SSE 项', () => {
    const result = importServersFromJson(
      options(),
      JSON.stringify({
        mcpServers: {
          'my-remote': { url: 'https://example.com/mcp', description: 'Remote' },
          'old-sse': { type: 'sse', url: 'https://old.example.com/sse' },
        },
      }),
    );
    expect(result.imported).toEqual(['my-remote']);
    expect(result.skipped).toHaveLength(1);
    expect(result.skipped[0]?.name).toBe('old-sse');
    expect(result.skipped[0]?.reason).toContain('SSE');
  });
});

describe('测一台服务器', () => {
  const config: McpServerConfig = { name: 'fs', command: 'npx' };

  it('通了就报工具与资源的数量', async () => {
    const view = await testServer(config, async () => fakeConnection(3, 1));
    expect(view).toMatchObject({ tools: 3, resources: 1 });
    expect(view.error).toBeUndefined();
  });

  it('连不上就说原因，不说"失败"两个字', async () => {
    const view = await testServer(config, async () => {
      throw new Error('spawn npx ENOENT');
    });
    expect(view.error).toBe('spawn npx ENOENT');
  });

  it('测完一定把连接关掉：设置页点一下不该在进程里留一条连接', async () => {
    let closed = false;
    const connection = fakeConnection(1, 0, () => {
      closed = true;
    });
    await testServer(config, async () => connection);
    expect(closed).toBe(true);
  });
});

function fakeConnection(tools: number, resources: number, onClose = () => undefined): McpConnection {
  return fakeNamedConnection(
    Array.from({ length: tools }, (_, index) => ({
      name: `t${index}`,
      inputSchema: { type: 'object' },
    })),
    resources,
    onClose,
  );
}

function fakeNamedConnection(
  tools: McpConnection['tools'],
  resources = 0,
  onClose = () => undefined,
): McpConnection {
  return {
    config: { name: 'fs', command: 'npx' },
    serverInfo: { name: 'fake', version: '1' },
    tools,
    resources: Array.from({ length: resources }, (_, index) => ({
      uri: `mem://${index}`,
      name: `r${index}`,
    })),
    refreshTools: async () => tools,
    onToolsChanged: () => () => undefined,
    callTool: async () => ({ content: [] }),
    readResource: async () => ({ contents: [] }),
    listResourceTemplates: async () => [],
    close: async () => onClose(),
  };
}
