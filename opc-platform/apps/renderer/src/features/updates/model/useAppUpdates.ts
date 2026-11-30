import { useEffect } from 'react';
import { create } from 'zustand';
import type { AppUpdateRelease, AppUpdateSnapshot } from '@opc/shared/domain';
import type { AppInfo } from '@opc/shared/ipc';

interface AppUpdatesState {
  appInfo: AppInfo | null;
  snapshot: AppUpdateSnapshot | null;
  releases: AppUpdateRelease[];
  releasesLoaded: boolean;
  releasesLoading: boolean;
  releasesError: string | null;
  actionError: string | null;
  initialized: boolean;
  init: () => () => void;
  check: (manual?: boolean) => Promise<void>;
  download: () => Promise<void>;
  install: () => Promise<void>;
  skipVersion: (version?: string) => Promise<void>;
  remindLater: (hours?: number) => Promise<void>;
  dismissPrompt: () => Promise<void>;
  openPrompt: () => Promise<void>;
  setAutoCheck: (enabled: boolean) => Promise<void>;
  loadReleases: (refresh?: boolean) => Promise<void>;
  openReleasePage: (version?: string) => Promise<void>;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** True when an un-skipped newer version or ready package warrants a subtle sidebar/rail badge. */
export function hasPendingUpdateBadge(snapshot: AppUpdateSnapshot | null): boolean {
  if (!snapshot?.availableVersion) return false;
  if (
    snapshot.state !== 'available' &&
    snapshot.state !== 'downloading' &&
    snapshot.state !== 'ready'
  ) {
    return false;
  }
  return snapshot.skippedVersion !== snapshot.availableVersion;
}

export const useAppUpdates = create<AppUpdatesState>((set, get) => ({
  appInfo: null,
  snapshot: null,
  releases: [],
  releasesLoaded: false,
  releasesLoading: false,
  releasesError: null,
  actionError: null,
  initialized: false,

  init: () => {
    const bridge = window.opc;
    if (!bridge) return () => undefined;

    if (!get().initialized) {
      set({ initialized: true });
      void bridge.app
        .getInfo()
        .then((appInfo) => set({ appInfo }))
        .catch(() => undefined);
      void bridge.updates
        .getSnapshot()
        .then((snapshot) => set({ snapshot }))
        .catch(() => undefined);
    }

    return bridge.updates.onChanged((snapshot) => {
      set({ snapshot, actionError: snapshot.error ?? null });
    });
  },

  check: async (manual = true) => {
    const bridge = window.opc?.updates;
    if (!bridge) return;
    set({ actionError: null });
    try {
      const snapshot = await bridge.check({ manual });
      set({ snapshot });
    } catch (error) {
      set({ actionError: errorMessage(error) });
    }
  },

  download: async () => {
    const bridge = window.opc?.updates;
    if (!bridge) return;
    set({ actionError: null });
    try {
      const snapshot = await bridge.download();
      set({ snapshot });
    } catch (error) {
      set({ actionError: errorMessage(error) });
    }
  },

  install: async () => {
    const bridge = window.opc?.updates;
    if (!bridge) return;
    set({ actionError: null });
    try {
      const result = await bridge.install();
      if (!result.ok && result.error) {
        set({ actionError: result.error });
      }
    } catch (error) {
      set({ actionError: errorMessage(error) });
    }
  },

  skipVersion: async (version) => {
    const bridge = window.opc?.updates;
    if (!bridge) return;
    set({ actionError: null });
    try {
      const snapshot = await bridge.skipVersion(version);
      set({ snapshot });
    } catch (error) {
      set({ actionError: errorMessage(error) });
    }
  },

  remindLater: async (hours) => {
    const bridge = window.opc?.updates;
    if (!bridge) return;
    set({ actionError: null });
    try {
      const snapshot = await bridge.remindLater(hours);
      set({ snapshot });
    } catch (error) {
      set({ actionError: errorMessage(error) });
    }
  },

  dismissPrompt: async () => {
    const bridge = window.opc?.updates;
    if (!bridge) return;
    try {
      const snapshot = await bridge.dismissPrompt();
      set({ snapshot });
    } catch {
      // Ignore dismiss transient errors.
    }
  },

  openPrompt: async () => {
    const bridge = window.opc?.updates;
    if (!bridge) return;
    try {
      const snapshot = await bridge.openPrompt();
      set({ snapshot });
    } catch {
      // Ignore transient prompt errors.
    }
  },

  setAutoCheck: async (enabled) => {
    const bridge = window.opc?.updates;
    if (!bridge) return;
    set({ actionError: null });
    try {
      const snapshot = await bridge.setAutoCheck(enabled);
      set({ snapshot });
    } catch (error) {
      set({ actionError: errorMessage(error) });
    }
  },

  loadReleases: async (refresh = false) => {
    const bridge = window.opc?.updates;
    if (!bridge) return;
    set({ releasesLoading: true, releasesError: null });
    try {
      const releases = await bridge.listReleases(refresh);
      set({ releases, releasesLoaded: true });
    } catch (error) {
      set({ releasesError: errorMessage(error) });
    } finally {
      set({ releasesLoading: false });
    }
  },

  openReleasePage: async (version) => {
    await window.opc?.updates.openReleasePage(version);
  },
}));

/** Subscribes once at app-shell level so update notifications, modal, and About page stay synced. */
export function useAppUpdatesSync(): void {
  const init = useAppUpdates((state) => state.init);
  useEffect(() => init(), [init]);
}
