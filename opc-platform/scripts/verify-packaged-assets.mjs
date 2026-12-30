#!/usr/bin/env node
/**
 * Verifies unpacked Electron desktop builds before installers are uploaded.
 *
 * Ensures ASAR, unpacked main-process workers, native SQLite addons, OCR models
 * & WASM runtime, brand icons, and bundled skills are present without Python
 * bytecode caches (`__pycache__` / `.pyc`).
 *
 * Usage:
 *   node scripts/verify-packaged-assets.mjs release/mac-arm64
 *   node scripts/verify-packaged-assets.mjs [--release <dir>]
 */
import { existsSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const appRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const LINUX_EXECUTABLE = 'buddy';

function locateUnpackedResources(targetDir, label) {
  if (!existsSync(targetDir)) return undefined;
  const entries = readdirSync(targetDir, { withFileTypes: true });

  const macApp = entries.find((entry) => entry.isDirectory() && entry.name.endsWith('.app'));
  if (macApp) {
    const resources = join(targetDir, macApp.name, 'Contents', 'Resources');
    if (existsSync(resources)) return { resources, label, platform: 'darwin' };
  }

  const winExe = entries.find(
    (entry) =>
      entry.isFile() &&
      entry.name.toLowerCase().endsWith('.exe') &&
      !entry.name.toLowerCase().startsWith('uninst'),
  );
  if (winExe && existsSync(join(targetDir, 'resources'))) {
    return { resources: join(targetDir, 'resources'), label, platform: 'win32' };
  }

  if (existsSync(join(targetDir, LINUX_EXECUTABLE)) && existsSync(join(targetDir, 'resources'))) {
    return { resources: join(targetDir, 'resources'), label, platform: 'linux' };
  }

  return undefined;
}

function collectFiles(directory, predicate) {
  if (!existsSync(directory)) return [];
  const matches = [];
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const fullPath = join(directory, entry.name);
    if (entry.isDirectory()) {
      matches.push(...collectFiles(fullPath, predicate));
    } else if (!predicate || predicate(entry.name, fullPath)) {
      matches.push(fullPath);
    }
  }
  return matches;
}

function checkAppAsar(resources) {
  const asarPath = join(resources, 'app.asar');
  if (!existsSync(asarPath) || statSync(asarPath).size === 0) {
    return { ok: false, detail: 'resources/app.asar missing or empty' };
  }
  return { ok: true, detail: `app.asar (${statSync(asarPath).size} bytes)` };
}

function checkUnpackedWorkers(resources) {
  const unpackedMain = join(resources, 'app.asar.unpacked', 'out', 'main');
  const required = ['watchdog.js', 'spreadsheetWorker.js'];
  const missing = required.filter((name) => !existsSync(join(unpackedMain, name)));
  if (missing.length > 0) {
    return { ok: false, detail: `missing unpacked workers: ${missing.join(', ')}` };
  }
  return { ok: true, detail: required.join(', ') };
}

function checkNativeModules(resources) {
  const nodeModules = join(resources, 'app.asar.unpacked', 'node_modules');
  const sqliteNodes = collectFiles(
    join(nodeModules, 'better-sqlite3'),
    (name) => name.endsWith('.node'),
  );
  if (sqliteNodes.length === 0) {
    return { ok: false, detail: 'better-sqlite3 native .node binary missing in app.asar.unpacked' };
  }

  if (!existsSync(nodeModules)) {
    return { ok: false, detail: 'app.asar.unpacked/node_modules missing' };
  }
  const vecDirs = readdirSync(nodeModules, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && entry.name.startsWith('sqlite-vec'))
    .map((entry) => join(nodeModules, entry.name));
  const vecLibs = vecDirs.flatMap((dir) =>
    collectFiles(dir, (name) => /\.(dll|dylib|so|node)$/i.test(name)),
  );
  if (vecLibs.length === 0) {
    return { ok: false, detail: 'sqlite-vec native extension (vec0) missing in app.asar.unpacked' };
  }
  return {
    ok: true,
    detail: `better-sqlite3 (${sqliteNodes.length} .node), sqlite-vec (${vecLibs.length} native lib)`,
  };
}

function checkOcrAssets(resources) {
  const ocrRoot = join(resources, 'ocr');
  const manifest = join(ocrRoot, 'manifest.json');
  const models = collectFiles(join(ocrRoot, 'models'));
  const ort = collectFiles(join(ocrRoot, 'ort'));
  if (!existsSync(manifest) || models.length === 0 || ort.length === 0) {
    return {
      ok: false,
      detail: `incomplete OCR assets (manifest=${existsSync(manifest)}, models=${models.length}, ort=${ort.length})`,
    };
  }
  return { ok: true, detail: `${models.length} models + ${ort.length} ORT runtime files` };
}

function checkRelayBundle(resources) {
  const relayDir = join(resources, 'relay');
  const bundlePath = join(relayDir, 'buddy-relay.mjs');
  const manifestPath = join(relayDir, 'manifest.json');
  if (!existsSync(bundlePath) || statSync(bundlePath).size === 0 || !existsSync(manifestPath)) {
    return {
      ok: false,
      detail: `incomplete relay bundle (bundle=${existsSync(bundlePath)}, manifest=${existsSync(manifestPath)})`,
    };
  }
  return { ok: true, detail: `buddy-relay.mjs (${statSync(bundlePath).size} bytes)` };
}

