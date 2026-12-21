import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { defineExtension, defineTool, section, type Extension, type ToolExecutionResult } from '@earendil-works/pi-durable';
import type { ContentBlock } from '@earendil-works/pi-mcp';
import type { ChatContentBlock, QrCodeChatBlock } from '@opc/shared/domain';
import {
  findMcpConnectorById,
  findMcpConnectorByServerName,
  findMcpConnectorByUrl,
} from '@opc/shared/mcpCatalog';
import {
  exposureOf,
  isEnabled,
  isHttpServer,
  toolRiskFlags,
  truncateMiddle,
  uniqueToolNames,
  type McpServerConfig,
} from './contract';
import { approvalHook, type GatedMcpToolMeta } from './approval';
import { McpAuthStore, authFile, getMcpReauthState } from './auth';
import { peekSharedMcpConnection, sharedMcpConnection, type McpConnection } from './connection';
import { readApprovalPolicy, toolApproval } from './policy';

/**
 * MCP 挂进执行体的方式。
 *
 * 形状照抄 pi 内置 MCP（`pi.dev/docs/latest/mcp`）：`mcp__<server>__<tool>`，默认
 * `deferred`（`tool_search` 搜到才进上下文），一个服务器可以整体 `hidden`。
 *
 * 这里只做"把服务器的工具变成我们的工具"，不发明协议：连接、目录、调用、资源都在
 * `@earendil-works/pi-mcp` 里，那是官方独立客户端。
 */

export interface McpServerStatus {
  name: string;
  tools: number;
  resources: number;
  /** 连不上或未授权时的原因。一个服务器坏了不影响别的。 */
  error?: string;
}

