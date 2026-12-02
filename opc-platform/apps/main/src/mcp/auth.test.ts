import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  McpSignInCancelledError,
  OAuthRegistrationError,
} from '@earendil-works/pi-mcp/oauth';
import {
  McpAuthStore,
  cancelMcpLogin,
  clearMcpNeedsReauth,
  formatOAuthError,
  getMcpReauthState,
  loginMcp,
  markMcpNeedsReauth,
  renderOAuthCallbackHtml,
  submitMcpLoginRedirectUrl,
  type McpCipher,
} from './auth';
import type { McpHttpServer } from './contract';

const cipher: McpCipher = {
  encrypt: (plain) => Buffer.from([...Buffer.from(plain, 'utf8')].map((byte) => byte ^ 0xff)),
  decrypt: (ciphertext) =>
    Buffer.from([...ciphertext].map((byte) => byte ^ 0xff)).toString('utf8'),
};

let dir: string;

beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), 'opc-mcp-auth-'));
  clearMcpNeedsReauth('jira');
  clearMcpNeedsReauth('notion');
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

const server: McpHttpServer = { name: 'notion', url: 'https://mcp.notion.com/mcp' };

describe('McpAuthStore token encryption, isolation, and refresh lock', () => {
  it('stores tokens encrypted on disk without plaintext leakage', () => {
    const store = new McpAuthStore(path.join(dir, 'mcp-auth.json'), 'notion', cipher);
    store.save({
      serverUrl: server.url,
      tokens: { access_token: 'super-secret', token_type: 'Bearer' } as never,
      tokensExpireAt: 1_900_000_000_000,
    });

    expect(store.load()?.tokens?.access_token).toBe('super-secret');
    expect(store.hasTokens(server.url)).toBe(true);
    expect(store.hasTokens('https://other.example.com/mcp')).toBe(false);
    expect(store.tokensExpireAt(server.url)).toBe(1_900_000_000_000);

    const onDisk = readFileSync(path.join(dir, 'mcp-auth.json'), 'utf8');
    expect(onDisk).not.toContain('super-secret');
  });

  it('isolates credentials per server name and clears both tokens and reauth state', () => {
    const file = path.join(dir, 'mcp-auth.json');
    new McpAuthStore(file, 'notion', cipher).save({
      serverUrl: 'https://mcp.notion.com/mcp',
      tokens: { access_token: 'A' } as never,
    });
    new McpAuthStore(file, 'jira', cipher).save({
      serverUrl: 'https://jira.example.com/mcp',
      tokens: { access_token: 'B' } as never,
    });

    markMcpNeedsReauth('notion', { reason: 'expired' });
    expect(getMcpReauthState('notion').needsReauth).toBe(true);

    new McpAuthStore(file, 'notion', cipher).clear();
    expect(new McpAuthStore(file, 'notion', cipher).hasTokens()).toBe(false);
    expect(getMcpReauthState('notion').needsReauth).toBe(false);
    expect(new McpAuthStore(file, 'jira', cipher).load()?.tokens?.access_token).toBe('B');
  });

  it('treats undecryptable entries as signed-out rather than throwing', () => {
    const file = path.join(dir, 'mcp-auth.json');
    writeFileSync(file, JSON.stringify({ notion: 'bm90LWEtY2lwaGVy' }));
    expect(new McpAuthStore(file, 'notion', cipher).load()).toBeUndefined();
  });

  it('serializes concurrent token refreshes via withRefreshLock', async () => {
    const store = new McpAuthStore(path.join(dir, 'mcp-auth.json'), 'notion', cipher);
    const events: string[] = [];

    const first = store.withRefreshLock(async () => {
      events.push('start-1');
      await new Promise((resolve) => setTimeout(resolve, 25));
      events.push('end-1');
      return 1;
    });
    const second = store.withRefreshLock(async () => {
      events.push('start-2');
      events.push('end-2');
      return 2;
    });

    expect(await Promise.all([first, second])).toEqual([1, 2]);
    expect(events).toEqual(['start-1', 'end-1', 'start-2', 'end-2']);
  });
});

