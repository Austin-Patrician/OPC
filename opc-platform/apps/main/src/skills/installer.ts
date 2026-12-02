import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import type { PiSkillView } from '@opc/shared/ipc';
import type { NetworkClient } from '../network/networkClient';
import { isInside } from '../sandbox/policy';
import type { PiSkillHost } from './host';
import { splitFrontmatter } from './scanner';

const DEVICE_NAME = /^(?:con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])(?:\.|$)/i;
const VALID_SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const SKIP_DIR_NAMES = new Set(['.git', 'node_modules', '__pycache__', '.venv', 'venv']);
const SKIP_FILE_NAMES = new Set(['.ds_store', 'thumbs.db', 'desktop.ini']);

const MAX_DOWNLOAD_BYTES = 48 * 1024 * 1024;
const MAX_ARCHIVE_UNPACKED_BYTES = 96 * 1024 * 1024;
const MAX_ARCHIVE_ENTRIES = 6_000;
const MAX_DISCOVERY_DEPTH = 6;
const LIST_CACHE_TTL_MS = 5 * 60 * 1_000;

export const CURATED_SKILL_SOURCES = [
  {
    id: 'openai',
    label: 'OpenAI Skills (Curated)',
    owner: 'openai',
    repo: 'skills',
    subpath: 'skills/.curated',
  },
  {
    id: 'anthropic',
    label: 'Anthropic Skills',
    owner: 'anthropics',
    repo: 'skills',
    subpath: 'skills',
  },
] as const;

/**
 * Optional first-party external skill repository aliases.
 * Not bundled into Buddy's installer and not fetched by default `curated` listing,
 * keeping default prompt tokens and binary size minimal while enabling on-demand install.
 */
export const OPTIONAL_SKILL_SOURCES = [
  {
    id: 'netease',
    label: 'NetEase Cloud Music Skills',
    owner: 'NetEase',
    repo: 'skills',
  },
] as const;

export type ParsedSkillSource =
  | {
      kind: 'github';
      owner: string;
      repo: string;
      ref?: string;
      subpath?: string;
      skillHint?: string;
    }
  | { kind: 'raw-skill-md'; url: string; skillHint?: string }
  | { kind: 'remote-zip'; url: string }
  | { kind: 'remote-targz'; url: string }
  | { kind: 'local-dir'; dirPath: string }
  | { kind: 'local-zip'; filePath: string }
  | { kind: 'local-targz'; filePath: string };

export interface DiscoveredRemoteSkill {
  name: string;
  originalName: string;
  title?: string;
  summary?: string;
  description: string;
  repoPath: string;
  source: string;
  installed: boolean;
  enabled?: boolean;
}

export interface ListInstallableSkillsInput {
  source?: string;
  path?: string;
  ref?: string;
  query?: string;
}

export interface ListInstallableSkillsResult {
  sources: string[];
  skills: DiscoveredRemoteSkill[];
  warnings?: string[];
}

export interface InstallSkillInput {
  source: string;
  skill?: string;
  path?: string;
  name?: string;
  ref?: string;
  overwrite?: boolean;
  workspace?: string;
}

export type InstallSkillResult =
  | {
      status: 'installed' | 'updated';
      skill: PiSkillView;
      source: string;
      repoPath?: string;
    }
  | {
      status: 'multiple';
      source: string;
      candidates: DiscoveredRemoteSkill[];
    };

export interface SkillInstallerOptions {
  host: PiSkillHost;
  network?: Pick<NetworkClient, 'fetch'>;
  now?: () => number;
}

interface DiscoveredOnDisk {
  slug: string;
  originalName: string;
  title?: string;
  summary?: string;
  description: string;
  dir: string;
  repoPath: string;
  skillFileName: string;
}

function hasControlChar(value: string): boolean {
  for (let i = 0; i < value.length; i += 1) {
    if (value.charCodeAt(i) <= 0x1f) return true;
  }
  return false;
}

function portableName(name: string): boolean {
  return (
    name.length > 0 &&
    name !== '.' &&
    name !== '..' &&
    !hasControlChar(name) &&
    !/[\\/<>:"|?*]/.test(name) &&
    !/[. ]$/.test(name) &&
    !DEVICE_NAME.test(name)
  );
}

/** Normalizes any upstream skill name or folder slug into Buddy's strict kebab-case slug format. */
export function normalizeSkillSlug(raw: string): string {
  const cleaned = raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64)
    .replace(/-+$/g, '');

  if (!cleaned) return '';
  if (DEVICE_NAME.test(cleaned)) {
    return `skill-${cleaned}`.slice(0, 64).replace(/-+$/g, '');
  }
  return VALID_SLUG.test(cleaned) ? cleaned : '';
}

function formatFrontmatterScalar(value: string): string {
  return value.replace(/\r?\n/g, ' ').replace(/\s+/g, ' ').trim();
}

function fallbackDescription(body: string, name: string): string {
  const paragraph = body
    .split(/\r?\n\s*\r?\n/)
    .map((block) => block.trim())
    .find((block) => block.length > 0 && !block.startsWith('#') && !block.startsWith('```'));
  if (paragraph) {
    const clean = formatFrontmatterScalar(paragraph);
    if (clean) return clean.slice(0, 320);
  }
  return `Installed Buddy skill: ${name}.`;
}

