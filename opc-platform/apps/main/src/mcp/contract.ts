import type { Tool, ToolAnnotations } from '@earendil-works/pi-mcp';
import {
  findMcpConnectorById,
  findMcpConnectorByUrl,
  matchesConnectorApprovalGuard,
} from '@opc/shared/mcpCatalog';

/**
 * MCP 服务器配置与策略命名规范。
 *
 * 形状兼容 pi / Cursor / Claude Code 的 `mcp.json`（含标准 `oauth` / `headers` / `env` 段），
 * 并在此基础上扩展 `enabled` / `autoApprove` / `timeoutSeconds` / `connectorId` / `authMode`。
 * 运行时通过固定静态 3 工具网关（`mcp_discover` / `mcp_call` / `mcp_read_resource`）访问，
 * 避免动态工具注入破坏 KV 提示词缓存。
 */

export type McpAuthMode = 'oauth' | 'secret' | 'none';

export interface McpOAuthConfig {
  clientId?: string;
  clientSecret?: string;
  callbackPort?: number;
  callbackUrl?: string;
  scope?: string;
  clientName?: string;
  clientRegistration?: 'auto' | 'dcr' | 'cimd';
  authServerMetadataUrl?: string;
}

interface Common {
  /** 服务器名，仅允许字母、数字、`_`、`-`。 */
  name: string;
  enabled?: boolean;
  /** 跳过高影响工具的逐次审批。默认 false，保持安全。 */
  autoApprove?: boolean;
  timeoutSeconds?: number;
  /** 一句话说明它提供什么，写入静态 `mcp_servers` 目录。 */
  description?: string;
  /** 关联官方连接器目录 ID（便于图标、文档与交易安全护栏匹配）。 */
  connectorId?: string;
}

export interface McpStdioServer extends Common {
  command: string;
  args?: string[];
  env?: Record<string, string>;
  cwd?: string;
}

export interface McpHttpServer extends Common {
  url: string;
  headers?: Record<string, string>;
  oauth?: McpOAuthConfig;
  authMode?: McpAuthMode;
}

export type McpServerConfig = McpStdioServer | McpHttpServer;

export const isStdioServer = (server: McpServerConfig): server is McpStdioServer =>
  typeof (server as McpStdioServer).command === 'string';

export const isHttpServer = (server: McpServerConfig): server is McpHttpServer =>
  typeof (server as McpHttpServer).url === 'string';

export const isEnabled = (server: McpServerConfig): boolean => server.enabled !== false;

/** Canonical tool policy / approval permit identifier for an MCP tool: `mcp:<server>:<tool>`. */
export function mcpToolPolicyKey(server: string, tool: string): string {
  return `mcp:${server}:${tool}`;
}

/** 占位符格式：`${SECRET_KEY}`，仅允许大写/小写字母、数字和下划线。 */
export const MCP_SECRET_PLACEHOLDER_RE = /\$\{([A-Za-z_][A-Za-z0-9_]*)\}/g;

const SENSITIVE_QUERY_KEYS = new Set([
  'key',
  'ak',
  'token',
  'api_key',
  'apikey',
  'access_token',
  'secret',
  'auth',
  'authorization',
]);

/** 提取配置中引用的全部 `${SECRET_KEY}` 名称（去重）。 */
export function extractSecretPlaceholders(config: McpServerConfig): string[] {
  const keys = new Set<string>();
  const collect = (value: string | undefined) => {
    if (!value) return;
    for (const match of value.matchAll(MCP_SECRET_PLACEHOLDER_RE)) {
      if (match[1]) keys.add(match[1]);
    }
  };
  if (isHttpServer(config)) {
    collect(config.url);
    for (const value of Object.values(config.headers ?? {})) collect(value);
    collect(config.oauth?.clientSecret);
  } else {
    for (const value of Object.values(config.env ?? {})) collect(value);
  }
  return [...keys];
}

/**
 * 推导 HTTP 服务器的实际认证模式：
 * 1. 显式 `authMode` 优先；
 * 2. 匹配官方目录预设时沿用其认证类型；
 * 3. 含 `Authorization` / `X-API-Key` 请求头、`${SECRET}` 占位符或敏感查询参数时视为 `secret`；
 * 4. 其余 HTTP 服务器默认走标准 MCP OAuth（若服务端免鉴权，首次握手不会返回 401，也能直接连）。
 */
