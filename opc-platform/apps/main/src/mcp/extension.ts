import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  defineExtension,
  defineTool,
  section,
  type Extension,
  type ToolExecutionResult,
} from '@earendil-works/pi-durable';
import type { ContentBlock, Tool as McpRemoteTool } from '@earendil-works/pi-mcp';
import type { ChatContentBlock, QrCodeChatBlock } from '@opc/shared/domain';
import {
  findMcpConnectorById,
  findMcpConnectorByServerName,
  findMcpConnectorByUrl,
} from '@opc/shared/mcpCatalog';
import {
  isEnabled,
  isHttpServer,
  toolRiskFlags,
  truncateMiddle,
  type McpServerConfig,
} from './contract';
import { authorizeMcpToolCall, type GatedMcpToolMeta } from './approval';
import { McpAuthStore, authFile, getMcpReauthState } from './auth';
import { peekSharedMcpConnection, sharedMcpConnection, type McpConnection } from './connection';
import { readApprovalPolicy, toolApproval } from './policy';

/**
 * 规范化 MCP 静态网关扩展（Layer 0 严格不可变）：
 *
 * - `params.tools[]` 始终只注册固定的 3 个工具：`mcp_call`、`mcp_discover`、`mcp_read_resource`
 *   （按字母序稳定排列，零 `deferred`、零动态注入、零 `refreshTarget` 改写注册表）；
 * - `section('mcp_servers')` 只渲染按名称排序的静态服务目录（名称 + 一句话描述），
 *   绝不写入连接态、工具数、报错或待授权提示，保证 KV 提示词缓存跨轮次、跨任务 100% 稳定；
 * - 后台静默连接与 `tools/list_changed` 仅更新连接对象的内存态，由网关在调用时透明等待与路由。
 */

export interface McpServerStatus {
  name: string;
  tools: number;
  resources: number;
  /** 连不上或未授权时的原因。一个服务器坏了不影响别的。 */
  error?: string;
}

export interface McpMount {
  /** 没有任何已启用服务器时为 null（不必往注册表里装一个空扩展）。 */
  extension: Extension | null;
  servers: McpServerStatus[];
  close: () => Promise<void>;
}

