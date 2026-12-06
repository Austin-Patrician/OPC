import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { RouterSchedule, RouterScheduleOccurrence } from '@opc/shared/domain';
import { describeScheduleRule } from '@opc/shared/schedules';
import { MobileScheduleCard } from '../components/MobileScheduleCard';
import { MobileScheduleDetailSheet } from '../components/MobileScheduleDetailSheet';
import { MobileScheduleSheet } from '../components/MobileScheduleSheet';
import { DEFAULT_MOBILE_PREFS, type MobileLanguage } from '../styles/mobileAppearance';
import { MobileSchedulesPage } from './MobileSchedulesPage';

const remoteScheduleState: { language?: MobileLanguage } = {};

vi.mock('../app/RemoteContext', () => ({
  useRemote: () => ({
    bridge: {
      call: vi.fn(async () => []),
      on: vi.fn(() => () => undefined),
    },
    connection: { phase: 'offline' },
    assistantDisplayName: 'Buddy',
    ...(remoteScheduleState.language
      ? { prefs: { ...DEFAULT_MOBILE_PREFS, language: remoteScheduleState.language } }
      : {}),
  }),
}));

describe('MobileSchedules serene journal UI & parity components', () => {
  it('renders soft ambient backdrop, minimal header, filter bar, and quick templates without Hero or KPI metrics', () => {
    const html = renderToStaticMarkup(<MobileSchedulesPage />);
    expect(html).toContain('m-sched-ambient-layer');
    expect(html).not.toContain('m-sched-hero');
    expect(html).not.toContain('未来 7 天');
    expect(html).not.toContain('近 7 天触发');
    expect(html).not.toContain('送达率');
    expect(html).toContain('我的计划');
    expect(html).toContain('新建计划');
    expect(html).toContain('常用模板快速开始');
    expect(html).toContain('每日行业早报');
    expect(html).toContain('工作日工作小结');
  });

  it('renders compact editorial schedule card with switch toggle, monthly rule, and run strip', () => {
    const nowMs = Date.UTC(2026, 5, 10, 8, 0);
    const schedule: RouterSchedule = {
      id: 'sched-1',
      title: '月度财务汇总',
      instruction: '导出本月报销单并核对预算执行率。',
      rule: { kind: 'monthly', time: '09:30', dayOfMonth: 15 },
      timezone: 'Asia/Shanghai',
      status: 'active',
      nextRunAt: nowMs + 90 * 60_000,
      lastRunAt: nowMs - 24 * 60 * 60_000,
      createdAt: nowMs - 72 * 60 * 60_000,
      updatedAt: nowMs,
    };
    const occurrences: RouterScheduleOccurrence[] = [
      {
        id: 'occ-1',
        scheduleId: 'sched-1',
        scheduledFor: nowMs - 24 * 60 * 60_000,
        enqueuedAt: nowMs - 24 * 60 * 60_000,
        eventId: 'evt-1',
        missedCount: 0,
        triage: 'routed',
      },
    ];

    expect(describeScheduleRule(schedule.rule)).toBe('每月 15 日 09:30');
    const html = renderToStaticMarkup(
      <MobileScheduleCard
        schedule={schedule}
        occurrences={occurrences}
        nowMs={nowMs}
        onOpen={() => undefined}
        onTogglePause={() => undefined}
      />,
    );
    expect(html).toContain('月度财务汇总');
    expect(html).toContain('每月 15 日 09:30');
    expect(html).toContain('role="switch"');
    expect(html).toContain('近 1 次');
    expect(html).toContain('1/1');
  });

  it('renders rich detail drawer with timeline, instructions, and full actions', () => {
    const nowMs = Date.UTC(2026, 5, 10, 8, 0);
    const schedule: RouterSchedule = {
      id: 'sched-detail',
      title: '每日行业早报',
      instruction: '检索近 24 小时行业动态并总结三条核心趋势。',
      rule: { kind: 'daily', time: '08:30' },
      timezone: 'Asia/Shanghai',
      status: 'active',
      nextRunAt: nowMs + 3_600_000,
      lastRunAt: nowMs - 86_400_000,
      createdAt: nowMs - 10 * 86_400_000,
      updatedAt: nowMs,
    };
    const occurrences: RouterScheduleOccurrence[] = [
      {
        id: 'occ-d1',
        scheduleId: 'sched-detail',
        scheduledFor: nowMs - 86_400_000,
        enqueuedAt: nowMs - 86_400_000,
        eventId: 'evt-d1',
        missedCount: 1,
        triage: 'routed',
      },
    ];

    const html = renderToStaticMarkup(
      <MobileScheduleDetailSheet
        schedule={schedule}
        occurrences={occurrences}
        nowMs={nowMs}
        onClose={() => undefined}
        onEdit={() => undefined}
        onTogglePause={() => undefined}
        onDuplicate={() => undefined}
        onCancelSchedule={() => undefined}
      />,
    );

    expect(html).toContain('closedby="any"');
    expect(html).toContain('每日行业早报');
    expect(html).toContain('任务指令');
    expect(html).toContain('执行记录');
    expect(html).toContain('已执行送达');
    expect(html).toContain('合并 1 次到期触发');
    expect(html).toContain('编辑计划');
    expect(html).toContain('暂停');
  });

  it('renders bottom sheet with all 5 cadence modes including monthly and editing title', () => {
    const html = renderToStaticMarkup(
      <MobileScheduleSheet
        open
        editing={{
          id: 'sched-2',
          title: '每月盘点',
          instruction: '梳理库存状态',
          rule: { kind: 'monthly', time: '10:00', dayOfMonth: 30 },
          timezone: 'Asia/Shanghai',
          status: 'active',
          nextRunAt: Date.now() + 3_600_000,
          lastRunAt: null,
          createdAt: Date.now(),
          updatedAt: Date.now(),
        }}
        seed={null}
        saving={false}
        error={null}
        onClose={() => undefined}
        onSave={async () => undefined}
      />,
    );
    expect(html).toContain('编辑定时计划');
    expect(html).toContain('每月第 30 日');
    expect(html).toContain('保存修改');
  });

  it('renders strictly 3 non-scrolling quick templates in MobileScheduleSheet without horizontal scroll', () => {
    remoteScheduleState.language = undefined;
    const zhCreateHtml = renderToStaticMarkup(
      <MobileScheduleSheet
        open
        editing={null}
        seed={null}
        saving={false}
        error={null}
        onClose={() => undefined}
        onSave={async () => undefined}
      />,
    );
    expect(zhCreateHtml).toContain('一键套用常用模板');
    expect(zhCreateHtml).toContain('grid-cols-3 gap-1.5');
    expect(zhCreateHtml).not.toContain('overflow-x-auto');
    expect(zhCreateHtml).toContain('>每日行业早报<');
    expect(zhCreateHtml).toContain('>工作日工作小结<');
    expect(zhCreateHtml).toContain('>每周复盘摘要<');
    expect(zhCreateHtml).not.toContain('一次性跟进提醒');

    remoteScheduleState.language = 'en-US';
    try {
      const enCreateHtml = renderToStaticMarkup(
        <MobileScheduleSheet
          open
          editing={null}
          seed={null}
          saving={false}
          error={null}
          onClose={() => undefined}
          onSave={async () => undefined}
        />,
      );
      expect(enCreateHtml).toContain('New Schedule');
      expect(enCreateHtml).toContain('One-tap templates');
      expect(enCreateHtml).toContain('grid-cols-3 gap-1.5');
      expect(enCreateHtml).not.toContain('overflow-x-auto');
      expect(enCreateHtml).toContain('>Daily Brief<');
      expect(enCreateHtml).toContain('>Workday Wrap<');
      expect(enCreateHtml).toContain('>Weekly Recap<');
      expect(enCreateHtml).toContain('>Create Schedule<');
    } finally {
      remoteScheduleState.language = undefined;
    }
  });

  it('localizes schedule rules and entire Schedules views in en-US', () => {
    const nowMs = Date.UTC(2026, 5, 10, 8, 0);
    expect(describeScheduleRule({ kind: 'daily', time: '08:30' }, 'UTC', 'en-US', nowMs)).toBe(
      'Daily 08:30',
    );
    expect(describeScheduleRule({ kind: 'weekdays', time: '18:00' }, 'UTC', 'en-US', nowMs)).toBe(
      'Weekdays 18:00',
    );
    expect(
      describeScheduleRule(
        { kind: 'weekly', time: '09:00', daysOfWeek: [1, 3, 5] },
        'UTC',
        'en-US',
        nowMs,
      ),
    ).toBe('Weekly Mon, Wed, Fri 09:00');
    expect(
      describeScheduleRule({ kind: 'monthly', time: '09:00', dayOfMonth: 1 }, 'UTC', 'en-US', nowMs),
    ).toBe('Monthly 1st 09:00');
    expect(
      describeScheduleRule({ kind: 'monthly', time: '09:00', dayOfMonth: 2 }, 'UTC', 'en-US', nowMs),
    ).toBe('Monthly 2nd 09:00');
    expect(
      describeScheduleRule({ kind: 'monthly', time: '09:00', dayOfMonth: 3 }, 'UTC', 'en-US', nowMs),
    ).toBe('Monthly 3rd 09:00');
    expect(
      describeScheduleRule({ kind: 'monthly', time: '09:00', dayOfMonth: 11 }, 'UTC', 'en-US', nowMs),
    ).toBe('Monthly 11th 09:00');
    expect(
      describeScheduleRule({ kind: 'monthly', time: '09:30', dayOfMonth: 15 }, 'UTC', 'en-US', nowMs),
    ).toBe('Monthly 15th 09:30');
    expect(
      describeScheduleRule({ kind: 'once', at: nowMs + 60 * 60_000 }, 'UTC', 'en-US', nowMs),
    ).toContain('Once ·');

    remoteScheduleState.language = 'en-US';
    try {
      const pageHtml = renderToStaticMarkup(<MobileSchedulesPage />);
      expect(pageHtml).toContain('m-sched-ambient-layer');
      expect(pageHtml).not.toContain('NEXT 7 DAYS');
      expect(pageHtml).not.toContain('7-Day Runs');
      expect(pageHtml).toContain('My Schedules');
      expect(pageHtml).toContain('New Schedule');
      expect(pageHtml).toContain('Quick-start templates');
      expect(pageHtml).toContain('Daily Industry Brief');
      expect(pageHtml).not.toContain('One-Time Follow-up');

      const schedule: RouterSchedule = {
        id: 'sched-en',
        title: 'Monthly Budget Check',
        instruction: 'Review monthly expenses.',
        rule: { kind: 'monthly', time: '09:30', dayOfMonth: 15 },
        timezone: 'UTC',
        status: 'active',
        nextRunAt: nowMs + 90 * 60_000,
        lastRunAt: nowMs - 86_400_000,
        createdAt: nowMs - 3 * 86_400_000,
        updatedAt: nowMs,
      };
      const occurrences: RouterScheduleOccurrence[] = [
        {
          id: 'occ-en-1',
          scheduleId: 'sched-en',
          scheduledFor: nowMs - 86_400_000,
          enqueuedAt: nowMs - 86_400_000,
          eventId: 'evt-en-1',
          missedCount: 1,
          triage: 'routed',
        },
      ];

      const cardHtml = renderToStaticMarkup(
        <MobileScheduleCard
          schedule={schedule}
          occurrences={occurrences}
          nowMs={nowMs}
          onOpen={() => undefined}
          onTogglePause={() => undefined}
        />,
      );
      expect(cardHtml).toContain('Monthly 15th 09:30');
      expect(cardHtml).toContain('Next run');
      expect(cardHtml).toContain('Last 1');

      const detailHtml = renderToStaticMarkup(
        <MobileScheduleDetailSheet
          schedule={schedule}
          occurrences={occurrences}
          nowMs={nowMs}
          onClose={() => undefined}
          onEdit={() => undefined}
          onTogglePause={() => undefined}
          onDuplicate={() => undefined}
          onCancelSchedule={() => undefined}
        />,
      );
      expect(detailHtml).toContain('Run History');
      expect(detailHtml).toContain('Executed');
      expect(detailHtml).toContain('Coalesced 1 missed run(s) while offline');
      expect(detailHtml).toContain('Edit Schedule');
      expect(detailHtml).toContain('Pause');
    } finally {
      remoteScheduleState.language = undefined;
    }
  });
});
