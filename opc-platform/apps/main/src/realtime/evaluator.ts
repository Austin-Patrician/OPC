import type {
  RealtimeConditionExpr,
  RealtimeFlowSpec,
  RealtimeFlowState,
  RealtimeSample,
  RealtimeSampleValue,
} from '@opc/shared/domain';

export interface TimedSample {
  observedAt: number;
  sample: RealtimeSample;
}

export interface EvaluationOutcome {
  matched: boolean;
  shouldTrigger: boolean;
  reasons: string[];
  nextState: RealtimeFlowState;
}

const MAX_HISTORY = 1_000;

function asFiniteNumber(val: RealtimeSampleValue | undefined): number | null {
  return typeof val === 'number' && Number.isFinite(val) ? val : null;
}

function asText(val: RealtimeSampleValue | undefined): string | null {
  if (val === undefined || val === null) return null;
  return String(val);
}

/** Collects all sample field names referenced by a condition expression AST. */
export function collectReferencedFields(expr: RealtimeConditionExpr): string[] {
  const fields = new Set<string>();
  const walk = (node: RealtimeConditionExpr): void => {
    switch (node.op) {
      case 'all':
      case 'any':
        for (const child of node.conditions) walk(child);
        return;
      case 'not':
        walk(node.condition);
        return;
      case 'silence':
        return;
      default:
        fields.add(node.field);
    }
  };
  walk(expr);
  return [...fields];
}

/** Returns true if any branch of the condition expression contains a `silence` check. */
export function hasSilenceCondition(expr: RealtimeConditionExpr): boolean {
  switch (expr.op) {
    case 'silence':
      return true;
    case 'all':
    case 'any':
      return expr.conditions.some(hasSilenceCondition);
    case 'not':
      return hasSilenceCondition(expr.condition);
    default:
      return false;
  }
}

/** Computes the largest sliding-window duration referenced in milliseconds. */
export function maxConditionWindowMs(expr: RealtimeConditionExpr): number {
  switch (expr.op) {
    case 'window_delta':
    case 'window_pct_change':
      return expr.windowMs;
    case 'all':
    case 'any':
      return expr.conditions.reduce((max, child) => Math.max(max, maxConditionWindowMs(child)), 0);
    case 'not':
      return maxConditionWindowMs(expr.condition);
    default:
      return 0;
  }
}

function stableSampleSignature(sample: RealtimeSample): string {
  const entries = Object.keys(sample)
    .sort()
    .map((key) => [key, sample[key] ?? null]);
  return JSON.stringify(entries);
}

export class RealtimeEvaluator {
  private readonly history: TimedSample[] = [];
  private readonly crossLatches = new Map<string, boolean>();
  private lastSample: RealtimeSample | null;
  private prevSample: RealtimeSample | null;
  private isConditionMet: boolean;
  private consecutiveMatches: number;
  private lastCheckedAt: number | null;
  private lastTriggeredAt: number | null;
  private consecutiveErrors: number;
  private lastError: string | null;
  private lastTriggeredSignature: string | null = null;
  private readonly windowRetentionMs: number;

  constructor(
    private spec: RealtimeFlowSpec,
    initialState?: RealtimeFlowState,
  ) {
    this.lastSample = initialState?.lastSample ? { ...initialState.lastSample } : null;
    this.prevSample = initialState?.prevSample ? { ...initialState.prevSample } : null;
    this.isConditionMet = initialState?.isConditionMet ?? false;
    this.consecutiveMatches = initialState?.consecutiveMatches ?? 0;
    this.lastCheckedAt = initialState?.lastCheckedAt ?? null;
    this.lastTriggeredAt = initialState?.lastTriggeredAt ?? null;
    this.consecutiveErrors = initialState?.consecutiveErrors ?? 0;
    this.lastError = initialState?.lastError ?? null;
    this.windowRetentionMs = Math.max(maxConditionWindowMs(spec.evaluate) + 60_000, 60_000);

    if (this.lastSample && this.lastCheckedAt !== null) {
      this.history.push({ observedAt: this.lastCheckedAt, sample: this.lastSample });
      this.lastTriggeredSignature =
        this.lastTriggeredAt !== null ? stableSampleSignature(this.lastSample) : null;
    }
  }

