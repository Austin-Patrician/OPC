import path from 'node:path';
import {
  McpClient,
  StdioTransport,
  StreamableHttpTransport,
  McpAuthRequiredError,
  type CallToolResult,
  type ReadResourceResult,
  type Resource,
  type ResourceTemplate,
  type Tool,
} from '@earendil-works/pi-mcp';
import { McpOAuthAuthorizationRequiredError } from '@earendil-works/pi-mcp/oauth';
import { findExecutable, runtimeSearchDirs } from '../runtime/detect';
import { isStdioServer, type McpServerConfig, type McpStdioServer } from './contract';
import {
  McpAuthStore,
  authFile,
  clearMcpNeedsReauth,
  markMcpNeedsReauth,
  runtimeAuthProvider,
  type McpCipher,
} from './auth';
import { defaultMcpSecretStore, resolveConfigSecrets, type McpSecretStore } from './secrets';

/**
 * 一个 MCP 服务器的连接。
 *
 * 三件事在这里定下来，都是代价换来的：
 *
 * 1. **连接是懒的吗？不，是"一次性、可复用"的。** 每个服务器一份进程级连接（`shared`），
 *    而不是每件活一份：一百个执行体各连一次同一个服务器，等于一百个子进程。
 * 2. **工具有缓存。** `tools/list` 只是拿来注册工具，不必每次调用重发。
 * 3. **关得不含糊。** `close()` 拒绝新调用、中断在途的、等待 token 刷新落盘、关掉 transport。
 */

export interface McpConnection {
  readonly config: McpServerConfig;
  /** 服务器自报的身份，用来在界面上说"连上了谁"。 */
  readonly serverInfo: { name: string; version: string } | undefined;
  /** 当前目录。服务器宣布变了之后，这里跟着变（见 `refreshTools`）。 */
  readonly tools: readonly Tool[];
  readonly resources: readonly Resource[];
  /** 重新读一遍目录。`notifications/tools/list_changed` 来了就调它。 */
  refreshTools(): Promise<readonly Tool[]>;
  /** 服务器说它的工具变了。返回撤销订阅。 */
  onToolsChanged(listener: () => void): () => void;
  /** 连接关闭（意外断开或主动关闭）时触发。返回撤销订阅。 */
  onClose?(listener: () => void): () => void;
  callTool(name: string, args: Record<string, unknown>): Promise<CallToolResult>;
  readResource(uri: string): Promise<ReadResourceResult>;
  listResourceTemplates(): Promise<readonly ResourceTemplate[]>;
  close(): Promise<void>;
}

const CLIENT_INFO = { name: 'Buddy', version: '0.1.0' } as const;
/** 远程 HTTP 首次连接握手的上限（秒）：避免单台故障服务器把 Worker 启动拖死。 */
const DEFAULT_CONNECT_TIMEOUT_SEC = 15;
/** 本地 stdio（含首次 `npx -y` 拉包）连接握手上限（秒）。 */
const DEFAULT_STDIO_CONNECT_TIMEOUT_SEC = 90;

function buildStdioEnv(customEnv?: Record<string, string>): Record<string, string> {
  const merged: Record<string, string> = {};
  const augmentedPath = runtimeSearchDirs(process.env).join(path.delimiter);
  if (augmentedPath) {
    if (process.platform === 'win32') {
      merged.Path = augmentedPath;
    }
    merged.PATH = augmentedPath;
  }
  if (customEnv) {
    Object.assign(merged, customEnv);
  }
  return merged;
}

/** Checks without spawning whether `npx` resolves inside the runtime search directories. */
export function isSystemNpxAvailable(env: NodeJS.ProcessEnv = process.env): boolean {
  return Boolean(findExecutable('npx', runtimeSearchDirs(env)));
}

