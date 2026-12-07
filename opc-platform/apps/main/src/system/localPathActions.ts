import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const ALLOWED_EXTERNAL_PROTOCOLS = new Set(['http:', 'https:', 'mailto:']);

export const BLOCKED_EXECUTABLE_EXTENSIONS = new Set([
  '.exe',
  '.msi',
  '.msix',
  '.appx',
  '.bat',
  '.cmd',
  '.com',
  '.ps1',
  '.psm1',
  '.psd1',
  '.vbs',
  '.vbe',
  '.js',
  '.jse',
  '.wsf',
  '.wsh',
  '.scr',
  '.pif',
  '.cpl',
  '.hta',
  '.lnk',
  '.reg',
  '.sh',
  '.bash',
  '.zsh',
  '.command',
  '.app',
  '.pkg',
  '.dmg',
  '.run',
  '.appimage',
  '.dll',
  '.so',
  '.dylib',
]);

export interface LocalPathResolution {
  ok: boolean;
  path?: string;
  isDirectory?: boolean;
  error?: string;
}

export interface LocalPathActionResult {
  ok: boolean;
  blockedExecutable?: boolean;
  error?: string;
}

export interface LocalPathResolverOptions {
  homeDir?: string;
  env?: Readonly<Record<string, string | undefined>>;
  baseDirs?: readonly string[];
  existsSync?: (target: string) => boolean;
  statSync?: (target: string) => fs.Stats | undefined;
}

/** Validates user-triggered external URLs (`http:`, `https:`, `mailto:` only). */
export function isSafeExternalUrl(raw: string): boolean {
  if (typeof raw !== 'string') return false;
  const trimmed = raw.trim();
  if (!trimmed || /[\r\n\0]/.test(trimmed)) return false;
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return false;
  }
  if (!ALLOWED_EXTERNAL_PROTOCOLS.has(parsed.protocol)) return false;
  if (parsed.protocol === 'mailto:') {
    return parsed.pathname.trim().includes('@');
  }
  return Boolean(parsed.hostname);
}

/** Strips trailing `:line` or `:line:col` editor suffix without disturbing `C:\` drive colons. */
export function stripLineColumnSuffix(rawPath: string): string {
  const match = /^(.+?):(\d+)(?::(\d+))?$/.exec(rawPath);
  if (!match?.[1]) return rawPath;
  const base = match[1];
  if (base.length <= 2 || base.endsWith('/') || base.endsWith('\\')) return rawPath;
  return base;
}

function isUncOrDevicePath(value: string): boolean {
  return (
    value.startsWith('\\\\') ||
    value.startsWith('//') ||
    /^\\\\[.?]\\/.test(value)
  );
}

const SAFE_WINDOWS_ENV_VAR_RE =
  /^%(USERPROFILE|LOCALAPPDATA|APPDATA|TEMP|TMP|PUBLIC|ProgramData)%(.*)$/i;

function expandHomeAndSafeEnv(
  value: string,
  homeDir: string,
  env: Readonly<Record<string, string | undefined>>,
): string {
  if (value === '~') return homeDir;
  if (value.startsWith('~/') || value.startsWith('~\\')) {
    return path.join(homeDir, value.slice(2));
  }
  const envMatch = SAFE_WINDOWS_ENV_VAR_RE.exec(value);
  if (envMatch?.[1]) {
    const targetVar = envMatch[1].toLowerCase();
    const matchedKey = Object.keys(env).find(
      (key) => key.toLowerCase() === targetVar && Boolean(env[key]?.trim()),
    );
    const resolvedBase = matchedKey ? env[matchedKey]?.trim() : undefined;
    if (resolvedBase) {
      const rest = envMatch[2] ?? '';
      if (!rest) return path.resolve(resolvedBase);
      if (rest.startsWith('/') || rest.startsWith('\\')) {
        return path.join(resolvedBase, rest.slice(1));
      }
    }
  }
  return value;
}

function stripOuterQuotes(value: string): string {
  const trimmed = value.trim();
  if (
    trimmed.length >= 2 &&
    ((trimmed.startsWith('"') && trimmed.endsWith('"')) ||
      (trimmed.startsWith("'") && trimmed.endsWith("'")) ||
      (trimmed.startsWith('`') && trimmed.endsWith('`')))
  ) {
    return trimmed.slice(1, -1).trim();
  }
  return trimmed;
}

