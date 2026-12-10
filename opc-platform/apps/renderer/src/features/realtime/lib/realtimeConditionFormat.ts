import type {
  RealtimeActiveWindow,
  RealtimeConditionExpr,
  RealtimeExtractField,
  RealtimeExtractSpec,
  RealtimeFlow,
  RealtimeSample,
  RealtimeSampleValue,
} from '@opc/shared/domain';
import { formatIntervalShort, formatSampleValue } from './realtimeTemplates';

export interface ConditionGroupNode {
  kind: 'group';
  op: 'all' | 'any' | 'not';
  label: string;
  badge: string;
  children: ConditionTreeNode[];
}

export interface ConditionLeafNode {
  kind: 'leaf';
  field: string | null;
  operatorLabel: string;
  targetText: string;
  detailNote?: string;
  currentValueText?: string;
}

export type ConditionTreeNode = ConditionGroupNode | ConditionLeafNode;

export interface PolicySummaryChip {
  id: string;
  label: string;
}

export interface ExtractFieldDescriptor {
  name: string;
  kindLabel: string;
  expression: string;
  coerce?: string;
}

const COMPARE_LABELS: Record<
  'eq' | 'neq' | 'gt' | 'gte' | 'lt' | 'lte',
  { zh: string; en: string }
> = {
  eq: { zh: '等于', en: 'equals' },
  neq: { zh: '不等于', en: 'not equal' },
  gt: { zh: '大于 (>)', en: '>' },
  gte: { zh: '大于等于 (≥)', en: '≥' },
  lt: { zh: '小于 (<)', en: '<' },
  lte: { zh: '小于等于 (≤)', en: '≤' },
};

const WINDOW_DIRECTION_LABELS: Record<
  'delta' | 'pct',
  Record<'up' | 'down' | 'either', { zh: string; en: string }>
> = {
  delta: {
    up: { zh: '上涨', en: 'up' },
    down: { zh: '下跌', en: 'down' },
    either: { zh: '波动', en: 'moves' },
  },
  pct: {
    up: { zh: '涨幅', en: 'up' },
    down: { zh: '跌幅', en: 'down' },
    either: { zh: '涨跌幅', en: 'moves' },
  },
};

const WEEKDAY_SHORT_ZH: Record<number, string> = {
  1: '周一',
  2: '周二',
  3: '周三',
  4: '周四',
  5: '周五',
  6: '周六',
  7: '周日',
};

const WEEKDAY_SHORT_EN: Record<number, string> = {
  1: 'Mon',
  2: 'Tue',
  3: 'Wed',
  4: 'Thu',
  5: 'Fri',
  6: 'Sat',
  7: 'Sun',
};

function formatLiteralValue(val: RealtimeSampleValue): string {
  if (typeof val === 'string') return `"${val}"`;
  return formatSampleValue(val);
}

function readCurrentValue(
  sample: RealtimeSample | null,
  field: string,
): string | undefined {
  if (!sample || !(field in sample)) return undefined;
  return formatSampleValue(sample[field] ?? null, { compact: true });
}

function formatGroupMeta(
  op: 'all' | 'any' | 'not',
  isZh: boolean,
): { label: string; badge: string } {
  if (op === 'all') {
    return {
      label: isZh ? '需同时满足以下全部条件' : 'All conditions must match',
      badge: 'AND',
    };
  }
  if (op === 'any') {
    return {
      label: isZh ? '满足以下任一条件即可' : 'Any condition matches',
      badge: 'OR',
    };
  }
  return {
    label: isZh ? '不满足以下条件时成立' : 'Must not match',
    badge: 'NOT',
  };
}

