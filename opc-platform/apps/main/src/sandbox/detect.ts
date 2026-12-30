import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { SandboxBackend, SandboxPolicy } from './policy';
import { buildWindowsRestrictedArgv, wrapCommand } from './policy';
import { buildPowerShellCommandArgv, resolveWindowsPowerShell } from './executionEnv';

export interface SandboxStatus {
  backend: SandboxBackend;
  detail: string;
  supported: boolean;
}

const SEATBELT_CANDIDATES = ['/usr/bin/sandbox-exec', '/bin/sandbox-exec'];
const WIN_SANDBOX_EXE = 'opc-win-sandbox.exe';

/**
 * Locates `opc-win-sandbox.exe` across packaged (`resources/sandbox/`) and dev/test layouts.
 */
export function resolveWindowsSandboxHelperPath(options?: {
  resourcesPath?: string;
  cwd?: string;
}): string | null {
  const candidates: string[] = [];
  const resourcesPath = options?.resourcesPath ?? process.resourcesPath;
  if (resourcesPath) {
    candidates.push(path.join(resourcesPath, 'sandbox', WIN_SANDBOX_EXE));
  }

  try {
    let cursor = path.dirname(fileURLToPath(import.meta.url));
    for (let depth = 0; depth < 6; depth += 1) {
      candidates.push(path.join(cursor, 'resources', 'sandbox', WIN_SANDBOX_EXE));
      const parent = path.dirname(cursor);
      if (parent === cursor) break;
      cursor = parent;
    }
  } catch {
    // Non-ESM bundle fallback handled by cwd candidates below.
  }

  const cwd = options?.cwd ?? process.cwd();
  candidates.push(
    path.resolve(cwd, 'resources', 'sandbox', WIN_SANDBOX_EXE),
    path.resolve(cwd, 'opc-platform', 'resources', 'sandbox', WIN_SANDBOX_EXE),
  );

  const seen = new Set<string>();
  for (const candidate of candidates) {
    const resolved = path.resolve(candidate);
    const key = process.platform === 'win32' ? resolved.toLowerCase() : resolved;
    if (seen.has(key)) continue;
    seen.add(key);
    if (fs.existsSync(resolved)) return resolved;
  }
  return null;
}

/**
 * Unified OS-level sandbox detection across platforms:
 * - macOS: `sandbox-exec` (Seatbelt)
 * - Linux: `bwrap` (bubblewrap unprivileged namespaces)
 * - Windows: `opc-win-sandbox.exe` (Win32 `CreateRestrictedToken(WRITE_RESTRICTED)` + Job Object)
 */
export function detectBackend(): SandboxStatus {
  if (process.platform === 'win32') {
    const helper = resolveWindowsSandboxHelperPath();
    return helper
      ? {
          backend: 'windows-restricted',
          detail: `Windows 内核受限令牌写隔离 · ${path.basename(helper)}`,
          supported: true,
        }
      : {
          backend: 'none',
          detail: `未找到 Windows 沙箱执行器（${WIN_SANDBOX_EXE}），终端命令执行已拒绝`,
          supported: false,
        };
  }

  if (process.platform === 'darwin') {
    const found = SEATBELT_CANDIDATES.find((candidate) => fs.existsSync(candidate));
    return found
      ? { backend: 'seatbelt', detail: `sandbox-exec · ${found}`, supported: true }
      : { backend: 'none', detail: '未找到 sandbox-exec', supported: false };
  }

  if (process.platform === 'linux') {
    const found = ['/usr/bin/bwrap', '/bin/bwrap'].some((candidate) => fs.existsSync(candidate));
    return found
      ? { backend: 'bwrap', detail: 'bubblewrap（bwrap）', supported: true }
      : { backend: 'none', detail: '未安装 bubblewrap（bwrap）', supported: false };
  }

  return { backend: 'none', detail: `不支持的系统：${process.platform}`, supported: false };
}

export function defaultDeniedRoots(): string[] {
  const home = os.homedir();
  const roots = [
    path.join(home, '.ssh'),
    path.join(home, '.aws'),
    path.join(home, '.pi'),
    path.join(home, '.gnupg'),
    path.join(home, '.kube'),
    path.join(home, '.config'),
  ];
  if (process.platform === 'darwin') {
    roots.push(
      path.join(home, 'Library', 'Keychains'),
      path.join(home, 'Library', 'Application Support', 'Buddy'),
      path.join(home, 'Library', 'Application Support', 'OPC Agent 工作台'),
    );
  } else if (process.platform === 'win32') {
    const appData = process.env.APPDATA || path.join(home, 'AppData', 'Roaming');
    for (const productDir of ['Buddy', 'OPC Agent 工作台']) {
      const opcRoot = path.join(appData, productDir);
      // Protect database, durable agent state, credentials, and OAuth tokens while leaving
      // managed skills, Python venvs, and task workspaces readable as authorized roots.
      roots.push(
        path.join(opcRoot, 'company.db'),
        path.join(opcRoot, 'company.db-wal'),
        path.join(opcRoot, 'company.db-shm'),
        path.join(opcRoot, 'agents'),
        path.join(opcRoot, 'secrets.json'),
        path.join(opcRoot, 'mcp-oauth'),
      );
    }
  }
  return roots;
}

