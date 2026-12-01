export const SHORTCUT_ACTION_IDS = [
  'searchMessages',
  'newChat',
  'focusComposer',
  'attachFiles',
  'toggleVoice',
  'stopGeneration',
  'goChat',
  'goSchedules',
  'goSettings',
  'goShortcuts',
  'newSchedule',
  'zoomIn',
  'zoomOut',
  'zoomReset',
  'toggleTheme',
  'toggleBuddy',
] as const;

export type ShortcutActionId = (typeof SHORTCUT_ACTION_IDS)[number];

export type ShortcutGroup = 'chat' | 'navigation' | 'view';
export type ShortcutScope = 'global' | 'chat' | 'schedules';

export interface ShortcutDefinition {
  id: ShortcutActionId;
  group: ShortcutGroup;
  scope: ShortcutScope;
  defaultCombo: string;
}

export interface GlobalSummonShortcutConfig {
  enabled: boolean;
  /** Canonical combo string (e.g. 'Alt+Shift+B') or '' when cleared. */
  accelerator: string;
}

export interface ShortcutSettings {
  globalSummon: GlobalSummonShortcutConfig;
  /** Sparse overrides: omitted => default combo; '' => explicitly disabled. */
  bindings: Partial<Record<ShortcutActionId, string>>;
}

export interface ShortcutSettingsPatch {
  globalSummon?: Partial<GlobalSummonShortcutConfig>;
  /** Set a value to `null` to restore that single action to its default binding. */
  bindings?: Partial<Record<ShortcutActionId, string | null>>;
}

export interface ShortcutSnapshot extends ShortcutSettings {
  /** Live registration status of the system-wide Electron globalShortcut. */
  globalRegistered: boolean;
  /** Human-readable conflict/failure message when enabled but OS registration failed. */
  globalError?: string;
}

export const DEFAULT_GLOBAL_SUMMON_ACCELERATOR = 'Alt+Shift+B';

export const DEFAULT_SHORTCUT_DEFINITIONS: readonly ShortcutDefinition[] = [
  // Chat & Composer
  { id: 'searchMessages', group: 'chat', scope: 'global', defaultCombo: 'Mod+K' },
  { id: 'newChat', group: 'chat', scope: 'chat', defaultCombo: 'Mod+Shift+N' },
  { id: 'focusComposer', group: 'chat', scope: 'global', defaultCombo: 'Mod+L' },
  { id: 'attachFiles', group: 'chat', scope: 'chat', defaultCombo: 'Mod+U' },
  { id: 'toggleVoice', group: 'chat', scope: 'chat', defaultCombo: 'Mod+Shift+M' },
  { id: 'stopGeneration', group: 'chat', scope: 'chat', defaultCombo: 'Mod+Period' },
  // Navigation
  { id: 'goChat', group: 'navigation', scope: 'global', defaultCombo: 'Mod+1' },
  { id: 'goSchedules', group: 'navigation', scope: 'global', defaultCombo: 'Mod+2' },
  { id: 'goSettings', group: 'navigation', scope: 'global', defaultCombo: 'Mod+Comma' },
  { id: 'goShortcuts', group: 'navigation', scope: 'global', defaultCombo: 'Mod+Slash' },
  { id: 'newSchedule', group: 'navigation', scope: 'schedules', defaultCombo: 'Mod+N' },
  // View & Buddy
  { id: 'zoomIn', group: 'view', scope: 'global', defaultCombo: 'Mod+Equal' },
  { id: 'zoomOut', group: 'view', scope: 'global', defaultCombo: 'Mod+Minus' },
  { id: 'zoomReset', group: 'view', scope: 'global', defaultCombo: 'Mod+0' },
  { id: 'toggleTheme', group: 'view', scope: 'global', defaultCombo: 'Mod+Shift+D' },
  { id: 'toggleBuddy', group: 'view', scope: 'global', defaultCombo: 'Mod+Shift+B' },
];

