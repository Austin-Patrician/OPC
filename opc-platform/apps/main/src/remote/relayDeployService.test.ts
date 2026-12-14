import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { openCompanyDatabase, type CompanyDatabase } from '../data/companyDatabase';
import {
  buildRelayEndpointUrl,
  normalizeRelayDomain,
  RelayDeployService,
  relayUrlToHealthHttpUrl,
  type SshConnector,
} from './relayDeployService';

const tempDirs: string[] = [];
const openDbs: CompanyDatabase[] = [];

function createFixture() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'buddy-relay-deploy-'));
  tempDirs.push(dir);
  const db = openCompanyDatabase(path.join(dir, 'company.db'));
  openDbs.push(db);

  const bundleDir = path.join(dir, 'relay');
  fs.mkdirSync(bundleDir, { recursive: true });
  const bundleContent = Buffer.from('// buddy-relay bundled test fixture\nconsole.log("ok");\n');
  const sha256 = crypto.createHash('sha256').update(bundleContent).digest('hex');
  fs.writeFileSync(path.join(bundleDir, 'buddy-relay.mjs'), bundleContent);
  fs.writeFileSync(
    path.join(bundleDir, 'manifest.json'),
    JSON.stringify({ version: '0.4.2', protocolVersion: 1, sha256 }),
  );
  return { dir, db, bundleDir, sha256 };
}

