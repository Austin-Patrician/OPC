import fs from 'node:fs';
import path from 'node:path';
import type { McpAuthStatus, McpConnectPresetResult, McpImportJsonResult } from '@opc/shared/ipc';
import {
  findMcpConnectorById,
  findMcpConnectorByUrl,
  type McpConnectorPreset,
} from '@opc/shared/mcpCatalog';
import {
  exposureOf,
  extractSecretPlaceholders,
  isEnabled,
  isHttpServer,
  isStdioServer,
  redactServerTarget,
  resolveHttpAuthMode,
  toolRiskFlags,
  type McpExposure,
  type McpHttpServer,
  type McpServerConfig,
  type McpStdioServer,
} from './contract';
import { parseMcpJsonSnippet, readFile, readMcpConfig } from './config';
import { connectMcp, type ConnectMcpOptions, type McpConnection } from './connection';
import {
  McpAuthStore,
  authFile,
  getMcpReauthState,
  loginMcp,
  type LoginDeps,
  type LoginMcpResult,
  type McpCipher,
} from './auth';
import { McpSecretStore, secretsFile, type McpSecretCipher } from './secrets';
import {
  setToolApproval,
  clearServerToolApprovals,
  retainServerToolApprovals,
  toolApproval,
} from './policy';
import type { McpApprovalPolicy } from './policy';

/**
 * MCP 服务器的那一页（M2 + 官方 OAuth 连接器目录）。
 *
 * 存储保持在 `<userData>/mcp.json`（兼容 MCP 生态公共格式），
 * 加密 OAuth Token 存于 `mcp-auth.json`，加密 API Key 存于 `mcp-secrets.json`。
 */

export interface McpServerView {
  name: string;
  transport: 'stdio' | 'http';
  target: string;
  enabled: boolean;
  autoApprove: boolean;
  exposure: McpExposure;
  description?: string;
  connectorId?: string;
  tools?: number;
  resources?: number;
  error?: string;
  /** 向后兼容字段：仅在 OAuth 模式下返回 `signed-in` / `signed-out`。 */
  auth?: 'signed-in' | 'signed-out';
  authStatus: McpAuthStatus;
  authExpiresAt?: number;
  secretKeys?: string[];
  headerKeys?: string[];
  envKeys?: string[];
  oauthConfigured?: boolean;
}

export interface McpToolView {
  name: string;
  title?: string;
  description?: string;
  highImpact: boolean;
  risk: ('destructive' | 'openWorld' | 'guard')[];
  autoApprove: boolean;
  overridden: boolean;
}

export interface McpStoreOptions {
  userDataDir: string;
  homeDir?: string;
  authCipher?: McpCipher;
  secretCipher?: McpSecretCipher;
}

const fileName = (userDataDir: string) => path.join(userDataDir, 'mcp.json');

/** 列出配置（不连接）。`sources` 说明当前生效的是哪几个文件。 */
export function listServers(options: McpStoreOptions): {
  servers: McpServerView[];
  sources: string[];
} {
  const { servers, sources } = readMcpConfig(options);
  return {
    servers: servers.map((server) => toView(server, options)),
    sources,
  };
}

