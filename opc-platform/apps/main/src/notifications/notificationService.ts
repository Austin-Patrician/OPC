import { randomUUID } from 'node:crypto';
import { app, Notification, type BrowserWindow } from 'electron';
import type {
  NotificationActionEvent,
  NotificationCategory,
  NotificationContextUpdate,
  NotificationLocale,
  NotificationRouteScope,
  NotificationSettingsPatch,
  NotificationStatus,
  UpdateNotificationAction,
} from '@opc/shared/domain';
import {
  DEDUPE_TTL_MS,
  formatNotificationCopy,
  formatTestNotificationCopy,
  isWindowActivelyFocused,
  shouldDeliverNotification,
  type NotificationWindowContext,
} from './notificationPolicy';
import type { NotificationSettingsStore } from './settings';

export interface NativeNotificationAction {
  type: 'button';
  text: string;
}

export interface NativeNotificationHandle {
  show(): void;
  close(): void;
  on(event: 'click' | 'close' | 'failed', listener: () => void): unknown;
  onAction?: (listener: (actionIndex: number) => void) => void;
}

export interface NativeNotificationCreateOptions {
  title: string;
  body: string;
  silent: boolean;
  icon?: string;
  urgency?: 'normal' | 'critical' | 'low';
  actions?: NativeNotificationAction[];
}

export interface NotificationRuntimeAdapter {
  platform: 'darwin' | 'win32' | 'linux';
  isSupported(): boolean;
  create(options: NativeNotificationCreateOptions): NativeNotificationHandle;
  setBadgeCount(count: number): void;
  bounceDock(type: 'critical' | 'informational'): void;
}

function normalizePlatform(raw: NodeJS.Platform): 'darwin' | 'win32' | 'linux' {
  if (raw === 'darwin' || raw === 'win32') return raw;
  return 'linux';
}

function createElectronRuntimeAdapter(): NotificationRuntimeAdapter {
  const platform = normalizePlatform(process.platform);
  return {
    platform,
    isSupported: () => Notification.isSupported(),
    create: (options) => {
      const notification = new Notification({
        title: options.title,
        body: options.body,
        silent: options.silent,
        ...(options.icon ? { icon: options.icon } : {}),
        ...(options.urgency ? { urgency: options.urgency } : {}),
        ...(options.actions && options.actions.length > 0 ? { actions: options.actions } : {}),
      });
      return {
        show: () => notification.show(),
        close: () => notification.close(),
        on: (event, listener) => {
          if (event === 'click') return notification.on('click', listener);
          if (event === 'close') return notification.on('close', listener);
          return notification.on('failed', listener);
        },
        onAction: (listener) => {
          notification.on('action', (details, legacyIndex) => {
            const index =
              typeof details?.actionIndex === 'number' ? details.actionIndex : legacyIndex;
            listener(index);
          });
        },
      };
    },
    setBadgeCount: (count) => {
      try {
        app.setBadgeCount(count);
      } catch {
        // Ignore platforms without badge support.
      }
    },
    bounceDock: (type) => {
      try {
        app.dock?.bounce(type);
      } catch {
        // Ignore on non-macOS platforms.
      }
    },
  };
}

export interface NotificationServiceOptions {
  settingsStore: NotificationSettingsStore;
  getAssistantName: () => string;
  getWindow: () => BrowserWindow | null;
  ensureWindow?: () => BrowserWindow | null;
  getWindowState: () => Pick<NotificationWindowContext, 'windowVisible' | 'windowFocused' | 'windowMinimized'>;
  isHeadless?: boolean;
  resolveIconPath?: () => string | undefined;
  now?: () => number;
  runtime?: NotificationRuntimeAdapter;
}

/**
 * Coordinates OS desktop notifications, GC keep-alive references, click-to-focus
 * deep linking, and taskbar/Dock attention cues from the main process.
 */
