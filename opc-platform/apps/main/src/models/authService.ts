import { randomUUID } from 'node:crypto';
import { shell } from 'electron';
import type { AuthInteraction, AuthPrompt, AuthType, LoginOptions, Models, Provider } from '@earendil-works/pi-ai';
import type { FileCredentialStore } from './credentialStore';

export interface AuthPromptRequest {
  id: string;
  providerId: string;
  kind: AuthPrompt['type'];
  message: string;
  placeholder?: string;
  options?: readonly { id: string; label: string; description?: string }[];
}

export interface AuthBridge {
  /** Ask the renderer for input; resolves with its answer or `null` on cancel. */
  ask(request: AuthPromptRequest): Promise<string | null>;
  /** Dismiss a pending prompt when the login flow resolves or aborts out-of-band (e.g. loopback callback). */
  dismissPrompt?(promptId: string): void;
  /** Tell the renderer what is happening (URL opened, device code, progress, info). */
  notify(event: { providerId: string; text: string; url?: string }): void;
}

export interface AuthServiceOptions {
  /** Stable per-installation UUID required by flows such as OpenAI Sign in with ChatGPT. */
  getDeviceId?: () => string;
  /** App name advertised to OAuth providers (defaults to `'Buddy'`). */
  agentName?: string;
  /** Injectable URL opener for tests (defaults to Electron `shell.openExternal`). */
  openExternal?: (url: string) => void | Promise<void>;
  /** Injectable built-in provider loader for tests. */
  loadBuiltinProviders?: () => Promise<readonly Provider[]>;
}

const DEFAULT_AGENT_NAME = 'Buddy';

/**
 * Runs pi's provider-owned login flow.
 *
 * Login resolves the target provider directly from pi's built-in catalog when
 * available so providers that have not yet been configured or have no enabled
 * models in SQLite (e.g. freshly seeded `openai` or `openai-codex`) can still
 * complete OAuth without failing with `Unknown provider`.
 */
export class AuthService {
  private readonly getDeviceId: () => string;
  private readonly agentName: string;
  private readonly openExternal: (url: string) => void | Promise<void>;
  private readonly loadBuiltinProviders: () => Promise<readonly Provider[]>;
  private readonly activeLogins = new Map<string, AbortController>();
  private fallbackDeviceId?: string;

  constructor(
    private readonly createModels: () => Promise<Models>,
    private readonly store: FileCredentialStore,
    options: AuthServiceOptions = {},
  ) {
    this.getDeviceId =
      options.getDeviceId ??
      (() => {
        if (!this.fallbackDeviceId) this.fallbackDeviceId = randomUUID();
        return this.fallbackDeviceId;
      });
    this.agentName = options.agentName ?? DEFAULT_AGENT_NAME;
    this.openExternal = options.openExternal ?? ((url) => shell.openExternal(url));
    this.loadBuiltinProviders =
      options.loadBuiltinProviders ??
      (async () => {
        const { builtinProviders } = await import('@earendil-works/pi-ai/providers/all');
        return builtinProviders();
      });
  }

  /** Aborts an in-flight login for `providerId`, closing any local loopback server. */
  cancel(providerId: string): boolean {
    const controller = this.activeLogins.get(providerId);
    if (!controller) return false;
    controller.abort(new Error('登录已取消'));
    return true;
  }

  async login(
    providerId: string,
    type: AuthType,
    bridge: AuthBridge,
  ): Promise<{ ok: boolean; message: string; cancelled?: boolean }> {
    // Cancel any previous in-flight login for the same provider before starting a new one,
    // releasing fixed callback ports (e.g. 1455 for OpenAI) cleanly.
    this.cancel(providerId);
    const loginController = new AbortController();
    this.activeLogins.set(providerId, loginController);

    let counter = 0;
    const interaction: AuthInteraction = {
      signal: loginController.signal,
      prompt: async (prompt) => {
        const promptId = `${providerId}-${++counter}-${Date.now()}`;
        const promptSignal = prompt.signal
          ? AbortSignal.any([loginController.signal, prompt.signal])
          : loginController.signal;

        if (promptSignal.aborted) {
          throw new Error('登录已取消');
        }

        const request: AuthPromptRequest = {
          id: promptId,
          providerId,
          kind: prompt.type,
          message: prompt.message,
          placeholder: 'placeholder' in prompt ? prompt.placeholder : undefined,
          options: prompt.type === 'select' ? prompt.options : undefined,
        };

        return new Promise<string>((resolve, reject) => {
          let settled = false;
          const onAbort = () => {
            if (settled) return;
            settled = true;
            bridge.dismissPrompt?.(promptId);
            const reason = promptSignal.reason;
            reject(reason instanceof Error ? reason : new Error('登录已取消'));
          };

          promptSignal.addEventListener('abort', onAbort, { once: true });
          void bridge.ask(request).then(
            (answer) => {
              if (settled) return;
              settled = true;
              promptSignal.removeEventListener('abort', onAbort);
              if (answer === null) {
                reject(new Error('登录已取消'));
                return;
              }
              resolve(answer);
            },
            (error) => {
              if (settled) return;
              settled = true;
              promptSignal.removeEventListener('abort', onAbort);
              reject(error instanceof Error ? error : new Error(String(error)));
            },
          );
        });
      },
      notify: (event) => {
        if (event.type === 'auth_url') {
          void this.openExternal(event.url);
          bridge.notify({
            providerId,
            text: event.instructions ?? '已在浏览器中打开授权页面',
            url: event.url,
          });
        } else if (event.type === 'device_code') {
          void this.openExternal(event.verificationUri);
          bridge.notify({
            providerId,
            text: `设备码：${event.userCode}（已打开 ${event.verificationUri}）`,
            url: event.verificationUri,
          });
        } else {
          bridge.notify({ providerId, text: event.message });
        }
      },
    };

    const loginOptions: LoginOptions = {
      getDeviceId: this.getDeviceId,
      agentName: this.agentName,
    };

    try {
      const models = await this.createLoginModels(providerId);
      await models.login(providerId, type, interaction, loginOptions);
      return { ok: true, message: type === 'oauth' ? 'OAuth 登录成功' : 'API Key 已保存' };
    } catch (error) {
      if (loginController.signal.aborted) {
        return { ok: false, cancelled: true, message: '已取消登录' };
      }
      return { ok: false, message: error instanceof Error ? error.message : String(error) };
    } finally {
      if (this.activeLogins.get(providerId) === loginController) {
        this.activeLogins.delete(providerId);
      }
    }
  }

  async logout(providerId: string): Promise<{ ok: boolean; message: string }> {
    try {
      this.cancel(providerId);
      await this.store.delete(providerId);
      return { ok: true, message: '已退出登录' };
    } catch (error) {
      return { ok: false, message: error instanceof Error ? error.message : String(error) };
    }
  }

  async status(): Promise<{ providerId: string; type: string }[]> {
    const list = await this.store.list();
    return list.map((entry) => ({ providerId: entry.providerId, type: entry.type }));
  }

  private async createLoginModels(providerId: string): Promise<Models> {
    const builtins = await this.loadBuiltinProviders();
    const builtin = builtins.find((provider) => provider.id === providerId);
    if (builtin) {
      const { createModels } = await import('@earendil-works/pi-ai/models');
      const models = createModels({ credentials: this.store });
      models.setProvider(builtin);
      return models;
    }
    return this.createModels();
  }
}
