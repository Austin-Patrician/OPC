#!/usr/bin/env node
/**
 * Builds an installable Buddy Android debug APK (`com.buddy.android`).
 *
 * Ensures Capacitor 7 builds always run with JDK 21 (without requiring the user
 * to change their global JAVA_HOME) and that `apps/mobile/android/local.properties`
 * points to a valid Android SDK directory before running `cap sync` + `assembleDebug`.
 *
 * Usage:
 *   node scripts/build-mobile-apk.mjs
 *   node scripts/build-mobile-apk.mjs --skip-sync
 */
import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const defaultMobileDir = join(repoRoot, 'apps', 'mobile');
const defaultAndroidDir = join(defaultMobileDir, 'android');
const debugApkRelativePath = join('app', 'build', 'outputs', 'apk', 'debug', 'app-debug.apk');
const releaseApkRelativePath = join('app', 'build', 'outputs', 'apk', 'release', 'app-release.apk');

/**
 * Maps SemVer `X.Y.Z[-prerelease]` to a strictly monotonic Android integer `versionCode`.
 * Stable builds use channel slot `9`; prereleases map to `0..8` so e.g.
 * `0.2.0-rc.1 (2001) < 0.2.0 (2009) < 0.2.1 (2019) < 1.0.0 (100009)`.
 */
export function computeAndroidVersionCode(rawVersion) {
  const clean = String(rawVersion || '').trim().replace(/^v/i, '');
  const match = clean.match(/^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?$/);
  if (!match) {
    throw new Error(`Invalid SemVer for Android versionCode: "${rawVersion}"`);
  }
  const major = Number.parseInt(match[1], 10);
  const minor = Number.parseInt(match[2], 10);
  const patch = Number.parseInt(match[3], 10);
  const prerelease = match[4];
  let channelSlot = 9;
  if (prerelease) {
    const numMatch = prerelease.match(/(\d+)$/);
    const num = numMatch ? Number.parseInt(numMatch[1], 10) : 0;
    channelSlot = Math.max(0, Math.min(8, num));
  }
  return major * 100_000 + minor * 1_000 + patch * 10 + channelSlot;
}

export function parseJavaMajorVersion(versionOutput) {
  if (!versionOutput) return null;
  const match = versionOutput.match(/version\s+"(\d+)(?:\.(\d+))?/i);
  if (!match) return null;
  const first = Number.parseInt(match[1], 10);
  if (Number.isNaN(first)) return null;
  if (first === 1 && match[2]) {
    const legacy = Number.parseInt(match[2], 10);
    return Number.isNaN(legacy) ? null : legacy;
  }
  return first;
}

function javaExecutablePath(javaHome, platform) {
  return join(javaHome, 'bin', platform === 'win32' ? 'java.exe' : 'java');
}

export function readJavaMajorVersion(
  javaHome,
  {
    platform = process.platform,
    existsSyncImpl = existsSync,
    spawnSyncImpl = spawnSync,
  } = {},
) {
  if (!javaHome) return null;
  const javaBin = javaExecutablePath(javaHome, platform);
  if (!existsSyncImpl(javaBin)) return null;
  const res = spawnSyncImpl(javaBin, ['-version'], { encoding: 'utf8' });
  const combined = `${res.stdout ?? ''}\n${res.stderr ?? ''}`;
  return parseJavaMajorVersion(combined);
}

function listJvmHomesInDir(baseDir, platform, existsSyncImpl, readdirSyncImpl) {
  if (!existsSyncImpl(baseDir)) return [];
  try {
    return readdirSyncImpl(baseDir, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) =>
        platform === 'darwin'
          ? join(baseDir, entry.name, 'Contents', 'Home')
          : join(baseDir, entry.name),
      );
  } catch {
    return [];
  }
}

export function listJdkCandidateHomes({
  env = process.env,
  platform = process.platform,
  homeDir = homedir(),
  existsSyncImpl = existsSync,
  readdirSyncImpl = readdirSync,
  spawnSyncImpl = spawnSync,
} = {}) {
  const candidates = [];
  const add = (candidate) => {
    const trimmed = candidate?.trim();
    if (trimmed && !candidates.includes(trimmed)) {
      candidates.push(trimmed);
    }
  };

  add(env.JDK_21_HOME);
  add(env.JAVA_HOME);

  if (platform === 'darwin') {
    add('/opt/homebrew/opt/openjdk@21/libexec/openjdk.jdk/Contents/Home');
    add('/usr/local/opt/openjdk@21/libexec/openjdk.jdk/Contents/Home');
    const javaHomeTool = '/usr/libexec/java_home';
    if (existsSyncImpl(javaHomeTool)) {
      const res = spawnSyncImpl(javaHomeTool, ['-v', '21'], { encoding: 'utf8' });
      if (res.status === 0) {
        add(res.stdout?.trim());
      }
    }
    for (const dir of [
      '/Library/Java/JavaVirtualMachines',
      join(homeDir, 'Library', 'Java', 'JavaVirtualMachines'),
    ]) {
      for (const home of listJvmHomesInDir(dir, platform, existsSyncImpl, readdirSyncImpl)) {
        add(home);
      }
    }
  } else if (platform === 'linux') {
    for (const dir of ['/usr/lib/jvm', join(homeDir, '.jdks')]) {
      for (const home of listJvmHomesInDir(dir, platform, existsSyncImpl, readdirSyncImpl)) {
        add(home);
      }
    }
  }

  return candidates;
}

