import { describe, expect, it } from 'vitest';
import type { RealtimeFlowSpec } from '@opc/shared/domain';
import {
  evaluateDerivedExpr,
  extractJsonPath,
  extractSample,
  parseDerivedExpr,
} from './extractor';
import { renderRealtimeTemplate, validateRealtimeFlowSpec } from './validation';

describe('extractor & validation (domain-agnostic projection)', () => {
  it('extracts nested keys, bracketed keys, and positive/negative array indices via JSONPath', () => {
    const data = {
      meta: { 'last.price': '1,234.56' },
      series: [{ value: 10 }, { value: 20 }, { value: 30 }],
    };

    expect(extractJsonPath(data, '$')).toEqual(data);
    expect(extractJsonPath(data, "$.meta['last.price']")).toBe('1,234.56');
    expect(extractJsonPath(data, '$.series[0].value')).toBe(10);
    expect(extractJsonPath(data, '$.series[-1].value')).toBe(30);
    expect(extractJsonPath(data, '$.series[99].value')).toBeUndefined();
    expect(extractJsonPath(data, 'invalid.path')).toBeUndefined();
  });

  it('projects json_path, regex, meta, and safe derived arithmetic into a typed sample', () => {
    const sampleResult = extractSample(
      {
        text: 'rate=12.5% code=OK [level=WARN] msg=retrying',
        json: {
          quote: { last: '1,250.50', prevClose: '1,000.00', active: 'true' },
        },
        meta: { status: 200, latencyMs: 42, length: 128, hash: 'abcd1234', filename: 'a.json', line: 'ok' },
        observedAt: 1_700_000_000_000,
      },
      {
        fields: [
          { name: 'last', kind: 'json_path', path: '$.quote.last', coerce: 'number' },
          { name: 'prevClose', kind: 'json_path', path: '$.quote.prevClose', coerce: 'number' },
          { name: 'active', kind: 'json_path', path: '$.quote.active', coerce: 'boolean' },
          { name: 'rate', kind: 'regex', pattern: 'rate=([0-9.]+%)', coerce: 'number' },
          { name: 'level', kind: 'regex', pattern: 'level=(?<lvl>[A-Z]+)', group: 'lvl' },
          { name: 'httpStatus', kind: 'meta', prop: 'status' },
          { name: 'latency', kind: 'meta', prop: 'latencyMs' },
        ],
        derived: [
          { name: 'spread', expr: 'last - prevClose' },
          { name: 'pct', expr: 'round(pctDiff(last, prevClose), 2)' },
          { name: 'zeroSafe', expr: 'last / (prevClose - 1000)' },
        ],
      },
    );

    expect(sampleResult.sample).toEqual({
      last: 1250.5,
      prevClose: 1000,
      active: true,
      rate: 12.5,
      level: 'WARN',
      httpStatus: 200,
      latency: 42,
      spread: 250.5,
      pct: 25.05,
      zeroSafe: null,
    });
    expect(sampleResult.warnings).toHaveLength(1);
    expect(sampleResult.warnings[0]).toContain('zeroSafe');
  });

  it('evaluates derived AST precedence safely and rejects unsafe expressions', () => {
    const ast = parseDerivedExpr('max(abs(-5), 2 + 3 * 4) / round(1.9, 0)');
    expect(evaluateDerivedExpr(ast, {})).toBe(7);

    expect(evaluateDerivedExpr(parseDerivedExpr('abs(price - target)'), { price: 98946.9, target: 99000 })).toBe(53.1);
    expect(evaluateDerivedExpr(parseDerivedExpr('a + b'), { a: 0.1, b: 0.2 })).toBe(0.3);
    expect(evaluateDerivedExpr(parseDerivedExpr('ts + 1'), { ts: 1_700_000_005_000 })).toBe(1_700_000_005_001);

    expect(() => parseDerivedExpr('eval(1)')).toThrow();
    expect(() => parseDerivedExpr('process.exit(1)')).toThrow();
    expect(() => parseDerivedExpr('a + "str"')).toThrow();
    expect(() => parseDerivedExpr('round(1, 2, 3)')).toThrow();
  });

  it('enforces spec guardrails during validation', () => {
    const validBase: RealtimeFlowSpec = {
      source: { kind: 'http', url: 'https://example.com/status.json', intervalMs: 3_000 },
      extract: { fields: [{ name: 'val', kind: 'json_path', path: '$.val', coerce: 'number' }] },
      evaluate: { op: 'gt', field: 'val', value: 10 },
      reaction: { mode: 'notify_direct' },
    };

    expect(() => validateRealtimeFlowSpec(validBase)).not.toThrow();
    expect(() =>
      validateRealtimeFlowSpec({
        ...validBase,
        source: { kind: 'http', url: 'https://example.com', intervalMs: 500 },
      }),
    ).toThrow();
    expect(() =>
      validateRealtimeFlowSpec({
        ...validBase,
        source: { kind: 'http', url: 'ftp://example.com/file', intervalMs: 5_000 },
      }),
    ).toThrow();
    expect(() =>
      validateRealtimeFlowSpec({
        ...validBase,
        policy: { timezone: 'Invalid/Timezone_Place' },
      }),
    ).toThrow();
    expect(() =>
      validateRealtimeFlowSpec({
        ...validBase,
        extract: { fields: [{ name: 'bad', kind: 'regex', pattern: '[unclosed' }] },
      }),
    ).toThrow();
  });

  it('renders notification templates safely with fallback placeholders', () => {
    const rendered = renderRealtimeTemplate('{{flow.title}}: {{sample.price}} (was {{prev.price}}) - {{reasons}}', {
      flowTitle: 'Watch',
      sample: { price: 98.5 },
      prevSample: { price: 101 },
      reasons: ['price 下穿 100'],
    });
    expect(rendered).toBe('Watch: 98.5 (was 101) - price 下穿 100');

    expect(
      renderRealtimeTemplate('{{sample.missing}}', {
        flowTitle: 'Watch',
        sample: {},
        prevSample: null,
        reasons: [],
      }),
    ).toBe('-');
  });
});
