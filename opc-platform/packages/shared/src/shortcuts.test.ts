import { describe, expect, it } from 'vitest';
import {
  DEFAULT_GLOBAL_SUMMON_ACCELERATOR,
  DEFAULT_SHORTCUT_DEFINITIONS,
  isReservedAppCombo,
  isValidAppShortcutCombo,
  normalizeShortcutCombo,
  resolveEffectiveBindings,
  toElectronAccelerator,
} from './shortcuts';

describe('shared shortcut registry & normalization', () => {
  it('keeps all default shortcuts valid, non-reserved, and conflict-free', () => {
    const seen = new Set<string>();
    const globalNormalized = normalizeShortcutCombo(DEFAULT_GLOBAL_SUMMON_ACCELERATOR);
    expect(globalNormalized).toBe('Alt+Shift+B');
    expect(toElectronAccelerator(DEFAULT_GLOBAL_SUMMON_ACCELERATOR)).toBe('Alt+Shift+B');
    seen.add(globalNormalized!);

    for (const def of DEFAULT_SHORTCUT_DEFINITIONS) {
      const normalized = normalizeShortcutCombo(def.defaultCombo);
      expect(normalized).toBe(def.defaultCombo);
      expect(isValidAppShortcutCombo(def.defaultCombo)).toBe(true);
      expect(isReservedAppCombo(def.defaultCombo)).toBe(false);
      expect(seen.has(def.defaultCombo)).toBe(false);
      seen.add(def.defaultCombo);
    }
  });

  it('normalizes aliases and modifier ordering consistently', () => {
    expect(normalizeShortcutCombo('shift+ctrl+n')).toBe('Mod+Shift+N');
    expect(normalizeShortcutCombo('CommandOrControl+Option+b')).toBe('Mod+Alt+B');
    expect(normalizeShortcutCombo('cmd+,')).toBe('Mod+Comma');
    expect(normalizeShortcutCombo('ctrl+/')).toBe('Mod+Slash');
    expect(normalizeShortcutCombo('mod++')).toBe('Mod+Equal');
    expect(normalizeShortcutCombo('')).toBeNull();
    expect(normalizeShortcutCombo('Mod+Shift')).toBeNull();
  });

  it('validates reserved combos and Electron global accelerators', () => {
    expect(isReservedAppCombo('Mod+C')).toBe(true);
    expect(isReservedAppCombo('Mod+Shift+V')).toBe(true);
    expect(isReservedAppCombo('Alt+F4')).toBe(true);
    expect(isValidAppShortcutCombo('Mod+C')).toBe(false);
    expect(isValidAppShortcutCombo('K')).toBe(false);
    expect(isValidAppShortcutCombo('Shift+K')).toBe(false);
    expect(isValidAppShortcutCombo('F6')).toBe(true);
    expect(isValidAppShortcutCombo('Mod+K')).toBe(true);

    expect(toElectronAccelerator('Mod+Comma')).toBe('CommandOrControl+,');
    expect(toElectronAccelerator('Mod+Shift+Space')).toBe('CommandOrControl+Shift+Space');
    expect(toElectronAccelerator('Shift+B')).toBeNull();
    expect(toElectronAccelerator('F6')).toBeNull();
    expect(toElectronAccelerator('Mod+Q')).toBeNull();
  });

  it('resolves sparse overrides including explicit disables and ignores invalid entries', () => {
    const resolved = resolveEffectiveBindings({
      searchMessages: 'Mod+P',
      toggleBuddy: '',
      zoomIn: 'Mod+C',
    });
    expect(resolved.searchMessages).toBe('Mod+P');
    expect(resolved.toggleBuddy).toBe('');
    expect(resolved.zoomIn).toBe('Mod+Equal');
    expect(resolved.goSettings).toBe('Mod+Comma');
  });
});