export function toView(
  config: McpServerConfig,
  optionsOrDir?: string | McpStoreOptions,
): McpServerView {
  const opts: McpStoreOptions | undefined =
    typeof optionsOrDir === 'string' ? { userDataDir: optionsOrDir } : optionsOrDir;
  const userDataDir = opts?.userDataDir;

  const matchedPreset = isHttpServer(config)
    ? findMcpConnectorById(config.connectorId) ?? findMcpConnectorByUrl(config.url)
    : findMcpConnectorById(config.connectorId);
  const connectorId = config.connectorId ?? matchedPreset?.id;

  const secretStore = userDataDir
    ? new McpSecretStore(secretsFile(userDataDir), opts?.secretCipher)
    : null;
  const storedSecretKeys = secretStore ? secretStore.listKeys(config.name) : [];
  const requiredPlaceholders = extractSecretPlaceholders(config);
  const missingPlaceholder = requiredPlaceholders.some(
    (key) => !storedSecretKeys.includes(key) && !process.env[key],
  );

  let auth: 'signed-in' | 'signed-out' | undefined;
  let authStatus: McpAuthStatus = 'none';
  let authExpiresAt: number | undefined;

  if (isHttpServer(config)) {
    const mode = resolveHttpAuthMode(config);
    if (mode === 'oauth') {
      const store = userDataDir
        ? new McpAuthStore(authFile(userDataDir), config.name, opts?.authCipher)
        : null;
      const hasTokens = store ? store.hasTokens(config.url) : false;
      const reauth = getMcpReauthState(config.name);
      authExpiresAt = store?.tokensExpireAt(config.url);
      if (reauth.needsReauth) {
        authStatus = 'needs-reauth';
        auth = 'signed-out';
      } else if (hasTokens) {
        authStatus = 'signed-in';
        auth = 'signed-in';
      } else {
        authStatus = 'signed-out';
        auth = 'signed-out';
      }
    } else if (mode === 'secret') {
      authStatus = missingPlaceholder ? 'secret-missing' : 'secret-configured';
    } else {
      authStatus = 'none';
    }
  } else if (requiredPlaceholders.length > 0 || storedSecretKeys.length > 0) {
    authStatus = missingPlaceholder ? 'secret-missing' : 'secret-configured';
  }

  const headerKeys = isHttpServer(config) ? Object.keys(config.headers ?? {}) : [];
  const envKeys = isStdioServer(config) ? Object.keys(config.env ?? {}) : [];

  return {
    name: config.name,
    transport: isStdioServer(config) ? 'stdio' : 'http',
    target: redactServerTarget(config),
    enabled: isEnabled(config),
    autoApprove: config.autoApprove === true,
    exposure: exposureOf(config),
    ...(config.description ? { description: config.description } : {}),
    ...(connectorId ? { connectorId } : {}),
    ...(auth ? { auth } : {}),
    authStatus,
    ...(authExpiresAt !== undefined ? { authExpiresAt } : {}),
    ...(storedSecretKeys.length > 0 ? { secretKeys: storedSecretKeys } : {}),
    ...(headerKeys.length > 0 ? { headerKeys } : {}),
    ...(envKeys.length > 0 ? { envKeys } : {}),
    ...(isHttpServer(config) && config.oauth ? { oauthConfigured: true } : {}),
  };
}

/**
 * 测一台：连上、读目录、断开。
 */
export async function testServer(
  config: McpServerConfig,
  connect: (config: McpServerConfig, options?: ConnectMcpOptions) => Promise<McpConnection> = connectMcp,
  optionsOrDir?: string | McpStoreOptions,
): Promise<McpServerView> {
  const opts: McpStoreOptions | undefined =
    typeof optionsOrDir === 'string' ? { userDataDir: optionsOrDir } : optionsOrDir;
  const secretStore = opts?.userDataDir
    ? new McpSecretStore(secretsFile(opts.userDataDir), opts.secretCipher)
    : undefined;

  let connection: McpConnection | null = null;
  try {
    connection = await connect(config, {
      ...(opts?.userDataDir ? { userDataDir: opts.userDataDir } : {}),
      ...(secretStore ? { secretStore } : {}),
      ...(opts?.authCipher ? { authCipher: opts.authCipher } : {}),
    });
    const view = toView(config, opts);
    return { ...view, tools: connection.tools.length, resources: connection.resources.length };
  } catch (error) {
    const view = toView(config, opts);
    return { ...view, error: error instanceof Error ? error.message : String(error) };
  } finally {
    await connection?.close().catch(() => undefined);
  }
}

/** 写入或改一台。可附带加密凭据写入 `mcp-secrets.json`。 */
export function saveServer(
  options: McpStoreOptions,
  config: McpServerConfig,
  secrets?: Record<string, string>,
): { servers: McpServerView[]; sources: string[] } {
  const file = fileName(options.userDataDir);
  const current = readFile(file) ?? [];
  const next = [...current.filter((server) => server.name !== config.name), config];
  writeServers(file, next);
  if (secrets && Object.keys(secrets).length > 0) {
    new McpSecretStore(secretsFile(options.userDataDir), options.secretCipher).setMany(
      config.name,
      secrets,
    );
  }
  return listServers(options);
}

