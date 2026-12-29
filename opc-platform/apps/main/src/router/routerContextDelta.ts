import { createHash } from 'node:crypto';

export interface RouterDynamicContextBlocks {
  prefs?: string;
  user?: string;
  rules?: string;
  topics?: string;
  facts?: string;
  date?: string;
  mcpAlerts?: string;
  board?: string;
  todos?: string;
  schedules?: string;
}

type BlockKey = keyof RouterDynamicContextBlocks;

const BLOCK_ORDER: readonly BlockKey[] = [
  'prefs',
  'user',
  'rules',
  'topics',
  'facts',
  'date',
  'mcpAlerts',
  'board',
  'todos',
  'schedules',
];

const CLEARED_LABELS: Record<BlockKey, string> = {
  prefs: '回复偏好设置已恢复默认',
  user: '用户画像（USER.md）已清空',
  rules: '长期铁律（RULES.md）已清空',
  topics: '专题记忆目录已清空',
  facts: '工作台长期规矩已清空',
  date: '日期信息已清空',
  mcpAlerts: '全部已接入 MCP 服务当前均已就绪（无待授权或异常告警）',
  board: '当前暂无活跃工作线',
  todos: '当前暂无未完成待办项',
  schedules: '当前暂无生效中的定时计划',
};

export interface RouterDeltaPersistedState {
  baselineKey: string;
  hashes: Partial<Record<BlockKey, string>>;
}

export interface RouterContextDeltaStorage {
  read(): RouterDeltaPersistedState | null;
  write(state: RouterDeltaPersistedState): void;
}

function sha16(text: string): string {
  return createHash('sha256').update(text).digest('hex').slice(0, 16);
}

function normalizeBlock(text: string | undefined): string | undefined {
  const trimmed = text?.trim();
  return trimmed ? trimmed : undefined;
}

/**
 * Layer 2 fingerprint-based delta injector for Router's mutable context
 * (preferences, USER.md, RULES.md, topic catalog, workspace facts, calendar date,
 * and live MCP auth alerts).
 *
 * - On the first turn of a conversation or right after `/reset` / full `compaction`
 *   (detected via `baselineKey` change), emits the complete initial snapshot into the
 *   user message so it immediately enters Layer 1 and stays KV-cached for Turns 2..N.
 * - On subsequent turns within the same baseline epoch, computes per-block SHA-256
 *   fingerprints and emits a compact `[上下文更新]` block ONLY for blocks that actually
 *   changed. Unchanged turns emit `undefined` (0 bytes, 0 cache invalidation).
 */
export class RouterContextDeltaTracker {
  private state: RouterDeltaPersistedState | null;

  constructor(private readonly storage?: RouterContextDeltaStorage) {
    this.state = storage?.read() ?? null;
  }

  prepare(
    baselineKey: string,
    blocks: RouterDynamicContextBlocks,
  ): { prefix: string | undefined; commit: () => void } {
    const normalized: Partial<Record<BlockKey, string>> = {};
    const nextHashes: Partial<Record<BlockKey, string>> = {};
    for (const key of BLOCK_ORDER) {
      const value = normalizeBlock(blocks[key]);
      if (value) {
        normalized[key] = value;
        nextHashes[key] = sha16(value);
      }
    }

    const isFreshBaseline =
      baselineKey === 'empty' ||
      !this.state ||
      this.state.baselineKey !== baselineKey;

    if (isFreshBaseline) {
      const present = BLOCK_ORDER.map((key) => normalized[key]).filter(
        (value): value is string => Boolean(value),
      );
      const prefix =
        present.length > 0
          ? ['## 会话初始上下文（长期有效，后续仅在变动时增量更新）', ...present].join('\n\n')
          : undefined;
      return {
        prefix,
        commit: () => {
          this.save({ baselineKey, hashes: nextHashes });
        },
      };
    }

    const prevHashes = this.state!.hashes;
    const changedSections: string[] = [];
    const clearedNotes: string[] = [];
    let anyChanged = false;

    for (const key of BLOCK_ORDER) {
      const prev = prevHashes[key];
      const next = nextHashes[key];
      if (prev === next) continue;
      anyChanged = true;
      if (next && normalized[key]) {
        changedSections.push(normalized[key]!);
      } else if (prev && !next) {
        clearedNotes.push(`- ${CLEARED_LABELS[key]}`);
      }
    }

    if (!anyChanged) {
      return { prefix: undefined, commit: () => undefined };
    }

    const parts: string[] = [
      '## [上下文更新]（以下信息已更新，若与早期对话中的旧值冲突一律以此处为准）',
      ...changedSections,
      ...(clearedNotes.length > 0 ? [clearedNotes.join('\n')] : []),
    ];

    return {
      prefix: parts.join('\n\n'),
      commit: () => {
        this.save({ baselineKey, hashes: nextHashes });
      },
    };
  }

  /** Re-syncs stored baseline key after a newly started empty conversation lands its first entry. */
  bindBaselineKey(nextBaselineKey: string): void {
    if (!this.state || this.state.baselineKey === nextBaselineKey || nextBaselineKey === 'empty') {
      return;
    }
    this.save({ baselineKey: nextBaselineKey, hashes: this.state.hashes });
  }

  reset(): void {
    this.state = null;
  }

  private save(next: RouterDeltaPersistedState): void {
    this.state = next;
    try {
      this.storage?.write(next);
    } catch {
      // Best-effort persistence across restarts.
    }
  }
}