/** Ensures `SKILL.md` satisfies `CustomSkillStore` invariants while preserving metadata and body. */
export function normalizeSkillMarkdown(raw: string, targetName: string): string {
  const { frontmatter, body } = splitFrontmatter(raw);
  const effectiveBody = body.trim() || `# ${targetName}\n\nFollow the instructions for ${targetName}.`;
  const description =
    formatFrontmatterScalar(frontmatter.description ?? '') ||
    fallbackDescription(effectiveBody, targetName);

  const headerLines: string[] = [
    '---',
    `name: ${targetName}`,
    `description: ${description}`,
  ];
  for (const [key, value] of Object.entries(frontmatter)) {
    if (key === 'name' || key === 'description') continue;
    const clean = formatFrontmatterScalar(value);
    if (!clean) continue;
    headerLines.push(`${key}: ${clean}`);
  }
  headerLines.push('---', '');
  return `${headerLines.join('\n')}${effectiveBody}\n`;
}

function normalizeRelativeSubpath(raw: string | undefined): string | undefined {
  if (!raw) return undefined;
  const segments = raw
    .trim()
    .replace(/\\/g, '/')
    .replace(/^\/+|\/+$/g, '')
    .split('/')
    .filter((segment) => segment && segment !== '.');
  if (segments.length === 0) return undefined;
  if (segments.some((segment) => segment === '..' || !portableName(segment))) {
    throw new Error(`技能子路径无效：${raw}`);
  }
  return segments.join('/');
}

function resolveWorkspaceTarget(workspace: string, rawSource: string): string | undefined {
  if (!rawSource || /^https?:\/\//i.test(rawSource) || path.win32.isAbsolute(rawSource)) {
    return undefined;
  }
  const segments = rawSource.split(/[\\/]+/).filter((segment) => segment && segment !== '.');
  if (segments.length === 0 || segments.some((segment) => segment === '..' || !portableName(segment))) {
    return undefined;
  }
  let root: string;
  try {
    root = fs.realpathSync(workspace);
  } catch {
    return undefined;
  }
  const candidate = path.join(root, ...segments);
  const stat = fs.lstatSync(candidate, { throwIfNoEntry: false });
  if (!stat || stat.isSymbolicLink()) return undefined;
  let realTarget: string;
  try {
    realTarget = fs.realpathSync(candidate);
  } catch {
    return undefined;
  }
  if (!isInside(root, realTarget)) return undefined;
  return realTarget;
}

