import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type {
  ChannelAccessConfig,
  ChannelConnectionTestResult,
  ChannelPairingRequest,
  ChannelRuntimeStatus,
  ChannelTargetView,
  ChannelTestDraft,
  ChannelView,
  ChatAttachmentRef,
} from '@opc/shared/domain';
import type { ChannelStore } from '../store';
import type {
  ChannelInboundMessage,
  ChannelPlugin,
  ChannelPluginContext,
  ChannelSendPayload,
  ChannelSendResult,
} from '../types';
import { QQApi } from './qqApi';
import {
  buildQQOutboundMessages,
  detectQQMediaType,
  formatQQAddress,
  parseQQAddress,
  stripQQAtMention,
  type QQInboundAttachment,
} from './qqFormat';
import { QQSocketClient, type QQGatewayReadyUser } from './qqSocket';

const MAX_SEEN_MESSAGES = 500;
const MAX_PENDING_REPLIES = 300;
const C2C_PASSIVE_TTL_MS = 55 * 60 * 1000;
const GROUP_PASSIVE_TTL_MS = 4.5 * 60 * 1000;
const C2C_MAX_PASSIVE_SEQ = 4;
const GROUP_MAX_PASSIVE_SEQ = 5;
const TEST_CONNECT_TIMEOUT_MS = 10_000;

interface PendingQQReply {
  msgId: string;
  chatKind: 'p2p' | 'group';
  nextSeq: number;
  maxSeq: number;
  expiresAt: number;
}

interface RawQQMessagePayload {
  id?: string;
  content?: string;
  timestamp?: string;
  group_openid?: string;
  group_id?: string;
  author?: {
    id?: string;
    user_openid?: string;
    member_openid?: string;
    username?: string;
  };
  attachments?: QQInboundAttachment[];
}

