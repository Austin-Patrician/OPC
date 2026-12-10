import { normalizeQQAttachmentUrl } from './qqFormat';

export type FetchLike = typeof fetch;

export const QQ_TOKEN_URL = 'https://bots.qq.com/app/getAppAccessToken';
export const QQ_PROD_API_BASE = 'https://api.sgroup.qq.com';
export const QQ_SANDBOX_API_BASE = 'https://sandbox.api.sgroup.qq.com';

const TOKEN_REFRESH_MARGIN_MS = 5 * 60 * 1000;
const MAX_DOWNLOAD_BYTES = 30 * 1024 * 1024;

export interface QQApiConfig {
  appId: string;
  appSecret: string;
  sandbox?: boolean;
  fetchImpl?: FetchLike;
  now?: () => number;
}

interface QQErrorPayload {
  code?: number;
  message?: string;
  err_code?: number;
}

interface TokenCache {
  token: string;
  expiresAt: number;
}

function formatQQApiError(status: number, payload: QQErrorPayload, fallbackText: string): string {
  const code = payload.code ?? payload.err_code;
  const msg = payload.message?.trim() || fallbackText.trim();
  if (code === 22009 || code === 304003 || /主动消息|frequency|limit|quota/i.test(msg)) {
    return `QQ 官方接口限制（主动推送配额或频率受限，code=${code ?? status}）：${msg}`;
  }
  if (code === 40054005 || /msg_seq/i.test(msg)) {
    return `QQ 消息发送序号冲突 (msg_seq)，请稍后重试（${msg}）`;
  }
  if (code !== undefined) {
    return `QQ Bot API 错误 (${code}): ${msg || `HTTP ${status}`}`;
  }
  return msg ? `QQ Bot API 请求失败 (HTTP ${status}): ${msg}` : `QQ Bot API 请求失败 (HTTP ${status})`;
}

/**
 * Lightweight client for QQ Open Platform Bot API v2:
 * AppAccessToken caching/refresh, gateway discovery, C2C & group messages,
 * and Base64 rich-media file uploads.
 */
export class QQApi {
  private readonly fetchFn: FetchLike;
  private readonly now: () => number;
  private readonly apiBase: string;
  private tokenCache: TokenCache | null = null;
  private refreshPromise: Promise<string> | null = null;

  constructor(private readonly config: QQApiConfig) {
    this.fetchFn = config.fetchImpl ?? globalThis.fetch;
    this.now = config.now ?? Date.now;
    this.apiBase = config.sandbox ? QQ_SANDBOX_API_BASE : QQ_PROD_API_BASE;
  }

  async getAccessToken(forceRefresh = false): Promise<string> {
    if (!forceRefresh && this.tokenCache && this.now() < this.tokenCache.expiresAt) {
      return this.tokenCache.token;
    }
    if (this.refreshPromise) {
      return this.refreshPromise;
    }

    this.refreshPromise = (async () => {
      const res = await this.fetchFn(QQ_TOKEN_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json; charset=utf-8' },
        body: JSON.stringify({
          appId: this.config.appId,
          clientSecret: this.config.appSecret,
        }),
      });
      const text = await res.text();
      let parsed: { access_token?: string; expires_in?: number | string } & QQErrorPayload = {};
      try {
        parsed = JSON.parse(text) as typeof parsed;
      } catch {
        // Non-JSON error body handled below.
      }

      if (!res.ok || !parsed.access_token) {
        throw new Error(formatQQApiError(res.status, parsed, text || '获取 AccessToken 失败'));
      }

      const expiresInSec = Number(parsed.expires_in ?? 7200);
      const ttlMs = Number.isFinite(expiresInSec) && expiresInSec > 0 ? expiresInSec * 1000 : 7200_000;
      const safeMargin = Math.min(TOKEN_REFRESH_MARGIN_MS, Math.floor(ttlMs / 2));
      this.tokenCache = {
        token: parsed.access_token,
        expiresAt: this.now() + Math.max(10_000, ttlMs - safeMargin),
      };
      return parsed.access_token;
    })();

