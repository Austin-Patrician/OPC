import fs from 'node:fs';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { openCompanyDatabase, type CompanyDatabase } from '../data/companyDatabase';
import {
  DouyinBroker,
  isReadOnlyDouyinCommand,
  sanitizeWriteArgv,
  validateQueryArgv,
} from './broker';
import { DouyinInstallService } from './install';

let dir: string;
let db: CompanyDatabase;
let installer: DouyinInstallService;
let workspaceDir: string;

beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), 'opc-douyin-broker-'));
  db = openCompanyDatabase(path.join(dir, 'company.db'));
  workspaceDir = path.join(dir, 'workspace');
  fs.mkdirSync(workspaceDir, { recursive: true });

  installer = new DouyinInstallService(db, dir, { platform: 'darwin', arch: 'arm64' });
  fs.mkdirSync(installer.binDir, { recursive: true });
  fs.mkdirSync(path.join(installer.skillDir, 'references', 'video'), { recursive: true });
  fs.writeFileSync(installer.binaryPath(), '#!/bin/sh\n', { mode: 0o755 });
  fs.writeFileSync(path.join(installer.skillDir, 'SKILL.md'), '# Douyin Skill Guide\n');
  fs.writeFileSync(path.join(installer.skillDir, 'references', 'video', 'read.md'), '# Video Read Ref\n');
  installer.setSettings({ enabled: true, requireApprovalForWrites: true });
});

afterEach(() => {
  db.close();
  rmSync(dir, { recursive: true, force: true });
});

describe('Douyin command & path safety', () => {
  it('distinguishes read-only queries from write/auth/self commands and blocks unsafe flags', () => {
    expect(isReadOnlyDouyinCommand(['video', 'list', '--count', '10'])).toBe(true);
    expect(isReadOnlyDouyinCommand(['user', 'favorites'])).toBe(true);
    expect(isReadOnlyDouyinCommand(['video', 'create', '--title', 'hi'])).toBe(false);
    expect(isReadOnlyDouyinCommand(['auth', 'login'])).toBe(false);

    expect(() => validateQueryArgv(['video', 'list', '--yes'])).toThrow(/禁止/);
    expect(() => validateQueryArgv(['video', 'list', '--debug-unsafe'])).toThrow(/禁止/);
    expect(() => validateQueryArgv(['video', 'create'])).toThrow(/douyin_write/);
    expect(() => validateQueryArgv(['video', 'list', '--data', '-'], workspaceDir)).toThrow(/标准输入/);
    expect(() => validateQueryArgv(['video', 'list', '--data', '@/etc/passwd'], workspaceDir)).toThrow(/工作区/);
  });

  it('strips caller control flags on write and jails mediaFiles to task workspace', () => {
    fs.writeFileSync(path.join(workspaceDir, 'clip.mp4'), 'mp4');
    const clean = sanitizeWriteArgv(['video', 'create', '--yes', '--dry-run', '-y', '--title', 'demo'], {
      workspaceDir,
      mediaFiles: ['clip.mp4'],
    });
    expect(clean.argv).toEqual(['video', 'create', '--title', 'demo', '--output', 'json']);
    expect(clean.resolvedMediaFiles).toEqual([fs.realpathSync(path.join(workspaceDir, 'clip.mp4'))]);

    expect(() =>
      sanitizeWriteArgv(['video', 'create', '--debug-unsafe'], { workspaceDir }),
    ).toThrow(/安全/);
    expect(() =>
      sanitizeWriteArgv(['video', 'create'], { workspaceDir, mediaFiles: ['../outside.mp4'] }),
    ).toThrow(/工作区/);
  });
});

