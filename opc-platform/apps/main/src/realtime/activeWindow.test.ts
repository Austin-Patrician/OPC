import { describe, expect, it } from 'vitest';
import type { RealtimePolicySpec } from '@opc/shared/domain';
import {
  isFlowExpired,
  isWithinActiveWindow,
  msUntilNextWindowChange,
} from './activeWindow';

describe('activeWindow', () => {
  it('checks startsAt, expiresAt, and weekday intraday windows accurately in Asia/Shanghai', () => {
    const policy: RealtimePolicySpec = {
      timezone: 'Asia/Shanghai',
      activeWindows: [
        { daysOfWeek: [1, 2, 3, 4, 5], start: '09:30', end: '15:00' },
      ],
      startsAt: Date.parse('2026-12-07T01:00:00Z'), // Mon 09:00 CST
      expiresAt: Date.parse('2026-12-07T08:00:00Z'), // Mon 16:00 CST
    };

    // Mon 09:20 CST -> before 09:30 window
    const beforeOpen = Date.parse('2026-12-07T01:20:00Z');
    expect(isWithinActiveWindow(policy, beforeOpen)).toBe(false);
    expect(msUntilNextWindowChange(policy, beforeOpen)).toBe(10 * 60_000);

    // Mon 10:00 CST -> inside window
    const midWindow = Date.parse('2026-12-07T02:00:00Z');
    expect(isWithinActiveWindow(policy, midWindow)).toBe(true);
    expect(msUntilNextWindowChange(policy, midWindow)).toBe(5 * 60 * 60_000);

    // Mon 16:00 CST -> expired
    const atExpiry = Date.parse('2026-12-07T08:00:00Z');
    expect(isFlowExpired(policy, atExpiry)).toBe(true);
    expect(isWithinActiveWindow(policy, atExpiry)).toBe(false);
    expect(msUntilNextWindowChange(policy, atExpiry)).toBeNull();
  });

  it('handles overnight wrap windows and previous-weekday mapping', () => {
    // Active Monday night 22:00 through Tuesday morning 04:00 in UTC
    const policy: RealtimePolicySpec = {
      timezone: 'UTC',
      activeWindows: [{ daysOfWeek: [1], start: '22:00', end: '04:00' }],
    };

    // 2026-12-07 is Monday
    expect(isWithinActiveWindow(policy, Date.parse('2026-12-07T22:30:00Z'))).toBe(true);
    // 2026-12-08 is Tuesday 03:30 UTC (continuation of Monday's overnight window)
    expect(isWithinActiveWindow(policy, Date.parse('2026-12-08T03:30:00Z'))).toBe(true);
    // 2026-12-08 is Tuesday 22:30 UTC (Tuesday night is NOT in daysOfWeek:[1])
    expect(isWithinActiveWindow(policy, Date.parse('2026-12-08T22:30:00Z'))).toBe(false);
  });
});