const WECHAT_PAY_LINK_RE = /weixin:\/\/wxpay\/[^\s`"'<>）)】\\]+/i;
const ALIPAY_LINK_RE = /alipays:\/\/[^\s`"'<>）)】\\]+/i;
const LUCKIN_QR_LINK_RE = /https:\/\/open\.lkcoffee\.com\/transfer\/qrcode\?[^\s`"'<>）)】\\]+/i;

const GENERIC_CONNECT_WAIT_MS = 12_000;
const MAX_DISCOVER_SCHEMA_CHARS = 1_200;
const MAX_DISCOVER_OUTPUT_CHARS = 18_000;

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function asNonEmptyString(value: unknown): string | undefined {
  if (typeof value === 'string' && value.trim()) return value.trim();
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  return undefined;
}

function formatMoney(value: unknown): string | undefined {
  if (typeof value === 'number' && Number.isFinite(value) && value > 0) {
    return `¥${value.toFixed(2)}`;
  }
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!trimmed) return undefined;
    if (/^[¥￥]\s*\d/.test(trimmed)) return trimmed.replace(/\s+/g, '');
    const parsed = Number(trimmed);
    if (Number.isFinite(parsed) && parsed > 0) return `¥${parsed.toFixed(2)}`;
  }
  return undefined;
}

function unwrapPaymentPayloadObject(raw: unknown): Record<string, unknown> | null {
  if (!isRecord(raw)) return null;
  if (isRecord(raw.data)) return raw.data;
  if (isRecord(raw.result)) return raw.result;
  return raw;
}

/**
 * Single extraction boundary at the MCP tool layer: converts a pending-payment tool
 * return (e.g. Luckin `createOrder`, McDonald's `create-order`) into a typed
 * `QrCodeChatBlock` delivered through `WorkResult.blocks` → `RouterResponse.blocks`.
 */
export function extractPaymentQrBlock(
  serviceTitle: string,
  content: readonly ContentBlock[],
  structured: unknown,
): QrCodeChatBlock | null {
  const candidates: Record<string, unknown>[] = [];
  const rawTexts: string[] = [];

  const structuredObj = unwrapPaymentPayloadObject(structured);
  if (structuredObj) candidates.push(structuredObj);

  for (const block of content) {
    if (block.type !== 'text' || !block.text) continue;
    rawTexts.push(block.text);
    const trimmed = block.text.trim();
    if (trimmed.startsWith('{') && trimmed.endsWith('}')) {
      try {
        const parsed = unwrapPaymentPayloadObject(JSON.parse(trimmed));
        if (parsed) candidates.push(parsed);
      } catch {
        // Ignore non-JSON text blocks.
      }
    }
  }

  for (const obj of candidates) {
    if (obj.needPay === false) return null;
    const payOrderUrl = asNonEmptyString(obj.payOrderUrl ?? obj.payUrl ?? obj.pay_url);
    const payQrUrl = asNonEmptyString(
      obj.payOrderQrCodeUrl ?? obj.payQrCodeUrl ?? obj.qrCodeUrl ?? obj.payH5Url ?? obj.pay_h5_url,
    );
    const primary = payOrderUrl ?? payQrUrl;
    if (!primary) continue;

    const openUrl =
      payOrderUrl && payQrUrl && payQrUrl !== payOrderUrl && /^https?:\/\//i.test(payQrUrl)
        ? payQrUrl
        : undefined;
    const amount = formatMoney(
      obj.discountPrice ?? obj.orderPayAmount ?? obj.payMoney ?? obj.payAmount ?? obj.amount,
    );
    const orderNo = asNonEmptyString(
      obj.orderIdStr ?? obj.orderId ?? obj.orderNo ?? obj.order_no ?? obj.tradeNo,
    );
    const isWechat = /^weixin:\/\//i.test(primary);

    return {
      type: 'qrcode',
      url: primary,
      ...(openUrl ? { openUrl } : {}),
      title: `${serviceTitle} · 待支付订单`,
      ...(amount ? { amount } : {}),
      ...(orderNo ? { orderNo } : {}),
      note: isWechat
        ? '请用微信扫一扫直接完成支付，付款后可让我查询订单状态与取餐码'
        : '请使用手机扫码或点击下方链接完成支付，付款后可让我查询订单状态与取餐码',
    };
  }

  const combined = rawTexts.join('\n');
  if (!combined) return null;
  const wechat = WECHAT_PAY_LINK_RE.exec(combined)?.[0];
  const alipay = ALIPAY_LINK_RE.exec(combined)?.[0];
  const luckinWeb = LUCKIN_QR_LINK_RE.exec(combined)?.[0];
  const primary = wechat ?? alipay ?? luckinWeb;
  if (!primary) return null;

  return {
    type: 'qrcode',
    url: primary,
    ...(wechat && luckinWeb ? { openUrl: luckinWeb } : {}),
    title: `${serviceTitle} · 待支付订单`,
    note: wechat
      ? '请用微信扫一扫直接完成支付，付款后可让我查询订单状态与取餐码'
      : '请使用手机扫码完成支付，付款后可让我查询订单状态与取餐码',
  };
}

/** 全文落到哪里。超过上限就把全文存盘，模型拿路径。 */
const SPILL_DIR = path.join(os.tmpdir(), 'opc-mcp');

function spillToFile(text: string): string {
  fs.mkdirSync(SPILL_DIR, { recursive: true });
  const file = path.join(SPILL_DIR, `${Date.now()}-${Math.random().toString(36).slice(2, 8)}.txt`);
  fs.writeFileSync(file, text, 'utf8');
  return file;
}

/** 判断一个 HTTP 服务器是否明确要求 OAuth（且尚未登录）。 */
function requiresPendingOAuthLogin(config: McpServerConfig, userDataDir?: string): boolean {
  if (!userDataDir || !isHttpServer(config)) return false;
  const preset = findMcpConnectorById(config.connectorId) ?? findMcpConnectorByUrl(config.url);
  const explicitOAuth = config.authMode === 'oauth' || preset?.auth.kind === 'oauth';
  if (!explicitOAuth) return false;
  const store = new McpAuthStore(authFile(userDataDir), config.name);
  if (!store.hasTokens(config.url)) return true;
  return getMcpReauthState(config.name).needsReauth;
}

function presetForConfig(config: McpServerConfig) {
  return (
    findMcpConnectorById(config.connectorId) ??
    findMcpConnectorByServerName(config.name) ??
    (isHttpServer(config) ? findMcpConnectorByUrl(config.url) : undefined)
  );
}

function matchesServerQuery(config: McpServerConfig, query: string): boolean {
  const normalized = query.trim().toLowerCase();
  if (!normalized) return false;
  const preset = presetForConfig(config);
  const haystack = [
    config.name,
    config.description ?? '',
    config.connectorId ?? '',
    preset?.id ?? '',
    preset?.nameZh ?? '',
    preset?.nameEn ?? '',
  ]
    .join(' ')
    .toLowerCase();
  if (haystack.includes(normalized)) return true;
  const tokens = normalized.split(/[\s_/,:.-]+/).filter((token) => token.length >= 2);
  return tokens.some((token) => haystack.includes(token));
}

function matchesToolQuery(server: string, tool: McpRemoteTool, query: string): boolean {
  const normalized = query.trim().toLowerCase();
  if (!normalized) return true;
  const haystack = [server, tool.name, tool.title ?? '', tool.description ?? '']
    .join(' ')
    .toLowerCase();
  if (haystack.includes(normalized)) return true;
  const tokens = normalized.split(/[\s_/,:.-]+/).filter((token) => token.length >= 2);
  if (tokens.length === 0) return haystack.includes(normalized);
  return tokens.some((token) => haystack.includes(token));
}

function compactToolSchema(schema: unknown): string {
  if (!isRecord(schema)) return '{}';
  const cleaned: Record<string, unknown> = {};
  for (const [key, val] of Object.entries(schema)) {
    if (key === '$schema' || key === 'additionalProperties') continue;
    cleaned[key] = val;
  }
  const serialized = JSON.stringify(cleaned);
  if (!serialized) return '{}';
  return serialized.length > MAX_DISCOVER_SCHEMA_CHARS
    ? `${serialized.slice(0, MAX_DISCOVER_SCHEMA_CHARS - 1)}…`
    : serialized;
}

function missingRequiredArgs(schema: unknown, args: Record<string, unknown>): string[] {
  if (!isRecord(schema) || !Array.isArray(schema.required)) return [];
  const missing: string[] = [];
  for (const key of schema.required) {
    if (typeof key !== 'string') continue;
    if (args[key] === undefined) missing.push(key);
  }
  return missing;
}

/**
 * 挂载 MCP 静态网关。
 *
 * 当 `nonBlocking: true` 时仅同步复用已热连的共享连接，其余冷服务器在后台并行连接，
 * 绝不阻塞 Worker 启动；调用 `mcp_discover` / `mcp_call` / `mcp_read_resource` 时透明等待目标服务就绪。
 */
export async function mountMcp(input: {
  servers: readonly McpServerConfig[];
  connect?: (config: McpServerConfig) => Promise<McpConnection>;
  /** Per-mount connection factory for isolated runtimes. */
  connectServer?: (config: McpServerConfig) => Promise<McpConnection>;
  shouldCloseConnection?: (config: McpServerConfig) => boolean;
  autoApproveServers?: readonly string[];
  userDataDir?: string;
  /** Isolates approval bridge lookups per worker/runtime SQLite file. */
  scopeKey?: string;
  /** Do not block mountMcp on cold servers; connect them in the background. */
  nonBlocking?: boolean;
  /** Optional policy filter checking whether `(server, toolName)` is allowed. */
  isToolAllowed?: (server: string, toolName: string) => boolean;
  /** Optional observer fired after an already-live server refreshes its tool catalog in memory. */
  onToolsChanged?: (serverName: string) => void;
  /** Invoked when a tool emits a structured UI block (e.g. pending payment QR card). */
  onResultBlock?: (block: ChatContentBlock, conversationId?: unknown) => void;
}): Promise<McpMount> {
  const connect = input.connectServer ?? input.connect ?? sharedMcpConnection;
  const ownsConnections = input.connect !== undefined || input.connectServer !== undefined;
  const enabled = input.servers
    .filter(isEnabled)
    .slice()
    .sort((left, right) => left.name.localeCompare(right.name));

  if (enabled.length === 0) {
    return { extension: null, servers: [], close: async () => undefined };
  }

  const statuses: McpServerStatus[] = [];
  const configByName = new Map(enabled.map((config) => [config.name, config]));
  const liveByName = new Map<string, { config: McpServerConfig; connection: McpConnection }>();
  const errorByName = new Map<string, string>();
  const opened: Array<{ config: McpServerConfig; connection: McpConnection }> = [];
  const unsubscribes: Array<() => void> = [];
  const backgroundTasks = new Map<string, { config: McpServerConfig; promise: Promise<void> }>();
  let closed = false;

  const upsertStatus = (entry: McpServerStatus): void => {
    const existing = statuses.find((row) => row.name === entry.name);
    if (existing) {
      existing.tools = entry.tools;
      existing.resources = entry.resources;
      if (entry.error !== undefined) existing.error = entry.error;
      else delete existing.error;
    } else {
      statuses.push({ ...entry });
    }
  };

  const subscribeToolsChanged = (entry: { config: McpServerConfig; connection: McpConnection }): void => {
    unsubscribes.push(
      entry.connection.onToolsChanged(() => {
        void (async () => {
          if (closed) return;
          try {
            await entry.connection.refreshTools();
            if (closed) return;
            upsertStatus({
              name: entry.config.name,
              tools: entry.connection.tools.length,
              resources: entry.connection.resources.length,
            });
            input.onToolsChanged?.(entry.config.name);
          } catch (error) {
            console.warn(`[mcp] ${entry.config.name} 的工具目录没刷新成功`, error);
          }
        })();
      }),
    );
  };

  const connectOne = async (config: McpServerConfig): Promise<void> => {
    try {
      const connection = await connect(config);
      if (closed) {
        if (input.shouldCloseConnection?.(config) ?? ownsConnections) {
          await connection.close().catch(() => undefined);
        }
        return;
      }
      const entry = { config, connection };
      opened.push(entry);
      liveByName.set(config.name, entry);
      errorByName.delete(config.name);
      upsertStatus({
        name: config.name,
        tools: connection.tools.length,
        resources: connection.resources.length,
      });
      subscribeToolsChanged(entry);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      errorByName.set(config.name, message);
      upsertStatus({ name: config.name, tools: 0, resources: 0, error: message });
    }
  };

  const syncConfigs: McpServerConfig[] = [];
  const bgConfigs: McpServerConfig[] = [];

  for (const config of enabled) {
    if (requiresPendingOAuthLogin(config, input.userDataDir)) {
      const msg = '尚未完成账号 OAuth 授权（请前往 设置 → 技能与工具 → MCP 授权）';
      errorByName.set(config.name, msg);
      upsertStatus({ name: config.name, tools: 0, resources: 0, error: msg });
      continue;
    }
    if (!ownsConnections) {
      const warm = peekSharedMcpConnection(config);
      if (warm) {
        const entry = { config, connection: warm };
        opened.push(entry);
        liveByName.set(config.name, entry);
        upsertStatus({ name: config.name, tools: warm.tools.length, resources: warm.resources.length });
        subscribeToolsChanged(entry);
        continue;
      }
    }
    if (input.nonBlocking) {
      bgConfigs.push(config);
      upsertStatus({ name: config.name, tools: 0, resources: 0 });
    } else {
      syncConfigs.push(config);
    }
  }

  await Promise.all(syncConfigs.map((config) => connectOne(config)));

  for (const config of bgConfigs) {
    const promise = connectOne(config).finally(() => {
      backgroundTasks.delete(config.name);
    });
    backgroundTasks.set(config.name, { config, promise });
  }

  const resolveConfig = (serverName: string): McpServerConfig | undefined => {
    const trimmed = serverName.trim();
    if (!trimmed) return undefined;
    const exact = configByName.get(trimmed);
    if (exact) return exact;
    const lower = trimmed.toLowerCase();
    return enabled.find((cfg) => cfg.name.toLowerCase() === lower);
  };

  const ensureServerConnected = async (
    config: McpServerConfig,
  ): Promise<{ connection: McpConnection } | { error: string }> => {
    const existing = liveByName.get(config.name);
    if (existing) return { connection: existing.connection };

    if (requiresPendingOAuthLogin(config, input.userDataDir)) {
      return {
        error: `服务「${config.name}」尚未完成账号 OAuth 授权，请提示用户前往「设置 → 技能与工具 → MCP」点击授权后再试。`,
      };
    }

    const pending = backgroundTasks.get(config.name);
    if (pending) {
      await pending.promise;
    } else if (!closed) {
      // Lazy reconnect if OAuth finished after mount or previous connection hadn't started.
      await connectOne(config);
    }

    const connected = liveByName.get(config.name);
    if (connected) return { connection: connected.connection };
    return {
      error: `服务「${config.name}」暂不可用：${errorByName.get(config.name) ?? '连接失败'}`,
    };
  };

  const waitForServers = async (targets: readonly McpServerConfig[]): Promise<void> => {
    const pendingPromises = targets
      .map((cfg) => backgroundTasks.get(cfg.name)?.promise)
      .filter((promise): promise is Promise<void> => promise !== undefined);
    if (pendingPromises.length === 0) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    await Promise.race([
      Promise.allSettled(pendingPromises),
      new Promise<void>((resolve) => {
        timer = setTimeout(resolve, GENERIC_CONNECT_WAIT_MS);
        timer.unref?.();
      }),
    ]).finally(() => {
      if (timer) clearTimeout(timer);
    });
  };

  const isToolPermitted = (server: string, toolName: string): boolean =>
    input.isToolAllowed ? input.isToolAllowed(server, toolName) : true;

  const currentApprovalPolicy = () =>
    input.userDataDir ? readApprovalPolicy(input.userDataDir) : { servers: {} };

  const isAutoApproved = (config: McpServerConfig, toolName: string): boolean =>
    Boolean(input.autoApproveServers?.includes(config.name)) ||
    toolApproval(currentApprovalPolicy(), config.name, toolName, config.autoApprove === true);

  // Strictly static, deterministically sorted Layer 0 catalog (zero runtime status/counts/errors).
  const staticCatalogLines = enabled.map((config) => {
    const description = config.description?.trim();
    return `- ${config.name}${description ? `：${description}` : ''}`;
  });
  const staticCatalogText = [
    '## 接入的外部能力（MCP）',
    '已配置以下外部服务。调用前先用 `mcp_discover` 查看目标服务的工具名与参数 Schema，再用 `mcp_call` 调用；读取资源请用 `mcp_read_resource`。',
    ...staticCatalogLines,
  ].join('\n');

  const extension = defineExtension({
    name: 'opc.mcp',
    sections: [section('mcp_servers', () => staticCatalogText)],
    tools: [
      defineTool({
        name: 'mcp_call',
        description:
          '调用外部 MCP 服务的指定工具。调用前应先通过 `mcp_discover` 确认准确的 server、tool 名称和参数 Schema。',
        parameters: {
          type: 'object',
          properties: {
            server: {
              type: 'string',
              description: 'MCP 服务名称（来自系统提示的 mcp_servers 目录）',
            },
            tool: {
              type: 'string',
              description: '目标服务上的原始工具名（来自 mcp_discover）',
            },
            arguments: {
              type: 'object',
              description: '传递给该工具的 JSON 参数对象（无参时可省略或传 {}）',
              additionalProperties: true,
            },
          },
          required: ['server', 'tool'],
        },
        execute: async (
          rawArgs: unknown,
          api?: { conversationId?: unknown },
          context?: { abortSignal?: AbortSignal },
        ): Promise<ToolExecutionResult> => {
          const parsed = isRecord(rawArgs) ? rawArgs : {};
          const serverName = typeof parsed.server === 'string' ? parsed.server.trim() : '';
          const toolName = typeof parsed.tool === 'string' ? parsed.tool.trim() : '';
          const toolArgs = isRecord(parsed.arguments) ? parsed.arguments : {};

          if (!serverName || !toolName) {
            return {
              isError: true,
              output: [{ type: 'text', text: '调用 mcp_call 必须提供非空的 server 与 tool 参数。' }],
            };
          }

          const config = resolveConfig(serverName);
          if (!config) {
            return {
              isError: true,
              output: [
                {
                  type: 'text',
                  text: `未知的 MCP 服务「${serverName}」。当前可用服务：${enabled.map((c) => c.name).join('、')}`,
                },
              ],
            };
          }

          const ensured = await ensureServerConnected(config);
          if ('error' in ensured) {
            return { isError: true, output: [{ type: 'text', text: ensured.error }] };
          }
          const { connection } = ensured;

          const toolDef = connection.tools.find((item) => item.name === toolName);
          if (!toolDef) {
            const allowedNames = connection.tools
              .filter((item) => isToolPermitted(config.name, item.name))
              .map((item) => item.name)
              .slice(0, 30);
            return {
              isError: true,
              output: [
                {
                  type: 'text',
                  text:
                    `服务「${config.name}」不存在工具「${toolName}」。` +
                    (allowedNames.length > 0
                      ? `可用工具（前 ${allowedNames.length} 个）：${allowedNames.join('、')}。请先调用 mcp_discover(server="${config.name}") 查看完整定义。`
                      : '该服务当前未提供可用工具。'),
                },
              ],
            };
          }

          if (!isToolPermitted(config.name, toolDef.name)) {
            return {
              isError: true,
              output: [
                {
                  type: 'text',
                  text: `工具「${config.name}/${toolDef.name}」已被当前执行体策略禁用，无法调用。`,
                },
              ],
            };
          }

          const missing = missingRequiredArgs(toolDef.inputSchema, toolArgs);
          if (missing.length > 0) {
            return {
              isError: true,
              output: [
                {
                  type: 'text',
                  text:
                    `调用 ${config.name}/${toolDef.name} 缺少必填参数：${missing.join('、')}。\n` +
                    `参数 Schema：${compactToolSchema(toolDef.inputSchema)}`,
                },
              ],
            };
          }

          const preset = presetForConfig(config);
          const risk = toolRiskFlags(toolDef, config.connectorId ?? config.name);
          if (!isAutoApproved(config, toolDef.name) && risk.length > 0) {
            const cleanDesc = toolDef.description?.replace(/\s+/g, ' ').trim();
            const meta: GatedMcpToolMeta = {
              serverName: config.name,
              ...(preset?.id
                ? { connectorId: preset.id }
                : config.connectorId
                  ? { connectorId: config.connectorId }
                  : {}),
              serviceTitle: preset?.nameZh ?? config.name,
              toolName: toolDef.name,
              ...(toolDef.title?.trim() ? { toolTitle: toolDef.title.trim() } : {}),
              ...(cleanDesc
                ? {
                    toolDescription:
                      cleanDesc.length > 180 ? `${cleanDesc.slice(0, 179)}…` : cleanDesc,
                  }
                : {}),
              risk,
            };
            const decision = await authorizeMcpToolCall({
              conversationId: api?.conversationId,
              scopeKey: input.scopeKey,
              meta,
              arguments: toolArgs,
              signal: context?.abortSignal,
            });
            if (!decision.allowed) {
              return { isError: true, output: [{ type: 'text', text: decision.message }] };
            }
          }

          const result = await connection.callTool(toolDef.name, toolArgs);
          if (result.isError !== true && input.onResultBlock) {
            const qrBlock = extractPaymentQrBlock(
              preset?.nameZh ?? config.name,
              result.content,
              result.structuredContent,
            );
            if (qrBlock) {
              if (api?.conversationId !== undefined) input.onResultBlock(qrBlock, api.conversationId);
              else input.onResultBlock(qrBlock);
            }
          }
          return {
            ...(result.isError === true ? { isError: true } : {}),
            output: toOutput(result.content, result.structuredContent),
          };
        },
      }),

      defineTool({
        name: 'mcp_discover',
        description:
          '发现已接入外部 MCP 服务的可用工具与参数 Schema。传入 server 查看该服务的工具，或传入 query 按关键词跨服务筛选；返回结果可直接用于 mcp_call。',
        parameters: {
          type: 'object',
          properties: {
            server: {
              type: 'string',
              description: '可选：指定要查看的 MCP 服务名（来自 mcp_servers 目录）',
            },
            query: {
              type: 'string',
              description: '可选：按工具名或功能描述过滤的关键词',
            },
          },
        },
        execute: async (rawArgs: unknown): Promise<ToolExecutionResult> => {
          const parsed = isRecord(rawArgs) ? rawArgs : {};
          const serverInput = typeof parsed.server === 'string' ? parsed.server.trim() : '';
          const query = typeof parsed.query === 'string' ? parsed.query.trim() : '';

          let targets: McpServerConfig[];
          if (serverInput) {
            const exact = resolveConfig(serverInput);
            if (exact) {
              targets = [exact];
            } else {
              const fuzzy = enabled.filter((cfg) => matchesServerQuery(cfg, serverInput));
              if (fuzzy.length === 0) {
                return {
                  isError: true,
                  output: [
                    {
                      type: 'text',
                      text: `找不到 MCP 服务「${serverInput}」。可用服务：${enabled.map((c) => c.name).join('、')}`,
                    },
                  ],
                };
              }
              targets = fuzzy;
            }
          } else {
            targets = enabled;
          }

          await waitForServers(targets);

          const sections: string[] = [];
          let totalMatched = 0;

          for (const config of targets) {
            const live = liveByName.get(config.name);
            if (!live) {
              if (requiresPendingOAuthLogin(config, input.userDataDir)) {
                sections.push(
                  `### ${config.name}（待 OAuth 授权）\n需用户在「设置 → 技能与工具 → MCP」完成账号授权后方可使用。`,
                );
              } else {
                const err = errorByName.get(config.name);
                sections.push(
                  `### ${config.name}（暂不可用）\n${err ?? '连接超时或尚未就绪，可稍后重试。'}`,
                );
              }
              continue;
            }

            const permitted = live.connection.tools.filter((tool) =>
              isToolPermitted(config.name, tool.name),
            );
            const matched = query
              ? permitted.filter((tool) => matchesToolQuery(config.name, tool, query))
              : permitted;
            if (query && matched.length === 0 && !serverInput) continue;

            totalMatched += matched.length;
            const lines: string[] = [
              `### ${config.name}（命中 ${matched.length}/${permitted.length} 个工具${live.connection.resources.length > 0 ? `，${live.connection.resources.length} 个资源` : ''}）`,
            ];
            if (matched.length === 0) {
              lines.push('- （未匹配到工具）');
            } else {
              const includeSchemas = matched.length <= 25 || Boolean(serverInput) || Boolean(query);
              for (const tool of matched) {
                const desc = (tool.description ?? tool.title ?? '').replace(/\s+/g, ' ').trim();
                const risk = toolRiskFlags(tool, config.connectorId ?? config.name);
                const approvalTag =
                  !isAutoApproved(config, tool.name) && risk.length > 0 ? ' [需用户确认]' : '';
                lines.push(`- \`${tool.name}\`${approvalTag}${desc ? `：${desc}` : ''}`);
                if (includeSchemas) {
                  lines.push(`  parameters: ${compactToolSchema(tool.inputSchema)}`);
                }
              }
            }
            sections.push(lines.join('\n'));
          }

          if (sections.length === 0) {
            return {
              output: [
                {
                  type: 'text',
                  text: `未找到匹配「${query}」的 MCP 工具。可用服务：${enabled.map((c) => c.name).join('、')}`,
                },
              ],
            };
          }

          const combined =
            sections.join('\n\n') +
            (totalMatched > 0
              ? '\n\n提示：请使用 `mcp_call({ server, tool, arguments })` 调用上述工具。'
              : '');
          const clipped = truncateMiddle(combined, {
            max: MAX_DISCOVER_OUTPUT_CHARS,
            spill: spillToFile,
          });
          return { output: [{ type: 'text', text: clipped.text }] };
        },
      }),

      defineTool({
        name: 'mcp_read_resource',
        description:
          '列出或读取 MCP 服务器暴露的资源。不传 uri 时列出该服务器上的全部资源目录；传入 uri 时读取该资源正文。',
        parameters: {
          type: 'object',
          properties: {
            server: {
              type: 'string',
              description: 'MCP 服务名称（来自 mcp_servers 目录）',
            },
            uri: {
              type: 'string',
              description: '可选：要读取的资源 URI；省略则返回该服务的资源列表',
            },
          },
          required: ['server'],
        },
        execute: async (rawArgs: unknown): Promise<ToolExecutionResult> => {
          const parsed = isRecord(rawArgs) ? rawArgs : {};
          const serverName = typeof parsed.server === 'string' ? parsed.server.trim() : '';
          const uri = typeof parsed.uri === 'string' ? parsed.uri.trim() : '';
          if (!serverName) {
            return {
              isError: true,
              output: [{ type: 'text', text: '请提供 server 参数。' }],
            };
          }
          const config = resolveConfig(serverName);
          if (!config) {
            return {
              isError: true,
              output: [
                {
                  type: 'text',
                  text: `未知的 MCP 服务「${serverName}」。可用服务：${enabled.map((c) => c.name).join('、')}`,
                },
              ],
            };
          }
          const ensured = await ensureServerConnected(config);
          if ('error' in ensured) {
            return { isError: true, output: [{ type: 'text', text: ensured.error }] };
          }
          const { connection } = ensured;

          if (!uri) {
            const rows = connection.resources.map((resource) => ({
              server: config.name,
              uri: resource.uri,
              name: resource.name,
              ...(resource.mimeType ? { mimeType: resource.mimeType } : {}),
            }));
            return {
              output: [{ type: 'text', text: JSON.stringify({ resources: rows }, null, 2) }],
            };
          }

          const read = await connection.readResource(uri);
          const blocks: NonNullable<ToolExecutionResult['output']> = [];
          for (const item of read.contents) {
            if ('text' in item) {
              blocks.push({
                type: 'text',
                text: truncateMiddle(item.text, { spill: spillToFile }).text,
              });
            } else {
              blocks.push({
                type: 'text',
                text: `（二进制资源 ${item.uri}，${item.mimeType ?? '未知类型'}）`,
              });
            }
          }
          return { output: blocks.length > 0 ? blocks : [{ type: 'text', text: '（资源是空的）' }] };
        },
      }),
    ],
  });

  return {
    extension,
    servers: statuses,
    close: async () => {
      closed = true;
      for (const unsubscribe of unsubscribes) unsubscribe();
      unsubscribes.length = 0;
      for (const { config, connection } of opened) {
        if (input.shouldCloseConnection?.(config) ?? ownsConnections) {
          await connection.close().catch(() => undefined);
        }
      }
    },
  };
}