function formatStdioSpawnError(config: McpStdioServer, error: unknown): Error | null {
  const code = (error as NodeJS.ErrnoException | null)?.code;
  if (code !== 'ENOENT') return null;
  const cmdBase = path.basename(config.command).toLowerCase().replace(/\.(cmd|exe|bat)$/i, '');
  if (cmdBase === 'npx' || cmdBase === 'npm' || cmdBase === 'node') {
    return new Error(
      `「${config.name}」需要在本机运行 ${config.command}（Node.js / npm），当前未在系统 PATH 中检测到。请安装 Node.js 18+（https://nodejs.org）后重试。`,
      { cause: error },
    );
  }
  return new Error(
    `「${config.name}」启动失败：未在本机找到可执行命令「${config.command}」。`,
    { cause: error },
  );
}

let authStorePath: string | null = null;

export function configureMcpAuth(userDataDir: string): void {
  authStorePath = authFile(userDataDir);
}

export interface ConnectMcpOptions {
  signal?: AbortSignal;
  userDataDir?: string;
  secretStore?: McpSecretStore | null;
  authCipher?: McpCipher;
}

export function isMcpAuthFailure(error: unknown): boolean {
  return (
    error instanceof McpOAuthAuthorizationRequiredError ||
    error instanceof McpAuthRequiredError
  );
}

/** 连上并读完工具与资源目录。失败就抛：调用方决定"这一个坏了"还是"整个都别用"。 */
export async function connectMcp(
  config: McpServerConfig,
  options: ConnectMcpOptions = {},
): Promise<McpConnection> {
  const secretStore =
    options.secretStore !== undefined ? options.secretStore : defaultMcpSecretStore();
  const resolved = resolveConfigSecrets(config, secretStore);

  const callTimeoutMs = Math.max(1, resolved.timeoutSeconds ?? 60) * 1000;
  const maxConnectTimeoutSec = isStdioServer(resolved)
    ? DEFAULT_STDIO_CONNECT_TIMEOUT_SEC
    : DEFAULT_CONNECT_TIMEOUT_SEC;
  const connectTimeoutMs = Math.min(callTimeoutMs, maxConnectTimeoutSec * 1000);
  const client = new McpClient({
    ...CLIENT_INFO,
    requestTimeoutMs: callTimeoutMs,
  });

  const resolvedAuthPath = options.userDataDir ? authFile(options.userDataDir) : authStorePath;
  const authProvider =
    !isStdioServer(resolved) && resolvedAuthPath
      ? runtimeAuthProvider(
          resolved,
          new McpAuthStore(resolvedAuthPath, resolved.name, options.authCipher),
        )
      : undefined;

  const transport = isStdioServer(resolved)
    ? new StdioTransport({
        command: resolved.command,
        ...(resolved.args ? { args: resolved.args } : {}),
        env: buildStdioEnv(resolved.env),
        ...(resolved.cwd ? { cwd: resolved.cwd } : {}),
        stderr: 'pipe',
      })
    : new StreamableHttpTransport({
        url: resolved.url,
        ...(resolved.headers ? { headers: resolved.headers } : {}),
        ...(authProvider ? { authProvider } : {}),
      });

  const connectSignal = options.signal
    ? AbortSignal.any([options.signal, AbortSignal.timeout(connectTimeoutMs)])
    : AbortSignal.timeout(connectTimeoutMs);

  try {
    await client.connect(transport);
    const request = { signal: connectSignal };
    const tools = await client.listTools(request);
    const supportsResources = client.serverCapabilities?.resources !== undefined;
    const resources = supportsResources ? await client.listResources(request) : [];

    clearMcpNeedsReauth(resolved.name);

    client.onError((error) => {
      if (isMcpAuthFailure(error)) {
        markMcpNeedsReauth(resolved.name, { reason: '授权已失效，需要重新登录' });
      }
      console.warn(
        `[mcp] ${resolved.name} 传输异常:`,
        error instanceof Error ? error.message : String(error),
      );
    });

    const info = client.serverInfo;
    let current: readonly Tool[] = tools;
    const callRequest = { ...(options.signal ? { signal: options.signal } : {}) };

    return {
      // 对外只保留脱敏/带占位符的原始配置，绝不把展开后的真实密钥暴露给调用方或日志。
      config,
      serverInfo: info ? { name: info.name, version: info.version } : undefined,
      get tools() {
        return current;
      },
      resources,
      refreshTools: async () => {
        current = await client.listTools(callRequest);
        return current;
      },
      onToolsChanged: (listener) =>
        client.onNotification('notifications/tools/list_changed', () => listener()),
      onClose: (listener) => client.onClose(listener),
      callTool: async (name, args) => {
        try {
          return await client.callTool(name, args, callRequest);
        } catch (error) {
          if (isMcpAuthFailure(error)) {
            markMcpNeedsReauth(resolved.name, { reason: '授权已过期或权限不足，需要重新授权' });
            throw new Error(
              `「${resolved.name}」的账号授权已过期或需要补充权限，请前往 设置 → 能力 → 外部服务 重新授权后再试。`,
              { cause: error },
            );
          }
          throw error;
        }
      },
      readResource: (uri) => client.readResource(uri, callRequest),
      listResourceTemplates: () => client.listResourceTemplates(callRequest),
      close: async () => {
        await authProvider?.settled().catch(() => undefined);
        await client.close();
      },
    };
  } catch (error) {
    await authProvider?.settled().catch(() => undefined);
    await transport.close().catch(() => undefined);
    if (isMcpAuthFailure(error)) {
      markMcpNeedsReauth(resolved.name, { reason: '需要完成账号 OAuth 授权' });
      throw new Error(
        `「${resolved.name}」需要完成账号授权，请前往 设置 → 能力 → 外部服务 点击「授权」。`,
        { cause: error },
      );
    }
    if (isStdioServer(resolved)) {
      const friendly = formatStdioSpawnError(resolved, error);
      if (friendly) throw friendly;
    }
    throw error;
  }
}

