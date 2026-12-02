import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PiSkillHost } from './host';
import {
  extractTarGz,
  extractZip,
  normalizeSkillMarkdown,
  normalizeSkillSlug,
  parseSkillSource,
  SkillInstallerService,
} from './installer';
import { splitFrontmatter } from './scanner';

let root: string;
let userData: string;
let bundledDir: string;
let workspace: string;

beforeEach(() => {
  root = mkdtempSync(path.join(os.tmpdir(), 'buddy-skill-installer-test-'));
  userData = path.join(root, 'userData');
  bundledDir = path.join(root, 'bundled');
  workspace = path.join(root, 'workspace');
  mkdirSync(userData, { recursive: true });
  mkdirSync(bundledDir, { recursive: true });
  mkdirSync(workspace, { recursive: true });
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

function createTarHeader(entryPath: string, size: number, typeFlag = '0'): Buffer {
  const header = Buffer.alloc(512, 0);
  const nameBuf = Buffer.from(entryPath, 'utf8');
  nameBuf.copy(header, 0, 0, Math.min(nameBuf.length, 100));
  Buffer.from('0000644\0', 'ascii').copy(header, 100);
  Buffer.from('0000000\0', 'ascii').copy(header, 108);
  Buffer.from('0000000\0', 'ascii').copy(header, 116);
  Buffer.from(`${size.toString(8).padStart(11, '0')}\0`, 'ascii').copy(header, 124);
  Buffer.from('00000000000\0', 'ascii').copy(header, 136);
  header.fill(0x20, 148, 156);
  header[156] = typeFlag.charCodeAt(0);
  Buffer.from('ustar\0', 'ascii').copy(header, 257);
  Buffer.from('00', 'ascii').copy(header, 263);

  let sum = 0;
  for (let i = 0; i < 512; i += 1) sum += header[i]!;
  Buffer.from(`${sum.toString(8).padStart(6, '0')}\0 `, 'ascii').copy(header, 148);
  return header;
}

function buildTarGz(entries: Array<{ name: string; content?: string | Buffer; typeFlag?: string }>): Buffer {
  const blocks: Buffer[] = [];
  for (const entry of entries) {
    const data = entry.content === undefined
      ? Buffer.alloc(0)
      : typeof entry.content === 'string'
        ? Buffer.from(entry.content, 'utf8')
        : entry.content;
    const typeFlag = entry.typeFlag ?? '0';

    if (Buffer.byteLength(entry.name, 'utf8') > 99) {
      const paxLine = `path=${entry.name}\n`;
      const rawLen = Buffer.byteLength(paxLine, 'utf8');
      let totalLen = rawLen + String(rawLen).length + 1;
      if (String(totalLen).length !== String(rawLen).length) {
        totalLen = rawLen + String(totalLen).length + 1;
      }
      const paxPayload = Buffer.from(`${totalLen} ${paxLine}`, 'utf8');
      blocks.push(createTarHeader('PaxHeader/long', paxPayload.length, 'x'));
      blocks.push(paxPayload);
      const paxPad = (512 - (paxPayload.length % 512)) % 512;
      if (paxPad > 0) blocks.push(Buffer.alloc(paxPad, 0));
    }

    blocks.push(createTarHeader(entry.name, data.length, typeFlag));
    if (data.length > 0) {
      blocks.push(data);
      const pad = (512 - (data.length % 512)) % 512;
      if (pad > 0) blocks.push(Buffer.alloc(pad, 0));
    }
  }
  blocks.push(Buffer.alloc(1024, 0));
  return zlib.gzipSync(Buffer.concat(blocks));
}

function crc32(buf: Buffer): number {
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i += 1) {
    crc ^= buf[i]!;
    for (let j = 0; j < 8; j += 1) {
      crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function buildZip(entries: Array<{ name: string; content: string | Buffer }>): Buffer {
  const localParts: Buffer[] = [];
  const cdParts: Buffer[] = [];
  let offset = 0;

  for (const entry of entries) {
    const nameBuf = Buffer.from(entry.name, 'utf8');
    const raw = typeof entry.content === 'string' ? Buffer.from(entry.content, 'utf8') : entry.content;
    const compressed = zlib.deflateRawSync(raw);
    const checksum = crc32(raw);

    const local = Buffer.alloc(30 + nameBuf.length);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(8, 8);
    local.writeUInt32LE(checksum, 14);
    local.writeUInt32LE(compressed.length, 18);
    local.writeUInt32LE(raw.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    nameBuf.copy(local, 30);
    localParts.push(local, compressed);

    const cd = Buffer.alloc(46 + nameBuf.length);
    cd.writeUInt32LE(0x02014b50, 0);
    cd.writeUInt16LE(20, 4);
    cd.writeUInt16LE(20, 6);
    cd.writeUInt16LE(8, 10);
    cd.writeUInt32LE(checksum, 16);
    cd.writeUInt32LE(compressed.length, 20);
    cd.writeUInt32LE(raw.length, 24);
    cd.writeUInt16LE(nameBuf.length, 28);
    cd.writeUInt32LE(offset, 42);
    nameBuf.copy(cd, 46);
    cdParts.push(cd);

    offset += local.length + compressed.length;
  }

  const cdBuffer = Buffer.concat(cdParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(cdBuffer.length, 12);
  eocd.writeUInt32LE(offset, 16);

  return Buffer.concat([...localParts, cdBuffer, eocd]);
}

describe('parseSkillSource & normalization helpers', () => {
  it('parses GitHub URLs, skills.sh URLs, raw URLs, shorthands, and workspace paths', () => {
    expect(parseSkillSource('https://github.com/anthropics/skills/tree/main/skills/frontend-design')).toEqual({
      kind: 'github',
      owner: 'anthropics',
      repo: 'skills',
      ref: 'main',
      subpath: 'skills/frontend-design',
    });
    expect(parseSkillSource('https://github.com/acme/repo/blob/v1.0/my-skill/SKILL.md')).toEqual({
      kind: 'github',
      owner: 'acme',
      repo: 'repo',
      ref: 'v1.0',
      subpath: 'my-skill',
    });
    expect(parseSkillSource('https://raw.githubusercontent.com/acme/repo/refs/heads/main/skills/lint/SKILL.md')).toEqual({
      kind: 'github',
      owner: 'acme',
      repo: 'repo',
      ref: 'refs/heads/main',
      subpath: 'skills/lint',
    });
    expect(parseSkillSource('https://skills.sh/anthropics/skills/frontend-design')).toEqual({
      kind: 'github',
      owner: 'anthropics',
      repo: 'skills',
      skillHint: 'frontend-design',
    });
    expect(parseSkillSource('openai/skills@gh-fix-ci')).toEqual({
      kind: 'github',
      owner: 'openai',
      repo: 'skills',
      skillHint: 'gh-fix-ci',
    });
    expect(parseSkillSource('netease')).toEqual({
      kind: 'github',
      owner: 'NetEase',
      repo: 'skills',
    });
    expect(parseSkillSource('https://example.com/custom/SKILL.md')).toEqual({
      kind: 'raw-skill-md',
      url: 'https://example.com/custom/SKILL.md',
      skillHint: 'custom',
    });

    mkdirSync(path.join(workspace, 'work', 'local-skill'), { recursive: true });
    expect(parseSkillSource('work/local-skill', workspace)).toEqual({
      kind: 'local-dir',
      dirPath: path.join(workspace, 'work', 'local-skill'),
    });
    expect(() => parseSkillSource('/etc/passwd', workspace)).toThrow(/当前会话工作区/);
  });

  it('normalizes slugs and SKILL.md frontmatter cleanly for CustomSkillStore', () => {
    expect(normalizeSkillSlug('Frontend_Design v2!')).toBe('frontend-design-v2');
    expect(normalizeSkillSlug('CON')).toBe('skill-con');

    const normalized = normalizeSkillMarkdown('# My Skill\n\nHelpful workflow for code review.', 'my-skill');
    const parsed = splitFrontmatter(normalized);
    expect(parsed.frontmatter.name).toBe('my-skill');
    expect(parsed.frontmatter.description).toContain('Helpful workflow');
    expect(parsed.body).toContain('# My Skill');
  });
});

describe('SkillInstallerService', () => {
  it('lists and installs skills from GitHub tarballs into Buddy custom store enabled by default', async () => {
    const repoTarGz = buildTarGz([
      {
        name: 'anthropics-skills-deadbeef/skills/Frontend_Design/SKILL.md',
        content: '---\nname: Frontend_Design\ndescription: Build bold UI layouts.\n---\nUse expressive typography.',
      },
      {
        name: 'anthropics-skills-deadbeef/skills/Frontend_Design/references/very-long-directory-segment-for-pax-testing-1234567890-1234567890/guide.md',
        content: 'Typography guide',
      },
      {
        name: 'anthropics-skills-deadbeef/skills/Frontend_Design/.git/config',
        content: '[core]\n',
      },
      {
        name: 'anthropics-skills-deadbeef/skills/Frontend_Design/link-escape',
        typeFlag: '2',
      },
      {
        name: 'anthropics-skills-deadbeef/skills/api-tester/SKILL.md',
        content: '---\nname: api-tester\ndescription: Verify REST endpoints.\n---\nRun curl checks.',
      },
    ]);

    const fakeNetwork = {
      fetch: vi.fn(async (url: string | URL | Request) => {
        if (String(url).includes('codeload.github.com/anthropics/skills/tar.gz/')) {
          return new Response(new Uint8Array(repoTarGz), { status: 200 });
        }
        return new Response('not found', { status: 404 });
      }),
    };

    const host = new PiSkillHost({
      userDataDir: userData,
      bundledDir,
      reservedNames: ['skill-installer', 'ppt-master'],
    });
    const onChanged = vi.fn();
    host.subscribe(onChanged);

    const installer = new SkillInstallerService({ host, network: fakeNetwork });

    // 1. Listing discovers both skills and reports installed=false initially.
    const listed = await installer.listInstallable({ source: 'anthropics/skills' });
    expect(listed.skills.map((s) => s.name)).toEqual(['api-tester', 'frontend-design']);
    expect(listed.skills.every((s) => !s.installed)).toBe(true);

    // 2. Installing from a multi-skill repo without specifying a skill returns candidates.
    const ambiguous = await installer.install({ source: 'anthropics/skills' });
    expect(ambiguous.status).toBe('multiple');
    if (ambiguous.status === 'multiple') {
      expect(ambiguous.candidates).toHaveLength(2);
    }

    // 3. Installing via skills.sh URL installs into Buddy store, strips junk/symlinks, enables by default, and notifies UI.
    const installed = await installer.install({
      source: 'https://skills.sh/anthropics/skills/frontend-design',
    });
    expect(installed.status).toBe('installed');
    if (installed.status === 'installed') {
      expect(installed.skill).toMatchObject({
        id: 'custom:frontend-design',
        name: 'frontend-design',
        scope: 'custom',
        enabled: true,
        files: 1,
      });
    }
    expect(onChanged).toHaveBeenCalledTimes(1);
    expect(host.enabled().map((s) => s.name)).toContain('frontend-design');

    // Verify PAX long path reference survived and `.git` / symlink were stripped.
    const staged = host.stageCustom(workspace, 'frontend-design');
    const guidePath = path.join(
      workspace,
      staged.sourceDir,
      'references',
      'very-long-directory-segment-for-pax-testing-1234567890-1234567890',
      'guide.md',
    );
    expect(readFileSync(guidePath, 'utf8')).toBe('Typography guide');

    // 4. Duplicate install without overwrite rejects; overwrite re-enables a previously disabled skill.
    host.setEnabled('custom:frontend-design', false);
    expect(host.enabled().map((s) => s.name)).not.toContain('frontend-design');
    await expect(
      installer.install({ source: 'anthropics/skills@frontend-design' }),
    ).rejects.toThrow(/已存在/);

    const overwritten = await installer.install({
      source: 'anthropics/skills@frontend-design',
      overwrite: true,
    });
    expect(overwritten.status).toBe('updated');
    if (overwritten.status === 'updated') {
      expect(overwritten.skill.enabled).toBe(true);
    }
    expect(host.enabled().map((s) => s.name)).toContain('frontend-design');

    // 5. Reserved built-in names are rejected unless renamed via `name`.
    await expect(
      installer.install({ source: 'anthropics/skills@api-tester', name: 'ppt-master' }),
    ).rejects.toThrow(/保留/);
  });

  it('installs from local workspace ZIP archives and raw SKILL.md URLs while blocking traversal', async () => {
    const zipBuffer = buildZip([
      {
        name: 'my-zip-skill/SKILL.md',
        content: '---\nname: zip-helper\ndescription: Helps unpack stuff.\n---\nStep 1: verify.',
      },
      {
        name: 'my-zip-skill/scripts/run.py',
        content: 'print("ok")\n',
      },
    ]);
    const zipFile = path.join(workspace, 'uploads', 'my-zip-skill.zip');
    mkdirSync(path.dirname(zipFile), { recursive: true });
    writeFileSync(zipFile, zipBuffer);

    const fakeNetwork = {
      fetch: vi.fn(async (url: string | URL | Request) => {
        if (String(url) === 'https://example.com/skills/quick-note/SKILL.md') {
          return new Response('# Quick Note\n\nCapture crisp meeting takeaways.', { status: 200 });
        }
        return new Response('not found', { status: 404 });
      }),
    };

    const host = new PiSkillHost({ userDataDir: userData, bundledDir });
    const installer = new SkillInstallerService({ host, network: fakeNetwork });

    const fromZip = await installer.install({
      source: 'uploads/my-zip-skill.zip',
      workspace,
    });
    expect(fromZip.status).toBe('installed');
    if (fromZip.status === 'installed') {
      expect(fromZip.skill).toMatchObject({
        name: 'zip-helper',
        enabled: true,
        files: 1,
      });
    }

    const fromRaw = await installer.install({
      source: 'https://example.com/skills/quick-note/SKILL.md',
    });
    expect(fromRaw.status).toBe('installed');
    if (fromRaw.status === 'installed') {
      expect(fromRaw.skill).toMatchObject({
        name: 'quick-note',
        enabled: true,
      });
    }

    // Traversal archives are strictly rejected.
    const evilZip = buildZip([{ name: '../escape.txt', content: 'nope' }]);
    expect(() => extractZip(evilZip, workspace)).toThrow(/不安全路径/);

    const evilTar = buildTarGz([{ name: '../../escape.txt', content: 'nope' }]);
    expect(() => extractTarGz(evilTar, workspace)).toThrow(/不安全路径/);
  });
});
