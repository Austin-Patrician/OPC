import { describe, expect, it } from 'vitest';
import type { RealtimeConditionExpr, RealtimeFlow } from '@opc/shared/domain';
import {
  buildConditionTree,
  buildExtractFieldDescriptors,
  buildPolicySummaryChips,
} from './realtimeConditionFormat';

describe('realtimeConditionFormat', () => {
  it('formats composite all/any/not conditions and attaches live sample values', () => {
    const expr: RealtimeConditionExpr = {
      op: 'all',
      conditions: [
        { op: 'cross_below', field: 'price', threshold: 100, hysteresis: 1.5 },
        {
          op: 'any',
          conditions: [
            { op: 'between', field: 'volume', min: 10, max: 500 },
            { op: 'not', condition: { op: 'contains', field: 'status', needle: 'ok', caseSensitive: true } },
          ],
        },
        { op: 'silence', timeoutMs: 120_000 },
      ],
    };

    const tree = buildConditionTree(expr, 'zh-CN', {
      price: 102.5,
      volume: 400,
      status: 'warn',
    });

    expect(tree.kind).toBe('group');
    if (tree.kind !== 'group') return;
    expect(tree.badge).toBe('AND');
    expect(tree.label).toBe('需同时满足以下全部条件');
    expect(tree.children).toHaveLength(3);

    const first = tree.children[0]!;
    expect(first.kind).toBe('leaf');
    if (first.kind === 'leaf') {
      expect(first.field).toBe('price');
      expect(first.operatorLabel).toBe('下穿阈值 (≤)');
      expect(first.targetText).toBe('100');
      expect(first.detailNote).toBe('滞回带宽 ±1.5');
      expect(first.currentValueText).toBe('102.5');
    }

    const second = tree.children[1]!;
    expect(second.kind).toBe('group');
    if (second.kind === 'group') {
      expect(second.badge).toBe('OR');
      const notGroup = second.children[1]!;
      expect(notGroup.kind).toBe('group');
      if (notGroup.kind === 'group') {
        expect(notGroup.badge).toBe('NOT');
        const innerLeaf = notGroup.children[0]!;
        if (innerLeaf.kind === 'leaf') {
          expect(innerLeaf.detailNote).toBe('区分大小写');
          expect(innerLeaf.currentValueText).toBe('warn');
        }
      }
    }

    const silenceLeaf = tree.children[2]!;
    expect(silenceLeaf.kind).toBe('leaf');
    if (silenceLeaf.kind === 'leaf') {
      expect(silenceLeaf.field).toBeNull();
      expect(silenceLeaf.operatorLabel).toBe('静默超时');
      expect(silenceLeaf.targetText).toContain('2分钟');
    }
  });

  it('formats window, comparison, transition, changed, and regex nodes in zh-CN & en-US', () => {
    const windowNode = buildConditionTree(
      { op: 'window_pct_change', field: 'price', windowMs: 300_000, direction: 'down', threshold: 5 },
      'zh-CN',
    );
    expect(windowNode.kind).toBe('leaf');
    if (windowNode.kind === 'leaf') {
      expect(windowNode.operatorLabel).toBe('近 5分钟 内跌幅 ≥');
      expect(windowNode.targetText).toBe('5%');
    }

    const enGte = buildConditionTree({ op: 'gte', field: 'latency', value: 250 }, 'en-US');
    if (enGte.kind === 'leaf') {
      expect(enGte.operatorLabel).toBe('≥');
      expect(enGte.targetText).toBe('250');
    }

    const transitionNode = buildConditionTree(
      { op: 'transition', field: 'state', to: 'ready' },
      'zh-CN',
    );
    if (transitionNode.kind === 'leaf') {
      expect(transitionNode.targetText).toBe('任意值 → "ready"');
    }

    const changedNode = buildConditionTree({ op: 'changed', field: 'badge' }, 'en-US');
    if (changedNode.kind === 'leaf') {
      expect(changedNode.operatorLabel).toBe('changes');
      expect(changedNode.targetText).toBe('');
    }

    const regexNode = buildConditionTree(
      { op: 'matches', field: 'line', pattern: 'ERR_\\d+', flags: 'i' },
      'zh-CN',
    );
    if (regexNode.kind === 'leaf') {
      expect(regexNode.operatorLabel).toBe('匹配正则');
      expect(regexNode.targetText).toBe('/ERR_\\d+/i');
    }
  });

  it('builds readable policy summary chips and extract field descriptors', () => {
    const flow: Pick<RealtimeFlow, 'spec' | 'triggerCount'> = {
      triggerCount: 2,
      spec: {
        source: { kind: 'http', url: 'https://api.example.com', intervalMs: 5_000 },
        extract: {
          fields: [
            { name: 'price', kind: 'json_path', path: '$.data.price', coerce: 'number' },
            { name: 'status', kind: 'meta', prop: 'status' },
          ],
          derived: [{ name: 'diff', expr: 'abs(price - 100)' }],
        },
        evaluate: { op: 'lt', field: 'price', value: 100 },
        policy: {
          triggerMode: 'every_change',
          consecutiveMatches: 3,
          cooldownMs: 60_000,
          maxTriggers: 5,
          activeWindows: [{ daysOfWeek: [1, 2, 3, 4, 5], start: '09:30', end: '15:00' }],
        },
        reaction: { mode: 'notify_and_analyze', urgency: 'high' },
      },
    };

    const chips = buildPolicySummaryChips(flow, 'zh-CN');
    const labels = chips.map((c) => c.label);
    expect(labels).toContain('值变化且命中触发');
    expect(labels).toContain('连续 3 次确认');
    expect(labels).toContain('冷却 1分钟');
    expect(labels).toContain('上限 2/5 次');
    expect(labels).toContain('仅工作日 09:30–15:00');

    const descriptors = buildExtractFieldDescriptors(flow.spec.extract, 'zh-CN');
    expect(descriptors).toEqual([
      { name: 'price', kindLabel: 'JSONPath', expression: '$.data.price', coerce: 'number' },
      { name: 'status', kindLabel: '元信息', expression: 'status' },
      { name: 'diff', kindLabel: '派生计算', expression: 'abs(price - 100)' },
    ]);
  });
});