/** 切换单台服务器的启停状态，保留全部 OAuth 凭据、密钥和审批策略。 */
export function setServerEnabled(
  options: McpStoreOptions,
  name: string,
  enabled: boolean,
): { servers: McpServerView[]; sources: string[] } {
  const file = fileName(options.userDataDir);
  const current = readFile(file) ?? [];
  const existing =
    current.find((server) => server.name === name) ??
    readMcpConfig(options).servers.find((server) => server.name === name);
  if (!existing) throw new Error(`没有这个服务器：${name}`);
  const updated: McpServerConfig = {
    ...existing,
    ...(enabled ? { enabled: undefined } : { enabled: false }),
  };
  const hasLocal = current.some((server) => server.name === name);
  writeServers(
    file,
    hasLocal
      ? current.map((server) => (server.name === name ? updated : server))
      : [...current, updated],
  );
  return listServers(options);
}

export function setAutoApprove(
  options: McpStoreOptions,
  name: string,
  enabled: boolean,
): { servers: McpServerView[]; sources: string[] } {
  const file = fileName(options.userDataDir);
  const current = readFile(file) ?? [];
  const existing =
    current.find((server) => server.name === name) ??
    readMcpConfig(options).servers.find((server) => server.name === name);
  if (!existing) throw new Error(`没有这个服务器：${name}`);
  const updated = { ...existing, autoApprove: enabled ? true : undefined };
  const hasLocal = current.some((server) => server.name === name);
  writeServers(
    file,
    hasLocal
      ? current.map((server) => (server.name === name ? updated : server))
      : [...current, updated],
  );
  return listServers(options);
}

/** 将内置目录项转换为标准 `McpHttpServer` 或 `McpStdioServer` 配置。 */
export function buildPresetServerConfig(preset: McpConnectorPreset): McpServerConfig {
  if (preset.stdio) {
    const stdioConfig: McpStdioServer = {
      name: preset.serverName,
      command: preset.stdio.command,
      args: [...preset.stdio.args],
      ...(preset.stdio.env ? { env: { ...preset.stdio.env } } : {}),
      ...(preset.stdio.timeoutSeconds ? { timeoutSeconds: preset.stdio.timeoutSeconds } : {}),
      description: preset.agentDescription,
      exposure: preset.exposure ?? 'deferred',
      connectorId: preset.id,
    };
    return stdioConfig;
  }

  if (!preset.url) {
    throw new Error(`连接器预设「${preset.id}」缺少 url 或 stdio 配置`);
  }

  const headers: Record<string, string> = {};
  if (preset.auth.kind === 'secret' && preset.auth.placement === 'header') {
    headers[preset.auth.targetName] = `${preset.auth.valuePrefix ?? ''}\${${preset.auth.secretKey}}`;
  }
  const oauth =
    preset.auth.kind === 'oauth'
      ? {
          clientRegistration: preset.auth.registration,
          ...(preset.auth.scope ? { scope: preset.auth.scope } : {}),
        }
      : undefined;

  return {
    name: preset.serverName,
    url: preset.url,
    description: preset.agentDescription,
    exposure: preset.exposure ?? 'deferred',
    connectorId: preset.id,
    authMode: preset.auth.kind,
    ...(Object.keys(headers).length > 0 ? { headers } : {}),
    ...(oauth ? { oauth } : {}),
  };
}

/**
 * 一键接入官方目录项：
 * - OAuth 类型：写入配置 → 打开浏览器走完 OAuth 2.1 → 探测工具数；若为首次接入且用户取消/失败，自动回滚不留半成品；
 * - Secret 类型：将密钥加密存入 `mcp-secrets.json` → 写入占位符配置 → 探测工具数。
 */
