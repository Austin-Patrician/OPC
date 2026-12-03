import fs from 'node:fs';
import path from 'node:path';
import type { Credential, CredentialInfo, CredentialStore } from '@earendil-works/pi-ai';

/**
 * File-backed credential store for pi's `Models`.
 *
 * One JSON file, one credential per provider, per-provider serialization and an
 * atomic replace (write tmp + rename) so a crash cannot corrupt the file. It holds
 * whatever pi returns from `login()` — API keys and OAuth tokens alike — because
 * that is the only shape `Models.getAuth()` can consume.
 */
export class FileCredentialStore implements CredentialStore {
  private readonly chains = new Map<string, Promise<unknown>>();
  private cached: { mtimeMs: number; size: number; data: Record<string, Credential> } | null = null;
  private revision = 0;

  constructor(private readonly file: string) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
  }

  /** Monotonic counter bumped on writes or external file stat changes. */
  getRevision(): number {
    this.load();
    return this.revision;
  }

  async read(providerId: string): Promise<Credential | undefined> {
    return this.load()[providerId];
  }

  async list(): Promise<readonly CredentialInfo[]> {
    return Object.entries(this.load()).map(([providerId, credential]) => ({
      providerId,
      type: credential.type,
    }));
  }

  /** Synchronous view of provider ids that hold a stored OAuth or API-key credential. */
  listProviderIdsSync(): Set<string> {
    return new Set(Object.keys(this.load()));
  }

  modify(
    providerId: string,
    fn: (current: Credential | undefined) => Promise<Credential | undefined>,
  ): Promise<Credential | undefined> {
    return this.enqueue(providerId, async () => {
      const all = { ...this.load() };
      const next = await fn(all[providerId]);
      if (next === undefined) return all[providerId];
      all[providerId] = next;
      this.save(all);
      return next;
    });
  }

  delete(providerId: string): Promise<void> {
    return this.enqueue(providerId, async () => {
      const all = { ...this.load() };
      if (!(providerId in all)) return;
      delete all[providerId];
      this.save(all);
    });
  }

  // ── internals ──────────────────────────────────────────────────────────

  private enqueue<T>(providerId: string, task: () => Promise<T>): Promise<T> {
    const previous = this.chains.get(providerId) ?? Promise.resolve();
    const run = previous.catch(() => undefined).then(task);
    this.chains.set(
      providerId,
      run.catch(() => undefined),
    );
    return run;
  }

  private load(): Record<string, Credential> {
    try {
      const st = fs.statSync(this.file);
      if (this.cached && this.cached.mtimeMs === st.mtimeMs && this.cached.size === st.size) {
        return this.cached.data;
      }
      const raw = fs.readFileSync(this.file, 'utf8');
      const parsed = JSON.parse(raw) as Record<string, Credential>;
      const data = parsed && typeof parsed === 'object' ? parsed : {};
      this.cached = { mtimeMs: st.mtimeMs, size: st.size, data };
      this.revision += 1;
      return data;
    } catch {
      if (this.cached && this.cached.size !== -1) {
        this.revision += 1;
      }
      this.cached = { mtimeMs: -1, size: -1, data: {} };
      return this.cached.data;
    }
  }

  private save(all: Record<string, Credential>): void {
    const tmp = `${this.file}.tmp`;
    const serialized = JSON.stringify(all, null, 2);
    fs.writeFileSync(tmp, serialized, { mode: 0o600 });
    fs.renameSync(tmp, this.file);
    try {
      const st = fs.statSync(this.file);
      this.cached = { mtimeMs: st.mtimeMs, size: st.size, data: { ...all } };
    } catch {
      this.cached = null;
    }
    this.revision += 1;
  }
}