afterEach(() => {
  while (openDbs.length > 0) {
    openDbs.pop()?.close();
  }
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe('RelayDeployService', () => {
  it('normalizes domains, endpoints, and health probe URLs safely', () => {
    expect(normalizeRelayDomain('https://relay.example.com/')).toBe('relay.example.com');
    expect(normalizeRelayDomain('')).toBe('');
    expect(() => normalizeRelayDomain('bad domain; rm -rf /')).toThrow();
    expect(buildRelayEndpointUrl('1.2.3.4', 8787, '')).toBe('ws://1.2.3.4:8787');
    expect(buildRelayEndpointUrl('1.2.3.4', 8787, 'relay.example.com')).toBe('wss://relay.example.com');
    expect(relayUrlToHealthHttpUrl('ws://1.2.3.4:8787/')).toEqual({
      relayUrl: 'ws://1.2.3.4:8787',
      healthUrl: 'http://1.2.3.4:8787/health',
    });
    expect(relayUrlToHealthHttpUrl('https://relay.example.com')).toEqual({
      relayUrl: 'wss://relay.example.com',
      healthUrl: 'https://relay.example.com/health',
    });
  });

  it('deploys via SFTP, verifies sha256, probes external /health, applies relayUrl, and never persists passwords', async () => {
    const { db, bundleDir, sha256 } = createFixture();
    const uploadedFiles: Array<{ remotePath: string; size: number }> = [];
    const execCommands: string[] = [];
    const appliedUrls: string[] = [];

    const mockConnector: SshConnector = async () => ({
      ok: true,
      session: {
        hostKeyFingerprint: 'SHA256:test-fingerprint-aaa',
        exec: async (cmd) => {
          execCommands.push(cmd);
          if (cmd.includes('echo "ARCH=')) {
            return {
              code: 0,
              stdout: 'ARCH=x86_64\nUID=0\nSYSTEMCTL=/usr/bin/systemctl\nCURL=/usr/bin/curl\nNODE_BIN=/usr/bin/node\nNODE_MAJOR=22\nSUDO=root\n',
              stderr: '',
            };
          }
          if (cmd.includes('sha256sum')) {
            return { code: 0, stdout: `${sha256}\n`, stderr: '' };
          }
          if (cmd.includes('http://127.0.0.1:8787/health')) {
            return { code: 0, stdout: '{"ok":true,"version":"0.4.2"}', stderr: '' };
          }
          return { code: 0, stdout: '', stderr: '' };
        },
        uploadBuffer: async (remotePath, data) => {
          uploadedFiles.push({ remotePath, size: data.byteLength });
        },
        close: vi.fn(),
      },
    });

    const mockFetch: typeof globalThis.fetch = vi.fn(async () =>
      new Response(JSON.stringify({ ok: true, version: '0.4.2', protocolVersion: 1, restricted: true }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    );

    const progressStages: string[] = [];
    const service = new RelayDeployService({
      db,
      appVersion: '0.4.2',
      bundleSearchDirs: [bundleDir],
      getHostIdentity: async () => ({ hostId: 'host-abc', hostSignPub: 'PUBKEY_XYZ' }),
      applyDeployedRelayUrl: async (url) => {
        appliedUrls.push(url);
      },
      onProgress: (evt) => progressStages.push(evt.stage),
      sshConnector: mockConnector,
      fetchImpl: mockFetch,
    });

    const result = await service.deploy({
      host: '47.99.1.2',
      sshPort: 22,
      username: 'root',
      authMode: 'password',
      password: 'super-secret-password-never-saved',
      relayPort: 8787,
      restrictToThisHost: true,
    });

    expect(result.ok).toBe(true);
    expect(result.status).toBe('deployed');
    expect(result.relayUrl).toBe('ws://47.99.1.2:8787');
    expect(result.version).toBe('0.4.2');
    expect(uploadedFiles).toHaveLength(1);
    expect(appliedUrls).toEqual(['ws://47.99.1.2:8787']);
    expect(progressStages).toContain('uploading_bundle');
    expect(progressStages.at(-1)).toBe('done');
    expect(execCommands.some((c) => c.includes('RELAY_ALLOWED_HOST_PUBS=PUBKEY_XYZ'))).toBe(true);

    // Saved profile retains non-sensitive host metadata and hostKeyFingerprint, NEVER password.
    const saved = service.getSavedProfile();
    expect(saved?.host).toBe('47.99.1.2');
    expect(saved?.hostKeyFingerprint).toBe('SHA256:test-fingerprint-aaa');
    expect(saved?.lastDeployedVersion).toBe('0.4.2');
    const rawRow = db
      .prepare('SELECT value FROM app_setting WHERE key = ?')
      .get('remote.relay_deploy_profile') as { value: string };
    expect(rawRow.value).not.toContain('super-secret-password-never-saved');
  });

  it('classifies cloud security group blocking as firewall_blocked when local /health passes but external fails', async () => {
    const { db, bundleDir, sha256 } = createFixture();
    const mockConnector: SshConnector = async () => ({
      ok: true,
      session: {
        hostKeyFingerprint: 'SHA256:fw-host',
        exec: async (cmd) => {
          if (cmd.includes('echo "ARCH=')) {
            return {
              code: 0,
              stdout: 'ARCH=aarch64\nUID=0\nSYSTEMCTL=/bin/systemctl\nCURL=/usr/bin/curl\nNODE_BIN=\nNODE_MAJOR=0\nSUDO=root\n',
              stderr: '',
            };
          }
          if (cmd.includes('npmmirror.com')) {
            return { code: 0, stdout: 'SOURCE=npmmirror\n', stderr: '' };
          }
          if (cmd.includes('sha256sum')) {
            return { code: 0, stdout: `${sha256}\n`, stderr: '' };
          }
          if (cmd.includes('http://127.0.0.1:8787/health')) {
            return { code: 0, stdout: '{"ok":true,"version":"0.4.2"}', stderr: '' };
          }
          return { code: 0, stdout: '', stderr: '' };
        },
        uploadBuffer: async () => undefined,
        close: vi.fn(),
      },
    });

    const failingFetch: typeof globalThis.fetch = vi.fn(async () => {
      throw new Error('connect ETIMEDOUT');
    });

    const service = new RelayDeployService({
      db,
      appVersion: '0.4.2',
      bundleSearchDirs: [bundleDir],
      getHostIdentity: async () => ({ hostId: 'host-fw', hostSignPub: 'PUBKEY_FW' }),
      applyDeployedRelayUrl: vi.fn(),
      sshConnector: mockConnector,
      fetchImpl: failingFetch,
    });

    const result = await service.deploy({
      host: '120.77.1.2',
      username: 'root',
      authMode: 'password',
      password: 'pw',
      relayPort: 8787,
    });

    expect(result.ok).toBe(false);
    expect(result.status).toBe('firewall_blocked');
    expect(result.relayUrl).toBe('ws://120.77.1.2:8787');
    expect(result.error).toContain('安全组');
  });

  it('aborts with host_key_changed on SSH TOFU fingerprint mismatch', async () => {
    const { db, bundleDir } = createFixture();
    const mockConnector: SshConnector = async () => ({
      ok: false,
      reason: 'host_key_changed',
      hostKeyFingerprint: 'SHA256:new-key',
      expectedFingerprint: 'SHA256:old-key',
      error: 'SSH host key changed',
    });

    const service = new RelayDeployService({
      db,
      appVersion: '0.4.2',
      bundleSearchDirs: [bundleDir],
      getHostIdentity: async () => ({ hostId: 'host-1', hostSignPub: 'PUB' }),
      applyDeployedRelayUrl: vi.fn(),
      sshConnector: mockConnector,
    });

    const res = await service.deploy({
      host: '1.2.3.4',
      username: 'root',
      authMode: 'password',
      password: 'pw',
    });
    expect(res.ok).toBe(false);
    expect(res.status).toBe('host_key_changed');
    expect(res.hostKeyFingerprint).toBe('SHA256:new-key');
    expect(res.expectedFingerprint).toBe('SHA256:old-key');
  });

  it('builds copyable install command and docker-compose snippet with pinned desktop key', async () => {
    const { db, bundleDir } = createFixture();
    const service = new RelayDeployService({
      db,
      appVersion: '0.4.2',
      bundleSearchDirs: [bundleDir],
      getHostIdentity: async () => ({ hostId: 'host-1', hostSignPub: 'MY_PUB_KEY_123' }),
      applyDeployedRelayUrl: vi.fn(),
    });

    const guide = await service.getInstallGuide({ relayPort: 9876, domain: 'relay.test.cn' });
    expect(guide.bundledVersion).toBe('0.4.2');
    expect(guide.shellCommand).toContain('releases/download/relay-latest/buddy-relay-install.sh');
    expect(guide.shellCommand).not.toContain('releases/latest/download/buddy-relay-install.sh');
    expect(guide.shellCommand).toContain('--port 9876');
    expect(guide.shellCommand).toContain('MY_PUB_KEY_123');
    expect(guide.shellCommand).toContain('relay.test.cn');
    expect(guide.dockerComposeYaml).toContain('RELAY_ALLOWED_HOST_PUBS: "MY_PUB_KEY_123"');
    expect(guide.dockerComposeYaml).toContain('9876:9876');
  });
});