/** Parses GitHub URLs, `skills.sh` URLs, shorthand `owner/repo[@skill]`, raw URLs, or workspace paths. */
export function parseSkillSource(rawSource: string, workspace?: string): ParsedSkillSource {
  const trimmed = rawSource.trim();
  if (!trimmed) {
    throw new Error('请提供要安装的技能来源（GitHub 链接、owner/repo、skills.sh 链接、URL 或工作区路径）。');
  }

  // 1. Check local workspace paths first so `work/my-skill` doesn't get misread as `owner/repo`.
  if (workspace) {
    const localTarget = resolveWorkspaceTarget(workspace, trimmed);
    if (localTarget) {
      const stat = fs.statSync(localTarget);
      if (stat.isDirectory()) return { kind: 'local-dir', dirPath: localTarget };
      const lower = localTarget.toLowerCase();
      if (lower.endsWith('.zip')) return { kind: 'local-zip', filePath: localTarget };
      if (lower.endsWith('.tar.gz') || lower.endsWith('.tgz')) {
        return { kind: 'local-targz', filePath: localTarget };
      }
      if (path.basename(lower) === 'skill.md') {
        return { kind: 'local-dir', dirPath: path.dirname(localTarget) };
      }
      throw new Error(`不支持的本地技能文件格式：${path.basename(localTarget)}（支持目录、.zip、.tar.gz 或 SKILL.md）`);
    }
  }

  // 2. Curated & optional catalog shortcuts.
  const lowered = trimmed.toLowerCase();
  const curated = CURATED_SKILL_SOURCES.find((item) => item.id === lowered);
  if (curated) {
    return {
      kind: 'github',
      owner: curated.owner,
      repo: curated.repo,
      subpath: curated.subpath,
    };
  }
  const optional = OPTIONAL_SKILL_SOURCES.find((item) => item.id === lowered);
  if (optional) {
    return {
      kind: 'github',
      owner: optional.owner,
      repo: optional.repo,
    };
  }

  // 3. HTTP(S) URLs.
  if (/^https?:\/\//i.test(trimmed)) {
    let parsed: URL;
    try {
      parsed = new URL(trimmed);
    } catch {
      throw new Error(`技能来源链接格式无效：${trimmed}`);
    }
    const host = parsed.hostname.toLowerCase();
    const parts = parsed.pathname.split('/').filter(Boolean).map((segment) => decodeURIComponent(segment));

    if (host === 'github.com' || host === 'www.github.com') {
      if (parts.length < 2) throw new Error(`GitHub 链接缺少仓库信息：${trimmed}`);
      const owner = parts[0]!;
      const repo = parts[1]!.replace(/\.git$/i, '');
      if (parts.length >= 4 && (parts[2] === 'tree' || parts[2] === 'blob')) {
        const ref = parts[3]!;
        let rest = parts.slice(4);
        if (parts[2] === 'blob' && rest.length > 0 && rest[rest.length - 1]!.toLowerCase() === 'skill.md') {
          rest = rest.slice(0, -1);
        }
        const subpath = normalizeRelativeSubpath(rest.join('/'));
        return {
          kind: 'github',
          owner,
          repo,
          ref,
          ...(subpath ? { subpath } : {}),
        };
      }
      return { kind: 'github', owner, repo };
    }

    if (host === 'raw.githubusercontent.com' && parts.length >= 4) {
      const owner = parts[0]!;
      const repo = parts[1]!;
      const usesRefsPrefix =
        parts[2] === 'refs' && (parts[3] === 'heads' || parts[3] === 'tags') && parts.length >= 6;
      const ref = usesRefsPrefix ? `${parts[2]}/${parts[3]}/${parts[4]}` : parts[2]!;
      let rest = usesRefsPrefix ? parts.slice(5) : parts.slice(3);
      if (rest.length > 0 && rest[rest.length - 1]!.toLowerCase() === 'skill.md') {
        rest = rest.slice(0, -1);
        const subpath = normalizeRelativeSubpath(rest.join('/'));
        return {
          kind: 'github',
          owner,
          repo,
          ref,
          ...(subpath ? { subpath } : {}),
        };
      }
    }

    if (host === 'skills.sh' || host === 'www.skills.sh') {
      if (parts.length < 2) throw new Error(`skills.sh 链接缺少仓库信息：${trimmed}`);
      const owner = parts[0]!;
      const repo = parts[1]!;
      const skillHint = parts[2];
      return {
        kind: 'github',
        owner,
        repo,
        ...(skillHint ? { skillHint } : {}),
      };
    }

    const lowerPath = parsed.pathname.toLowerCase();
    if (lowerPath.endsWith('.zip')) return { kind: 'remote-zip', url: parsed.toString() };
    if (lowerPath.endsWith('.tar.gz') || lowerPath.endsWith('.tgz')) {
      return { kind: 'remote-targz', url: parsed.toString() };
    }
    if (lowerPath.endsWith('/skill.md') || lowerPath === '/skill.md') {
      const parentSegment = parts.length >= 2 ? parts[parts.length - 2] : undefined;
      return {
        kind: 'raw-skill-md',
        url: parsed.toString(),
        ...(parentSegment ? { skillHint: parentSegment } : {}),
      };
    }

    throw new Error(
      `暂不支持直接解析该链接：${trimmed}。请提供 GitHub 仓库/目录链接、skills.sh 链接、SKILL.md 直链，或 .zip / .tar.gz 压缩包链接。`,
    );
  }

  // 4. Reject obvious local paths outside workspace instead of misinterpreting them as GitHub repos.
  if (path.win32.isAbsolute(trimmed) || trimmed.startsWith('.') || trimmed.startsWith('~')) {
    throw new Error('本地技能目录或压缩包必须位于当前会话工作区内，请先将文件放到工作区中再安装。');
  }

  // 5. GitHub shorthand: `owner/repo@skill`, `owner/repo`, `owner/repo/subpath`.
  const atMatch = /^([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)@([A-Za-z0-9_.-]+)$/.exec(trimmed);
  if (atMatch) {
    return {
      kind: 'github',
      owner: atMatch[1]!,
      repo: atMatch[2]!.replace(/\.git$/i, ''),
      skillHint: atMatch[3]!,
    };
  }

  const slashParts = trimmed.replace(/^\/+|\/+$/g, '').split('/').filter(Boolean);
  if (
    slashParts.length >= 2 &&
    /^[A-Za-z0-9_.-]+$/.test(slashParts[0]!) &&
    /^[A-Za-z0-9_.-]+$/.test(slashParts[1]!)
  ) {
    const owner = slashParts[0]!;
    const repo = slashParts[1]!.replace(/\.git$/i, '');
    const subpath = normalizeRelativeSubpath(slashParts.slice(2).join('/'));
    return {
      kind: 'github',
      owner,
      repo,
      ...(subpath ? { subpath } : {}),
    };
  }

  throw new Error(
    `无法识别技能来源「${trimmed}」。支持 GitHub URL、owner/repo、owner/repo@skill、skills.sh URL、SKILL.md 直链，或工作区内的目录 / .zip。`,
  );
}

function shouldSkipArchivePath(segments: readonly string[], isDir: boolean): boolean {
  for (let i = 0; i < segments.length; i += 1) {
    const seg = segments[i]!;
    const lower = seg.toLowerCase();
    const last = i === segments.length - 1;
    if ((!last || isDir) && SKIP_DIR_NAMES.has(lower)) return true;
    if (last && !isDir && (SKIP_FILE_NAMES.has(lower) || lower.endsWith('.pyc'))) return true;
  }
  return false;
}

function sanitizeArchiveRelativePath(rawName: string): string[] | null {
  const normalized = rawName.replace(/\\/g, '/').replace(/^\/+/, '');
  if (!normalized || normalized.includes('\0') || /^[A-Za-z]:/.test(normalized)) {
    return null;
  }
  const segments = normalized.split('/').filter((segment) => segment && segment !== '.');
  if (segments.length === 0) return null;
  if (segments.some((segment) => segment === '..')) {
    throw new Error(`压缩包包含不安全路径：${rawName}`);
  }
  return segments;
}

function decodeTarString(buf: Buffer, start: number, length: number): string {
  const slice = buf.subarray(start, start + length);
  const zero = slice.indexOf(0);
  return slice.subarray(0, zero === -1 ? slice.length : zero).toString('utf8');
}

function parseTarOctal(buf: Buffer, start: number, length: number): number {
  const text = decodeTarString(buf, start, length).trim();
  if (!text) return 0;
  const parsed = Number.parseInt(text, 8);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : 0;
}

function parsePaxHeaders(content: Buffer): Record<string, string> {
  const record: Record<string, string> = {};
  let offset = 0;
  while (offset < content.length) {
    const space = content.indexOf(0x20, offset);
    if (space === -1) break;
    const len = Number.parseInt(content.subarray(offset, space).toString('ascii'), 10);
    if (!Number.isFinite(len) || len <= 0 || offset + len > content.length) break;
    const line = content.subarray(space + 1, offset + len - 1).toString('utf8');
    const eq = line.indexOf('=');
    if (eq > 0) {
      record[line.slice(0, eq)] = line.slice(eq + 1);
    }
    offset += len;
  }
  return record;
}

/** Pure-Node POSIX ustar / PAX / GNU `.tar.gz` extractor with Tar-Slip and symlink protection. */
export function extractTarGz(archiveBuffer: Buffer, destDir: string): void {
  const tar = zlib.gunzipSync(archiveBuffer, { maxOutputLength: MAX_ARCHIVE_UNPACKED_BYTES });
  const root = fs.realpathSync(destDir);
  let offset = 0;
  let totalBytes = 0;
  let totalEntries = 0;
  let paxPath: string | undefined;
  let gnuLongName: string | undefined;

  while (offset + 512 <= tar.length) {
    const header = tar.subarray(offset, offset + 512);
    offset += 512;

    if (header.every((byte) => byte === 0)) break;

    const rawName = decodeTarString(header, 0, 100);
    const size = parseTarOctal(header, 124, 12);
    const typeFlag = String.fromCharCode(header[156] ?? 0);
    const prefix = decodeTarString(header, 345, 155);
    const dataEnd = offset + size;
    if (dataEnd > tar.length) {
      throw new Error('压缩包数据不完整或已损坏。');
    }
    const data = tar.subarray(offset, dataEnd);
    const paddedSize = Math.ceil(size / 512) * 512;
    offset += paddedSize;

    if (typeFlag === 'x') {
      const pax = parsePaxHeaders(data);
      if (pax.path) paxPath = pax.path;
      continue;
    }
    if (typeFlag === 'g') {
      continue;
    }
    if (typeFlag === 'L') {
      gnuLongName = data.toString('utf8').replace(/\0+$/, '');
      continue;
    }

    const entryPath = paxPath ?? gnuLongName ?? (prefix ? `${prefix}/${rawName}` : rawName);
    paxPath = undefined;
    gnuLongName = undefined;

    const isFile = typeFlag === '0' || typeFlag === '\0';
    const isDir = typeFlag === '5';
    if (!isFile && !isDir) {
      // Skip symlinks ('2'), hard links ('1'), FIFOs, devices safely.
      continue;
    }

    const segments = sanitizeArchiveRelativePath(entryPath);
    if (!segments || shouldSkipArchivePath(segments, isDir)) continue;
    if (segments.some((segment) => !portableName(segment))) continue;

    if (++totalEntries > MAX_ARCHIVE_ENTRIES) {
      throw new Error(`仓库文件数量超过上限（${MAX_ARCHIVE_ENTRIES}），请缩小到具体技能子目录。`);
    }

    const target = path.join(root, ...segments);
    if (!isInside(root, target)) {
      throw new Error(`压缩包路径越界：${entryPath}`);
    }

    if (isDir) {
      fs.mkdirSync(target, { recursive: true });
      continue;
    }

    totalBytes += data.byteLength;
    if (totalBytes > MAX_ARCHIVE_UNPACKED_BYTES) {
      throw new Error('压缩包解压后超过 64 MiB 上限。');
    }
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, data);
  }
}