export const DEFAULT_SHORTCUT_BINDINGS: Record<ShortcutActionId, string> = Object.fromEntries(
  DEFAULT_SHORTCUT_DEFINITIONS.map((def) => [def.id, def.defaultCombo]),
) as Record<ShortcutActionId, string>;

export const DEFAULT_SHORTCUT_SETTINGS: ShortcutSettings = {
  globalSummon: {
    enabled: true,
    accelerator: DEFAULT_GLOBAL_SUMMON_ACCELERATOR,
  },
  bindings: {},
};

const ACTION_ID_SET: ReadonlySet<string> = new Set(SHORTCUT_ACTION_IDS);

export function isShortcutActionId(value: unknown): value is ShortcutActionId {
  return typeof value === 'string' && ACTION_ID_SET.has(value);
}

const KEY_ALIASES: Record<string, string> = {
  ',': 'Comma',
  comma: 'Comma',
  '.': 'Period',
  period: 'Period',
  '/': 'Slash',
  slash: 'Slash',
  '=': 'Equal',
  '+': 'Equal',
  plus: 'Equal',
  equal: 'Equal',
  '-': 'Minus',
  minus: 'Minus',
  '[': 'BracketLeft',
  bracketleft: 'BracketLeft',
  ']': 'BracketRight',
  bracketright: 'BracketRight',
  '\\': 'Backslash',
  backslash: 'Backslash',
  ';': 'Semicolon',
  semicolon: 'Semicolon',
  "'": 'Quote',
  quote: 'Quote',
  '`': 'Backquote',
  backquote: 'Backquote',
  ' ': 'Space',
  space: 'Space',
  tab: 'Tab',
  enter: 'Enter',
  return: 'Enter',
  up: 'Up',
  arrowup: 'Up',
  down: 'Down',
  arrowdown: 'Down',
  left: 'Left',
  arrowleft: 'Left',
  right: 'Right',
  arrowright: 'Right',
};

const VALID_MAIN_KEYS: ReadonlySet<string> = new Set([
  ...'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split(''),
  ...'0123456789'.split(''),
  ...Array.from({ length: 12 }, (_, index) => `F${index + 1}`),
  'Comma',
  'Period',
  'Slash',
  'Equal',
  'Minus',
  'BracketLeft',
  'BracketRight',
  'Backslash',
  'Semicolon',
  'Quote',
  'Backquote',
  'Space',
  'Tab',
  'Enter',
  'Up',
  'Down',
  'Left',
  'Right',
]);

const RESERVED_APP_COMBOS: ReadonlySet<string> = new Set([
  'Mod+C',
  'Mod+V',
  'Mod+X',
  'Mod+A',
  'Mod+Z',
  'Mod+Y',
  'Mod+Shift+Z',
  'Mod+Shift+V',
  'Mod+Q',
  'Mod+W',
  'Alt+F4',
]);

export interface ParsedShortcutCombo {
  mod: boolean;
  alt: boolean;
  shift: boolean;
  key: string;
}

/** Parses and normalizes a canonical shortcut string (e.g. 'ctrl+shift+n' -> 'Mod+Shift+N'). */
export function parseShortcutCombo(raw: string): ParsedShortcutCombo | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  // Support literal '+' key by splitting carefully when ending with '++' or '+'.
  const parts = trimmed.endsWith('++')
    ? [...trimmed.slice(0, -2).split('+'), '+']
    : trimmed.split('+');
  let mod = false;
  let alt = false;
  let shift = false;
  let key: string | null = null;

  for (const rawPart of parts) {
    const part = rawPart.trim();
    if (!part) return null;
    const lower = part.toLowerCase();
    if (
      lower === 'mod' ||
      lower === 'cmd' ||
      lower === 'command' ||
      lower === 'ctrl' ||
      lower === 'control' ||
      lower === 'commandorcontrol' ||
      lower === 'cmdorctrl'
    ) {
      mod = true;
      continue;
    }
    if (lower === 'alt' || lower === 'option' || lower === 'opt') {
      alt = true;
      continue;
    }
    if (lower === 'shift') {
      shift = true;
      continue;
    }
    if (key !== null) return null;
    const mapped =
      KEY_ALIASES[lower] ??
      (part.length === 1 && /[a-z0-9]/i.test(part)
        ? part.toUpperCase()
        : /^f([1-9]|1[0-2])$/i.test(part)
          ? part.toUpperCase()
          : part);
    if (!VALID_MAIN_KEYS.has(mapped)) return null;
    key = mapped;
  }

  if (!key) return null;
  return { mod, alt, shift, key };
}

