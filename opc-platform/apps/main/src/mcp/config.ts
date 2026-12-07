import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type {
  McpAuthMode,
  McpExposure,
  McpOAuthConfig,
  McpServerConfig,
} from './contract';

/**
 * 服务器配置从哪来。
 *
 * 先读**我们自己的** `mcp.json`（在 userData 下），再读 pi 的 `~/.pi/agent/mcp.json`——
 * 后者是白送的：用过 pi 的人不必再填一遍，而两份配置的形状是同一个（MCP 生态的
 * `mcpServers`）。同名时我们的赢：那是这个人在这台机器上为**这个应用**做的选择。
 *
 * 不读项目目录下的 `.mcp.json`：那是"仓库自带"的配置，打开一个陌生仓库就连上它声明的
 * 服务器，等于让 clone 变成一次安装。
 */
export function readMcpConfig(options: { userDataDir: string; homeDir?: string }): {
  servers: McpServerConfig[];
  sources: string[];
} {
  const home = options.homeDir ?? os.homedir();
  const sources = [
    path.join(options.userDataDir, 'mcp.json'),
    path.join(home, '.pi', 'agent', 'mcp.json'),
  ];

  const servers = new Map<string, McpServerConfig>();
  const used: string[] = [];

  // 后面的赢，所以从低优先级的开始读。
  for (const file of [...sources].reverse()) {
    const parsed = readFile(file);
    if (!parsed) continue;
    used.unshift(file);
    for (const server of parsed) servers.set(server.name, server);
  }

  return { servers: [...servers.values()], sources: used };
}

const mcpFileCache = new Map<
  string,
  { mtimeMs: number; size: number; servers: McpServerConfig[] | null }
>();

/** 一个文件里的 `mcpServers`。坏条目跳过并留一句警告——一条配置写错不该让所有服务器消失。 */
export function readFile(file: string): McpServerConfig[] | null {
  let stat: fs.Stats;
  try {
    stat = fs.statSync(file);
  } catch {
    mcpFileCache.delete(file);
    return null;
  }

  const cached = mcpFileCache.get(file);
  if (cached && cached.mtimeMs === stat.mtimeMs && cached.size === stat.size) {
    return cached.servers ? [...cached.servers] : null;
  }

  let text: string;
  try {
    text = fs.readFileSync(file, 'utf8');
  } catch {
    mcpFileCache.delete(file);
    return null;
  }

  let raw: unknown;
  try {
    raw = JSON.parse(stripJsonComments(text));
  } catch (error) {
    console.warn(`[mcp] ${file} 不是合法 JSON，跳过`, error);
    mcpFileCache.set(file, { mtimeMs: stat.mtimeMs, size: stat.size, servers: null });
    return null;
  }

  const table = (raw as { mcpServers?: unknown })?.mcpServers;
  if (!table || typeof table !== 'object') {
    mcpFileCache.set(file, { mtimeMs: stat.mtimeMs, size: stat.size, servers: [] });
    return [];
  }

  const servers: McpServerConfig[] = [];
  for (const [name, value] of Object.entries(table as Record<string, unknown>)) {
    const server = normalize(name, value);
    if (server) servers.push(server);
  }
  mcpFileCache.set(file, { mtimeMs: stat.mtimeMs, size: stat.size, servers });
  return [...servers];
}

/**
 * 解析界面粘贴的标准 `mcp.json` / `mcpServers` 片段，返回可导入的服务器与逐条跳过原因。
 */
export function parseMcpJsonSnippet(rawText: string): {
  servers: McpServerConfig[];
  skipped: Array<{ name: string; reason: string }>;
} {
  let parsed: unknown;
  try {
    parsed = JSON.parse(stripJsonComments(rawText));
  } catch (error) {
    throw new Error(`JSON 格式无效：${error instanceof Error ? error.message : String(error)}`, {
      cause: error,
    });
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('请粘贴包含 mcpServers 对象（或服务器映射表）的合法 JSON');
  }

  const root = parsed as Record<string, unknown>;
  const table =
    root.mcpServers && typeof root.mcpServers === 'object' && !Array.isArray(root.mcpServers)
      ? (root.mcpServers as Record<string, unknown>)
      : root;

  const servers: McpServerConfig[] = [];
  const skipped: Array<{ name: string; reason: string }> = [];

  for (const [rawName, value] of Object.entries(table)) {
    const name = rawName.trim();
    if (!/^[A-Za-z0-9_-]+$/.test(name)) {
      skipped.push({ name: rawName, reason: '名称只能包含字母、数字、_ 和 -' });
      continue;
    }
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
      skipped.push({ name, reason: '配置项不是对象' });
      continue;
    }
    const entry = value as Record<string, unknown>;
    if (entry.type === 'sse') {
      skipped.push({ name, reason: '不支持已废弃的 SSE 协议，请改用 Streamable HTTP 端点' });
      continue;
    }
    const server = normalize(name, value);
    if (!server) {
      skipped.push({ name, reason: '缺少有效的 url（HTTP）或 command（stdio）字段' });
      continue;
    }
    servers.push(server);
  }

  return { servers, skipped };
}

