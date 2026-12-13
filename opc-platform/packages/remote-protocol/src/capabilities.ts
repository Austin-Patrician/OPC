export type RemoteCapabilityTier = 'standard' | 'browser_takeover';

/**
 * Methods exposed to every paired Android device.
 *
 * Security invariant: desktop-local / secret-exposing methods such as
 * `models:getKey`, `app:openLocalPath`, `app:revealLocalPath`, `window:*`,
 * `buddy:*`, `runtime:chooseBinary`, and `shellExecution:set` are NEVER listed here.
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

/**
 * Elevated methods for interactive remote Chrome CDP screencast + touch takeover.
 * Only permitted when the desktop owner explicitly grants `browser_takeover` tier to a device.
 */
export const REMOTE_BROWSER_TAKEOVER_METHODS = [
  'browser.status',
  'remoteBrowser.listTargets',
  'remoteBrowser.startStream',
  'remoteBrowser.stopStream',
  'remoteBrowser.inputEvent',
  'remoteBrowser.navigate',
] as const;

export type RemoteStandardMethod = (typeof REMOTE_STANDARD_METHODS)[number];
export type RemoteBrowserTakeoverMethod = (typeof REMOTE_BROWSER_TAKEOVER_METHODS)[number];
export type RemoteMethod = RemoteStandardMethod | RemoteBrowserTakeoverMethod;

const STANDARD_SET: ReadonlySet<string> = new Set(REMOTE_STANDARD_METHODS);
const TAKEOVER_SET: ReadonlySet<string> = new Set(REMOTE_BROWSER_TAKEOVER_METHODS);

export function isRemoteMethod(method: string): method is RemoteMethod {
  return STANDARD_SET.has(method) || TAKEOVER_SET.has(method);
}

export function isMethodAllowedForTier(
  method: string,
  tier: RemoteCapabilityTier,
): method is RemoteMethod {
  if (STANDARD_SET.has(method)) return true;
  if (tier === 'browser_takeover' && TAKEOVER_SET.has(method)) return true;
  return false;
}

export function isCapabilityTier(value: unknown): value is RemoteCapabilityTier {
  return value === 'standard' || value === 'browser_takeover';
}
