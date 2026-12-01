import {
  DEFAULT_SHORTCUT_DEFINITIONS,
  formatCanonicalCombo,
  normalizeShortcutCombo,
  parseShortcutCombo,
  resolveEffectiveBindings,
  type ShortcutActionId,
  type ShortcutSnapshot,
} from '@opc/shared/shortcuts';
import { getPlatform, isMacLike, type Platform } from '@/shared/lib/platform';

const MODIFIER_CODES = new Set([
  'ShiftLeft',
  'ShiftRight',
  'ControlLeft',
  'ControlRight',
  'AltLeft',
  'AltRight',
  'MetaLeft',
  'MetaRight',
]);

const MODIFIER_KEYS = new Set(['Shift', 'Control', 'Alt', 'Meta', 'OS']);

const CODE_TO_KEY: Record<string, string> = {
  Comma: 'Comma',
  Period: 'Period',
  Slash: 'Slash',
  Equal: 'Equal',
  Minus: 'Minus',
  BracketLeft: 'BracketLeft',
  BracketRight: 'BracketRight',
  Backslash: 'Backslash',
  Semicolon: 'Semicolon',
  Quote: 'Quote',
  Backquote: 'Backquote',
  Space: 'Space',
  Tab: 'Tab',
  Enter: 'Enter',
  NumpadAdd: 'Equal',
  NumpadSubtract: 'Minus',
  NumpadEnter: 'Enter',
  ArrowUp: 'Up',
  ArrowDown: 'Down',
  ArrowLeft: 'Left',
  ArrowRight: 'Right',
};

const DISPLAY_KEY_MAP: Record<string, { mac: string; other: string }> = {
  Comma: { mac: ',', other: ',' },
  Period: { mac: '.', other: '.' },
  Slash: { mac: '/', other: '/' },
  Equal: { mac: '+', other: '+' },
  Minus: { mac: '-', other: '-' },
  BracketLeft: { mac: '[', other: '[' },
  BracketRight: { mac: ']', other: ']' },
  Backslash: { mac: '\\', other: '\\' },
  Semicolon: { mac: ';', other: ';' },
  Quote: { mac: "'", other: "'" },
  Backquote: { mac: '`', other: '`' },
  Space: { mac: 'Space', other: 'Space' },
  Tab: { mac: '⇥', other: 'Tab' },
  Enter: { mac: '↵', other: 'Enter' },
  Up: { mac: '↑', other: '↑' },
  Down: { mac: '↓', other: '↓' },
  Left: { mac: '←', other: '←' },
  Right: { mac: '→', other: '→' },
};

export interface KeyEventLike {
  key: string;
  code?: string;
  ctrlKey: boolean;
  metaKey: boolean;
  altKey: boolean;
  shiftKey: boolean;
  isComposing?: boolean;
  keyCode?: number;
}

export function eventCodeToCanonicalKey(code: string | undefined, key: string): string | null {
  if (code) {
    if (MODIFIER_CODES.has(code)) return null;
    if (/^Key[A-Z]$/.test(code)) return code.slice(3);
    if (/^Digit[0-9]$/.test(code)) return code.slice(5);
    if (/^Numpad[0-9]$/.test(code)) return code.slice(6);
    if (/^F([1-9]|1[0-2])$/.test(code)) return code;
    if (CODE_TO_KEY[code]) return CODE_TO_KEY[code]!;
  }
  if (MODIFIER_KEYS.has(key)) return null;
  if (key.length === 1 && /[a-z0-9]/i.test(key)) return key.toUpperCase();
  if (/^F([1-9]|1[0-2])$/i.test(key)) return key.toUpperCase();
  const normalized = normalizeShortcutCombo(key);
  return normalized;
}

/** Extracts a canonical shortcut combo (e.g. 'Mod+Shift+B') from a keyboard event. */
export function comboFromKeyboardEvent(
  event: KeyEventLike,
  platform: Platform = getPlatform(),
): string | null {
  const mainKey = eventCodeToCanonicalKey(event.code, event.key);
  if (!mainKey) return null;
  const mac = isMacLike(platform);
  const mod = mac ? event.metaKey : event.ctrlKey;
  // On macOS, treat Ctrl as unsupported modifier for cross-platform canonicalization unless Meta is used;
  // allow Ctrl fallback on non-mac only (mod already covers ctrlKey on Windows/Linux).
  if (mac && event.ctrlKey && !event.metaKey) return null;
  if (!mac && event.metaKey && !event.ctrlKey) return null;
  return formatCanonicalCombo({
    mod,
    alt: event.altKey,
    shift: event.shiftKey,
    key: mainKey,
  });
}

