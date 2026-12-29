import fs from 'node:fs';
import path from 'node:path';
import type {
  ApprovalPermitScope,
  ChatAttachmentRef,
  MessageQuoteMeta,
  RouterScheduleDraft,
  RouterSchedulePatch,
  SpeechLanguage,
  SpeechStreamStartInput,
  SpeechSynthesizeInput,
  SpeechTranscribeInput,
  WorkThread,
} from '@opc/shared/domain';
import { MAX_CHAT_ATTACHMENTS_PER_MESSAGE, MAX_CHAT_ATTACHMENT_BYTES, MAX_CHAT_ATTACHMENT_TOTAL_BYTES } from '@opc/shared/domain';
import { extractLeadingQuote, normalizeMessageInlineQuotes } from '@opc/shared/quotes';
import type {
  AndroidApkReleaseInfo,
  AppInfo,
  ChatSearchInput,
  DocPreviewSource,
  ResetChatOptions,
  ResetChatResult,
  SendMessageInput,
} from '@opc/shared/ipc';
import type {
  RemoteCapabilityTier,
  RemoteEventTopic,
  RemoteMethod,
} from '@opc/remote-protocol';
import { isMethodAllowedForTier } from '@opc/remote-protocol';
import type { ChatService } from '../chat/chatService';
import {
  CHAT_MEDIA_ORIGIN,
  readChatMediaDataUrl,
  registerArtifactMedia,
  registerLocalMediaFile,
  registerRemoteMedia,
} from '../chat/mediaProtocol';
import type { CompanyService } from '../company/companyService';
import type { RouterScheduleRepository } from '../data/routerScheduleRepository';
import type { ThreadRepository } from '../data/threadRepository';
import type { SpeechService } from '../models/speechService';
import type { DocPreviewService } from '../preview/docPreviewService';
import { DOC_ORIGIN } from '../preview/docTypes';
import { readImageArtifact } from '../work/artifacts';
import type { WorkService } from '../work/workService';
import type { RemoteEventHub } from './eventHub';

export interface CoreRpcRouterDeps {
  chat: ChatService;
  work: WorkService;
  threads: ThreadRepository;
  schedules: RouterScheduleRepository;
  company: CompanyService;
  speech: SpeechService;
  workspaceRoot: string;
  getAppInfo: () => AppInfo;
  startGoal: (goal: string) => Promise<WorkThread>;
  docPreview?: DocPreviewService;
  eventHub?: RemoteEventHub;
  routerControls?: {
    interrupt(reason?: string): Promise<{ ok: boolean; abortedThreads: number }>;
    getContextStats(): Promise<unknown>;
    compactContext(): Promise<{ ok: boolean; reason?: string }>;
    resetContext(options?: ResetChatOptions): Promise<ResetChatResult>;
  };
  onSchedulesChanged?: () => void;
  /** Signs a local media/doc relative URL with a short-lived HMAC query token for remote HTTP fetches. */
  signRemoteAssetPath: (pathname: string, deviceId: string) => string;
  /** Issues a fresh HTTP upload bearer token bound to this paired device. */
  issueHttpToken?: (deviceId: string) => { httpToken: string; expiresAt: number };
  /** Saves an uploaded attachment file to Desktop staging dir and authorizes preview access. */
  saveUploadedAttachment?: (bytes: Buffer, fileName: string, mimeType?: string) => ChatAttachmentRef;
  /** Emits an encrypted session event frame to a specific connected device. */
  emitDeviceEvent?: (deviceId: string, topic: RemoteEventTopic, payload: unknown) => void;
  /** Optional OS Trash implementation for artifact deletions (falls back to unlink when omitted). */
  trashArtifactFile?: (absPath: string) => Promise<void>;
  /** Optional desktop-assisted Android APK release discovery & LAN cache preparation. */
  getMobileRelease?: (refresh?: boolean) => Promise<AndroidApkReleaseInfo>;
  prepareMobileUpdate?: (refresh?: boolean) => Promise<AndroidApkReleaseInfo>;
}