describe('loginMcp modern OAuth 2.1 flow', () => {
  it('returns ok immediately without opening browser when existing tokens refresh', async () => {
    const opened: string[] = [];
    const store = new McpAuthStore(path.join(dir, 'mcp-auth.json'), 'notion', cipher);
    markMcpNeedsReauth('notion', { reason: 'stale' });

    const result = await loginMcp(server, {
      store,
      openBrowser: (url) => {
        opened.push(url);
      },
      startSignIn: (async () => ({ kind: 'authorized' })) as never,
      completeSignIn: (async () => undefined) as never,
      listenLoopback: async () => ({
        redirectUrl: 'http://127.0.0.1:48100/callback',
        waitForResponse: async () => ({ code: 'unused', state: 's' }),
        close: async () => undefined,
      }),
    });

    expect(result).toEqual({ ok: true });
    expect(opened).toHaveLength(0);
    expect(getMcpReauthState('notion').needsReauth).toBe(false);
  });

  it('opens browser, completes authorization code exchange, and closes loopback server', async () => {
    const opened: string[] = [];
    let completedCode = '';
    let closed = false;
    const store = new McpAuthStore(path.join(dir, 'mcp-auth.json'), 'notion', cipher);

    const result = await loginMcp(server, {
      store,
      openBrowser: (url) => {
        opened.push(url);
      },
      startSignIn: (async () => ({
        kind: 'redirect',
        authorizationUrl: 'https://mcp.notion.com/authorize?state=abc',
        redirectUrl: 'http://127.0.0.1:48100/callback',
        state: 'abc',
      })) as never,
      completeSignIn: (async (opts: { response: { code: string } }) => {
        completedCode = opts.response.code;
      }) as never,
      listenLoopback: async () => ({
        redirectUrl: 'http://127.0.0.1:48100/callback',
        waitForResponse: async () => ({ code: 'code-xyz', state: 'abc' }),
        close: async () => {
          closed = true;
        },
      }),
    });

    expect(result).toEqual({ ok: true });
    expect(opened).toEqual(['https://mcp.notion.com/authorize?state=abc']);
    expect(completedCode).toBe('code-xyz');
    expect(closed).toBe(true);
  });

  it('supports user cancellation via cancelMcpLogin', async () => {
    const store = new McpAuthStore(path.join(dir, 'mcp-auth.json'), 'notion', cipher);

    const loginPromise = loginMcp(server, {
      store,
      openBrowser: () => {
        setTimeout(() => {
          cancelMcpLogin('notion');
        }, 15);
      },
      startSignIn: (async () => ({
        kind: 'redirect',
        authorizationUrl: 'https://mcp.notion.com/authorize?state=cancel-me',
        redirectUrl: 'http://127.0.0.1:48100/callback',
        state: 'cancel-me',
      })) as never,
      completeSignIn: (async () => undefined) as never,
      listenLoopback: async () => ({
        redirectUrl: 'http://127.0.0.1:48100/callback',
        waitForResponse: (_auth, _prompt, signal) =>
          new Promise((_resolve, reject) => {
            signal.addEventListener('abort', () => reject(new McpSignInCancelledError()), {
              once: true,
            });
          }),
        close: async () => undefined,
      }),
    });

    const result = await loginPromise;
    expect(result).toEqual({ ok: false, cancelled: true, error: '已取消账号授权' });
  });

  it('supports completing sign-in via manually pasted redirect URL', async () => {
    const store = new McpAuthStore(path.join(dir, 'mcp-auth.json'), 'notion', cipher);
    let pasted = '';

    const result = await loginMcp(server, {
      store,
      openBrowser: () => {
        setTimeout(() => {
          submitMcpLoginRedirectUrl(
            'notion',
            'http://127.0.0.1:48100/callback?code=manual-code&state=st1',
          );
        }, 10);
      },
      startSignIn: (async () => ({
        kind: 'redirect',
        authorizationUrl: 'https://mcp.notion.com/authorize?state=st1',
        redirectUrl: 'http://127.0.0.1:48100/callback',
        state: 'st1',
      })) as never,
      completeSignIn: (async (opts: { response: { code: string } }) => {
        pasted = opts.response.code;
      }) as never,
      listenLoopback: async () => ({
        redirectUrl: 'http://127.0.0.1:48100/callback',
        waitForResponse: async (_auth, prompt, signal) => {
          const url = await prompt(signal);
          const parsed = new URL(url!);
          return {
            code: parsed.searchParams.get('code')!,
            state: parsed.searchParams.get('state')!,
          };
        },
        close: async () => undefined,
      }),
    });

    expect(result).toEqual({ ok: true });
    expect(pasted).toBe('manual-code');
  });

  it('renders branded Buddy HTML callback pages and formats 403 allowlist errors cleanly', () => {
    const okHtml = renderOAuthCallbackHtml({ ok: true });
    expect(okHtml).toContain('Buddy');
    expect(okHtml).toContain('账号授权成功');

    const errHtml = renderOAuthCallbackHtml({
      ok: false,
      message: 'access_denied',
      details: '<script>xss</script>',
    });
    expect(errHtml).not.toContain('<script>');
    expect(errHtml).toContain('&lt;script&gt;');

    const formatted = formatOAuthError(new OAuthRegistrationError(403, 'Forbidden'));
    expect(formatted.error).toContain('白名单');
  });
});
