#!/usr/bin/env node
/**
 * Bundles `services/relay/src/server.ts` (and its sole runtime dependency `ws`)
 * into a single self-contained Node.js ESM file (`buddy-relay.mjs`) + `manifest.json`.
 *
 * The resulting ~100 KB file runs with zero `node_modules` and zero Docker pulls on
 * any Linux VPS with Node >= 20, and is embedded inside Buddy Desktop's extraResources
 * (`resources/relay/`) so Desktop can deploy/upgrade user VPSs directly over SFTP.
 *
 * Usage:
 *   node scripts/build-relay-bundle.mjs
 *   node scripts/build-relay-bundle.mjs --version 0.2.0 --out release --release-files
 */
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { builtinModules } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build as viteBuild } from 'vite';

const appRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const relayRoot = join(appRoot, 'services', 'relay');
const defaultOutDir = join(appRoot, 'resources', 'relay');

const NODE_EXTERNALS = new Set([
  ...builtinModules,
  ...builtinModules.map((mod) => `node:${mod}`),
  // Optional native performance addons dynamically required inside `ws` try/catch blocks.
  'bufferutil',
  'utf-8-validate',
]);

export function parseRelayBuildArgs(argv) {
  let version = '';
  let outDir = defaultOutDir;
  let releaseFiles = false;
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--version' && argv[i + 1]) {
      version = argv[i + 1].replace(/^v/i, '').trim();
      i += 1;
    } else if (arg === '--out' && argv[i + 1]) {
      outDir = resolve(appRoot, argv[i + 1]);
      i += 1;
    } else if (arg === '--release-files') {
      releaseFiles = true;
    }
  }
  return { version, outDir, releaseFiles };
}

function readDefaultVersion() {
  try {
    const rootPkg = JSON.parse(readFileSync(join(appRoot, 'package.json'), 'utf8'));
    if (typeof rootPkg.version === 'string' && rootPkg.version.trim()) {
      return rootPkg.version.trim();
    }
  } catch {
    // Fall back to relay package.json.
  }
  const relayPkg = JSON.parse(readFileSync(join(relayRoot, 'package.json'), 'utf8'));
  return String(relayPkg.version || '0.1.0').trim();
}

export async function buildRelayBundle({
  version = readDefaultVersion(),
  outDir = defaultOutDir,
  releaseFiles = false,
} = {}) {
  const cleanVersion = version.replace(/^v/i, '').trim() || readDefaultVersion();
  const entryPath = join(relayRoot, 'src', 'server.ts');
  if (!existsSync(entryPath)) {
    throw new Error(`Relay entry not found: ${entryPath}`);
  }

  mkdirSync(outDir, { recursive: true });
  const fileName = releaseFiles ? `buddy-relay-${cleanVersion}.mjs` : 'buddy-relay.mjs';

  await viteBuild({
    configFile: false,
    root: relayRoot,
    logLevel: 'silent',
    define: {
      __BUDDY_RELAY_VERSION__: JSON.stringify(cleanVersion),
    },
    resolve: {
      conditions: ['node'],
    },
    ssr: {
      noExternal: true,
      external: [...NODE_EXTERNALS],
    },
    build: {
      outDir,
      emptyOutDir: false,
      ssr: entryPath,
      target: 'node20',
      minify: true,
      sourcemap: false,
      rollupOptions: {
        external: (id) => NODE_EXTERNALS.has(id) || id.startsWith('node:'),
        output: {
          format: 'es',
          entryFileNames: fileName,
          codeSplitting: false,
        },
      },
    },
  });

  const bundlePath = join(outDir, fileName);
  if (!existsSync(bundlePath) || statSync(bundlePath).size === 0) {
    throw new Error(`Relay bundle output missing or empty: ${bundlePath}`);
  }

  const bundleBytes = readFileSync(bundlePath);
  const sha256 = createHash('sha256').update(bundleBytes).digest('hex');
  const sizeBytes = bundleBytes.byteLength;

  if (!releaseFiles) {
    const manifest = {
      version: cleanVersion,
      protocolVersion: 1,
      fileName,
      sha256,
      sizeBytes,
    };
    writeFileSync(join(outDir, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');
  } else {
    const installSrc = join(relayRoot, 'install.sh');
    if (existsSync(installSrc)) {
      copyFileSync(installSrc, join(outDir, 'buddy-relay-install.sh'));
    }
    const composeSrc = join(relayRoot, 'docker-compose.yml');
    if (existsSync(composeSrc)) {
      copyFileSync(composeSrc, join(outDir, 'buddy-relay-docker-compose.yml'));
    }
  }

  return {
    version: cleanVersion,
    bundlePath,
    sha256,
    sizeBytes,
  };
}

const isEntrypoint =
  process.argv[1] && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url));

if (isEntrypoint) {
  const args = parseRelayBuildArgs(process.argv.slice(2));
  void buildRelayBundle({
    ...(args.version ? { version: args.version } : {}),
    outDir: args.outDir,
    releaseFiles: args.releaseFiles,
  }).then((res) => {
    const kb = (res.sizeBytes / 1024).toFixed(1);
    process.stdout.write(
      `[relay-bundle] built v${res.version} (${kb} KB, sha256:${res.sha256.slice(0, 12)}) -> ${res.bundlePath}\n`,
    );
  });
}