export function resolveJdk21Home(deps = {}) {
  const candidates = listJdkCandidateHomes(deps);
  for (const candidate of candidates) {
    if (readJavaMajorVersion(candidate, deps) === 21) {
      return candidate;
    }
  }
  throw new Error(
    'JDK 21 is required by Capacitor 7 Android builds. Install it on macOS with `brew install openjdk@21` or set JAVA_HOME to a JDK 21 installation.',
  );
}

export function parseLocalPropertiesSdkDir(content) {
  if (!content) return null;
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#') || line.startsWith('!')) continue;
    const match = line.match(/^sdk\.dir\s*=\s*(.+)$/);
    if (!match) continue;
    return match[1]
      .trim()
      .replace(/\\:/g, ':')
      .replace(/\\\\/g, '\\');
  }
  return null;
}

export function formatLocalProperties(sdkDir) {
  const normalized = sdkDir.replace(/\\/g, '\\\\').replace(/^([A-Za-z]):/, '$1\\:');
  return `# Auto-generated by scripts/build-mobile-apk.mjs\nsdk.dir=${normalized}\n`;
}

export function resolveAndroidSdkDir({
  env = process.env,
  platform = process.platform,
  homeDir = homedir(),
  androidDir = defaultAndroidDir,
  existsSyncImpl = existsSync,
  readFileSyncImpl = readFileSync,
} = {}) {
  const candidates = [];
  const add = (dir) => {
    const trimmed = dir?.trim();
    if (trimmed && !candidates.includes(trimmed)) {
      candidates.push(trimmed);
    }
  };

  add(env.ANDROID_HOME);
  add(env.ANDROID_SDK_ROOT);

  const localPropertiesPath = join(androidDir, 'local.properties');
  if (existsSyncImpl(localPropertiesPath)) {
    const existing = parseLocalPropertiesSdkDir(readFileSyncImpl(localPropertiesPath, 'utf8'));
    add(existing);
  }

  if (platform === 'darwin') {
    add(join(homeDir, 'Library', 'Android', 'sdk'));
    add('/opt/homebrew/share/android-commandlinetools');
  } else if (platform === 'linux') {
    add(join(homeDir, 'Android', 'Sdk'));
    add('/opt/android-sdk');
  } else if (platform === 'win32' && env.LOCALAPPDATA) {
    add(join(env.LOCALAPPDATA, 'Android', 'Sdk'));
  }

  for (const candidate of candidates) {
    if (existsSyncImpl(candidate)) {
      return candidate;
    }
  }

  throw new Error(
    'Android SDK not found. Set ANDROID_HOME or install Android SDK in ~/Library/Android/sdk.',
  );
}

export function ensureLocalProperties({
  androidDir = defaultAndroidDir,
  sdkDir,
  existsSyncImpl = existsSync,
  readFileSyncImpl = readFileSync,
  writeFileSyncImpl = writeFileSync,
}) {
  const localPropertiesPath = join(androidDir, 'local.properties');
  if (existsSyncImpl(localPropertiesPath)) {
    const existing = parseLocalPropertiesSdkDir(readFileSyncImpl(localPropertiesPath, 'utf8'));
    if (existing && existsSyncImpl(existing)) {
      return { path: localPropertiesPath, written: false, sdkDir: existing };
    }
  }
  writeFileSyncImpl(localPropertiesPath, formatLocalProperties(sdkDir), 'utf8');
  return { path: localPropertiesPath, written: true, sdkDir };
}

export function parseCliArgs(argv) {
  let skipSync = false;
  let help = false;
  let release = false;
  let version = '';
  let outPath = '';
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--skip-sync') skipSync = true;
    else if (arg === '--help' || arg === '-h') help = true;
    else if (arg === '--release') release = true;
    else if (arg === '--version' && argv[i + 1]) {
      version = argv[i + 1].replace(/^v/i, '').trim();
      i += 1;
    } else if (arg === '--out' && argv[i + 1]) {
      outPath = argv[i + 1].trim();
      i += 1;
    }
  }
  return { skipSync, help, release, version, outPath };
}

function runCommandOrThrow(command, args, { cwd, env }) {
  const result = spawnSync(command, args, {
    cwd,
    env,
    stdio: 'inherit',
  });
  if (result.error) {
    throw result.error;
  }
  if (result.status !== 0) {
    throw new Error(`Command failed (${result.status}): ${command} ${args.join(' ')}`);
  }
}

