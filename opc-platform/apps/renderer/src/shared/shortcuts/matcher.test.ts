import { describe, expect, it } from 'vitest';
import {
  appendShortcutHint,
  comboFromKeyboardEvent,
  findShortcutConflict,
  formatShortcutLabel,
  formatShortcutTokens,
  matchesShortcut,
} from './matcher';

describe('renderer shortcut matcher & formatter', () => {
  it('captures canonical combos via event.code even when macOS Option alters event.key', () => {
    const combo = comboFromKeyboardEvent(
      {
        key: 'ı',
        code: 'KeyB',
        ctrlKey: false,
        metaKey: false,
        altKey: true,
        shiftKey: true,
      },
      'macos',
    );
    expect(combo).toBe('Alt+Shift+B');

    const winCombo = comboFromKeyboardEvent(
      {
        key: 'k',
        code: 'KeyK',
        ctrlKey: true,
        metaKey: false,
        altKey: false,
        shiftKey: false,
      },
      'windows',
    );
    expect(winCombo).toBe('Mod+K');

    // Pure modifier key press returns null while recording
    expect(
      comboFromKeyboardEvent(
        { key: 'Shift', code: 'ShiftLeft', ctrlKey: true, metaKey: false, altKey: false, shiftKey: true },
        'windows',
      ),
    ).toBeNull();
  });

  it('matches shortcuts per platform without cross-modifier bleed', () => {
    const macEvent = {
      key: 'k',
      code: 'KeyK',
      ctrlKey: false,
      metaKey: true,
      altKey: false,
      shiftKey: false,
    };
    expect(matchesShortcut(macEvent, 'Mod+K', 'macos')).toBe(true);
    expect(matchesShortcut(macEvent, 'Mod+K', 'windows')).toBe(false);

    const winEvent = {
      key: ',',
      code: 'Comma',
      ctrlKey: true,
      metaKey: false,
      altKey: false,
      shiftKey: false,
    };
    expect(matchesShortcut(winEvent, 'Mod+Comma', 'windows')).toBe(true);
    expect(matchesShortcut(winEvent, 'Mod+Comma', 'macos')).toBe(false);
  });

  it('formats platform-specific keycaps and tooltip hints', () => {
    expect(formatShortcutTokens('Mod+Shift+N', 'macos')).toEqual(['⌘', '⇧', 'N']);
    expect(formatShortcutTokens('Mod+Shift+N', 'windows')).toEqual(['Ctrl', 'Shift', 'N']);
    expect(formatShortcutLabel('Alt+Shift+B', 'macos')).toBe('⌥ ⇧ B');
    expect(formatShortcutLabel('Alt+Shift+B', 'windows')).toBe('Alt+Shift+B');
    expect(appendShortcutHint('搜索', 'Mod+K', 'windows')).toBe('搜索 (Ctrl+K)');
    expect(appendShortcutHint('搜索', '', 'windows')).toBe('搜索');
  });

  it('detects conflicts across both in-app actions and active global summon shortcut', () => {
    const snapshot = {
      globalSummon: { enabled: true, accelerator: 'Alt+Shift+B' },
      bindings: { searchMessages: 'Mod+P' },
    };
    expect(findShortcutConflict('newChat', 'Mod+P', snapshot)).toBe('searchMessages');
    expect(findShortcutConflict('searchMessages', 'Mod+P', snapshot)).toBeNull();
    expect(findShortcutConflict('toggleBuddy', 'Alt+Shift+B', snapshot)).toBe('globalSummon');
    expect(
      findShortcutConflict('toggleBuddy', 'Alt+Shift+B', {
        ...snapshot,
        globalSummon: { enabled: false, accelerator: 'Alt+Shift+B' },
      }),
    ).toBeNull();
  });
});
