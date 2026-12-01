import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  register: vi.fn<(accelerator: string, callback: () => void) => boolean>(),
  unregister: vi.fn<(accelerator: string) => void>(),
}));

vi.mock('electron', () => ({
  globalShortcut: {
    register: mocks.register,
    unregister: mocks.unregister,
  },
}));

import type { CompanyDatabase } from '../data/companyDatabase';
import { ShortcutService } from './shortcutService';

function createMemoryDb() {
  const rows = new Map<string, string>();
  const db = {
    prepare() {
      return {
        get(key: string) {
          return rows.has(key) ? { value: rows.get(key)! } : undefined;
        },
        run(key: string, value: string) {
          rows.set(key, value);
        },
      };
    },
  };
  return { db: db as unknown as CompanyDatabase, rows };
}

describe('ShortcutService', () => {
  beforeEach(() => {
    mocks.register.mockReset();
    mocks.unregister.mockReset();
    mocks.register.mockReturnValue(true);
  });

  it('registers the default global summon hotkey on startup and triggers onSummon', () => {
    const { db } = createMemoryDb();
    const onSummon = vi.fn();
    const service = new ShortcutService({ db, onSummon });

    expect(mocks.register).toHaveBeenCalledTimes(1);
    expect(mocks.register.mock.calls[0]?.[0]).toBe('Alt+Shift+B');
    expect(service.getSnapshot()).toMatchObject({
      globalSummon: { enabled: true, accelerator: 'Alt+Shift+B' },
      globalRegistered: true,
    });

    const registeredCb = mocks.register.mock.calls[0]?.[1];
    registeredCb?.();
    expect(onSummon).toHaveBeenCalledTimes(1);

    service.dispose();
    expect(mocks.unregister).toHaveBeenCalledWith('Alt+Shift+B');
  });

  it('persists custom global and in-app bindings across restarts and handles conflicts', () => {
    const { db } = createMemoryDb();
    const onChanged = vi.fn();
    const service = new ShortcutService({ db, onSummon: vi.fn(), onChanged });

    const updated = service.update({
      globalSummon: { accelerator: 'Mod+Shift+Space', enabled: true },
      bindings: { searchMessages: 'Mod+P', toggleBuddy: '' },
    });
    expect(mocks.unregister).toHaveBeenCalledWith('Alt+Shift+B');
    expect(mocks.register).toHaveBeenLastCalledWith('CommandOrControl+Shift+Space', expect.any(Function));
    expect(updated.globalRegistered).toBe(true);
    expect(updated.bindings).toEqual({ searchMessages: 'Mod+P', toggleBuddy: '' });
    expect(onChanged).toHaveBeenCalledTimes(1);

    expect(() => service.update({ bindings: { goChat: 'Mod+C' } })).toThrow(/无效或系统保留/);

    // Simulate OS conflict on next change
    mocks.register.mockReturnValueOnce(false);
    const conflicted = service.update({ globalSummon: { accelerator: 'Alt+Space', enabled: true } });
    expect(conflicted.globalRegistered).toBe(false);
    expect(conflicted.globalError).toContain('占用');

    service.dispose();

    // Fresh instance reloads persisted config
    mocks.register.mockReturnValue(true);
    const reloaded = new ShortcutService({ db, onSummon: vi.fn() });
    expect(reloaded.getSnapshot().globalSummon.accelerator).toBe('Alt+Space');
    expect(reloaded.getSnapshot().bindings).toEqual({ searchMessages: 'Mod+P', toggleBuddy: '' });
    reloaded.dispose();
  });

  it('suspends and resumes global shortcut during key recording and resets cleanly', () => {
    const { db } = createMemoryDb();
    const service = new ShortcutService({ db, onSummon: vi.fn() });

    service.setGlobalSuspended(true);
    expect(mocks.unregister).toHaveBeenCalledWith('Alt+Shift+B');

    service.setGlobalSuspended(false);
    expect(mocks.register).toHaveBeenLastCalledWith('Alt+Shift+B', expect.any(Function));

    service.update({ bindings: { zoomIn: 'Mod+F8' }, globalSummon: { enabled: false } });
    const afterReset = service.reset();
    expect(afterReset.globalSummon).toEqual({ enabled: true, accelerator: 'Alt+Shift+B' });
    expect(afterReset.bindings).toEqual({});
    expect(afterReset.globalRegistered).toBe(true);
    service.dispose();
  });
});