export class NotificationService {
  private readonly runtime: NotificationRuntimeAdapter;
  private readonly now: () => number;
  private route: NotificationRouteScope = 'chat';
  private locale: NotificationLocale = 'zh-CN';
  /** Keep native instances strongly referenced until close/fail so V8 GC never drops `click`. */
  private readonly activeNotifications = new Map<
    string,
    { handle: NativeNotificationHandle; category: NotificationCategory }
  >();
  private readonly recentDedupeAt = new Map<string, number>();
  private readonly lastSentByCategory = new Map<NotificationCategory, number>();
  private unreadCount = 0;
  private readonly actionListeners = new Set<(event: NotificationActionEvent) => void>();

  constructor(private readonly options: NotificationServiceOptions) {
    this.runtime = options.runtime ?? createElectronRuntimeAdapter();
    this.now = options.now ?? (() => Date.now());
  }

  getStatus = (): NotificationStatus => ({
    supported: this.runtime.isSupported(),
    platform: this.runtime.platform,
    settings: this.options.settingsStore.get(),
  });

  updateSettings = (patch: NotificationSettingsPatch): NotificationStatus => {
    const settings = this.options.settingsStore.update(patch);
    if (!settings.enabled || !settings.attentionCue) {
      this.clearAttentionCues();
    }
    return {
      supported: this.runtime.isSupported(),
      platform: this.runtime.platform,
      settings,
    };
  };

  setContext = (context: NotificationContextUpdate): void => {
    if (context.route === 'chat' || context.route === 'other') {
      this.route = context.route;
    }
    if (context.locale === 'zh-CN' || context.locale === 'en-US') {
      this.locale = context.locale;
    }
    if (context.route === 'chat' && isWindowActivelyFocused(this.options.getWindowState())) {
      this.clearAttentionCues();
      this.closeReplyNotifications();
    }
  };

  subscribeAction = (listener: (event: NotificationActionEvent) => void): (() => void) => {
    this.actionListeners.add(listener);
    return () => {
      this.actionListeners.delete(listener);
    };
  };

  notifyApproval = (input: {
    reportId: string;
    threadId?: string;
    taskId?: string;
    title?: string;
    body?: string;
    tool?: string;
  }): boolean => {
    return this.dispatch({
      category: 'approval',
      dedupeKey: `approval:${input.reportId}`,
      ...(input.title !== undefined ? { title: input.title } : {}),
      ...(input.body !== undefined ? { body: input.body } : {}),
      ...(input.tool !== undefined ? { tool: input.tool } : {}),
      action: { category: 'approval', target: { kind: 'chat' } },
    });
  };

  notifyQuestion = (input: {
    reportId: string;
    threadId?: string;
    taskId?: string;
    title?: string;
    body?: string;
  }): boolean => {
    return this.dispatch({
      category: 'question',
      dedupeKey: `question:${input.reportId}`,
      ...(input.title !== undefined ? { title: input.title } : {}),
      ...(input.body !== undefined ? { body: input.body } : {}),
      action: { category: 'question', target: { kind: 'chat' } },
    });
  };

  notifyReply = (input: { conversationId: string; text: string }): boolean => {
    if (!input.text.trim()) return false;
    return this.dispatch({
      category: 'reply',
      dedupeKey: undefined,
      body: input.text,
      action: {
        category: 'reply',
        target: { kind: 'chat', conversationId: input.conversationId },
      },
    });
  };

  notifyRealtimeAlert = (input: {
    triggerId: string;
    title: string;
    body: string;
    urgency?: 'normal' | 'high';
  }): boolean => {
    const category: NotificationCategory = input.urgency === 'high' ? 'question' : 'reply';
    return this.dispatch({
      category,
      dedupeKey: `realtime:${input.triggerId}`,
      title: input.title,
      body: input.body,
      action: { category, target: { kind: 'chat' } },
    });
  };

  notifyError = (input: {
    dedupeId: string;
    threadId?: string;
    taskId?: string;
    title?: string;
    body?: string;
  }): boolean => {
    const target: NotificationActionEvent['target'] = { kind: 'chat' };
    return this.dispatch({
      category: 'error',
      dedupeKey: `error:${input.dedupeId}`,
      ...(input.title !== undefined ? { title: input.title } : {}),
      ...(input.body !== undefined ? { body: input.body } : {}),
      action: { category: 'error', target },
    });
  };

