import type {
  RealtimeExtractSpec,
  RealtimeSample,
  RealtimeSampleValue,
} from '@opc/shared/domain';

export interface RawObservationMeta {
  status?: number;
  latencyMs?: number;
  length?: number;
  hash?: string;
  filename?: string;
  line?: string;
}

export interface RawObservation {
  text?: string;
  json?: unknown;
  selectors?: Record<string, RealtimeSampleValue>;
  meta: RawObservationMeta;
  observedAt: number;
}

export type DerivedAstNode =
  | { kind: 'number'; value: number }
  | { kind: 'var'; name: string }
  | { kind: 'unary'; op: '-'; arg: DerivedAstNode }
  | { kind: 'binary'; op: '+' | '-' | '*' | '/'; left: DerivedAstNode; right: DerivedAstNode }
  | { kind: 'call'; fn: 'abs' | 'min' | 'max' | 'round' | 'pctDiff'; args: DerivedAstNode[] };

type Token =
  | { kind: 'number'; value: number }
  | { kind: 'ident'; name: string }
  | { kind: 'op'; op: '+' | '-' | '*' | '/' }
  | { kind: 'lparen' }
  | { kind: 'rparen' }
  | { kind: 'comma' };

const ALLOWED_DERIVED_FNS = new Map<
  string,
  { minArgs: number; maxArgs: number; canonical: 'abs' | 'min' | 'max' | 'round' | 'pctDiff' }
>([
  ['abs', { minArgs: 1, maxArgs: 1, canonical: 'abs' }],
  ['min', { minArgs: 1, maxArgs: 16, canonical: 'min' }],
  ['max', { minArgs: 1, maxArgs: 16, canonical: 'max' }],
  ['round', { minArgs: 1, maxArgs: 2, canonical: 'round' }],
  ['pctDiff', { minArgs: 2, maxArgs: 2, canonical: 'pctDiff' }],
]);

type PathSegment =
  | { kind: 'prop'; key: string }
  | { kind: 'index'; index: number };

function parseJsonPath(expr: string): PathSegment[] | null {
  const trimmed = expr.trim();
  if (!trimmed.startsWith('$')) return null;
  if (trimmed === '$') return [];

  const segments: PathSegment[] = [];
  let i = 1;
  while (i < trimmed.length) {
    const ch = trimmed[i];
    if (ch === '.') {
      i += 1;
      const start = i;
      while (i < trimmed.length && /[a-zA-Z0-9_$-]/.test(trimmed[i]!)) {
        i += 1;
      }
      if (i === start) return null;
      segments.push({ kind: 'prop', key: trimmed.slice(start, i) });
      continue;
    }
    if (ch === '[') {
      i += 1;
      while (i < trimmed.length && /\s/.test(trimmed[i]!)) i += 1;
      const quote = trimmed[i];
      if (quote === '\'' || quote === '"') {
        i += 1;
        let key = '';
        let closed = false;
        while (i < trimmed.length) {
          const cur = trimmed[i]!;
          if (cur === '\\' && i + 1 < trimmed.length) {
            key += trimmed[i + 1]!;
            i += 2;
            continue;
          }
          if (cur === quote) {
            i += 1;
            closed = true;
            break;
          }
          key += cur;
          i += 1;
        }
        if (!closed) return null;
        while (i < trimmed.length && /\s/.test(trimmed[i]!)) i += 1;
        if (trimmed[i] !== ']') return null;
        i += 1;
        segments.push({ kind: 'prop', key });
        continue;
      }

      const start = i;
      if (trimmed[i] === '-') i += 1;
      while (i < trimmed.length && /[0-9]/.test(trimmed[i]!)) i += 1;
      const rawNum = trimmed.slice(start, i);
      if (!rawNum || rawNum === '-') return null;
      while (i < trimmed.length && /\s/.test(trimmed[i]!)) i += 1;
      if (trimmed[i] !== ']') return null;
      i += 1;
      const parsed = Number(rawNum);
      if (!Number.isSafeInteger(parsed)) return null;
      segments.push({ kind: 'index', index: parsed });
      continue;
    }
    return null;
  }
  return segments;
}

/** Validates basic JSONPath syntax supported by the runtime extractor. */
export function isValidJsonPath(expr: string): boolean {
  return parseJsonPath(expr) !== null;
}

