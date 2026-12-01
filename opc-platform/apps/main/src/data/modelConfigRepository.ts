import {
  MODEL_KEY_SCOPES,
  type ModelKeyScope,
  type ModelOption,
  type ProviderConfig,
  type ProviderDraft,
} from '@opc/shared/domain';
import type { CompanyDatabase } from './companyDatabase';

interface ProviderRow {
  id: string;
  name: string;
  base_url: string;
  api: string;
  is_custom: number;
  icon: string | null;
  /** Which settings page owns the row; see `ProviderScope`. */
  scope: string | null;
  models: string;
  updated_at: number;
}

/**
 * Model providers, their model lists and per-capability encrypted API keys.
 *
 * Keys are stored as the ciphertext produced by `models/keyCipher.ts` in
 * `model_provider_credential` keyed by `(provider_id, scope)`; the plaintext
 * never reaches SQLite and never leaves the main process, so `hasKey` and
 * `keyScopes` are all the renderer ever learns.
 */
export class ModelConfigRepository {
  constructor(private readonly db: CompanyDatabase) {}

  listProviders = (): ProviderConfig[] => {
    const scopeMap = this.readAllKeyScopes();
    return (
      this.db.prepare('SELECT * FROM model_provider ORDER BY created_at, id').all() as ProviderRow[]
    ).map((row) => toProvider(row, scopeMap.get(row.id)));
  };

  getProvider = (providerId: string): ProviderConfig | undefined => {
    const row = this.db.prepare('SELECT * FROM model_provider WHERE id = ?').get(providerId) as
      | ProviderRow
      | undefined;
    if (!row) return undefined;
    return toProvider(row, this.readProviderKeyScopes(providerId));
  };

  /** Upsert without clobbering: renaming a provider must not drop its models or keys. */
  saveProvider = (draft: ProviderDraft): void => {
    const now = Date.now();
    // `undefined` means "the caller did not touch the icon" — keep the stored one,
    // so ad-hoc saves (ensureProvider, refresh) never wipe a chosen icon. `''` clears.
    const icon = draft.icon === undefined ? null : draft.icon.trim();
    // Same rule for `scope`: an ordinary save (Base URL edit, ensureProvider) must
    // not move a Decision-owned row back into the LLM page.
    const scope = draft.scope ?? null;
    this.db
      .prepare(
        `INSERT INTO model_provider (id, name, base_url, api, is_custom, icon, scope, models, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, COALESCE(?, 'llm'), '[]', ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           name = excluded.name,
           base_url = excluded.base_url,
           api = excluded.api,
           is_custom = excluded.is_custom,
           icon = COALESCE(excluded.icon, model_provider.icon),
           scope = COALESCE(?, model_provider.scope),
           updated_at = excluded.updated_at`,
      )
      .run(
        draft.id,
        draft.name,
        draft.baseUrl,
        draft.api,
        draft.isCustom ? 1 : 0,
        icon,
        scope,
        now,
        now,
        scope,
      );
  };

  removeProvider = (providerId: string): void => {
    this.db.prepare('DELETE FROM model_provider_credential WHERE provider_id = ?').run(providerId);
    this.db.prepare('DELETE FROM model_provider WHERE id = ?').run(providerId);
  };

  saveModels = (providerId: string, models: readonly ModelOption[]): void => {
    this.db
      .prepare('UPDATE model_provider SET models = ?, updated_at = ? WHERE id = ?')
      .run(JSON.stringify(models), Date.now(), providerId);
  };

  saveCredential = (
    providerId: string,
    ciphertext: Buffer,
    scope: ModelKeyScope = 'llm',
  ): void => {
    const now = Date.now();
    this.db
      .prepare(
        `INSERT INTO model_provider_credential (provider_id, scope, credential, updated_at)
         VALUES (?, ?, ?, ?)
         ON CONFLICT(provider_id, scope) DO UPDATE SET
           credential = excluded.credential,
           updated_at = excluded.updated_at`,
      )
      .run(providerId, scope, ciphertext, now);
    this.db.prepare('UPDATE model_provider SET updated_at = ? WHERE id = ?').run(now, providerId);
  };

  readCredential = (
    providerId: string,
    scope: ModelKeyScope = 'llm',
  ): Buffer | undefined => {
    const row = this.db
      .prepare(
        'SELECT credential FROM model_provider_credential WHERE provider_id = ? AND scope = ?',
      )
      .get(providerId, scope) as { credential: Buffer | null } | undefined;
    return row?.credential ?? undefined;
  };

  clearCredential = (providerId: string, scope: ModelKeyScope = 'llm'): void => {
    this.db
      .prepare('DELETE FROM model_provider_credential WHERE provider_id = ? AND scope = ?')
      .run(providerId, scope);
    this.db
      .prepare('UPDATE model_provider SET updated_at = ? WHERE id = ?')
      .run(Date.now(), providerId);
  };

  getSetting = (key: string): string | undefined => {
    const row = this.db.prepare('SELECT value FROM app_setting WHERE key = ?').get(key) as
      | { value: string }
      | undefined;
    return row?.value;
  };

  /** An empty value is stored as '' on purpose: "chosen nothing" ≠ "never set". */
  setSetting = (key: string, value: string): void => {
    this.db
      .prepare(
        `INSERT INTO app_setting (key, value, updated_at) VALUES (?, ?, ?)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
      )
      .run(key, value, Date.now());
  };

  private readAllKeyScopes(): Map<string, Set<ModelKeyScope>> {
    const rows = this.db
      .prepare('SELECT provider_id, scope FROM model_provider_credential')
      .all() as Array<{ provider_id: string; scope: ModelKeyScope }>;
    const map = new Map<string, Set<ModelKeyScope>>();
    for (const row of rows) {
      let set = map.get(row.provider_id);
      if (!set) {
        set = new Set<ModelKeyScope>();
        map.set(row.provider_id, set);
      }
      set.add(row.scope);
    }
    return map;
  }

  private readProviderKeyScopes(providerId: string): Set<ModelKeyScope> {
    const rows = this.db
      .prepare('SELECT scope FROM model_provider_credential WHERE provider_id = ?')
      .all(providerId) as Array<{ scope: ModelKeyScope }>;
    return new Set(rows.map((row) => row.scope));
  }
}

function toProvider(row: ProviderRow, scopes?: Set<ModelKeyScope>): ProviderConfig {
  const keyScopes: Partial<Record<ModelKeyScope, boolean>> = {};
  for (const scope of MODEL_KEY_SCOPES) {
    keyScopes[scope] = Boolean(scopes?.has(scope));
  }
  return {
    id: row.id,
    name: row.name,
    baseUrl: row.base_url,
    api: row.api,
    isCustom: row.is_custom === 1,
    scope:
      row.scope === 'decision'
        ? 'decision'
        : row.scope === 'video'
          ? 'video'
          : 'llm',
    icon: row.icon || undefined,
    hasKey: Boolean(keyScopes.llm),
    keyScopes,
    models: parseModels(row.models),
    updatedAt: row.updated_at,
  };
}

function parseModels(raw: string): ModelOption[] {
  try {
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? (parsed as ModelOption[]) : [];
  } catch {
    return [];
  }
}
