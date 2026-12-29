import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { loadSqliteVec, resolveUnpackedSqliteVecPath } from './sqliteVec';

describe('resolveUnpackedSqliteVecPath', () => {
  it('rewrites Windows packaged app.asar paths to app.asar.unpacked when present on disk', () => {
    const raw =
      'C:\\Users\\admin\\AppData\\Local\\Programs\\Buddy\\resources\\app.asar\\node_modules\\sqlite-vec-windows-x64\\vec0.dll';
    const expected =
      'C:\\Users\\admin\\AppData\\Local\\Programs\\Buddy\\resources\\app.asar.unpacked\\node_modules\\sqlite-vec-windows-x64\\vec0.dll';

    expect(resolveUnpackedSqliteVecPath(raw, (candidate) => candidate === expected)).toBe(expected);
  });

  it('rewrites POSIX packaged app.asar paths (macOS/Linux) to app.asar.unpacked', () => {
    const macRaw =
      '/Applications/Buddy.app/Contents/Resources/app.asar/node_modules/sqlite-vec-darwin-arm64/vec0.dylib';
    const macExpected =
      '/Applications/Buddy.app/Contents/Resources/app.asar.unpacked/node_modules/sqlite-vec-darwin-arm64/vec0.dylib';
    const linuxRaw =
      '/tmp/.mount_Buddy/resources/app.asar/node_modules/sqlite-vec-linux-x64/vec0.so';
    const linuxExpected =
      '/tmp/.mount_Buddy/resources/app.asar.unpacked/node_modules/sqlite-vec-linux-x64/vec0.so';

    expect(resolveUnpackedSqliteVecPath(macRaw, (candidate) => candidate === macExpected)).toBe(
      macExpected,
    );
    expect(resolveUnpackedSqliteVecPath(linuxRaw, (candidate) => candidate === linuxExpected)).toBe(
      linuxExpected,
    );
  });

  it('leaves already-unpacked and dev paths untouched', () => {
    const alreadyUnpacked =
      'C:\\Program Files\\Buddy\\resources\\app.asar.unpacked\\node_modules\\sqlite-vec-windows-x64\\vec0.dll';
    const devPath = 'E:\\code\\opc-platform\\node_modules\\sqlite-vec-windows-x64\\vec0.dll';

    let existsCalled = false;
    const spyExists = () => {
      existsCalled = true;
      return true;
    };

    expect(resolveUnpackedSqliteVecPath(alreadyUnpacked, spyExists)).toBe(alreadyUnpacked);
    expect(resolveUnpackedSqliteVecPath(devPath, spyExists)).toBe(devPath);
    expect(existsCalled).toBe(false);
  });

  it('rewrites only the final app.asar segment if an ancestor directory shares the name', () => {
    const raw =
      'C:\\Users\\app.asar\\Buddy\\resources\\app.asar\\node_modules\\sqlite-vec-windows-x64\\vec0.dll';
    const expected =
      'C:\\Users\\app.asar\\Buddy\\resources\\app.asar.unpacked\\node_modules\\sqlite-vec-windows-x64\\vec0.dll';

    expect(resolveUnpackedSqliteVecPath(raw, (candidate) => candidate === expected)).toBe(expected);
  });

  it('falls back to the original path when the unpacked binary does not exist', () => {
    const raw =
      'C:\\Program Files\\Buddy\\resources\\app.asar\\node_modules\\sqlite-vec-windows-x64\\vec0.dll';

    expect(resolveUnpackedSqliteVecPath(raw, () => false)).toBe(raw);
  });
});

describe('loadSqliteVec', () => {
  it('loads the vec0 extension into an in-memory SQLite database', async () => {
    const db = new Database(':memory:');
    try {
      const loadedPath = await loadSqliteVec(db);
      expect(loadedPath).toMatch(/vec0\.(dll|dylib|so)$/);
      const row = db.prepare('SELECT vec_version() AS v').get() as { v: string };
      expect(row.v).toMatch(/^v\d+\.\d+/);
    } finally {
      db.close();
    }
  });
});
