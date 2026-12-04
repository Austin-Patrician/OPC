import { describe, expect, it } from 'vitest';
import {
  isMethodAllowedForTier,
  isRemoteMethod,
  REMOTE_BROWSER_TAKEOVER_METHODS,
  REMOTE_STANDARD_METHODS,
} from './capabilities';

describe('remote-protocol capabilities allowlist', () => {
  it('never exposes secret-reading or desktop-local dangerous methods', () => {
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
    ];
    for (const method of forbidden) {
      expect(isRemoteMethod(method)).toBe(false);
      expect(isMethodAllowedForTier(method, 'standard')).toBe(false);
      expect(isMethodAllowedForTier(method, 'browser_takeover')).toBe(false);
    }
  });

  it('strictly gates browser takeover methods to browser_takeover tier', () => {
    for (const method of REMOTE_STANDARD_METHODS) {
      expect(isMethodAllowedForTier(method, 'standard')).toBe(true);
      expect(isMethodAllowedForTier(method, 'browser_takeover')).toBe(true);
    }
    for (const method of REMOTE_BROWSER_TAKEOVER_METHODS) {
      expect(isMethodAllowedForTier(method, 'standard')).toBe(false);
      expect(isMethodAllowedForTier(method, 'browser_takeover')).toBe(true);
    }
  });
});
