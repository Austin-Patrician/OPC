import fs from 'node:fs';
import path from 'node:path';
import {
  completeMcpSignIn,
  createMcpAuthProvider,
  listenForLoopbackSignIn,
  McpOAuthAuthorizationRequiredError,
  McpOAuthProvider,
  McpSignInCancelledError,
  OAuthRegistrationError,
  startMcpSignIn,
  waitForLoopbackSignIn,
  type McpAuthProvider,
  type McpOAuthServerStore,
  type McpOAuthSettings,
  type McpOAuthState,
  type McpSignInRedirect,
  type McpSignInStart,
  type OAuthCallback,
  type OAuthCallbackPage,
  type OAuthChallenge,
  type OAuthClientMetadata,
} from '@earendil-works/pi-mcp/oauth';
import { decryptSecret, encryptSecret } from '../models/keyCipher';
import type { McpHttpServer, McpOAuthConfig, McpServerConfig } from './contract';
import { resolveHttpAuthMode } from './contract';

/**
 * MCP 的 OAuth 2.1 引擎（纯桌面本地优先：RFC 8252 回环 + PKCE + DCR）。
 *
 * 相比旧版实现，这里完整接入 `@earendil-works/pi-mcp/oauth` 的现代原语：
 * 1. **密文落盘 + 刷新锁**：`McpAuthStore` 实现 `McpOAuthServerStore.withRefreshLock`，
 *    避免并发 401 刷新撞毁轮换型 Refresh Token；
 * 2. **支持标准 `oauth` 客户端参数**：DCR 自动注册、`clientId/clientSecret`、固定回环端口、
 *    自定义 `scope` 与 `authServerMetadataUrl`；
 * 3. **运行时挑战记忆 + 增量升权**：捕获 401/403 `WWW-Authenticate` 挑战并标记 `needs-reauth`，
 *    重新授权时自动带入缺失 scope（SEP-2350）；
 * 4. **可取消 + 粘贴回调兜底 + Buddy 品牌回调页**：解决桌面环境关闭浏览器干等或回环被拦截的痛点。
 */

export const CLIENT_APP_NAME = 'Buddy';

/** 状态文件。和模型的凭据分开放：两件事的生命周期不一样。 */
export const authFile = (userDataDir: string): string => path.join(userDataDir, 'mcp-auth.json');

export interface McpCipher {
  encrypt(plain: string): Buffer;
  decrypt(ciphertext: Buffer): string;
}

const systemCipher: McpCipher = { encrypt: encryptSecret, decrypt: decryptSecret };

/** 进程内刷新互斥锁（按 `file:name` 维度序列化），保证同一服务器并发 401 只刷新一次。 */
const refreshLocks = new Map<string, Promise<void>>();

/** 运行时认证状态缓存：记录 401/403 挑战与需要重新授权的服务器，便于 UI 展示与增量升权。 */
const runtimeAuthChallenges = new Map<string, { challenge?: OAuthChallenge; reason?: string }>();

export function markMcpNeedsReauth(
  name: string,
  options: { challenge?: OAuthChallenge; reason?: string } = {},
): void {
  const previous = runtimeAuthChallenges.get(name);
  runtimeAuthChallenges.set(name, {
    challenge: options.challenge ?? previous?.challenge,
    reason: options.reason ?? previous?.reason,
  });
}

export function clearMcpNeedsReauth(name: string): void {
  runtimeAuthChallenges.delete(name);
}

export function getMcpReauthState(
  name: string,
): { needsReauth: boolean; challenge?: OAuthChallenge; reason?: string } {
  const entry = runtimeAuthChallenges.get(name);
  return entry ? { needsReauth: true, ...entry } : { needsReauth: false };
}

export class McpAuthStore implements McpOAuthServerStore {
  constructor(
    private readonly file: string,
    private readonly name: string,
    private readonly cipher: McpCipher = systemCipher,
  ) {}

  load(): McpOAuthState | undefined {
    const all = this.readAll();
    const cipher = all[this.name];
    if (!cipher) return undefined;
    try {
      return JSON.parse(this.cipher.decrypt(Buffer.from(cipher, 'base64'))) as McpOAuthState;
    } catch {
      // 解不开（换了机器、换了密钥）当作没登录：让用户重新登一次，而不是抛在下一次调用里。
      return undefined;
    }
  }

  save(state: McpOAuthState): void {
    const all = this.readAll();
    all[this.name] = this.cipher.encrypt(JSON.stringify(state)).toString('base64');
    this.writeAll(all);
  }