export function buildGradleInvocation(
  androidDir = defaultAndroidDir,
  platform = process.platform,
  { release = false } = {},
) {
  const task = release ? 'assembleRelease' : 'assembleDebug';
  if (platform === 'win32') {
    return {
      command: join(androidDir, 'gradlew.bat'),
      args: [task],
    };
  }
  return {
    command: 'sh',
    args: [join(androidDir, 'gradlew'), task],
  };
}

function readPackageVersion() {
  try {
    const pkg = JSON.parse(readFileSync(join(repoRoot, 'package.json'), 'utf8'));
    if (typeof pkg.version === 'string' && pkg.version.trim()) return pkg.version.trim();
  } catch {
    // Fallback below.
  }
  return '0.1.0';
}

export function buildMobileDebugApk({
  skipSync = false,
  release = false,
  version = '',
  outPath = '',
} = {}) {
  if (release) {
    const keystorePath = process.env.ANDROID_KEYSTORE_PATH?.trim();
    if (
      !keystorePath ||
      !existsSync(keystorePath) ||
      !process.env.ANDROID_KEYSTORE_PASSWORD ||
      !process.env.ANDROID_KEY_ALIAS ||
      !process.env.ANDROID_KEY_PASSWORD
    ) {
      throw new Error(
        'Signed release APK requires ANDROID_KEYSTORE_PATH (existing file), ANDROID_KEYSTORE_PASSWORD, ANDROID_KEY_ALIAS, and ANDROID_KEY_PASSWORD.',
      );
    }
  }

  const jdk21Home = resolveJdk21Home();
  const sdkDir = resolveAndroidSdkDir();
  const localProps = ensureLocalProperties({ androidDir: defaultAndroidDir, sdkDir });
  const versionName = (version || process.env.BUDDY_VERSION_NAME || readPackageVersion()).replace(/^v/i, '');
  const versionCode = computeAndroidVersionCode(versionName);

  process.stdout.write(`Using JDK 21: ${jdk21Home}\n`);
  process.stdout.write(
    `Using Android SDK: ${localProps.sdkDir}${localProps.written ? ' (wrote local.properties)' : ''}\n`,
  );
  process.stdout.write(
    `Building Buddy Android ${release ? 'RELEASE (signed)' : 'DEBUG'} v${versionName} (versionCode ${versionCode})\n`,
  );

  const buildEnv = {
    ...process.env,
    JAVA_HOME: jdk21Home,
    ANDROID_HOME: localProps.sdkDir,
    ANDROID_SDK_ROOT: localProps.sdkDir,
    BUDDY_VERSION_NAME: versionName,
    BUDDY_VERSION_CODE: String(versionCode),
  };

  if (!skipSync) {
    const pnpmCmd = process.platform === 'win32' ? 'pnpm.cmd' : 'pnpm';
    runCommandOrThrow(pnpmCmd, ['--filter', '@opc/mobile', 'cap:sync'], {
      cwd: repoRoot,
      env: buildEnv,
    });
  }

  const gradleCmd = buildGradleInvocation(defaultAndroidDir, process.platform, { release });
  runCommandOrThrow(gradleCmd.command, gradleCmd.args, {
    cwd: defaultAndroidDir,
    env: buildEnv,
  });

  const builtApkPath = join(defaultAndroidDir, release ? releaseApkRelativePath : debugApkRelativePath);
  if (!existsSync(builtApkPath) || statSync(builtApkPath).size === 0) {
    throw new Error(`Expected APK output missing or empty: ${builtApkPath}`);
  }

  let finalApkPath = builtApkPath;
  if (outPath) {
    finalApkPath = resolve(repoRoot, outPath);
    mkdirSync(dirname(finalApkPath), { recursive: true });
    copyFileSync(builtApkPath, finalApkPath);
  }

  const sizeMb = (statSync(finalApkPath).size / (1024 * 1024)).toFixed(2);
  process.stdout.write(`\nAPK ready (${sizeMb} MB):\n${finalApkPath}\n`);
  return { apkPath: finalApkPath, versionName, versionCode, jdk21Home, sdkDir: localProps.sdkDir };
}

function runCli() {
  const { skipSync, help, release, version, outPath } = parseCliArgs(process.argv.slice(2));
  if (help) {
    process.stdout.write(
      'Usage: node scripts/build-mobile-apk.mjs [--skip-sync] [--release] [--version X.Y.Z] [--out path.apk]\n' +
        'Builds apps/mobile Android debug or signed release APK using JDK 21 and Android SDK.\n',
    );
    return;
  }
  buildMobileDebugApk({ skipSync, release, version, outPath });
}

const isEntrypoint =
  process.argv[1] && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url));

if (isEntrypoint) {
  runCli();
}