interface SharedMcpEntry {
  promise: Promise<McpConnection>;
  resolved?: McpConnection;
  isStdio: boolean;
  lastUsedAt: number;
  inFlight: number;
}

interface FailedConnectRecord {
  error: Error;
  expiresAt: number;
}

/**
 * 服务器配置 → 连接。同一份配置在一个进程里只连一次。
 *
 * 键取名字 + 模板配置本身：改了命令、URL 或认证配置就是另一个服务器。
 */
const shared = new Map<string, SharedMcpEntry>();
const failedBackoff = new Map<string, FailedConnectRecord>();

const STDIO_IDLE_TTL_MS = 12 * 60_000;
const STDIO_SWEEP_INTERVAL_MS = 2 * 60_000;
const FAILED_CONNECT_BACKOFF_MS = 45_000;

let idleSweepTimer: ReturnType<typeof setInterval> | null = null;

function ensureIdleSweepTimer(): void {
  if (idleSweepTimer) return;
  idleSweepTimer = setInterval(() => {
    const now = Date.now();
    for (const [key, entry] of [...shared.entries()]) {
      if (!entry.isStdio || entry.inFlight > 0) continue;
      if (now - entry.lastUsedAt < STDIO_IDLE_TTL_MS) continue;
      shared.delete(key);
      void entry.promise
        .then((connection) => connection.close())
        .catch(() => undefined);
    }
    if (shared.size === 0 && idleSweepTimer) {
      clearInterval(idleSweepTimer);
      idleSweepTimer = null;
    }
  }, STDIO_SWEEP_INTERVAL_MS);
  idleSweepTimer.unref?.();
}