/** Pure-Node `.zip` extractor (STORE & DEFLATE) with Zip-Slip and symlink protection. */
export function extractZip(archiveBuffer: Buffer, destDir: string): void {
  const root = fs.realpathSync(destDir);
  // Locate End of Central Directory (EOCD) signature 0x06054b50 from the tail.
  const minOffset = Math.max(0, archiveBuffer.length - 65_557);
  let eocdOffset = -1;
  for (let i = archiveBuffer.length - 22; i >= minOffset; i -= 1) {
    if (archiveBuffer.readUInt32LE(i) === 0x06054b50) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset === -1) {
    throw new Error('无效的 ZIP 压缩包（找不到目录尾签名）。');
  }

  const totalCdEntries = archiveBuffer.readUInt16LE(eocdOffset + 10);
  const cdOffset = archiveBuffer.readUInt32LE(eocdOffset + 16);
  let cursor = cdOffset;
  let totalBytes = 0;
  let extractedEntries = 0;

  for (let i = 0; i < totalCdEntries; i += 1) {
    if (cursor + 46 > archiveBuffer.length || archiveBuffer.readUInt32LE(cursor) !== 0x02014b50) {
      throw new Error('ZIP 中央目录损坏。');
    }
    const method = archiveBuffer.readUInt16LE(cursor + 10);
    const compressedSize = archiveBuffer.readUInt32LE(cursor + 20);
    const uncompressedSize = archiveBuffer.readUInt32LE(cursor + 24);
    const nameLength = archiveBuffer.readUInt16LE(cursor + 28);
    const extraLength = archiveBuffer.readUInt16LE(cursor + 30);
    const commentLength = archiveBuffer.readUInt16LE(cursor + 32);
    const externalAttr = archiveBuffer.readUInt32LE(cursor + 38);
    const localHeaderOffset = archiveBuffer.readUInt32LE(cursor + 42);
    const entryName = archiveBuffer.subarray(cursor + 46, cursor + 46 + nameLength).toString('utf8');
    cursor += 46 + nameLength + extraLength + commentLength;

    // Skip Unix symlinks safely.
    const unixMode = (externalAttr >>> 16) & 0o170000;
    if (unixMode === 0o120000) continue;

    const isDir = entryName.endsWith('/');
    const segments = sanitizeArchiveRelativePath(entryName);
    if (!segments || shouldSkipArchivePath(segments, isDir)) continue;
    if (segments.some((segment) => !portableName(segment))) continue;

    if (++extractedEntries > MAX_ARCHIVE_ENTRIES) {
      throw new Error(`压缩包文件数量超过上限（${MAX_ARCHIVE_ENTRIES}）。`);
    }

    const target = path.join(root, ...segments);
    if (!isInside(root, target)) {
      throw new Error(`ZIP 路径越界：${entryName}`);
    }

    if (isDir) {
      fs.mkdirSync(target, { recursive: true });
      continue;
    }

    if (
      localHeaderOffset + 30 > archiveBuffer.length ||
      archiveBuffer.readUInt32LE(localHeaderOffset) !== 0x04034b50
    ) {
      throw new Error(`ZIP 条目损坏：${entryName}`);
    }
    const localNameLen = archiveBuffer.readUInt16LE(localHeaderOffset + 26);
    const localExtraLen = archiveBuffer.readUInt16LE(localHeaderOffset + 28);
    const dataStart = localHeaderOffset + 30 + localNameLen + localExtraLen;
    if (dataStart + compressedSize > archiveBuffer.length) {
      throw new Error(`ZIP 条目数据超出文件范围：${entryName}`);
    }
    const compressed = archiveBuffer.subarray(dataStart, dataStart + compressedSize);

    let payload: Buffer;
    if (method === 0) {
      payload = compressed;
    } else if (method === 8) {
      payload = zlib.inflateRawSync(compressed, {
        maxOutputLength: Math.min(MAX_ARCHIVE_UNPACKED_BYTES, Math.max(uncompressedSize, 64 * 1024)),
      });
    } else {
      throw new Error(`ZIP 压缩方式不支持（method=${method}）：${entryName}`);
    }

    totalBytes += payload.byteLength;
    if (totalBytes > MAX_ARCHIVE_UNPACKED_BYTES) {
      throw new Error('ZIP 解压后超过 64 MiB 上限。');
    }

    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, payload);
  }
}

