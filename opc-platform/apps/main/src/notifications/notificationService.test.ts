import { describe, expect, it, vi } from 'vitest';
import type { BrowserWindow } from 'electron';
import type { NotificationActionEvent } from '@opc/shared/domain';
import { openCompanyDatabase } from '../data/companyDatabase';
import { NotificationSettingsStore } from './settings';
import {
  NotificationService,
  type NativeNotificationCreateOptions,
  type NativeNotificationHandle,
  type NotificationRuntimeAdapter,
} from './notificationService';

interface FakeNotificationRecord {
  options: NativeNotificationCreateOptions;
  shown: boolean;
  closed: boolean;
  emit: (event: 'click' | 'close' | 'failed') => void;
  emitAction: (index: number) => void;
}

function createFakeRuntime(platform: 'darwin' | 'win32' | 'linux' = 'win32') {
  const created: FakeNotificationRecord[] = [];
  const badgeCounts: number[] = [];
  const bounces: string[] = [];

  const runtime: NotificationRuntimeAdapter = {
    platform,
    isSupported: () => true,
    create: (options) => {
      const listeners: Record<'click' | 'close' | 'failed', Array<() => void>> = {
        click: [],
        close: [],
        failed: [],
      };
      const actionListeners: Array<(index: number) => void> = [];
      const record: FakeNotificationRecord = {
        options,
        shown: false,
        closed: false,
        emit: (event) => {
          for (const fn of [...listeners[event]]) fn();
        },
        emitAction: (index) => {
          for (const fn of [...actionListeners]) fn(index);
        },
      };
      created.push(record);
      const handle: NativeNotificationHandle = {
        show: () => {
          record.shown = true;
        },
        close: () => {
          record.closed = true;
        },
        on: (event, listener) => {
          listeners[event].push(listener);
        },
        onAction: (listener) => {
          actionListeners.push(listener);
        },
      };
      return handle;
    },
    setBadgeCount: (count) => {
      badgeCounts.push(count);
    },
    bounceDock: (type) => {
      bounces.push(type);
    },
  };

  return { runtime, created, badgeCounts, bounces };
}

function createFakeWindow() {
  let minimized = true;
  let visible = false;
  const calls: string[] = [];
  const win = {
    isDestroyed: () => false,
    isMinimized: () => minimized,
    isVisible: () => visible,
    restore: () => {
      minimized = false;
      calls.push('restore');
    },
    show: () => {
      visible = true;
      calls.push('show');
    },
    focus: () => {
      calls.push('focus');
    },
    flashFrame: (flag: boolean) => {
      calls.push(`flash:${String(flag)}`);
    },
  };
  return { win: win as unknown as BrowserWindow, calls };
}

describe('NotificationSettingsStore', () => {
  it('persists patches in app_setting and recovers safely from corrupt JSON', () => {
    const db = openCompanyDatabase(':memory:');
    const store = new NotificationSettingsStore(db);

    expect(store.get()).toEqual({
      enabled: true,
      when: 'background',
      sound: true,
      showPreview: true,
      attentionCue: true,
      events: { needsAction: true, replies: true, errors: true },
    });

    const updated = store.update({
      when: 'always',
      showPreview: false,
      events: { replies: false },
    });
    expect(updated.when).toBe('always');
    expect(updated.showPreview).toBe(false);
    expect(updated.events).toEqual({ needsAction: true, replies: false, errors: true });
    expect(store.get()).toEqual(updated);

    db.prepare('UPDATE app_setting SET value = ? WHERE key = ?').run('{broken-json', 'notifications');
    expect(store.get().enabled).toBe(true);
    db.close();
  });
});

