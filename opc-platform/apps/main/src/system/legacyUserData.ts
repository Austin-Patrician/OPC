import { existsSync, mkdirSync, readdirSync, renameSync } from 'node:fs';
import path from 'node:path';
import { LEGACY_APP_PRODUCT_NAME } from './brandIcon';

const SKIP_ENTRIES = new Set([
  'Cache',
  'Code Cache',
  'Crashpad',
  'DawnGraphiteCache',
  'DawnWebGPUCache',
  'GPUCache',
  'lockfile',
]);

/**
 * Moves user data from the legacy `OPC Agent 工作台` directory into the renamed
 * `Buddy` directory once on upgrade so chats, credentials, and settings stay intact.
 */
export function migrateLegacyUserDataDir(options: {
  currentUserData: string;
  headless?: boolean;
  legacyName?: string;
}): boolean {
  if (options.headless) return false;
  const legacyName = options.legacyName ?? LEGACY_APP_PRODUCT_NAME;
  const currentDir = path.resolve(options.currentUserData);
  if (path.basename(currentDir) === legacyName) return false;

  const legacyDir = path.join(path.dirname(currentDir), legacyName);
  const legacyDb = path.join(legacyDir, 'company.db');
  const targetDb = path.join(currentDir, 'company.db');
  if (!existsSync(legacyDb) || existsSync(targetDb)) return false;

  try {
    mkdirSync(currentDir, { recursive: true });
    // Move the primary SQLite database (and WAL/SHM sidecars) first so we abort
    // cleanly if an older instance still holds a file lock on it.
    renameSync(legacyDb, targetDb);
    for (const sidecar of ['company.db-wal', 'company.db-shm']) {
      const fromSidecar = path.join(legacyDir, sidecar);
      const toSidecar = path.join(currentDir, sidecar);
      if (existsSync(fromSidecar) && !existsSync(toSidecar)) {
        try {
          renameSync(fromSidecar, toSidecar);
        } catch {
          // Ignore sidecar lock errors.
        }
      }
    }

    for (const entry of readdirSync(legacyDir, { withFileTypes: true })) {
      if (entry.name.startsWith('Singleton') || SKIP_ENTRIES.has(entry.name)) {
        continue;
      }
      const from = path.join(legacyDir, entry.name);
      const to = path.join(currentDir, entry.name);
      if (existsSync(to)) continue;
      try {
        renameSync(from, to);
      } catch {
        // Skip locked auxiliary folders rather than blocking startup.
      }
    }
    return true;
  } catch {
    return false;
  }
}
