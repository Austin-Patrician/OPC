import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron';
import type { WorkerProgressEvent } from '@opc/shared/domain';
import {
  IPC,
  type BuddyOverlayPrefsPatch,
  type BuddyOverlaySignalPayload,
  type BuddyOverlayState,
} from '@opc/shared/ipc';

/**
 * Minimal sandboxed preload dedicated to the floating Buddy companion overlay.
 * Avoids loading the 38 KB full main-window preload bridge inside `buddy.html`.
 */
const buddyBridge = {
  buddy: {
    getState: () =>
      ipcRenderer.invoke(IPC.buddy.getState) as Promise<BuddyOverlayState | null>,
    syncState: (state: BuddyOverlayState) =>
      ipcRenderer.invoke(IPC.buddy.syncState, state) as Promise<void>,
    emitSignal: (signal: BuddyOverlaySignalPayload) =>
      ipcRenderer.invoke(IPC.buddy.emitSignal, signal) as Promise<void>,
    setInteractive: (interactive: boolean) =>
      ipcRenderer.invoke(IPC.buddy.setInteractive, interactive) as Promise<void>,
    dragStart: () => ipcRenderer.invoke(IPC.buddy.dragStart) as Promise<void>,
    dragMove: () => ipcRenderer.invoke(IPC.buddy.dragMove) as Promise<void>,
    dragEnd: () =>
      ipcRenderer.invoke(IPC.buddy.dragEnd) as Promise<{ x: number; y: number } | null>,
    resetPosition: () => ipcRenderer.invoke(IPC.buddy.resetPosition) as Promise<void>,
    updatePrefs: (patch: BuddyOverlayPrefsPatch) =>
      ipcRenderer.invoke(IPC.buddy.updatePrefs, patch) as Promise<void>,
    focusMain: (route?: string) =>
      ipcRenderer.invoke(IPC.buddy.focusMain, route) as Promise<void>,
    onState: (listener: (state: BuddyOverlayState) => void) => {
      const handler = (_event: IpcRendererEvent, state: BuddyOverlayState) => listener(state);
      ipcRenderer.on(IPC.buddy.stateEvent, handler);
      return () => {
        ipcRenderer.off(IPC.buddy.stateEvent, handler);
      };
    },
    onSignal: (listener: (signal: BuddyOverlaySignalPayload) => void) => {
      const handler = (_event: IpcRendererEvent, signal: BuddyOverlaySignalPayload) =>
        listener(signal);
      ipcRenderer.on(IPC.buddy.signalEvent, handler);
      return () => {
        ipcRenderer.off(IPC.buddy.signalEvent, handler);
      };
    },
  },
  work: {
    onProgress: (listener: (event: WorkerProgressEvent) => void) => {
      const handler = (_event: IpcRendererEvent, progress: WorkerProgressEvent) =>
        listener(progress);
      ipcRenderer.on(IPC.work.progressEvent, handler);
      return () => {
        ipcRenderer.off(IPC.work.progressEvent, handler);
      };
    },
  },
};

contextBridge.exposeInMainWorld('opc', buddyBridge);
