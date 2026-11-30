import { describe, expect, it } from 'vitest';
import type { AppUpdateSnapshot } from '@opc/shared/domain';
import { hasPendingUpdateBadge } from './useAppUpdates';

function makeSnapshot(overrides: Partial<AppUpdateSnapshot> = {}): AppUpdateSnapshot {
  return {
    state: 'idle',
    currentVersion: '0.1.0',
    installMode: 'installer',
    autoCheck: true,
    skippedVersion: null,
    remindAfter: null,
    promptVisible: false,
    ...overrides,
  };
}

describe('hasPendingUpdateBadge', () => {
  it('shows badge for un-skipped available/downloading/ready updates only', () => {
    expect(hasPendingUpdateBadge(null)).toBe(false);
    expect(hasPendingUpdateBadge(makeSnapshot({ state: 'up-to-date' }))).toBe(false);
    expect(
      hasPendingUpdateBadge(makeSnapshot({ state: 'available', availableVersion: '0.2.0' })),
    ).toBe(true);
    expect(
      hasPendingUpdateBadge(makeSnapshot({ state: 'ready', availableVersion: '0.2.0' })),
    ).toBe(true);
    expect(
      hasPendingUpdateBadge(
        makeSnapshot({
          state: 'available',
          availableVersion: '0.2.0',
          skippedVersion: '0.2.0',
        }),
      ),
    ).toBe(false);
  });
});
