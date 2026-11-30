import type { AppUpdatePreferences, AppUpdatePreferencesPatch } from '@opc/shared/domain';
import type { CompanyDatabase } from '../data/companyDatabase';
import { DEFAULT_REMIND_LATER_MS } from './updatePolicy';

const KEY = 'app_updates';

export const DEFAULT_APP_UPDATE_PREFERENCES: AppUpdatePreferences = {
  autoCheck: true,
  skippedVersion: null,
  remindAfter: null,
};

function sanitizePreferences(
  raw: unknown,
  base: AppUpdatePreferences = DEFAULT_APP_UPDATE_PREFERENCES,
): AppUpdatePreferences {
  if (typeof raw !== 'object' || raw === null) {
    return { ...base };
  }
  const input = raw as AppUpdatePreferencesPatch;
  const skippedVersion =
    input.skippedVersion === null
      ? null
      : typeof input.skippedVersion === 'string' && input.skippedVersion.trim()
        ? input.skippedVersion.trim().replace(/^v/i, '')
        : base.skippedVersion;
  const remindAfter =
    input.remindAfter === null
      ? null
      : typeof input.remindAfter === 'number' && Number.isFinite(input.remindAfter)
        ? input.remindAfter
        : base.remindAfter;

  return {
    autoCheck: typeof input.autoCheck === 'boolean' ? input.autoCheck : base.autoCheck,
    skippedVersion,
    remindAfter,
  };
}

/** Persists update preferences (`skippedVersion`, `remindAfter`, `autoCheck`) in SQLite `app_setting`. */
export class UpdatePrefsStore {
  constructor(private readonly db: CompanyDatabase) {}

  get = (): AppUpdatePreferences => {
    const row = this.db.prepare('SELECT value FROM app_setting WHERE key = ?').get(KEY) as
      | { value: string }
      | undefined;
    if (!row) return { ...DEFAULT_APP_UPDATE_PREFERENCES };
    try {
      return sanitizePreferences(JSON.parse(row.value));
    } catch {
      return { ...DEFAULT_APP_UPDATE_PREFERENCES };
    }
  };

  update = (patch: AppUpdatePreferencesPatch): AppUpdatePreferences => {
    const clean = sanitizePreferences(patch, this.get());
    this.db
      .prepare(
        `INSERT INTO app_setting (key, value, updated_at) VALUES (?, ?, ?)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
      )
      .run(KEY, JSON.stringify(clean), Date.now());
    return clean;
  };

  skipVersion = (version: string): AppUpdatePreferences => {
    return this.update({
      skippedVersion: version.replace(/^v/i, ''),
      remindAfter: null,
    });
  };

  remindLater = (now: number, durationMs = DEFAULT_REMIND_LATER_MS): AppUpdatePreferences => {
    return this.update({
      remindAfter: now + Math.max(60_000, durationMs),
    });
  };
}