const WECHAT_PAY_LINK_RE = /weixin:\/\/wxpay\/[^\s`"'<>）)】\\]+/i;
const ALIPAY_LINK_RE = /alipays:\/\/[^\s`"'<>）)】\\]+/i;
const LUCKIN_QR_LINK_RE = /https:\/\/open\.lkcoffee\.com\/transfer\/qrcode\?[^\s`"'<>）)】\\]+/i;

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

  // Fallback: scan plain-text MCP tool output for known payment QR URLs.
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

export interface McpMount {
  /** 没有任何可用服务器时为 null（不必往注册表里装一个空扩展）。 */
  extension: Extension | null;
  servers: McpServerStatus[];
  /**
   * 服务器换了工具时，把重新造好的扩展交给这里去**就地替换**。
   */
  refreshTarget?: (extension: Extension) => void;
  /**
   * Awaits any matching background-connecting MCP servers (when mounted with `nonBlocking: true`)
   * and hot-refreshes `refreshTarget` so `tool_search` immediately sees their tools.
   * Returns `true` if one or more servers became newly live.
   */
  ensureReady?: (queryOrServer?: string) => Promise<boolean>;
  close: () => Promise<void>;
}

/** 全文落到哪里。和 pi 一样：超过上限就把全文存盘，模型拿路径。 */
const SPILL_DIR = path.join(os.tmpdir(), 'opc-mcp');

function spillToFile(text: string): string {
  fs.mkdirSync(SPILL_DIR, { recursive: true });
  const file = path.join(SPILL_DIR, `${Date.now()}-${Math.random().toString(36).slice(2, 8)}.txt`);
  fs.writeFileSync(file, text, 'utf8');
  return file;
}

/** 判断一个 HTTP 服务器是否明确要求 OAuth（且尚未登录），避免建任务时无效握手报错。 */
function requiresPendingOAuthLogin(config: McpServerConfig, userDataDir?: string): boolean {
  if (!userDataDir || !isHttpServer(config)) return false;
  const preset = findMcpConnectorById(config.connectorId) ?? findMcpConnectorByUrl(config.url);
  const explicitOAuth = config.authMode === 'oauth' || preset?.auth.kind === 'oauth';
  if (!explicitOAuth) return false;
  const store = new McpAuthStore(authFile(userDataDir), config.name);
  if (!store.hasTokens(config.url)) return true;
  return getMcpReauthState(config.name).needsReauth;
}

function matchesServerQuery(config: McpServerConfig, query: string): boolean {
  const normalized = query.trim().toLowerCase();
  if (!normalized) return false;
  const preset =
    findMcpConnectorById(config.connectorId) ??
    findMcpConnectorByServerName(config.name) ??
    (isHttpServer(config) ? findMcpConnectorByUrl(config.url) : undefined);
  const haystack = [
    config.name,
    config.description ?? '',
    config.connectorId ?? '',
    preset?.id ?? '',
    preset?.nameZh ?? '',
  ]
    .join(' ')
    .toLowerCase();
  const tokens = normalized.split(/[\s_/,:.-]+/).filter((token) => token.length >= 2);
  if (tokens.length === 0) return haystack.includes(normalized);
  return tokens.some((token) => haystack.includes(token));
}

const GENERIC_ENSURE_READY_TIMEOUT_MS = 10_000;

/**
 * 挂载。并行连接所有就绪服务器（每台各有超时）；
 * 尚未完成 OAuth 授权或连接失败的服务器不会阻塞其它服务器，并在提示词中友好说明。
 * 当 `nonBlocking: true` 时，仅复用已热连或 `eagerServers` 命中的服务器，
 * 其余冷服务器在后台异步连接并在就绪后通过 `refreshTarget` 热更新（或由 `ensureReady` 按需等待）。
 */
export async function mountMcp(input: {
  servers: readonly McpServerConfig[];
  connect?: (config: McpServerConfig) => Promise<McpConnection>;
  /** Per-mount connection factory for isolated runtimes such as desktop sessions. */
  connectServer?: (config: McpServerConfig) => Promise<McpConnection>;
  shouldCloseConnection?: (config: McpServerConfig) => boolean;
  autoApproveServers?: readonly string[];
  userDataDir?: string;
  /** Isolates approval bridge lookups per worker/runtime SQLite file. */
  scopeKey?: string;
  /** Do not block mountMcp on cold servers not listed in `eagerServers`. */
  nonBlocking?: boolean;
  /** Servers that should still be awaited upfront even when `nonBlocking` is true. */
  eagerServers?: ReadonlySet<string>;
  onToolsChanged?: (extension: Extension) => void;
  /** Invoked when a tool emits a structured UI block (e.g. pending payment QR card). */
  onResultBlock?: (block: ChatContentBlock, conversationId?: unknown) => void;
}): Promise<McpMount> {
  const connect = input.connectServer ?? input.connect ?? sharedMcpConnection;
  const ownsConnections = input.connect !== undefined || input.connectServer !== undefined;
  const statuses: McpServerStatus[] = [];
  const pendingAuthNames: string[] = [];
  const opened: Array<{ config: McpServerConfig; connection: McpConnection }> = [];
  const live: Array<{ config: McpServerConfig; connection: McpConnection }> = [];
  const unsubscribes: Array<() => void> = [];
  const connectingConfigs = new Map<string, McpServerConfig>();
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

  const enabled = input.servers.filter(isEnabled);
  const approvalPolicy = input.userDataDir ? readApprovalPolicy(input.userDataDir) : { servers: {} };

  const syncConfigs: McpServerConfig[] = [];
  const bgConfigs: McpServerConfig[] = [];

  for (const config of enabled) {
    if (requiresPendingOAuthLogin(config, input.userDataDir)) {
      pendingAuthNames.push(config.name);
      upsertStatus({
        name: config.name,
        tools: 0,
        resources: 0,
        error: '尚未完成账号 OAuth 授权（请前往 设置 → 能力 → 外部服务 授权）',
      });
      continue;
    }
    if (!ownsConnections) {
      const warm = peekSharedMcpConnection(config);
      if (warm) {
        opened.push({ config, connection: warm });
        live.push({ config, connection: warm });
        upsertStatus({ name: config.name, tools: warm.tools.length, resources: warm.resources.length });
        continue;
      }
    }
    if (input.nonBlocking && !input.eagerServers?.has(config.name)) {
      bgConfigs.push(config);
      connectingConfigs.set(config.name, config);
      upsertStatus({ name: config.name, tools: 0, resources: 0 });
    } else {
      syncConfigs.push(config);
    }
  }

  await Promise.all(
    syncConfigs.map(async (config) => {
      try {
        const connection = await connect(config);
        opened.push({ config, connection });
        live.push({ config, connection });
        upsertStatus({
          name: config.name,
          tools: connection.tools.length,
          resources: connection.resources.length,
        });
      } catch (error) {
        upsertStatus({
          name: config.name,
          tools: 0,
          resources: 0,
          error: error instanceof Error ? error.message : String(error),
        });
      }
    }),
  );

  if (live.length === 0 && bgConfigs.length === 0) {
    return { extension: null, servers: statuses, close: async () => undefined };
  }

  const build = (): Extension => {
    const flat = live.flatMap((entry) =>
      entry.connection.tools.map((tool) => ({
        server: entry.config.name,
        tool,
        connection: entry.connection,
        config: entry.config,
      })),
    );
    const names = uniqueToolNames(
      flat.map((entry) => ({ server: entry.server, tool: entry.tool.name })),
    );

    const gated = new Map<string, GatedMcpToolMeta>();
    const tools = flat.map((entry, index) => {
      const name = names[index]!;
      const exposure = exposureOf(entry.config);
      const description = entry.tool.description ?? entry.tool.title ?? entry.tool.name;
      const preset =
        findMcpConnectorById(entry.config.connectorId) ??
        findMcpConnectorByServerName(entry.server) ??
        (isHttpServer(entry.config) ? findMcpConnectorByUrl(entry.config.url) : undefined);
      const autoApprove =
        input.autoApproveServers?.includes(entry.server) ||
        toolApproval(
          approvalPolicy,
          entry.server,
          entry.tool.name,
          entry.config.autoApprove === true,
        );
      const risk = toolRiskFlags(entry.tool, entry.config.connectorId ?? entry.server);
      if (!autoApprove && risk.length > 0) {
        const cleanDesc = entry.tool.description?.replace(/\s+/g, ' ').trim();
        gated.set(name, {
          serverName: entry.server,
          ...(preset?.id ? { connectorId: preset.id } : entry.config.connectorId ? { connectorId: entry.config.connectorId } : {}),
          serviceTitle: preset?.nameZh ?? entry.server,
          toolName: entry.tool.name,
          ...(entry.tool.title?.trim() ? { toolTitle: entry.tool.title.trim() } : {}),
          ...(cleanDesc ? { toolDescription: cleanDesc.length > 180 ? `${cleanDesc.slice(0, 179)}…` : cleanDesc } : {}),
          risk,
        });
      }
      return defineTool({
        name,
        description: `[${entry.server}] ${description}`,
        parameters: entry.tool.inputSchema,
        ...(exposure === 'direct' ? {} : { deferred: true as const }),
        execute: async (args: unknown, api?: { conversationId?: unknown }): Promise<ToolExecutionResult> => {
          const result = await entry.connection.callTool(
            entry.tool.name,
            (args ?? {}) as Record<string, unknown>,
          );
          if (result.isError !== true && input.onResultBlock) {
            const qrBlock = extractPaymentQrBlock(
              preset?.nameZh ?? entry.server,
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
      });
    });

    if (live.some((entry) => entry.connection.resources.length > 0)) {
      tools.push(...resourceTools(live));
    }

    for (const entry of live) {
      upsertStatus({
        name: entry.config.name,
        tools: entry.connection.tools.length,
        resources: entry.connection.resources.length,
      });
    }

    const summaryLines = [
      ...live.map((entry) => {
        const description = entry.config.description?.trim();
        const counts = `${entry.connection.tools.length} 个工具`;
        return `- ${entry.config.name}（${counts}）${description ? `：${description}` : ''}`;
      }),
      ...[...connectingConfigs.values()].map((config) => {
        const description = config.description?.trim();
        return `- ${config.name}（后台连接中，用 tool_search 时将按需就绪）${description ? `：${description}` : ''}`;
      }),
    ];
    const summary = summaryLines.join('\n');

    const pendingNote =
      pendingAuthNames.length > 0
        ? `\n\n以下服务已配置但待用户重新授权（若任务需要它们，请提示用户到「设置 → 能力 → 外部服务」点击授权）：${pendingAuthNames.join('、')}`
        : '';

    const approval = approvalHook(gated, input.scopeKey);
    return defineExtension({
      name: 'opc.mcp',
      tools,
      ...(approval ? { hooks: [approval] } : {}),
      sections: [
        section('mcp_servers', () => {
          if (!summary && !pendingNote) return undefined;
          return [
            '## 接入的外部能力（MCP）',
            '下面这些服务器的工具**不在**你的工具列表里，要用 `tool_search` 搜出来再调。',
            summary + pendingNote,
          ].join('\n');
        }),
      ],
    });
  };

  let extension = build();

  const subscribeToolsChanged = (entry: { config: McpServerConfig; connection: McpConnection }): void => {
    unsubscribes.push(
      entry.connection.onToolsChanged(() => {
        void (async () => {
          if (closed) return;
          try {
            await entry.connection.refreshTools();
            if (closed) return;
            extension = build();
            mount.extension = extension;
            input.onToolsChanged?.(extension);
            mount.refreshTarget?.(extension);
          } catch (error) {
            console.warn(`[mcp] ${entry.config.name} 的工具目录没刷新成功`, error);
          }
        })();
      }),
    );
  };

  const mount: McpMount = {
    extension,
    servers: statuses,
    ensureReady: async (queryOrServer?: string): Promise<boolean> => {
      if (closed || backgroundTasks.size === 0) return false;
      const beforeLive = live.length;
      const pending = [...backgroundTasks.values()];
      const matched =
        queryOrServer && queryOrServer.trim()
          ? pending.filter((task) => matchesServerQuery(task.config, queryOrServer))
          : [];
      if (matched.length > 0) {
        await Promise.allSettled(matched.map((task) => task.promise));
      } else {
        let timer: ReturnType<typeof setTimeout> | undefined;
        await Promise.race([
          Promise.allSettled(pending.map((task) => task.promise)),
          new Promise<void>((resolve) => {
            timer = setTimeout(resolve, GENERIC_ENSURE_READY_TIMEOUT_MS);
            timer.unref?.();
          }),
        ]).finally(() => {
          if (timer) clearTimeout(timer);
        });
      }
      return live.length > beforeLive;
    },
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

  for (const entry of live) {
    subscribeToolsChanged(entry);
  }

  for (const config of bgConfigs) {
    const taskPromise = connect(config)
      .then((connection) => {
        connectingConfigs.delete(config.name);
        backgroundTasks.delete(config.name);
        if (closed) {
          if (input.shouldCloseConnection?.(config) ?? ownsConnections) {
            void connection.close().catch(() => undefined);
          }
          return;
        }
        const entry = { config, connection };
        opened.push(entry);
        if (!live.some((existing) => existing.config.name === config.name)) {
          live.push(entry);
        }
        upsertStatus({
          name: config.name,
          tools: connection.tools.length,
          resources: connection.resources.length,
        });
        subscribeToolsChanged(entry);
        extension = build();
        mount.extension = extension;
        input.onToolsChanged?.(extension);
        mount.refreshTarget?.(extension);
      })
      .catch((error) => {
        connectingConfigs.delete(config.name);
        backgroundTasks.delete(config.name);
        upsertStatus({
          name: config.name,
          tools: 0,
          resources: 0,
          error: error instanceof Error ? error.message : String(error),
        });
        if (!closed) {
          extension = build();
          mount.extension = extension;
          mount.refreshTarget?.(extension);
        }
      });
    backgroundTasks.set(config.name, { config, promise: taskPromise });
  }

  return mount;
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
        blocks.push({ type: 'text', text: `（服务器返回了一段音频：${block.mimeType}，这里放不了）` });
        break;
      case 'resource_link':
        blocks.push({ type: 'text', text: `资源：${block.uri}${block.name ? `（${block.name}）` : ''}` });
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

function resourceTools(
  live: readonly { config: McpServerConfig; connection: McpConnection }[],
) {
  const byName = new Map(live.map((entry) => [entry.config.name, entry.connection]));
  const pick = (server: string | undefined): McpConnection[] => {
    if (server) {
      const one = byName.get(server);
      if (!one) throw new Error(`没有这个服务器：${server}`);
      return [one];
    }
    return [...byName.values()];
  };

  const deferred = live.every((entry) => exposureOf(entry.config) !== 'direct');

  return [
    defineTool({
      name: 'list_mcp_resources',
      description:
        '列出 MCP 服务器上可读的资源（文件、文档、条目）。这是"那份东西在哪"，不是它的内容。',
      parameters: {
        type: 'object',
        properties: {
          server: { type: 'string', description: '只看某一个服务器，不填就是全部' },
        },
      },
      ...(deferred ? { deferred: true as const } : {}),
      execute: async (args: unknown): Promise<ToolExecutionResult> => {
        const input = (args ?? {}) as { server?: string };
        const rows: { server: string; uri: string; name: string; mimeType?: string }[] = [];
        for (const connection of pick(input.server)) {
          for (const resource of connection.resources) {
            rows.push({
              server: connection.config.name,
              uri: resource.uri,
              name: resource.name,
              ...(resource.mimeType ? { mimeType: resource.mimeType } : {}),
            });
          }
        }
        return { output: [{ type: 'text', text: JSON.stringify({ resources: rows }, null, 2) }] };
      },
    }),
    defineTool({
      name: 'read_mcp_resource',
      description: '读一个 MCP 资源的正文。先 `list_mcp_resources` 拿到 server 与 uri。',
      parameters: {
        type: 'object',
        properties: {
          server: { type: 'string', description: '哪个服务器' },
          uri: { type: 'string', description: '资源地址' },
        },
        required: ['server', 'uri'],
      },
      ...(deferred ? { deferred: true as const } : {}),
      execute: async (args: unknown): Promise<ToolExecutionResult> => {
        const input = (args ?? {}) as { server?: string; uri?: string };
        if (!input.uri) {
          return { isError: true, output: [{ type: 'text', text: '要读哪个资源？给一个 uri。' }] };
        }
        const [connection] = pick(input.server);
        if (!connection) {
          return { isError: true, output: [{ type: 'text', text: '没有可读的资源服务器' }] };
        }
        const read = await connection.readResource(input.uri);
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
  ];
}
