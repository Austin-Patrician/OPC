export type RemoteCapabilityTier = 'standard';

/**
 * Methods exposed to every paired Android device.
 *
 * Security invariant: desktop-local / secret-exposing methods such as
 * `models:getKey`, `app:openLocalPath`, `app:revealLocalPath`, `window:*`,
 * `buddy:*`, `runtime:chooseBinary`, `shellExecution:set`, and direct browser
 * CDP takeover are NEVER listed here.
 */
export const REMOTE_STANDARD_METHODS = [
  'app.getInfo',
  'app.getMobileRelease',
  'app.prepareMobileUpdate',
  'company.get',
  'chat.getSnapshot',
  'chat.loadOlderMessages',
  'chat.searchMessages',
  'chat.sendMessage',
  'chat.toggleReaction',
  'chat.markRead',
  'chat.ensureAssistant',
  'chat.interrupt',
  'chat.getContextStats',
  'chat.compactContext',
  'chat.resetContext',
  'threads.start',
  'threads.list',
  'threads.markRead',
  'threads.decide',
  'threads.answer',
  'threads.close',
  'work.listTasks',
  'work.subtasks',
  'work.trace',
  'work.abortThread',
  'router.listSchedules',
  'router.listScheduleOccurrences',
  'router.createSchedule',
  'router.updateSchedule',
  'router.cancelSchedule',
  'chatMedia.register',
  'chatMedia.read',
  'docPreview.openSession',
  'docPreview.closeSession',
  'docPreview.readSpreadsheetPage',
  'docPreview.readAsset',
  'artifacts.read',
  'artifacts.delete',
  'artifacts.deleteBatch',
  'attachments.upload',
  'auth.refreshHttpToken',
  'speech.transcribe',
  'speech.startStream',
  'speech.pushAudio',
  'speech.stopStream',
  'speech.cancelStream',
  'speech.synthesize',
] as const;

export type RemoteStandardMethod = (typeof REMOTE_STANDARD_METHODS)[number];
export type RemoteMethod = RemoteStandardMethod;

const STANDARD_SET: ReadonlySet<string> = new Set(REMOTE_STANDARD_METHODS);

export function isRemoteMethod(method: string): method is RemoteMethod {
  return STANDARD_SET.has(method);
}

export function isMethodAllowedForTier(
  method: string,
  _tier?: RemoteCapabilityTier,
): method is RemoteMethod {
  return STANDARD_SET.has(method);
}

export function isCapabilityTier(value: unknown): value is RemoteCapabilityTier {
  return value === 'standard';
}

/** Normalizes any legacy stored tier value (e.g. removed `browser_takeover`) into `'standard'`. */
export function normalizeCapabilityTier(_value?: unknown): RemoteCapabilityTier {
  return 'standard';
}