function wrapTrackedConnection(
  connection: McpConnection,
  entry: SharedMcpEntry,
): McpConnection {
  const track = async <T>(fn: () => Promise<T>): Promise<T> => {
    entry.inFlight += 1;
    entry.lastUsedAt = Date.now();
    try {
      return await fn();
    } finally {
      entry.inFlight = Math.max(0, entry.inFlight - 1);
      entry.lastUsedAt = Date.now();
    }
  };
  return {
    config: connection.config,
    serverInfo: connection.serverInfo,
    get tools() {
      return connection.tools;
    },
    resources: connection.resources,
    refreshTools: () => track(() => connection.refreshTools()),
    onToolsChanged: connection.onToolsChanged,
    onClose: connection.onClose,
    callTool: (name, args) => track(() => connection.callTool(name, args)),
    readResource: (uri) => track(() => connection.readResource(uri)),
    listResourceTemplates: () => track(() => connection.listResourceTemplates()),
    close: () => connection.close(),
  };
}

const keyOf = (config: McpServerConfig): string =>
  `${config.name}:${
    isStdioServer(config)
      ? `${config.command} ${(config.args ?? []).join(' ')}`
      : `${config.url}|${config.authMode ?? ''}|${config.oauth?.clientId ?? ''}|${Object.keys(config.headers ?? {}).sort().join(',')}`
  }`;

/** Returns an already-established shared connection without triggering cold connect or spawning stdio. */
export function peekSharedMcpConnection(config: McpServerConfig): McpConnection | undefined {
  return shared.get(keyOf(config))?.resolved;
}

export function clearMcpFailureBackoff(serverName?: string): void {
  if (!serverName) {
    failedBackoff.clear();
    return;
  }
  const prefix = `${serverName}:`;
  for (const key of failedBackoff.keys()) {
    if (key.startsWith(prefix)) failedBackoff.delete(key);
  }
}

export function sharedMcpConnection(config: McpServerConfig): Promise<McpConnection> {
  const key = keyOf(config);
  const existing = shared.get(key);
  if (existing) {
    existing.lastUsedAt = Date.now();
    return existing.promise;
  }

  const failed = failedBackoff.get(key);
  if (failed && failed.expiresAt > Date.now()) {
    return Promise.reject(failed.error);
  }
  if (failed) failedBackoff.delete(key);

  const entry: SharedMcpEntry = {
    promise: undefined as unknown as Promise<McpConnection>,
    isStdio: isStdioServer(config),
    lastUsedAt: Date.now(),
    inFlight: 0,
  };
  const opened = connectMcp(config).then((connection) => {
    failedBackoff.delete(key);
    entry.lastUsedAt = Date.now();
    const tracked = wrapTrackedConnection(connection, entry);
    entry.resolved = tracked;
    connection.onClose?.(() => {
      if (shared.get(key) === entry) shared.delete(key);
    });
    return tracked;
  });
  entry.promise = opened;
  shared.set(key, entry);
  if (entry.isStdio) ensureIdleSweepTimer();

  opened.catch((error: unknown) => {
    if (shared.get(key) === entry) shared.delete(key);
    failedBackoff.set(key, {
      error: error instanceof Error ? error : new Error(String(error)),
      expiresAt: Date.now() + FAILED_CONNECT_BACKOFF_MS,
    });
  });
  return opened;
}

/** 关掉所有共享连接（退出时调；测试里也用）。 */
export async function closeAllMcpConnections(): Promise<void> {
  if (idleSweepTimer) {
    clearInterval(idleSweepTimer);
    idleSweepTimer = null;
  }
  const opening = [...shared.values()].map((entry) => entry.promise);
  shared.clear();
  failedBackoff.clear();
  await Promise.allSettled(
    opening.map(async (pending) => {
      try {
        const connection = await pending;
        await connection.close();
      } catch {
        // 本来就没连上：没有要关的。
      }
    }),
  );
}

/** 只为用例：清空共享连接缓存。 */
export function resetMcpConnectionsForTests(): void {
  if (idleSweepTimer) {
    clearInterval(idleSweepTimer);
    idleSweepTimer = null;
  }
  shared.clear();
  failedBackoff.clear();
}
