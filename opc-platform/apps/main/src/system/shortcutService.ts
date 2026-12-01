import { globalShortcut } from 'electron';
import {
  DEFAULT_GLOBAL_SUMMON_ACCELERATOR,
  DEFAULT_SHORTCUT_BINDINGS,
  DEFAULT_SHORTCUT_SETTINGS,
  SHORTCUT_ACTION_IDS,
  isReservedAppCombo,
  isShortcutActionId,
  isValidAppShortcutCombo,
  normalizeShortcutCombo,
  toElectronAccelerator,
  type ShortcutActionId,
  type ShortcutSettings,
  type ShortcutSettingsPatch,
  type ShortcutSnapshot,
} from '@opc/shared/shortcuts';
import type { CompanyDatabase } from '../data/companyDatabase';

const SETTINGS_KEY = 'shortcuts.config';

interface ShortcutServiceOptions {
  db: CompanyDatabase;
  isHeadless?: boolean;
  onSummon: () => void;
  onChanged?: (snapshot: ShortcutSnapshot) => void;
}

/**
 * Persists global & custom in-app keyboard shortcuts in SQLite (`app_setting`)
 * and owns the Electron system-wide `globalShortcut` lifecycle.
 */
export class ShortcutService {
  private settings: ShortcutSettings;
  private registeredAccelerator: string | null = null;
  private globalRegistered = false;
  private globalError: string | undefined;
  private suspended = false;
  private disposed = false;

  constructor(private readonly options: ShortcutServiceOptions) {
    this.settings = this.load();
    this.syncGlobalShortcut();
  }

  getSnapshot(): ShortcutSnapshot {
    return {
      globalSummon: { ...this.settings.globalSummon },
      bindings: { ...this.settings.bindings },
      globalRegistered: this.globalRegistered,
      ...(this.globalError ? { globalError: this.globalError } : {}),
    };
  }

  update(patch: ShortcutSettingsPatch): ShortcutSnapshot {
    const next: ShortcutSettings = {
      globalSummon: { ...this.settings.globalSummon },
      bindings: { ...this.settings.bindings },
    };

    if (patch.globalSummon) {
      if (typeof patch.globalSummon.enabled === 'boolean') {
        next.globalSummon.enabled = patch.globalSummon.enabled;
      }
      if (patch.globalSummon.accelerator !== undefined) {
        const raw = patch.globalSummon.accelerator.trim();
        if (raw === '') {
          next.globalSummon.accelerator = '';
          next.globalSummon.enabled = false;
        } else {
          const normalized = normalizeShortcutCombo(raw);
          if (!normalized || !toElectronAccelerator(normalized)) {
            throw new Error('全局快捷键必须包含 Ctrl/Cmd 或 Alt 修饰键，且不能为系统保留键');
          }
          next.globalSummon.accelerator = normalized;
        }
      }
    }

    if (patch.bindings) {
      for (const [key, rawValue] of Object.entries(patch.bindings)) {
        if (!isShortcutActionId(key)) continue;
        if (rawValue === null) {
          delete next.bindings[key];
          continue;
        }
        if (typeof rawValue !== 'string') continue;
        const trimmed = rawValue.trim();
        if (trimmed === '') {
          next.bindings[key] = '';
          continue;
        }
        const normalized = normalizeShortcutCombo(trimmed);
        if (!normalized || isReservedAppCombo(normalized) || !isValidAppShortcutCombo(normalized)) {
          throw new Error(`无效或系统保留的快捷键：${rawValue}`);
        }
        if (normalized === DEFAULT_SHORTCUT_BINDINGS[key]) {
          delete next.bindings[key];
        } else {
          next.bindings[key] = normalized;
        }
      }
    }

    this.settings = next;
    this.save(next);
    this.syncGlobalShortcut();
    const snapshot = this.getSnapshot();
    this.options.onChanged?.(snapshot);
    return snapshot;
  }

  reset(): ShortcutSnapshot {
    this.settings = {
      globalSummon: { ...DEFAULT_SHORTCUT_SETTINGS.globalSummon },
      bindings: {},
    };
    this.save(this.settings);
    this.syncGlobalShortcut();
    const snapshot = this.getSnapshot();
    this.options.onChanged?.(snapshot);
    return snapshot;
  }