    try {
      return await this.refreshPromise;
    } finally {
      this.refreshPromise = null;
    }
  }

  private async requestJson<T>(
    method: 'GET' | 'POST',
    endpoint: string,
    body?: Record<string, unknown>,
    retried = false,
  ): Promise<T> {
    const token = await this.getAccessToken(retried);
    const res = await this.fetchFn(`${this.apiBase}${endpoint}`, {
      method,
      headers: {
        Authorization: `QQBot ${token}`,
        ...(body ? { 'Content-Type': 'application/json; charset=utf-8' } : {}),
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });

    if (res.status === 401 && !retried) {
      this.tokenCache = null;
      return this.requestJson<T>(method, endpoint, body, true);
    }

    const rawText = await res.text();
    let json: (T & QQErrorPayload) | QQErrorPayload = {};
    if (rawText) {
      try {
        json = JSON.parse(rawText) as T & QQErrorPayload;
      } catch {
        // Fall through with rawText error if non-JSON.
      }
    }

    if (!res.ok) {
      throw new Error(formatQQApiError(res.status, json, rawText));
    }
    return json as T;
  }

  async getGatewayUrl(): Promise<string> {
    const data = await this.requestJson<{ url?: string }>('GET', '/gateway');
    if (!data.url) {
      throw new Error('QQ Bot Gateway 返回地址为空');
    }
    return data.url;
  }

  async sendMessage(
    target: { chatKind: 'p2p' | 'group'; targetId: string },
    input: {
      content: string;
      markdown: boolean;
      msgId?: string;
      msgSeq?: number;
    },
  ): Promise<{ id?: string }> {
    const endpoint =
      target.chatKind === 'group'
        ? `/v2/groups/${encodeURIComponent(target.targetId)}/messages`
        : `/v2/users/${encodeURIComponent(target.targetId)}/messages`;

    const payload: Record<string, unknown> = input.markdown
      ? {
          msg_type: 2,
          markdown: { content: input.content },
        }
      : {
          msg_type: 0,
          content: input.content,
        };

    if (input.msgId) payload.msg_id = input.msgId;
    if (input.msgSeq !== undefined) payload.msg_seq = input.msgSeq;

    return this.requestJson<{ id?: string }>('POST', endpoint, payload);
  }

  async uploadAndSendMedia(
    target: { chatKind: 'p2p' | 'group'; targetId: string },
    input: {
      fileType: 1 | 2 | 3 | 4;
      fileDataBase64: string;
      msgId?: string;
      msgSeq?: number;
    },
  ): Promise<{ id?: string }> {
    const filesEndpoint =
      target.chatKind === 'group'
        ? `/v2/groups/${encodeURIComponent(target.targetId)}/files`
        : `/v2/users/${encodeURIComponent(target.targetId)}/files`;

    const uploaded = await this.requestJson<{ file_info?: string }>('POST', filesEndpoint, {
      file_type: input.fileType,
      file_data: input.fileDataBase64,
      srv_send_msg: false,
    });

    if (!uploaded.file_info) {
      throw new Error('QQ 富媒体上传未返回 file_info');
    }

    const msgEndpoint =
      target.chatKind === 'group'
        ? `/v2/groups/${encodeURIComponent(target.targetId)}/messages`
        : `/v2/users/${encodeURIComponent(target.targetId)}/messages`;

    const payload: Record<string, unknown> = {
      msg_type: 7,
      media: { file_info: uploaded.file_info },
    };
    if (input.msgId) payload.msg_id = input.msgId;
    if (input.msgSeq !== undefined) payload.msg_seq = input.msgSeq;

    return this.requestJson<{ id?: string }>('POST', msgEndpoint, payload);
  }

  async downloadAttachment(rawUrl: string): Promise<Buffer> {
    const safeUrl = normalizeQQAttachmentUrl(rawUrl);
    if (!safeUrl) {
      throw new Error('QQ 附件地址无效');
    }
    const res = await this.fetchFn(safeUrl);
    if (!res.ok) {
      throw new Error(`下载 QQ 附件失败 (HTTP ${res.status})`);
    }
    const lenHeader = Number(res.headers.get('content-length') ?? '0');
    if (Number.isFinite(lenHeader) && lenHeader > MAX_DOWNLOAD_BYTES) {
      throw new Error(`QQ 附件超过 ${MAX_DOWNLOAD_BYTES} 字节限制`);
    }
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.byteLength > MAX_DOWNLOAD_BYTES) {
      throw new Error(`QQ 附件超过 ${MAX_DOWNLOAD_BYTES} 字节限制`);
    }
    return buf;
  }
}
