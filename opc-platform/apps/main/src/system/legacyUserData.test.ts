import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { LEGACY_APP_PRODUCT_NAME } from './brandIcon';
import { migrateLegacyUserDataDir } from './legacyUserData';

const roots: string[] = [];

function makeRoot(): string {
  const dir = mkdtempSync(path.join(tmpdir(), 'buddy-userdata-'));
  roots.push(dir);
  return dir;
}

afterEach(() => {
  while (roots.length > 0) {
    const dir = roots.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

describe('migrateLegacyUserDataDir', () => {
  it('moves legacy OPC Agent 工作台 database and user folders into Buddy once', () => {
    const appData = makeRoot();
    const legacy = path.join(appData, LEGACY_APP_PRODUCT_NAME);
    const current = path.join(appData, 'Buddy');
    mkdirSync(path.join(legacy, 'memory'), { recursive: true });
    mkdirSync(path.join(legacy, 'GPUCache'), { recursive: true });
    writeFileSync(path.join(legacy, 'company.db'), 'sqlite-bytes');
    writeFileSync(path.join(legacy, 'credentials.json'), '{"key":1}');
    writeFileSync(path.join(legacy, 'SingletonLock'), 'lock');
    writeFileSync(path.join(legacy, 'memory', 'profile.md'), '# Buddy');

    expect(migrateLegacyUserDataDir({ currentUserData: current })).toBe(true);
    expect(readFileSync(path.join(current, 'company.db'), 'utf8')).toBe('sqlite-bytes');
    expect(readFileSync(path.join(current, 'credentials.json'), 'utf8')).toBe('{"key":1}');
    expect(readFileSync(path.join(current, 'memory', 'profile.md'), 'utf8')).toBe('# Buddy');
    expect(existsSync(path.join(current, 'GPUCache'))).toBe(false);
    expect(existsSync(path.join(current, 'SingletonLock'))).toBe(false);
  });

  it('skips when headless or when Buddy company.db already exists', () => {
    const appData = makeRoot();
    const legacy = path.join(appData, LEGACY_APP_PRODUCT_NAME);
    const current = path.join(appData, 'Buddy');
    mkdirSync(legacy, { recursive: true });
    mkdirSync(current, { recursive: true });
    writeFileSync(path.join(legacy, 'company.db'), 'old-db');
    writeFileSync(path.join(current, 'company.db'), 'new-db');

    expect(migrateLegacyUserDataDir({ currentUserData: current, headless: true })).toBe(false);
    expect(migrateLegacyUserDataDir({ currentUserData: current })).toBe(false);
    expect(readFileSync(path.join(current, 'company.db'), 'utf8')).toBe('new-db');
  });
});
