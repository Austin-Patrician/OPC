import path from 'node:path';
import { defaultDeniedRoots } from './detect';
import { isInside, resolveToolPath } from './policy';

export interface WindowsCommandClassification {
  safe: boolean;
  reason: string;
}

const READ_ONLY_COMMANDS = new Set([
  'dir',
  'ls',
  'get-childitem',
  'gci',
  'type',
  'cat',
  'get-content',
  'gc',
  'select-string',
  'sls',
  'rg',
  'findstr',
  'where',
  'where.exe',
  'which',
  'pwd',
  'get-location',
  'gl',
  'echo',
  'write-output',
  'head',
  'tail',
  'wc',
  'sort',
  'uniq',
  'jq',
  'tree',
  'select-object',
  'select',
  'format-table',
  'ft',
  'format-list',
  'fl',
  'measure-object',
  'measure',
  'convertfrom-json',
  'convertto-json',
  'out-string',
  'find',
  'test-path',
  'get-item',
  'gi',
]);

const WORKSPACE_DEV_COMMANDS = new Set([
  'node',
  'node.exe',
  'python',
  'python.exe',
  'python3',
  'python3.exe',
  'py',
  'py.exe',
  'tsc',
  'tsx',
  'eslint',
  'prettier',
  'vitest',
  'jest',
  'pytest',
  'pnpm',
  'npm',
  'npx',
  'mkdir',
  'md',
]);

const SAFE_GIT_SUBCOMMANDS = new Set([
  'status',
  'diff',
  'log',
  'show',
  'branch',
  'rev-parse',
  'ls-files',
  'describe',
  'shortlog',
]);

const SAFE_PKG_SUBCOMMANDS = new Set([
  'test',
  'run',
  'exec',
  'typecheck',
  'lint',
  'build',
  'vitest',
  '-v',
  '--version',
]);

const DANGEROUS_COMMAND_RE =
  /(?:^|[\s;&|])(?:rm|del|erase|rmdir|rd|remove-item|ri|clear-content|clc|reg|regedit|sc\.exe|sc|net|netsh|schtasks|bcdedit|diskpart|format|shutdown|restart-computer|stop-computer|icacls|takeown|cacls|set-executionpolicy|taskkill|stop-process|kill|wmic|msiexec|winget|choco|scoop|set-service|stop-service|new-service|setx|rundll32|regsvr32|mshta|wscript|cscript|invoke-expression|iex|start-process|saps|invoke-webrequest|iwr|invoke-restmethod|irm|start-bitstransfer|curl|wget|certutil|bitsadmin|ssh|scp|sftp|ftp|nc|ncat|telnet|cmd(?:\.exe)?|powershell(?:\.exe)?|pwsh(?:\.exe)?)(?=$|[\s;&|])/i;

const DANGEROUS_INLINE_API_RE =
  /(?:\b(?:shutil\.rmtree|os\.remove|os\.unlink|os\.rmdir|os\.system|subprocess\.|child_process|fs\.(?:rm|rmSync|unlink|unlinkSync|rmdir|rmdirSync)|execSync|spawnSync|EncodedCommand|-enc\b)\b)/i;

