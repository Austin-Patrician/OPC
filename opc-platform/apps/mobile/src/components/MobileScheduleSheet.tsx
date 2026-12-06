import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { CalendarClock, Check, Globe, Loader2, Sparkles, X } from 'lucide-react';
import type {
  RouterSchedule,
  RouterScheduleDraft,
  RouterScheduleRule,
} from '@opc/shared/domain';
import {
  buildTimezoneList,
  computePreviewNextRun,
  datePartsInZone,
  defaultOnceDateAndTime,
  formatRelativeCountdown,
  formatScheduleDateTime,
  offsetDateInput,
  wallTimeToEpoch,
  type ScheduleTemplatePreset,
} from '@opc/shared/schedules';
import { useRemote } from '../app/RemoteContext';
import { hapticTap } from '../native/androidBridge';
import { useMobileI18n } from '../shared/mobileI18n';
import {
  MOBILE_SCHEDULE_QUICK_TEMPLATES,
  resolveScheduleTemplateCopy,
} from '../shared/mobileScheduleI18n';

export interface MobileScheduleSeedSource {
  title: string;
  instruction: string;
  rule: RouterScheduleRule;
  timezone: string;
}

interface FormState {
  title: string;
  instruction: string;
  kind: RouterScheduleRule['kind'];
  date: string;
  time: string;
  dayOfMonth: number;
  days: number[];
  timezone: string;
}

const RULE_KIND_ITEMS: readonly {
  id: RouterScheduleRule['kind'];
  labelZh: string;
  labelEn: string;
}[] = [
  { id: 'daily', labelZh: '每天', labelEn: 'Daily' },
  { id: 'weekdays', labelZh: '工作日', labelEn: 'Weekdays' },
  { id: 'weekly', labelZh: '每周', labelEn: 'Weekly' },
  { id: 'monthly', labelZh: '每月', labelEn: 'Monthly' },
  { id: 'once', labelZh: '单次', labelEn: 'Once' },
];

const WEEKDAY_ITEMS: readonly {
  day: number;
  labelZh: string;
  labelEn: string;
  ariaZh: string;
  ariaEn: string;
}[] = [
  { day: 1, labelZh: '一', labelEn: 'M', ariaZh: '周一', ariaEn: 'Monday' },
  { day: 2, labelZh: '二', labelEn: 'T', ariaZh: '周二', ariaEn: 'Tuesday' },
  { day: 3, labelZh: '三', labelEn: 'W', ariaZh: '周三', ariaEn: 'Wednesday' },
  { day: 4, labelZh: '四', labelEn: 'T', ariaZh: '周四', ariaEn: 'Thursday' },
  { day: 5, labelZh: '五', labelEn: 'F', ariaZh: '周五', ariaEn: 'Friday' },
  { day: 6, labelZh: '六', labelEn: 'S', ariaZh: '周六', ariaEn: 'Saturday' },
  { day: 7, labelZh: '日', labelEn: 'S', ariaZh: '周日', ariaEn: 'Sunday' },
];

const QUICK_TIMES = ['08:30', '09:00', '18:00', '21:00'] as const;

function resolveDeviceTimeZone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'Asia/Shanghai';
  } catch {
    return 'Asia/Shanghai';
  }
}

function buildInitialForm(
  editing: RouterSchedule | null,
  seed: ScheduleTemplatePreset | MobileScheduleSeedSource | null,
  isEn: boolean,
): FormState {
  const defaultZone = resolveDeviceTimeZone();
  if (editing) {
    const rule = editing.rule;
    const defaultOnce = defaultOnceDateAndTime(editing.timezone);
    const onceParts =
      rule.kind === 'once'
        ? datePartsInZone(rule.at, editing.timezone)
        : datePartsInZone(Date.now(), editing.timezone);
    return {
      title: editing.title,
      instruction: editing.instruction,
      kind: rule.kind,
      date:
        rule.kind === 'once'
          ? `${onceParts.year}-${String(onceParts.month).padStart(2, '0')}-${String(onceParts.day).padStart(2, '0')}`
          : defaultOnce.date,
      time:
        rule.kind === 'once'
          ? `${String(onceParts.hour).padStart(2, '0')}:${String(onceParts.minute).padStart(2, '0')}`
          : rule.time,
      dayOfMonth: rule.kind === 'monthly' ? rule.dayOfMonth : 1,
      days: rule.kind === 'weekly' ? rule.daysOfWeek : [1, 3, 5],
      timezone: editing.timezone,
    };
  }

  if (seed && 'rule' in seed) {
    const tz = seed.timezone || defaultZone;
    const defaultOnce = defaultOnceDateAndTime(tz);
    const rule = seed.rule;
    return {
      title: isEn ? `${seed.title} (Copy)` : `${seed.title}（副本）`,
      instruction: seed.instruction,
      kind: rule.kind,
      date: defaultOnce.date,
      time: rule.kind === 'once' ? defaultOnce.time : rule.time,
      dayOfMonth: rule.kind === 'monthly' ? rule.dayOfMonth : 1,
      days: rule.kind === 'weekly' ? rule.daysOfWeek : [1, 3, 5],
      timezone: tz,
    };
  }

  const defaultOnce = defaultOnceDateAndTime(defaultZone);
  const templateCopy = seed ? resolveScheduleTemplateCopy(seed, isEn) : null;
  return {
    title: templateCopy ? templateCopy.title : '',
    instruction: templateCopy ? templateCopy.instruction : '',
    kind: seed?.kind ?? 'daily',
    date: defaultOnce.date,
    time: seed?.time ?? (seed?.kind === 'once' ? defaultOnce.time : '09:00'),
    dayOfMonth: seed?.dayOfMonth ?? 1,
    days: seed?.days ?? [1, 3, 5],
    timezone: defaultZone,
  };
}

