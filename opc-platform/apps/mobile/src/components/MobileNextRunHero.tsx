import { ArrowUpRight, MoonStar } from 'lucide-react';
import type { RouterSchedule } from '@opc/shared/domain';
import {
  buildSevenDayScheduleCalendar,
  describeScheduleRule,
  formatZoneClock,
  formatZoneMonthDay,
  formatZoneWeekday,
  splitCountdownParts,
} from '@opc/shared/schedules';
import { hapticTap } from '../native/androidBridge';
import { useMobileI18n } from '../shared/mobileI18n';

interface MobileNextRunHeroProps {
  schedules: readonly RouterSchedule[];
  nextUpcoming: (RouterSchedule & { nextRunAt: number }) | null;
  nowMs: number;
  assistantDisplayName: string;
  onOpenSchedule: (schedule: RouterSchedule) => void;
}

const pad2 = (n: number) => String(n).padStart(2, '0');

export function MobileNextRunHero({
  schedules,
  nextUpcoming,
  nowMs,
  assistantDisplayName,
  onOpenSchedule,
}: MobileNextRunHeroProps) {
  const { lang, t } = useMobileI18n();
  const calendar = buildSevenDayScheduleCalendar(
    schedules,
    nowMs,
    nextUpcoming?.nextRunAt ?? null,
    lang,
  );
  const cd = nextUpcoming ? splitCountdownParts(nextUpcoming.nextRunAt, nowMs) : null;

  return (
    <section className="m-sched-hero">
      {/* Soft atmospheric morning-sky & warm-pearl illustration layer */}
      <svg
        aria-hidden="true"
        viewBox="0 0 400 260"
        preserveAspectRatio="none"
        className="pointer-events-none absolute inset-0 size-full"
      >
        <defs>
          <radialGradient id="schedGlowSky" cx="85%" cy="15%" r="65%">
            <stop offset="0%" stopColor="#93c5fd" stopOpacity="0.28" />
            <stop offset="55%" stopColor="#bfdbfe" stopOpacity="0.1" />
            <stop offset="100%" stopColor="#bfdbfe" stopOpacity="0" />
          </radialGradient>
          <radialGradient id="schedGlowWarm" cx="15%" cy="90%" r="60%">
            <stop offset="0%" stopColor="#fde68a" stopOpacity="0.24" />
            <stop offset="60%" stopColor="#fef3c7" stopOpacity="0.08" />
            <stop offset="100%" stopColor="#fef3c7" stopOpacity="0" />
          </radialGradient>
        </defs>
        <rect width="400" height="260" fill="url(#schedGlowSky)" />
        <rect width="400" height="260" fill="url(#schedGlowWarm)" />
        <circle
          cx="340"
          cy="38"
          r="92"
          fill="none"
          stroke="currentColor"
          strokeOpacity="0.05"
          strokeWidth="1.2"
        />
        <circle
          cx="340"
          cy="38"
          r="138"
          fill="none"
          stroke="currentColor"
          strokeOpacity="0.035"
          strokeWidth="1"
        />
      </svg>
      <div className="m-sched-grain pointer-events-none absolute inset-0 opacity-[0.04]" />

      <div className="relative p-5 pb-4">
        <div className="flex items-center justify-between gap-2">
          <span className="inline-flex items-center gap-2 text-[12px] font-medium tracking-[0.08em] text-[var(--m-ink-secondary)]">
            <span className="relative flex size-1.5">
              {nextUpcoming ? (
                <span className="motion-safe:animate-ping absolute inline-flex size-full rounded-full bg-[var(--m-action-link)]/65" />
              ) : null}
              <span
                className={`relative size-1.5 rounded-full ${
                  nextUpcoming ? 'bg-[var(--m-action-link)]' : 'bg-[var(--m-border-strong)]'
                }`}
              />
            </span>
            {nextUpcoming
              ? t('下一次唤醒', 'NEXT WAKE-UP')
              : t(`${assistantDisplayName} 定时调度`, `${assistantDisplayName} Schedules`)}
          </span>
          {nextUpcoming ? (
            <span className="text-[12px] tabular-nums text-[var(--m-ink-tertiary)]">
              {formatZoneMonthDay(nextUpcoming.nextRunAt, nextUpcoming.timezone, lang)}{' '}
              {formatZoneWeekday(nextUpcoming.nextRunAt, nextUpcoming.timezone, lang)}
            </span>
          ) : null}
        </div>

        {nextUpcoming && cd ? (
          <button
            type="button"
            onClick={() => {
              void hapticTap('light');
              onOpenSchedule(nextUpcoming);
            }}
            className="group mt-5 block w-full text-left focus-visible:outline-2 focus-visible:outline-[var(--m-action-link)]"
          >
            <div className="flex items-baseline font-light leading-none tracking-[-0.04em] text-[var(--m-ink)] tabular-nums">
              {cd.days > 0 ? (
                <>
                  <span className="text-[52px] sm:text-[58px]">{cd.days}</span>
                  <span className="mr-3 ml-1.5 text-[15px] font-normal tracking-normal text-[var(--m-ink-tertiary)]">
                    {t('天', 'd')}
                  </span>
                </>
              ) : null}
              <span className="text-[52px] sm:text-[58px]">
                {pad2(cd.hours)}:{pad2(cd.minutes)}
              </span>
              <span className="ml-0.5 text-[24px] text-[var(--m-ink-tertiary)]">
                :{pad2(cd.seconds)}
              </span>
            </div>

            <div className="mt-5 flex items-end justify-between gap-4">
              <div className="min-w-0">
                <h2 className="truncate text-[17px] font-semibold tracking-[-0.01em] text-[var(--m-ink)]">
                  {nextUpcoming.title}
                </h2>
                <p className="mt-1 truncate text-[13px] text-[var(--m-ink-tertiary)]">
                  {describeScheduleRule(nextUpcoming.rule, nextUpcoming.timezone, lang, nowMs)} ·{' '}
                  <span className="font-mono text-[12px]">{nextUpcoming.timezone}</span>
                </p>
              </div>
              <span className="grid size-10 shrink-0 place-items-center rounded-full border border-[var(--m-border)] bg-[var(--m-surface)]/80 text-[var(--m-ink)] shadow-2xs transition-colors group-active:bg-[var(--m-surface-hover)]">
                <ArrowUpRight size={18} strokeWidth={1.75} aria-hidden="true" />
              </span>
            </div>
            <p className="sr-only">
              {t('下次运行', 'Next run')}{' '}
              {formatZoneMonthDay(nextUpcoming.nextRunAt, nextUpcoming.timezone, lang)}{' '}
              {formatZoneClock(nextUpcoming.nextRunAt, nextUpcoming.timezone)}
            </p>
          </button>
        ) : (
          <div className="mt-6 flex items-center gap-4">
            <span className="grid size-12 shrink-0 place-items-center rounded-full border border-[var(--m-border)] bg-[var(--m-surface)]/80 text-[var(--m-ink-secondary)] shadow-2xs">
              <MoonStar size={20} strokeWidth={1.5} aria-hidden="true" />
            </span>
            <div>
              <p className="text-[17px] font-semibold text-[var(--m-ink)]">
                {t('暂无即将运行的计划', 'No upcoming schedules')}
              </p>
              <p className="mt-1 text-[13px] text-[var(--m-ink-tertiary)]">
                {t(
                  `点击右下角新建，让 ${assistantDisplayName} 按约定时间准点汇报`,
                  `Tap New Schedule below to have ${assistantDisplayName} report on time`,
                )}
              </p>
            </div>
          </div>
        )}

        <div className="mt-5 h-px bg-[var(--m-border)]" />

        <div className="mt-4 flex items-center justify-between text-[11px] font-medium text-[var(--m-ink-tertiary)]">
          <span className="tracking-[0.08em]">{t('未来 7 天', 'NEXT 7 DAYS')}</span>
          <span className="tabular-nums">
            {t(`共 ${calendar.weekTotal} 次运行`, `${calendar.weekTotal} runs scheduled`)}
          </span>
        </div>

        <div className="mt-3 grid grid-cols-7">
          {calendar.days.map((day) => (
            <div key={day.dayStartMs} className="flex flex-col items-center">
              <span
                className={`text-[11px] font-medium ${
                  day.isToday ? 'text-[var(--m-ink)]' : 'text-[var(--m-ink-tertiary)]'
                }`}
              >
                {day.weekdayShort}
              </span>
              <span
                className={`mt-1.5 grid size-8 place-items-center rounded-full text-[14px] tabular-nums transition-colors ${
                  day.isNextRunDay
                    ? 'bg-[var(--m-ink)] font-semibold text-[var(--m-bg)] shadow-2xs'
                    : day.isToday
                      ? 'text-[var(--m-ink)] ring-1 ring-[var(--m-border-strong)]'
                      : 'text-[var(--m-ink-secondary)]'
                }`}
              >
                {day.dayNumber}
              </span>
              <span className="mt-2 flex h-1 gap-[3px]">
                {day.count === 0 ? (
                  <span className="size-1 rounded-full bg-[var(--m-border-strong)]/60" />
                ) : (
                  Array.from({ length: Math.min(day.count, 3) }).map((_, dotIdx) => (
                    <span key={dotIdx} className="size-1 rounded-full bg-[var(--m-action-link)]" />
                  ))
                )}
              </span>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}
