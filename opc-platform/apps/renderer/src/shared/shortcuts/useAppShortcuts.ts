import { useEffect, useRef } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { getPlatform } from '@/shared/lib/platform';
import { useUiPrefs } from '@/shared/prefs/useUiPrefs';
import { DEFAULT_FONT_SCALE, FONT_SCALES } from '@/shared/theme/presets';
import type { FontScaleId } from '@/shared/theme/types';
import { isEditableElement, matchesShortcut } from './matcher';
import { emitShortcutCommand } from './shortcutEvents';
import { useEffectiveShortcuts, useShortcuts } from './useShortcuts';

interface UseAppShortcutsOptions {
  isChat: boolean;
  welcomeVisible: boolean;
  searchOpen: boolean;
  newChatOpen: boolean;
  disabled?: boolean;
  resolvedTheme: 'light' | 'dark';
  onToggleSearch: () => void;
  onOpenNewChat: () => void;
}

const SCALE_IDS: readonly FontScaleId[] = FONT_SCALES.map((entry) => entry.id as FontScaleId);

/**
 * Unified application-level keyboard shortcut dispatcher mounted in AppShell.
 * Respects IME composition, onboarding overlay, active key-recording mode,
 * and modal layering.
 */
export function useAppShortcuts({
  isChat,
  welcomeVisible,
  searchOpen,
  newChatOpen,
  disabled = false,
  resolvedTheme,
  onToggleSearch,
  onOpenNewChat,
}: UseAppShortcutsOptions): void {
  const location = useLocation();
  const navigate = useNavigate();
  const recording = useShortcuts((state) => state.recording);
  const bindings = useEffectiveShortcuts();

  const stateRef = useRef({
    isChat,
    pathname: location.pathname,
    search: location.search,
    welcomeVisible,
    searchOpen,
    newChatOpen,
    resolvedTheme,
    disabled,
    recording,
    bindings,
    onToggleSearch,
    onOpenNewChat,
    navigate,
  });
  stateRef.current = {
    isChat,
    pathname: location.pathname,
    search: location.search,
    welcomeVisible,
    searchOpen,
    newChatOpen,
    resolvedTheme,
    disabled,
    recording,
    bindings,
    onToggleSearch,
    onOpenNewChat,
    navigate,
  };

  useEffect(() => {
    const onSummoned = window.opc?.shortcuts?.onSummoned;
    if (!onSummoned) return undefined;
    return onSummoned(() => {
      const current = stateRef.current;
      if (!current.isChat) {
        current.navigate('/chat');
      }
      window.requestAnimationFrame(() => emitShortcutCommand('focus-composer'));
    });
  }, []);

  useEffect(() => {
    const platform = getPlatform();
    const focusComposerSoon = () => {
      const current = stateRef.current;
      if (!current.isChat) current.navigate('/chat');
      window.requestAnimationFrame(() => emitShortcutCommand('focus-composer'));
    };

    const stepFontScale = (delta: -1 | 1) => {
      const prefs = useUiPrefs.getState();
      const index = SCALE_IDS.indexOf(prefs.fontScale);
      const safeIndex = index === -1 ? SCALE_IDS.indexOf(DEFAULT_FONT_SCALE) : index;
      const next = SCALE_IDS[Math.min(SCALE_IDS.length - 1, Math.max(0, safeIndex + delta))];
      if (next && next !== prefs.fontScale) prefs.setFontScale(next);
    };

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing || event.keyCode === 229) return;
      const current = stateRef.current;
      if (current.disabled || current.recording) return;

      const { bindings: map } = current;
      const isSchedules = current.pathname.startsWith('/schedules');
      const isSettings = current.pathname.startsWith('/settings');
      const isShortcutsPage =
        isSettings && new URLSearchParams(current.search).get('page') === 'shortcuts';

      // Allow search toggle even while ChatSearchModal is open.
      if (
        matchesShortcut(event, map.searchMessages, platform) ||
        (current.isChat &&
          !current.newChatOpen &&
          matchesShortcut(event, 'Mod+F', platform))
      ) {
        if (current.newChatOpen) return;
        event.preventDefault();
        current.onToggleSearch();
        return;
      }

      // While another blocking modal is open, yield to that modal's own keys.
      if (current.searchOpen || current.newChatOpen) return;

      // Single-key convenience focus ('/') when outside editable fields.
      if (
        event.key === '/' &&
        !event.ctrlKey &&
        !event.metaKey &&
        !event.altKey &&
        !event.shiftKey &&
        !isEditableElement(event.target)
      ) {
        event.preventDefault();
        focusComposerSoon();
        return;
      }

      if (matchesShortcut(event, map.newChat, platform)) {
        if (!current.isChat || current.welcomeVisible) return;
        event.preventDefault();
        current.onOpenNewChat();
        return;
      }

      if (matchesShortcut(event, map.focusComposer, platform)) {
        event.preventDefault();
        focusComposerSoon();
        return;
      }

      if (matchesShortcut(event, map.attachFiles, platform)) {
        if (!current.isChat) return;
        event.preventDefault();
        emitShortcutCommand('attach-files');
        return;
      }

      if (matchesShortcut(event, map.toggleVoice, platform)) {
        if (!current.isChat) return;
        event.preventDefault();
        emitShortcutCommand('toggle-voice');
        return;
      }

      if (matchesShortcut(event, map.stopGeneration, platform)) {
        if (!current.isChat) return;
        event.preventDefault();
        emitShortcutCommand('stop-generation');
        return;
      }

      if (matchesShortcut(event, map.goChat, platform)) {
        event.preventDefault();
        if (current.isChat) emitShortcutCommand('focus-composer');
        else current.navigate('/chat');
        return;
      }

      if (matchesShortcut(event, map.goSchedules, platform)) {
        event.preventDefault();
        current.navigate('/schedules');
        return;
      }

      if (matchesShortcut(event, map.goSettings, platform)) {
        event.preventDefault();
        current.navigate(isSettings ? '/chat' : '/settings');
        return;
      }

      if (matchesShortcut(event, map.goShortcuts, platform)) {
        event.preventDefault();
        current.navigate(isShortcutsPage ? '/chat' : '/settings?page=shortcuts');
        return;
      }

      if (matchesShortcut(event, map.newSchedule, platform)) {
        if (!isSchedules) return;
        event.preventDefault();
        emitShortcutCommand('new-schedule');
        return;
      }

      if (matchesShortcut(event, map.zoomIn, platform)) {
        event.preventDefault();
        stepFontScale(1);
        return;
      }

      if (matchesShortcut(event, map.zoomOut, platform)) {
        event.preventDefault();
        stepFontScale(-1);
        return;
      }

      if (matchesShortcut(event, map.zoomReset, platform)) {
        event.preventDefault();
        useUiPrefs.getState().setFontScale(DEFAULT_FONT_SCALE);
        return;
      }

      if (matchesShortcut(event, map.toggleTheme, platform)) {
        event.preventDefault();
        useUiPrefs.getState().setThemeMode(current.resolvedTheme === 'dark' ? 'light' : 'dark');
        return;
      }

      if (matchesShortcut(event, map.toggleBuddy, platform)) {
        event.preventDefault();
        const prefs = useUiPrefs.getState();
        prefs.updateBuddyCompanion({ enabled: !prefs.buddyCompanion.enabled });
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);
}