export function buildPolicy(
  workspace: string,
  allowNetwork = false,
  readOnlyRoots: readonly string[] = [],
): SandboxPolicy {
  return {
    workspace,
    deniedReadRoots: defaultDeniedRoots(),
    readOnlyRoots: [...readOnlyRoots],
    allowNetwork,
  };
}

export interface SandboxSelfTest {
  ok: boolean;
  detail: string;
}

/**
 * Proves the sandbox actually enforces: a write outside the workspace must fail
 * and a write inside must succeed. Runs the real OS backend, not a simulation.
 */
export async function selfTest(workspace: string): Promise<SandboxSelfTest> {
  const status = detectBackend();
  if (status.backend === 'none') return { ok: false, detail: status.detail };

  const resolvedWorkspace = path.resolve(workspace);
  fs.mkdirSync(resolvedWorkspace, { recursive: true });
  const outside = path.join(os.homedir(), `opc-sandbox-escape-${Date.now()}.txt`);
  const inside = path.join(resolvedWorkspace, 'sandbox-ok.txt');
  if (fs.existsSync(inside)) fs.rmSync(inside, { force: true });

  if (status.backend === 'windows-restricted') {
    const helper = resolveWindowsSandboxHelperPath();
    if (!helper) {
      return { ok: false, detail: `未找到 Windows 沙箱执行器（${WIN_SANDBOX_EXE}）` };
    }
    const ps = resolveWindowsPowerShell();
    const psQuote = (value: string) => `'${value.replaceAll("'", "''")}'`;

    const runWin = (psScript: string) =>
      new Promise<number>((resolve) => {
        const argv = buildWindowsRestrictedArgv(
          helper,
          resolvedWorkspace,
          resolvedWorkspace,
          buildPowerShellCommandArgv(ps, psScript),
        );
        const [file, ...args] = argv;
        execFile(file ?? '', args, { timeout: 10_000, windowsHide: true }, (error) => {
          if (!error) {
            resolve(0);
            return;
          }
          const numeric = Number((error as { code?: unknown }).code);
          resolve(Number.isFinite(numeric) && numeric !== 0 ? numeric : 1);
        });
      });

    const escapeExit = await runWin(`Set-Content -LiteralPath ${psQuote(outside)} -Value 'x'`);
    const insideExit = await runWin(`Set-Content -LiteralPath ${psQuote(inside)} -Value 'ok'`);
    const escaped = fs.existsSync(outside);
    const insideWritten = fs.existsSync(inside);
    if (escaped) fs.rmSync(outside, { force: true });
    if (insideWritten) fs.rmSync(inside, { force: true });

    const ok = escapeExit !== 0 && !escaped && insideExit === 0 && insideWritten;
    return {
      ok,
      detail: `backend=${status.backend} · 越界写入 exit=${escapeExit}${escaped ? '（写入成功！）' : '（已阻止）'} · 工作区写入 exit=${insideExit}`,
    };
  }

  const policy = buildPolicy(resolvedWorkspace);
  // Must be outside every allowed root: `/tmp` is deliberately writable for Node
  // scratch files, so the escape target is the home directory instead.
  const runPosix = (command: string) =>
    new Promise<number>((resolve) => {
      const [file, ...args] = wrapCommand(status.backend, policy, command);
      execFile(file ?? '', args, { timeout: 10_000 }, (error) => {
        resolve(error ? Number((error as { code?: number }).code ?? 1) : 0);
      });
    });

  const escapeExit = await runPosix(`printf x > '${outside}'`);
  const insideExit = await runPosix(`printf ok > '${inside}'`);

  const escaped = fs.existsSync(outside);
  const insideWritten = fs.existsSync(inside);
  if (escaped) fs.rmSync(outside, { force: true });
  if (insideWritten) fs.rmSync(inside, { force: true });

  const ok = escapeExit !== 0 && !escaped && insideExit === 0 && insideWritten;
  return {
    ok,
    detail: `backend=${status.backend} · 越界写入 exit=${escapeExit}${escaped ? '（写入成功！）' : '（已阻止）'} · 工作区写入 exit=${insideExit}`,
  };
}
