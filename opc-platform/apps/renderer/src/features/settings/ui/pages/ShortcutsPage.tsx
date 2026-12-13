import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Keyboard, RotateCcw, Search, X } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import {
  DEFAULT_GLOBAL_SUMMON_ACCELERATOR,
  DEFAULT_SHORTCUT_BINDINGS,
  DEFAULT_SHORTCUT_DEFINITIONS,
  isReservedAppCombo,
  isValidAppShortcutCombo,
  resolveEffectiveBindings,
  toElectronAccelerator,
  type ShortcutActionId,
  type ShortcutGroup,
} from '@opc/shared/shortcuts';
import { cn } from '@/shared/lib/cn';
import { getPlatform, isMacLike } from '@/shared/lib/platform';
import {
  comboFromKeyboardEvent,
  findShortcutConflict,
  formatShortcutLabel,
  formatShortcutTokens,
  modifierTokensFromEvent,
  type ShortcutConflictTarget,
} from '@/shared/shortcuts/matcher';
import { useShortcuts } from '@/shared/shortcuts/useShortcuts';
import { buttonClass, Note, PageHeader, Row, Section, StatusBadge, Toggle } from '../kit';

const GROUPS: readonly ShortcutGroup[] = ['chat', 'navigation', 'view'];

interface BuiltinGesture {
  id: 'send' | 'newline' | 'history' | 'voiceSend' | 'escape';
  tokens: (mac: boolean) => string[];
}

const BUILTIN_GESTURES: readonly BuiltinGesture[] = [
  { id: 'send', tokens: (mac) => [mac ? '↵' : 'Enter'] },
  { id: 'newline', tokens: (mac) => [mac ? '⇧' : 'Shift', mac ? '↵' : 'Enter'] },
  { id: 'history', tokens: () => ['↑', '↓'] },
  { id: 'voiceSend', tokens: (mac) => [mac ? '↵' : 'Enter'] },
  { id: 'escape', tokens: () => ['Esc'] },
];

function Keycaps({ tokens, muted = false }: { tokens: readonly string[]; muted?: boolean }) {
  return (
    <span className="inline-flex items-center gap-1">
      {tokens.map((token, index) => (
        <kbd
          key={`${token}-${index}`}
          className={cn(
            'inline-flex h-[22px] min-w-[22px] items-center justify-center rounded-md border px-1.5 font-sans text-[11px] font-medium leading-none tabular-nums',
            muted
              ? 'border-line bg-surface-muted/60 text-ink-tertiary'
              : 'border-line-strong/80 bg-surface text-ink shadow-[0_1px_0_var(--border)]',
          )}
        >
          {token}
        </kbd>
      ))}
    </span>
  );
}

/**
 * Standalone Settings › 快捷键 module:
 * - System-wide global summon hotkey (Electron globalShortcut) with live status & toggle
 * - Interactive key recorder for all customizable in-app shortcuts with conflict checks
 * - Read-only reference for built-in composer gestures
 */
