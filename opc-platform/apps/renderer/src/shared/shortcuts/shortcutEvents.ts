export type ShortcutCommand =
  | 'focus-composer'
  | 'attach-files'
  | 'toggle-voice'
  | 'stop-generation'
  | 'new-schedule';

type ShortcutCommandListener = (command: ShortcutCommand) => void;

const listeners = new Set<ShortcutCommandListener>();

export function emitShortcutCommand(command: ShortcutCommand): void {
  for (const listener of listeners) {
    listener(command);
  }
}

export function subscribeShortcutCommand(listener: ShortcutCommandListener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