/** Extracts a nested value using restricted dot/bracket JSONPath syntax (e.g. `$.data['last'].price` or `$.items[-1]`). */
export function extractJsonPath(root: unknown, expr: string): unknown {
  const segments = parseJsonPath(expr);
  if (!segments) return undefined;
  let cursor: unknown = root;
  for (const segment of segments) {
    if (cursor === null || cursor === undefined) return undefined;
    if (segment.kind === 'prop') {
      if (typeof cursor !== 'object' || Array.isArray(cursor)) return undefined;
      cursor = (cursor as Record<string, unknown>)[segment.key];
    } else {
      if (!Array.isArray(cursor)) return undefined;
      const idx = segment.index < 0 ? cursor.length + segment.index : segment.index;
      if (idx < 0 || idx >= cursor.length) return undefined;
      cursor = cursor[idx];
    }
  }
  return cursor;
}

function tokenizeDerived(expr: string): Token[] {
  const tokens: Token[] = [];
  let i = 0;
  while (i < expr.length) {
    const ch = expr[i]!;
    if (/\s/.test(ch)) {
      i += 1;
      continue;
    }
    if (/[0-9]/.test(ch) || (ch === '.' && i + 1 < expr.length && /[0-9]/.test(expr[i + 1]!))) {
      const start = i;
      let dots = ch === '.' ? 1 : 0;
      i += 1;
      while (i < expr.length && /[0-9.]/.test(expr[i]!)) {
        if (expr[i] === '.') {
          dots += 1;
          if (dots > 1) throw new Error(`派生表达式数字格式无效：${expr.slice(start, i + 1)}`);
        }
        i += 1;
      }
      const value = Number(expr.slice(start, i));
      if (!Number.isFinite(value)) throw new Error(`派生表达式数值越界：${expr.slice(start, i)}`);
      tokens.push({ kind: 'number', value });
      continue;
    }
    if (/[a-zA-Z_]/.test(ch)) {
      const start = i;
      i += 1;
      while (i < expr.length && /[a-zA-Z0-9_]/.test(expr[i]!)) i += 1;
      let ident = expr.slice(start, i);
      if (ident === 'sample' && expr[i] === '.') {
        i += 1;
        const propStart = i;
        while (i < expr.length && /[a-zA-Z0-9_]/.test(expr[i]!)) i += 1;
        if (i === propStart) {
          throw new Error('派生表达式中 sample. 缺少字段名');
        }
        ident = expr.slice(propStart, i);
      }
      tokens.push({ kind: 'ident', name: ident });
      continue;
    }
    if (ch === '+' || ch === '-' || ch === '*' || ch === '/') {
      tokens.push({ kind: 'op', op: ch });
      i += 1;
      continue;
    }
    if (ch === '(') {
      tokens.push({ kind: 'lparen' });
      i += 1;
      continue;
    }
    if (ch === ')') {
      tokens.push({ kind: 'rparen' });
      i += 1;
      continue;
    }
    if (ch === ',') {
      tokens.push({ kind: 'comma' });
      i += 1;
      continue;
    }
    throw new Error(`派生表达式包含不支持的字符：${ch}`);
  }
  return tokens;
}

/**
 * Parses a safe pure-arithmetic derived expression into an AST without `eval`.
 * Supports `+ - * /`, parentheses, field references, and `abs / min / max / round / pctDiff`.
 */
export function parseDerivedExpr(expr: string): DerivedAstNode {
  const trimmed = expr.trim();
  if (!trimmed) throw new Error('派生表达式不能为空');
  if (trimmed.length > 512) throw new Error('派生表达式过长（上限 512 字符）');

  const tokens = tokenizeDerived(trimmed);
  if (tokens.length === 0) throw new Error('派生表达式不能为空');
  let cursor = 0;

  const peek = () => tokens[cursor];
  const next = () => tokens[cursor++];

  const parseAddSub = (): DerivedAstNode => {
    let left = parseMulDiv();
    while (true) {
      const tok = peek();
      if (tok?.kind === 'op' && (tok.op === '+' || tok.op === '-')) {
        next();
        left = { kind: 'binary', op: tok.op, left, right: parseMulDiv() };
      } else {
        break;
      }
    }
    return left;
  };

  const parseMulDiv = (): DerivedAstNode => {
    let left = parseUnary();
    while (true) {
      const tok = peek();
      if (tok?.kind === 'op' && (tok.op === '*' || tok.op === '/')) {
        next();
        left = { kind: 'binary', op: tok.op, left, right: parseUnary() };
      } else {
        break;
      }
    }
    return left;
  };

  const parseUnary = (): DerivedAstNode => {
    const tok = peek();
    if (tok?.kind === 'op' && tok.op === '+') {
      next();
      return parseUnary();
    }
    if (tok?.kind === 'op' && tok.op === '-') {
      next();
      return { kind: 'unary', op: '-', arg: parseUnary() };
    }
    return parsePrimary();
  };

  const parsePrimary = (): DerivedAstNode => {
    const tok = next();
    if (!tok) throw new Error('派生表达式意外结束');
    if (tok.kind === 'number') return { kind: 'number', value: tok.value };
    if (tok.kind === 'lparen') {
      const inner = parseAddSub();
      const close = next();
      if (close?.kind !== 'rparen') throw new Error('派生表达式缺少右括号 )');
      return inner;
    }
    if (tok.kind === 'ident') {
      if (peek()?.kind === 'lparen') {
        const spec = ALLOWED_DERIVED_FNS.get(tok.name);
        if (!spec) {
          throw new Error(`派生表达式不支持函数：${tok.name}`);
        }
        next();
        const args: DerivedAstNode[] = [];
        if (peek()?.kind !== 'rparen') {
          while (true) {
            args.push(parseAddSub());
            const sep = peek();
            if (sep?.kind === 'comma') {
              next();
              continue;
            }
            break;
          }
        }
        const close = next();
        if (close?.kind !== 'rparen') throw new Error(`函数 ${tok.name} 缺少右括号 )`);
        if (args.length < spec.minArgs || args.length > spec.maxArgs) {
          throw new Error(
            `函数 ${tok.name} 参数个数无效（需要 ${spec.minArgs}–${spec.maxArgs} 个，实际 ${args.length} 个）`,
          );
        }
        return { kind: 'call', fn: spec.canonical, args };
      }
      return { kind: 'var', name: tok.name };
    }
    throw new Error('派生表达式语法无效');
  };

  const ast = parseAddSub();
  if (cursor < tokens.length) {
    throw new Error('派生表达式包含多余内容');
  }
  return ast;
}