export async function connectPresetServer(
  options: McpStoreOptions,
  input: { presetId: string; secretValue?: string },
  deps: {
    openBrowser: (url: string) => Promise<void> | void;
    runLogin?: (config: McpHttpServer, loginDeps: LoginDeps) => Promise<LoginMcpResult>;
    connect?: (config: McpServerConfig, opts?: ConnectMcpOptions) => Promise<McpConnection>;
  },
): Promise<McpConnectPresetResult> {
  const preset = findMcpConnectorById(input.presetId);
  if (!preset) {
    const listed = listServers(options);
    return { ok: false, error: `未知的官方连接器：${input.presetId}`, ...listed };
  }

  const file = fileName(options.userDataDir);
  const existingLocal = (readFile(file) ?? []).find((server) => server.name === preset.serverName);
  const config = buildPresetServerConfig(preset);

  if (preset.auth.kind === 'secret') {
    const trimmedSecret = input.secretValue?.trim() ?? '';
    const secretStore = new McpSecretStore(secretsFile(options.userDataDir), options.secretCipher);
    const hasExistingSecret = Boolean(secretStore.get(config.name, preset.auth.secretKey));
    if (!trimmedSecret && !hasExistingSecret) {
      const listed = listServers(options);
      return {
        ok: false,
        error: `请先填写 ${preset.auth.secretLabelZh}`,
        ...listed,
      };
    }
    saveServer(
      options,
      config,
      trimmedSecret ? { [preset.auth.secretKey]: trimmedSecret } : undefined,
    );
    const probed = await testServer(config, deps.connect ?? connectMcp, options);
    const listed = listServers(options);
    const servers = listed.servers.map((row) => (row.name === probed.name ? probed : row));
    return {
      ok: !probed.error,
      ...(probed.error ? { error: probed.error } : {}),
      server: probed,
      servers,
      sources: listed.sources,
    };
  }

  if (preset.auth.kind === 'oauth') {
    if (isStdioServer(config)) {
      const listed = listServers(options);
      return { ok: false, error: `连接器「${preset.id}」不支持 OAuth 授权`, ...listed };
    }
    saveServer(options, config);
    const store = new McpAuthStore(authFile(options.userDataDir), config.name, options.authCipher);
    const doLogin = deps.runLogin ?? loginMcp;
    const outcome = await doLogin(config, {
      store,
      openBrowser: deps.openBrowser,
    });
    if (!outcome.ok) {
      // 首次接入失败或取消时自动回滚，避免留下未授权的脏条目。
      if (!existingLocal) {
        removeServer(options, config.name);
      }
      const listed = listServers(options);
      return {
        ok: false,
        ...(outcome.cancelled ? { cancelled: true } : {}),
        error: outcome.error,
        ...listed,
      };
    }
    const probed = await testServer(config, deps.connect ?? connectMcp, options);
    const listed = listServers(options);
    const servers = listed.servers.map((row) => (row.name === probed.name ? probed : row));
    return {
      ok: true,
      server: probed,
      servers,
      sources: listed.sources,
    };
  }

  // auth.kind === 'none'
  saveServer(options, config);
  const probed = await testServer(config, deps.connect ?? connectMcp, options);
  if (probed.error && !existingLocal) {
    // 首次启用失败（例如缺少本地 npx/Node 或冷启动失败）时回滚，避免残留报红半成品。
    removeServer(options, config.name);
  }
  const listed = listServers(options);
  const servers = listed.servers.map((row) => (row.name === probed.name ? probed : row));
  return {
    ok: !probed.error,
    ...(probed.error ? { error: probed.error } : {}),
    server: probed,
    servers,
    sources: listed.sources,
  };
}

/** 批量导入标准 `mcpServers` JSON 片段。 */
export function importServersFromJson(
  options: McpStoreOptions,
  rawJson: string,
): McpImportJsonResult {
  const { servers: parsed, skipped } = parseMcpJsonSnippet(rawJson);
  const file = fileName(options.userDataDir);
  let next = readFile(file) ?? [];
  const imported: string[] = [];
  for (const server of parsed) {
    next = [...next.filter((entry) => entry.name !== server.name), server];
    imported.push(server.name);
  }
  if (imported.length > 0) {
    writeServers(file, next);
  }
  const listed = listServers(options);
  return { imported, skipped, ...listed };
}

/** Read one server's live high-impact directory for the settings page. */
export async function listTools(
  options: McpStoreOptions,
  name: string,
  connect: (config: McpServerConfig, opts?: ConnectMcpOptions) => Promise<McpConnection> = connectMcp,
): Promise<McpToolView[]> {
  const config = readMcpConfig(options).servers.find((server) => server.name === name);
  if (!config) throw new Error(`没有这个服务器：${name}`);
  const secretStore = new McpSecretStore(secretsFile(options.userDataDir), options.secretCipher);
  let connection: McpConnection | null = null;
  try {
    connection = await connect(config, {
      userDataDir: options.userDataDir,
      secretStore,
      ...(options.authCipher ? { authCipher: options.authCipher } : {}),
    });
    const connectorKey = config.connectorId ?? name;
    const highImpact = connection.tools
      .map((tool) => ({ tool, risk: toolRiskFlags(tool, connectorKey) }))
      .filter((entry) => entry.risk.length > 0);
    const policy = retainServerToolApprovals(
      options.userDataDir,
      name,
      new Set(highImpact.map((entry) => entry.tool.name)),
    );
    const overrides = policy.servers[name] ?? {};
    return highImpact.map(({ tool, risk }) => {
      const overridden = typeof overrides[tool.name] === 'boolean';
      return {
        name: tool.name,
        ...(tool.title ? { title: tool.title } : {}),
        ...(tool.description ? { description: tool.description } : {}),
        highImpact: true,
        risk,
        autoApprove: toolApproval(policy, name, tool.name, config.autoApprove === true),
        overridden,
      };
    });
  } finally {
    await connection?.close().catch(() => undefined);
  }
}