  snapshotState(): RealtimeFlowState {
    return {
      lastSample: this.lastSample ? { ...this.lastSample } : null,
      prevSample: this.prevSample ? { ...this.prevSample } : null,
      isConditionMet: this.isConditionMet,
      consecutiveMatches: this.consecutiveMatches,
      lastCheckedAt: this.lastCheckedAt,
      lastTriggeredAt: this.lastTriggeredAt,
      consecutiveErrors: this.consecutiveErrors,
      lastError: this.lastError,
    };
  }

  evaluateSample(sample: RealtimeSample, observedAt: number): EvaluationOutcome {
    const prev = this.lastSample;
    this.prevSample = prev;
    this.lastSample = { ...sample };
    this.lastCheckedAt = observedAt;
    this.consecutiveErrors = 0;
    this.lastError = null;

    this.history.push({ observedAt, sample: this.lastSample });
    this.pruneHistory(observedAt);

    const { matched, reasons } = this.evalNode(this.spec.evaluate, {
      sample: this.lastSample,
      prevSample: prev,
      now: observedAt,
      lastObservedAt: observedAt,
      nodePath: 'root',
    });

    return this.advanceStateMachine(matched, reasons, observedAt, this.lastSample);
  }

  evaluateSilence(now: number): EvaluationOutcome | null {
    if (!hasSilenceCondition(this.spec.evaluate) || this.lastCheckedAt === null) {
      return null;
    }
    const sample = this.lastSample ?? {};
    const { matched, reasons } = this.evalNode(this.spec.evaluate, {
      sample,
      prevSample: this.prevSample,
      now,
      lastObservedAt: this.lastCheckedAt,
      nodePath: 'root',
    });
    return this.advanceStateMachine(matched, reasons, now, sample, false);
  }

  recordError(errorMessage: string, at: number): RealtimeFlowState {
    this.consecutiveErrors += 1;
    this.lastError = errorMessage;
    this.lastCheckedAt = at;
    return this.snapshotState();
  }

  recordNotModified(at: number): RealtimeFlowState {
    this.consecutiveErrors = 0;
    this.lastError = null;
    this.lastCheckedAt = at;
    return this.snapshotState();
  }

  private pruneHistory(now: number): void {
    const cutoff = now - this.windowRetentionMs;
    while (this.history.length > 0 && this.history[0]!.observedAt < cutoff) {
      this.history.shift();
    }
    while (this.history.length > MAX_HISTORY) {
      this.history.shift();
    }
  }

  private advanceStateMachine(
    rawMatched: boolean,
    reasons: string[],
    now: number,
    sample: RealtimeSample,
    allowSignatureChange = true,
  ): EvaluationOutcome {
    const policy = this.spec.policy;
    const requiredMatches = policy?.consecutiveMatches ?? 1;
    const nextConsecutive = rawMatched ? this.consecutiveMatches + 1 : 0;
    const conditionSatisfied = nextConsecutive >= requiredMatches;

    const triggerMode = policy?.triggerMode ?? 'edge';
    const cooldownMs = policy?.cooldownMs ?? 0;
    const cooldownOk =
      this.lastTriggeredAt === null || now - this.lastTriggeredAt >= cooldownMs;

    const sampleSig = stableSampleSignature(sample);
    let shouldByMode = false;
    if (conditionSatisfied) {
      if (triggerMode === 'edge') {
        shouldByMode = !this.isConditionMet;
      } else if (triggerMode === 'level') {
        shouldByMode = true;
      } else {
        shouldByMode = allowSignatureChange
          ? sampleSig !== this.lastTriggeredSignature
          : !this.isConditionMet;
      }
    }

    const shouldTrigger = shouldByMode && cooldownOk;
    this.isConditionMet = conditionSatisfied;
    this.consecutiveMatches = nextConsecutive;
    if (shouldTrigger) {
      this.lastTriggeredAt = now;
      this.lastTriggeredSignature = sampleSig;
    }

    return {
      matched: rawMatched,
      shouldTrigger,
      reasons,
      nextState: this.snapshotState(),
    };
  }