function normalizeDerivedNumber(value: number): number | null {
  if (!Number.isFinite(value)) return null;
  if (value === 0) return 0;
  if (Number.isInteger(value) || Math.abs(value) >= 1e12) return value;
  return Number(value.toPrecision(12));
}

/** Evaluates a pre-parsed arithmetic AST against extracted sample fields. */
export function evaluateDerivedExpr(ast: DerivedAstNode, sample: RealtimeSample): number | null {
  switch (ast.kind) {
    case 'number':
      return Number.isFinite(ast.value) ? (ast.value === 0 ? 0 : ast.value) : null;
    case 'var': {
      const raw = sample[ast.name];
      return typeof raw === 'number' && Number.isFinite(raw) ? (raw === 0 ? 0 : raw) : null;
    }
    case 'unary': {
      const arg = evaluateDerivedExpr(ast.arg, sample);
      return arg === null ? null : arg === 0 ? 0 : -arg;
    }
    case 'binary': {
      const left = evaluateDerivedExpr(ast.left, sample);
      const right = evaluateDerivedExpr(ast.right, sample);
      if (left === null || right === null) return null;
      let out: number;
      if (ast.op === '+') out = left + right;
      else if (ast.op === '-') out = left - right;
      else if (ast.op === '*') out = left * right;
      else {
        if (right === 0) return null;
        out = left / right;
      }
      return normalizeDerivedNumber(out);
    }
    case 'call': {
      const vals = ast.args.map((arg) => evaluateDerivedExpr(arg, sample));
      if (vals.some((v) => v === null)) return null;
      const nums = vals as number[];
      switch (ast.fn) {
        case 'abs':
          return Math.abs(nums[0]!);
        case 'min':
          return Math.min(...nums);
        case 'max':
          return Math.max(...nums);
        case 'round': {
          const digits = nums[1] !== undefined ? Math.max(0, Math.min(12, Math.trunc(nums[1]))) : 0;
          const factor = 10 ** digits;
          const out = Math.round(nums[0]! * factor) / factor;
          return Number.isFinite(out) ? (out === 0 ? 0 : out) : null;
        }
        case 'pctDiff': {
          const curr = nums[0]!;
          const prev = nums[1]!;
          if (prev === 0) return null;
          return normalizeDerivedNumber(((curr - prev) / prev) * 100);
        }
      }
    }
  }
}

