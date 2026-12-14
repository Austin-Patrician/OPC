import { Capacitor, registerPlugin } from '@capacitor/core';
import { App } from '@capacitor/app';
import { Haptics, ImpactStyle } from '@capacitor/haptics';
import { Keyboard } from '@capacitor/keyboard';
import { LocalNotifications } from '@capacitor/local-notifications';
import { Network } from '@capacitor/network';
import type { MobileNetworkState, MobileNetworkType } from '../transport/endpointManager';

export interface NativeSpeechEvent {
  type: 'ready' | 'level' | 'partial' | 'final' | 'error' | 'ended';
  text?: string;
  level?: number;
  code?: number;
  permissionDenied?: boolean;
  fallbackRecommended?: boolean;
  reason?: string;
  message?: string;
}

export interface NativeSpeechStartResult {
  started: boolean;
  language?: string;
  permissionDenied?: boolean;
  fallbackRecommended?: boolean;
  error?: string;
}

export interface NativeApkDownloadEvent {
  phase: 'downloading' | 'verifying' | 'installing' | 'permission_required' | 'cancelled' | 'error';
  receivedBytes?: number;
  totalBytes?: number;
  percent?: number;
  message?: string;
}

export interface NativeApkInstallResult {
  ok: boolean;
  installing?: boolean;
  permissionRequired?: boolean;
  cancelled?: boolean;
  filePath?: string;
  sha256?: string;
  error?: string;
  message?: string;
}

export interface BuddyNativePlugin {
  startKeepAlive(options: { hostName: string }): Promise<{ ok: boolean }>;
  stopKeepAlive(): Promise<{ ok: boolean }>;
  openBatteryOptimizationSettings(): Promise<{ ok: boolean }>;
  openExternalUrl(options: { url: string }): Promise<{ ok: boolean; error?: string }>;
  canInstallPackages(): Promise<{ granted: boolean }>;
  openUnknownSourcesSettings(): Promise<{ ok: boolean }>;
  downloadAndInstallApk(options: {
    url: string;
    fileName?: string;
    expectedSha256?: string;
  }): Promise<NativeApkInstallResult>;
  installDownloadedApk(options?: { filePath?: string }): Promise<NativeApkInstallResult>;
  cancelApkDownload(): Promise<{ ok: boolean }>;
  getPendingShare(): Promise<{ text?: string; url?: string; fileName?: string; mimeType?: string; dataBase64?: string } | null>;
  ensureMicrophonePermission(): Promise<{ granted: boolean }>;
  isNativeSpeechAvailable(): Promise<{ available: boolean; permissionGranted: boolean }>;
  startNativeSpeech(options?: { language?: 'auto' | 'zh' | 'en' }): Promise<NativeSpeechStartResult>;
  stopNativeSpeech(): Promise<{ ok: boolean }>;
  cancelNativeSpeech(): Promise<{ ok: boolean }>;
  addListener(
    eventName: 'shareReceived',
    listenerFunc: (data: { text?: string; url?: string; fileName?: string; mimeType?: string; dataBase64?: string }) => void,
  ): Promise<{ remove: () => Promise<void> }>;
  addListener(
    eventName: 'nativeSpeechEvent',
    listenerFunc: (event: NativeSpeechEvent) => void,
  ): Promise<{ remove: () => Promise<void> }>;
  addListener(
    eventName: 'apkDownloadProgress',
    listenerFunc: (event: NativeApkDownloadEvent) => void,
  ): Promise<{ remove: () => Promise<void> }>;
}

const BuddyNative = registerPlugin<BuddyNativePlugin>('BuddyNative');

let hapticsPreferenceEnabled = true;

export function setHapticsPreference(enabled: boolean): void {
  hapticsPreferenceEnabled = enabled;
}

export const isAndroidNative = (): boolean =>
  Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android';

export async function getMobileAppVersionInfo(fallbackVersion = '0.1.0'): Promise<{
  version: string;
  build: string;
}> {
  if (!Capacitor.isNativePlatform()) {
    return { version: fallbackVersion, build: '1' };
  }
  try {
    const info = await App.getInfo();
    return {
      version: info.version?.trim() || fallbackVersion,
      build: info.build?.trim() || '1',
    };
  } catch {
    return { version: fallbackVersion, build: '1' };
  }
}

export async function ensureMicrophonePermission(): Promise<boolean> {
  if (!isAndroidNative()) return true;
  try {
    const res = await BuddyNative.ensureMicrophonePermission();
    return Boolean(res.granted);
  } catch {
    return false;
  }
}

export async function isNativeSpeechAvailable(): Promise<boolean> {
  if (!isAndroidNative()) return false;
  try {
    const res = await BuddyNative.isNativeSpeechAvailable();
    return Boolean(res.available);
  } catch {
    return false;
  }
}