export interface RemoteRpcContext {
  deviceId: string;
  deviceName: string;
  tier: RemoteCapabilityTier;
}

function isObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function validateRemoteAttachments(attachments: readonly ChatAttachmentRef[], allowedRoots: readonly string[]): void {
  if (attachments.length > MAX_CHAT_ATTACHMENTS_PER_MESSAGE) {
    throw new Error(`单条消息最多附带 ${MAX_CHAT_ATTACHMENTS_PER_MESSAGE} 个附件`);
  }
  let totalBytes = 0;
  for (const item of attachments) {
    if (!item || typeof item.path !== 'string' || !item.path.trim()) {
      throw new Error('附件路径无效');
    }
    const resolved = path.resolve(item.path);
    const inAllowed = allowedRoots.some((root) => {
      const normalizedRoot = path.resolve(root);
      return resolved === normalizedRoot || resolved.startsWith(`${normalizedRoot}${path.sep}`);
    });
    if (!inAllowed) {
      throw new Error('远程附件必须先通过上传接口提交');
    }
    const stat = fs.statSync(resolved, { throwIfNoEntry: false });
    if (!stat?.isFile()) throw new Error(`附件不存在：${item.name}`);
    if (stat.size > MAX_CHAT_ATTACHMENT_BYTES) throw new Error(`附件过大：${item.name}`);
    totalBytes += stat.size;
  }
  if (totalBytes > MAX_CHAT_ATTACHMENT_TOTAL_BYTES) {
    throw new Error('单条消息附件总大小超过上限');
  }
}

/**
 * Transport-agnostic, capability-allowlisted RPC dispatcher for paired Android clients.
 * Reuses the exact main-process services without exposing desktop-only / secret APIs.
 */
const IDEMPOTENT_SEND_TTL_MS = 10 * 60_000;
const IDEMPOTENT_SEND_MAX_ENTRIES = 500;

export class CoreRpcRouter {
  private readonly recentClientMessages = new Map<string, number>();

  constructor(
    private readonly deps: CoreRpcRouterDeps,
    private readonly allowedUploadRoots: readonly string[],
  ) {}

  private checkAndRecordClientMessage(deviceId: string, clientMessageId: string): boolean {
    const now = Date.now();
    if (this.recentClientMessages.size >= IDEMPOTENT_SEND_MAX_ENTRIES) {
      for (const [key, expiresAt] of this.recentClientMessages) {
        if (expiresAt <= now || this.recentClientMessages.size >= IDEMPOTENT_SEND_MAX_ENTRIES) {
          this.recentClientMessages.delete(key);
        }
        if (this.recentClientMessages.size < IDEMPOTENT_SEND_MAX_ENTRIES) break;
      }
    }
    const dedupeKey = `${deviceId}:${clientMessageId}`;
    const existingExpiry = this.recentClientMessages.get(dedupeKey);
    if (existingExpiry !== undefined && existingExpiry > now) {
      return true;
    }
    this.recentClientMessages.set(dedupeKey, now + IDEMPOTENT_SEND_TTL_MS);
    return false;
  }

  async dispatch(method: string, params: unknown, ctx: RemoteRpcContext): Promise<unknown> {
    if (!isMethodAllowedForTier(method, ctx.tier)) {
      throw new Error(`远程设备无权调用方法：${method}`);
    }
    return this.execute(method, params, ctx);
  }