  /** 登出：连 client 注册信息与运行时挑战一起清掉。 */
  clear(): void {
    clearMcpNeedsReauth(this.name);
    const all = this.readAll();
    if (!(this.name in all)) return;
    delete all[this.name];
    this.writeAll(all);
  }

  hasTokens(serverUrl?: string): boolean {
    const state = this.load();
    if (!state?.tokens) return false;
    if (serverUrl && state.serverUrl && state.serverUrl !== serverUrl) return false;
    return true;
  }

  tokensExpireAt(serverUrl?: string): number | undefined {
    const state = this.load();
    if (!state?.tokens) return undefined;
    if (serverUrl && state.serverUrl && state.serverUrl !== serverUrl) return undefined;
    return state.tokensExpireAt;
  }

  async withRefreshLock<T>(fn: () => Promise<T>): Promise<T> {
    const lockKey = `${path.resolve(this.file)}::${this.name}`;
    const prev = refreshLocks.get(lockKey) ?? Promise.resolve();
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const tail = prev.then(() => gate);
    refreshLocks.set(lockKey, tail);
    await prev;
    try {
      return await fn();
    } finally {
      release();
      if (refreshLocks.get(lockKey) === tail) {
        refreshLocks.delete(lockKey);
      }
    }
  }

  private readAll(): Record<string, string> {
    try {
      const raw = JSON.parse(fs.readFileSync(this.file, 'utf8')) as unknown;
      if (!raw || typeof raw !== 'object') return {};
      return Object.fromEntries(
        Object.entries(raw as Record<string, unknown>).filter(
          (pair): pair is [string, string] => typeof pair[1] === 'string',
        ),
      );
    } catch {
      return {};
    }
  }

  private writeAll(all: Record<string, string>): void {
    if (Object.keys(all).length === 0) {
      fs.rmSync(this.file, { force: true });
      return;
    }
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    const target = `${this.file}.tmp`;
    fs.writeFileSync(target, `${JSON.stringify(all, null, 2)}\n`, { mode: 0o600 });
    fs.renameSync(target, this.file);
  }
}

export const isHttp = (config: McpServerConfig): config is McpHttpServer =>
  typeof (config as McpHttpServer).url === 'string';

export function toPiOAuthSettings(oauth?: McpOAuthConfig): McpOAuthSettings {
  if (!oauth) return {};
  return {
    ...(oauth.clientId ? { clientId: oauth.clientId } : {}),
    ...(oauth.clientSecret ? { clientSecret: oauth.clientSecret } : {}),
    ...(oauth.callbackPort !== undefined ? { callbackPort: oauth.callbackPort } : {}),
    ...(oauth.callbackUrl ? { callbackUrl: oauth.callbackUrl } : {}),
    ...(oauth.scope ? { scope: oauth.scope } : {}),
    ...(oauth.clientName ? { clientName: oauth.clientName } : {}),
    ...(oauth.clientRegistration ? { clientRegistration: oauth.clientRegistration } : {}),
    ...(oauth.authServerMetadataUrl
      ? { authServerMetadataUrl: new URL(oauth.authServerMetadataUrl) }
      : {}),
  };
}

const clientMetadata: Omit<OAuthClientMetadata, 'redirect_uris'> & { redirect_uris?: string[] } = {
  client_name: CLIENT_APP_NAME,
};

export function oauthProviderFor(
  config: McpHttpServer,
  deps: { store: McpOAuthServerStore; redirectUrl: string | URL; onRedirect: (url: URL) => void },
): McpOAuthProvider {
  return new McpOAuthProvider({
    serverUrl: config.url,
    redirectUrl: deps.redirectUrl,
    clientMetadata,
    ...(config.oauth?.clientId ? { clientId: config.oauth.clientId } : {}),
    ...(config.oauth?.clientSecret ? { clientSecret: config.oauth.clientSecret } : {}),
    store: deps.store,
    onRedirect: deps.onRedirect,
  });
}

/**
 * 运行时的 AuthProvider：交给 `StreamableHttpTransport`。
 * - 对非 OAuth（`authMode: 'none' | 'secret'` 或自带 Authorization/API Key）返回 undefined；
 * - 遇到 401/403 自动持锁刷新，刷不上时记录 challenge 并抛 `McpOAuthAuthorizationRequiredError`。
 */
export function runtimeAuthProvider(
  config: McpHttpServer,
  store: McpOAuthServerStore,
): McpAuthProvider | undefined {
  if (resolveHttpAuthMode(config) !== 'oauth') return undefined;
  return createMcpAuthProvider({
    serverUrl: config.url,
    store,
    clientName: config.oauth?.clientName ?? CLIENT_APP_NAME,
    settings: () => toPiOAuthSettings(config.oauth),
    onChallenge: (challenge) => {
      markMcpNeedsReauth(config.name, { challenge });
    },
  });
}

