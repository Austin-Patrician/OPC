import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  buildGradleInvocation,
  ensureLocalProperties,
  formatLocalProperties,
  parseCliArgs,
  parseJavaMajorVersion,
  parseLocalPropertiesSdkDir,
  resolveAndroidSdkDir,
  resolveJdk21Home,
} from './build-mobile-apk.mjs';

const tempDirs = [];

function makeTempDir(prefix) {
  const dir = mkdtempSync(path.join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

describe('build-mobile-apk helpers', () => {
  it('parses Java major versions across JDK 8, 17, 21, and 25', () => {
    expect(parseJavaMajorVersion('openjdk version "21.0.13.1" 2026-10-20')).toBe(21);
    expect(parseJavaMajorVersion('openjdk version "17.0.15" 2025-04-15 LTS')).toBe(17);
    expect(parseJavaMajorVersion('openjdk version "25.0.4.1" 2026-08-18')).toBe(25);
    expect(parseJavaMajorVersion('java version "1.8.0_401"')).toBe(8);
    expect(parseJavaMajorVersion('not a version output')).toBeNull();
  });

  it('selects JDK 21 even when JAVA_HOME points to JDK 17', () => {
    const java17Home = '/jdks/zulu-17';
    const brewJava21Home = '/opt/homebrew/opt/openjdk@21/libexec/openjdk.jdk/Contents/Home';

    const selected = resolveJdk21Home({
      env: { JAVA_HOME: java17Home },
      platform: 'darwin',
      homeDir: '/Users/tester',
      existsSyncImpl: (target) =>
        target === `${java17Home}/bin/java` || target === `${brewJava21Home}/bin/java`,
      readdirSyncImpl: () => [],
      spawnSyncImpl: (bin) => {
        if (bin === `${java17Home}/bin/java`) {
          return { status: 0, stdout: '', stderr: 'openjdk version "17.0.15" LTS' };
        }
        if (bin === `${brewJava21Home}/bin/java`) {
          return { status: 0, stdout: '', stderr: 'openjdk version "21.0.13.1"' };
        }
        return { status: 1, stdout: '', stderr: '' };
      },
    });

    expect(selected).toBe(brewJava21Home);
  });

  it('throws an actionable error when no JDK 21 exists', () => {
    expect(() =>
      resolveJdk21Home({
        env: { JAVA_HOME: '/jdks/zulu-17' },
        platform: 'darwin',
        homeDir: '/Users/tester',
        existsSyncImpl: (target) => target === '/jdks/zulu-17/bin/java',
        readdirSyncImpl: () => [],
        spawnSyncImpl: () => ({ status: 0, stdout: '', stderr: 'openjdk version "17.0.15"' }),
      }),
    ).toThrow(/brew install openjdk@21/);
  });

  it('resolves Android SDK from env, existing local.properties, or macOS default', () => {
    const root = makeTempDir('sdk-resolve-');
    const envSdk = path.join(root, 'env-sdk');
    const localSdk = path.join(root, 'local-sdk');
    const defaultSdk = path.join(root, 'home', 'Library', 'Android', 'sdk');
    const androidDir = path.join(root, 'android');
    mkdirSync(envSdk, { recursive: true });
    mkdirSync(localSdk, { recursive: true });
    mkdirSync(defaultSdk, { recursive: true });
    mkdirSync(androidDir, { recursive: true });
    writeFileSync(path.join(androidDir, 'local.properties'), formatLocalProperties(localSdk));

    expect(
      resolveAndroidSdkDir({
        env: { ANDROID_HOME: envSdk },
        platform: 'darwin',
        homeDir: path.join(root, 'home'),
        androidDir,
      }),
    ).toBe(envSdk);

    expect(
      resolveAndroidSdkDir({
        env: {},
        platform: 'darwin',
        homeDir: path.join(root, 'home'),
        androidDir,
      }),
    ).toBe(localSdk);

    rmSync(path.join(androidDir, 'local.properties'));
    expect(
      resolveAndroidSdkDir({
        env: {},
        platform: 'darwin',
        homeDir: path.join(root, 'home'),
        androidDir,
      }),
    ).toBe(defaultSdk);
  });

  it('writes local.properties only when missing or invalid and preserves Windows escapes', () => {
    const winProps = formatLocalProperties('C:\\Android\\Sdk');
    expect(parseLocalPropertiesSdkDir(winProps)).toBe('C:\\Android\\Sdk');

    const root = makeTempDir('local-props-');
    const androidDir = path.join(root, 'android');
    const sdkDir = path.join(root, 'sdk');
    mkdirSync(androidDir, { recursive: true });
    mkdirSync(sdkDir, { recursive: true });

    const first = ensureLocalProperties({ androidDir, sdkDir });
    expect(first.written).toBe(true);
    expect(readFileSync(first.path, 'utf8')).toContain(`sdk.dir=${sdkDir}`);

    const second = ensureLocalProperties({ androidDir, sdkDir });
    expect(second.written).toBe(false);
  });

  it('parses CLI flags', () => {
    expect(parseCliArgs([])).toEqual({ skipSync: false, help: false });
    expect(parseCliArgs(['--skip-sync'])).toEqual({ skipSync: true, help: false });
    expect(parseCliArgs(['-h'])).toEqual({ skipSync: false, help: true });
  });

  it('invokes gradlew via sh on POSIX so missing +x permission never fails builds', () => {
    expect(buildGradleInvocation('/repo/android', 'darwin')).toEqual({
      command: 'sh',
      args: ['/repo/android/gradlew', 'assembleDebug'],
    });
    expect(buildGradleInvocation('C:\\repo\\android', 'win32')).toEqual({
      command: path.join('C:\\repo\\android', 'gradlew.bat'),
      args: ['assembleDebug'],
    });
  });
});
