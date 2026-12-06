import { CalendarClock, Repeat2 } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type {
  RouterScheduleOccurrence,
  RouterScheduleRule,
  RouterScheduleStatus,
} from '@opc/shared/domain';
import { occurrenceTriageMeta } from '@opc/shared/schedules';
import { cn } from '@/shared/lib/cn';
import { formatScheduleDateTime } from '../lib/scheduleTime';

export function DesktopStatusBadge({ status }: { status: RouterScheduleStatus }) {
  const { t } = useTranslation();

  const tone =
    status === 'active'
      ? {
          textCls: 'text-success',
          dotCls: 'bg-success',
          badgeCls: 'border-success/25 bg-success/10 text-success',
        }
      : status === 'paused'
        ? {
            textCls: 'text-warning',
            dotCls: 'bg-warning',
            badgeCls: 'border-warning/25 bg-warning/10 text-warning',
          }
        : {
            textCls: 'text-ink-tertiary',
            dotCls: 'bg-ink-quaternary',
            badgeCls: 'border-line bg-surface-muted text-ink-tertiary',
          };

  return (
    <span
      className={cn(
        'inline-flex shrink-0 items-center gap-1.5 rounded-full border px-2 py-0.5 text-3xs font-medium',
        tone.badgeCls,
      )}
    >
      <span aria-hidden="true" className={cn('size-1.5 rounded-full', tone.dotCls)} />
      {t(`schedules.status.${status}`)}
    </span>
  );
}

export function DesktopRuleIcon({
  kind,
  size = 13,
}: {
  kind: RouterScheduleRule['kind'];
  size?: number;
}) {
  const Icon = kind === 'once' ? CalendarClock : Repeat2;
  return <Icon size={size} strokeWidth={1.75} className="shrink-0" aria-hidden="true" />;
}

export function DesktopScheduleSwitch({
  checked,
  onChange,
  label,
}: {
  checked: boolean;
  onChange: () => void;
  label: string;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      onClick={(event) => {
        event.stopPropagation();
        onChange();
      }}
      onKeyDown={(event) => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.stopPropagation();
        }
      }}
      className={cn(
        'relative h-[22px] w-[38px] shrink-0 rounded-full transition-colors duration-200 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent',
        checked ? 'bg-accent' : 'bg-surface-active ring-1 ring-inset ring-line-strong',
      )}
    >
      <span
        aria-hidden="true"
        className={cn(
          'absolute top-[3px] left-[3px] size-4 rounded-full bg-white shadow-xs transition-transform duration-200',
          checked ? 'translate-x-[16px]' : 'translate-x-0',
        )}
      />
    </button>
  );
}

export function DesktopScheduleRunStrip({
  occurrences,
  timezone,
  locale,
  nowMs,
  count = 12,
  muted = false,
  fluid = false,
}: {
  occurrences: readonly RouterScheduleOccurrence[];
  timezone: string;
  locale: string;
  nowMs: number;
  count?: number;
  muted?: boolean;
  fluid?: boolean;
}) {
  const recent = occurrences.slice(0, count).reverse();
  const empty = Math.max(0, count - recent.length);
  const barCls = fluid ? 'flex-1 rounded-[3px]' : 'w-[4px] rounded-full';

  return (
    <div
      className={cn('flex items-end gap-[3px]', fluid ? 'h-8 w-full' : 'h-[16px]')}
      aria-hidden="true"
    >
      {Array.from({ length: empty }).map((_, i) => (
        <span key={`empty-${i}`} className={cn(barCls, 'h-[3px] bg-line-strong')} />
      ))}
      {recent.map((occ) => {
        const meta = occurrenceTriageMeta(occ.triage, locale);
        const colorCls =
          meta.tone === 'success'
            ? muted
              ? 'bg-ink-quaternary/45'
              : 'bg-success'
            : meta.tone === 'amber'
              ? muted
                ? 'bg-warning/45'
                : 'bg-warning'
              : 'bg-ink-quaternary/35';
        const heightCls = meta.tone === 'muted' ? 'h-[35%]' : 'h-full';
        return (
          <span
            key={occ.id}
            title={`${formatScheduleDateTime(occ.scheduledFor, timezone, locale, nowMs)} · ${meta.label}`}
            className={cn(barCls, heightCls, colorCls)}
          />
        );
      })}
    </div>
  );
}

export function formatDesktopRuleLabel(
  rule: RouterScheduleRule,
  timezone: string,
  locale: string,
  nowMs: number,
  t: (key: string, opts?: Record<string, unknown>) => string,
): string {
  if (rule.kind === 'once') {
    return t('schedules.ruleSummary.once', {
      time: formatScheduleDateTime(rule.at, timezone, locale, nowMs),
    });
  }
  if (rule.kind === 'weekly') {
    const days = rule.daysOfWeek
      .map((day) => t(`schedules.weekdaysShort.${day}`))
      .join(locale.startsWith('zh') ? '、' : ', ');
    return t('schedules.ruleSummary.weekly', { days, time: rule.time });
  }
  if (rule.kind === 'monthly') {
    return t('schedules.ruleSummary.monthly', { day: rule.dayOfMonth, time: rule.time });
  }
  if (rule.kind === 'weekdays') {
    return t('schedules.ruleSummary.weekdays', { time: rule.time });
  }
  return t('schedules.ruleSummary.daily', { time: rule.time });
}