function unwrapSingleContainerDir(rootDir: string): string {
  const entries = fs
    .readdirSync(rootDir, { withFileTypes: true })
    .filter((entry) => !entry.name.startsWith('.') && entry.name !== '__MACOSX');
  if (entries.length !== 1 || !entries[0]!.isDirectory()) return rootDir;
  // Do not unwrap if the root itself already contains SKILL.md.
  const rootHasSkill = fs
    .readdirSync(rootDir, { withFileTypes: true })
    .some((entry) => entry.isFile() && entry.name.toLowerCase() === 'skill.md');
  if (rootHasSkill) return rootDir;
  return path.join(rootDir, entries[0]!.name);
}

function discoverSkillsOnDisk(repoRoot: string, subpath?: string): DiscoveredOnDisk[] {
  const realRoot = fs.realpathSync(repoRoot);
  let scanRoot = realRoot;
  if (subpath) {
    const candidate = path.join(realRoot, ...subpath.split('/'));
    if (!fs.existsSync(candidate) || !fs.statSync(candidate).isDirectory() || !isInside(realRoot, fs.realpathSync(candidate))) {
      throw new Error(`仓库中找不到指定目录：${subpath}`);
    }
    scanRoot = fs.realpathSync(candidate);
  }

  const found: DiscoveredOnDisk[] = [];
  const walk = (dir: string, depth: number) => {
    if (depth > MAX_DISCOVERY_DEPTH) return;
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }

    const skillEntry = entries.find(
      (entry) => entry.isFile() && entry.name.toLowerCase() === 'skill.md',
    );
    if (skillEntry) {
      const raw = fs.readFileSync(path.join(dir, skillEntry.name), 'utf8');
      const { frontmatter, body } = splitFrontmatter(raw);
      const originalName = (frontmatter.name ?? path.basename(dir)).trim() || path.basename(dir);
      const slug = normalizeSkillSlug(originalName) || normalizeSkillSlug(path.basename(dir));
      if (slug) {
        const repoPath = path.relative(realRoot, dir).split(path.sep).join('/') || '.';
        found.push({
          slug,
          originalName,
          ...(frontmatter.title?.trim() ? { title: frontmatter.title.trim() } : {}),
          ...(frontmatter.summary?.trim() ? { summary: frontmatter.summary.trim() } : {}),
          description:
            formatFrontmatterScalar(frontmatter.description ?? '') ||
            fallbackDescription(body, slug),
          dir,
          repoPath,
          skillFileName: skillEntry.name,
        });
      }
      // Do not recurse into nested subdirectories inside a skill folder (references/scripts/assets).
      return;
    }

    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      if (SKIP_DIR_NAMES.has(entry.name.toLowerCase())) continue;
      if (entry.name.startsWith('.') && entry.name !== '.curated' && entry.name !== '.system') {
        continue;
      }
      walk(path.join(dir, entry.name), depth + 1);
    }
  };

  walk(scanRoot, 0);
  return found.sort((a, b) => a.slug.localeCompare(b.slug));
}