describe('DouyinBroker execution, login mutex, QR staging, and dry-run/write separation', () => {
  it('locks DOUYIN_OPEN_CLI_CONFIG_DIR and serializes concurrent completeLogin polls', async () => {
    let releaseComplete!: () => void;
    let completeCalls = 0;
    const execMock = vi.fn((_file: string, args: readonly string[]) => {
      if (args[0] === 'auth' && args[1] === 'login' && args[2] === '--begin') {
        const qrPath = path.join(dir, 'login-qr.png');
        fs.writeFileSync(qrPath, Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 1]));
        return Promise.resolve({
          stdout: JSON.stringify({
            ok: true,
            data: { status: 'pending', qr_image_path: qrPath, retry_after_seconds: 2 },
          }),
          stderr: '',
        });
      }
      if (args[0] === 'auth' && args[1] === 'login' && args[2] === '--complete') {
        completeCalls += 1;
        return new Promise<{ stdout: string; stderr: string }>((resolve) => {
          releaseComplete = () =>
            resolve({ stdout: JSON.stringify({ ok: true, data: { status: 'success' } }), stderr: '' });
        });
      }
      if (args[0] === 'auth' && args[1] === 'status') {
        return Promise.resolve({
          stdout: JSON.stringify({ ok: true, data: { logged_in: true, nickname: 'OPC 创作者' } }),
          stderr: '',
        });
      }
      return Promise.resolve({ stdout: '{}', stderr: '' });
    });

    const localInstaller = new DouyinInstallService(db, dir, {
      platform: 'darwin',
      arch: 'arm64',
      exec: async (_file, args) =>
        args[0] === '--version' ? { stdout: '1.0.13\n', stderr: '' } : { stdout: '', stderr: '' },
    });
    localInstaller.setSettings({ enabled: true, requireApprovalForWrites: true });
    const onSkillFilesUpdated = vi.fn();
    const broker = new DouyinBroker(localInstaller, { exec: execMock, onSkillFilesUpdated });
    broker.setTaskWorkspaceResolver(() => workspaceDir);
    const registerArtifact = vi.fn();
    broker.setArtifactRegistrar(registerArtifact);

    const begun = await broker.beginLogin();
    expect(begun.status).toBe('pending');
    expect(begun.qrDataUrl).toMatch(/^data:image\/png;base64,/);
    expect(begun.qrImagePath).toBeTruthy();

    const refreshed = await broker.refreshTakeoverQr('task-1');
    expect(refreshed.ok).toBe(true);
    expect(refreshed.relPath).toMatch(/^\.buddy\/douyin-qr-/);
    expect(registerArtifact).toHaveBeenCalledTimes(1);

    const p1 = broker.completeLogin();
    const p2 = broker.completeLogin();
    expect(completeCalls).toBe(1);
    releaseComplete();
    const [r1, r2] = await Promise.all([p1, p2]);
    expect(r1).toEqual({ status: 'authenticated', accountLabel: 'OPC 创作者' });
    expect(r2).toEqual(r1);
    expect(execMock).toHaveBeenCalledWith(
      installer.binaryPath(),
      expect.any(Array),
      expect.objectContaining({
        env: expect.objectContaining({ DOUYIN_OPEN_CLI_CONFIG_DIR: installer.configDir }),
      }),
    );
  });

  it('writes UTF-8 no-BOM temp JSON for payload, cleans up after run, enforces dry-run preview & --yes injection, and flags auto-update & AUTH_REQUIRED', async () => {
    const seenPayloads: Array<{ bom: boolean; content: string }> = [];
    const seenArgvs: string[][] = [];
    const execMock = vi.fn(async (_file: string, args: readonly string[]) => {
      seenArgvs.push([...args]);
      const dataIdx = args.indexOf('--data');
      if (dataIdx >= 0 && args[dataIdx + 1]?.startsWith('@')) {
        const tempFile = args[dataIdx + 1]!.slice(1);
        const buf = fs.readFileSync(tempFile);
        seenPayloads.push({
          bom: buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf,
          content: buf.toString('utf8'),
        });
      }
      if (args.includes('--dry-run')) {
        return { stdout: JSON.stringify({ ok: true, data: { dry_run: true } }), stderr: 'auto updated to v1.0.13' };
      }
      if (args[0] === 'video' && args[1] === 'list') {
        return {
          stdout: JSON.stringify({ ok: false, error: { code: 'AUTH_REQUIRED', message: 'not logged in' } }),
          stderr: '',
        };
      }
      return { stdout: JSON.stringify({ ok: true, data: { item_id: 'v-123' } }), stderr: '' };
    });

    const localInstaller = new DouyinInstallService(db, dir, {
      platform: 'darwin',
      arch: 'arm64',
      exec: async (_file, args) =>
        args[0] === '--version' ? { stdout: '1.0.13\n', stderr: '' } : { stdout: '', stderr: '' },
    });
    localInstaller.setSettings({ enabled: true, requireApprovalForWrites: true });
    const onSkillFilesUpdated = vi.fn();
    const broker = new DouyinBroker(localInstaller, { exec: execMock, onSkillFilesUpdated });

    const dry = await broker.dryRunWrite({
      argv: ['video', 'create', '--yes'],
      payload: { title: '中文标题', count: 1 },
      workspaceDir,
    });
    expect(dry.dryRunSupported).toBe(true);
    expect(dry.result.ok).toBe(true);
    expect(dry.commandPreview).toBe('douyin-open-cli video create --output json --yes');
    expect(seenArgvs[0]).toContain('--dry-run');
    expect(seenArgvs[0]).not.toContain('--yes');
    expect(seenPayloads[0]).toEqual({ bom: false, content: '{"title":"中文标题","count":1}' });

    await vi.waitFor(() => {
      expect(onSkillFilesUpdated).toHaveBeenCalledTimes(1);
    });

    const write = await broker.executeWrite({
      argv: ['video', 'create', '--dry-run'],
      payload: { title: '正式发布' },
      workspaceDir,
    });
    expect(write.ok).toBe(true);
    expect(seenArgvs[1]).toContain('--yes');
    expect(seenArgvs[1]).not.toContain('--dry-run');

    const queryRes = await broker.query({ argv: ['video', 'list'], workspaceDir });
    expect(queryRes.ok).toBe(false);
    expect(queryRes.authRequired).toBe(true);
    expect(broker.status().authState).toBe('logged_out');
  });

  it('safely reads help reference files only inside Buddy skill directory', async () => {
    const broker = new DouyinBroker(installer);
    const ref = await broker.help({ referencePath: 'references/video/read.md' });
    expect(ref.ok).toBe(true);
    expect(ref.text).toContain('# Video Read Ref');

    await expect(broker.help({ referencePath: '../../company.db' })).rejects.toThrow(/拒绝读取/);
  });
});