/** Converts a `RealtimeConditionExpr` AST into a localized tree view model with live sample context. */
export function buildConditionTree(
  expr: RealtimeConditionExpr,
  locale: string,
  lastSample: RealtimeSample | null = null,
): ConditionTreeNode {
  const isZh = locale.startsWith('zh');

  const leafWithCurrent = (
    field: string,
    node: Omit<ConditionLeafNode, 'kind' | 'field'>,
  ): ConditionLeafNode => {
    const currentValueText = readCurrentValue(lastSample, field);
    return {
      kind: 'leaf',
      field,
      ...node,
      ...(currentValueText !== undefined ? { currentValueText } : {}),
    };
  };

  switch (expr.op) {
    case 'all':
    case 'any': {
      const meta = formatGroupMeta(expr.op, isZh);
      return {
        kind: 'group',
        op: expr.op,
        label: meta.label,
        badge: meta.badge,
        children: expr.conditions.map((child) => buildConditionTree(child, locale, lastSample)),
      };
    }

    case 'not': {
      const meta = formatGroupMeta('not', isZh);
      return {
        kind: 'group',
        op: 'not',
        label: meta.label,
        badge: meta.badge,
        children: [buildConditionTree(expr.condition, locale, lastSample)],
      };
    }

    case 'silence': {
      const windowText = formatIntervalShort(expr.timeoutMs, locale);
      return {
        kind: 'leaf',
        field: null,
        operatorLabel: isZh ? '静默超时' : 'Silent for',
        targetText: isZh ? `超过 ${windowText} 无新信号` : `≥ ${windowText} without signals`,
      };
    }

    case 'eq':
    case 'neq':
    case 'gt':
    case 'gte':
    case 'lt':
    case 'lte':
      return leafWithCurrent(expr.field, {
        operatorLabel: isZh ? COMPARE_LABELS[expr.op].zh : COMPARE_LABELS[expr.op].en,
        targetText: formatLiteralValue(expr.value),
      });

    case 'between':
      return leafWithCurrent(expr.field, {
        operatorLabel: isZh ? '位于区间' : 'between',
        targetText: `${formatSampleValue(expr.min)} ~ ${formatSampleValue(expr.max)}`,
      });

    case 'cross_above':
    case 'cross_below': {
      const above = expr.op === 'cross_above';
      return leafWithCurrent(expr.field, {
        operatorLabel: isZh
          ? above
            ? '上穿阈值 (≥)'
            : '下穿阈值 (≤)'
          : above
            ? 'crosses above (≥)'
            : 'crosses below (≤)',
        targetText: formatSampleValue(expr.threshold),
        ...(expr.hysteresis
          ? {
              detailNote: isZh
                ? `滞回带宽 ±${formatSampleValue(expr.hysteresis)}`
                : `Hysteresis ±${formatSampleValue(expr.hysteresis)}`,
            }
          : {}),
      });
    }

    case 'window_delta':
    case 'window_pct_change': {
      const isPct = expr.op === 'window_pct_change';
      const windowText = formatIntervalShort(expr.windowMs, locale);
      const dirLabel =
        WINDOW_DIRECTION_LABELS[isPct ? 'pct' : 'delta'][expr.direction][isZh ? 'zh' : 'en'];
      return leafWithCurrent(expr.field, {
        operatorLabel: isZh
          ? `近 ${windowText} 内${dirLabel} ≥`
          : `${dirLabel} over ${windowText} ≥`,
        targetText: `${formatSampleValue(expr.threshold)}${isPct ? '%' : ''}`,
      });
    }

    case 'changed':
      return leafWithCurrent(expr.field, {
        operatorLabel: isZh ? '数值发生变化' : 'changes',
        targetText: '',
      });

    case 'transition': {
      const fromText =
        expr.from === undefined ? (isZh ? '任意值' : 'any') : formatLiteralValue(expr.from);
      return leafWithCurrent(expr.field, {
        operatorLabel: isZh ? '状态跃迁' : 'transitions',
        targetText: `${fromText} → ${formatLiteralValue(expr.to)}`,
      });
    }

    case 'contains':
    case 'not_contains': {
      const has = expr.op === 'contains';
      return leafWithCurrent(expr.field, {
        operatorLabel: isZh
          ? has
            ? '包含文本'
            : '不包含文本'
          : has
            ? 'contains'
            : 'excludes',
        targetText: `"${expr.needle}"`,
        ...(expr.caseSensitive
          ? { detailNote: isZh ? '区分大小写' : 'Case-sensitive' }
          : {}),
      });
    }

    case 'matches':
      return leafWithCurrent(expr.field, {
        operatorLabel: isZh ? '匹配正则' : 'matches',
        targetText: `/${expr.pattern}/${expr.flags ?? ''}`,
      });
  }
}

function formatWindowDays(days: readonly number[] | undefined, isZh: boolean): string {
  if (!days || days.length === 0 || days.length === 7) {
    return isZh ? '每日' : 'Daily';
  }
  const sorted = [...new Set(days)].sort((a, b) => a - b);
  if (sorted.length === 5 && sorted.every((d, i) => d === i + 1)) {
    return isZh ? '工作日' : 'Weekdays';
  }
  if (sorted.length === 2 && sorted[0] === 6 && sorted[1] === 7) {
    return isZh ? '周末' : 'Weekends';
  }
  const map = isZh ? WEEKDAY_SHORT_ZH : WEEKDAY_SHORT_EN;
  return sorted.map((d) => map[d] ?? String(d)).join(isZh ? '、' : ', ');
}