export async function startNativeSpeech(
  language: 'auto' | 'zh' | 'en' = 'auto',
): Promise<NativeSpeechStartResult> {
  if (!isAndroidNative()) {
    return { started: false, fallbackRecommended: true, error: 'not_android_native' };
  }
  try {
    return await BuddyNative.startNativeSpeech({ language });
  } catch (err) {
    return {
      started: false,
      fallbackRecommended: true,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

export async function stopNativeSpeech(): Promise<void> {
  if (!isAndroidNative()) return;
  await BuddyNative.stopNativeSpeech().catch(() => undefined);
}

export async function cancelNativeSpeech(): Promise<void> {
  if (!isAndroidNative()) return;
  await BuddyNative.cancelNativeSpeech().catch(() => undefined);
}

export function subscribeNativeSpeech(
  listener: (event: NativeSpeechEvent) => void,
): () => void {
  if (!isAndroidNative()) return () => undefined;
  let active = true;
  let remover: (() => Promise<void>) | null = null;
  void BuddyNative.addListener('nativeSpeechEvent', (event) => {
    if (active) listener(event);
  })
    .then((handle) => {
      if (!active) {
        void handle.remove().catch(() => undefined);
        return;
      }
      remover = () => handle.remove();
    })
    .catch(() => undefined);

  return () => {
    active = false;
    if (remover) void remover().catch(() => undefined);
  };
}

export async function hapticTap(style: 'light' | 'medium' = 'light'): Promise<void> {
  if (!hapticsPreferenceEnabled || !isAndroidNative()) return;
  await Haptics.impact({ style: style === 'medium' ? ImpactStyle.Medium : ImpactStyle.Light }).catch(() => undefined);
}

export async function setAndroidKeepAlive(enabled: boolean, hostName: string): Promise<void> {
  if (!isAndroidNative()) return;
  try {
    if (enabled) await BuddyNative.startKeepAlive({ hostName });
    else await BuddyNative.stopKeepAlive();
  } catch {
    // Graceful no-op when plugin is not registered yet.
  }
}

export async function openAndroidBatteryOptimizationSettings(): Promise<boolean> {
  if (!isAndroidNative()) return false;
  try {
    const res = await BuddyNative.openBatteryOptimizationSettings();
    return Boolean(res.ok);
  } catch {
    return false;
  }
}

export async function openExternalUrl(url: string): Promise<boolean> {
  const trimmed = url.trim();
  if (!trimmed) return false;
  if (isAndroidNative()) {
    try {
      const res = await BuddyNative.openExternalUrl({ url: trimmed });
      if (res.ok) return true;
    } catch {
      // Fall back to window.open below.
    }
  }
  if (typeof window !== 'undefined') {
    window.open(trimmed, '_blank', 'noopener,noreferrer');
    return true;
  }
  return false;
}

export async function canInstallAndroidPackages(): Promise<boolean> {
  if (!isAndroidNative()) return false;
  try {
    const res = await BuddyNative.canInstallPackages();
    return Boolean(res.granted);
  } catch {
    return false;
  }
}

export async function openUnknownSourcesSettings(): Promise<boolean> {
  if (!isAndroidNative()) return false;
  try {
    const res = await BuddyNative.openUnknownSourcesSettings();
    return Boolean(res.ok);
  } catch {
    return false;
  }
}

export async function downloadAndInstallAndroidApk(options: {
  url: string;
  fileName?: string;
  expectedSha256?: string;
}): Promise<NativeApkInstallResult> {
  if (!isAndroidNative()) {
    return { ok: false, error: 'not_android_native', message: '当前环境不支持原生安装' };
  }
  try {
    return await BuddyNative.downloadAndInstallApk(options);
  } catch (err) {
    return {
      ok: false,
      error: 'native_bridge_error',
      message: err instanceof Error ? err.message : String(err),
    };
  }
}

export async function installDownloadedAndroidApk(filePath?: string): Promise<NativeApkInstallResult> {
  if (!isAndroidNative()) {
    return { ok: false, error: 'not_android_native', message: '当前环境不支持原生安装' };
  }
  try {
    return await BuddyNative.installDownloadedApk(filePath ? { filePath } : {});
  } catch (err) {
    return {
      ok: false,
      error: 'native_bridge_error',
      message: err instanceof Error ? err.message : String(err),
    };
  }
}

export async function cancelAndroidApkDownload(): Promise<void> {
  if (!isAndroidNative()) return;
  await BuddyNative.cancelApkDownload().catch(() => undefined);
}

export function subscribeApkDownloadProgress(
  listener: (event: NativeApkDownloadEvent) => void,
): () => void {
  if (!isAndroidNative()) return () => undefined;
  let active = true;
  let remover: (() => Promise<void>) | null = null;
  void BuddyNative.addListener('apkDownloadProgress', (event) => {
    if (active) listener(event);
  })
    .then((handle) => {
      if (!active) {
        void handle.remove().catch(() => undefined);
        return;
      }
      remover = () => handle.remove();
    })
    .catch(() => undefined);

  return () => {
    active = false;
    if (remover) void remover().catch(() => undefined);
  };
}

export async function notifyMobileAlert(input: { title: string; body: string; urgent?: boolean }): Promise<void> {
  if (!isAndroidNative()) return;
  try {
    const perm = await LocalNotifications.checkPermissions();
    if (perm.display !== 'granted') {
      const req = await LocalNotifications.requestPermissions();
      if (req.display !== 'granted') return;
    }
    await LocalNotifications.schedule({
      notifications: [
        {
          id: Math.floor(Date.now() % 2_000_000_000),
          title: input.title,
          body: input.body.slice(0, 180),
          smallIcon: 'ic_stat_buddy',
          iconColor: '#168352',
          channelId: input.urgent ? 'buddy_urgent' : 'buddy_default',
        },
      ],
    });
  } catch {
    // Best-effort notification.
  }
}

function normalizeNetworkType(raw: string | undefined, connected: boolean): MobileNetworkType {
  if (!connected) return 'none';
  if (raw === 'wifi' || raw === 'cellular' || raw === 'none') return raw;
  return 'unknown';
}

export function subscribeAndroidLifecycle(callbacks: {
  onResume: () => void;
  onAppStateChange?: (isActive: boolean) => void;
  onNetworkOnline?: () => void;
  onNetworkChange?: (status: MobileNetworkState) => void;
  onShare: (payload: { text?: string; url?: string; fileName?: string; mimeType?: string; dataBase64?: string }) => void;
}): () => void {
  const removers: Array<() => Promise<void> | void> = [];

  if (!isAndroidNative()) {
    if (typeof window !== 'undefined') {
      const emitWebNet = (connected: boolean) => {
        const next: MobileNetworkState = { connected, connectionType: connected ? 'unknown' : 'none' };
        callbacks.onNetworkChange?.(next);
        if (connected) callbacks.onNetworkOnline?.();
      };
      const onOnline = () => emitWebNet(true);
      const onOffline = () => emitWebNet(false);
      window.addEventListener('online', onOnline);
      window.addEventListener('offline', onOffline);
      removers.push(() => {
        window.removeEventListener('online', onOnline);
        window.removeEventListener('offline', onOffline);
      });
      if (typeof navigator !== 'undefined' && typeof navigator.onLine === 'boolean') {
        callbacks.onNetworkChange?.({
          connected: navigator.onLine,
          connectionType: navigator.onLine ? 'unknown' : 'none',
        });
      }
    }
    return () => {
      for (const remove of removers) void remove();
    };
  }

  let disposed = false;

  void App.addListener('appStateChange', ({ isActive }) => {
    if (disposed) return;
    callbacks.onAppStateChange?.(isActive);
    if (isActive) callbacks.onResume();
  }).then((handle) => {
    if (disposed) void handle.remove();
    else removers.push(() => handle.remove());
  });

  const emitNativeNetwork = (status: { connected: boolean; connectionType?: string }) => {
    if (disposed) return;
    const normalized: MobileNetworkState = {
      connected: Boolean(status.connected),
      connectionType: normalizeNetworkType(status.connectionType, Boolean(status.connected)),
    };
    callbacks.onNetworkChange?.(normalized);
    if (normalized.connected) callbacks.onNetworkOnline?.();
  };

  void Network.getStatus()
    .then((initial) => emitNativeNetwork(initial))
    .catch(() => undefined);

  void Network.addListener('networkStatusChange', (status) => {
    emitNativeNetwork(status);
  }).then((handle) => {
    if (disposed) void handle.remove();
    else removers.push(() => handle.remove());
  });

  void BuddyNative.getPendingShare()
    .then((pending) => {
      if (!disposed && pending && (pending.text || pending.url || pending.dataBase64)) {
        callbacks.onShare(pending);
      }
    })
    .catch(() => undefined);

  void BuddyNative.addListener('shareReceived', (data) => {
    if (!disposed) callbacks.onShare(data);
  })
    .then((handle) => {
      if (disposed) void handle.remove();
      else removers.push(() => handle.remove());
    })
    .catch(() => undefined);

  return () => {
    disposed = true;
    for (const remove of removers) {
      void Promise.resolve(remove()).catch(() => undefined);
    }
  };
}

export function subscribeAndroidKeyboard(onChange: (open: boolean) => void): () => void {
  if (!Capacitor.isNativePlatform()) return () => undefined;
  let active = true;
  const removers: Array<() => Promise<void>> = [];

  const track = (pending: Promise<{ remove: () => Promise<void> }>) => {
    void pending
      .then((handle) => {
        if (!active) {
          void handle.remove().catch(() => undefined);
          return;
        }
        removers.push(() => handle.remove());
      })
      .catch(() => undefined);
  };

  track(Keyboard.addListener('keyboardWillShow', () => {
    if (active) onChange(true);
  }));
  track(Keyboard.addListener('keyboardDidShow', () => {
    if (active) onChange(true);
  }));
  track(Keyboard.addListener('keyboardWillHide', () => {
    if (active) onChange(false);
  }));
  track(Keyboard.addListener('keyboardDidHide', () => {
    if (active) onChange(false);
  }));

  return () => {
    active = false;
    for (const remove of removers) {
      void remove().catch(() => undefined);
    }
  };
}