const SHELL_ENV_HOME_ESCAPE_RE =
  /(?:%USERPROFILE%|%APPDATA%|%LOCALAPPDATA%|%SYSTEMROOT%|%WINDIR%|\$env:(?:USERPROFILE|APPDATA|LOCALAPPDATA|HOME|SYSTEMROOT|WINDIR)\b|\$HOME\b|(?:^|[\s"'=])~(?:[\\/]|$))/i;

const PARENT_TRAVERSAL_RE = /(?:^|[\s"'=\\/:])\.\.(?:[\\/]|$|[\s"'])/;

const WINDOWS_ABS_PATH_RE = /[A-Za-z]:[\\/][^\s"'`<>|;&)]*/g;
const UNC_PATH_RE = /(?:^|[\s"'=])\\\\[^\s"'`<>|;&)]+/;

/**
 * Splits a command string on unquoted shell operators (`&&`, `||`, `;`, `|`).
 * Returns `null` if quotes are unbalanced or command substitution (`$(`, backticks) is detected.
 */
function splitUnquotedSegments(command: string): string[] | null {
  const segments: string[] = [];
  let current = '';
  let quote: '"' | "'" | null = null;

  for (let i = 0; i < command.length; i += 1) {
    const ch = command[i]!;
    const next = command[i + 1];

    if (quote) {
      if (ch === '\\' && quote === '"' && next !== undefined) {
        current += ch + next;
        i += 1;
        continue;
      }
      if (ch === quote) {
        quote = null;
      }
      current += ch;
      continue;
    }

    if (ch === '"' || ch === "'") {
      quote = ch;
      current += ch;
      continue;
    }

    if (ch === '`' || (ch === '$' && next === '(')) {
      return null;
    }

    if (ch === ';') {
      segments.push(current.trim());
      current = '';
      continue;
    }
    if ((ch === '&' && next === '&') || (ch === '|' && next === '|')) {
      segments.push(current.trim());
      current = '';
      i += 1;
      continue;
    }
    if (ch === '|') {
      segments.push(current.trim());
      current = '';
      continue;
    }
    if (ch === '&') {
      // Backgrounding or cmd redirection chaining outside `2>&1` / `1>&2`
      const prev = command[i - 1];
      if (prev === '>' && (next === '1' || next === '2')) {
        current += ch;
        continue;
      }
      return null;
    }

    current += ch;
  }

  if (quote !== null) return null;
  if (current.trim()) segments.push(current.trim());
  return segments.filter(Boolean);
}

function tokenizeHead(segment: string): string[] {
  const tokens: string[] = [];
  let cur = '';
  let quote: '"' | "'" | null = null;
  for (let i = 0; i < segment.length; i += 1) {
    const ch = segment[i]!;
    if (quote) {
      if (ch === quote) quote = null;
      else cur += ch;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      continue;
    }
    if (/\s/.test(ch)) {
      if (cur) {
        tokens.push(cur);
        cur = '';
      }
      continue;
    }
    cur += ch;
  }
  if (cur) tokens.push(cur);
  return tokens;
}

function referencesPathOutsideWorkspace(command: string, workspaceDir: string): boolean {
  if (UNC_PATH_RE.test(command)) return true;
  if (PARENT_TRAVERSAL_RE.test(command)) return true;
  if (SHELL_ENV_HOME_ESCAPE_RE.test(command)) return true;

  const denied = defaultDeniedRoots();
  const absMatches = command.match(WINDOWS_ABS_PATH_RE) ?? [];
  for (const rawPath of absMatches) {
    const cleaned = rawPath.replace(/[,;.)\]]+$/, '');
    const resolved = path.resolve(cleaned);
    if (denied.some((root) => isInside(root, resolved))) return true;
    if (!isInside(workspaceDir, resolved)) return true;
  }

  // Check file redirection targets (`> target`, `>> target`) stay inside workspace
  const redirMatches = command.matchAll(/(?:^|[\s])(?:\d?>>?)\s*(?:"([^"]+)"|'([^']+)'|([^\s;&|]+))/g);
  for (const match of redirMatches) {
    const target = (match[1] ?? match[2] ?? match[3] ?? '').trim();
    if (!target || target === 'NUL' || target.toLowerCase() === 'nul' || target === '/dev/null' || target.startsWith('&')) {
      continue;
    }
    const resolved = resolveToolPath(workspaceDir, target);
    if (!isInside(workspaceDir, resolved)) return true;
  }

  return false;
}

/**
 * Classifies a Windows shell command for `'safe-auto'` execution policy:
 * - Returns `safe: true` only for clearly read-only or workspace-local dev/data commands
 *   with zero path escapes, zero destructive operations, and zero remote download/exec patterns.
 * - Returns `safe: false` for anything ambiguous, out-of-workspace, destructive, or privileged,
 *   routing it to the interactive user approval card.
 */
export function classifyWindowsShellCommand(
  command: string,
  workspaceDir: string,
): WindowsCommandClassification {
  const trimmed = command.trim();
  if (!trimmed) {
    return { safe: false, reason: '命令为空' };
  }
  if (/[\r\n]/.test(trimmed)) {
    return { safe: false, reason: '多行复合命令需要确认' };
  }
  if (DANGEROUS_COMMAND_RE.test(trimmed)) {
    return { safe: false, reason: '包含删除、系统管理、外联或脚本注入类高风险命令' };
  }
  if (DANGEROUS_INLINE_API_RE.test(trimmed)) {
    return { safe: false, reason: '包含高风险系统调用或删除 API' };
  }
  if (referencesPathOutsideWorkspace(trimmed, workspaceDir)) {
    return { safe: false, reason: '涉及任务工作区之外或敏感系统路径' };
  }

  const segments = splitUnquotedSegments(trimmed);
  if (!segments || segments.length === 0) {
    return { safe: false, reason: '包含命令替换或复杂控制语法，需要确认' };
  }

  for (const segment of segments) {
    const tokens = tokenizeHead(segment);
    const headRaw = tokens[0];
    if (!headRaw) return { safe: false, reason: '无法识别命令主体' };
    const head = path.basename(headRaw).toLowerCase();

    if (head === 'git' || head === 'git.exe') {
      const sub = (tokens.find((tok, idx) => idx > 0 && !tok.startsWith('-')) ?? '').toLowerCase();
      if (!SAFE_GIT_SUBCOMMANDS.has(sub)) {
        return { safe: false, reason: `git ${sub || '(未知子命令)'} 可能修改仓库状态，需要确认` };
      }
      continue;
    }

    if (head === 'pnpm' || head === 'npm') {
      const sub = (tokens.find((tok, idx) => idx > 0 && !tok.startsWith('-')) ?? '').toLowerCase();
      if (!SAFE_PKG_SUBCOMMANDS.has(sub)) {
        return { safe: false, reason: `${head} ${sub || '(未知子命令)'} 需要确认` };
      }
      continue;
    }

    if (READ_ONLY_COMMANDS.has(head) || WORKSPACE_DEV_COMMANDS.has(head)) {
      continue;
    }

    return { safe: false, reason: `命令「${headRaw}」不在安全自动放行白名单内` };
  }

  return { safe: true, reason: '工作区内只读或安全开发脚本命令' };
}