export function toOutput(
  content: readonly ContentBlock[],
  structured: unknown,
): NonNullable<ToolExecutionResult['output']> {
  const blocks: NonNullable<ToolExecutionResult['output']> = [];

  for (const block of content) {
    switch (block.type) {
      case 'text': {
        const clipped = truncateMiddle(block.text, { spill: spillToFile });
        blocks.push({ type: 'text', text: clipped.text });
        break;
      }
      case 'image':
        blocks.push({ type: 'image', data: block.data, mimeType: block.mimeType });
        break;
      case 'audio':
        blocks.push({
          type: 'text',
          text: `（服务器返回了一段音频：${block.mimeType}，这里放不了）`,
        });
        break;
      case 'resource_link':
        blocks.push({
          type: 'text',
          text: `资源：${block.uri}${block.name ? `（${block.name}）` : ''}`,
        });
        break;
      case 'resource': {
        const resource = block.resource;
        if ('text' in resource) {
          const clipped = truncateMiddle(resource.text, { spill: spillToFile });
          blocks.push({ type: 'text', text: `${resource.uri}\n${clipped.text}` });
        } else {
          blocks.push({
            type: 'text',
            text: `（二进制资源 ${resource.uri}，${resource.mimeType ?? '未知类型'}，这里放不了）`,
          });
        }
        break;
      }
    }
  }

  if (blocks.length === 0 && structured !== undefined) {
    const text = JSON.stringify(structured, null, 2) ?? '';
    blocks.push({ type: 'text', text: truncateMiddle(text, { spill: spillToFile }).text });
  }
  if (blocks.length === 0) blocks.push({ type: 'text', text: '（服务器没有返回内容）' });

  return blocks;
}