function copySanitizedSkillTree(
  sourceDir: string,
  targetDir: string,
  targetName: string,
  skillFileName: string,
): void {
  const realSource = fs.realpathSync(sourceDir);
  fs.mkdirSync(targetDir, { recursive: true });

  const walk = (from: string, to: string, isTopLevel: boolean) => {
    const seenLower = new Set<string>();
    for (const entry of fs.readdirSync(from)) {
      const lower = entry.toLowerCase();
      const input = path.join(from, entry);
      const stat = fs.lstatSync(input);

      if (stat.isSymbolicLink()) continue;
      if (stat.isDirectory()) {
        if (SKIP_DIR_NAMES.has(lower) || !portableName(entry) || seenLower.has(lower)) continue;
        seenLower.add(lower);
        const nextTo = path.join(to, entry);
        fs.mkdirSync(nextTo, { recursive: true });
        walk(input, nextTo, false);
        continue;
      }
      if (!stat.isFile()) continue;
      if (SKIP_FILE_NAMES.has(lower) || lower.endsWith('.pyc')) continue;

      if (isTopLevel && entry === skillFileName) {
        const raw = fs.readFileSync(input, 'utf8');
        const normalized = normalizeSkillMarkdown(raw, targetName);
        fs.writeFileSync(path.join(to, 'SKILL.md'), normalized, 'utf8');
        seenLower.add('skill.md');
        continue;
      }

      if (!portableName(entry) || seenLower.has(lower)) continue;
      if (!isInside(realSource, fs.realpathSync(input))) continue;
      seenLower.add(lower);
      fs.copyFileSync(input, path.join(to, entry));
    }
  };

  walk(realSource, targetDir, true);
}

function selectCandidate(
  discovered: readonly DiscoveredOnDisk[],
  wantedRaw: string | undefined,
): DiscoveredOnDisk | undefined {
  if (discovered.length === 0) return undefined;
  if (!wantedRaw) {
    return discovered.length === 1 ? discovered[0] : undefined;
  }
  const wanted = wantedRaw.trim().toLowerCase();
  const wantedSlug = normalizeSkillSlug(wantedRaw);
  return (
    discovered.find((item) => item.slug === wantedSlug || item.originalName.toLowerCase() === wanted) ??
    discovered.find((item) => path.basename(item.repoPath).toLowerCase() === wanted) ??
    discovered.find((item) => item.repoPath.toLowerCase() === wanted.replace(/^\/+|\/+$/g, '')) ??
    (() => {
      const partial = discovered.filter(
        (item) =>
          item.slug.includes(wantedSlug || wanted) ||
          item.originalName.toLowerCase().includes(wanted),
      );
      return partial.length === 1 ? partial[0] : undefined;
    })()
  );
}

function makeTempDir(prefix: string): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function removeDirSafe(target: string): void {
  try {
    fs.rmSync(target, { recursive: true, force: true });
  } catch {
    // Ignore cleanup errors on locked Windows handles.
  }
}

/**
 * Fetches, inspects, sanitizes, and installs external Agent Skills directly into
 * Buddy's managed `CustomSkillStore` so they appear in the Skills list and start enabled.
 */
export class SkillInstallerService {
  private readonly host: PiSkillHost;
  private readonly fetchFn: (input: string, init?: RequestInit) => Promise<Response>;
  private readonly now: () => number;
  private readonly listCache = new Map<string, { at: number; skills: DiscoveredRemoteSkill[] }>();

  constructor(options: SkillInstallerOptions) {
    this.host = options.host;
    this.fetchFn = options.network
      ? (input, init) => options.network!.fetch(input, init, { purpose: 'tool', timeoutMs: 60_000 })
      : (input, init) => globalThis.fetch(input, init);
    this.now = options.now ?? (() => Date.now());
  }

  async listInstallable(input: ListInstallableSkillsInput = {}): Promise<ListInstallableSkillsResult> {
    const query = input.query?.trim().toLowerCase() ?? '';
    const requested = input.source?.trim();

    if (!requested || requested.toLowerCase() === 'curated') {
      const allSkills: DiscoveredRemoteSkill[] = [];
      const sources: string[] = [];
      const warnings: string[] = [];

      for (const catalog of CURATED_SKILL_SOURCES) {
        const label = `${catalog.owner}/${catalog.repo}/${catalog.subpath}`;
        sources.push(label);
        try {
          const items = await this.listFromGithub({
            owner: catalog.owner,
            repo: catalog.repo,
            subpath: catalog.subpath,
          });
          allSkills.push(...items);
        } catch (error) {
          warnings.push(`${catalog.label} 拉取失败：${error instanceof Error ? error.message : String(error)}`);
        }
      }

      if (allSkills.length === 0 && warnings.length > 0) {
        throw new Error(warnings.join('；'));
      }

      const filtered = this.decorateAndFilter(allSkills, query);
      return {
        sources,
        skills: filtered,
        ...(warnings.length > 0 ? { warnings } : {}),
      };
    }

    const parsed = parseSkillSource(requested);
    if (parsed.kind !== 'github') {
      throw new Error('浏览技能目录仅支持 GitHub 仓库、skills.sh 链接或内置精选别名（curated / openai / anthropic / netease）。');
    }

    const subpath = normalizeRelativeSubpath(input.path) ?? parsed.subpath;
    const ref = input.ref?.trim() || parsed.ref;
    const label = `${parsed.owner}/${parsed.repo}${subpath ? `/${subpath}` : ''}`;
    const items = await this.listFromGithub({
      owner: parsed.owner,
      repo: parsed.repo,
      ...(ref ? { ref } : {}),
      ...(subpath ? { subpath } : {}),
    });

    const effectiveQuery = query || parsed.skillHint?.toLowerCase() || '';
    return {
      sources: [label],
      skills: this.decorateAndFilter(items, effectiveQuery),
    };
  }

