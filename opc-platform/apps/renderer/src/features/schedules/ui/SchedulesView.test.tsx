import { renderToStaticMarkup } from 'react-dom/server';
import { I18nextProvider } from 'react-i18next';
import { describe, expect, it } from 'vitest';
import type { RouterSchedule, RouterScheduleOccurrence, TodoItem } from '@opc/shared/domain';
import i18n from '@/shared/i18n';
import { ScheduleCard } from './ScheduleCard';
import { ScheduleDetailDrawer } from './ScheduleDetailDrawer';
import { SchedulesView } from './SchedulesView';
import { TodoDialog } from './TodoDialog';
import { TodoPanel } from './TodoPanel';

describe('Desktop Schedules serene journal UI', () => {
  it('renders ambient backdrop, minimal header, filter bar, and 3 calm templates without Hero/Dashboard KPIs in zh-CN & en-US', () => {
    const zhHtml = renderToStaticMarkup(
      <I18nextProvider i18n={i18n.cloneInstance({ lng: 'zh-CN' })}>
        <SchedulesView initialTab="schedules" />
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
        <SchedulesView initialTab="schedules" />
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

  it('defaults to 待办与跟进 tab with header New Todo button, tighter rounded-xl cards, horizontally centered TodoPanel rows, and native TodoDialog modal', () => {
    const viewHtml = renderToStaticMarkup(
      <I18nextProvider i18n={i18n.cloneInstance({ lng: 'zh-CN' })}>
        <SchedulesView />
      </I18nextProvider>,
    );
    expect(viewHtml).toContain('待办与跟进');
    expect(viewHtml).toContain('新建待办');
    expect(viewHtml).toContain('flex items-start justify-between gap-4 sm:items-center');
    expect(viewHtml).toContain('min-w-0 flex-1');
    expect(viewHtml).not.toContain('rounded-3xl');
    expect(viewHtml).toContain('定时计划');
    expect(viewHtml).toContain('实时监听');
    expect(viewHtml).not.toContain('随手记一条待办');
    expect(viewHtml).not.toContain('新建计划');

    const nowMs = Date.UTC(2026, 5, 10, 8, 0);
    const items: TodoItem[] = [
      {
        id: 't1',
        title: '跟进 ESP32 采购进展',
        note: '确认 S3 模组报价',
        kind: 'follow_up',
        status: 'open',
        threadId: 'th-esp32',
        remindAt: nowMs + 3_600_000,
        snoozedUntil: null,
        lastMentionedAt: null,
        mentionCount: 0,
        createdAt: nowMs,
        updatedAt: nowMs,
        completedAt: null,
      },
      {
        id: 't1b',
        title: '整理报销发票',
        note: '',
        kind: 'personal',
        status: 'open',
        threadId: null,
        remindAt: null,
        snoozedUntil: null,
        lastMentionedAt: null,
        mentionCount: 0,
        createdAt: nowMs,
        updatedAt: nowMs,
        completedAt: null,
      },
      {
        id: 't2',
        title: '挑一台焊台',
        note: '',
        kind: 'personal',
        status: 'done',
        threadId: null,
        remindAt: null,
        snoozedUntil: null,
        lastMentionedAt: null,
        mentionCount: 1,
        createdAt: nowMs - 86_400_000,
        updatedAt: nowMs,
        completedAt: nowMs,
      },
    ];
    const panelHtml = renderToStaticMarkup(
      <I18nextProvider i18n={i18n.cloneInstance({ lng: 'zh-CN' })}>
        <TodoPanel
          assistantLabel="小白"
          locale="zh-CN"
          nowMs={nowMs}
          todos={items}
          error=""
          onOpenCreate={() => undefined}
          onComplete={async () => undefined}
          onReopen={async () => undefined}
          onSnoozeTomorrow={async () => undefined}
          onDelete={async () => undefined}
        />
      </I18nextProvider>,
    );
    expect(panelHtml).toContain('跟进 ESP32 采购进展');
    expect(panelHtml).toContain('整理报销发票');
    expect(panelHtml).toContain('明天再说');
    expect(panelHtml).toContain('flex min-h-7 items-center gap-3');
    expect(panelHtml).toContain('pl-8');
    expect(panelHtml).toContain('工作线跟进');
    expect(panelHtml).toContain('<details');
    expect(panelHtml).toContain('已完成与已放弃');
    expect(panelHtml).toContain('挑一台焊台');

    const dialogHtml = renderToStaticMarkup(
      <I18nextProvider i18n={i18n.cloneInstance({ lng: 'zh-CN' })}>
        <TodoDialog
          open
          assistantLabel="小白"
          busy={false}
          error=""
          onClose={() => undefined}
          onSave={async () => undefined}
        />
      </I18nextProvider>,
    );
    expect(dialogHtml).toContain('<dialog');
    expect(dialogHtml).toContain('class="sched-modal-dialog"');
    expect(dialogHtml).toContain('closedby="any"');
    expect(dialogHtml).toContain('aria-labelledby=');
    expect(dialogHtml).not.toContain('role="dialog"');
    expect(dialogHtml).not.toContain('aria-modal');
    expect(dialogHtml).toContain('新建待办');
    expect(dialogHtml).toContain('待办事项');
    expect(dialogHtml).toContain('到点提醒');
  });
});
