import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { buildMacUpdateManifestYaml } from './generate-mac-update-manifest.mjs';
import { verifyUnpackedDirectory } from './verify-packaged-assets.mjs';

const tempDirs = [];

function makeTempDir(prefix) {
  const dir = mkdtempSync(path.join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function writeFixtureFile(baseDir, relPath, content = 'fixture') {
  const fullPath = path.join(baseDir, relPath);
  mkdirSync(path.dirname(fullPath), { recursive: true });
  writeFileSync(fullPath, content);
  return fullPath;
}

function populateCompleteResources(resourcesDir) {
  writeFixtureFile(resourcesDir, 'app.asar', 'asar-payload');
  writeFixtureFile(resourcesDir, 'app.asar.unpacked/out/main/watchdog.js', '// watchdog');
  writeFixtureFile(
    resourcesDir,
    'app.asar.unpacked/out/main/spreadsheetWorker.js',
    '// spreadsheet',
  );
  writeFixtureFile(
    resourcesDir,
    'app.asar.unpacked/node_modules/better-sqlite3/build/Release/better_sqlite3.node',
    'node-addon',
  );
  writeFixtureFile(
    resourcesDir,
    'app.asar.unpacked/node_modules/sqlite-vec-darwin-arm64/vec0.dylib',
    'vec-lib',
  );
  writeFixtureFile(resourcesDir, 'ocr/manifest.json', '{}');
  writeFixtureFile(resourcesDir, 'ocr/models/det.onnx', 'onnx');
  writeFixtureFile(resourcesDir, 'ocr/ort/ort.wasm', 'wasm');
  writeFixtureFile(resourcesDir, 'relay/buddy-relay.mjs', '// relay');
  writeFixtureFile(resourcesDir, 'relay/manifest.json', '{"version":"0.1.0"}');
  writeFixtureFile(resourcesDir, 'brand/icon.png', 'png');
  writeFixtureFile(resourcesDir, 'brand/icon.ico', 'ico');
  writeFixtureFile(resourcesDir, 'skill-packs/office-pdf/SKILL.md', '# pdf');
  writeFixtureFile(resourcesDir, 'skills/video-production/SKILL.md', '# video');
  writeFixtureFile(resourcesDir, 'skills/skill-creator/SKILL.md', '# skill creator');
  writeFixtureFile(resourcesDir, 'skills/skill-creator/LICENSE.txt', 'Apache-2.0');
  writeFixtureFile(resourcesDir, 'skills/skill-installer/SKILL.md', '# skill installer');
  writeFixtureFile(resourcesDir, 'skills/skill-installer/LICENSE.txt', 'Apache-2.0');
  for (const [name, license] of [
    ['storage-analyzer', 'MIT'],
    ['file-organizer', 'Apache-2.0'],
    ['humanizer-zh', 'MIT'],
    ['contract-reader', 'MIT'],
    ['travel-planner', 'MIT'],
    ['photo-privacy-helper', 'MIT'],
  ]) {
    writeFixtureFile(resourcesDir, `skills/${name}/SKILL.md`, `# ${name}`);
    writeFixtureFile(resourcesDir, `skills/${name}/LICENSE.txt`, license);
  }
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

describe('verifyUnpackedDirectory', () => {
  it('passes complete macOS, Windows, and Linux unpacked layouts', () => {
    const macRoot = makeTempDir('buddy-mac-');
    const macResources = path.join(macRoot, 'Buddy.app', 'Contents', 'Resources');
    populateCompleteResources(macResources);
    writeFixtureFile(macResources, 'brand/trayTemplate.png', 'png');
    writeFixtureFile(macResources, 'brand/trayTemplate@2x.png', 'png');
    const macResult = verifyUnpackedDirectory(macRoot);
    expect(macResult.found.platform).toBe('darwin');
    expect(macResult.failed).toHaveLength(0);

    const winRoot = makeTempDir('buddy-win-');
    writeFixtureFile(winRoot, 'Buddy.exe', 'mz');
    const winResources = path.join(winRoot, 'resources');
    populateCompleteResources(winResources);
    writeFixtureFile(winResources, 'sandbox/opc-win-sandbox.exe', 'mz');
    const winResult = verifyUnpackedDirectory(winRoot);
    expect(winResult.found.platform).toBe('win32');
    expect(winResult.failed).toHaveLength(0);

    const linuxRoot = makeTempDir('buddy-linux-');
    writeFixtureFile(linuxRoot, 'buddy', 'elf');
    populateCompleteResources(path.join(linuxRoot, 'resources'));
    const linuxResult = verifyUnpackedDirectory(linuxRoot);
    expect(linuxResult.found.platform).toBe('linux');
    expect(linuxResult.failed).toHaveLength(0);
  });

  it('flags missing OCR models, missing native SQLite libraries, and leaked __pycache__', () => {
    const linuxRoot = makeTempDir('buddy-bad-');
    writeFixtureFile(linuxRoot, 'buddy', 'elf');
    const resources = path.join(linuxRoot, 'resources');
    populateCompleteResources(resources);

    rmSync(path.join(resources, 'ocr', 'models'), { recursive: true, force: true });
    rmSync(
      path.join(resources, 'app.asar.unpacked', 'node_modules', 'sqlite-vec-darwin-arm64'),
      { recursive: true, force: true },
    );
    writeFixtureFile(resources, 'skill-packs/office-pdf/__pycache__/tool.cpython-312.pyc', 'pyc');

    const result = verifyUnpackedDirectory(linuxRoot);
    const failedNames = result.failed.map(([name]) => name);
    expect(failedNames).toEqual([
      'native SQLite addons',
      'OCR assets',
      'skills & pycache filter',
    ]);

    const winMissingSandbox = makeTempDir('buddy-win-nosb-');
    writeFixtureFile(winMissingSandbox, 'Buddy.exe', 'mz');
    populateCompleteResources(path.join(winMissingSandbox, 'resources'));
    const winMissingResult = verifyUnpackedDirectory(winMissingSandbox);
    expect(winMissingResult.failed.map(([name]) => name)).toEqual(['windows sandbox helper']);
  });
});

describe('buildMacUpdateManifestYaml', () => {
  it('merges arm64 and x64 dmg/zip checksums into a valid latest-mac.yml', async () => {
    const dir = makeTempDir('buddy-mac-manifest-');
    const fixtures = [
      ['Buddy-0.2.0-mac-arm64.dmg', 'arm64-dmg-bytes'],
      ['Buddy-0.2.0-mac-arm64.zip', 'arm64-zip-bytes'],
      ['Buddy-0.2.0-mac-x64.dmg', 'x64-dmg-bytes'],
      ['Buddy-0.2.0-mac-x64.zip', 'x64-zip-bytes'],
    ];
    for (const [name, content] of fixtures) {
      writeFixtureFile(dir, name, content);
    }

    const yaml = await buildMacUpdateManifestYaml({ releaseDir: dir, version: 'v0.2.0' });
    const expectedPrimaryHash = createHash('sha512').update('x64-zip-bytes').digest('base64');

    expect(yaml).toContain('version: 0.2.0');
    expect(yaml).toContain('  - url: Buddy-0.2.0-mac-arm64.zip');
    expect(yaml).toContain('  - url: Buddy-0.2.0-mac-x64.zip');
    expect(yaml).toContain('  - url: Buddy-0.2.0-mac-arm64.dmg');
    expect(yaml).toContain('  - url: Buddy-0.2.0-mac-x64.dmg');
    expect(yaml).toContain('path: Buddy-0.2.0-mac-x64.zip');
    expect(yaml).toContain(`sha512: ${expectedPrimaryHash}`);
  });

  it('throws when any required arch/format installer is missing', async () => {
    const dir = makeTempDir('buddy-mac-incomplete-');
    writeFixtureFile(dir, 'Buddy-0.2.0-mac-arm64.dmg', 'a');
    writeFixtureFile(dir, 'Buddy-0.2.0-mac-arm64.zip', 'b');

    await expect(
      buildMacUpdateManifestYaml({ releaseDir: dir, version: '0.2.0' }),
    ).rejects.toThrow(/x64\.zip/);
  });
});