export function ShortcutsPage() {
  const { t } = useTranslation();
  const platform = useMemo(() => getPlatform(), []);
  const mac = isMacLike(platform);

  const snapshot = useShortcuts((state) => state.snapshot);
  const loaded = useShortcuts((state) => state.loaded);
  const load = useShortcuts((state) => state.load);
  const update = useShortcuts((state) => state.update);
  const reset = useShortcuts((state) => state.reset);
  const setRecording = useShortcuts((state) => state.setRecording);

  const [query, setQuery] = useState('');
  const [editingTarget, setEditingTarget] = useState<ShortcutConflictTarget | null>(null);
  const [liveModifiers, setLiveModifiers] = useState<string[]>([]);
  const [rowError, setRowError] = useState<{ target: ShortcutConflictTarget; message: string } | null>(
    null,
  );
  const [saving, setSaving] = useState(false);

  const effectiveBindings = useMemo(
    () => resolveEffectiveBindings(snapshot.bindings),
    [snapshot.bindings],
  );

  useEffect(() => {
    if (!loaded) void load();
  }, [loaded, load]);

  const stopRecording = useCallback(() => {
    setEditingTarget(null);
    setLiveModifiers([]);
    setRecording(false);
  }, [setRecording]);

  useEffect(() => {
    return () => {
      setRecording(false);
    };
  }, [setRecording]);

  const startRecording = (target: ShortcutConflictTarget) => {
    setRowError(null);
    setLiveModifiers([]);
    setEditingTarget(target);
    setRecording(true);
  };

  const labelForTarget = useCallback(
    (target: ShortcutConflictTarget): string =>
      target === 'globalSummon'
        ? t('shortcuts.global.summonLabel')
        : t(`shortcuts.actions.${target}.label`),
    [t],
  );

  const commitCombo = useCallback(
    async (target: ShortcutConflictTarget, combo: string) => {
      if (target === 'globalSummon') {
        if (!toElectronAccelerator(combo)) {
          setRowError({ target, message: t('shortcuts.errors.globalNeedsModifier') });
          return;
        }
      } else {
        if (isReservedAppCombo(combo)) {
          setRowError({ target, message: t('shortcuts.errors.reserved') });
          return;
        }
        if (!isValidAppShortcutCombo(combo)) {
          setRowError({ target, message: t('shortcuts.errors.appNeedsModifier') });
          return;
        }
      }

      const conflict = findShortcutConflict(target, combo, snapshot);
      if (conflict) {
        setRowError({
          target,
          message: t('shortcuts.errors.conflict', { name: labelForTarget(conflict) }),
        });
        return;
      }

      setSaving(true);
      setRowError(null);
      try {
        if (target === 'globalSummon') {
          await update({ globalSummon: { accelerator: combo, enabled: true } });
        } else {
          await update({ bindings: { [target]: combo } });
        }
        stopRecording();
      } catch (error) {
        setRowError({
          target,
          message: error instanceof Error ? error.message : String(error),
        });
      } finally {
        setSaving(false);
      }
    },
    [labelForTarget, snapshot, stopRecording, t, update],
  );

  const editingTargetRef = useRef(editingTarget);
  editingTargetRef.current = editingTarget;
  const commitComboRef = useRef(commitCombo);
  commitComboRef.current = commitCombo;

  useEffect(() => {
    if (!editingTarget) return undefined;

    const onKeyDown = (event: KeyboardEvent) => {
      event.preventDefault();
      event.stopPropagation();
      if (event.isComposing || event.keyCode === 229) return;
      const target = editingTargetRef.current;
      if (!target) return;

      if (event.key === 'Escape') {
        setRowError(null);
        stopRecording();
        return;
      }

      if (
        (event.key === 'Backspace' || event.key === 'Delete') &&
        !event.ctrlKey &&
        !event.metaKey &&
        !event.altKey &&
        !event.shiftKey
      ) {
        setRowError(null);
        setSaving(true);
        const promise =
          target === 'globalSummon'
            ? update({ globalSummon: { enabled: false, accelerator: '' } })
            : update({ bindings: { [target]: '' } });
        void promise
          .then(() => stopRecording())
          .catch((error: unknown) =>
            setRowError({
              target,
              message: error instanceof Error ? error.message : String(error),
            }),
          )
          .finally(() => setSaving(false));
        return;
      }

      const combo = comboFromKeyboardEvent(event, platform);
      if (!combo) {
        setLiveModifiers(modifierTokensFromEvent(event, platform));
        return;
      }
      void commitComboRef.current(target, combo);
    };

    const onKeyUp = (event: KeyboardEvent) => {
      setLiveModifiers(modifierTokensFromEvent(event, platform));
    };

    window.addEventListener('keydown', onKeyDown, true);
    window.addEventListener('keyup', onKeyUp, true);
    return () => {
      window.removeEventListener('keydown', onKeyDown, true);
      window.removeEventListener('keyup', onKeyUp, true);
    };
  }, [editingTarget, platform, stopRecording, update]);

  const hasCustomizations = useMemo(() => {
    if (
      !snapshot.globalSummon.enabled ||
      snapshot.globalSummon.accelerator !== DEFAULT_GLOBAL_SUMMON_ACCELERATOR
    ) {
      return true;
    }
    return Object.keys(snapshot.bindings).length > 0;
  }, [snapshot]);

  const normalizedQuery = query.trim().toLowerCase();

  const matchesSearch = (texts: string[]) => {
    if (!normalizedQuery) return true;
    return texts.some((value) => value.toLowerCase().includes(normalizedQuery));
  };

  const showGlobalSection = matchesSearch([
    t('shortcuts.global.title'),
    t('shortcuts.global.summonLabel'),
    t('shortcuts.global.summonHint'),
    formatShortcutLabel(snapshot.globalSummon.accelerator, platform),
  ]);

  const filteredGroups = GROUPS.map((group) => ({
    group,
    items: DEFAULT_SHORTCUT_DEFINITIONS.filter((def) => {
      if (def.group !== group) return false;
      const combo = effectiveBindings[def.id];
      return matchesSearch([
        t(`shortcuts.actions.${def.id}.label`),
        t(`shortcuts.actions.${def.id}.desc`),
        formatShortcutLabel(combo, platform),
      ]);
    }),
  })).filter((entry) => entry.items.length > 0);

  const filteredBuiltins = BUILTIN_GESTURES.filter((gesture) =>
    matchesSearch([
      t(`shortcuts.builtin.${gesture.id}.label`),
      t(`shortcuts.builtin.${gesture.id}.desc`),
      gesture.tokens(mac).join(' '),
    ]),
  );

  const globalStatus = (() => {
    if (!snapshot.globalSummon.enabled || !snapshot.globalSummon.accelerator) {
      return { tone: 'gray' as const, label: t('shortcuts.global.statusOff') };
    }
    if (snapshot.globalRegistered) {
      return { tone: 'green' as const, label: t('shortcuts.global.statusActive') };
    }
    return { tone: 'red' as const, label: t('shortcuts.global.statusConflict') };
  })();

  const handleToggleGlobal = async (checked: boolean) => {
    setRowError(null);
    setSaving(true);
    try {
      const accelerator =
        checked && !snapshot.globalSummon.accelerator
          ? DEFAULT_GLOBAL_SUMMON_ACCELERATOR
          : snapshot.globalSummon.accelerator;
      await update({ globalSummon: { enabled: checked, accelerator } });
    } catch (error) {
      setRowError({
        target: 'globalSummon',
        message: error instanceof Error ? error.message : String(error),
      });
    } finally {
      setSaving(false);
    }
  };

  const handleResetAction = async (id: ShortcutActionId) => {
    setRowError(null);
    setSaving(true);
    try {
      await update({ bindings: { [id]: null } });
    } finally {
      setSaving(false);
    }
  };

  const handleClearAction = async (id: ShortcutActionId) => {
    setRowError(null);
    setSaving(true);
    try {
      await update({ bindings: { [id]: '' } });
    } finally {
      setSaving(false);
    }
  };

  const handleResetAll = async () => {
    stopRecording();
    setRowError(null);
    setSaving(true);
    try {
      await reset();
    } finally {
      setSaving(false);
    }
  };

  const renderRecorder = (
    target: ShortcutConflictTarget,
    combo: string,
    options: { isModified: boolean; onReset: () => void; onClear?: () => void },
  ) => {
    const isRecordingThis = editingTarget === target;
    const tokens = formatShortcutTokens(combo, platform);

    return (
      <div className="flex items-center gap-1.5">
        <button
          type="button"
          disabled={saving}
          onClick={() => (isRecordingThis ? stopRecording() : startRecording(target))}
          aria-pressed={isRecordingThis}
          title={
            isRecordingThis
              ? t('shortcuts.recorder.cancelHint')
              : t('shortcuts.recorder.clickToRecord')
          }
          className={cn(
            'inline-flex h-[30px] min-w-[8.5rem] cursor-pointer items-center justify-center gap-1.5 rounded-lg border px-2.5 text-xs transition-all',
            isRecordingThis
              ? 'border-accent bg-accent-soft/60 text-accent-ink ring-2 ring-accent/25'
              : combo
                ? 'border-line bg-surface-muted/45 text-ink hover:border-line-strong hover:bg-surface'
                : 'border-dashed border-line-strong bg-surface text-ink-quaternary hover:border-accent/50 hover:text-ink-secondary',
          )}
        >
          {isRecordingThis ? (
            liveModifiers.length > 0 ? (
              <span className="inline-flex items-center gap-1">
                <Keycaps tokens={liveModifiers} />
                <span className="text-accent-ink">+ …</span>
              </span>
            ) : (
              <span className="animate-pulse font-medium">{t('shortcuts.recorder.listening')}</span>
            )
          ) : tokens.length > 0 ? (
            <Keycaps tokens={tokens} />
          ) : (
            <span>{t('shortcuts.recorder.unassigned')}</span>
          )}
        </button>

        {!isRecordingThis && combo && options.onClear ? (
          <button
            type="button"
            disabled={saving}
            onClick={options.onClear}
            title={t('shortcuts.clearAction')}
            aria-label={t('shortcuts.clearAction')}
            className="inline-flex size-[30px] cursor-pointer items-center justify-center rounded-md text-ink-quaternary transition-colors hover:bg-surface-hover hover:text-ink disabled:opacity-45"
          >
            <X className="size-3.5" />
          </button>
        ) : null}

        {!isRecordingThis && options.isModified ? (
          <button
            type="button"
            disabled={saving}
            onClick={options.onReset}
            title={t('shortcuts.resetSingle')}
            aria-label={t('shortcuts.resetSingle')}
            className="inline-flex size-[30px] cursor-pointer items-center justify-center rounded-md text-ink-tertiary transition-colors hover:bg-surface-hover hover:text-ink disabled:opacity-45"
          >
            <RotateCcw className="size-3.5" />
          </button>
        ) : null}
      </div>
    );
  };

  const hasAnyMatches =
    showGlobalSection || filteredGroups.length > 0 || filteredBuiltins.length > 0;

  return (
    <>
      <PageHeader
        crumbs={[t('settings.group.general'), t('settings.page.shortcuts')]}
        icon={<Keyboard className="size-5 text-accent-ink" />}
        title={t('settings.page.shortcuts')}
        description={t('shortcuts.pageDescription')}
        actions={
          <>
            <label className="relative block w-48">
              <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-ink-quaternary" />
              <input
                type="search"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder={t('shortcuts.searchPlaceholder')}
                className="h-[30px] w-full rounded-md border border-line bg-surface pr-2.5 pl-8 text-sm text-ink outline-none placeholder:text-ink-quaternary focus:border-accent"
              />
            </label>
            <button
              type="button"
              disabled={!hasCustomizations || saving}
              onClick={() => void handleResetAll()}
              className={buttonClass.secondary}
            >
              <RotateCcw className="size-3.5" />
              {t('shortcuts.resetAll')}
            </button>
          </>
        }
      />

      {editingTarget ? (
        <div className="mb-4">
          <Note tone="info">{t('shortcuts.recorder.banner')}</Note>
        </div>
      ) : null}

      <div className="space-y-4">
        {showGlobalSection ? (
          <Section
            title={t('shortcuts.global.title')}
            description={t('shortcuts.global.description')}
            action={loaded ? <StatusBadge tone={globalStatus.tone} label={globalStatus.label} /> : undefined}
          >
            <Row
              label={t('shortcuts.global.enableLabel')}
              hint={t('shortcuts.global.enableHint')}
            >
              <Toggle
                label={t('shortcuts.global.enableLabel')}
                checked={snapshot.globalSummon.enabled}
                disabled={saving}
                onChange={(checked) => void handleToggleGlobal(checked)}
              />
            </Row>

            <div className="border-t border-line">
              <Row
                label={t('shortcuts.global.summonLabel')}
                hint={t('shortcuts.global.summonHint')}
              >
                {renderRecorder('globalSummon', snapshot.globalSummon.accelerator, {
                  isModified:
                    snapshot.globalSummon.accelerator !== DEFAULT_GLOBAL_SUMMON_ACCELERATOR,
                  onReset: () =>
                    void update({
                      globalSummon: {
                        accelerator: DEFAULT_GLOBAL_SUMMON_ACCELERATOR,
                        enabled: true,
                      },
                    }),
                })}
              </Row>
              {rowError?.target === 'globalSummon' ? (
                <p role="alert" className="px-4 pb-3 text-xs text-danger">
                  {rowError.message}
                </p>
              ) : null}
              {snapshot.globalSummon.enabled && snapshot.globalError ? (
                <div className="px-4 pb-3">
                  <Note tone="warn">{snapshot.globalError}</Note>
                </div>
              ) : null}
            </div>
          </Section>
        ) : null}

        {filteredGroups.map(({ group, items }) => (
          <Section
            key={group}
            title={t(`shortcuts.groups.${group}.title`)}
            description={t(`shortcuts.groups.${group}.description`)}
          >
            {items.map((def) => {
              const currentCombo = effectiveBindings[def.id];
              const isModified = currentCombo !== DEFAULT_SHORTCUT_BINDINGS[def.id];
              return (
                <div key={def.id} className="border-t border-line first:border-t-0">
                  <Row
                    label={
                      <span className="flex items-center gap-2">
                        <span>{t(`shortcuts.actions.${def.id}.label`)}</span>
                        {isModified ? (
                          <span className="inline-flex items-center rounded bg-accent-soft px-1.5 py-px text-[10px] font-medium text-accent-ink">
                            {currentCombo ? t('shortcuts.customizedTag') : t('shortcuts.disabledTag')}
                          </span>
                        ) : null}
                      </span>
                    }
                    hint={t(`shortcuts.actions.${def.id}.desc`)}
                  >
                    {renderRecorder(def.id, currentCombo, {
                      isModified,
                      onReset: () => void handleResetAction(def.id),
                      onClear: () => void handleClearAction(def.id),
                    })}
                  </Row>
                  {rowError?.target === def.id ? (
                    <p role="alert" className="px-4 pb-3 text-xs text-danger">
                      {rowError.message}
                    </p>
                  ) : null}
                </div>
              );
            })}
          </Section>
        ))}

        {filteredBuiltins.length > 0 ? (
          <Section
            title={t('shortcuts.builtin.title')}
            description={t('shortcuts.builtin.description')}
          >
            {filteredBuiltins.map((gesture) => (
              <Row
                key={gesture.id}
                label={t(`shortcuts.builtin.${gesture.id}.label`)}
                hint={t(`shortcuts.builtin.${gesture.id}.desc`)}
              >
                <Keycaps tokens={gesture.tokens(mac)} muted />
              </Row>
            ))}
          </Section>
        ) : null}

        {!hasAnyMatches ? (
          <div className="rounded-xl border border-dashed border-line-strong bg-surface px-6 py-10 text-center text-sm text-ink-tertiary">
            {t('shortcuts.emptySearch')}
          </div>
        ) : null}
      </div>
    </>
  );
}