describe('NotificationService', () => {
  it('does nothing in headless probe mode', () => {
    const db = openCompanyDatabase(':memory:');
    const store = new NotificationSettingsStore(db);
    const fake = createFakeRuntime('win32');
    const service = new NotificationService({
      settingsStore: store,
      getAssistantName: () => 'Buddy',
      getWindow: () => null,
      getWindowState: () => ({ windowVisible: false, windowFocused: false, windowMinimized: false }),
      isHeadless: true,
      runtime: fake.runtime,
    });

    expect(service.notifyApproval({ reportId: 'r1', title: 'bash', body: 'ls' })).toBe(false);
    expect(service.sendTest()).toEqual({ ok: false, reason: 'headless' });
    expect(fake.created).toHaveLength(0);
    service.dispose();
    db.close();
  });

  it('triggers taskbar flash, focuses window and emits deep-link action on click, and clears cues on focus', () => {
    const db = openCompanyDatabase(':memory:');
    const store = new NotificationSettingsStore(db);
    const fake = createFakeRuntime('win32');
    const fakeWin = createFakeWindow();
    const actions: NotificationActionEvent[] = [];
    let nowMs = 50_000;
    let windowState = { windowVisible: false, windowFocused: false, windowMinimized: true };

    const service = new NotificationService({
      settingsStore: store,
      getAssistantName: () => '小助手',
      getWindow: () => fakeWin.win,
      getWindowState: () => windowState,
      resolveIconPath: () => 'C:\\app\\favicon.png',
      now: () => nowMs,
      runtime: fake.runtime,
    });
    service.subscribeAction((event) => actions.push(event));

    expect(
      service.notifyError({
        dedupeId: 'task-9',
        threadId: 'thread-1',
        taskId: 'task-9',
        title: '构建失败',
        body: 'exit code 1',
      }),
    ).toBe(true);

    expect(fake.created).toHaveLength(1);
    expect(fake.created[0]?.shown).toBe(true);
    expect(fake.created[0]?.options.icon).toBe('C:\\app\\favicon.png');
    expect(fakeWin.calls).toContain('flash:true');
    expect(fake.badgeCounts).toEqual([1]);

    // Simulate click -> restores & focuses window, clears cues, navigates back to chat.
    fake.created[0]?.emit('click');
    expect(fakeWin.calls).toEqual(['flash:true', 'restore', 'show', 'focus', 'flash:false']);
    expect(fake.badgeCounts).toEqual([1, 0]);
    expect(actions).toEqual([
      {
        category: 'error',
        target: { kind: 'chat' },
      },
    ]);

    // Next reply notification (past the post-error suppression window) auto-closes on focus.
    nowMs = 65_000;
    windowState = { windowVisible: false, windowFocused: false, windowMinimized: false };
    expect(service.notifyReply({ conversationId: 'dm-router', text: '处理完成了' })).toBe(true);
    expect(fake.created[1]?.closed).toBe(false);
    service.onWindowFocused();
    expect(fake.created[1]?.closed).toBe(true);

    service.dispose();
    db.close();
  });

  it('omits icon on macOS, bounces dock on urgent alerts, and lets sendTest bypass background suppression', () => {
    const db = openCompanyDatabase(':memory:');
    const store = new NotificationSettingsStore(db);
    const fake = createFakeRuntime('darwin');
    const spyIcon = vi.fn(() => '/Applications/OPC/favicon.png');
    const service = new NotificationService({
      settingsStore: store,
      getAssistantName: () => 'Buddy',
      getWindow: () => null,
      getWindowState: () => ({ windowVisible: true, windowFocused: true, windowMinimized: false }),
      resolveIconPath: spyIcon,
      runtime: fake.runtime,
    });

    service.setContext({ route: 'chat', locale: 'en-US' });
    // Suppressed in focused chat.
    expect(service.notifyReply({ conversationId: 'dm-router', text: 'hello' })).toBe(false);
    // Test notification still fires cleanly.
    expect(service.sendTest()).toEqual({ ok: true });
    expect(fake.created).toHaveLength(1);
    expect(fake.created[0]?.options.icon).toBeUndefined();
    expect(spyIcon).not.toHaveBeenCalled();

    // Non-chat focused + urgent approval triggers Dock bounce & omits icon.
    service.setContext({ route: 'other', locale: 'en-US' });
    expect(
      service.notifyApproval({ reportId: 'rep-2', tool: 'shell', body: 'rm -rf dist' }),
    ).toBe(true);
    expect(fake.created[1]?.options.icon).toBeUndefined();

    service.dispose();
    db.close();
  });

  it('attaches action buttons for update notifications on win32/darwin and avoids focusing window on skip/later', () => {
    const db = openCompanyDatabase(':memory:');
    const store = new NotificationSettingsStore(db);
    const fake = createFakeRuntime('win32');
    const fakeWin = createFakeWindow();
    const events: NotificationActionEvent[] = [];

    const service = new NotificationService({
      settingsStore: store,
      getAssistantName: () => 'Buddy',
      getWindow: () => fakeWin.win,
      getWindowState: () => ({ windowVisible: false, windowFocused: false, windowMinimized: true }),
      runtime: fake.runtime,
    });
    service.subscribeAction((event) => events.push(event));
    service.setContext({ route: 'chat', locale: 'zh-CN' });

    expect(service.notifyUpdate({ version: '0.2.0', title: 'v0.2.0', body: 'New features' })).toBe(
      true,
    );
    expect(fake.created).toHaveLength(1);
    expect(fake.created[0]?.options.actions?.map((a) => a.text)).toEqual([
      '立即下载更新',
      '跳过本次更新',
      '稍后',
    ]);

    // Clicking "跳过本次更新" (index 1) emits skip action without pulling focus to window.
    fake.created[0]?.emitAction(1);
    expect(fakeWin.calls.filter((call) => call === 'focus')).toHaveLength(0);
    expect(events[0]).toEqual({
      category: 'update',
      target: { kind: 'update', action: 'skip', version: '0.2.0' },
    });

    // Duplicate check blocks immediate duplicate toast for same version; new version succeeds.
    expect(service.notifyUpdate({ version: '0.2.0', title: 'v0.2.0', body: 'dup' })).toBe(false);
    expect(service.notifyUpdate({ version: '0.3.0', title: 'v0.3.0', body: 'newer' })).toBe(true);
    fake.created[1]?.emitAction(0);
    expect(fakeWin.calls).toContain('focus');
    expect(events[1]).toEqual({
      category: 'update',
      target: { kind: 'update', action: 'download', version: '0.3.0' },
    });

    // Linux notifications omit unsupported native button actions.
    const linuxFake = createFakeRuntime('linux');
    const linuxService = new NotificationService({
      settingsStore: store,
      getAssistantName: () => 'Buddy',
      getWindow: () => null,
      getWindowState: () => ({ windowVisible: true, windowFocused: true, windowMinimized: false }),
      runtime: linuxFake.runtime,
    });
    expect(linuxService.notifyUpdate({ version: '0.4.0' })).toBe(true);
    expect(linuxFake.created[0]?.options.actions).toBeUndefined();

    service.dispose();
    linuxService.dispose();
    db.close();
  });

  it('opens the notified update and restores the window on notification click', () => {
    const db = openCompanyDatabase(':memory:');
    const store = new NotificationSettingsStore(db);
    const fake = createFakeRuntime('win32');
    const fakeWin = createFakeWindow();
    const onAction = vi.fn();
    const service = new NotificationService({
      settingsStore: store,
      getAssistantName: () => 'Buddy',
      getWindow: () => fakeWin.win,
      getWindowState: () => ({ windowVisible: false, windowFocused: false, windowMinimized: true }),
      resolveIconPath: () => 'C:\\Buddy\\resources\\brand\\icon.png',
      runtime: fake.runtime,
    });
    service.subscribeAction(onAction);

    expect(service.notifyUpdate({ version: '0.1.3' })).toBe(true);
    expect(fake.created[0]?.options.icon).toBe('C:\\Buddy\\resources\\brand\\icon.png');
    fake.created[0]?.emit('click');
    expect(fakeWin.calls).toEqual(['flash:true', 'restore', 'show', 'focus', 'flash:false']);
    expect(onAction).toHaveBeenCalledExactlyOnceWith({
      category: 'update',
      target: { kind: 'update', action: 'open', version: '0.1.3' },
    });

    service.dispose();
    db.close();
  });

  it('invokes ensureWindow when notification is clicked after main window was closed', () => {
    const db = openCompanyDatabase(':memory:');
    const store = new NotificationSettingsStore(db);
    const fake = createFakeRuntime('win32');
    const fakeWin = createFakeWindow();
    const ensureWindow = vi.fn(() => fakeWin.win);

    const service = new NotificationService({
      settingsStore: store,
      getAssistantName: () => 'Buddy',
      getWindow: () => null,
      ensureWindow,
      getWindowState: () => ({ windowVisible: false, windowFocused: false, windowMinimized: false }),
      runtime: fake.runtime,
    });

    expect(service.notifyReply({ conversationId: 'dm-router', text: 'Done' })).toBe(true);
    fake.created[0]?.emit('click');

    expect(ensureWindow).toHaveBeenCalledTimes(1);
    expect(fakeWin.calls).toContain('restore');
    expect(fakeWin.calls).toContain('show');
    expect(fakeWin.calls).toContain('focus');

    service.dispose();
    db.close();
  });
});
