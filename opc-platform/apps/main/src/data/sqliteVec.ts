import fs from 'node:fs';
import type Database from 'better-sqlite3';

const ASAR_SEGMENT = /([\\/])app\.asar(?=[\\/])(?!.*[\\/]app\.asar[\\/])/;

/**
 * Resolve the on-disk path for the loadable `sqlite-vec` shared library.
 *
 * Inside a packaged Electron app (`asar: true`), `sqlite-vec.getLoadablePath()`
 * uses Node module resolution and returns a path inside `app.asar`. Unlike
 * Electron-patched `fs` APIs or `.node` addons loaded via `process.dlopen`,
 * SQLite's `loadExtension` calls the OS loader (`LoadLibraryW` / `dlopen`)
 * directly and cannot load shared libraries from inside an `.asar` archive.
 * Rewrite the `app.asar` segment to `app.asar.unpacked` when the unpacked
 * binary exists on disk.
 */
export function resolveUnpackedSqliteVecPath(
  rawPath: string,
  exists: (candidate: string) => boolean = fs.existsSync,
): string {
  const unpackedPath = rawPath.replace(ASAR_SEGMENT, '$1app.asar.unpacked');
  if (unpackedPath !== rawPath && exists(unpackedPath)) {
    return unpackedPath;
  }
  return rawPath;
}

/**
 * sqlite-vec: the vector index for memory (§6.5).
 *
 * The extension is loaded per connection by whoever needs it — the business
 * database does not, because ranking runs in JS over stored float32 blobs (see
 * memoryService), so loading it there would only add a failure mode. Diagnostics
 * loads it on a scratch database to prove the shipped binary actually works.
 */
export async function loadSqliteVec(db: Database.Database): Promise<string> {
  const sqliteVec = await import('sqlite-vec');
  const extensionPath = resolveUnpackedSqliteVecPath(sqliteVec.getLoadablePath());
  db.loadExtension(extensionPath);
  return extensionPath;
}
