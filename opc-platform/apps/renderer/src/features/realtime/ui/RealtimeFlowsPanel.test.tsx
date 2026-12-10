import { renderToStaticMarkup } from 'react-dom/server';
import { I18nextProvider } from 'react-i18next';
import { describe, expect, it } from 'vitest';
import type {
  RealtimeFlow,
  RealtimeFlowCheckRecord,
  RealtimeFlowTriggerRecord,
} from '@opc/shared/domain';
import i18n from '@/shared/i18n';
import { formatSampleValue } from '../lib/realtimeTemplates';
import { SchedulesView } from '../../schedules/ui/SchedulesView';
import { RealtimeFlowCard } from './RealtimeFlowCard';
import { RealtimeFlowDetailDrawer } from './RealtimeFlowDetailDrawer';
import { RealtimeFlowDialog } from './RealtimeFlowDialog';
import { RealtimeFlowsPanel } from './RealtimeFlowsPanel';
import { paginateHistoryItems } from './RealtimeHistorySection';

describe('RealtimeFlowsPanel & serene Live Watchers UI', () => {
  it('renders accessible tablist inside SchedulesView while keeping Schedules default UI intact', () => {
    const zhHtml = renderToStaticMarkup(
      <I18nextProvider i18n={i18n.cloneInstance({ lng: 'zh-CN' })}>
        <SchedulesView />
      </I18nextProvider>,
    );
    expect(zhHtml).toContain('role="tablist"');
    expect(zhHtml).toContain('role="tab"');
    expect(zhHtml).toContain('定时计划');
    expect(zhHtml).toContain('实时监听');
    expect(zhHtml).toContain('role="tabpanel"');

    const enHtml = renderToStaticMarkup(
      <I18nextProvider i18n={i18n.cloneInstance({ lng: 'en-US' })}>
        <SchedulesView />
      </I18nextProvider>,
    );
    expect(enHtml).toContain('Schedules');
    expect(enHtml).toContain('Live Watchers');
  });

  it('renders calm empty state with Chat CTA and manual fallback in zh-CN & en-US', () => {
    const zhHtml = renderToStaticMarkup(
      <I18nextProvider i18n={i18n.cloneInstance({ lng: 'zh-CN' })}>
        <RealtimeFlowsPanel
          assistantLabel="Buddy"
          locale="zh-CN"
          nowMs={1_700_000_000_000}
          flows={[]}
          webhookBaseUrl={null}
          error=""
          onRefresh={async () => undefined}
          onError={() => undefined}
        />
      </I18nextProvider>,
    );
    expect(zhHtml).toContain('还没有实时监听');
    expect(zhHtml).toContain('去对话里创建');
    expect(zhHtml).toContain('手动高级配置');

    const enHtml = renderToStaticMarkup(
      <I18nextProvider i18n={i18n.cloneInstance({ lng: 'en-US' })}>
        <RealtimeFlowsPanel
          assistantLabel="Buddy"
          locale="en-US"
          nowMs={1_700_000_000_000}
          flows={[]}
          webhookBaseUrl={null}
          error=""
          onRefresh={async () => undefined}
          onError={() => undefined}
        />
      </I18nextProvider>,
    );
    expect(enHtml).toContain('No live watchers yet');
    expect(enHtml).toContain('Create in Chat');
    expect(enHtml).toContain('Configure manually');
  });

  it('renders live sample chips, attention diagnostic action, and drawer history', () => {
    const nowMs = 1_700_000_060_000;
    const activeFlow: RealtimeFlow = {
      id: 'flow-1',
      title: 'Metric Threshold Watch',
      status: 'active',
      spec: {
        source: { kind: 'http', url: 'https://api.example.com/v1', intervalMs: 5_000 },
        extract: { fields: [{ name: 'price', kind: 'json_path', path: '$.price', coerce: 'number' }] },
        evaluate: { op: 'cross_below', field: 'price', threshold: 100 },
        reaction: { mode: 'notify_and_analyze', urgency: 'high', callbackInstruction: 'Analyze drop' },
      },
      state: {
        lastSample: { price: 102.5, volume: 400 },
        prevSample: { price: 103 },
        isConditionMet: false,
        consecutiveMatches: 0,
        lastCheckedAt: nowMs - 10_000,
        lastTriggeredAt: null,
        consecutiveErrors: 0,
        lastError: null,
      },
      triggerCount: 2,
      checkCount: 12,
      createdAt: nowMs - 3600_000,
      updatedAt: nowMs - 10_000,
    };

    const attentionFlow: RealtimeFlow = {
      ...activeFlow,
      id: 'flow-2',
      title: 'Page Login Gate Watch',
      status: 'needs_attention',
      spec: {
        ...activeFlow.spec,
        source: { kind: 'browser_cdp', url: 'https://portal.example.com', intervalMs: 30_000 },
      },
      state: {
        ...activeFlow.state,
        lastSample: null,
        consecutiveErrors: 1,
        lastError: '检测到页面需要登录',
      },
    };

    const activeCardHtml = renderToStaticMarkup(
      <I18nextProvider i18n={i18n.cloneInstance({ lng: 'zh-CN' })}>
        <RealtimeFlowCard
          flow={activeFlow}
          nowMs={nowMs}
          locale="zh-CN"
          onOpen={() => undefined}
          onToggle={() => undefined}
        />
      </I18nextProvider>,
    );
    expect(activeCardHtml).toContain('Metric Threshold Watch');
    expect(activeCardHtml).toContain('每5秒');
    expect(activeCardHtml).toContain('102.5');
    expect(activeCardHtml).toContain('role="switch"');
    expect(activeCardHtml).toContain('已触发 2 次');
    expect(activeCardHtml).toContain('已巡检 12 次');

    const attentionCardHtml = renderToStaticMarkup(
      <I18nextProvider i18n={i18n.cloneInstance({ lng: 'zh-CN' })}>
        <RealtimeFlowCard
          flow={attentionFlow}
          nowMs={nowMs}
          locale="zh-CN"
          onOpen={() => undefined}
          onToggle={() => undefined}
          onProbeAndResume={() => undefined}
        />
      </I18nextProvider>,
    );
    expect(attentionCardHtml).toContain('检测到页面需要登录');
    expect(attentionCardHtml).toContain('试跑并恢复');

    const webhookFlow: RealtimeFlow = {
      ...activeFlow,
      id: 'flow-3',
      title: 'Inbound Webhook',
      spec: {
        ...activeFlow.spec,
        source: { kind: 'webhook', pathKey: 'ci-alerts' },
      },
    };
    const triggers: RealtimeFlowTriggerRecord[] = [
      {
        id: 'tr-1',
        flowId: 'flow-3',
        triggeredAt: nowMs - 5_000,
        eventId: 'evt-1',
        summary: 'status = failed',
        sample: { status: 'failed' },
        prevSample: { status: 'ok' },
        matchedReasons: ['status = failed'],
        deliveredFast: true,
        triage: 'accepted',
      },
    ];

    const drawerHtml = renderToStaticMarkup(
      <I18nextProvider i18n={i18n.cloneInstance({ lng: 'zh-CN' })}>
        <RealtimeFlowDetailDrawer
          flow={webhookFlow}
          triggers={triggers}
          webhookBaseUrl="http://127.0.0.1:19876"
          nowMs={nowMs}
          locale="zh-CN"
          onClose={() => undefined}
          onEdit={() => undefined}
          onTogglePause={() => undefined}
          onDelete={() => undefined}
          onDryRun={async () => null}
        />
      </I18nextProvider>,
    );
    expect(drawerHtml).toContain('closedby="any"');
    expect(drawerHtml).toContain('http://127.0.0.1:19876/hooks/ci-alerts');
    expect(drawerHtml).toContain('status = failed');
    expect(drawerHtml).toContain('立即试跑');

    const checkRecords: RealtimeFlowCheckRecord[] = [
      {
        id: 'chk-1',
        flowId: activeFlow.id,
        checkedAt: nowMs - 2_000,
        outcome: 'sampled',
        latencyMs: 128,
        sample: { price: 102.5 },
        matched: false,
      },
      {
        id: 'chk-2',
        flowId: activeFlow.id,
        checkedAt: nowMs - 7_000,
        outcome: 'not_modified',
        latencyMs: 34,
        sample: { price: 103 },
        matched: false,
      },
    ];

    const checksDrawerHtml = renderToStaticMarkup(
      <I18nextProvider i18n={i18n.cloneInstance({ lng: 'zh-CN' })}>
        <RealtimeFlowDetailDrawer
          flow={activeFlow}
          triggers={[]}
          checks={checkRecords}
          webhookBaseUrl={null}
          nowMs={nowMs}
          locale="zh-CN"
          onClose={() => undefined}
          onEdit={() => undefined}
          onTogglePause={() => undefined}
          onUpdateInterval={async () => undefined}
          onDelete={() => undefined}
          onDryRun={async () => null}
        />
      </I18nextProvider>,
    );
    expect(checksDrawerHtml).toContain('每5秒');
    expect(checksDrawerHtml).toContain('轮询间隔');
    expect(checksDrawerHtml).toContain('10秒');
    expect(checksDrawerHtml).toContain('30秒');
    expect(checksDrawerHtml).toContain('巡检记录');
    expect(checksDrawerHtml).toContain('正常采样');
    expect(checksDrawerHtml).toContain('未变更 (304)');
    expect(checksDrawerHtml).toContain('128ms');
  });

  it('renders RealtimeFlowDialog as centered native modal matching ScheduleDialog visual language', () => {
    const html = renderToStaticMarkup(
      <I18nextProvider i18n={i18n.cloneInstance({ lng: 'zh-CN' })}>
        <RealtimeFlowDialog
          open
          editing={null}
          busy={false}
          error=""
          locale="zh-CN"
          onClose={() => undefined}
          onSave={async () => undefined}
          onTest={async () => ({ ok: true, latencyMs: 12, warnings: [] })}
        />
      </I18nextProvider>,
    );
    expect(html).toContain('<dialog');
    expect(html).toContain('class="sched-modal-dialog"');
    expect(html).toContain('closedby="any"');
    expect(html).toContain('aria-labelledby="realtime-dialog-title"');
    expect(html).not.toContain('role="dialog"');
    expect(html).not.toContain('aria-modal="true"');
    expect(html).not.toContain('max-w-[600px]');
    expect(html).toContain('bg-accent');
    expect(html).toContain('rounded-lg');
    expect(html).toContain('新建实时监听');

    const busyHtml = renderToStaticMarkup(
      <I18nextProvider i18n={i18n.cloneInstance({ lng: 'zh-CN' })}>
        <RealtimeFlowDialog
          open
          editing={null}
          busy
          error=""
          locale="zh-CN"
          onClose={() => undefined}
          onSave={async () => undefined}
          onTest={async () => ({ ok: true, latencyMs: 12, warnings: [] })}
        />
      </I18nextProvider>,
    );
    expect(busyHtml).toContain('closedby="none"');
  });

  it('cleans IEEE-754 float noise and bounds sample chip length in RealtimeFlowCard', () => {
    expect(formatSampleValue(53.099999999998545)).toBe('53.1');
    expect(formatSampleValue(0.333333333333, { compact: true })).toBe('0.3333');
    expect(formatSampleValue(0.000123456, { compact: true })).toBe('0.0001235');
    expect(formatSampleValue(1_700_000_005_001, { compact: true })).toBe('1700000005001');

    const nowMs = 1_700_000_060_000;
    const html = renderToStaticMarkup(
      <I18nextProvider i18n={i18n.cloneInstance({ lng: 'zh-CN' })}>
        <RealtimeFlowCard
          flow={{
            id: 'flow-float',
            title: 'Target Distance Watch',
            status: 'active',
            spec: {
              source: { kind: 'http', url: 'https://api.example.com/v1', intervalMs: 5_000 },
              extract: {
                fields: [{ name: 'price', kind: 'json_path', path: '$.price', coerce: 'number' }],
                derived: [{ name: 'dist_to_target', expr: 'abs(price - 99000)' }],
              },
              evaluate: { op: 'lte', field: 'dist_to_target', value: 60 },
              reaction: { mode: 'notify_direct', urgency: 'normal' },
            },
            state: {
              lastSample: {
                price: 98946.9,
                dist_to_target: 53.099999999998545,
                ratio: 0.333333333333,
              },
              prevSample: null,
              isConditionMet: true,
              consecutiveMatches: 1,
              lastCheckedAt: nowMs - 2_000,
              lastTriggeredAt: null,
              consecutiveErrors: 0,
              lastError: null,
            },
            triggerCount: 0,
            checkCount: 1,
            createdAt: nowMs - 10_000,
            updatedAt: nowMs - 2_000,
          }}
          nowMs={nowMs}
          locale="zh-CN"
          onOpen={() => undefined}
          onToggle={() => undefined}
        />
      </I18nextProvider>,
    );

    expect(html).toContain('dist_to_target:');
    expect(html).toContain('>53.1<');
    expect(html).toContain('>0.3333<');
    expect(html).not.toContain('>53.099999999998545<');
    expect(html).toContain('max-w-[220px]');
  });

  it('renders structured condition tree, policy chips, and folds high-frequency check/trigger history to latest 5 with pagination', () => {
    const nowMs = 1_700_000_060_000;
    const flow: RealtimeFlow = {
      id: 'flow-paged',
      title: 'High Frequency Price Watch',
      status: 'active',
      spec: {
        source: { kind: 'http', url: 'https://api.example.com/quote', intervalMs: 5_000 },
        extract: {
          fields: [
            { name: 'price', kind: 'json_path', path: '$.price', coerce: 'number' },
            { name: 'status', kind: 'meta', prop: 'status' },
          ],
        },
        evaluate: {
          op: 'all',
          conditions: [
            { op: 'cross_below', field: 'price', threshold: 100 },
            { op: 'eq', field: 'status', value: 200 },
          ],
        },
        policy: {
          triggerMode: 'edge',
          consecutiveMatches: 2,
          cooldownMs: 60_000,
        },
        reaction: {
          mode: 'notify_and_analyze',
          urgency: 'high',
          callbackInstruction: '分析下跌原因并提示风险。',
        },
      },
      state: {
        lastSample: { price: 101.2, status: 200 },
        prevSample: { price: 102 },
        isConditionMet: false,
        consecutiveMatches: 1,
        lastCheckedAt: nowMs - 2_000,
        lastTriggeredAt: null,
        consecutiveErrors: 0,
        lastError: null,
      },
      triggerCount: 0,
      checkCount: 16,
      createdAt: nowMs - 600_000,
      updatedAt: nowMs - 2_000,
    };

    const manyChecks: RealtimeFlowCheckRecord[] = Array.from({ length: 16 }, (_, idx) => ({
      id: `chk-${idx + 1}`,
      flowId: flow.id,
      checkedAt: nowMs - idx * 5_000,
      outcome: idx === 0 ? 'error' : idx === 2 ? 'triggered' : 'sampled',
      latencyMs: 40 + idx,
      sample: idx === 0 ? null : { price: 101.2 + idx * 0.1, status: 200 },
      matched: idx === 2,
      ...(idx === 0 ? { error: 'Timeout talking to upstream' } : {}),
      ...(idx === 2 ? { reasons: ['price 下穿 100'] } : {}),
    }));

    const drawerHtml = renderToStaticMarkup(
      <I18nextProvider i18n={i18n.cloneInstance({ lng: 'zh-CN' })}>
        <RealtimeFlowDetailDrawer
          flow={flow}
          triggers={[]}
          checks={manyChecks}
          webhookBaseUrl={null}
          nowMs={nowMs}
          locale="zh-CN"
          onClose={() => undefined}
          onEdit={() => undefined}
          onTogglePause={() => undefined}
          onDelete={() => undefined}
          onDryRun={async () => null}
        />
      </I18nextProvider>,
    );

    // Structured condition tree + live match + policy summary
    expect(drawerHtml).toContain('需同时满足以下全部条件');
    expect(drawerHtml).toContain('下穿阈值 (≤)');
    expect(drawerHtml).toContain('当前 101.2');
    expect(drawerHtml).toContain('连续命中 1/2');
    expect(drawerHtml).toContain('连续 2 次确认');
    expect(drawerHtml).toContain('冷却 1分钟');
    expect(drawerHtml).toContain('高优先级');
    expect(drawerHtml).toContain('字段提取与原始规则');

    // Only latest 5 checks rendered by default; items #6..#16 are folded behind pagination expand
    expect(drawerHtml).toContain('40ms');
    expect(drawerHtml).toContain('44ms');
    expect(drawerHtml).not.toContain('45ms');
    expect(drawerHtml).not.toContain('55ms');
    expect(drawerHtml).toContain('展开更早记录（共 16 条 · 分页）');
    expect(drawerHtml).toContain('仅触发');
    expect(drawerHtml).toContain('仅异常');
    expect(drawerHtml).toContain('Timeout talking to upstream');
    expect(drawerHtml).toContain('price 下穿 100');

    // Trigger history also folds > 5 items
    const manyTriggers: RealtimeFlowTriggerRecord[] = Array.from({ length: 12 }, (_, idx) => ({
      id: `tr-${idx + 1}`,
      flowId: flow.id,
      triggeredAt: nowMs - idx * 30_000,
      eventId: `evt-${idx + 1}`,
      summary: `trigger-marker-${idx + 1}`,
      sample: { price: 99 - idx },
      prevSample: { price: 101 },
      matchedReasons: ['price <= 100'],
      deliveredFast: true,
      triage: 'accepted',
    }));

    const triggerDrawerHtml = renderToStaticMarkup(
      <I18nextProvider i18n={i18n.cloneInstance({ lng: 'zh-CN' })}>
        <RealtimeFlowDetailDrawer
          flow={flow}
          triggers={manyTriggers}
          checks={manyChecks}
          webhookBaseUrl={null}
          nowMs={nowMs}
          locale="zh-CN"
          onClose={() => undefined}
          onEdit={() => undefined}
          onTogglePause={() => undefined}
          onDelete={() => undefined}
          onDryRun={async () => null}
        />
      </I18nextProvider>,
    );
    expect(triggerDrawerHtml).toContain('trigger-marker-1');
    expect(triggerDrawerHtml).toContain('trigger-marker-5');
    expect(triggerDrawerHtml).not.toContain('trigger-marker-6');
    expect(triggerDrawerHtml).toContain('展开更早记录（共 12 条 · 分页）');

    // Pure pagination slicing & page clamping
    const collapsed = paginateHistoryItems(manyChecks, false, 1);
    expect(collapsed.visible).toHaveLength(5);
    expect(collapsed.isPaginated).toBe(false);

    const page2 = paginateHistoryItems(manyChecks, true, 2);
    expect(page2.isPaginated).toBe(true);
    expect(page2.totalPages).toBe(2);
    expect(page2.safePage).toBe(2);
    expect(page2.startIndex).toBe(11);
    expect(page2.endIndex).toBe(16);
    expect(page2.visible).toHaveLength(6);

    const clamped = paginateHistoryItems(manyChecks, true, 99);
    expect(clamped.safePage).toBe(2);

    const smallExpanded = paginateHistoryItems(manyChecks.slice(0, 8), true, 1);
    expect(smallExpanded.isPaginated).toBe(false);
    expect(smallExpanded.visible).toHaveLength(8);
  });
});