interface MobileScheduleSheetProps {
  open: boolean;
  editing: RouterSchedule | null;
  seed: ScheduleTemplatePreset | MobileScheduleSeedSource | null;
  saving: boolean;
  error: string | null;
  onClose: () => void;
  onSave: (draft: RouterScheduleDraft) => Promise<void>;
}

/** Mobile bottom sheet for creating, editing, and templating all 5 schedule cadence types. */
export function MobileScheduleSheet({
  open,
  editing,
  seed,
  saving,
  error,
  onClose,
  onSave,
}: MobileScheduleSheetProps) {
  const remote = useRemote();
  const assistantDisplayName = remote?.assistantDisplayName || 'Buddy';
  const { lang, isEn, t } = useMobileI18n();
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const titleId = useId();
  const [form, setForm] = useState<FormState>(() => buildInitialForm(editing, seed, isEn));

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open) {
      setForm(buildInitialForm(editing, seed, isEn));
      if (!dialog.open) dialog.showModal();
    } else if (dialog.open) {
      dialog.close();
    }
  }, [editing, isEn, open, seed]);

  const patchForm = (patch: Partial<FormState>) => {
    setForm((prev) => ({ ...prev, ...patch }));
  };

  const timezoneOptions = useMemo(
    () => buildTimezoneList([resolveDeviceTimeZone(), form.timezone]),
    [form.timezone],
  );

  const preview = useMemo(() => {
    try {
      if (form.kind === 'once' && (!form.date || !form.time)) {
        return { nextAt: null, pastOnce: true };
      }
      const rule: RouterScheduleRule =
        form.kind === 'once'
          ? { kind: 'once', at: wallTimeToEpoch(form.date, form.time, form.timezone) }
          : form.kind === 'weekly'
            ? { kind: 'weekly', time: form.time, daysOfWeek: form.days }
            : form.kind === 'monthly'
              ? { kind: 'monthly', time: form.time, dayOfMonth: form.dayOfMonth }
              : { kind: form.kind, time: form.time };
      const nextAt = computePreviewNextRun(rule, form.timezone);
      return {
        nextAt,
        pastOnce: form.kind === 'once' && nextAt === null,
      };
    } catch {
      return { nextAt: null, pastOnce: form.kind === 'once' };
    }
  }, [form]);

  const applyTemplate = (preset: ScheduleTemplatePreset) => {
    void hapticTap('light');
    const once = defaultOnceDateAndTime(form.timezone);
    const copy = resolveScheduleTemplateCopy(preset, isEn);
    patchForm({
      title: copy.title,
      instruction: copy.instruction,
      kind: preset.kind,
      date: once.date,
      time: preset.time ?? once.time,
      dayOfMonth: preset.dayOfMonth ?? 1,
      days: preset.days ?? [1, 3, 5],
    });
  };

  const toggleWeekday = (day: number) => {
    void hapticTap('light');
    setForm((prev) => {
      const nextDays = prev.days.includes(day)
        ? prev.days.length > 1
          ? prev.days.filter((d) => d !== day)
          : prev.days
        : [...prev.days, day].sort((a, b) => a - b);
      return { ...prev, days: nextDays };
    });
  };

  const canSubmit =
    !saving &&
    form.title.trim().length > 0 &&
    form.instruction.trim().length > 0 &&
    !(form.kind === 'weekly' && form.days.length === 0) &&
    preview.nextAt !== null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canSubmit) return;
    const rule: RouterScheduleRule =
      form.kind === 'once'
        ? { kind: 'once', at: wallTimeToEpoch(form.date, form.time, form.timezone) }
        : form.kind === 'weekly'
          ? { kind: 'weekly', time: form.time, daysOfWeek: form.days }
          : form.kind === 'monthly'
            ? { kind: 'monthly', time: form.time, dayOfMonth: form.dayOfMonth }
            : { kind: form.kind, time: form.time };
    await onSave({
      title: form.title.trim(),
      instruction: form.instruction.trim(),
      rule,
      timezone: form.timezone,
    });
  };

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={titleId}
      onClick={(e) => {
        const dialog = dialogRef.current;
        if (!dialog || saving) return;
        const rect = dialog.getBoundingClientRect();
        const inside =
          e.clientX >= rect.left &&
          e.clientX <= rect.right &&
          e.clientY >= rect.top &&
          e.clientY <= rect.bottom;
        if (!inside) onClose();
      }}
      onClose={() => {
        if (dialogRef.current) dialogRef.current.returnValue = '';
        onClose();
      }}
      className="m-sheet open:flex open:flex-col"
    >
      <div className="flex justify-center pt-2.5 pb-1">
        <span aria-hidden="true" className="h-1 w-9 rounded-full bg-[var(--m-border-strong)]" />
      </div>

      <div className="flex items-center justify-between border-b border-[var(--m-border)] px-4 py-2.5">
        <div className="flex items-center gap-2">
          <span className="inline-flex size-7 items-center justify-center rounded-lg bg-[var(--m-accent-soft)] text-[var(--m-accent-text)]">
            <CalendarClock size={15} />
          </span>
          <h2 id={titleId} className="text-base font-semibold text-[var(--m-ink)]">
            {editing ? t('编辑定时计划', 'Edit Schedule') : t('新建定时计划', 'New Schedule')}
          </h2>
        </div>
        <button
          type="button"
          aria-label={t('关闭弹窗', 'Close modal')}
          disabled={saving}
          onClick={onClose}
          className="mobile-touch-target inline-flex items-center justify-center rounded-full px-2 text-[var(--m-ink-secondary)]"
        >
          <X size={18} />
        </button>
      </div>

      <form onSubmit={(e) => void handleSubmit(e)} className="m-scroll space-y-4 overflow-y-auto p-4">
        {!editing ? (
          <div className="space-y-1.5">
            <div className="flex items-center gap-1.5 text-[11px] font-medium text-[var(--m-ink-tertiary)]">
              <Sparkles size={12} className="text-[var(--m-accent-text)]" />
              <span>{t('一键套用常用模板', 'One-tap templates')}</span>
            </div>
            <div className="grid grid-cols-3 gap-1.5">
              {MOBILE_SCHEDULE_QUICK_TEMPLATES.map((preset) => (
                <button
                  key={preset.id}
                  type="button"
                  onClick={() => applyTemplate(preset)}
                  className="min-w-0 truncate rounded-full border border-[var(--m-border)] bg-[var(--m-bg)] px-2 py-1.5 text-center text-[11.5px] font-medium text-[var(--m-ink-secondary)] transition active:scale-[0.97]"
                >
                  {isEn ? preset.pillEn : preset.pillZh}
                </button>
              ))}
            </div>
          </div>
        ) : null}

        <label className="block space-y-1">
          <span className="text-xs font-medium text-[var(--m-ink-secondary)]">
            {t('计划名称', 'Schedule Title')}
          </span>
          <input
            required
            type="text"
            value={form.title}
            onChange={(e) => patchForm({ title: e.target.value })}
            placeholder={t('例如：每日行业早报', 'e.g. Daily Industry Brief')}
            className="mobile-touch-target w-full rounded-xl border border-[var(--m-border)] bg-[var(--m-bg)] px-3 text-sm text-[var(--m-ink)] outline-none focus:border-[var(--m-border-strong)]"
          />
        </label>

        <label className="block space-y-1">
          <span className="text-xs font-medium text-[var(--m-ink-secondary)]">
            {t(`到点让 ${assistantDisplayName} 做什么`, `What should ${assistantDisplayName} do?`)}
          </span>
          <textarea
            required
            rows={3}
            value={form.instruction}
            onChange={(e) => patchForm({ instruction: e.target.value })}
            placeholder={t(
              '详细说明需要执行的任务与输出格式',
              'Describe the task to run and preferred output format',
            )}
            className="w-full rounded-xl border border-[var(--m-border)] bg-[var(--m-bg)] p-3 text-sm leading-relaxed text-[var(--m-ink)] outline-none focus:border-[var(--m-border-strong)]"
          />
        </label>

        {/* Cadence segmented selector supporting all 5 modes */}
        <div className="space-y-2">
          <span className="text-xs font-medium text-[var(--m-ink-secondary)]">
            {t('重复周期', 'Cadence')}
          </span>
          <div className="grid grid-cols-5 gap-1 rounded-xl bg-[var(--m-surface-muted)] p-1">
            {RULE_KIND_ITEMS.map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => {
                  void hapticTap('light');
                  patchForm({ kind: opt.id });
                }}
                className={`min-h-[38px] whitespace-nowrap rounded-lg px-1 text-[11.5px] transition ${
                  form.kind === opt.id
                    ? 'bg-[var(--m-surface)] font-semibold text-[var(--m-ink)] shadow-xs'
                    : 'text-[var(--m-ink-secondary)]'
                }`}
              >
                {isEn ? opt.labelEn : opt.labelZh}
              </button>
            ))}
          </div>
        </div>

        {form.kind === 'weekly' ? (
          <div className="space-y-1.5">
            <span className="text-xs font-medium text-[var(--m-ink-secondary)]">
              {t('选择每周执行日', 'Repeat on days')}
            </span>
            <div className="grid grid-cols-7 gap-1">
              {WEEKDAY_ITEMS.map((wd) => {
                const selected = form.days.includes(wd.day);
                return (
                  <button
                    key={wd.day}
                    type="button"
                    aria-label={isEn ? wd.ariaEn : wd.ariaZh}
                    onClick={() => toggleWeekday(wd.day)}
                    className={`mobile-touch-target rounded-lg border text-xs font-medium transition ${
                      selected
                        ? 'border-[var(--m-accent)] bg-[var(--m-accent-soft)] text-[var(--m-accent-text)]'
                        : 'border-[var(--m-border)] bg-[var(--m-bg)] text-[var(--m-ink-secondary)]'
                    }`}
                  >
                    {isEn ? wd.labelEn : wd.labelZh}
                  </button>
                );
              })}
            </div>
          </div>
        ) : null}

        {form.kind === 'monthly' ? (
          <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-medium text-[var(--m-ink-secondary)]">
                {t('每月执行日期', 'Day of month')}
              </span>
              <span className="font-mono text-xs font-semibold text-[var(--m-accent-text)]">
                {t(`每月 ${form.dayOfMonth} 日`, `Day ${form.dayOfMonth}`)}
              </span>
            </div>
            <select
              value={form.dayOfMonth}
              onChange={(e) => patchForm({ dayOfMonth: Number(e.target.value) })}
              className="mobile-touch-target w-full rounded-xl border border-[var(--m-border)] bg-[var(--m-bg)] px-3 text-sm text-[var(--m-ink)] outline-none focus:border-[var(--m-border-strong)]"
            >
              {Array.from({ length: 31 }, (_, idx) => idx + 1).map((day) => (
                <option key={day} value={day}>
                  {t(`每月第 ${day} 日`, `Day ${day} of month`)}
                </option>
              ))}
            </select>
            {form.dayOfMonth > 28 ? (
              <p className="text-[11px] text-[var(--m-ink-tertiary)]">
                {t(
                  `当月不足 ${form.dayOfMonth} 天时（如 2 月或小月），自动顺延至当月最后一天触发。`,
                  `In months with fewer than ${form.dayOfMonth} days, runs on the last day of the month.`,
                )}
              </p>
            ) : null}
          </div>
        ) : null}

        {form.kind === 'once' ? (
          <div className="space-y-2.5">
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-[var(--m-ink-secondary)]">
                {t('执行日期', 'Date')}
              </span>
              <div className="flex gap-1.5">
                {[
                  { offset: 0, labelZh: '今天', labelEn: 'Today' },
                  { offset: 1, labelZh: '明天', labelEn: 'Tomorrow' },
                  { offset: 2, labelZh: '后天', labelEn: 'In 2d' },
                ].map((q) => (
                  <button
                    key={q.offset}
                    type="button"
                    onClick={() => {
                      void hapticTap('light');
                      patchForm({ date: offsetDateInput(form.timezone, q.offset) });
                    }}
                    className="rounded-full border border-[var(--m-border)] bg-[var(--m-bg)] px-2.5 py-0.5 text-[11px] font-medium text-[var(--m-ink-secondary)]"
                  >
                    {isEn ? q.labelEn : q.labelZh}
                  </button>
                ))}
              </div>
            </div>
            <input
              required
              type="date"
              value={form.date}
              onChange={(e) => patchForm({ date: e.target.value })}
              className="mobile-touch-target w-full rounded-xl border border-[var(--m-border)] bg-[var(--m-bg)] px-3 text-sm text-[var(--m-ink)] outline-none focus:border-[var(--m-border-strong)]"
            />
          </div>
        ) : null}

        {/* Trigger time + Quick presets */}
        <div className="space-y-2">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-medium text-[var(--m-ink-secondary)]">
              {t('触发时间', 'Time')}
            </span>
            <div className="flex gap-1.5">
              {QUICK_TIMES.map((qt) => (
                <button
                  key={qt}
                  type="button"
                  onClick={() => {
                    void hapticTap('light');
                    patchForm({ time: qt });
                  }}
                  className={`rounded-full px-2 py-0.5 font-mono text-[11px] transition ${
                    form.time === qt
                      ? 'bg-[var(--m-accent-soft)] font-semibold text-[var(--m-accent-text)]'
                      : 'border border-[var(--m-border)] bg-[var(--m-bg)] text-[var(--m-ink-tertiary)]'
                  }`}
                >
                  {qt}
                </button>
              ))}
            </div>
          </div>
          <input
            required
            type="time"
            value={form.time}
            onChange={(e) => patchForm({ time: e.target.value })}
            className="mobile-touch-target w-full rounded-xl border border-[var(--m-border)] bg-[var(--m-bg)] px-3 text-sm font-mono text-[var(--m-ink)] outline-none focus:border-[var(--m-border-strong)]"
          />
        </div>

        {/* Timezone picker */}
        <label className="block space-y-1">
          <span className="inline-flex items-center gap-1.5 text-xs font-medium text-[var(--m-ink-secondary)]">
            <Globe size={12} />
            {t('时区', 'Timezone')}
          </span>
          <select
            value={form.timezone}
            onChange={(e) => patchForm({ timezone: e.target.value })}
            className="mobile-touch-target w-full rounded-xl border border-[var(--m-border)] bg-[var(--m-bg)] px-3 text-xs text-[var(--m-ink)] outline-none focus:border-[var(--m-border-strong)]"
          >
            {timezoneOptions.map((tz) => (
              <option key={tz.value} value={tz.value}>
                {tz.label}
              </option>
            ))}
          </select>
        </label>

        {/* Live next run preview */}
        {preview.nextAt !== null ? (
          <div className="flex items-center gap-2 rounded-xl border border-[var(--m-accent)]/25 bg-[var(--m-accent-soft)]/70 px-3 py-2.5 text-xs text-[var(--m-accent-text)]">
            <Check size={14} className="shrink-0" />
            <span>
              {isEn ? (
                <>
                  Next run: <strong>{formatScheduleDateTime(preview.nextAt, form.timezone, lang)}</strong> (
                  {formatRelativeCountdown(preview.nextAt, Date.now(), lang)})
                </>
              ) : (
                <>
                  下次将在{' '}
                  <strong>{formatScheduleDateTime(preview.nextAt, form.timezone, lang)}</strong> 触发（
                  {formatRelativeCountdown(preview.nextAt, Date.now(), lang)}）
                </>
              )}
            </span>
          </div>
        ) : preview.pastOnce ? (
          <div className="rounded-xl border border-amber-500/35 bg-amber-500/10 px-3 py-2 text-xs text-[var(--m-warning)]">
            {t(
              '单次计划时间必须晚于当前时间，请重新选择日期或时间。',
              'One-time schedules must be in the future. Pick a later date or time.',
            )}
          </div>
        ) : null}

        {error ? (
          <div className="rounded-xl border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-[var(--m-danger)]">
            {error}
          </div>
        ) : null}

        <div className="flex justify-end gap-2 pt-1">
          <button
            type="button"
            disabled={saving}
            onClick={onClose}
            className="mobile-touch-target rounded-xl border border-[var(--m-border)] px-4 text-xs font-medium text-[var(--m-ink-secondary)]"
          >
            {t('取消', 'Cancel')}
          </button>
          <button
            type="submit"
            disabled={!canSubmit}
            className="buddy-send-button mobile-touch-target inline-flex items-center gap-1.5 rounded-xl px-5 text-xs font-semibold disabled:opacity-45"
          >
            {saving ? <Loader2 size={14} className="animate-spin" /> : null}
            {saving
              ? t('保存中...', 'Saving...')
              : editing
                ? t('保存修改', 'Save Changes')
                : t('创建计划', 'Create Schedule')}
          </button>
        </div>
      </form>
    </dialog>
  );
}
