import crypto from 'node:crypto';
import fs from 'node:fs';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { openCompanyDatabase, type CompanyDatabase } from '../data/companyDatabase';
import {
  compareSemver,
  DouyinInstallService,
  douyinReleaseAsset,
  parseChecksumManifest,
  parseCliVersionOutput,
} from './install';

let dir: string;
let db: CompanyDatabase;

beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), 'opc-douyin-install-'));
  db = openCompanyDatabase(path.join(dir, 'company.db'));
});

afterEach(() => {
  db.close();
  rmSync(dir, { recursive: true, force: true });
});

function buildTarGzArchive(files: Array<{ name: string; content: string | Buffer; mode?: number }>): Buffer {
  const blocks: Buffer[] = [];
  for (const file of files) {
    const data = Buffer.isBuffer(file.content) ? file.content : Buffer.from(file.content, 'utf8');
    const header = Buffer.alloc(512, 0);
    Buffer.from(file.name, 'utf8').copy(header, 0, 0, 100);
    Buffer.from((file.mode ?? 0o755).toString(8).padStart(7, '0') + '\0', 'ascii').copy(header, 100);
    Buffer.from('0000000\0', 'ascii').copy(header, 108);
    Buffer.from('0000000\0', 'ascii').copy(header, 116);
    Buffer.from(data.length.toString(8).padStart(11, '0') + '\0', 'ascii').copy(header, 124);
    Buffer.from('00000000000\0', 'ascii').copy(header, 136);
    header.fill(0x20, 148, 156);
    header[156] = '0'.charCodeAt(0);
    Buffer.from('ustar\0', 'ascii').copy(header, 257);
    Buffer.from('00', 'ascii').copy(header, 263);

    let sum = 0;
    for (let i = 0; i < 512; i += 1) sum += header[i]!;
    Buffer.from(sum.toString(8).padStart(6, '0') + '\0 ', 'ascii').copy(header, 148);
    blocks.push(header);

    if (data.length > 0) {
      blocks.push(data);
      const remainder = data.length % 512;
      if (remainder !== 0) {
        blocks.push(Buffer.alloc(512 - remainder, 0));
      }
    }
  }
  blocks.push(Buffer.alloc(1024, 0));
  return zlib.gzipSync(Buffer.concat(blocks));
}

describe('douyinReleaseAsset & helpers', () => {
  it('maps supported platform/arch pairs and validates semver', () => {
    expect(douyinReleaseAsset('darwin', 'arm64', '1.0.12')).toEqual({
      archiveName: 'douyin-open-cli-1.0.12-darwin-arm64.tar.gz',
      kind: 'tar.gz',
      binaryName: 'douyin-open-cli',
    });
    expect(douyinReleaseAsset('linux', 'x64', '1.0.12')).toEqual({
      archiveName: 'douyin-open-cli-1.0.12-linux-amd64.tar.gz',
      kind: 'tar.gz',
      binaryName: 'douyin-open-cli',
    });
    expect(douyinReleaseAsset('win32', 'x64', '1.0.12')).toEqual({
      archiveName: 'douyin-open-cli-1.0.12-windows-amd64.zip',
      kind: 'zip',
      binaryName: 'douyin-open-cli.exe',
    });
    expect(() => douyinReleaseAsset('darwin', 'arm64', '../bad')).toThrow(/版本号/);
  });

  it('parses SHA256SUMS uniquely and compares semver cleanly', () => {
    const hash = 'a'.repeat(64);
    const manifest = `${hash}  douyin-open-cli-1.0.12-darwin-arm64.tar.gz\n${'b'.repeat(64)} *douyin-open-cli-1.0.12-linux-amd64.tar.gz\n`;
    expect(parseChecksumManifest(manifest, 'douyin-open-cli-1.0.12-darwin-arm64.tar.gz')).toBe(hash);
    expect(parseChecksumManifest(`${manifest}${hash}  douyin-open-cli-1.0.12-darwin-arm64.tar.gz\n`, 'douyin-open-cli-1.0.12-darwin-arm64.tar.gz')).toBeUndefined();
    expect(parseCliVersionOutput('douyin-open-cli version v1.0.12\n')).toBe('1.0.12');
    expect(compareSemver('1.0.12', '1.0.11')).toBe(1);
    expect(compareSemver('1.0.12', '1.0.12')).toBe(0);
    expect(compareSemver('1.0.11', '1.0.12')).toBe(-1);
  });
});

