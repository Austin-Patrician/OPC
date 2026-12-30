import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { NodeExecutionEnv, type NodeWatchOptions } from '@earendil-works/pi-durable/env/node';
import type {
  ExecutionError,
  Result,
  ShellExecOptions,
  ShellExecResult,
} from '@earendil-works/pi-durable/env';
import type { Context } from '@earendil-works/chord/context';
import { buildWindowsRestrictedArgv } from './policy';

const UTF8_OUTPUT = 'try { [Console]::OutputEncoding=[System.Text.Encoding]::UTF8 } catch {}';
const POWERSHELL_BASE_ARGS = ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass'] as const;
const POWERSHELL_FALLBACK_CANDIDATES = ['pwsh', 'powershell'] as const;
const MAX_ENCODED_COMMAND_CHARS = 24_000;

export interface WindowsSandboxConfig {
  helperPath: string;
  workspaceDir: string;
}

export interface OpcExecutionEnvOptions {
  cwd: string;
  shellPath?: string;
  shellEnv?: NodeJS.ProcessEnv;
  watch?: NodeWatchOptions;
  /**
   * When present on Windows, every shell string and argv execution is launched
   * through `opc-win-sandbox.exe` (`CreateRestrictedToken(WRITE_RESTRICTED)` + Job Object),
   * confining filesystem writes strictly to `workspaceDir`.
   */
  windowsSandbox?: WindowsSandboxConfig;
}

/**
 * Resolves `pwsh.exe` first (PowerShell 7), falling back to built-in Windows PowerShell 5.1.
 * We route Windows sandboxed shell strings through PowerShell rather than Git Bash because
 * MSYS2/Cygwin hardcodes `[UserSid, SYSTEM]` on its internal signal pipe, which fails under
 * Windows NT `WRITE_RESTRICTED` tokens.
 */
export function resolveWindowsPowerShell(env: NodeJS.ProcessEnv = process.env): string {
  const pathValue = env.PATH ?? env.Path ?? '';
  const dirs = pathValue
    .split(path.delimiter)
    .map((entry) => entry.trim().replace(/^"(.*)"$/, '$1'))
    .filter(Boolean);

  for (const executable of ['pwsh.exe', 'powershell.exe']) {
    for (const dir of dirs) {
      const candidate = path.join(dir, executable);
      if (fs.existsSync(candidate)) {
        return candidate;
      }
    }
  }

  return path.join(
    env.SystemRoot || 'C:\\Windows',
    'System32',
    'WindowsPowerShell',
    'v1.0',
    'powershell.exe',
  );
}

/**
 * Encodes a PowerShell command string via `-EncodedCommand` (UTF-16LE Base64) whenever it
 * fits safely below Win32's 32K command-line ceiling, preventing nested quoting/newline/UTF-8
 * mangling across `NodeExecutionEnv` → `opc-win-sandbox.exe` → PowerShell.
 */
export function buildPowerShellCommandArgv(program: string, command: string): string[] {
  const script = `${UTF8_OUTPUT}\n${command}`;
  const encoded = Buffer.from(script, 'utf16le').toString('base64');
  if (encoded.length <= MAX_ENCODED_COMMAND_CHARS) {
    return [program, ...POWERSHELL_BASE_ARGS, '-EncodedCommand', encoded];
  }
  return [program, ...POWERSHELL_BASE_ARGS, '-Command', script];
}

function resolveExecCwd(baseCwd: string, override?: string): string {
  if (!override) return path.resolve(baseCwd);
  let normalized = override;
  if (normalized === '~') {
    normalized = os.homedir();
  } else if (
    normalized.startsWith('~/') ||
    (process.platform === 'win32' && normalized.startsWith('~\\'))
  ) {
    normalized = path.join(os.homedir(), normalized.slice(2));
  }
  return path.isAbsolute(normalized) ? path.resolve(normalized) : path.resolve(baseCwd, normalized);
}

/**
 * `NodeExecutionEnv` extended with Windows NT kernel write isolation (`opc-win-sandbox.exe`)
 * and Windows PowerShell fallback when running unsandboxed without Git Bash.
 */
export class OpcExecutionEnv extends NodeExecutionEnv {
  private readonly windowsSandbox?: WindowsSandboxConfig;
  private readonly baseEnv?: NodeJS.ProcessEnv;

  constructor(options: OpcExecutionEnvOptions) {
    super({
      cwd: options.cwd,
      ...(options.shellPath !== undefined ? { shellPath: options.shellPath } : {}),
      ...(options.shellEnv !== undefined ? { shellEnv: options.shellEnv } : {}),
      ...(options.watch !== undefined ? { watch: options.watch } : {}),
    });
    this.windowsSandbox = options.windowsSandbox;
    this.baseEnv = options.shellEnv;
  }

  override async exec(
    command: string | readonly string[],
    options: ShellExecOptions | undefined,
    context: Context,
  ): Promise<Result<ShellExecResult, ExecutionError>> {
    if (process.platform === 'win32' && this.windowsSandbox) {
      if (typeof command !== 'string' && command.length === 0) {
        return super.exec(command, options, context);
      }
      const effectiveCwd = resolveExecCwd(this.cwd, options?.cwd);
      const mergedEnv: NodeJS.ProcessEnv = {
        ...process.env,
        ...this.baseEnv,
        ...options?.env,
      };
      const childArgv =
        typeof command === 'string'
          ? buildPowerShellCommandArgv(resolveWindowsPowerShell(mergedEnv), command)
          : command;
      const wrapped = buildWindowsRestrictedArgv(
        this.windowsSandbox.helperPath,
        this.windowsSandbox.workspaceDir,
        effectiveCwd,
        childArgv,
      );
      return super.exec(wrapped, options, context);
    }

    const primary = await super.exec(command, options, context);
    if (
      process.platform !== 'win32' ||
      primary.ok ||
      primary.error.code !== 'shell_unavailable' ||
      typeof command !== 'string'
    ) {
      return primary;
    }

    let fallbackResult: Result<ShellExecResult, ExecutionError> = primary;
    for (const program of POWERSHELL_FALLBACK_CANDIDATES) {
      fallbackResult = await super.exec(buildPowerShellCommandArgv(program, command), options, context);
      if (fallbackResult.ok || fallbackResult.error.code !== 'spawn_error') {
        return fallbackResult;
      }
    }
    return fallbackResult;
  }
}