  async install(input: InstallSkillInput): Promise<InstallSkillResult> {
    const parsed = parseSkillSource(input.source, input.workspace);
    const tempRoot = makeTempDir('buddy-skill-installer-');
    try {
      const explicitSubpath = normalizeRelativeSubpath(input.path);
      const explicitRef = input.ref?.trim() || undefined;
      const requestedName = input.name?.trim()
        ? normalizeSkillSlug(input.name)
        : undefined;
      if (input.name?.trim() && !requestedName) {
        throw new Error('自定义技能名无效：请使用小写字母、数字和连字符（最多 64 个字符）。');
      }

      if (parsed.kind === 'raw-skill-md') {
        const response = await this.fetchBuffer(parsed.url, {
          Accept: 'text/plain, text/markdown, */*',
        });
        const rawMarkdown = response.toString('utf8');
        const { frontmatter } = splitFrontmatter(rawMarkdown);
        const derivedName =
          requestedName ||
          normalizeSkillSlug(frontmatter.name ?? '') ||
          normalizeSkillSlug(parsed.skillHint ?? '') ||
          'imported-skill';
        const stageDir = path.join(tempRoot, 'stage');
        const skillStageDir = path.join(stageDir, derivedName);
        fs.mkdirSync(skillStageDir, { recursive: true });
        fs.writeFileSync(
          path.join(skillStageDir, 'SKILL.md'),
          normalizeSkillMarkdown(rawMarkdown, derivedName),
          'utf8',
        );
        const installed = this.host.installCustom(stageDir, {
          name: derivedName,
          sourceDir: derivedName,
          overwrite: Boolean(input.overwrite),
        });
        return {
          status: installed.action,
          skill: installed.skill,
          source: parsed.url,
        };
      }

      let repoRoot: string;
      let sourceLabel: string;
      let subpath = explicitSubpath;
      let skillHint = input.skill?.trim() || undefined;

      if (parsed.kind === 'local-dir') {
        repoRoot = parsed.dirPath;
        sourceLabel = input.source;
      } else if (parsed.kind === 'local-zip') {
        const unpackDir = path.join(tempRoot, 'unpack');
        fs.mkdirSync(unpackDir, { recursive: true });
        extractZip(fs.readFileSync(parsed.filePath), unpackDir);
        repoRoot = unwrapSingleContainerDir(unpackDir);
        sourceLabel = input.source;
      } else if (parsed.kind === 'local-targz') {
        const unpackDir = path.join(tempRoot, 'unpack');
        fs.mkdirSync(unpackDir, { recursive: true });
        extractTarGz(fs.readFileSync(parsed.filePath), unpackDir);
        repoRoot = unwrapSingleContainerDir(unpackDir);
        sourceLabel = input.source;
      } else if (parsed.kind === 'remote-zip') {
        const unpackDir = path.join(tempRoot, 'unpack');
        fs.mkdirSync(unpackDir, { recursive: true });
        const zipBuf = await this.fetchBuffer(parsed.url);
        extractZip(zipBuf, unpackDir);
        repoRoot = unwrapSingleContainerDir(unpackDir);
        sourceLabel = parsed.url;
      } else if (parsed.kind === 'remote-targz') {
        const unpackDir = path.join(tempRoot, 'unpack');
        fs.mkdirSync(unpackDir, { recursive: true });
        const tarBuf = await this.fetchBuffer(parsed.url);
        extractTarGz(tarBuf, unpackDir);
        repoRoot = unwrapSingleContainerDir(unpackDir);
        sourceLabel = parsed.url;
      } else {
        const ref = explicitRef ?? parsed.ref;
        subpath = explicitSubpath ?? parsed.subpath;
        skillHint = skillHint ?? parsed.skillHint;
        const unpackDir = path.join(tempRoot, 'unpack');
        fs.mkdirSync(unpackDir, { recursive: true });
        const tarBuf = await this.downloadGithubTarball(parsed.owner, parsed.repo, ref);
        extractTarGz(tarBuf, unpackDir);
        repoRoot = unwrapSingleContainerDir(unpackDir);
        sourceLabel = `https://github.com/${parsed.owner}/${parsed.repo}`;
      }

      const discovered = discoverSkillsOnDisk(repoRoot, subpath);
      if (discovered.length === 0) {
        throw new Error(`未在来源（${sourceLabel}${subpath ? `/${subpath}` : ''}）中找到包含 SKILL.md 的技能。`);
      }

      const chosen = selectCandidate(discovered, skillHint);
      if (!chosen) {
        const candidates = this.decorateAndFilter(
          discovered.map((item) => ({
            name: item.slug,
            originalName: item.originalName,
            ...(item.title ? { title: item.title } : {}),
            ...(item.summary ? { summary: item.summary } : {}),
            description: item.description,
            repoPath: item.repoPath,
            source: sourceLabel,
            installed: false,
          })),
          '',
        );
        return {
          status: 'multiple',
          source: sourceLabel,
          candidates,
        };
      }

      const finalName = requestedName || chosen.slug;
      const stageRoot = path.join(tempRoot, 'stage');
      const targetDir = path.join(stageRoot, finalName);
      copySanitizedSkillTree(chosen.dir, targetDir, finalName, chosen.skillFileName);

      const installed = this.host.installCustom(stageRoot, {
        name: finalName,
        sourceDir: finalName,
        overwrite: Boolean(input.overwrite),
      });

      return {
        status: installed.action,
        skill: installed.skill,
        source: sourceLabel,
        repoPath: chosen.repoPath,
      };
    } finally {
      removeDirSafe(tempRoot);
    }
  }