/** 条目 → 我们的形状。认不出来的条目返回 null（并说一句为什么）。 */
export function normalize(name: string, value: unknown): McpServerConfig | null {
  if (!value || typeof value !== 'object') {
    console.warn(`[mcp] ${name}：配置不是一个对象，跳过`);
    return null;
  }
  const entry = value as Record<string, unknown>;
  const timeout =
    typeof entry.timeoutSeconds === 'number'
      ? entry.timeoutSeconds
      : typeof entry.timeout === 'number'
        ? entry.timeout
        : undefined;
  const common = {
    name,
    ...(entry.enabled === false ? { enabled: false } : {}),
    ...(entry.autoApprove === true ? { autoApprove: true } : {}),
    ...(isExposure(entry.exposure) ? { exposure: entry.exposure } : {}),
    ...(timeout !== undefined ? { timeoutSeconds: timeout } : {}),
    ...(typeof entry.description === 'string' ? { description: entry.description } : {}),
    ...(typeof entry.connectorId === 'string' && entry.connectorId.trim()
      ? { connectorId: entry.connectorId.trim() }
      : {}),
  };

  // SSE 明确不支持（pi 也是）：声明了 sse 的服务器通常也提供 streamable HTTP。
  if (entry.type === 'sse') {
    console.warn(`[mcp] ${name}：不支持 SSE，用它的 streamable HTTP 地址（通常是 /mcp）`);
    return null;
  }

  if (typeof entry.url === 'string' && /^https?:\/\//i.test(entry.url.trim())) {
    const headers = stringRecord(entry.headers);
    const oauth = normalizeOAuth(entry.oauth);
    const authMode = isAuthMode(entry.authMode) ? entry.authMode : undefined;
    return {
      ...common,
      url: entry.url.trim(),
      ...(headers ? { headers } : {}),
      ...(oauth ? { oauth } : {}),
      ...(authMode ? { authMode } : {}),
    };
  }

  if (typeof entry.command === 'string' && entry.command.trim()) {
    const args = Array.isArray(entry.args)
      ? entry.args.filter((item): item is string => typeof item === 'string')
      : undefined;
    const env = stringRecord(entry.env);
    return {
      ...common,
      command: entry.command.trim(),
      ...(args && args.length > 0 ? { args } : {}),
      ...(env ? { env } : {}),
      ...(typeof entry.cwd === 'string' && entry.cwd.trim()
        ? { cwd: expandHome(entry.cwd.trim()) }
        : {}),
    };
  }

  console.warn(`[mcp] ${name}：既没有 command 也没有合法 url，跳过`);
  return null;
}

export function normalizeOAuth(value: unknown): McpOAuthConfig | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
  const raw = value as Record<string, unknown>;
  const out: McpOAuthConfig = {};
  if (typeof raw.clientId === 'string' && raw.clientId.trim()) out.clientId = raw.clientId.trim();
  if (typeof raw.clientSecret === 'string' && raw.clientSecret.trim()) {
    out.clientSecret = raw.clientSecret.trim();
  }
  if (
    typeof raw.callbackPort === 'number' &&
    Number.isInteger(raw.callbackPort) &&
    raw.callbackPort >= 1 &&
    raw.callbackPort <= 65535
  ) {
    out.callbackPort = raw.callbackPort;
  }
  if (typeof raw.callbackUrl === 'string' && isLoopbackHttpUrl(raw.callbackUrl.trim())) {
    out.callbackUrl = raw.callbackUrl.trim();
  }
  if (typeof raw.scope === 'string' && raw.scope.trim()) out.scope = raw.scope.trim();
  if (typeof raw.clientName === 'string' && raw.clientName.trim()) {
    out.clientName = raw.clientName.trim();
  }
  if (
    raw.clientRegistration === 'auto' ||
    raw.clientRegistration === 'dcr' ||
    raw.clientRegistration === 'cimd'
  ) {
    out.clientRegistration = raw.clientRegistration;
  }
  if (
    typeof raw.authServerMetadataUrl === 'string' &&
    isValidAuthMetadataUrl(raw.authServerMetadataUrl.trim())
  ) {
    out.authServerMetadataUrl = raw.authServerMetadataUrl.trim();
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

function isLoopbackHttpUrl(value: string): boolean {
  try {
    const parsed = new URL(value);
    if (parsed.protocol !== 'http:') return false;
    return (
      parsed.hostname === '127.0.0.1' ||
      parsed.hostname === 'localhost' ||
      parsed.hostname === '[::1]'
    );
  } catch {
    return false;
  }
}

function isValidAuthMetadataUrl(value: string): boolean {
  try {
    const parsed = new URL(value);
    return parsed.protocol === 'https:' || isLoopbackHttpUrl(value);
  } catch {
    return false;
  }
}

function isExposure(value: unknown): value is McpExposure {
  return value === 'deferred' || value === 'direct' || value === 'hidden';
}

function isAuthMode(value: unknown): value is McpAuthMode {
  return value === 'oauth' || value === 'secret' || value === 'none';
}

function stringRecord(value: unknown): Record<string, string> | undefined {
  if (!value || typeof value !== 'object') return undefined;
  const entries = Object.entries(value as Record<string, unknown>).filter(
    (pair): pair is [string, string] => typeof pair[1] === 'string',
  );
  return entries.length > 0 ? Object.fromEntries(entries) : undefined;
}

/** `~/x` → `$HOME/x`。命令、参数、cwd 里都允许。 */
function expandHome(value: string): string {
  if (value === '~') return os.homedir();
  if (value.startsWith('~/')) return path.join(os.homedir(), value.slice(2));
  return value;
}

/** 配置是给人手写的，允许注释（JSONC 的那一半）。 */
function stripJsonComments(text: string): string {
  return text
    .replace(/^\uFEFF/, '')
    .replace(/^\s*\/\/.*$/gm, '')
    .replace(/\/\*[\s\S]*?\*\//g, '');
}
