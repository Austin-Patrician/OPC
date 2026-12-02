import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createModels, createProvider } from '@earendil-works/pi-ai/models';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AuthService, type AuthBridge, type AuthPromptRequest } from './authService';
import { FileCredentialStore } from './credentialStore';

vi.mock('electron', () => ({
  shell: {
    openExternal: vi.fn(),
  },
}));

describe('AuthService', () => {
  let dir: string;
  let store: FileCredentialStore;

  beforeEach(() => {
    dir = mkdtempSync(path.join(tmpdir(), 'opc-auth-'));
    store = new FileCredentialStore(path.join(dir, 'credentials.json'));
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it('logs in a built-in OAuth provider even when runtime Models has no configured providers, passing deviceId and dismissing aborted manual_code prompts', async () => {
    const deviceId = '11111111-2222-4333-8444-555555555555';
    let capturedDeviceId: string | undefined;
    let capturedAgentName: string | undefined;
    const openedUrls: string[] = [];
    const dismissedPrompts: string[] = [];
    const seenPrompts: AuthPromptRequest[] = [];
    const notifications: { providerId: string; text: string; url?: string }[] = [];

    const fakeOpenAi = createProvider({
      id: 'openai',
      name: 'OpenAI',
      baseUrl: 'https://api.openai.com/v1',
      models: [],
      api: {
        stream: () => {
          throw new Error('unused');
        },
        streamSimple: () => {
          throw new Error('unused');
        },
      },
      auth: {
        oauth: {
          name: 'OpenAI (ChatGPT subscription)',
          login: async (interaction, options) => {
            capturedDeviceId = options?.getDeviceId?.();
            capturedAgentName = options?.agentName;
            interaction.notify({
              type: 'auth_url',
              url: 'https://auth.openai.com/api/accounts/authorize?state=test',
              instructions: 'Open browser to finish sign-in',
            });
            const manualAbort = new AbortController();
            const manual = interaction
              .prompt({
                type: 'manual_code',
                message: 'Paste callback URL',
                placeholder: 'http://127.0.0.1:1455/auth/callback',
                signal: AbortSignal.any([manualAbort.signal, interaction.signal]),
              })
              .catch(() => undefined);

            // Simulate loopback callback winning the race and aborting the manual prompt.
            await Promise.resolve();
            manualAbort.abort();
            await manual;

            return {
              type: 'oauth',
              access: 'oauth-access-token',
              refresh: 'oauth-refresh-token',
              expires: Date.now() + 3_600_000,
              clientId: 'client-123',
            };
          },
          refresh: async (credential) => credential,
          toAuth: async (credential) => ({ apiKey: credential.access }),
        },
      },
    });

    const service = new AuthService(
      // Simulate freshly initialized runtime with zero configured models.
      async () => createModels({ credentials: store }),
      store,
      {
        getDeviceId: () => deviceId,
        agentName: 'Buddy',
        openExternal: (url) => {
          openedUrls.push(url);
        },
        loadBuiltinProviders: async () => [fakeOpenAi],
      },
    );

    const bridge: AuthBridge = {
      ask: (request) => {
        seenPrompts.push(request);
        // Never answered manually — dismissed when prompt.signal aborts.
        return new Promise<string | null>(() => undefined);
      },
      dismissPrompt: (promptId) => {
        dismissedPrompts.push(promptId);
      },
      notify: (event) => {
        notifications.push(event);
      },
    };

    const result = await service.login('openai', 'oauth', bridge);

    expect(result).toEqual({ ok: true, message: 'OAuth 登录成功' });
    expect(capturedDeviceId).toBe(deviceId);
    expect(capturedAgentName).toBe('Buddy');
    expect(openedUrls).toEqual(['https://auth.openai.com/api/accounts/authorize?state=test']);
    expect(seenPrompts).toHaveLength(1);
    expect(seenPrompts[0]?.providerId).toBe('openai');
    expect(dismissedPrompts).toEqual([seenPrompts[0]!.id]);
    expect(notifications).toHaveLength(1);
    expect(notifications[0]?.providerId).toBe('openai');

    expect(await service.status()).toEqual([{ providerId: 'openai', type: 'oauth' }]);
    expect(await store.read('openai')).toMatchObject({
      type: 'oauth',
      access: 'oauth-access-token',
    });

    const logoutResult = await service.logout('openai');
    expect(logoutResult.ok).toBe(true);
    expect(await service.status()).toEqual([]);
  });

  it('initiates the real pi-ai openai OAuth flow without Unknown provider or missing deviceId errors and cancels cleanly', async () => {
    const deviceId = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';
    let authUrl = '';
    const dismissedPrompts: string[] = [];
    let promptId = '';

    let resolvePromptAsked!: () => void;
    const promptAsked = new Promise<void>((resolve) => {
      resolvePromptAsked = resolve;
    });

    const service = new AuthService(
      async () => createModels({ credentials: store }),
      store,
      {
        getDeviceId: () => deviceId,
        agentName: 'Buddy',
        openExternal: (url) => {
          authUrl = url;
        },
      },
    );

    const bridge: AuthBridge = {
      ask: (request) => {
        promptId = request.id;
        resolvePromptAsked();
        return new Promise<string | null>(() => undefined);
      },
      dismissPrompt: (id) => {
        dismissedPrompts.push(id);
      },
      notify: () => undefined,
    };

    const loginPromise = service.login('openai', 'oauth', bridge);
    await promptAsked;

    expect(authUrl).toContain('https://auth.openai.com/api/accounts/authorize');
    const parsed = new URL(authUrl);
    expect(parsed.searchParams.get('ext_agent_host_id')).toBe(`urn:uuid:${deviceId}`);
    expect(parsed.searchParams.get('agent_name_hint')).toBe('Buddy');
    expect(parsed.searchParams.get('redirect_uri')).toBe('http://127.0.0.1:1455/auth/callback');

    expect(service.cancel('openai')).toBe(true);
    const outcome = await loginPromise;
    expect(outcome).toEqual({ ok: false, cancelled: true, message: '已取消登录' });
    expect(dismissedPrompts).toContain(promptId);
  });
});