  setGlobalSuspended(suspended: boolean): void {
    if (this.suspended === suspended || this.disposed) return;
    this.suspended = suspended;
    if (suspended) {
      this.unregisterCurrent();
    } else {
      this.syncGlobalShortcut();
    }
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.unregisterCurrent();
    this.globalRegistered = false;
    this.globalError = undefined;
  }

  private load(): ShortcutSettings {
    const row = this.options.db
      .prepare('SELECT value FROM app_setting WHERE key = ?')
      .get(SETTINGS_KEY) as { value: string } | undefined;
    if (!row) {
      return {
        globalSummon: { ...DEFAULT_SHORTCUT_SETTINGS.globalSummon },
        bindings: {},
      };
    }
    try {
      const parsed = JSON.parse(row.value) as Partial<ShortcutSettings>;
      const rawAcc = parsed.globalSummon?.accelerator;
      const normalizedAcc =
        typeof rawAcc === 'string'
          ? rawAcc.trim() === ''
            ? ''
            : (normalizeShortcutCombo(rawAcc) ?? DEFAULT_GLOBAL_SUMMON_ACCELERATOR)
          : DEFAULT_GLOBAL_SUMMON_ACCELERATOR;
      const enabled =
        typeof parsed.globalSummon?.enabled === 'boolean'
          ? parsed.globalSummon.enabled && Boolean(normalizedAcc)
          : DEFAULT_SHORTCUT_SETTINGS.globalSummon.enabled;
      const bindings: Partial<Record<ShortcutActionId, string>> = {};
      if (parsed.bindings && typeof parsed.bindings === 'object') {
        for (const id of SHORTCUT_ACTION_IDS) {
          const candidate = parsed.bindings[id];
          if (candidate === '') {
            bindings[id] = '';
          } else if (typeof candidate === 'string') {
            const normalized = normalizeShortcutCombo(candidate);
            if (normalized && isValidAppShortcutCombo(normalized) && normalized !== DEFAULT_SHORTCUT_BINDINGS[id]) {
              bindings[id] = normalized;
            }
          }
        }
      }
      return {
        globalSummon: { enabled, accelerator: normalizedAcc },
        bindings,
      };
    } catch {
      return {
        globalSummon: { ...DEFAULT_SHORTCUT_SETTINGS.globalSummon },
        bindings: {},
      };
    }
  }

  private save(settings: ShortcutSettings): void {
    this.options.db
      .prepare(
        'INSERT INTO app_setting(key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at',
      )
      .run(SETTINGS_KEY, JSON.stringify(settings), Date.now());
  }

  private unregisterCurrent(): void {
    if (!this.registeredAccelerator) return;
    const prev = this.registeredAccelerator;
    this.registeredAccelerator = null;
    try {
      globalShortcut.unregister(prev);
    } catch {
      /* ignore teardown errors after app quit */
    }
  }

  private syncGlobalShortcut(): void {
    if (this.disposed || this.options.isHeadless) {
      this.globalRegistered = false;
      this.globalError = undefined;
      return;
    }
    this.unregisterCurrent();
    this.globalRegistered = false;
    this.globalError = undefined;

    if (this.suspended) return;
    const { enabled, accelerator } = this.settings.globalSummon;
    if (!enabled || !accelerator) return;

    const electronAcc = toElectronAccelerator(accelerator);
    if (!electronAcc) {
      this.globalError = '快捷键格式不支持系统级注册，请包含 Ctrl/Cmd 或 Alt 修饰键';
      return;
    }

    try {
      const ok = globalShortcut.register(electronAcc, () => {
        if (!this.disposed) this.options.onSummon();
      });
      if (ok) {
        this.registeredAccelerator = electronAcc;
        this.globalRegistered = true;
      } else {
        this.globalError = '该快捷键可能已被系统或其他应用占用，请更换组合键';
      }
    } catch (error) {
      this.globalError =
        error instanceof Error ? error.message : '注册系统全局快捷键失败，请更换组合键';
    }
  }
}