export function resolveHttpAuthMode(config: McpHttpServer): McpAuthMode {
  if (config.authMode) return config.authMode;
  const preset = findMcpConnectorById(config.connectorId) ?? findMcpConnectorByUrl(config.url);
  if (preset) return preset.auth.kind;
  const headerKeys = Object.keys(config.headers ?? {}).map((key) => key.toLowerCase());
  if (
    headerKeys.includes('authorization') ||
    headerKeys.includes('x-api-key') ||
    headerKeys.includes('api-key')
  ) {
    return 'secret';
  }
  if (extractSecretPlaceholders(config).length > 0) return 'secret';
  try {
    const parsed = new URL(config.url);
    for (const [param] of parsed.searchParams) {
      if (SENSITIVE_QUERY_KEYS.has(param.toLowerCase())) return 'secret';
    }
  } catch {
    // Keep default oauth when URL cannot be parsed
  }
  return 'oauth';
}

/** 面向界面的脱敏目标地址：遮罩查询参数中的密钥值与占位符，不暴露任何明文凭据。 */
export function redactServerTarget(config: McpServerConfig): string {
  if (isStdioServer(config)) {
    return [config.command, ...(config.args ?? [])].join(' ');
  }
  const url = config.url;
  try {
    const normalized = url.replace(MCP_SECRET_PLACEHOLDER_RE, '__SECRET__');
    const parsed = new URL(normalized);
    let mutated = false;
    for (const key of [...parsed.searchParams.keys()]) {
      const value = parsed.searchParams.get(key) ?? '';
      if (SENSITIVE_QUERY_KEYS.has(key.toLowerCase()) || value.includes('__SECRET__')) {
        parsed.searchParams.set(key, '***');
        mutated = true;
      }
    }
    if (mutated) return parsed.toString().replace(/%2A%2A%2A/g, '***');
    return url.replace(MCP_SECRET_PLACEHOLDER_RE, '***');
  } catch {
    return url.replace(MCP_SECRET_PLACEHOLDER_RE, '***');
  }
}

/**
 * 一次工具结果的上限。超过就把中间挖掉，全文另存。
 *
 * 和 pi 内置 MCP 同一个数：一个工具吐回一份 200 KB 的 JSON 是常态，整段塞进上下文等于
 * 让这一轮之后什么都看不见。挖中间而不是截尾：开头是形状、结尾是结论，中间是可以再查的
 * 细节。
 */
export const MAX_MCP_TEXT = 20_000;

export interface Truncated {
  text: string;
  /** 全文被存到哪里；没超限时为 undefined。 */
  spillPath?: string;
  /** 挖掉了多少字符。 */
  dropped: number;
}

export function truncateMiddle(
  text: string,
  options: { max?: number; spill: (text: string) => string },
): Truncated {
  const max = options.max ?? MAX_MCP_TEXT;
  if (text.length <= max) return { text, dropped: 0 };

  const keep = Math.floor((max - 80) / 2);
  const head = text.slice(0, keep);
  const tail = text.slice(-keep);
  const dropped = text.length - keep * 2;
  const spillPath = options.spill(text);
  return {
    text: `${head}\n…（中间略去 ${dropped} 字符，全文在 ${spillPath}）…\n${tail}`,
    spillPath,
    dropped,
  };
}

/**
 * 这个工具要不要先问一句（只看服务端自带注解）。
 * 遵循 MCP ToolAnnotations 规范：明确标记 `readOnlyHint: true` 且非破坏性的查询工具不需要弹窗打断。
 */
export function needsApproval(annotations: ToolAnnotations | undefined): boolean {
  if (!annotations) return false;
  if (annotations.readOnlyHint === true && annotations.destructiveHint !== true) return false;
  return annotations.destructiveHint === true || annotations.openWorldHint === true;
}

/**
 * 综合风险判定：服务端声明注解 OR 官方交易型连接器的兜底审批护栏。
 */
export function toolRiskFlags(
  tool: Pick<Tool, 'name' | 'annotations'>,
  connectorIdOrName?: string,
): ('destructive' | 'openWorld' | 'guard')[] {
  const risk: ('destructive' | 'openWorld' | 'guard')[] = [];
  if (tool.annotations?.destructiveHint === true) risk.push('destructive');
  if (tool.annotations?.openWorldHint === true) risk.push('openWorld');
  if (risk.length === 0 && matchesConnectorApprovalGuard(connectorIdOrName, tool.name)) {
    risk.push('guard');
  }
  return risk;
}

export function needsToolApproval(
  tool: Pick<Tool, 'name' | 'annotations'>,
  connectorIdOrName?: string,
): boolean {
  return toolRiskFlags(tool, connectorIdOrName).length > 0;
}