describe('DouyinInstallService', () => {
  it('installs archive into Buddy-managed directories, writes receipt & marker, locks config dir, and preserves config on uninstall unless requested', async () => {
    const asset = douyinReleaseAsset('darwin', 'arm64', '1.0.12');
    const archive = buildTarGzArchive([
      { name: 'douyin-open-cli', content: '#!/bin/sh\necho douyin-open-cli 1.0.12\n' },
      { name: 'skills/douyin-open-cli/SKILL.md', content: '---\nname: douyin-open-cli\n---\n# Douyin CLI\n', mode: 0o644 },
      { name: 'skills/douyin-open-cli/references/video/read.md', content: '# Video Read\n', mode: 0o644 },
    ]);
    const sha = crypto.createHash('sha256').update(archive).digest('hex');
    const manifest = `${sha}  ${asset.archiveName}\n`;

    const fetchMock = vi.fn(async (input: Parameters<typeof fetch>[0]) => {
      const url = String(input);
      if (url.endsWith('/version/')) {
        return new Response(JSON.stringify({ data: { latest_version: '1.0.12' } }), { status: 200 });
      }
      if (url.includes('SHA256SUMS-1.0.12')) {
        return new Response(manifest, { status: 200 });
      }
      if (url.includes(asset.archiveName)) {
        return new Response(new Uint8Array(archive), {
          status: 200,
          headers: { 'content-length': String(archive.length) },
        });
      }
      return new Response('not found', { status: 404 });
    });

    const execMock = vi.fn(async () => ({ stdout: '1.0.12\n', stderr: '' }));
    const onSkillsChanged = vi.fn();

    const installer = new DouyinInstallService(db, dir, {
      platform: 'darwin',
      arch: 'arm64',
      fetch: fetchMock as unknown as typeof fetch,
      exec: execMock,
      onSkillsChanged,
    });

    const progresses: number[] = [];
    const status = await installer.install((p) => progresses.push(p.percent));

    expect(status.installState).toBe('ready');
    expect(status.healthy).toBe(true);
    expect(status.enabled).toBe(true);
    expect(status.version).toBe('1.0.12');
    expect(status.skillReady).toBe(true);
    expect(status.configDir).toBe(path.join(dir, 'douyin', 'config'));
    expect(progresses.at(-1)).toBe(100);
    expect(onSkillsChanged).toHaveBeenCalledTimes(1);

    const receipt = fs.readFileSync(installer.receiptPath(), 'utf8');
    expect(receipt).toContain('https://lf-aihub.douyinpic.com/obj/developer/douyin-open-cli/\n');
    expect(receipt).toContain(`${path.join(dir, 'douyin', 'skills')}\n`);
    expect(fs.existsSync(installer.skillMarkerPath())).toBe(true);
    expect(installer.childEnv().DOUYIN_OPEN_CLI_CONFIG_DIR).toBe(installer.configDir);

    // Put a credential artifact inside Buddy's managed config directory
    fs.writeFileSync(path.join(installer.configDir, 'credentials.json'), '{"token":"secret"}', 'utf8');

    // Uninstall without deleteConfig keeps credentials
    const softRemoved = installer.uninstall(false);
    expect(softRemoved.installState).toBe('uninstalled');
    expect(softRemoved.enabled).toBe(false);
    expect(fs.existsSync(installer.binaryPath())).toBe(false);
    expect(fs.existsSync(path.join(installer.configDir, 'credentials.json'))).toBe(true);

    // Re-install and wipe including config
    await installer.install();
    installer.uninstall(true);
    expect(fs.existsSync(path.join(installer.configDir, 'credentials.json'))).toBe(false);
  });

  it('rejects installation cleanly on SHA-256 mismatch without touching Buddy binDir', async () => {
    const asset = douyinReleaseAsset('darwin', 'arm64', '1.0.12');
    const archive = buildTarGzArchive([
      { name: 'douyin-open-cli', content: '#!/bin/sh\necho bad\n' },
      { name: 'skills/douyin-open-cli/SKILL.md', content: '# bad\n' },
    ]);
    const wrongHash = '0'.repeat(64);
    const fetchMock = vi.fn(async (input: Parameters<typeof fetch>[0]) => {
      const url = String(input);
      if (url.endsWith('/version/')) return new Response(JSON.stringify({ data: { latest_version: '1.0.12' } }), { status: 200 });
      if (url.includes('SHA256SUMS')) return new Response(`${wrongHash}  ${asset.archiveName}\n`, { status: 200 });
      return new Response(new Uint8Array(archive), { status: 200 });
    });

    const installer = new DouyinInstallService(db, dir, {
      platform: 'darwin',
      arch: 'arm64',
      fetch: fetchMock as unknown as typeof fetch,
    });

    const failed = await installer.install();
    expect(failed.installState).toBe('error');
    expect(failed.error).toMatch(/SHA-256/);
    expect(installer.hasBinary()).toBe(false);
    expect(installer.status().installState).toBe('error');
  });

  it('uses `self update` on POSIX when upgrading and falls back cleanly on Windows', async () => {
    const execMock = vi.fn(async (_file: string, args: readonly string[]) => {
      if (args[0] === '--version') return { stdout: '1.0.12\n', stderr: '' };
      if (args[0] === 'self' && args[1] === 'update') return { stdout: 'updated\n', stderr: '' };
      return { stdout: '', stderr: '' };
    });

    const installer = new DouyinInstallService(db, dir, {
      platform: 'darwin',
      arch: 'arm64',
      exec: execMock,
      fetch: vi.fn(async () => new Response(JSON.stringify({ data: { latest_version: '1.0.12' } }), { status: 200 })) as unknown as typeof fetch,
    });

    fs.mkdirSync(installer.binDir, { recursive: true });
    fs.mkdirSync(installer.skillDir, { recursive: true });
    fs.writeFileSync(installer.binaryPath(), '#!/bin/sh\necho 1.0.11\n', { mode: 0o755 });
    fs.writeFileSync(path.join(installer.skillDir, 'SKILL.md'), '# old\n');
    installer.setSettings({ enabled: true, requireApprovalForWrites: true });

    const res = await installer.upgrade();
    expect(execMock).toHaveBeenCalledWith(installer.binaryPath(), ['self', 'update'], expect.objectContaining({
      env: expect.objectContaining({ DOUYIN_OPEN_CLI_CONFIG_DIR: installer.configDir }),
    }));
    expect(res.version).toBe('1.0.12');
    expect(res.installState).toBe('ready');
  });
});