  notifyUpdate = (input: { version: string; title?: string; body?: string }): boolean => {
    const cleanVersion = input.version.trim().replace(/^v/i, '');
    const en = this.locale === 'en-US';
    const supportsActions = this.runtime.platform === 'darwin' || this.runtime.platform === 'win32';
    const actions: NativeNotificationAction[] | undefined = supportsActions
      ? [
          { type: 'button', text: en ? 'Download now' : '立即下载更新' },
          { type: 'button', text: en ? 'Skip this version' : '跳过本次更新' },
          { type: 'button', text: en ? 'Later' : '稍后' },
        ]
      : undefined;
    const actionMap: UpdateNotificationAction[] = ['download', 'skip', 'later'];

    return this.dispatch({
      category: 'update',
      dedupeKey: `update:${cleanVersion}`,
      title: input.title || `v${cleanVersion}`,
      ...(input.body !== undefined ? { body: input.body } : {}),
      ...(actions ? { actions } : {}),
      actionMap,
      action: {
        category: 'update',
        target: { kind: 'update', action: 'open', version: cleanVersion },
      },
    });
  };

  sendTest = (): { ok: boolean; reason?: string } => {
    if (this.options.isHeadless) {
      return { ok: false, reason: 'headless' };
    }
    if (!this.runtime.isSupported()) {
      return { ok: false, reason: 'unsupported' };
    }
    const settings = this.options.settingsStore.get();
    const copy = formatTestNotificationCopy(this.locale, this.options.getAssistantName());
    const shown = this.spawnNativeNotification({
      category: 'reply',
      title: copy.title,
      body: copy.body,
      silent: !settings.sound,
      action: { category: 'reply', target: { kind: 'chat' } },
    });
    return shown ? { ok: true } : { ok: false, reason: 'spawn_failed' };
  };

  onWindowFocused = (): void => {
    this.clearAttentionCues();
    if (this.route === 'chat') {
      this.closeReplyNotifications();
    }
  };

  dispose = (): void => {
    for (const { handle } of this.activeNotifications.values()) {
      try {
        handle.close();
      } catch {
        // Ignore teardown close errors.
      }
    }
    this.activeNotifications.clear();
    this.actionListeners.clear();
    this.recentDedupeAt.clear();
    this.lastSentByCategory.clear();
    this.clearAttentionCues();
  };

  private dispatch(input: {
    category: NotificationCategory;
    dedupeKey: string | undefined;
    title?: string;
    body?: string;
    tool?: string;
    actions?: NativeNotificationAction[];
    actionMap?: UpdateNotificationAction[];
    action: NotificationActionEvent;
  }): boolean {
    if (this.options.isHeadless || !this.runtime.isSupported()) return false;

    const settings = this.options.settingsStore.get();
    const windowState = this.options.getWindowState();
    const windowContext: NotificationWindowContext = {
      ...windowState,
      route: this.route,
      locale: this.locale,
    };
    const now = this.now();

    const decision = shouldDeliverNotification({
      settings,
      category: input.category,
      window: windowContext,
      ...(input.dedupeKey ? { dedupeKey: input.dedupeKey } : {}),
      now,
      recentDedupeAt: this.recentDedupeAt,
      lastSentByCategory: this.lastSentByCategory,
    });
    if (!decision.deliver) return false;

    const copy = formatNotificationCopy({
      category: input.category,
      locale: this.locale,
      assistantName: this.options.getAssistantName(),
      showPreview: settings.showPreview,
      ...(input.title !== undefined ? { title: input.title } : {}),
      ...(input.body !== undefined ? { body: input.body } : {}),
      ...(input.tool !== undefined ? { tool: input.tool } : {}),
    });

    const shown = this.spawnNativeNotification({
      category: input.category,
      title: copy.title,
      body: copy.body,
      silent: !settings.sound,
      ...(input.actions ? { actions: input.actions } : {}),
      ...(input.actionMap ? { actionMap: input.actionMap } : {}),
      action: input.action,
    });
    if (!shown) return false;

    this.lastSentByCategory.set(input.category, now);
    if (input.dedupeKey) {
      this.recentDedupeAt.set(input.dedupeKey, now);
      this.pruneDedupeCache(now);
    }

    if (settings.attentionCue && !isWindowActivelyFocused(windowState)) {
      this.triggerAttentionCues(input.category);
    }

    return true;
  }

