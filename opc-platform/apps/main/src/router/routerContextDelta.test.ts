import { describe, expect, it } from 'vitest';
import {
  RouterContextDeltaTracker,
  type RouterDeltaPersistedState,
} from './routerContextDelta';

describe('RouterContextDeltaTracker (Layer 2 fingerprint delta sync)', () => {
  it('emits full snapshot on Turn 1, 0 bytes on unchanged turns, and minimal [上下文更新] only for changed blocks', () => {
    let persisted: RouterDeltaPersistedState | null = null;
    const tracker = new RouterContextDeltaTracker({
      read: () => persisted,
      write: (next) => {
        persisted = next;
      },
    });

    const baseBlocks = {
      prefs: '## 回复偏好（设置）\n- 优先简洁',
      user: '## 用户画像\n- 开发者',
      rules: '## 长期铁律\n- 始终使用中文',
      date: '## 当前环境\n- 当前日期：2026-12-28 · 运行平台：Windows',
    };

    // Turn 1: empty conversation receives full initial snapshot
    const t1 = tracker.prepare('empty', baseBlocks);
    expect(t1.prefix).toContain('会话初始上下文');
    expect(t1.prefix).toContain('优先简洁');
    expect(t1.prefix).toContain('开发者');
    expect(t1.prefix).toContain('始终使用中文');
    expect(t1.prefix).toContain('2026-12-28');
    t1.commit();
    tracker.bindBaselineKey('conv-1:0');

    // Turn 2: identical blocks emit 0 bytes (100% KV prefix preserved)
    const t2 = tracker.prepare('conv-1:0', baseBlocks);
    expect(t2.prefix).toBeUndefined();
    t2.commit();

    // Turn 3: only RULES.md changed -> emit ONLY rules inside [上下文更新]
    const t3 = tracker.prepare('conv-1:0', {
      ...baseBlocks,
      rules: '## 长期铁律\n- 始终使用中文\n- 禁止猜测 API',
    });
    expect(t3.prefix).toContain('[上下文更新]');
    expect(t3.prefix).toContain('禁止猜测 API');
    expect(t3.prefix).not.toContain('优先简洁');
    expect(t3.prefix).not.toContain('开发者');
    expect(t3.prefix).not.toContain('2026-12-28');
    t3.commit();

    // Turn 4: MCP auth alert appears, then clears on Turn 5
    const t4 = tracker.prepare('conv-1:0', {
      ...baseBlocks,
      rules: '## 长期铁律\n- 始终使用中文\n- 禁止猜测 API',
      mcpAlerts: '## 外部服务（MCP）状态提醒\n- notion：待授权',
    });
    expect(t4.prefix).toContain('notion：待授权');
    t4.commit();

    const t5 = tracker.prepare('conv-1:0', {
      ...baseBlocks,
      rules: '## 长期铁律\n- 始终使用中文\n- 禁止猜测 API',
    });
    expect(t5.prefix).toContain('全部已接入 MCP 服务当前均已就绪');
    t5.commit();

    // Simulated process restart with same persisted baselineKey: 0 bytes re-injected!
    const restarted = new RouterContextDeltaTracker({
      read: () => persisted,
      write: (next) => {
        persisted = next;
      },
    });
    const t6 = restarted.prepare('conv-1:0', {
      ...baseBlocks,
      rules: '## 长期铁律\n- 始终使用中文\n- 禁止猜测 API',
    });
    expect(t6.prefix).toBeUndefined();

    // After full compaction or /reset, baselineKey advances -> full snapshot injected once again
    const t7 = restarted.prepare('conv-1:42', {
      ...baseBlocks,
      rules: '## 长期铁律\n- 始终使用中文\n- 禁止猜测 API',
    });
    expect(t7.prefix).toContain('会话初始上下文');
    expect(t7.prefix).toContain('禁止猜测 API');
  });

  it('tracks active-lines board via delta fingerprints (0 bytes when idle/unchanged, updated on state change)', () => {
    const tracker = new RouterContextDeltaTracker();
    const boardV1 = '## 当前工作线看板\n- th-1 · 「调研」 · 状态=waiting';

    const t1 = tracker.prepare('empty', { board: boardV1 });
    expect(t1.prefix).toContain('th-1');
    t1.commit();
    tracker.bindBaselineKey('conv-1:1');

    // Follow-up casual chat with unchanged board -> 0 bytes emitted
    const t2 = tracker.prepare('conv-1:1', { board: boardV1 });
    expect(t2.prefix).toBeUndefined();
    t2.commit();

    // Board changes -> emits only the updated board
    const boardV2 = '## 当前工作线看板\n- th-1 · 「调研」 · 状态=running';
    const t3 = tracker.prepare('conv-1:1', { board: boardV2 });
    expect(t3.prefix).toContain('[上下文更新]');
    expect(t3.prefix).toContain('状态=running');
    t3.commit();

    // Board clears when no active lines remain
    const t4 = tracker.prepare('conv-1:1', {});
    expect(t4.prefix).toContain('当前暂无活跃工作线');
    t4.commit();
  });

  it('tracks active todos via delta fingerprints (0 bytes when unchanged, clears cleanly)', () => {
    const tracker = new RouterContextDeltaTracker();
    const todosV1 = '## 当前未闭环待办\n- td-1 [待办] 「挑一台焊台」';

    const t1 = tracker.prepare('empty', { todos: todosV1 });
    expect(t1.prefix).toContain('挑一台焊台');
    t1.commit();
    tracker.bindBaselineKey('conv-1:1');

    expect(tracker.prepare('conv-1:1', { todos: todosV1 }).prefix).toBeUndefined();

    const t2 = tracker.prepare('conv-1:1', {});
    expect(t2.prefix).toContain('当前暂无未完成待办项');
    t2.commit();
  });

  it('tracks active schedules summary via delta fingerprints (0 bytes when unchanged, clears cleanly)', () => {
    const tracker = new RouterContextDeltaTracker();
    const schedV1 = '## 当前生效定时计划摘要\n- sc-1 · 「每日早报」 · active · 下次=2026/12/30 09:00:00 (Asia/Shanghai)';

    const t1 = tracker.prepare('empty', { schedules: schedV1 });
    expect(t1.prefix).toContain('每日早报');
    t1.commit();
    tracker.bindBaselineKey('conv-1:1');

    expect(tracker.prepare('conv-1:1', { schedules: schedV1 }).prefix).toBeUndefined();

    const t2 = tracker.prepare('conv-1:1', {});
    expect(t2.prefix).toContain('当前暂无生效中的定时计划');
    t2.commit();
  });

  it('does not advance fingerprints if a turn fails before commit()', () => {
    const tracker = new RouterContextDeltaTracker();
    const blocks = { user: '## 用户画像\n- A' };

    const firstAttempt = tracker.prepare('empty', blocks);
    expect(firstAttempt.prefix).toContain('会话初始上下文');
    // Simulating delivery failure: do NOT call firstAttempt.commit()

    const retryAttempt = tracker.prepare('empty', blocks);
    expect(retryAttempt.prefix).toContain('会话初始上下文');
    retryAttempt.commit();
    tracker.bindBaselineKey('conv-1:0');

    expect(tracker.prepare('conv-1:0', blocks).prefix).toBeUndefined();
  });
});
