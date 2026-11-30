#!/usr/bin/env node
/**
 * Generates a unified `latest-mac.yml` update manifest across arm64 and x64
 * macOS release artifacts (`.zip` + `.dmg`) produced by separate CI runners.
 */
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { readdir, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

function argument(argv, name) {
  const index = argv.indexOf(name);
  if (index < 0 || !argv[index + 1]) {
    throw new Error(`Missing required argument ${name}`);
  }
  return argv[index + 1];
}

function optionalArgument(argv, name, fallback = '') {
  const index = argv.indexOf(name);
  return index < 0 || !argv[index + 1] ? fallback : argv[index + 1];
}

async function sha512File(filePath) {
  const hash = createHash('sha512');
  for await (const chunk of createReadStream(filePath)) {
    hash.update(chunk);
  }
  return hash.digest('base64');
}

export async function buildMacUpdateManifestYaml({ releaseDir, version, urlPrefix = '' }) {
  const cleanVersion = version.replace(/^v/i, '');
  const cleanPrefix = urlPrefix.replace(/^\/+|\/+$/g, '');
  const artifactUrl = (name) => (cleanPrefix ? `${cleanPrefix}/${name}` : name);

  const escapedVersion = cleanVersion.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const pattern = new RegExp(`^Buddy-${escapedVersion}-mac-(?:arm64|x64)\\.(?:zip|dmg)$`, 'i');
  const names = (await readdir(releaseDir))
    .filter((name) => pattern.test(name))
    .sort((left, right) => {
      const extensionOrder = Number(right.endsWith('.zip')) - Number(left.endsWith('.zip'));
      return extensionOrder || left.localeCompare(right);
    });

  const requiredSuffixes = ['arm64.zip', 'x64.zip', 'arm64.dmg', 'x64.dmg'];
  for (const suffix of requiredSuffixes) {
    if (!names.some((name) => name.endsWith(suffix))) {
      throw new Error(`Missing macOS release artifact ending in ${suffix}`);
    }
  }

  const files = [];
  for (const name of names) {
    const filePath = path.join(releaseDir, name);
    files.push({
      name,
      sha512: await sha512File(filePath),
      size: (await stat(filePath)).size,
    });
  }

  const primary =
    files.find((file) => file.name.endsWith('mac-x64.zip')) ??
    files.find((file) => file.name.endsWith('.zip'));
  if (!primary) {
    throw new Error('A macOS ZIP artifact is required');
  }

  const lines = [
    `version: ${cleanVersion}`,
    'files:',
    ...files.flatMap((file) => [
      `  - url: ${artifactUrl(file.name)}`,
      `    sha512: ${file.sha512}`,
      `    size: ${file.size}`,
    ]),
    `path: ${artifactUrl(primary.name)}`,
    `sha512: ${primary.sha512}`,
    `releaseDate: '${new Date().toISOString()}'`,
    '',
  ];
  return lines.join('\n');
}

async function runCli() {
  const argv = process.argv.slice(2);
  const releaseDir = path.resolve(argument(argv, '--release-dir'));
  const version = argument(argv, '--version');
  const outputPath = path.resolve(argument(argv, '--output'));
  const urlPrefix = optionalArgument(argv, '--url-prefix');

  const yaml = await buildMacUpdateManifestYaml({ releaseDir, version, urlPrefix });
  await writeFile(outputPath, yaml, 'utf8');
  process.stdout.write(`Generated ${outputPath}\n`);
}

const isEntrypoint =
  process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isEntrypoint) {
  await runCli();
}