  private async execute(method: RemoteMethod, params: unknown, ctx: RemoteRpcContext): Promise<unknown> {
    const p = isObject(params) ? params : {};

    switch (method) {
      case 'app.getInfo':
        return this.deps.getAppInfo();

      case 'app.getMobileRelease':
        return this.deps.getMobileRelease
          ? this.deps.getMobileRelease(Boolean(p.refresh))
          : { available: false, error: '桌面端暂未开启安卓更新查询' };

      case 'app.prepareMobileUpdate':
        return this.deps.prepareMobileUpdate
          ? this.deps.prepareMobileUpdate(Boolean(p.refresh))
          : { available: false, error: '桌面端暂未开启安卓更新下载' };

      case 'company.get':
        return this.deps.company.get();

      case 'chat.getSnapshot': {
        const snapshot = this.deps.chat.getSnapshot();
        if (typeof p.knownRev === 'number' && Number.isFinite(p.knownRev)) {
          if (this.deps.eventHub) {
            return this.deps.eventHub.getChatSyncSince(p.knownRev, snapshot);
          }
          return { mode: 'full', rev: 0, snapshot };
        }
        return snapshot;
      }

      case 'chat.ensureAssistant':
        return this.deps.chat.ensureAssistant();

      case 'chat.loadOlderMessages': {
        const conversationId = String(p.conversationId ?? '').trim();
        const beforeMessageId = String(p.beforeMessageId ?? '').trim();
        if (!conversationId || !beforeMessageId) throw new Error('历史消息分页参数无效');
        return this.deps.chat.loadOlderMessages(conversationId, beforeMessageId);
      }

      case 'chat.searchMessages':
        return this.deps.chat.searchMessages(p as ChatSearchInput);

      case 'chat.sendMessage': {
        const conversationId = String(p.conversationId ?? '').trim() || this.deps.chat.ensureAssistant();
        const text = typeof p.text === 'string' ? p.text : '';
        const attachments = Array.isArray(p.attachments) ? (p.attachments as ChatAttachmentRef[]) : undefined;
        const rawQuoteMeta =
          p.quoteMeta && typeof p.quoteMeta === 'object'
            ? (p.quoteMeta as Record<string, unknown>)
            : undefined;
        const quoteActor = rawQuoteMeta?.actor;
        const quoteMeta: MessageQuoteMeta | undefined =
          quoteActor === 'assistant' || quoteActor === 'user' || quoteActor === 'agent'
            ? {
                actor: quoteActor,
                ...(typeof rawQuoteMeta?.sourceLabel === 'string' && rawQuoteMeta.sourceLabel.trim()
                  ? { sourceLabel: rawQuoteMeta.sourceLabel.trim().slice(0, 80) }
                  : {}),
                ...(typeof rawQuoteMeta?.messageId === 'string' && rawQuoteMeta.messageId.trim()
                  ? { messageId: rawQuoteMeta.messageId.trim().slice(0, 120) }
                  : {}),
              }
            : undefined;
        const clientMessageId =
          typeof p.clientMessageId === 'string' && p.clientMessageId.trim()
            ? p.clientMessageId.trim().slice(0, 120)
            : '';
        if (!text.trim() && (!attachments || attachments.length === 0)) {
          throw new Error('消息内容不能为空');
        }
        if (attachments && attachments.length > 0) {
          validateRemoteAttachments(attachments, this.allowedUploadRoots);
        }
        if (clientMessageId && this.checkAndRecordClientMessage(ctx.deviceId, clientMessageId)) {
          return { ok: true, deduplicated: true };
        }
        const inlineQuotes = normalizeMessageInlineQuotes(
          p.inlineQuotes,
          extractLeadingQuote(text).body.length,
        );
        const input: SendMessageInput = {
          conversationId,
          text,
          ...(attachments && attachments.length > 0 ? { attachments } : {}),
          ...(quoteMeta ? { quoteMeta } : {}),
          ...(inlineQuotes ? { inlineQuotes } : {}),
        };
        this.deps.chat.sendMessage(input);
        return { ok: true };
      }

      case 'chat.toggleReaction': {
        const conversationId =
          String(p.conversationId ?? '').trim() || this.deps.chat.ensureAssistant();
        const messageId = String(p.messageId ?? '').trim();
        const emoji = typeof p.emoji === 'string' ? p.emoji : '';
        if (!messageId || !emoji.trim()) {
          throw new Error('表情表态参数无效');
        }
        return this.deps.chat.toggleReaction({
          conversationId,
          messageId,
          emoji,
          actor: 'user',
          mode: 'toggle',
        });
      }

      case 'chat.markRead': {
        const conversationId = String(p.conversationId ?? '').trim();
        if (!conversationId) throw new Error('conversationId 不能为空');
        this.deps.chat.markRead(conversationId);
        return { ok: true };
      }

      case 'chat.interrupt': {
        const reason = typeof p.reason === 'string' && p.reason.trim() ? p.reason.trim() : '手机端点击停止';
        if (this.deps.routerControls) return this.deps.routerControls.interrupt(reason);
        const aborted = await this.deps.work.abortActiveThreads(reason);
        return { ok: true, abortedThreads: aborted.abortedThreads };
      }

      case 'chat.getContextStats':
        if (this.deps.routerControls) return this.deps.routerControls.getContextStats();
        return {
          estimatedTokens: 0,
          contextWindow: 128_000,
          usageRatio: 0,
          entryCount: 0,
          prunedCount: 0,
          busy: false,
          compacting: false,
        };

      case 'chat.compactContext':
        if (!this.deps.routerControls) return { ok: false, reason: 'Router 尚未就绪' };
        return this.deps.routerControls.compactContext();

      case 'chat.resetContext':
        if (!this.deps.routerControls) return { ok: false, reason: 'Router 尚未就绪' };
        return this.deps.routerControls.resetContext(p as ResetChatOptions);

      case 'threads.start': {
        const goal = String(p.goal ?? '').trim();
        if (!goal) throw new Error('目标不能为空');
        return this.deps.startGoal(goal);
      }

      case 'threads.list': {
        const limit = typeof p.limit === 'number' && Number.isFinite(p.limit) ? Math.min(100, Math.max(1, p.limit)) : 50;
        return this.deps.threads.listThreads({ limit });
      }

      case 'threads.markRead': {
        const reportId = String(p.reportId ?? '').trim();
        if (!reportId) throw new Error('reportId 不能为空');
        this.deps.threads.markReportRead(reportId);
        return { ok: true };
      }

      case 'threads.decide': {
        const reportId = String(p.reportId ?? '').trim();
        const threadId = String(p.threadId ?? '').trim();
        const decision = p.decision;
        if (!reportId || !threadId || (decision !== 'approve' && decision !== 'rework')) {
          throw new Error('threads.decide 参数非法');
        }
        const res = this.deps.work.decideThread(
          threadId,
          decision,
          typeof p.note === 'string' ? p.note : undefined,
          reportId,
        );
        if (!res.ok) throw new Error(res.error);
        return res.thread;
      }

      case 'threads.answer': {
        const reportId = String(p.reportId ?? '').trim();
        const text = typeof p.text === 'string' ? p.text : '';
        if (!reportId) throw new Error('threads.answer 需要 reportId');
        const scope =
          p.scope === 'once' || p.scope === 'task' || p.scope === 'always'
            ? (p.scope as ApprovalPermitScope)
            : undefined;
        const res = await this.deps.work.answerFor({
          reportId,
          text,
          ...(typeof p.allow === 'boolean' ? { allow: p.allow } : {}),
          ...(scope ? { scope } : {}),
        });
        if (!res.ok) throw new Error(res.error);
        return res.delivered;
      }

      case 'threads.close': {
        const threadId = String(p.threadId ?? '').trim();
        if (!threadId) throw new Error('threadId 不能为空');
        return this.deps.threads.setState(threadId, 'done');
      }

      case 'work.listTasks': {
        const limit = typeof p.limit === 'number' && Number.isFinite(p.limit) ? Math.min(200, Math.max(1, p.limit)) : 50;
        return this.deps.work.listTasks(limit);
      }

      case 'work.subtasks': {
        const taskId = String(p.taskId ?? '').trim();
        if (!taskId) throw new Error('taskId 不能为空');
        return this.deps.work.listSubtasks(taskId);
      }

      case 'work.trace': {
        const taskId = String(p.taskId ?? '').trim();
        if (!taskId) throw new Error('taskId 不能为空');
        const limit = typeof p.limit === 'number' && Number.isFinite(p.limit) ? Math.min(200, Math.max(1, p.limit)) : 50;
        return this.deps.work.listTrace(taskId, limit);
      }

      case 'work.abortThread': {
        const threadId = String(p.threadId ?? '').trim();
        if (!threadId) throw new Error('threadId 不能为空');
        const reason = typeof p.reason === 'string' && p.reason.trim() ? p.reason.trim() : '手机端中止任务';
        return this.deps.work.abortThread(threadId, reason, { closeThread: false, pruneFailedTurn: true });
      }

      case 'router.listSchedules':
        return this.deps.schedules.list();

      case 'router.listScheduleOccurrences': {
        const id = String(p.id ?? '').trim();
        if (!id) throw new Error('计划 ID 不能为空');
        return this.deps.schedules.occurrences(id);
      }

      case 'router.createSchedule': {
        const created = this.deps.schedules.create(p as unknown as RouterScheduleDraft);
        this.deps.onSchedulesChanged?.();
        return created;
      }

      case 'router.updateSchedule': {
        const id = String(p.id ?? '').trim();
        const patch = isObject(p.patch) ? (p.patch as RouterSchedulePatch) : null;
        if (!id || !patch) throw new Error('更新计划参数无效');
        const updated = this.deps.schedules.update(id, patch);
        this.deps.onSchedulesChanged?.();
        return updated;
      }

      case 'router.cancelSchedule': {
        const id = String(p.id ?? '').trim();
        if (!id) throw new Error('计划 ID 不能为空');
        const cancelled = this.deps.schedules.cancel(id);
        this.deps.onSchedulesChanged?.();
        return cancelled;
      }

      case 'chatMedia.register': {
        const reg = await this.registerChatMedia(p);
        if (!reg.ok) return { ok: false, error: reg.error };
        return {
          ok: true,
          token: reg.token,
          url: this.deps.signRemoteAssetPath(`/api/media/${encodeURIComponent(reg.token)}`, ctx.deviceId),
        };
      }

      case 'chatMedia.read': {
        const tokenParam = typeof p.token === 'string' && p.token.trim() ? p.token.trim() : null;
        if (tokenParam) {
          return readChatMediaDataUrl(tokenParam);
        }
        const reg = await this.registerChatMedia(p);
        if (!reg.ok) return { ok: false, error: reg.error };
        return readChatMediaDataUrl(reg.token);
      }

      case 'auth.refreshHttpToken': {
        if (!this.deps.issueHttpToken) {
          throw new Error('HTTP 会话令牌签发服务未就绪');
        }
        return this.deps.issueHttpToken(ctx.deviceId);
      }

      case 'attachments.upload': {
        if (!this.deps.saveUploadedAttachment) {
          throw new Error('远程附件保存服务未就绪');
        }
        const dataBase64 = typeof p.dataBase64 === 'string' ? p.dataBase64.trim() : '';
        if (!dataBase64) {
          throw new Error('上传文件为空');
        }
        const MAX_RPC_UPLOAD_BYTES = 12 * 1024 * 1024;
        const bytes = Buffer.from(dataBase64, 'base64');
        if (bytes.length === 0) {
          throw new Error('上传文件为空');
        }
        if (bytes.length > MAX_RPC_UPLOAD_BYTES) {
          throw new Error('通过中继通道上传单文件上限为 12 MB');
        }
        const fileName = typeof p.name === 'string' && p.name.trim() ? p.name.trim() : 'upload.bin';
        const mimeType = typeof p.mimeType === 'string' && p.mimeType.trim() ? p.mimeType.trim() : undefined;
        return {
          ok: true,
          attachment: this.deps.saveUploadedAttachment(bytes, fileName, mimeType),
        };
      }

      case 'docPreview.openSession': {
        if (!this.deps.docPreview) return { ok: false, error: '文档预览服务未启用' };
        const result = this.deps.docPreview.openSession(p as unknown as DocPreviewSource);
        if (result.ok && result.docUrl && result.docUrl.startsWith(`${DOC_ORIGIN}/`)) {
          const rest = result.docUrl.slice(DOC_ORIGIN.length + 1);
          return {
            ...result,
            docUrl: this.deps.signRemoteAssetPath(`/api/doc/asset/${rest}`, ctx.deviceId),
            pdfjsBaseUrl: this.deps.signRemoteAssetPath('/api/doc/pdfjs', ctx.deviceId),
          };
        }
        return result;
      }

      case 'docPreview.closeSession': {
        const sessionId = String(p.sessionId ?? '').trim();
        if (sessionId) this.deps.docPreview?.closeSession(sessionId);
        return { ok: true };
      }

      case 'docPreview.readSpreadsheetPage': {
        if (!this.deps.docPreview) throw new Error('文档预览服务未启用');
        const sessionId = String(p.sessionId ?? '').trim();
        if (!sessionId) throw new Error('需要 sessionId');
        return this.deps.docPreview.readSpreadsheetPage({
          sessionId,
          ...(typeof p.sheetIndex === 'number' ? { sheetIndex: p.sheetIndex } : {}),
          ...(typeof p.offset === 'number' ? { offset: p.offset } : {}),
          ...(typeof p.limit === 'number' ? { limit: p.limit } : {}),
        });
      }

      case 'docPreview.readAsset': {
        if (!this.deps.docPreview) return { ok: false, error: '文档预览服务未启用' };
        const sessionId = String(p.sessionId ?? '').trim();
        if (!sessionId) return { ok: false, error: '需要 sessionId' };
        const resolved = this.deps.docPreview.resolveProtocolFile(sessionId);
        if (!resolved) return { ok: false, error: '预览会话已过期，请重新打开' };
        const stat = fs.statSync(resolved.filePath, { throwIfNoEntry: false });
        if (!stat?.isFile()) return { ok: false, error: '文件不存在' };
        const MAX_DOC_RPC_BYTES = 12 * 1024 * 1024;
        if (stat.size > MAX_DOC_RPC_BYTES) {
          return { ok: false, error: '文件超过中继通道预览上限（12 MB）' };
        }
        const base64 = fs.readFileSync(resolved.filePath).toString('base64');
        return {
          ok: true,
          mimeType: resolved.mimeType,
          base64,
        };
      }

      case 'artifacts.read': {
        const taskId = String(p.taskId ?? '').trim();
        const relPath = String(p.relPath ?? '').trim();
        const task = this.deps.work.getTask(taskId);
        if (!task) return { ok: false, error: '未知任务' };
        return readImageArtifact(this.deps.workspaceRoot, task.workspaceRelPath, relPath);
      }

      case 'artifacts.delete': {
        if (typeof p.taskId !== 'string' || typeof p.relPath !== 'string') {
          throw new Error('artifacts.delete 参数非法');
        }
        const res = await this.deps.work.deleteArtifacts(
          [{ taskId: p.taskId, relPath: p.relPath }],
          this.deps.trashArtifactFile ? { trashFile: this.deps.trashArtifactFile } : undefined,
        );
        if (!res.ok) {
          return { ok: false, error: res.failed[0]?.error ?? '删除失败' };
        }
        return { ok: true, trashed: true };
      }

      case 'artifacts.deleteBatch': {
        const rawItems = p.items;
        if (!Array.isArray(rawItems) || rawItems.length > 200) {
          throw new Error('artifacts.deleteBatch 参数非法');
        }
        const items: Array<{ taskId: string; relPath: string }> = [];
        for (const entry of rawItems) {
          if (
            !isObject(entry) ||
            typeof entry.taskId !== 'string' ||
            typeof entry.relPath !== 'string'
          ) {
            throw new Error('artifacts.deleteBatch 条目格式非法');
          }
          items.push({ taskId: entry.taskId, relPath: entry.relPath });
        }
        return this.deps.work.deleteArtifacts(
          items,
          this.deps.trashArtifactFile ? { trashFile: this.deps.trashArtifactFile } : undefined,
        );
      }

      case 'speech.transcribe': {
        const audioB64 = typeof p.audioBase64 === 'string' ? p.audioBase64 : '';
        const mimeType = typeof p.mimeType === 'string' ? p.mimeType : 'audio/webm';
        if (!audioB64) throw new Error('音频数据不能为空');
        const bytes = new Uint8Array(Buffer.from(audioB64, 'base64'));
        const language: SpeechLanguage | undefined =
          p.language === 'auto' || p.language === 'zh' || p.language === 'en' ? p.language : undefined;
        const input: SpeechTranscribeInput = {
          audio: bytes,
          mimeType,
          ...(language ? { language } : {}),
          ...(typeof p.modelId === 'string' ? { modelId: p.modelId } : {}),
        };
        return this.deps.speech.transcribe(input);
      }

      case 'speech.startStream': {
        const language: SpeechLanguage | undefined =
          p.language === 'auto' || p.language === 'zh' || p.language === 'en' ? p.language : undefined;
        const input: SpeechStreamStartInput = {
          ...(language ? { language } : {}),
          ...(typeof p.modelId === 'string' ? { modelId: p.modelId } : {}),
        };
        const ownerKey = `remote:${ctx.deviceId}`;
        return this.deps.speech.startStream(ownerKey, input, (event) => {
          this.deps.emitDeviceEvent?.(ctx.deviceId, 'speech:stream', event);
        });
      }

      case 'speech.pushAudio': {
        const sessionId = typeof p.sessionId === 'string' ? p.sessionId : '';
        const pcmB64 = typeof p.pcm16Base64 === 'string' ? p.pcm16Base64 : '';
        const ownerKey = `remote:${ctx.deviceId}`;
        if (!sessionId || !pcmB64 || this.deps.speech.getStreamOwnerId(sessionId) !== ownerKey) {
          return { ok: false };
        }
        const bytes = new Uint8Array(Buffer.from(pcmB64, 'base64'));
        this.deps.speech.pushAudio(sessionId, bytes);
        return { ok: true };
      }

      case 'speech.stopStream': {
        const sessionId = typeof p.sessionId === 'string' ? p.sessionId : '';
        const ownerKey = `remote:${ctx.deviceId}`;
        if (!sessionId || this.deps.speech.getStreamOwnerId(sessionId) !== ownerKey) {
          return { ok: true };
        }
        return this.deps.speech.stopStream(sessionId);
      }

      case 'speech.cancelStream': {
        const sessionId = typeof p.sessionId === 'string' ? p.sessionId : '';
        const ownerKey = `remote:${ctx.deviceId}`;
        if (sessionId && this.deps.speech.getStreamOwnerId(sessionId) === ownerKey) {
          this.deps.speech.cancelStream(sessionId);
        }
        return { ok: true };
      }

      case 'speech.synthesize': {
        const text = typeof p.text === 'string' ? p.text : '';
        if (!text.trim()) throw new Error('朗读文本不能为空');
        const input: SpeechSynthesizeInput = {
          text,
          ...(typeof p.voice === 'string' ? { voice: p.voice } : {}),
          ...(typeof p.speed === 'number' ? { speed: p.speed } : {}),
        };
        const out = await this.deps.speech.synthesize(input);
        return {
          ok: out.ok,
          ...(out.mimeType ? { mimeType: out.mimeType } : {}),
          ...(out.model ? { model: out.model } : {}),
          ...(out.error ? { error: out.error } : {}),
          ...(out.bytes ? { audioBase64: Buffer.from(out.bytes).toString('base64') } : {}),
        };
      }
    }
  }