/** Live modifier tokens while the user holds modifier keys during recording. */
export function modifierTokensFromEvent(
  event: KeyEventLike,
  platform: Platform = getPlatform(),
): string[] {
  const mac = isMacLike(platform);
  const tokens: string[] = [];
  if (mac ? event.metaKey : event.ctrlKey) tokens.push(mac ? '⌘' : 'Ctrl');
  if (event.altKey) tokens.push(mac ? '⌥' : 'Alt');
  if (event.shiftKey) tokens.push(mac ? '⇧' : 'Shift');
  return tokens;
}

export function matchesShortcut(
  event: KeyEventLike,
  combo: string,
  platform: Platform = getPlatform(),
): boolean {
  if (!combo) return false;
  const parsed = parseShortcutCombo(combo);
  if (!parsed) return false;
  const mac = isMacLike(platform);
  const eventMod = mac ? event.metaKey : event.ctrlKey;
  const unusedMod = mac ? event.ctrlKey : event.metaKey;
  if (unusedMod) return false;
  if (eventMod !== parsed.mod || event.altKey !== parsed.alt || event.shiftKey !== parsed.shift) {
    return false;
  }
  const actualKey = eventCodeToCanonicalKey(event.code, event.key);
  return actualKey === parsed.key;
}

export function formatShortcutTokens(
  combo: string,
  platform: Platform = getPlatform(),
): string[] {
  const parsed = parseShortcutCombo(combo);
  if (!parsed) return [];
  const mac = isMacLike(platform);
  const tokens: string[] = [];
  if (parsed.mod) tokens.push(mac ? '⌘' : 'Ctrl');
  if (parsed.alt) tokens.push(mac ? '⌥' : 'Alt');
  if (parsed.shift) tokens.push(mac ? '⇧' : 'Shift');
  const mapped = DISPLAY_KEY_MAP[parsed.key];
  tokens.push(mapped ? (mac ? mapped.mac : mapped.other) : parsed.key);
  return tokens;
}

export function formatShortcutLabel(
  combo: string,
  platform: Platform = getPlatform(),
): string {
  const tokens = formatShortcutTokens(combo, platform);
  if (tokens.length === 0) return '';
  return isMacLike(platform) ? tokens.join(' ') : tokens.join('+');
}

export function appendShortcutHint(
  label: string,
  combo: string | undefined,
  platform: Platform = getPlatform(),
): string {
  if (!combo) return label;
  const formatted = formatShortcutLabel(combo, platform);
  return formatted ? `${label} (${formatted})` : label;
}

export function isEditableElement(target: EventTarget | null): boolean {
  if (!target || typeof HTMLElement === 'undefined' || !(target instanceof HTMLElement)) {
    return false;
  }
  const tag = target.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
  return target.isContentEditable || Boolean(target.closest('[contenteditable="true"]'));
}

export type ShortcutConflictTarget = 'globalSummon' | ShortcutActionId;

/** Returns the conflicting shortcut ID if `candidateCombo` is already assigned elsewhere. */
export function findShortcutConflict(
  editingTarget: ShortcutConflictTarget,
  candidateCombo: string,
  snapshot: Pick<ShortcutSnapshot, 'globalSummon' | 'bindings'>,
): ShortcutConflictTarget | null {
  const normalized = normalizeShortcutCombo(candidateCombo);
  if (!normalized) return null;

  if (
    editingTarget !== 'globalSummon' &&
    snapshot.globalSummon.enabled &&
    normalizeShortcutCombo(snapshot.globalSummon.accelerator) === normalized
  ) {
    return 'globalSummon';
  }

  const effective = resolveEffectiveBindings(snapshot.bindings);
  for (const def of DEFAULT_SHORTCUT_DEFINITIONS) {
    if (def.id === editingTarget) continue;
    if (effective[def.id] && effective[def.id] === normalized) {
      return def.id;
    }
  }
  return null;
}
