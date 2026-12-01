import { useEffect, useMemo } from 'react';
import { create } from 'zustand';
import {
  DEFAULT_SHORTCUT_SETTINGS,
  resolveEffectiveBindings,
  type ShortcutActionId,
  type ShortcutSettingsPatch,
  type ShortcutSnapshot,
} from '@opc/shared/shortcuts';

const INITIAL_SNAPSHOT: ShortcutSnapshot = {
  globalSummon: { ...DEFAULT_SHORTCUT_SETTINGS.globalSummon },
  bindings: {},
  globalRegistered: false,
};

interface ShortcutsStore {
  snapshot: ShortcutSnapshot;
  loaded: boolean;
  recording: boolean;
  load: () => Promise<void>;
  update: (patch: ShortcutSettingsPatch) => Promise<ShortcutSnapshot>;
  reset: () => Promise<ShortcutSnapshot>;
  setRecording: (recording: boolean) => void;
  applySnapshot: (snapshot: ShortcutSnapshot) => void;
}

export const useShortcuts = create<ShortcutsStore>((set, get) => ({
  snapshot: INITIAL_SNAPSHOT,
  loaded: false,
  recording: false,

  applySnapshot: (snapshot) => set({ snapshot, loaded: true }),

  load: async () => {
    const bridge = window.opc?.shortcuts;
    if (!bridge) {
      set({ loaded: true });
      return;
    }
    try {
      const snapshot = await bridge.get();
      set({ snapshot, loaded: true });
    } catch {
      set({ loaded: true });
    }
  },

  update: async (patch) => {
    const bridge = window.opc?.shortcuts;
    if (!bridge) return get().snapshot;
    const snapshot = await bridge.update(patch);
    set({ snapshot, loaded: true });
    return snapshot;
  },

  reset: async () => {
    const bridge = window.opc?.shortcuts;
    if (!bridge) return get().snapshot;
    const snapshot = await bridge.reset();
    set({ snapshot, loaded: true });
    return snapshot;
  },

  setRecording: (recording) => {
    if (get().recording === recording) return;
    set({ recording });
    void window.opc?.shortcuts?.setGlobalSuspended(recording);
  },
}));

/** Hydrates shortcut settings once at app shell mount and subscribes to live IPC updates. */
export function useShortcutsSync(): void {
  const load = useShortcuts((state) => state.load);
  const applySnapshot = useShortcuts((state) => state.applySnapshot);

  useEffect(() => {
    void load();
    const onChanged = window.opc?.shortcuts?.onChanged;
    if (!onChanged) return undefined;
    return onChanged((snapshot) => applySnapshot(snapshot));
  }, [load, applySnapshot]);
}

export function useEffectiveShortcuts(): Record<ShortcutActionId, string> {
  const bindings = useShortcuts((state) => state.snapshot.bindings);
  return useMemo(() => resolveEffectiveBindings(bindings), [bindings]);
}