/** Formats an active wall-clock window into a concise localized label. */
export function formatActiveWindowLabel(win: RealtimeActiveWindow, locale: string): string {
  const isZh = locale.startsWith('zh');
  return `${formatWindowDays(win.daysOfWeek, isZh)} ${win.start}–${win.end}`;
}

/** Builds human-readable chips summarizing trigger policy and timing guardrails. */
export function buildPolicySummaryChips(
  flow: Pick<RealtimeFlow, 'spec' | 'triggerCount'>,
  locale: string,
): PolicySummaryChip[] {
  const isZh = locale.startsWith('zh');
  const policy = flow.spec.policy;
  const chips: PolicySummaryChip[] = [];

  const mode = policy?.triggerMode ?? 'edge';
  const modeLabel =
    mode === 'edge'
      ? isZh
        ? '首次满足时触发'
        : 'On transition'
      : mode === 'level'
        ? isZh
          ? '每次命中均触发'
          : 'Every match'
        : isZh
          ? '值变化且命中触发'
          : 'On value change';
  chips.push({ id: 'mode', label: modeLabel });

  if ((policy?.consecutiveMatches ?? 1) > 1) {
    const count = policy!.consecutiveMatches!;
    chips.push({
      id: 'consecutive',
      label: isZh ? `连续 ${count} 次确认` : `${count} consecutive hits`,
    });
  }

  if ((policy?.cooldownMs ?? 0) > 0) {
    const cd = formatIntervalShort(policy!.cooldownMs!, locale);
    chips.push({
      id: 'cooldown',
      label: isZh ? `冷却 ${cd}` : `Cooldown ${cd}`,
    });
  }

  if (policy?.maxTriggers !== undefined) {
    chips.push({
      id: 'maxTriggers',
      label: isZh
        ? `上限 ${flow.triggerCount}/${policy.maxTriggers} 次`
        : `Cap ${flow.triggerCount}/${policy.maxTriggers}`,
    });
  }

  if (policy?.activeWindows && policy.activeWindows.length > 0) {
    const first = formatActiveWindowLabel(policy.activeWindows[0]!, locale);
    const extra =
      policy.activeWindows.length > 1
        ? isZh
          ? ` 等 ${policy.activeWindows.length} 个时段`
          : ` +${policy.activeWindows.length - 1}`
        : '';
    chips.push({
      id: 'windows',
      label: `${isZh ? '仅' : 'Window: '}${first}${extra}`,
    });
  }

  if (policy?.expiresAt !== undefined) {
    const formatted = new Date(policy.expiresAt).toLocaleString(locale, {
      month: 'numeric',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    });
    chips.push({
      id: 'expiresAt',
      label: isZh ? `截至 ${formatted}` : `Until ${formatted}`,
    });
  }

  return chips;
}

function describeExtractField(field: RealtimeExtractField, isZh: boolean): ExtractFieldDescriptor {
  switch (field.kind) {
    case 'json_path':
      return {
        name: field.name,
        kindLabel: 'JSONPath',
        expression: field.path,
        ...(field.coerce ? { coerce: field.coerce } : {}),
      };
    case 'regex':
      return {
        name: field.name,
        kindLabel: isZh ? '正则' : 'Regex',
        expression: `/${field.pattern}/${field.flags ?? ''}`,
        ...(field.coerce ? { coerce: field.coerce } : {}),
      };
    case 'css_selector':
      return {
        name: field.name,
        kindLabel: 'CSS',
        expression: field.attr ? `${field.selector} [${field.attr}]` : field.selector,
        ...(field.coerce ? { coerce: field.coerce } : {}),
      };
    case 'meta':
      return {
        name: field.name,
        kindLabel: isZh ? '元信息' : 'Meta',
        expression: field.prop,
      };
  }
}

/** Formats extracted and derived field definitions for collapsible technical inspection. */
export function buildExtractFieldDescriptors(
  extract: RealtimeExtractSpec,
  locale: string,
): ExtractFieldDescriptor[] {
  const isZh = locale.startsWith('zh');
  const base = extract.fields.map((field) => describeExtractField(field, isZh));
  const derived = (extract.derived ?? []).map((item) => ({
    name: item.name,
    kindLabel: isZh ? '派生计算' : 'Derived',
    expression: item.expr,
  }));
  return [...base, ...derived];
}