/** 渲染浏览器 OAuth 回调落地页（HTML，品牌化提示用户返回 Buddy）。 */
export function renderOAuthCallbackHtml(page: OAuthCallbackPage): string {
  const escape = (text: string) =>
    text
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');

  const ok = page.ok;
  const title = ok ? 'Buddy · 授权成功' : 'Buddy · 授权未完成';
  const heading = ok ? '账号授权成功' : '授权未能完成';
  const body = ok
    ? '你已安全完成官方账号授权，凭据已加密保存至本机。现在可以关闭此页面返回 Buddy。'
    : escape(page.details ? `${page.message}（${page.details}）` : page.message);
  const accent = ok ? '#168352' : '#dc2626';
  const badge = ok ? '✓' : '!';

  return `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>${title}</title>
  <style>
    body { margin: 0; min-height: 100vh; display: grid; place-items: center; background: #f4f5f7; color: #141519; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", sans-serif; }
    .card { width: min(420px, calc(100vw - 32px)); background: #ffffff; border: 1px solid #e5e7eb; border-radius: 18px; padding: 32px 28px; box-shadow: 0 20px 50px rgba(15, 23, 42, 0.08); text-align: center; }
    .badge { width: 52px; height: 52px; margin: 0 auto 16px; border-radius: 16px; background: ${accent}; color: #fff; font-size: 26px; font-weight: 700; display: grid; place-items: center; }
    h1 { margin: 0 0 10px; font-size: 20px; font-weight: 700; }
    p { margin: 0; font-size: 14px; line-height: 1.65; color: #52525b; word-break: break-word; }
    .foot { margin-top: 20px; font-size: 12px; color: #9ca3af; }
  </style>
</head>
<body>
  <main class="card">
    <div class="badge">${badge}</div>
    <h1>${heading}</h1>
    <p>${body}</p>
    <div class="foot">Buddy · Personal AI Agent</div>
  </main>
</body>
</html>`;
}

interface PendingManualRedirect {
  resolve: (url: string | undefined) => void;
}

interface ActiveLoginSession {
  controller: AbortController;
  manual?: PendingManualRedirect;
}

const activeLogins = new Map<string, ActiveLoginSession>();

export function cancelMcpLogin(name: string): boolean {
  const active = activeLogins.get(name);
  if (!active) return false;
  active.controller.abort();
  active.manual?.resolve(undefined);
  activeLogins.delete(name);
  return true;
}

export function submitMcpLoginRedirectUrl(name: string, redirectUrl: string): boolean {
  const active = activeLogins.get(name);
  if (!active?.manual) return false;
  const trimmed = redirectUrl.trim();
  if (!trimmed) return false;
  active.manual.resolve(trimmed);
  active.manual = undefined;
  return true;
}

export interface LoginDeps {
  store: McpOAuthServerStore;
  /** 打开浏览器。宿主注入，因为只有它知道这是个桌面应用。 */
  openBrowser: (url: string) => Promise<void> | void;
  /** 等人点头的上限。默认 5 分钟。 */
  timeoutMs?: number;
  /** 可选覆盖待带入的 401/403 挑战。 */
  challenge?: OAuthChallenge;
  /** 用例注入：替代真实的 start/complete 流程。 */
  startSignIn?: typeof startMcpSignIn;
  completeSignIn?: typeof completeMcpSignIn;
  listenLoopback?: (options: {
    serverUrl: string;
    store: McpOAuthServerStore;
    settings: McpOAuthSettings;
  }) => Promise<{
    redirectUrl: string;
    waitForResponse: (
      authorization: McpSignInRedirect,
      promptForRedirectUrl: (signal: AbortSignal) => Promise<string | undefined>,
      signal: AbortSignal,
    ) => Promise<OAuthCallback>;
    close: () => Promise<void>;
  }>;
}

export type LoginMcpResult =
  | { ok: true }
  | { ok: false; cancelled?: boolean; error: string };

