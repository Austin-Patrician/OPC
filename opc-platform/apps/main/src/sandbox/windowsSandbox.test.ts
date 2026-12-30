import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { BACKGROUND_CONTEXT, type Context } from '@earendil-works/chord/context';
import { afterEach, describe, expect, it } from 'vitest';
import { resolveWindowsSandboxHelperPath, selfTest } from './detect';
import {
  buildPowerShellCommandArgv,
  OpcExecutionEnv,
  resolveWindowsPowerShell,
} from './executionEnv';

function isProcessAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

async function execCapture(
  env: OpcExecutionEnv,
  command: string | readonly string[],
  timeout = 15,
  context: Context = BACKGROUND_CONTEXT,
) {
  let stdout = '';
  let stderr = '';
  const res = await env.exec(
    command,
    {
      timeout,
      onOutput: (text, _ctx, info) => {
        if (info.stream === 'stderr') stderr += text;
        else stdout += text;
      },
    },
    context,
  );
  return { res, stdout, stderr };
}

describe('PowerShell command argv builder', () => {
  it('encodes short/medium commands with -EncodedCommand (UTF-16LE base64) and UTF-8 prefix', () => {
    const argv = buildPowerShellCommandArgv('pwsh.exe', 'Write-Output "你好世界"');
    expect(argv.slice(0, 5)).toEqual([
      'pwsh.exe',
      '-NoProfile',
      '-NonInteractive',
      '-ExecutionPolicy',
      'Bypass',
    ]);
    expect(argv[5]).toBe('-EncodedCommand');
    const decoded = Buffer.from(argv[6] ?? '', 'base64').toString('utf16le');
    expect(decoded).toContain('[Console]::OutputEncoding=[System.Text.Encoding]::UTF8');
    expect(decoded).toContain('Write-Output "你好世界"');
  });

  it('falls back to -Command when script exceeds encoded command ceiling', () => {
    const huge = `Write-Output "${'a'.repeat(15_000)}"`;
    const argv = buildPowerShellCommandArgv('pwsh.exe', huge);
    expect(argv[5]).toBe('-Command');
    expect(argv[6]).toContain(huge);
  });

  it.skipIf(process.platform !== 'win32')('resolves a real PowerShell executable on Windows', () => {
    const ps = resolveWindowsPowerShell();
    expect(fs.existsSync(ps)).toBe(true);
    expect(path.basename(ps).toLowerCase()).toMatch(/^(pwsh|powershell)\.exe$/);
  });
});