  private evalNode(
    expr: RealtimeConditionExpr,
    ctx: {
      sample: RealtimeSample;
      prevSample: RealtimeSample | null;
      now: number;
      lastObservedAt: number;
      nodePath: string;
    },
  ): { matched: boolean; reasons: string[] } {
    switch (expr.op) {
      case 'all': {
        const allReasons: string[] = [];
        for (let idx = 0; idx < expr.conditions.length; idx += 1) {
          const res = this.evalNode(expr.conditions[idx]!, {
            ...ctx,
            nodePath: `${ctx.nodePath}.all[${idx}]`,
          });
          if (!res.matched) return { matched: false, reasons: [] };
          allReasons.push(...res.reasons);
        }
        return { matched: true, reasons: allReasons };
      }

      case 'any': {
        const anyReasons: string[] = [];
        for (let idx = 0; idx < expr.conditions.length; idx += 1) {
          const res = this.evalNode(expr.conditions[idx]!, {
            ...ctx,
            nodePath: `${ctx.nodePath}.any[${idx}]`,
          });
          if (res.matched) anyReasons.push(...res.reasons);
        }
        return { matched: anyReasons.length > 0, reasons: anyReasons };
      }

      case 'not': {
        const inner = this.evalNode(expr.condition, {
          ...ctx,
          nodePath: `${ctx.nodePath}.not`,
        });
        return inner.matched
          ? { matched: false, reasons: [] }
          : { matched: true, reasons: ['否定条件成立'] };
      }

      case 'eq':
      case 'neq': {
        const current = ctx.sample[expr.field] ?? null;
        const ok = expr.op === 'eq' ? current === expr.value : current !== expr.value;
        return ok
          ? {
              matched: true,
              reasons: [`${expr.field} ${expr.op === 'eq' ? '等于' : '不等于'} ${String(expr.value)}（当前 ${String(current)}）`],
            }
          : { matched: false, reasons: [] };
      }

      case 'gt':
      case 'gte':
      case 'lt':
      case 'lte': {
        const currentNum = asFiniteNumber(ctx.sample[expr.field]);
        const targetNum = typeof expr.value === 'number' ? expr.value : Number(expr.value);
        if (currentNum === null || !Number.isFinite(targetNum)) {
          return { matched: false, reasons: [] };
        }
        const ok =
          expr.op === 'gt'
            ? currentNum > targetNum
            : expr.op === 'gte'
              ? currentNum >= targetNum
              : expr.op === 'lt'
                ? currentNum < targetNum
                : currentNum <= targetNum;
        const symbol =
          expr.op === 'gt' ? '>' : expr.op === 'gte' ? '>=' : expr.op === 'lt' ? '<' : '<=';
        return ok
          ? { matched: true, reasons: [`${expr.field} = ${currentNum} ${symbol} ${targetNum}`] }
          : { matched: false, reasons: [] };
      }

      case 'between': {
        const currentNum = asFiniteNumber(ctx.sample[expr.field]);
        if (currentNum === null) return { matched: false, reasons: [] };
        const ok = currentNum >= expr.min && currentNum <= expr.max;
        return ok
          ? {
              matched: true,
              reasons: [`${expr.field} = ${currentNum} 落入区间 [${expr.min}, ${expr.max}]`],
            }
          : { matched: false, reasons: [] };
      }

      case 'cross_above':
      case 'cross_below': {
        const curr = asFiniteNumber(ctx.sample[expr.field]);
        const prev = asFiniteNumber(ctx.prevSample?.[expr.field]);
        if (curr === null) return { matched: false, reasons: [] };

        const hysteresis = expr.hysteresis ?? 0;
        if (hysteresis > 0) {
          const latched = this.crossLatches.get(ctx.nodePath) ?? false;
          if (!latched) {
            if (prev === null) return { matched: false, reasons: [] };
            const crossed =
              expr.op === 'cross_above'
                ? prev < expr.threshold && curr >= expr.threshold
                : prev > expr.threshold && curr <= expr.threshold;
            if (!crossed) return { matched: false, reasons: [] };
            this.crossLatches.set(ctx.nodePath, true);
            return {
              matched: true,
              reasons: [
                `${expr.field} ${expr.op === 'cross_above' ? '上穿' : '下穿'} ${expr.threshold}（${prev} -> ${curr}）`,
              ],
            };
          }

          const reset =
            expr.op === 'cross_above'
              ? curr <= expr.threshold - hysteresis
              : curr >= expr.threshold + hysteresis;
          if (reset) {
            this.crossLatches.set(ctx.nodePath, false);
            return { matched: false, reasons: [] };
          }
          return {
            matched: true,
            reasons: [
              `${expr.field} 处于${expr.op === 'cross_above' ? '上穿' : '下穿'}维持区（当前 ${curr}）`,
            ],
          };
        }

        if (prev === null) return { matched: false, reasons: [] };
        const crossed =
          expr.op === 'cross_above'
            ? prev < expr.threshold && curr >= expr.threshold
            : prev > expr.threshold && curr <= expr.threshold;
        return crossed
          ? {
              matched: true,
              reasons: [
                `${expr.field} ${expr.op === 'cross_above' ? '上穿' : '下穿'} ${expr.threshold}（${prev} -> ${curr}）`,
              ],
            }
          : { matched: false, reasons: [] };
      }

      case 'window_delta':
      case 'window_pct_change': {
        const curr = asFiniteNumber(ctx.sample[expr.field]);
        if (curr === null) return { matched: false, reasons: [] };
        const cutoff = ctx.now - expr.windowMs;
        let baseline: { observedAt: number; value: number } | null = null;
        for (const item of this.history) {
          if (item.observedAt < cutoff || item.observedAt >= ctx.now) continue;
          const v = asFiniteNumber(item.sample[expr.field]);
          if (v !== null) {
            baseline = { observedAt: item.observedAt, value: v };
            break;
          }
        }
        if (!baseline) return { matched: false, reasons: [] };

        const delta = curr - baseline.value;
        const metric =
          expr.op === 'window_delta'
            ? delta
            : baseline.value === 0
              ? null
              : (delta / Math.abs(baseline.value)) * 100;
        if (metric === null || !Number.isFinite(metric)) return { matched: false, reasons: [] };

        const hit =
          expr.direction === 'up'
            ? metric >= expr.threshold
            : expr.direction === 'down'
              ? -metric >= expr.threshold
              : Math.abs(metric) >= expr.threshold;
        if (!hit) return { matched: false, reasons: [] };

        const unit = expr.op === 'window_pct_change' ? '%' : '';
        const formatted = expr.op === 'window_pct_change' ? metric.toFixed(2) : String(Number(metric.toFixed(6)));
        return {
          matched: true,
          reasons: [
            `${expr.field} 窗口变化 ${formatted}${unit}（${baseline.value} -> ${curr}，阈值 ${expr.threshold}${unit}）`,
          ],
        };
      }

      case 'changed': {
        if (!ctx.prevSample) return { matched: false, reasons: [] };
        const curr = ctx.sample[expr.field] ?? null;
        const prev = ctx.prevSample[expr.field] ?? null;
        return curr !== prev
          ? {
              matched: true,
              reasons: [`${expr.field} 发生变化：${String(prev)} -> ${String(curr)}`],
            }
          : { matched: false, reasons: [] };
      }

      case 'transition': {
        if (!ctx.prevSample) return { matched: false, reasons: [] };
        const curr = ctx.sample[expr.field] ?? null;
        const prev = ctx.prevSample[expr.field] ?? null;
        if (curr !== expr.to) return { matched: false, reasons: [] };
        const fromOk = expr.from !== undefined ? prev === expr.from : prev !== expr.to;
        return fromOk
          ? {
              matched: true,
              reasons: [`${expr.field} 状态跃迁：${String(prev)} -> ${String(curr)}`],
            }
          : { matched: false, reasons: [] };
      }

      case 'contains':
      case 'not_contains': {
        const text = asText(ctx.sample[expr.field]);
        if (text === null) return { matched: false, reasons: [] };
        const hay = expr.caseSensitive ? text : text.toLowerCase();
        const needle = expr.caseSensitive ? expr.needle : expr.needle.toLowerCase();
        const has = hay.includes(needle);
        const ok = expr.op === 'contains' ? has : !has;
        return ok
          ? {
              matched: true,
              reasons: [
                `${expr.field} ${expr.op === 'contains' ? '包含' : '不包含'} "${expr.needle}"`,
              ],
            }
          : { matched: false, reasons: [] };
      }

      case 'matches': {
        const text = asText(ctx.sample[expr.field]);
        if (text === null) return { matched: false, reasons: [] };
        const re = new RegExp(expr.pattern, (expr.flags ?? '').replace(/[gy]/g, ''));
        return re.test(text)
          ? { matched: true, reasons: [`${expr.field} 匹配正则 /${expr.pattern}/`] }
          : { matched: false, reasons: [] };
      }

      case 'silence': {
        const elapsed = ctx.now - ctx.lastObservedAt;
        return elapsed >= expr.timeoutMs
          ? {
              matched: true,
              reasons: [`数据源已静默 ${Math.round(elapsed / 1000)}s（超过阈值 ${Math.round(expr.timeoutMs / 1000)}s）`],
            }
          : { matched: false, reasons: [] };
      }
    }
  }
}