export interface LocalBaseDirInputs {
  workspaceRoot?: string;
  threadRelPaths?: readonly (string | undefined | null)[];
  taskRelPaths?: readonly (string | undefined | null)[];
  artifactsDir?: string;
  userDataDir?: string;
  cwd?: string;
  appPath?: string;
  desktopDir?: string;
  documentsDir?: string;
  downloadsDir?: string;
  homeDir?: string;
  extraBaseDirs?: readonly (string | undefined | null)[];
}

/**
 * Builds an ordered, deduplicated list of safe base directories for resolving
 * workspace-relative, thread-relative, task-relative, and user-directory paths.
 */
export function collectLocalBaseDirs(input: LocalBaseDirInputs): string[] {
  const candidates: string[] = [];
  const push = (dir: string | undefined | null) => {
    if (!dir) return;
    const trimmed = dir.trim();
    if (!trimmed) return;
    candidates.push(path.resolve(trimmed));
  };

  if (input.workspaceRoot) {
    const wsRoot = path.resolve(input.workspaceRoot);
    for (const rel of input.threadRelPaths ?? []) {
      const cleanRel = rel?.trim();
      if (cleanRel) push(path.resolve(wsRoot, cleanRel));
    }
    for (const rel of input.taskRelPaths ?? []) {
      const cleanRel = rel?.trim();
      if (cleanRel) push(path.resolve(wsRoot, cleanRel));
    }
    push(wsRoot);
  }

  push(input.artifactsDir);
  push(input.userDataDir);
  push(input.cwd);
  push(input.appPath);
  for (const extra of input.extraBaseDirs ?? []) {
    push(extra);
  }
  push(input.desktopDir);
  push(input.documentsDir);
  push(input.downloadsDir);
  push(input.homeDir);

  return Array.from(new Set(candidates));
}

function normalizeFileUrlCandidate(rawFileUrl: string): string {
  // Normalize Windows 2-slash `file://C:/...` into standard `file:///C:/...` while leaving UNC `file://server/share` untouched.
  const fixedWinDrive = rawFileUrl.replace(/^file:\/\/([A-Za-z]:[\\/])/i, 'file:///$1');
  return fixedWinDrive.replace(/\\/g, '/');
}

function appendContainedBaseCandidates(
  relCandidate: string,
  baseDirs: readonly string[],
  out: string[],
): void {
  const normalizedRel = relCandidate.replace(/[\\/]+$/, '');
  if (!normalizedRel) return;

  for (const baseDir of baseDirs) {
    if (!baseDir) continue;
    const baseResolved = path.resolve(baseDir);
    const prefix = baseResolved.endsWith(path.sep) ? baseResolved : `${baseResolved}${path.sep}`;

    const variants = [relCandidate];
    const baseName = path.basename(baseResolved);
    if (baseName) {
      const relSlashPrefix = `${baseName}/`;
      const relBackPrefix = `${baseName}\\`;
      const matchesExact =
        normalizedRel === baseName ||
        (process.platform === 'win32' && normalizedRel.toLowerCase() === baseName.toLowerCase());
      const matchesPrefix =
        relCandidate.startsWith(relSlashPrefix) ||
        relCandidate.startsWith(relBackPrefix) ||
        (process.platform === 'win32' &&
          (relCandidate.toLowerCase().startsWith(relSlashPrefix.toLowerCase()) ||
            relCandidate.toLowerCase().startsWith(relBackPrefix.toLowerCase())));

      if (matchesExact) {
        out.push(baseResolved);
      } else if (matchesPrefix) {
        const stripped = relCandidate.slice(baseName.length + 1);
        if (stripped) variants.push(stripped);
      }
    }

    for (const variant of variants) {
      const joined = path.resolve(baseResolved, variant);
      if (joined === baseResolved || joined.startsWith(prefix)) {
        out.push(joined);
      }
    }
  }
}

/**
 * Safely parses user-clicked local paths (`file://`, absolute local path, `~/` home, or
 * known base-dir relative paths), blocking UNC shares and confirming disk presence.
 */