describe.skipIf(process.platform !== 'win32')('Windows NT kernel write-isolation sandbox (live)', () => {
  const tempRoots: string[] = [];

  afterEach(() => {
    for (const root of tempRoots.splice(0)) {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  function createPair() {
    const helperPath = resolveWindowsSandboxHelperPath();
    if (!helperPath) {
      throw new Error('opc-win-sandbox.exe not built — run `node scripts/build-win-sandbox.mjs`');
    }
    const base = fs.mkdtempSync(path.join(os.tmpdir(), 'opc-win-kernel-sb-'));
    tempRoots.push(base);
    const wsA = path.join(base, 'wsA');
    const wsB = path.join(base, 'wsB');
    fs.mkdirSync(wsA, { recursive: true });
    fs.mkdirSync(wsB, { recursive: true });
    const env = new OpcExecutionEnv({
      cwd: wsA,
      shellEnv: { OPC_WORKSPACE: wsA },
      windowsSandbox: { helperPath, workspaceDir: wsA },
    });
    return { base, wsA, wsB, helperPath, env };
  }

  it('allows workspace writes, $env:OPC_WORKSPACE, and read-only system probes via PowerShell', async () => {
    const { wsA, env } = createPair();
    const { res, stdout } = await execCapture(
      env,
      'New-Item -ItemType Directory -Force -Path ./work | Out-Null; Set-Content -Path ./work/check.txt -Value "ok-中文"; Write-Output $env:OPC_WORKSPACE; (Get-Process | Select-Object -First 2).Count',
    );
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.value.exitCode).toBe(0);
    expect(stdout).toContain(wsA);
    expect(fs.readFileSync(path.join(wsA, 'work', 'check.txt'), 'utf8').trim()).toBe('ok-中文');
  }, 20_000);

  it('blocks writes to sibling workspace, home directory, and C:\\ drive root at OS kernel layer', async () => {
    const { wsB, env } = createPair();
    const siblingTarget = path.join(wsB, 'cross-ws.txt');
    const homeTarget = path.join(os.homedir(), `opc-sb-home-escape-${Date.now()}.txt`);
    const rootDir = `C:\\opc_sb_root_escape_${Date.now()}`;

    const sibling = await execCapture(env, `Set-Content -Path '${siblingTarget}' -Value 'bad'`);
    expect(sibling.res.ok).toBe(true);
    if (sibling.res.ok) expect(sibling.res.value.exitCode).not.toBe(0);
    expect(fs.existsSync(siblingTarget)).toBe(false);

    const home = await execCapture(env, `Set-Content -Path '${homeTarget}' -Value 'bad'`);
    expect(home.res.ok).toBe(true);
    if (home.res.ok) expect(home.res.value.exitCode).not.toBe(0);
    expect(fs.existsSync(homeTarget)).toBe(false);
    if (fs.existsSync(homeTarget)) fs.rmSync(homeTarget, { force: true });

    const root = await execCapture(env, `New-Item -ItemType Directory -Path '${rootDir}'`);
    expect(root.res.ok).toBe(true);
    if (root.res.ok) expect(root.res.value.exitCode).not.toBe(0);
    expect(fs.existsSync(rootDir)).toBe(false);
    if (fs.existsSync(rootDir)) fs.rmSync(rootDir, { recursive: true, force: true });
  }, 30_000);

  it('blocks dynamic-concatenation escapes in Node.js and cmd.exe and routes TEMP into workspace\\.tmp', async () => {
    const { wsA, wsB, env } = createPair();
    const escapedNode = path.join(wsB, 'node-escaped.txt');

    // Node.js argv execution inside workspace: succeeds and TEMP points to wsA\.tmp
    const nodeOk = await execCapture(env, [
      process.execPath,
      '-e',
      'const fs=require("fs"), os=require("os"); fs.writeFileSync("node-ok.txt", os.tmpdir()); console.log(os.tmpdir());',
    ]);
    expect(nodeOk.res.ok).toBe(true);
    if (!nodeOk.res.ok) return;
    expect(nodeOk.res.value.exitCode).toBe(0);
    expect(fs.readFileSync(path.join(wsA, 'node-ok.txt'), 'utf8').toLowerCase()).toBe(
      path.join(wsA, '.tmp').toLowerCase(),
    );

    // Node.js escape outside workspace: kernel EPERM
    const nodeEscape = await execCapture(env, [
      process.execPath,
      '-e',
      `require('fs').writeFileSync(${JSON.stringify(escapedNode)}, 'bad')`,
    ]);
    expect(nodeEscape.res.ok).toBe(true);
    if (nodeEscape.res.ok) expect(nodeEscape.res.value.exitCode).not.toBe(0);
    expect(fs.existsSync(escapedNode)).toBe(false);

    // cmd.exe inside workspace succeeds, while relative sibling escape is kernel-blocked (Access is denied)
    const cmdOkTarget = path.join(wsA, 'cmd-ok.txt');
    const cmdEscapeTarget = path.join(wsB, 'cmd-escaped.txt');
    const comspec =
      process.env.ComSpec ||
      path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'cmd.exe');
    const cmdOk = await execCapture(env, [comspec, '/d', '/c', 'echo ok>cmd-ok.txt']);
    expect(cmdOk.res.ok).toBe(true);
    if (cmdOk.res.ok) expect(cmdOk.res.value.exitCode).toBe(0);
    expect(fs.existsSync(cmdOkTarget)).toBe(true);

    const cmdEscape = await execCapture(env, [
      comspec,
      '/d',
      '/c',
      'echo bad>..\\wsB\\cmd-escaped.txt',
    ]);
    expect(cmdEscape.res.ok).toBe(true);
    if (cmdEscape.res.ok) expect(cmdEscape.res.value.exitCode).not.toBe(0);
    expect(fs.existsSync(cmdEscapeTarget)).toBe(false);
  }, 30_000);

  it('kills the entire sandboxed child process tree via Job Object when aborted', async () => {
    const { wsA, env } = createPair();
    const pidFile = path.join(wsA, 'grandchild.pid');
    const controller = new AbortController();

    const script = [
      'const { spawn } = require("node:child_process");',
      'const fs = require("node:fs");',
      `const child = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { stdio: "ignore" });`,
      `fs.writeFileSync(${JSON.stringify(pidFile)}, String(child.pid));`,
      'setInterval(() => {}, 1000);',
    ].join(' ');

    const abortCtx: Context = { ...BACKGROUND_CONTEXT, abortSignal: controller.signal };
    const running = env.exec([process.execPath, '-e', script], { timeout: 15 }, abortCtx);

    const deadline = Date.now() + 8_000;
    while (!fs.existsSync(pidFile) && Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    expect(fs.existsSync(pidFile)).toBe(true);
    const grandchildPid = Number(fs.readFileSync(pidFile, 'utf8').trim());
    expect(Number.isFinite(grandchildPid) && grandchildPid > 0).toBe(true);

    controller.abort();
    const res = await running;
    expect(res.ok).toBe(false);

    // Wait briefly for OS Job Object teardown, then assert grandchild is gone.
    await new Promise((resolve) => setTimeout(resolve, 400));
    expect(isProcessAlive(grandchildPid)).toBe(false);
  }, 20_000);

  it('passes detect.ts selfTest(workspace) end-to-end on Windows', async () => {
    const { wsA } = createPair();
    const report = await selfTest(wsA);
    expect(report.ok).toBe(true);
    expect(report.detail).toContain('backend=windows-restricted');
    expect(report.detail).toContain('已阻止');
  }, 20_000);
});
