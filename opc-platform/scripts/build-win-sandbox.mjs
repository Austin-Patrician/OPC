#!/usr/bin/env node
/**
 * Compiles Buddy's Windows NT Restricted Token sandbox helper
 * (`apps/main/src/sandbox/win/OpcWinSandbox.cs` -> `resources/sandbox/opc-win-sandbox.exe`)
 * using the built-in .NET Framework 4.x C# compiler (`csc.exe`) shipped with every Windows 10/11 OS.
 *
 * No-op on macOS and Linux. Skips recompilation when the output binary matches the source hash.
 */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const appRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const sourcePath = join(appRoot, 'apps', 'main', 'src', 'sandbox', 'win', 'OpcWinSandbox.cs');
const outDir = join(appRoot, 'resources', 'sandbox');
const outputPath = join(outDir, 'opc-win-sandbox.exe');
const hashPath = join(outDir, '.build-hash');

function findCsc() {
  const sysRoot = process.env.SystemRoot || 'C:\\Windows';
  const candidates = [
    join(sysRoot, 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe'),
    join(sysRoot, 'Microsoft.NET', 'Framework', 'v4.0.30319', 'csc.exe'),
  ];
  return candidates.find((candidate) => existsSync(candidate));
}

export function buildWindowsSandbox({ force = false } = {}) {
  if (process.platform !== 'win32') {
    return { skipped: true, reason: `non-windows (${process.platform})` };
  }
  if (!existsSync(sourcePath)) {
    throw new Error(`Windows sandbox source missing: ${sourcePath}`);
  }

  const sourceHash = createHash('sha256').update(readFileSync(sourcePath)).digest('hex');
  if (
    !force &&
    existsSync(outputPath) &&
    existsSync(hashPath) &&
    readFileSync(hashPath, 'utf8').trim() === sourceHash
  ) {
    return { skipped: true, outputPath, hash: sourceHash };
  }

  const csc = findCsc();
  if (!csc) {
    throw new Error('Could not find built-in Windows csc.exe (.NET Framework 4.x)');
  }

  mkdirSync(outDir, { recursive: true });
  execFileSync(
    csc,
    [
      '/nologo',
      '/optimize+',
      '/platform:x64',
      '/target:exe',
      '/warnaserror+',
      `/out:${outputPath}`,
      sourcePath,
    ],
    { stdio: 'inherit', windowsHide: true },
  );
  writeFileSync(hashPath, `${sourceHash}\n`, 'utf8');
  return { skipped: false, outputPath, hash: sourceHash };
}

const isEntrypoint =
  process.argv[1] && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url));

if (isEntrypoint) {
  const force = process.argv.includes('--force');
  const result = buildWindowsSandbox({ force });
  if (result.skipped) {
    process.stdout.write(
      result.outputPath
        ? `opc-win-sandbox.exe up to date (${result.hash.slice(0, 12)})\n`
        : `Skipping Windows sandbox build (${result.reason})\n`,
    );
  } else {
    process.stdout.write(`Built ${result.outputPath} (${result.hash.slice(0, 12)})\n`);
  }
}
