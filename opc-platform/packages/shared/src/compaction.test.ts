import { describe, expect, it } from 'vitest';
import {
  DEFAULT_COMPACTION_SETTINGS,
  DEFAULT_MODEL_CONTEXT_WINDOW,
  effectiveContextWindow,
  normalizeCompactionSettings,
  resolveRouterCompactionThresholds,
  resolveWorkerCompactionThresholds,
} from './domain';

describe('compaction threshold policy', () => {
  it('effectiveContextWindow 对缺失或 <=0 的窗口兜底为 128K', () => {
    expect(effectiveContextWindow(undefined)).toBe(DEFAULT_MODEL_CONTEXT_WINDOW);
    expect(effectiveContextWindow(0)).toBe(DEFAULT_MODEL_CONTEXT_WINDOW);
    expect(effectiveContextWindow(-100)).toBe(DEFAULT_MODEL_CONTEXT_WINDOW);
    expect(effectiveContextWindow(Number.NaN)).toBe(DEFAULT_MODEL_CONTEXT_WINDOW);
    expect(effectiveContextWindow(272_000)).toBe(272_000);
    expect(effectiveContextWindow(1_000_000)).toBe(1_000_000);
  });

  it('normalizeCompactionSettings 兼容缺省 safetyMarginPercent 并正确钳位', () => {
    const legacy = normalizeCompactionSettings({
      enabled: true,
      reserveTokens: 16_384,
      keepRecentTokens: 20_000,
      backgroundTokens: 32_768,
    });
    expect(legacy.safetyMarginPercent).toBe(15);

    const clamped = normalizeCompactionSettings({
      enabled: false,
      reserveTokens: 100,
      keepRecentTokens: -5,
      backgroundTokens: 2_000_000,
      safetyMarginPercent: 99,
    });
    expect(clamped).toEqual({
      enabled: false,
      reserveTokens: 1024,
      keepRecentTokens: 0,
      backgroundTokens: 1_000_000,
      safetyMarginPercent: 40,
    });
  });

  it('Worker 在默认 15% 安全留白下将 1M 与 1.05M 阻塞线控制在 900K 以下并响应页面微调', () => {
    const m1 = resolveWorkerCompactionThresholds(DEFAULT_COMPACTION_SETTINGS, 1_000_000);
    expect(m1.safetyMarginTokens).toBe(150_000);
    expect(m1.effectiveReserveTokens).toBe(166_384);
    expect(m1.blockingTokens).toBe(833_616);
    expect(m1.blockingTokens).toBeLessThan(900_000);
    expect(m1.backgroundTokensTrigger).toBe(800_848);

    const gemini1m = resolveWorkerCompactionThresholds(DEFAULT_COMPACTION_SETTINGS, 1_048_576);
    expect(gemini1m.blockingTokens).toBeLessThan(900_000);
    expect(gemini1m.backgroundTokensTrigger).toBeLessThan(900_000);

    // 128K 及以下不额外扣安全留白
    const w128 = resolveWorkerCompactionThresholds(DEFAULT_COMPACTION_SETTINGS, 128_000);
    expect(w128.safetyMarginTokens).toBe(0);
    expect(w128.blockingTokens).toBe(111_616);
    expect(w128.backgroundTokensTrigger).toBe(78_848);

    // 调整页面 backgroundTokens 与 reserveTokens 应 1:1 平移实际触发点
    const tuned = resolveWorkerCompactionThresholds(
      { ...DEFAULT_COMPACTION_SETTINGS, reserveTokens: 20_000, backgroundTokens: 100_000 },
      1_000_000,
    );
    expect(tuned.blockingTokens).toBe(830_000);
    expect(tuned.backgroundTokensTrigger).toBe(730_000);
  });

  it('Router 对超过 272K 的模型按 272K 有效上限计算并换算 pi-durable 阻塞预留', () => {
    const r1m = resolveRouterCompactionThresholds(DEFAULT_COMPACTION_SETTINGS, 1_000_000);
    expect(r1m.realWindow).toBe(1_000_000);
    expect(r1m.effectiveWindow).toBe(272_000);
    expect(r1m.blockingTokens).toBe(255_616);
    expect(r1m.backgroundTokensTrigger).toBe(222_848);
    expect(1_000_000 - r1m.effectiveReserveTokens).toBe(255_616);

    const r200k = resolveRouterCompactionThresholds(DEFAULT_COMPACTION_SETTINGS, 200_000);
    expect(r200k.effectiveWindow).toBe(200_000);
    expect(r200k.effectiveReserveTokens).toBe(DEFAULT_COMPACTION_SETTINGS.reserveTokens);
    expect(r200k.blockingTokens).toBe(183_616);
    expect(r200k.backgroundTokensTrigger).toBe(150_848);
  });
});