  private async registerChatMedia(
    p: Record<string, unknown>,
  ): Promise<{ ok: true; token: string } | { ok: false; error: string }> {
    const kind = p.kind;
    if (kind !== 'image' && kind !== 'video' && kind !== 'audio') {
      return { ok: false, error: '媒体类型非法' };
    }
    try {
      let localUri: string;
      if (typeof p.url === 'string') {
        const rawUrl = p.url.trim();
        if (rawUrl.startsWith('opc-file://local?') || /^file:\/\//i.test(rawUrl)) {
          let localPath: string | null = null;
          if (rawUrl.startsWith('opc-file://local?')) {
            localPath = new URL(rawUrl).searchParams.get('path');
          } else {
            const parsedFile = new URL(rawUrl);
            localPath = decodeURIComponent(parsedFile.pathname);
            if (process.platform === 'win32' && /^\/[A-Za-z]:/.test(localPath)) {
              localPath = localPath.slice(1);
            }
          }
          if (!localPath) return { ok: false, error: '本地媒体路径无效' };
          const realTarget = fs.realpathSync(path.resolve(localPath));
          const realWorkspace = fs.realpathSync(path.resolve(this.deps.workspaceRoot));
          const inWorkspace =
            realTarget === realWorkspace || realTarget.startsWith(`${realWorkspace}${path.sep}`);
          const inUploads = this.allowedUploadRoots.some((root) => {
            try {
              const realRoot = fs.realpathSync(path.resolve(root));
              return realTarget === realRoot || realTarget.startsWith(`${realRoot}${path.sep}`);
            } catch {
              return false;
            }
          });
          if (!inWorkspace && !inUploads) {
            return { ok: false, error: '媒体文件不在授权工作区内' };
          }
          localUri = registerLocalMediaFile(realTarget, kind);
        } else {
          localUri = await registerRemoteMedia(rawUrl, kind);
        }
      } else if (typeof p.messageId === 'string' && typeof p.attachmentId === 'string') {
        if (!this.deps.docPreview) return { ok: false, error: '文档服务未启用' };
        const resolved = this.deps.docPreview.resolveSourceFile({
          kind: 'attachment',
          messageId: p.messageId,
          attachmentId: p.attachmentId,
          ...(typeof p.conversationId === 'string' && p.conversationId.trim()
            ? { conversationId: p.conversationId.trim() }
            : {}),
        });
        if (!resolved.ok) return { ok: false, error: resolved.error };
        localUri = registerLocalMediaFile(resolved.filePath, kind);
      } else {
        const taskId = String(p.taskId ?? '').trim();
        const relPath = String(p.relPath ?? '').replace(/\\/g, '/').replace(/^\.\//, '');
        const task = this.deps.work.getTask(taskId);
        const authorized =
          typeof this.deps.work.isAuthorizedTaskMedia === 'function'
            ? this.deps.work.isAuthorizedTaskMedia(taskId, relPath)
            : Boolean(
                task?.artifacts.some((a) => a.relPath.replace(/\\/g, '/').replace(/^\.\//, '') === relPath),
              );
        if (!task || !authorized) {
          return { ok: false, error: '任务产物未登记' };
        }
        localUri = registerArtifactMedia(taskId, task.workspaceRelPath, relPath, kind, this.deps.workspaceRoot);
      }
      const token = localUri.startsWith(`${CHAT_MEDIA_ORIGIN}/`)
        ? localUri.slice(CHAT_MEDIA_ORIGIN.length + 1)
        : localUri;
      return { ok: true, token };
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : String(error) };
    }
  }
}