export function resolveLocalPathForAction(
  rawInput: string,
  options: LocalPathResolverOptions = {},
): LocalPathResolution {
  const homeDir = options.homeDir ?? os.homedir();
  const env = options.env ?? process.env;
  const baseDirs = options.baseDirs ?? [];
  const existsSync = options.existsSync ?? ((target: string) => fs.existsSync(target));
  const statSync =
    options.statSync ?? ((target: string) => fs.statSync(target, { throwIfNoEntry: false }));

  const cleaned = stripOuterQuotes(rawInput);
  if (!cleaned || /[\r\n\0]/.test(cleaned)) {
    return { ok: false, error: '路径无效' };
  }

  let candidate = cleaned;
  const wasFileUrl = /^file:\/\//i.test(candidate);
  if (wasFileUrl) {
    let parsed: URL;
    try {
      parsed = new URL(normalizeFileUrlCandidate(candidate));
    } catch {
      return { ok: false, error: '无效的 file:// 路径' };
    }
    if (parsed.hostname && parsed.hostname.toLowerCase() !== 'localhost') {
      return { ok: false, error: '不支持打开远程共享路径' };
    }
    try {
      candidate = fileURLToPath(parsed);
    } catch {
      return { ok: false, error: '无法解析该文件路径' };
    }
  }

  if (isUncOrDevicePath(candidate)) {
    return { ok: false, error: '出于安全考虑，不支持网络共享或设备路径' };
  }

  const expandAndCollect = (value: string): string[] | LocalPathResolution => {
    const expanded = expandHomeAndSafeEnv(stripLineColumnSuffix(value), homeDir, env);
    if (!expanded || isUncOrDevicePath(expanded)) {
      return { ok: false, error: '路径格式无效' };
    }
    const candidates: string[] = [];
    if (path.isAbsolute(expanded) || /^[A-Za-z]:[\\/]/.test(expanded)) {
      candidates.push(path.resolve(expanded));
      // Allow workspace-relative folders written with a leading `/` (e.g. `/output/`) when not present at OS drive root.
      if (expanded.startsWith('/') && !expanded.startsWith('//') && !/^\/[A-Za-z]:[\\/]/.test(expanded)) {
        const strippedLeadingSlash = expanded.replace(/^\/+/, '');
        if (strippedLeadingSlash) {
          appendContainedBaseCandidates(strippedLeadingSlash, baseDirs, candidates);
        }
      }
    } else {
      appendContainedBaseCandidates(expanded, baseDirs, candidates);
    }
    return candidates;
  };

  const primary = expandAndCollect(candidate);
  if (!Array.isArray(primary)) return primary;

  const allCandidates = [...primary];
  if (!wasFileUrl && /%[0-9A-Fa-f]{2}/.test(candidate)) {
    try {
      const decoded = decodeURIComponent(candidate);
      if (decoded !== candidate && !isUncOrDevicePath(decoded)) {
        const decodedCandidates = expandAndCollect(decoded);
        if (Array.isArray(decodedCandidates)) {
          allCandidates.push(...decodedCandidates);
        }
      }
    } catch {
      // Ignore malformed percent-encoding.
    }
  }

  for (const target of allCandidates) {
    if (!existsSync(target)) continue;
    const stat = statSync(target);
    if (!stat) continue;
    return {
      ok: true,
      path: target,
      isDirectory: stat.isDirectory(),
    };
  }

  return { ok: false, error: '本机未找到该文件或目录' };
}

export function isBlockedExecutablePath(filePath: string): boolean {
  const ext = path.extname(filePath).toLowerCase();
  return Boolean(ext && BLOCKED_EXECUTABLE_EXTENSIONS.has(ext));
}

export async function runSafeOpenLocalPath(
  rawInput: string,
  deps: LocalPathResolverOptions & {
    openPath: (absPath: string) => Promise<string>;
  },
): Promise<LocalPathActionResult> {
  const resolved = resolveLocalPathForAction(rawInput, deps);
  if (!resolved.ok || !resolved.path) {
    return { ok: false, error: resolved.error ?? '无法解析该路径' };
  }
  if (!resolved.isDirectory && isBlockedExecutablePath(resolved.path)) {
    return {
      ok: false,
      blockedExecutable: true,
      error: '出于安全考虑，不允许直接执行程序或脚本，请改用「在文件夹中定位」',
    };
  }
  const openError = await deps.openPath(resolved.path);
  return openError ? { ok: false, error: openError } : { ok: true };
}

export function runSafeRevealLocalPath(
  rawInput: string,
  deps: LocalPathResolverOptions & {
    showItemInFolder: (absPath: string) => void;
  },
): LocalPathActionResult {
  const resolved = resolveLocalPathForAction(rawInput, deps);
  if (!resolved.ok || !resolved.path) {
    return { ok: false, error: resolved.error ?? '无法解析该路径' };
  }
  deps.showItemInFolder(resolved.path);
  return { ok: true };
}