function coerceScalar(
  raw: unknown,
  coerce?: 'number' | 'string' | 'boolean',
): { value: RealtimeSampleValue; warning?: string } {
  if (raw === undefined || raw === null) {
    return { value: null };
  }

  if (coerce === 'number') {
    if (typeof raw === 'number') {
      return Number.isFinite(raw) ? { value: raw } : { value: null, warning: '数值非有限值' };
    }
    if (typeof raw === 'string') {
      const cleaned = raw.trim().replaceAll(',', '').replace(/%$/, '');
      if (!cleaned) return { value: null, warning: '空字符串无法转为数字' };
      const parsed = Number(cleaned);
      return Number.isFinite(parsed)
        ? { value: parsed }
        : { value: null, warning: `无法将 "${raw.slice(0, 40)}" 转为数字` };
    }
    if (typeof raw === 'boolean') return { value: raw ? 1 : 0 };
    return { value: null, warning: '复合对象无法转为数字' };
  }

  if (coerce === 'boolean') {
    if (typeof raw === 'boolean') return { value: raw };
    if (typeof raw === 'number') return { value: raw !== 0 };
    if (typeof raw === 'string') {
      const lower = raw.trim().toLowerCase();
      if (lower === 'true' || lower === '1' || lower === 'yes') return { value: true };
      if (lower === 'false' || lower === '0' || lower === 'no') return { value: false };
      return { value: null, warning: `无法将 "${raw.slice(0, 40)}" 转为布尔值` };
    }
    return { value: null, warning: '复合对象无法转为布尔值' };
  }

  if (coerce === 'string') {
    if (typeof raw === 'string') return { value: raw };
    if (typeof raw === 'number' || typeof raw === 'boolean') return { value: String(raw) };
    try {
      return { value: JSON.stringify(raw) };
    } catch {
      return { value: null, warning: '无法序列化为字符串' };
    }
  }

  if (typeof raw === 'string' || typeof raw === 'number' || typeof raw === 'boolean') {
    if (typeof raw === 'number' && !Number.isFinite(raw)) return { value: null };
    return { value: raw };
  }

  try {
    return { value: JSON.stringify(raw) };
  } catch {
    return { value: null, warning: '字段值为不可序列化对象' };
  }
}

/** Projects a raw observation into a typed scalar `RealtimeSample` plus non-fatal warnings. */
export function extractSample(
  raw: RawObservation,
  spec: RealtimeExtractSpec,
): { sample: RealtimeSample; warnings: string[] } {
  const sample: RealtimeSample = {};
  const warnings: string[] = [];

  for (const field of spec.fields) {
    let rawValue: unknown;
    if (field.kind === 'json_path') {
      if (raw.json === undefined) {
        sample[field.name] = null;
        warnings.push(`字段 ${field.name}：原始数据不是有效的 JSON`);
        continue;
      }
      rawValue = extractJsonPath(raw.json, field.path);
      if (rawValue === undefined) {
        sample[field.name] = null;
        warnings.push(`字段 ${field.name}：JSONPath "${field.path}" 未命中`);
        continue;
      }
    } else if (field.kind === 'regex') {
      const textSource =
        raw.text ??
        raw.meta.line ??
        (raw.json !== undefined ? JSON.stringify(raw.json) : '');
      const cleanFlags = (field.flags ?? '').replace(/[gy]/g, '');
      const regex = new RegExp(field.pattern, cleanFlags);
      const match = regex.exec(textSource);
      if (!match) {
        sample[field.name] = null;
        warnings.push(`字段 ${field.name}：正则 /${field.pattern}/ 未匹配到内容`);
        continue;
      }
      if (typeof field.group === 'string') {
        rawValue = match.groups?.[field.group];
      } else if (typeof field.group === 'number') {
        rawValue = match[field.group];
      } else {
        rawValue = match[1] !== undefined ? match[1] : match[0];
      }
    } else if (field.kind === 'css_selector') {
      if (!raw.selectors || !(field.name in raw.selectors)) {
        sample[field.name] = null;
        warnings.push(`字段 ${field.name}：浏览器页面未提供选择器 "${field.selector}" 观测结果`);
        continue;
      }
      rawValue = raw.selectors[field.name];
      if (rawValue === null || rawValue === undefined) {
        sample[field.name] = null;
        warnings.push(`字段 ${field.name}：选择器 "${field.selector}" 未匹配到元素`);
        continue;
      }
    } else {
      rawValue = raw.meta[field.prop];
      if (rawValue === undefined) {
        sample[field.name] = null;
        warnings.push(`字段 ${field.name}：元数据 ${field.prop} 不可用`);
        continue;
      }
    }

    const coerce = field.kind === 'meta' ? undefined : field.coerce;
    const coerced = coerceScalar(rawValue, coerce);
    sample[field.name] = coerced.value;
    if (coerced.warning) {
      warnings.push(`字段 ${field.name}：${coerced.warning}`);
    }
  }

  for (const derived of spec.derived ?? []) {
    const ast = parseDerivedExpr(derived.expr);
    const computed = evaluateDerivedExpr(ast, sample);
    sample[derived.name] = computed;
    if (computed === null) {
      warnings.push(`派生字段 ${derived.name}：表达式 "${derived.expr}" 求值为空`);
    }
  }

  return { sample, warnings };
}
