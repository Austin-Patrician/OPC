import { Capacitor, registerPlugin } from '@capacitor/core';
import { App } from '@capacitor/app';
import { Haptics, ImpactStyle } from '@capacitor/haptics';
import { LocalNotifications } from '@capacitor/local-notifications';
import { Network } from '@capacitor/network';

export interface BuddyNativePlugin {
  startKeepAlive(options: { hostName: string }): Promise<{ ok: boolean }>;
  stopKeepAlive(): Promise<{ ok: boolean }>;
  getPendingShare(): Promise<{ text?: string; url?: string; fileName?: string; mimeType?: string; dataBase64?: string } | null>;
  addListener(
    eventName: 'shareReceived',
    listenerFunc: (data: { text?: string; url?: string; fileName?: string; mimeType?: string; dataBase64?: string }) => void,
  ): Promise<{ remove: () => Promise<void> }>;
}

const BuddyNative = registerPlugin<BuddyNativePlugin>('BuddyNative');

let hapticsPreferenceEnabled = true;

export function setHapticsPreference(enabled: boolean): void {
  hapticsPreferenceEnabled = enabled;
}

export const isAndroidNative = (): boolean =>
  Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android';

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
          channelId: input.urgent ? 'buddy_urgent' : 'buddy_default',
        },
      ],
    });
  } catch {
    // Best-effort notification.
  }
}

export function subscribeAndroidLifecycle(callbacks: {
  onResume: () => void;
  onNetworkOnline: () => void;
  onShare: (payload: { text?: string; url?: string; fileName?: string; mimeType?: string; dataBase64?: string }) => void;
}): () => void {
  if (!isAndroidNative()) return () => undefined;
  const removers: Array<() => Promise<void>> = [];

  void App.addListener('appStateChange', ({ isActive }) => {
    if (isActive) callbacks.onResume();
  }).then((handle) => removers.push(() => handle.remove()));

  void Network.addListener('networkStatusChange', (status) => {
    if (status.connected) callbacks.onNetworkOnline();
  }).then((handle) => removers.push(() => handle.remove()));

  void BuddyNative.getPendingShare()
    .then((pending) => {
      if (pending && (pending.text || pending.url || pending.dataBase64)) {
        callbacks.onShare(pending);
      }
    })
    .catch(() => undefined);

  void BuddyNative.addListener('shareReceived', (data) => {
    callbacks.onShare(data);
  })
    .then((handle) => removers.push(() => handle.remove()))
    .catch(() => undefined);

  return () => {
    for (const remove of removers) {
      void remove().catch(() => undefined);
    }
  };
}
