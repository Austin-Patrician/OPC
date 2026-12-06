import { CalendarClock, Repeat2 } from 'lucide-react';
import type {
  RouterScheduleOccurrence,
  RouterScheduleRule,
  RouterScheduleStatus,
} from '@opc/shared/domain';
import {
  formatScheduleDateTime,
  occurrenceTriageMeta,
} from '@opc/shared/schedules';
import { useMobileI18n } from '../shared/mobileI18n';

export function ScheduleStatusBadge({ status }: { status: RouterScheduleStatus }) {
  const { t } = useMobileI18n();
  const tone =
    status === 'active'
      ? {
          label: t('运行中', 'Active'),
          textCls: 'text-[var(--m-sched-evergreen)]',
          dotCls: 'bg-[var(--m-sched-evergreen)]',
          haloCls: 'ring-[var(--m-sched-evergreen)]/15',
        }
      : status === 'paused'
        ? {
            label: t('已暂停', 'Paused'),
            textCls: 'text-[var(--m-sched-amber)]',
            dotCls: 'bg-[var(--m-sched-amber)]',
            haloCls: 'ring-[var(--m-sched-amber)]/15',
          }
        : {
            label: status === 'completed' ? t('已完成', 'Completed') : t('已取消', 'Cancelled'),
            textCls: 'text-[var(--m-sched-ink-3)]',
            dotCls: 'bg-[var(--m-sched-ink-3)]/70',
            haloCls: 'ring-transparent',
          };

  return (
    <span
      className={`inline-flex shrink-0 items-center gap-1.5 text-[12px] font-medium ${tone.textCls}`}
    >
      <span
        aria-hidden="true"
        className={`size-1.5 rounded-full ring-[3px] ${tone.dotCls} ${tone.haloCls}`}
      />
      {tone.label}
    </span>
  );
}

export function ScheduleRuleIcon({
  kind,
  size = 13,
}: {
  kind: RouterScheduleRule['kind'];
  size?: number;
}) {
  const Icon = kind === 'once' ? CalendarClock : Repeat2;
  return <Icon size={size} strokeWidth={1.75} className="shrink-0" aria-hidden="true" />;
}

export function ScheduleSwitch({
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
      onClick={(e) => {
        e.stopPropagation();
        onChange();
      }}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.stopPropagation();
        }
      }}
      className={`relative h-[26px] w-[44px] shrink-0 rounded-full transition-colors duration-300 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--m-sched-ink)] ${
        checked ? 'bg-[var(--m-sched-evergreen)]' : 'bg-[var(--m-sched-paper-deep)]'
      }`}
    >
      <span
        aria-hidden="true"
        className={`absolute top-[3px] left-[3px] size-5 rounded-full bg-white shadow-[0_1px_3px_rgb(0_0_0/0.18)] transition-transform duration-300 ease-[cubic-bezier(0.3,1.4,0.5,1)] ${
          checked ? 'translate-x-[18px]' : 'translate-x-0'
        }`}
      />
    </button>
  );
}

export function ScheduleRunStrip({
  occurrences,
  timezone,
  nowMs,
  count = 12,
  muted = false,
  fluid = false,
}: {
  occurrences: readonly RouterScheduleOccurrence[];
  timezone: string;
  nowMs: number;
  count?: number;
  muted?: boolean;
  fluid?: boolean;
}) {
  const { lang } = useMobileI18n();
  const recent = occurrences.slice(0, count).reverse();
  const empty = Math.max(0, count - recent.length);
  const barCls = fluid ? 'flex-1 rounded-[3px]' : 'w-[4px] rounded-full';

  return (
    <div
      className={`flex items-end gap-[3px] ${fluid ? 'h-9 w-full' : 'h-[18px]'}`}
      aria-hidden="true"
    >
      {Array.from({ length: empty }).map((_, i) => (
        <span key={`empty-${i}`} className={`${barCls} h-[3px] bg-[var(--m-sched-ink)]/10`} />
      ))}
      {recent.map((occ) => {
        const meta = occurrenceTriageMeta(occ.triage, lang);
        const colorCls =
          meta.tone === 'success'
            ? muted
              ? 'bg-[var(--m-sched-ink)]/25'
              : 'bg-[var(--m-sched-evergreen)]/85'
            : meta.tone === 'amber'
              ? muted
                ? 'bg-[var(--m-sched-amber)]/45'
                : 'bg-[var(--m-sched-amber)]'
              : 'bg-[var(--m-sched-ink)]/15';
        const heightCls = meta.tone === 'muted' ? 'h-[35%]' : 'h-full';
        return (
          <span
            key={occ.id}
            title={`${formatScheduleDateTime(occ.scheduledFor, timezone, lang, nowMs)} · ${meta.label}`}
            className={`${barCls} ${heightCls} ${colorCls}`}
          />
        );
      })}
    </div>
  );
}