function checkBrandIcons(resources, platform) {
  const brandDir = join(resources, 'brand');
  const required = ['icon.png', 'icon.ico'];
  if (platform === 'darwin') required.push('trayTemplate.png', 'trayTemplate@2x.png');
  const missing = required.filter((name) => !existsSync(join(brandDir, name)));
  if (missing.length > 0) {
    return { ok: false, detail: `missing brand icons: ${missing.join(', ')}` };
  }
  return { ok: true, detail: required.join(', ') };
}

function checkSkillsAndCaches(resources) {
  const skillPacks = collectFiles(join(resources, 'skill-packs'));
  const skills = collectFiles(join(resources, 'skills'));
  if (skillPacks.length === 0 || skills.length === 0) {
    return {
      ok: false,
      detail: `missing bundled skills (skill-packs=${skillPacks.length}, skills=${skills.length})`,
    };
  }
  for (const bundledSkill of [
    'skill-creator',
    'skill-installer',
    'storage-analyzer',
    'file-organizer',
    'humanizer-zh',
    'contract-reader',
    'travel-planner',
    'photo-privacy-helper',
  ]) {
    for (const file of ['SKILL.md', 'LICENSE.txt']) {
      if (!existsSync(join(resources, 'skills', bundledSkill, file))) {
        return { ok: false, detail: `missing bundled ${bundledSkill}/${file}` };
      }
    }
  }

  let cacheCount = 0;
  let pycCount = 0;
  const walk = (dir) => {
    if (!existsSync(dir)) return;
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const child = join(dir, entry.name);
      if (entry.isDirectory()) {
        if (entry.name === '__pycache__') cacheCount += 1;
        walk(child);
      } else if (entry.name.endsWith('.pyc')) {
        pycCount += 1;
      }
    }
  };
  walk(join(resources, 'skill-packs'));
  walk(join(resources, 'skills'));

  if (cacheCount > 0 || pycCount > 0) {
    return { ok: false, detail: `found ${cacheCount} __pycache__ dirs / ${pycCount} .pyc files` };
  }
  return { ok: true, detail: `${skillPacks.length} skill-pack files, ${skills.length} skill files` };
}

function checkWindowsSandboxHelper(resources, platform) {
  if (platform !== 'win32') {
    return { ok: true, detail: `not required on ${platform}` };
  }
  const helperPath = join(resources, 'sandbox', 'opc-win-sandbox.exe');
  if (!existsSync(helperPath) || statSync(helperPath).size === 0) {
    return { ok: false, detail: 'resources/sandbox/opc-win-sandbox.exe missing or empty' };
  }
  return { ok: true, detail: `opc-win-sandbox.exe (${statSync(helperPath).size} bytes)` };
}

export function verifyUnpackedDirectory(targetDir, label = targetDir) {
  const found = locateUnpackedResources(targetDir, label);
  if (!found) {
    throw new Error(`No unpacked Buddy application found under ${label}`);
  }
  const checks = [
    ['app.asar', checkAppAsar(found.resources)],
    ['unpacked workers', checkUnpackedWorkers(found.resources)],
    ['native SQLite addons', checkNativeModules(found.resources)],
    ['OCR assets', checkOcrAssets(found.resources)],
    ['relay bundle', checkRelayBundle(found.resources)],
    ['brand icons', checkBrandIcons(found.resources, found.platform)],
    ['windows sandbox helper', checkWindowsSandboxHelper(found.resources, found.platform)],
    ['skills & pycache filter', checkSkillsAndCaches(found.resources)],
  ];
  const failed = checks.filter(([, result]) => !result.ok);
  return { found, checks, failed };
}

function resolveTargets(argv, baseDir = appRoot) {
  const requestedRoots = [];
  let releaseRoot = join(baseDir, 'release');
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === '--release' && argv[i + 1]) {
      releaseRoot = resolve(baseDir, argv[i + 1]);
      i += 1;
    } else {
      requestedRoots.push(argv[i]);
    }
  }

  if (requestedRoots.length > 0) {
    return requestedRoots.map((requested) => {
      const fullPath = resolve(baseDir, requested);
      const located = locateUnpackedResources(fullPath, requested);
      if (!located) {
        throw new Error(`No unpacked Buddy application found under ${requested}`);
      }
      return { targetDir: fullPath, label: requested };
    });
  }

  if (!existsSync(releaseRoot)) {
    throw new Error(`No ${releaseRoot} directory — build an unpacked target first`);
  }
  return readdirSync(releaseRoot, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => ({
      targetDir: join(releaseRoot, entry.name),
      label: `release/${entry.name}`,
    }))
    .filter(({ targetDir, label }) => locateUnpackedResources(targetDir, label) !== undefined);
}

function runCli() {
  const targets = resolveTargets(process.argv.slice(2));
  if (targets.length === 0) {
    throw new Error('No packaged Buddy application directories found under release/');
  }

  for (const { targetDir, label } of targets) {
    const { checks, failed } = verifyUnpackedDirectory(targetDir, label);
    for (const [name, result] of checks) {
      process.stdout.write(`${result.ok ? 'ok' : 'FAIL'}  ${name}: ${result.detail}\n`);
    }
    if (failed.length > 0) {
      throw new Error(
        `Packaged assets verification failed for ${label}: ${failed.map(([name]) => name).join(', ')}`,
      );
    }
    process.stdout.write(`Verified packaged assets for ${label}.\n`);
  }
}

const isEntrypoint =
  process.argv[1] && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url));

if (isEntrypoint) {
  runCli();
}
