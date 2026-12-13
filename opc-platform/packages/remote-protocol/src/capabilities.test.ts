import { describe, expect, it } from 'vitest';
import {
  isMethodAllowedForTier,
  isRemoteMethod,
  normalizeCapabilityTier,
  REMOTE_STANDARD_METHODS,
} from './capabilities';

describe('remote-protocol capabilities allowlist', () => {
  it('never exposes secret-reading, desktop-local dangerous methods, or removed remoteBrowser takeover RPCs', () => {
    const forbidden = [
      'models.getKey',
      'models:getKey',
      'models.setKey',
      'app.openLocalPath',
      'app.revealLocalPath',
      'window.minimize',
      'window.close',
      'buddy.syncState',
      'runtime.chooseBinary',
      'runtime.setShellExecution',
      'desktop.capturePreview',
      'remote.approvePairing',
      'remote.revokeDevice',
      'browser.status',
      'remoteBrowser.listTargets',
      'remoteBrowser.startStream',
      'remoteBrowser.stopStream',
      'remoteBrowser.inputEvent',
      'remoteBrowser.navigate',
    ];
    for (const method of forbidden) {
      expect(isRemoteMethod(method)).toBe(false);
      expect(isMethodAllowedForTier(method, 'standard')).toBe(false);
    }
  });

  it('allows standard collaboration methods and normalizes legacy tier values to standard', () => {
    for (const method of REMOTE_STANDARD_METHODS) {
      expect(isRemoteMethod(method)).toBe(true);
      expect(isMethodAllowedForTier(method, 'standard')).toBe(true);
    }
    expect(normalizeCapabilityTier('browser_takeover')).toBe('standard');
    expect(normalizeCapabilityTier('standard')).toBe('standard');
    expect(normalizeCapabilityTier(undefined)).toBe('standard');
  });
});
