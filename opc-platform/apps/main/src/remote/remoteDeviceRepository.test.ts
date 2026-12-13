import { describe, expect, it } from 'vitest';
import { openCompanyDatabase } from '../data/companyDatabase';
import { SCHEMA_VERSION } from '../data/schema';
import { RemoteDeviceRepository } from './remoteDeviceRepository';

const passthroughCipher = {
  encrypt: (plain: string) => Buffer.from(plain, 'utf8'),
  decrypt: (blob: Buffer) => blob.toString('utf8'),
};

describe('RemoteDeviceRepository & safe schema init', () => {
  it('creates remote_paired_device idempotently without bumping SCHEMA_VERSION or triggering pending V59', () => {
    const db = openCompanyDatabase(':memory:');
    // Confirm SCHEMA_VERSION remained untouched at 58 and fact/memory tables still exist
    expect(Number(db.pragma('user_version', { simple: true }))).toBe(SCHEMA_VERSION);
    const hasMemory = db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='memory'").get();
    expect(hasMemory).toBeTruthy();

    const repo = new RemoteDeviceRepository(db, passthroughCipher);
    expect(repo.getSettings().enabled).toBe(false);
    expect(repo.getSettings().lanPort).toBe(18_790);

    const updated = repo.updateSettings({
      enabled: true,
      lanPort: 19_001,
      customEndpointUrl: 'https://buddy.tail1234.ts.net/',
      relayUrl: 'https://relay.example.com/',
      defaultTier: 'standard',
    });
    expect(updated.enabled).toBe(true);
    expect(updated.lanPort).toBe(19_001);
    expect(updated.customEndpointUrl).toBe('https://buddy.tail1234.ts.net');
    expect(updated.relayUrl).toBe('wss://relay.example.com');
    expect(updated.defaultTier).toBe('standard');

    db.close();
  });

  it('persists host identity, paired devices, normalizes legacy browser_takeover rows, and handles revocations', async () => {
    const db = openCompanyDatabase(':memory:');
    const repo = new RemoteDeviceRepository(db, passthroughCipher);

    const id1 = await repo.getOrCreateHostIdentity();
    const id2 = await repo.getOrCreateHostIdentity();
    expect(id1.hostId).toBe(id2.hostId);
    expect(id1.signKeyPair.publicKeyB64).toBe(id2.signKeyPair.publicKeyB64);

    const dev = repo.upsertPairedDevice({
      id: 'android-pixel-9',
      name: 'Pixel 9',
      signPubB64: 'pub-key-1',
      tier: 'standard',
      lastIp: '192.168.1.42',
    });
    expect(dev.tier).toBe('standard');
    expect(repo.listDevices()).toHaveLength(1);

    // Simulate a legacy DB row storing the removed `browser_takeover` tier -> reads cleanly as `'standard'`.
    db.prepare("UPDATE remote_paired_device SET tier = 'browser_takeover' WHERE id = ?").run('android-pixel-9');
    expect(repo.getDevice('android-pixel-9')?.tier).toBe('standard');

    expect(repo.revokeDevice('android-pixel-9')).toBe(true);
    expect(repo.listDevices()).toHaveLength(0);
    expect(repo.listDevices(true)).toHaveLength(1);
    expect(repo.getDevice('android-pixel-9')?.revokedAt).toBeTruthy();

    db.close();
  });
});
