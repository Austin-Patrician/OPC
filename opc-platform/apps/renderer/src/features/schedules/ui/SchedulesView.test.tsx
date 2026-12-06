import { renderToStaticMarkup } from 'react-dom/server';
import { I18nextProvider } from 'react-i18next';
import { describe, expect, it } from 'vitest';
import type { RouterSchedule, RouterScheduleOccurrence } from '@opc/shared/domain';
import i18n from '@/shared/i18n';
import { ScheduleCard } from './ScheduleCard';
import { ScheduleDetailDrawer } from './ScheduleDetailDrawer';
import { SchedulesView } from './SchedulesView';

describe('Desktop Schedules serene journal UI', () => {
  it('renders ambient backdrop, minimal header, filter bar, and 3 calm templates without Hero/Dashboard KPIs in zh-CN & en-US', () => {
    const zhHtml = renderToStaticMarkup(
      <I18nextProvider i18n={i18n.cloneInstance({ lng: 'zh-CN' })}>
        <SchedulesView />
      </I18nextProvider>,
    );
    expect(zhHtml).toContain('sched-ambient-layer');
    expect(zhHtml).toContain('bg-panel');
    expect(zhHtml).toContain('定时计划');
    expect(zhHtml).toContain('从常用模板快速开始');
    expect(zhHtml).toContain('每日工作晨报');
    expect(zhHtml).toContain('工作日收尾总结');
    expect(zhHtml).toContain('每周复盘清单');
    expect(zhHtml).not.toContain('单次事项提醒');
    expect(zhHtml).toContain('新建计划');
    expect(zhHtml).not.toContain('sched-hero-card');
    expect(zhHtml).not.toContain('sched-calendar-well');
    expect(zhHtml).not.toContain('未来 7 天排程');
    expect(zhHtml).not.toContain('近 7 天执行概览');
    expect(zhHtml).not.toContain('有效送达率');
    expect(zhHtml).not.toMatch(/schedules\.(title|metrics|filters)\b/i);

    const enHtml = renderToStaticMarkup(
      <I18nextProvider i18n={i18n.cloneInstance({ lng: 'en-US' })}>
        <SchedulesView />
      </I18nextProvider>,
    );
    expect(enHtml).toContain('sched-ambient-layer');
    expect(enHtml).toContain('Schedules');
    expect(enHtml).toContain('New schedule');
    expect(enHtml).not.toContain('Next 7 days');
    expect(enHtml).not.toContain('Last 7d runs');
    expect(enHtml).not.toContain('Delivery rate');
  });

  it('renders calm frosted Desktop card with switch toggle, recurrence pill, and quiet run summary', () => {
    const nowMs = Date.UTC(2026, 5, 10, 8, 0);
    const schedule: RouterSchedule = {
      id: 'd1',
      title: '每周复盘摘要',
      instruction: '汇总本周关键交付物与下周待办。',
      rule: { kind: 'weekly', time: '17:00', daysOfWeek: [5] },
      timezone: 'Asia/Shanghai',
      status: 'active',
      nextRunAt: nowMs + 7200_000,
      lastRunAt: nowMs - 86_400_000,
      createdAt: nowMs - 7 * 86_400_000,
      updatedAt: nowMs,
    };
    const occurrences: RouterScheduleOccurrence[] = [
      {
        id: 'occ-1',
        scheduleId: 'd1',
        scheduledFor: nowMs - 86_400_000,
        enqueuedAt: nowMs - 86_400_000,
        eventId: 'evt-1',
        missedCount: 0,
        triage: 'accepted',
      },
    ];

    const html = renderToStaticMarkup(
      <I18nextProvider i18n={i18n.cloneInstance({ lng: 'zh-CN' })}>
        <ScheduleCard
          schedule={schedule}
          occurrences={occurrences}
          nowMs={nowMs}
          locale="zh-CN"
          onOpen={() => undefined}
          onToggle={() => undefined}
        />
      </I18nextProvider>,
    );
    expect(html).toContain('每周复盘摘要');
    expect(html).toContain('role="switch"');
    expect(html).toContain('近 1 次');
    expect(html).toContain('1/1');
    expect(html).not.toContain('w-[4px]');

    const pausedHtml = renderToStaticMarkup(
      <I18nextProvider i18n={i18n.cloneInstance({ lng: 'zh-CN' })}>
        <ScheduleCard
          schedule={{ ...schedule, status: 'paused', nextRunAt: null }}
          occurrences={[]}
          nowMs={nowMs}
          locale="zh-CN"
          onOpen={() => undefined}
          onToggle={() => undefined}
        />
      </I18nextProvider>,
    );
    expect(pausedHtml).toContain('border-warning/30');

    const completedHtml = renderToStaticMarkup(
      <I18nextProvider i18n={i18n.cloneInstance({ lng: 'zh-CN' })}>
        <ScheduleCard
          schedule={{ ...schedule, status: 'completed', nextRunAt: null }}
          occurrences={occurrences}
          nowMs={nowMs}
          locale="zh-CN"
          onOpen={() => undefined}
          onToggle={() => undefined}
        />
      </I18nextProvider>,
    );
    expect(completedHtml).toContain('bg-surface/55');
  });

  it('renders right-side native detail drawer with closedby="any", facts, timeline, and edit/pause/cancel buttons', () => {
    const nowMs = Date.UTC(2026, 5, 10, 8, 0);
    const schedule: RouterSchedule = {
      id: 'd2',
      title: '每日行业早报',
      instruction: '检索近 24 小时行业动态并总结三条趋势。',
      rule: { kind: 'daily', time: '08:30' },
      timezone: 'Asia/Shanghai',
      status: 'paused',
      nextRunAt: null,
      lastRunAt: nowMs - 86_400_000,
      createdAt: nowMs - 5 * 86_400_000,
      updatedAt: nowMs,
    };
    const occurrences: RouterScheduleOccurrence[] = [
      {
        id: 'occ-2',
        scheduleId: 'd2',
        scheduledFor: nowMs - 86_400_000,
        enqueuedAt: nowMs - 86_400_000,
        eventId: 'evt-2',
        missedCount: 2,
        triage: 'dropped',
      },
    ];

    const html = renderToStaticMarkup(
      <I18nextProvider i18n={i18n.cloneInstance({ lng: 'zh-CN' })}>
        <ScheduleDetailDrawer
          schedule={schedule}
          occurrences={occurrences}
          nowMs={nowMs}
          locale="zh-CN"
          onClose={() => undefined}
          onEdit={() => undefined}
          onTogglePause={() => undefined}
          onDuplicate={() => undefined}
          onCancelSchedule={() => undefined}
        />
      </I18nextProvider>,
    );
    expect(html).toContain('closedby="any"');
    expect(html).toContain('每日行业早报');
    expect(html).toContain('已跳过');
    expect(html).toContain('合并 2 次错过触发');
    expect(html).toContain('编辑计划');
    expect(html).toContain('恢复计划');
  });
});