export function formatCanonicalCombo(parsed: ParsedShortcutCombo): string {
  const parts: string[] = [];
  if (parsed.mod) parts.push('Mod');
  if (parsed.alt) parts.push('Alt');
  if (parsed.shift) parts.push('Shift');
  parts.push(parsed.key);
  return parts.join('+');
}

export function normalizeShortcutCombo(raw: string): string | null {
  const parsed = parseShortcutCombo(raw);
  return parsed ? formatCanonicalCombo(parsed) : null;
}

export function isReservedAppCombo(combo: string): boolean {
  const normalized = normalizeShortcutCombo(combo);
  return normalized !== null && RESERVED_APP_COMBOS.has(normalized);
}

/** In-app custom combos require Mod/Alt or a function key (F1-F12) and cannot shadow OS edit keys. */
export function isValidAppShortcutCombo(combo: string): boolean {
  const parsed = parseShortcutCombo(combo);
  if (!parsed) return false;
  const isFnKey = /^F([1-9]|1[0-2])$/.test(parsed.key);
  if (!parsed.mod && !parsed.alt && !isFnKey) return false;
  return !RESERVED_APP_COMBOS.has(formatCanonicalCombo(parsed));
}

const ELECTRON_KEY_MAP: Record<string, string> = {
  Comma: ',',
  Period: '.',
  Slash: '/',
  Equal: '=',
  Minus: '-',
  BracketLeft: '[',
  BracketRight: ']',
  Backslash: '\\',
  Semicolon: ';',
  Quote: "'",
  Backquote: '`',
  Space: 'Space',
  Tab: 'Tab',
  Enter: 'Return',
  Up: 'Up',
  Down: 'Down',
  Left: 'Left',
  Right: 'Right',
};

/**
 * Converts a canonical combo into an Electron `globalShortcut` accelerator.
 * Requires at least Mod or Alt (or a modified F-key) so global hooks never steal normal typing.
 */
export function toElectronAccelerator(combo: string): string | null {
  const parsed = parseShortcutCombo(combo);
  if (!parsed) return null;
  if (!parsed.mod && !parsed.alt) return null;
  const canonical = formatCanonicalCombo(parsed);
  if (RESERVED_APP_COMBOS.has(canonical)) return null;
  const parts: string[] = [];
  if (parsed.mod) parts.push('CommandOrControl');
  if (parsed.alt) parts.push('Alt');
  if (parsed.shift) parts.push('Shift');
  parts.push(ELECTRON_KEY_MAP[parsed.key] ?? parsed.key);
  return parts.join('+');
}

export function resolveEffectiveBindings(
  overrides: Partial<Record<ShortcutActionId, string>> | undefined,
): Record<ShortcutActionId, string> {
  const resolved = { ...DEFAULT_SHORTCUT_BINDINGS };
  if (!overrides) return resolved;
  for (const id of SHORTCUT_ACTION_IDS) {
    const raw = overrides[id];
    if (raw === undefined) continue;
    if (raw === '') {
      resolved[id] = '';
      continue;
    }
    const normalized = normalizeShortcutCombo(raw);
    if (normalized && isValidAppShortcutCombo(normalized)) {
      resolved[id] = normalized;
    }
  }
  return resolved;
}