  private async listFromGithub(input: {
    owner: string;
    repo: string;
    ref?: string;
    subpath?: string;
  }): Promise<DiscoveredRemoteSkill[]> {
    const cacheKey = `${input.owner}/${input.repo}@${input.ref ?? 'HEAD'}:${input.subpath ?? ''}`;
    const cached = this.listCache.get(cacheKey);
    if (cached && this.now() - cached.at < LIST_CACHE_TTL_MS) {
      return cached.skills;
    }

    const tempRoot = makeTempDir('buddy-skill-list-');
    try {
      const unpackDir = path.join(tempRoot, 'unpack');
      fs.mkdirSync(unpackDir, { recursive: true });
      const tarBuf = await this.downloadGithubTarball(input.owner, input.repo, input.ref);
      extractTarGz(tarBuf, unpackDir);
      const repoRoot = unwrapSingleContainerDir(unpackDir);
      const discovered = discoverSkillsOnDisk(repoRoot, input.subpath);
      const sourceUrl = `https://github.com/${input.owner}/${input.repo}`;
      const skills: DiscoveredRemoteSkill[] = discovered.map((item) => ({
        name: item.slug,
        originalName: item.originalName,
        ...(item.title ? { title: item.title } : {}),
        ...(item.summary ? { summary: item.summary } : {}),
        description: item.description,
        repoPath: item.repoPath,
        source: sourceUrl,
        installed: false,
      }));
      this.listCache.set(cacheKey, { at: this.now(), skills });
      return skills;
    } finally {
      removeDirSafe(tempRoot);
    }
  }

  private decorateAndFilter(
    skills: readonly DiscoveredRemoteSkill[],
    query: string,
  ): DiscoveredRemoteSkill[] {
    const existing = new Map(
      this.host.list().entries.map((entry) => [entry.name.toLowerCase(), entry]),
    );
    const decorated = skills.map((item) => {
      const matched = existing.get(item.name.toLowerCase());
      return {
        ...item,
        installed: Boolean(matched),
        ...(matched ? { enabled: matched.enabled } : {}),
      };
    });
    if (!query) return decorated;
    return decorated.filter(
      (item) =>
        item.name.toLowerCase().includes(query) ||
        item.originalName.toLowerCase().includes(query) ||
        item.description.toLowerCase().includes(query) ||
        item.repoPath.toLowerCase().includes(query),
    );
  }

  private async downloadGithubTarball(owner: string, repo: string, ref?: string): Promise<Buffer> {
    const urls = ref
      ? [
          `https://codeload.github.com/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/tar.gz/${encodeURIComponent(ref)}`,
          `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/tarball/${encodeURIComponent(ref)}`,
        ]
      : [
          `https://codeload.github.com/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/tar.gz/HEAD`,
          `https://codeload.github.com/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/tar.gz/refs/heads/main`,
          `https://codeload.github.com/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/tar.gz/refs/heads/master`,
          `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/tarball`,
        ];

    let lastError: unknown;
    for (const url of urls) {
      try {
        return await this.fetchBuffer(url);
      } catch (error) {
        lastError = error;
      }
    }
    throw new Error(
      `无法下载 GitHub 仓库 ${owner}/${repo}${ref ? `@${ref}` : ''}：${lastError instanceof Error ? lastError.message : String(lastError)}`,
    );
  }

  private async fetchBuffer(
    url: string,
    extraHeaders: Record<string, string> = {},
  ): Promise<Buffer> {
    const response = await this.fetchFn(url, {
      redirect: 'follow',
      headers: {
        'User-Agent': 'Buddy-Skill-Installer',
        ...extraHeaders,
      },
    });
    if (!response.ok) {
      throw new Error(`HTTP ${response.status} (${url})`);
    }
    const contentLength = Number(response.headers.get('content-length') ?? '0');
    if (contentLength > MAX_DOWNLOAD_BYTES) {
      throw new Error(`远端文件体积超过 ${Math.round(MAX_DOWNLOAD_BYTES / 1024 / 1024)} MiB 上限。`);
    }
    if (!response.body) {
      const arrayBuf = await response.arrayBuffer();
      if (arrayBuf.byteLength > MAX_DOWNLOAD_BYTES) {
        throw new Error(`远端文件体积超过 ${Math.round(MAX_DOWNLOAD_BYTES / 1024 / 1024)} MiB 上限。`);
      }
      return Buffer.from(arrayBuf);
    }

    const reader = response.body.getReader();
    const chunks: Buffer[] = [];
    let total = 0;
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value || value.byteLength === 0) continue;
      total += value.byteLength;
      if (total > MAX_DOWNLOAD_BYTES) {
        await reader.cancel().catch(() => undefined);
        throw new Error(`远端文件体积超过 ${Math.round(MAX_DOWNLOAD_BYTES / 1024 / 1024)} MiB 上限。`);
      }
      chunks.push(Buffer.from(value.buffer, value.byteOffset, value.byteLength));
    }
    return Buffer.concat(chunks, total);
  }
}
