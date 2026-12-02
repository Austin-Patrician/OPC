import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  McpSecretMissingError,
  McpSecretStore,
  resolveConfigSecrets,
  type McpSecretCipher,
} from './secrets';
import type { McpServerConfig } from './contract';

const cipher: McpSecretCipher = {
  encrypt: (plain) => Buffer.from([...Buffer.from(plain, 'utf8')].map((byte) => byte ^ 0xaa)),
  decrypt: (ciphertext) =>
    Buffer.from([...ciphertext].map((byte) => byte ^ 0xaa)).toString('utf8'),
};

let dir: string;

beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), 'opc-mcp-secrets-'));
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

describe('McpSecretStore & placeholder expansion', () => {
  it('encrypts secrets on disk without writing plaintext and lists only key names', () => {
    const file = path.join(dir, 'mcp-secrets.json');
    const store = new McpSecretStore(file, cipher);
    store.setMany('amap', { AMAP_KEY: 'super-amap-secret-123' });

    expect(store.listKeys('amap')).toEqual(['AMAP_KEY']);
    expect(store.get('amap', 'AMAP_KEY')).toBe('super-amap-secret-123');

    const rawDisk = readFileSync(file, 'utf8');
    expect(rawDisk).not.toContain('super-amap-secret-123');
  });

  it('resolves placeholders in query URLs (URL-encoded), HTTP headers, oauth.clientSecret, and stdio env', () => {
    const file = path.join(dir, 'mcp-secrets.json');
    const store = new McpSecretStore(file, cipher);
    store.setMany('amap', { AMAP_KEY: 'a+b/c=1' });
    store.setMany('mcdonalds', { MCD_TOKEN: 'tok-999', CLIENT_SEC: 'cs-888' });
    store.setMany('local-tool', { LOCAL_KEY: 'env-777' });

    const amapConfig: McpServerConfig = {
      name: 'amap',
      url: 'https://mcp.amap.com/mcp?key=${AMAP_KEY}',
    };
    const resolvedAmap = resolveConfigSecrets(amapConfig, store, {});
    expect('url' in resolvedAmap && resolvedAmap.url).toBe(
      'https://mcp.amap.com/mcp?key=a%2Bb%2Fc%3D1',
    );

    const mcdConfig: McpServerConfig = {
      name: 'mcdonalds',
      url: 'https://mcp.mcd.cn',
      headers: { Authorization: 'Bearer ${MCD_TOKEN}' },
      oauth: { clientId: 'cid', clientSecret: '${CLIENT_SEC}' },
    };
    const resolvedMcd = resolveConfigSecrets(mcdConfig, store, {});
    expect('headers' in resolvedMcd && resolvedMcd.headers?.Authorization).toBe('Bearer tok-999');
    expect('oauth' in resolvedMcd && resolvedMcd.oauth?.clientSecret).toBe('cs-888');

    const stdioConfig: McpServerConfig = {
      name: 'local-tool',
      command: 'node',
      env: { MY_KEY: '${LOCAL_KEY}' },
    };
    const resolvedStdio = resolveConfigSecrets(stdioConfig, store, {});
    expect('env' in resolvedStdio && resolvedStdio.env?.MY_KEY).toBe('env-777');
  });

  it('throws McpSecretMissingError when required placeholders are absent', () => {
    const store = new McpSecretStore(path.join(dir, 'mcp-secrets.json'), cipher);
    const config: McpServerConfig = {
      name: 'amap',
      url: 'https://mcp.amap.com/mcp?key=${AMAP_KEY}',
    };
    expect(() => resolveConfigSecrets(config, store, {})).toThrow(McpSecretMissingError);
  });

  it('deletes server secrets cleanly and removes empty file', () => {
    const file = path.join(dir, 'mcp-secrets.json');
    const store = new McpSecretStore(file, cipher);
    store.setMany('amap', { AMAP_KEY: 'abc' });
    store.deleteServer('amap');
    expect(store.listKeys('amap')).toEqual([]);
    expect(() => readFileSync(file, 'utf8')).toThrow();
  });
});