/** 将底层 OAuth 异常翻译为清晰、可操作的用户提示。 */
export function formatOAuthError(error: unknown): { cancelled?: boolean; error: string } {
  if (error instanceof McpSignInCancelledError) {
    return { cancelled: true, error: '已取消账号授权' };
  }
  if (error instanceof OAuthRegistrationError) {
    const raw = error.message;
    if (error.status === 403 || raw.includes('403') || /forbidden/i.test(raw)) {
      return {
        error:
          '该服务端拒绝了动态客户端注册（403，通常需要厂商白名单 App）。如需接入，可在自定义配置中填写厂商提供的 Client ID 或改用官方 Token。',
      };
    }
    return { error: `动态客户端注册失败：${raw}` };
  }
  if (error instanceof McpOAuthAuthorizationRequiredError) {
    return { error: '服务端要求重新完成浏览器授权' };
  }
  const message = error instanceof Error ? error.message : String(error);
  if (/does not support dynamic client registration|no registration endpoint/i.test(message)) {
    return {
      error:
        '该服务端未开放动态客户端注册（DCR），无法零配置直连。请在自定义配置的高级 OAuth 选项中填写预注册 Client ID，或改用官方 Token。',
    };
  }
  if (/aborted|timeout/i.test(message)) {
    return { error: '等待浏览器授权超时或已中止，请重试' };
  }
  return { error: message };
}

/**
 * 走一遍标准 OAuth 2.1 + PKCE + DCR 登录流程：
 * 1. 先尝试持锁刷新已存 Token，能续上就不开浏览器；
 * 2. 需要用户授权时启动 RFC 8252 本地回环监听（同步支持取消与手动粘贴回调地址）；
 * 3. 打开系统浏览器完成官方授权并换取 Token 加密落盘，清除 `needs-reauth`。
 */
export async function loginMcp(
  config: McpHttpServer,
  deps: LoginDeps,
): Promise<LoginMcpResult> {
  // 同一服务器重复点击登录时先结束旧会话，防止端口与 state 竞争。
  cancelMcpLogin(config.name);

  const timeoutMs = deps.timeoutMs ?? 5 * 60_000;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const session: ActiveLoginSession = { controller };
  activeLogins.set(config.name, session);

  const settings = toPiOAuthSettings(config.oauth);
  const clientName = config.oauth?.clientName ?? CLIENT_APP_NAME;
  const challenge = deps.challenge ?? getMcpReauthState(config.name).challenge;

  const startFn = deps.startSignIn ?? startMcpSignIn;
  const completeFn = deps.completeSignIn ?? completeMcpSignIn;

  const loopback = deps.listenLoopback
    ? await deps.listenLoopback({ serverUrl: config.url, store: deps.store, settings })
    : await listenForLoopbackSignIn({
        serverUrl: config.url,
        store: deps.store,
        settings,
        renderPage: renderOAuthCallbackHtml,
      }).then((bound) => ({
        redirectUrl: bound.redirectUrl,
        waitForResponse: (
          authorization: McpSignInRedirect,
          promptForRedirectUrl: (signal: AbortSignal) => Promise<string | undefined>,
          signal: AbortSignal,
        ) =>
          waitForLoopbackSignIn({
            callback: bound.callback,
            authorization,
            promptForRedirectUrl,
            signal,
          }),
        close: () => bound.callback.close(),
      }));

  try {
    const signInOptions = {
      serverUrl: config.url,
      store: deps.store,
      settings,
      clientName,
      redirectUrl: loopback.redirectUrl,
      ...(challenge ? { challenge } : {}),
      signal: controller.signal,
    };

    const startResult: McpSignInStart = await startFn(signInOptions);
    if (startResult.kind === 'authorized') {
      clearMcpNeedsReauth(config.name);
      return { ok: true };
    }

    const promptForRedirectUrl = (signal: AbortSignal): Promise<string | undefined> =>
      new Promise((resolve) => {
        if (signal.aborted) {
          resolve(undefined);
          return;
        }
        const onAbort = () => {
          session.manual = undefined;
          resolve(undefined);
        };
        signal.addEventListener('abort', onAbort, { once: true });
        session.manual = {
          resolve: (value) => {
            signal.removeEventListener('abort', onAbort);
            resolve(value);
          },
        };
      });

    // 先挂等待，再开浏览器，避免极快回调丢包。
    const responsePromise = loopback.waitForResponse(
      startResult,
      promptForRedirectUrl,
      controller.signal,
    );
    await deps.openBrowser(startResult.authorizationUrl);

    const response = await responsePromise;
    await completeFn({
      ...signInOptions,
      authorization: startResult,
      response,
    });

    clearMcpNeedsReauth(config.name);
    return { ok: true };
  } catch (error) {
    const formatted = formatOAuthError(error);
    return { ok: false, ...formatted };
  } finally {
    clearTimeout(timer);
    if (activeLogins.get(config.name) === session) {
      activeLogins.delete(config.name);
    }
    await loopback.close().catch(() => undefined);
  }
}