function sanitizeFileName(raw: string): string {
  const withoutControls = [...path.basename(raw)]
    .map((ch) => (ch.charCodeAt(0) < 32 ? '_' : ch))
    .join('');
  const base = withoutControls.replace(/[<>:"/\\|?*]/g, '_').trim();
  return base || `qq-file-${Date.now()}`;
}

function parseQQTimestamp(raw?: string): number {
  if (!raw) return Date.now();
  const ms = Date.parse(raw);
  return Number.isFinite(ms) ? ms : Date.now();
}

export class QQPlugin implements ChannelPlugin {
  readonly id = 'qq' as const;
  readonly name = 'QQ 机器人';
  readonly transport = 'socket' as const;

  private ctx: ChannelPluginContext | null = null;
  private api: QQApi | null = null;
  private socketClient: QQSocketClient | null = null;
  private seenMessages = new Set<string>();
  private pendingReplies = new Map<string, PendingQQReply>();
  private status: ChannelRuntimeStatus = {
    channelId: 'qq',
    transport: 'socket',
    state: 'disabled',
  };

  constructor(private readonly store: ChannelStore) {}

  isConfigured(): boolean {
    const cfg = this.store.getQQConfig();
    return Boolean(cfg.appId && cfg.appSecret);
  }

  isEnabled(): boolean {
    return this.store.getQQConfig().enabled;
  }

  shouldMirrorToDesktop(): boolean {
    return this.store.getQQConfig().mirrorToDesktop;
  }

  getAccessConfig(): ChannelAccessConfig {
    return this.store.getQQConfig().access;
  }

  getRuntimeStatus(): ChannelRuntimeStatus {
    return { ...this.status };
  }

  toChannelView(extra: {
    pendingPairings: ChannelPairingRequest[];
    knownTargets: ChannelTargetView[];
  }): ChannelView {
    return {
      id: this.id,
      name: this.name,
      transport: this.transport,
      configured: this.isConfigured(),
      status: this.getRuntimeStatus(),
      settings: this.store.getQQSettingsView(),
      pendingPairings: extra.pendingPairings,
      knownTargets: extra.knownTargets,
    };
  }

  matchesAddress(address: string): boolean {
    return parseQQAddress(address) !== null;
  }

  formatTargetAddress(
    chatKind: 'p2p' | 'group',
    ids: { chatId: string; senderId: string },
  ): string {
    const targetId = chatKind === 'group' ? ids.chatId || ids.senderId : ids.senderId || ids.chatId;
    return formatQQAddress(chatKind, targetId);
  }

  extractDisplayChatId(address: string): string {
    return parseQQAddress(address)?.targetId ?? address;
  }

  private setStatus(patch: Partial<ChannelRuntimeStatus>): void {
    this.status = {
      ...this.status,
      ...patch,
      channelId: this.id,
      transport: this.transport,
    };
    this.ctx?.onStatusChange();
  }

  private stopSocketOnly(): void {
    if (this.socketClient) {
      this.socketClient.stop();
      this.socketClient = null;
    }
    this.api = null;
  }

  async start(ctx: ChannelPluginContext): Promise<void> {
    this.ctx = ctx;
    this.stopSocketOnly();

    const cfg = this.store.getQQConfig();
    if (!cfg.enabled) {
      this.setStatus({
        state: 'disabled',
        lastError: undefined,
        lastErrorAt: undefined,
      });
      return;
    }

    if (!cfg.appId || !cfg.appSecret) {
      this.setStatus({
        state: 'disconnected',
        lastError: '请填写 QQ 开放平台机器人的 AppID 和 AppSecret',
        lastErrorAt: Date.now(),
      });
      return;
    }

    this.setStatus({
      state: 'connecting',
      botName: cfg.appId,
      botOpenId: cfg.appId,
      lastError: undefined,
      lastErrorAt: undefined,
    });

    const api = new QQApi({
      appId: cfg.appId,
      appSecret: cfg.appSecret,
      sandbox: cfg.sandbox,
    });
    this.api = api;

    const socketClient = new QQSocketClient({
      openUrl: () => api.getGatewayUrl(),
      getToken: () => api.getAccessToken(),
      onReady: (user?: QQGatewayReadyUser) => {
        if (this.socketClient !== socketClient) return;
        this.setStatus({
          state: 'connected',
          botName: user?.username || this.status.botName || cfg.appId,
          botOpenId: user?.id || this.status.botOpenId || cfg.appId,
          connectedAt: Date.now(),
          lastError: undefined,
          lastErrorAt: undefined,
        });
      },
      onReconnecting: () => {
        if (this.socketClient !== socketClient) return;
        this.setStatus({ state: 'reconnecting' });
      },
      onError: (message) => {
        if (this.socketClient !== socketClient) return;
        this.setStatus({
          state: 'error',
          lastError: message,
          lastErrorAt: Date.now(),
        });
      },
      onDispatch: (eventType, data) => this.handleDispatchEvent(eventType, data),
    });
    this.socketClient = socketClient;

    try {
      await socketClient.start();
    } catch (error) {
      if (this.socketClient === socketClient) {
        this.setStatus({
          state: 'error',
          lastError: error instanceof Error ? error.message : String(error),
          lastErrorAt: Date.now(),
        });
      }
    }
  }

  async stop(): Promise<void> {
    this.stopSocketOnly();
    const cfg = this.store.getQQConfig();
    this.setStatus({
      state: cfg.enabled ? 'disconnected' : 'disabled',
    });
  }

  async reconnect(): Promise<void> {
    if (!this.ctx) return;
    await this.start(this.ctx);
  }

  async testConnection(draft?: unknown): Promise<ChannelConnectionTestResult> {
    const startMs = Date.now();
    const raw = (draft ?? {}) as ChannelTestDraft;
    const saved = this.store.getQQConfig();
    const appId = (raw.appId ?? saved.appId).trim();
    const appSecret = (raw.appSecret ?? saved.appSecret).trim();
    const sandbox = raw.sandbox ?? saved.sandbox;

    if (!appId || !appSecret) {
      return {
        ok: false,
        error: '请先填写 QQ 机器人的 AppID 和 AppSecret',
        latencyMs: Date.now() - startMs,
      };
    }

    const api = new QQApi({ appId, appSecret, sandbox });
    let testClient: QQSocketClient | undefined;
    let timer: ReturnType<typeof setTimeout> | null = null;

    try {
      await api.getAccessToken(true);
      await api.getGatewayUrl();

      const readyUser = await new Promise<QQGatewayReadyUser | undefined>((resolve, reject) => {
        let settled = false;
        let resolvedUser: QQGatewayReadyUser | undefined;
        const done = (err?: Error) => {
          if (settled) return;
          settled = true;
          if (timer) {
            clearTimeout(timer);
            timer = null;
          }
          if (err) reject(err);
          else resolve(resolvedUser);
        };

        timer = setTimeout(() => {
          done(new Error('连接 QQ Gateway 超时，请检查网络、代理或开放平台事件权限设置'));
        }, TEST_CONNECT_TIMEOUT_MS);

        const client = new QQSocketClient({
          openUrl: () => api.getGatewayUrl(),
          getToken: () => api.getAccessToken(),
          onReady: (user) => {
            resolvedUser = user;
            done();
          },
          onReconnecting: () => undefined,
          onError: (msg) => done(new Error(msg)),
          onDispatch: async () => undefined,
        });
        testClient = client;

        void client.start().catch((err) => {
          done(err instanceof Error ? err : new Error(String(err)));
        });
      });

      return {
        ok: true,
        botName: readyUser?.username || appId,
        botOpenId: readyUser?.id || appId,
        detail: sandbox ? '沙箱环境 · GROUP_AND_C2C_EVENT' : '正式环境 · GROUP_AND_C2C_EVENT',
        latencyMs: Date.now() - startMs,
      };
    } catch (error) {
      return {
        ok: false,
        error: error instanceof Error ? error.message : String(error),
        latencyMs: Date.now() - startMs,
      };
    } finally {
      if (timer) clearTimeout(timer);
      testClient?.stop();
    }
  }

  private rememberSeenMessage(messageId: string): boolean {
    if (this.seenMessages.has(messageId)) return false;
    this.seenMessages.add(messageId);
    if (this.seenMessages.size > MAX_SEEN_MESSAGES) {
      const oldest = this.seenMessages.values().next().value;
      if (oldest) this.seenMessages.delete(oldest);
    }
    return true;
  }

  private rememberPendingReply(messageId: string, chatKind: 'p2p' | 'group'): void {
    const now = Date.now();
    this.pendingReplies.set(messageId, {
      msgId: messageId,
      chatKind,
      nextSeq: 1,
      maxSeq: chatKind === 'group' ? GROUP_MAX_PASSIVE_SEQ : C2C_MAX_PASSIVE_SEQ,
      expiresAt: now + (chatKind === 'group' ? GROUP_PASSIVE_TTL_MS : C2C_PASSIVE_TTL_MS),
    });

    if (this.pendingReplies.size > MAX_PENDING_REPLIES) {
      for (const [key, item] of this.pendingReplies) {
        if (item.expiresAt <= now || this.pendingReplies.size > MAX_PENDING_REPLIES) {
          this.pendingReplies.delete(key);
        }
        if (this.pendingReplies.size <= MAX_PENDING_REPLIES) break;
      }
    }
  }

  private allocateReplyTicket(replyToMessageId?: string): { msgId?: string; msgSeq?: number } {
    if (!replyToMessageId) return {};
    const entry = this.pendingReplies.get(replyToMessageId);
    if (!entry) return {};
    if (Date.now() > entry.expiresAt || entry.nextSeq > entry.maxSeq) {
      this.pendingReplies.delete(replyToMessageId);
      return {};
    }
    const msgSeq = entry.nextSeq;
    entry.nextSeq += 1;
    return { msgId: entry.msgId, msgSeq };
  }

  private async downloadInboundAttachments(
    messageId: string,
    items: readonly QQInboundAttachment[],
  ): Promise<ChatAttachmentRef[]> {
    if (!this.ctx || !this.api || items.length === 0) return [];
    const attachmentsDir = this.ctx.getAttachmentsDir();
    fs.mkdirSync(attachmentsDir, { recursive: true });
    const out: ChatAttachmentRef[] = [];

    for (let idx = 0; idx < items.length; idx += 1) {
      const item = items[idx]!;
      if (!item.url) continue;
      try {
        const buffer = await this.api.downloadAttachment(item.url);
        const name = sanitizeFileName(item.filename || `qq-attachment-${idx + 1}`);
        const hash = createHash('sha1').update(`${messageId}:${idx}`).digest('hex').slice(0, 8);
        const dest = path.join(attachmentsDir, `qq-${hash}-${name}`);
        fs.writeFileSync(dest, buffer);
        const mimeType = item.content_type || 'application/octet-stream';
        out.push({
          id: `qq-${hash}`,
          name,
          path: dest,
          size: buffer.byteLength,
          mimeType,
          source: 'file',
          availability: 'available',
        });
      } catch {
        // Ignore single attachment download failures so text still delivers.
      }
    }
    return out;
  }

  async handleDispatchEvent(eventType: string, rawData: Record<string, unknown>): Promise<void> {
    const ctx = this.ctx;
    if (!ctx) return;

    if (eventType !== 'C2C_MESSAGE_CREATE' && eventType !== 'GROUP_AT_MESSAGE_CREATE') {
      return;
    }

    const data = rawData as RawQQMessagePayload;
    const messageId = typeof data.id === 'string' ? data.id.trim() : '';
    if (!messageId || !this.rememberSeenMessage(messageId)) return;

    this.setStatus({ lastEventAt: Date.now() });

    const isGroup = eventType === 'GROUP_AT_MESSAGE_CREATE';
    const chatKind: 'p2p' | 'group' = isGroup ? 'group' : 'p2p';
    const senderId = (
      (isGroup ? data.author?.member_openid : data.author?.user_openid) ??
      data.author?.id ??
      ''
    ).trim();
    if (!senderId) return;

    const chatId = isGroup
      ? (data.group_openid ?? data.group_id ?? '').trim() || senderId
      : senderId;
    if (!chatId) return;

    const cleanedText = stripQQAtMention(typeof data.content === 'string' ? data.content : '');
    const attachments = await this.downloadInboundAttachments(
      messageId,
      Array.isArray(data.attachments) ? data.attachments : [],
    );

    if (!cleanedText && attachments.length === 0) return;

    this.rememberPendingReply(messageId, chatKind);

    const address = formatQQAddress(chatKind, chatId);
    const senderName = data.author?.username?.trim() || senderId;

    const inbound: ChannelInboundMessage = {
      channelId: this.id,
      channelName: this.name,
      transport: this.transport,
      messageId,
      chatId,
      chatKind,
      chatTitle: chatKind === 'group' ? `QQ 群 ${chatId.slice(0, 8)}` : senderName,
      senderId,
      senderName,
      isBotSender: false,
      mentionsBot: true,
      text: cleanedText || (attachments.length > 0 ? '[附件消息]' : ''),
      attachments,
      timestamp: parseQQTimestamp(data.timestamp),
      replyTarget: {
        adapterId: this.id,
        source: 'im',
        address,
        messageId,
      },
    };

    await ctx.onInboundMessage(inbound);
  }

  async sendMessage(payload: ChannelSendPayload): Promise<ChannelSendResult> {
    const parsed = parseQQAddress(payload.address);
    if (!parsed) {
      return { ok: false, error: `无效的 QQ 会话地址: ${payload.address}` };
    }
    if (!this.api) {
      return { ok: false, error: 'QQ 机器人当前未连接，请先在设置中启用并连接机器人' };
    }

    const cfg = this.store.getQQConfig();
    try {
      const chunks = buildQQOutboundMessages(payload.blocks, payload.text, {
        markdownEnabled: cfg.markdownEnabled,
      });

      let lastSentId: string | undefined;
      for (const chunk of chunks) {
        const ticket = this.allocateReplyTicket(payload.replyToMessageId);
        const res = await this.api.sendMessage(parsed, {
          content: chunk,
          markdown: cfg.markdownEnabled,
          ...ticket,
        });
        if (res.id) lastSentId = res.id;
      }

      if (payload.attachments?.length) {
        for (const item of payload.attachments) {
          const stat = fs.statSync(item.path, { throwIfNoEntry: false });
          if (!stat?.isFile()) continue;
          const fileName = sanitizeFileName(item.name ?? path.basename(item.path));
          const media = detectQQMediaType(fileName, stat.size);
          if (media.kind === 'too_large') {
            const ticket = this.allocateReplyTicket(payload.replyToMessageId);
            await this.api.sendMessage(parsed, {
              content: `📎 文件 ${fileName} 超过 QQ 机器人 10MB 发送上限，请在桌面端查看。`,
              markdown: false,
              ...ticket,
            });
            continue;
          }
          const ticket = this.allocateReplyTicket(payload.replyToMessageId);
          const fileDataBase64 = fs.readFileSync(item.path).toString('base64');
          const res = await this.api.uploadAndSendMedia(parsed, {
            fileType: media.fileType,
            fileDataBase64,
            ...ticket,
          });
          if (res.id) lastSentId = res.id;
        }
      }

      return {
        ok: true,
        ...(lastSentId ? { messageId: lastSentId } : {}),
      };
    } catch (error) {
      return {
        ok: false,
        error: error instanceof Error ? error.message : String(error),
      };
    }
  }
}