export async function setToolAutoApprove(
  options: McpStoreOptions,
  server: string,
  tool: string,
  enabled: boolean | null,
): Promise<McpApprovalPolicyView> {
  const config = readMcpConfig(options).servers.find((entry) => entry.name === server);
  if (!config) throw new Error(`没有这个服务器：${server}`);
  const available = await listTools(options, server);
  if (!available.some((entry) => entry.name === tool)) {
    throw new Error(`服务器 ${server} 没有这个高影响工具：${tool}`);
  }
  const policy = setToolApproval(options.userDataDir, server, tool, enabled);
  return policyView(policy, server, config.autoApprove === true);
}

export function resetToolApprovals(
  options: McpStoreOptions,
  server: string,
  enabled: boolean,
): McpApprovalPolicyView {
  const config = readMcpConfig(options).servers.find((entry) => entry.name === server);
  if (!config) throw new Error(`没有这个服务器：${server}`);
  setAutoApprove(options, server, enabled);
  const policy = clearServerToolApprovals(options.userDataDir, server);
  return policyView(policy, server, enabled);
}

export interface McpApprovalPolicyView {
  server: string;
  autoApprove: boolean;
  overrides: Record<string, boolean>;
}

function policyView(
  policy: McpApprovalPolicy,
  server: string,
  autoApprove: boolean,
): McpApprovalPolicyView {
  return { server, autoApprove, overrides: { ...(policy.servers[server] ?? {}) } };
}

export function removeServer(
  options: McpStoreOptions,
  name: string,
): { servers: McpServerView[]; sources: string[] } {
  const file = fileName(options.userDataDir);
  const current = readFile(file) ?? [];
  writeServers(
    file,
    current.filter((server) => server.name !== name),
  );
  clearServerToolApprovals(options.userDataDir, name);
  new McpAuthStore(authFile(options.userDataDir), name, options.authCipher).clear();
  new McpSecretStore(secretsFile(options.userDataDir), options.secretCipher).deleteServer(name);
  return listServers(options);
}

function writeServers(file: string, servers: readonly McpServerConfig[]): void {
  if (servers.length === 0) {
    fs.rmSync(file, { force: true });
    return;
  }
  const table: Record<string, unknown> = {};
  for (const server of servers) table[server.name] = toEntry(server);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `${JSON.stringify({ mcpServers: table }, null, 2)}\n`, 'utf8');
}

/** 我们的形状 → 文件里的形状。字段名兼容 pi / Cursor / Claude Code `mcp.json`。 */
export function toEntry(config: McpServerConfig): Record<string, unknown> {
  const common = {
    ...(config.enabled === false ? { enabled: false } : {}),
    ...(config.autoApprove === true ? { autoApprove: true } : {}),
    ...(config.exposure ? { exposure: config.exposure } : {}),
    ...(config.timeoutSeconds ? { timeoutSeconds: config.timeoutSeconds } : {}),
    ...(config.description ? { description: config.description } : {}),
    ...(config.connectorId ? { connectorId: config.connectorId } : {}),
  };
  if (isStdioServer(config)) {
    return {
      command: config.command,
      ...(config.args && config.args.length > 0 ? { args: config.args } : {}),
      ...(config.env ? { env: config.env } : {}),
      ...(config.cwd ? { cwd: config.cwd } : {}),
      ...common,
    };
  }
  return {
    url: config.url,
    ...(config.headers ? { headers: config.headers } : {}),
    ...(config.oauth ? { oauth: config.oauth } : {}),
    ...(config.authMode ? { authMode: config.authMode } : {}),
    ...common,
  };
}
