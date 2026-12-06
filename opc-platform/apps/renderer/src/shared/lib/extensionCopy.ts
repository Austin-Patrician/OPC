/**
 * Extension ids contain dots, which i18next reads as nesting — map them to the
 * flat keys the locale files use. Shared by 技能与工具 and the employee stack
 * editor so both name the same extension the same way.
 */
export const EXTENSION_KEY: Record<string, string> = {
  'opc.work': 'work',
  'coding-tools': 'coding',
  'opc.sandbox': 'sandbox',
  'opc.image': 'image',
  'opc.video': 'video',
  'opc.speech': 'speech',
  'opc.decision': 'decision',
  'opc.ocr': 'ocr',
  'opc.memory': 'memory',
  'opc.decompose': 'decompose',
  'opc.skills': 'skills',
  'opc.skill-authoring': 'skillAuthoring',
  'opc.skill-installer': 'skillInstaller',
  'opc.comm': 'comm',
  'opc.browser': 'browser',
  'opc.desktop': 'desktop',
  'opc.douyin': 'douyin',
  'opc.assistant-tools': 'assistantTools',
  'opc.recall': 'recall',
  'opc.trace': 'trace',
  'opc.escalate': 'escalate',
  'opc.handback': 'handback',
  'opc.investigate': 'investigate',
};

/** Translation key for an extension's title, or `null` when it is unregistered. */
export function extensionTitleKey(name: string): string | null {
  const key = EXTENSION_KEY[name];
  return key ? `capabilities.extensions.${key}.title` : null;
}

/** Translation key for an extension's description, or `null` when it is unregistered. */
export function extensionDescriptionKey(name: string): string | null {
  const key = EXTENSION_KEY[name];
  return key ? `capabilities.extensions.${key}.description` : null;
}

/**
 * Extensions loaded from `~/.pi/agent/extensions` are registered as `pi.<slug>`
 * so they cannot collide with ours. The prefix is an implementation detail; the
 * slug is what the user recognises from the folder they installed.
 */
export const isExternalExtension = (name: string) => name.startsWith('pi.');

/** Title for an extension with no translation key: the slug, without `pi.`. */
export function extensionFallbackTitle(name: string): string {
  return isExternalExtension(name) ? name.slice('pi.'.length) : name;
}
