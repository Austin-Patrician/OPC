import { describe, expect, it } from 'vitest';
import type { RealtimeFlowSpec } from '@opc/shared/domain';
import { RealtimeEvaluator } from './evaluator';

function makeSpec(
  evaluate: RealtimeFlowSpec['evaluate'],
  policy?: RealtimeFlowSpec['policy'],
): RealtimeFlowSpec {
  return {
    source: { kind: 'http', url: 'https://example.com', intervalMs: 3_000 },
    extract: { fields: [{ name: 'v', kind: 'meta', prop: 'status' }] },
    evaluate,
    ...(policy ? { policy } : {}),
    reaction: { mode: 'notify_direct' },
  };
}

describe('RealtimeEvaluator', () => {
  it('supports scalar comparisons, between, string, regex, and boolean combinators', () => {
    const evaluator = new RealtimeEvaluator(
      makeSpec({
        op: 'all',
        conditions: [
          { op: 'between', field: 'price', min: 10, max: 20 },
          { op: 'contains', field: 'status', needle: 'OPEN', caseSensitive: false },
          { op: 'not', condition: { op: 'matches', field: 'tag', pattern: '^skip-' } },
        ],
      }),
    );

    expect(
      evaluator.evaluateSample({ price: 9, status: 'open', tag: 'ok' }, 1_000).shouldTrigger,
    ).toBe(false);
    const hit = evaluator.evaluateSample({ price: 15, status: 'Now Open', tag: 'go' }, 2_000);
    expect(hit.matched).toBe(true);
    expect(hit.shouldTrigger).toBe(true);
    // Edge trigger suppresses consecutive identical true samples
    expect(
      evaluator.evaluateSample({ price: 16, status: 'Now Open', tag: 'go' }, 3_000).shouldTrigger,
    ).toBe(false);
  });

  it('implements cross_above / cross_below with optional hysteresis band', () => {
    const plainCross = new RealtimeEvaluator(
      makeSpec({ op: 'cross_below', field: 'p', threshold: 100 }),
    );
    expect(plainCross.evaluateSample({ p: 102 }, 1_000).shouldTrigger).toBe(false);
    expect(plainCross.evaluateSample({ p: 99 }, 2_000).shouldTrigger).toBe(true);
    expect(plainCross.evaluateSample({ p: 98 }, 3_000).shouldTrigger).toBe(false);

    const buffered = new RealtimeEvaluator(
      makeSpec({ op: 'cross_below', field: 'p', threshold: 100, hysteresis: 3 }),
    );
    expect(buffered.evaluateSample({ p: 102 }, 1_000).shouldTrigger).toBe(false);
    expect(buffered.evaluateSample({ p: 99.5 }, 2_000).shouldTrigger).toBe(true);
    // Jitter just above 100 (< 103) remains latched and does not re-trigger when dropping back
    expect(buffered.evaluateSample({ p: 101 }, 3_000).shouldTrigger).toBe(false);
    expect(buffered.evaluateSample({ p: 99 }, 4_000).shouldTrigger).toBe(false);
    // Reset band reached (>= 103), then new drop triggers again
    expect(buffered.evaluateSample({ p: 104 }, 5_000).matched).toBe(false);
    expect(buffered.evaluateSample({ p: 99 }, 6_000).shouldTrigger).toBe(true);
  });

  it('computes sliding window_delta and window_pct_change', () => {
    const pctWatch = new RealtimeEvaluator(
      makeSpec({
        op: 'window_pct_change',
        field: 'price',
        windowMs: 60_000,
        direction: 'down',
        threshold: 5,
      }),
    );

    expect(pctWatch.evaluateSample({ price: 100 }, 10_000).shouldTrigger).toBe(false);
    expect(pctWatch.evaluateSample({ price: 98 }, 30_000).shouldTrigger).toBe(false);
    const drop = pctWatch.evaluateSample({ price: 94 }, 50_000);
    expect(drop.matched).toBe(true);
    expect(drop.shouldTrigger).toBe(true);
    expect(drop.reasons[0]).toContain('-6.00%');
  });

  it('detects generic field transitions and every_change / level / cooldown / consecutiveMatches', () => {
    const trans = new RealtimeEvaluator(
      makeSpec(
        { op: 'transition', field: 'state', from: 'sold_out', to: 'available' },
        { triggerMode: 'every_change' },
      ),
    );
    expect(trans.evaluateSample({ state: 'sold_out' }, 1_000).shouldTrigger).toBe(false);
    expect(trans.evaluateSample({ state: 'available' }, 2_000).shouldTrigger).toBe(true);

    const debouncedCooldown = new RealtimeEvaluator(
      makeSpec(
        { op: 'gte', field: 'errRate', value: 5 },
        { triggerMode: 'level', consecutiveMatches: 2, cooldownMs: 10_000 },
      ),
    );
    expect(debouncedCooldown.evaluateSample({ errRate: 6 }, 1_000).shouldTrigger).toBe(false);
    expect(debouncedCooldown.evaluateSample({ errRate: 7 }, 2_000).shouldTrigger).toBe(true);
    // Cooldown blocks trigger at 5_000 (< 12_000), permits again at 13_000
    expect(debouncedCooldown.evaluateSample({ errRate: 8 }, 5_000).shouldTrigger).toBe(false);
    expect(debouncedCooldown.evaluateSample({ errRate: 9 }, 13_000).shouldTrigger).toBe(true);
  });

  it('evaluates silence conditions when samples stop arriving', () => {
    const silenceWatch = new RealtimeEvaluator(
      makeSpec({ op: 'silence', timeoutMs: 5_000 }),
    );
    expect(silenceWatch.evaluateSilence(10_000)).toBeNull();
    expect(silenceWatch.evaluateSample({ alive: true }, 10_000).shouldTrigger).toBe(false);
    expect(silenceWatch.evaluateSilence(13_000)?.shouldTrigger).toBe(false);
    const silent = silenceWatch.evaluateSilence(16_000);
    expect(silent?.matched).toBe(true);
    expect(silent?.shouldTrigger).toBe(true);
  });
});
