import { ArrowUpRight, MoonStar, Timer } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { RouterSchedule } from '@opc/shared/domain';
import { cn } from '@/shared/lib/cn';
import {
  buildSevenDayScheduleCalendar,
  formatZoneClock,
  formatZoneMonthDay,
  formatZoneWeekday,
  splitCountdownParts,
} from '../lib/scheduleTime';
import { formatDesktopRuleLabel } from './DesktopScheduleAtoms';

interface DesktopNextRunHeroProps {
  schedules: readonly RouterSchedule[];
  nextUpcoming: (RouterSchedule & { nextRunAt: number }) | null;
  nowMs: number;
  locale: string;
  onOpenSchedule: (schedule: RouterSchedule) => void;
}

const pad2 = (n: number) => String(n).padStart(2, '0');

export function DesktopNextRunHero({
  schedules,
  nextUpcoming,
  nowMs,
  locale,
  onOpenSchedule,
}: DesktopNextRunHeroProps) {
  const { t } = useTranslation();
  const isZh = locale.startsWith('zh');
  const calendar = buildSevenDayScheduleCalendar(
    schedules,
    nowMs,
    nextUpcoming?.nextRunAt ?? null,
    locale,
  );
  const cd = nextUpcoming ? splitCountdownParts(nextUpcoming.nextRunAt, nowMs) : null;

  return (
    <section className="flex h-full flex-col justify-between rounded-xl border border-line bg-gradient-to-br from-accent/[0.05] via-surface to-surface p-4.5 shadow-card">
      <div>
        <div className="flex items-center justify-between gap-2">
          <span className="inline-flex items-center gap-2 text-xs font-medium text-ink-secondary">
            <span className="relative flex size-2">
              {nextUpcoming ? (
                <span className="motion-safe:animate-ping absolute inline-flex size-full rounded-full bg-accent/60" />
              ) : null}
              <span
                className={cn(
                  'relative size-2 rounded-full',
                  nextUpcoming ? 'bg-accent' : 'bg-ink-quaternary',
                )}
              />
            </span>
            {t('schedules.spotlight.label')}
          </span>

          {nextUpcoming ? (
            <span className="inline-flex items-center gap-1.5 rounded-full border border-accent/20 bg-accent-soft px-2.5 py-0.5 font-mono text-2xs font-medium text-accent-ink tabular-nums">
              <Timer size={11} aria-hidden="true" />
              {formatZoneMonthDay(nextUpcoming.nextRunAt, nextUpcoming.timezone, locale)}{' '}
              {formatZoneWeekday(nextUpcoming.nextRunAt, nextUpcoming.timezone, locale)}
            </span>
          ) : null}
        </div>

        {nextUpcoming && cd ? (
          <button
            type="button"
            onClick={() => onOpenSchedule(nextUpcoming)}
            className="group mt-3.5 flex w-full flex-wrap items-center justify-between gap-4 text-left focus-visible:outline-2 focus-visible:outline-accent"
          >
            <div className="min-w-0 flex-1">
              <div className="flex items-baseline font-mono font-semibold leading-none tracking-[-0.03em] text-ink tabular-nums">
                {cd.days > 0 ? (
                  <>
                    <span className="text-[32px]">{cd.days}</span>
                    <span className="mr-2 ml-1 text-xs font-normal text-ink-tertiary">
                      {isZh ? '天' : 'd'}
                    </span>
                  </>
                ) : null}
                <span className="text-[32px]">
                  {pad2(cd.hours)}:{pad2(cd.minutes)}
                </span>
                <span className="ml-0.5 text-lg font-medium text-ink-quaternary">
                  :{pad2(cd.seconds)}
                </span>
              </div>

              <h2 className="mt-2 truncate text-base font-semibold text-ink transition-colors group-hover:text-accent-ink">
                {nextUpcoming.title}
              </h2>
              <p className="mt-0.5 truncate text-xs text-ink-tertiary">
                {formatDesktopRuleLabel(
                  nextUpcoming.rule,
                  nextUpcoming.timezone,
                  locale,
                  nowMs,
                  t,
                )}{' '}
                · <span className="font-mono text-2xs">{nextUpcoming.timezone}</span>
              </p>
            </div>

            <span className="grid size-9 shrink-0 place-items-center rounded-lg border border-line bg-surface-muted/70 text-ink-secondary transition-colors group-hover:border-accent/35 group-hover:bg-accent-soft group-hover:text-accent-ink">
              <ArrowUpRight size={16} strokeWidth={1.75} aria-hidden="true" />
            </span>

            <span className="sr-only">
              {formatZoneMonthDay(nextUpcoming.nextRunAt, nextUpcoming.timezone, locale)}{' '}
              {formatZoneClock(nextUpcoming.nextRunAt, nextUpcoming.timezone)}
            </span>
          </button>
        ) : (
          <div className="mt-4 flex items-center gap-3.5">
            <span className="grid size-10 shrink-0 place-items-center rounded-xl border border-line bg-surface-muted text-ink-tertiary">
              <MoonStar size={18} strokeWidth={1.6} aria-hidden="true" />
            </span>
            <div>
              <div className="text-sm font-semibold text-ink">
                {t('schedules.spotlight.noneTitle')}
              </div>
              <p className="mt-0.5 text-xs text-ink-tertiary">
                {t('schedules.spotlight.noneHint')}
              </p>
            </div>
          </div>
        )}
      </div>

      {/* Refined 7-day cadence calendar strip */}
      <div className="sched-calendar-well mt-4 rounded-xl border border-line/80 bg-surface-muted/40 px-3.5 py-3">
        <div className="mb-2.5 flex items-center justify-between gap-2">
          <span className="text-2xs font-medium text-ink-secondary">
            {isZh ? '未来 7 天排程' : 'Next 7 days'}
          </span>
          <span className="inline-flex items-center gap-1 rounded-full border border-line bg-surface px-2 py-0.5 font-mono text-3xs font-medium text-ink-secondary tabular-nums">
            {isZh ? `预计 ${calendar.weekTotal} 次` : `${calendar.weekTotal} runs`}
          </span>
        </div>

        <div className="grid grid-cols-7 gap-1">
          {calendar.days.map((day) => {
            const dayTooltip = isZh
              ? `${day.isToday ? '今天' : `周${day.weekdayShort}`}（${day.dayNumber}日）· ${day.count > 0 ? `预计 ${day.count} 次运行` : '暂无排程'}`
              : `${day.dayNumber} · ${day.count > 0 ? `${day.count} scheduled` : 'No runs'}`;
            return (
              <div
                key={day.dayStartMs}
                title={dayTooltip}
                className={cn(
                  'flex flex-col items-center rounded-lg py-1.5 transition-colors',
                  day.isNextRunDay && 'bg-surface shadow-2xs ring-1 ring-accent/25',
                )}
              >
                <span
                  className={cn(
                    'text-[10.5px] leading-none',
                    day.isNextRunDay
                      ? 'font-semibold text-accent-ink'
                      : day.isToday
                        ? 'font-semibold text-ink'
                        : 'text-ink-quaternary',
                  )}
                >
                  {day.weekdayShort}
                </span>

                <span
                  className={cn(
                    'mt-1.5 grid size-8 place-items-center rounded-full font-mono text-xs font-semibold tabular-nums transition-all',
                    day.isNextRunDay
                      ? 'bg-accent text-white shadow-[0_4px_12px_-3px_rgba(22,131,82,0.5)] ring-2 ring-accent/20'
                      : day.isToday
                        ? 'border border-line-strong bg-surface text-ink shadow-2xs'
                        : day.count > 0
                          ? 'bg-surface/90 text-ink ring-1 ring-line'
                          : 'text-ink-tertiary',
                  )}
                >
                  {day.dayNumber}
                </span>

                <span className="mt-1.5 flex h-1.5 items-center gap-[3px]" aria-hidden="true">
                  {day.count === 0 ? (
                    <span className="h-[2px] w-2 rounded-full bg-line-strong/80" />
                  ) : (
                    <>
                      {Array.from({ length: Math.min(day.count, 3) }).map((_, dotIdx) => (
                        <span
                          key={dotIdx}
                          className={cn(
                            'size-1.5 rounded-full',
                            day.isNextRunDay ? 'bg-accent' : 'bg-accent/75',
                          )}
                        />
                      ))}
                      {day.count > 3 ? (
                        <span className="font-mono text-[9px] leading-none font-bold text-accent-ink">
                          +
                        </span>
                      ) : null}
                    </>
                  )}
                </span>
              </div>
            );
          })}
        </div>
      </div>
    </section>
  );
}