  private spawnNativeNotification(input: {
    category: NotificationCategory;
    title: string;
    body: string;
    silent: boolean;
    actions?: NativeNotificationAction[];
    actionMap?: UpdateNotificationAction[];
    action: NotificationActionEvent;
  }): boolean {
    try {
      // macOS already shows the app bundle icon; passing `icon` adds a redundant badge thumbnail.
      const icon =
        this.runtime.platform !== 'darwin' ? this.options.resolveIconPath?.() : undefined;
      const urgency =
        this.runtime.platform === 'linux'
          ? input.category === 'reply'
            ? 'normal'
            : 'critical'
          : undefined;

      const handle = this.runtime.create({
        title: input.title,
        body: input.body,
        silent: input.silent,
        ...(icon ? { icon } : {}),
        ...(urgency ? { urgency } : {}),
        ...(input.actions ? { actions: input.actions } : {}),
      });

      const id = randomUUID();
      this.activeNotifications.set(id, { handle, category: input.category });

      handle.on('click', () => {
        this.activeNotifications.delete(id);
        this.focusMainWindow();
        this.onWindowFocused();
        for (const listener of this.actionListeners) {
          listener(input.action);
        }
      });
      handle.onAction?.((index) => {
        this.activeNotifications.delete(id);
        const mapped = input.actionMap?.[index] ?? 'open';
        if (mapped === 'download' || mapped === 'open') {
          this.focusMainWindow();
          this.onWindowFocused();
        }
        const resolvedAction: NotificationActionEvent =
          input.action.target.kind === 'update'
            ? {
                category: 'update',
                target: { ...input.action.target, action: mapped },
              }
            : input.action;
        for (const listener of this.actionListeners) {
          listener(resolvedAction);
        }
      });
      handle.on('close', () => {
        this.activeNotifications.delete(id);
      });
      handle.on('failed', () => {
        this.activeNotifications.delete(id);
      });

      handle.show();
      return true;
    } catch {
      return false;
    }
  }

  private focusMainWindow(): void {
    const existing = this.options.getWindow();
    const win =
      existing && !existing.isDestroyed() ? existing : (this.options.ensureWindow?.() ?? null);
    if (!win || win.isDestroyed()) return;
    if (win.isMinimized()) win.restore();
    if (!win.isVisible()) win.show();
    win.focus();
  }

  private triggerAttentionCues(category: NotificationCategory): void {
    this.unreadCount += 1;
    this.runtime.setBadgeCount(this.unreadCount);

    const win = this.options.getWindow();
    if (this.runtime.platform === 'win32' && win && !win.isDestroyed()) {
      try {
        win.flashFrame(true);
      } catch {
        // Ignore window flash errors.
      }
    } else if (this.runtime.platform === 'darwin' && category !== 'reply') {
      this.runtime.bounceDock('informational');
    }
  }

  private clearAttentionCues(): void {
    this.unreadCount = 0;
    this.runtime.setBadgeCount(0);
    const win = this.options.getWindow();
    if (win && !win.isDestroyed()) {
      try {
        win.flashFrame(false);
      } catch {
        // Ignore flash reset errors.
      }
    }
  }

  private closeReplyNotifications(): void {
    for (const [id, entry] of [...this.activeNotifications.entries()]) {
      if (entry.category !== 'reply') continue;
      this.activeNotifications.delete(id);
      try {
        entry.handle.close();
      } catch {
        // Ignore close errors.
      }
    }
  }

  private pruneDedupeCache(now: number): void {
    if (this.recentDedupeAt.size <= 200) return;
    for (const [key, at] of this.recentDedupeAt.entries()) {
      if (now - at >= DEDUPE_TTL_MS) {
        this.recentDedupeAt.delete(key);
      }
    }
  }
}
