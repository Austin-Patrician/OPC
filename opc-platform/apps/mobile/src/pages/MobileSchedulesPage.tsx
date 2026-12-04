import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { CalendarClock, Pause, Play, Plus, RefreshCw, Trash2, X } from 'lucide-react';
import type { RouterSchedule, RouterScheduleRule } from '@opc/shared/domain';
import { useRemote } from '../app/RemoteContext';
import { hapticTap } from '../native/androidBridge';

const WEEKDAY_ITEMS: readonly { day: number; label: string }[] = [
  { day: 1, label: '周一' },
  { day: 2, label: '周二' },
  { day: 3, label: '周三' },
  { day: 4, label: '周四' },
  { day: 5, label: '周五' },
  { day: 6, label: '周六' },
  { day: 7, label: '周日' },
];

const WEEKDAY_SHORT: Record<number, string> = {
  1: '一',
  2: '二',
  3: '三',
  4: '四',
  5: '五',
  6: '六',
  7: '日',
};

function describeRule(rule: RouterScheduleRule): string {
  switch (rule.kind) {
    case 'once':
      return `单次 · ${new Date(rule.at).toLocaleString()}`;
    case 'daily':
      return `每天 ${rule.time}`;
    case 'weekdays':
      return `工作日 ${rule.time}`;
    case 'weekly':
      return `每周${rule.daysOfWeek.map((d) => WEEKDAY_SHORT[d] ?? d).join('、')} ${rule.time}`;
    case 'monthly':
      return `每月 ${rule.dayOfMonth} 日 ${rule.time}`;
  }
}

/**
 * Scheduled routines & recurring reports manager with native bottom-sheet creation
 * and weekly/daily/weekday/once cadence support.
 */
export function MobileSchedulesPage() {
  const { bridge, connection } = useRemote();
  const [schedules, setSchedules] = useState<RouterSchedule[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [createOpen, setCreateOpen] = useState(false);
  const [title, setTitle] = useState('');
  const [instruction, setInstruction] = useState('');
  const [kind, setKind] = useState<'daily' | 'weekdays' | 'weekly' | 'once'>('daily');
  const [daysOfWeek, setDaysOfWeek] = useState<number[]>([1, 3, 5]);
  const [time, setTime] = useState('09:00');
  const [onceAt, setOnceAt] = useState('');
  const [creating, setCreating] = useState(false);

  const [cancelTarget, setCancelTarget] = useState<RouterSchedule | null>(null);

  const createDialogRef = useRef<HTMLDialogElement | null>(null);
  const cancelDialogRef = useRef<HTMLDialogElement | null>(null);
  const createTitleId = useId();
  const cancelTitleId = useId();

  useEffect(() => {
    const dialog = createDialogRef.current;
    if (!dialog) return;
    if (createOpen) {
      if (!dialog.open) dialog.showModal();
    } else if (dialog.open) {
      dialog.close();
    }
  }, [createOpen]);

  useEffect(() => {
    const dialog = cancelDialogRef.current;
    if (!dialog) return;
    if (cancelTarget) {
      if (!dialog.open) dialog.showModal();
    } else if (dialog.open) {
      dialog.close();
    }
  }, [cancelTarget]);

  const loadSchedules = useCallback(async () => {
    if (connection.phase !== 'connected') return;
    setLoading(true);
    setError(null);
    try {
      const list = await bridge.call<RouterSchedule[]>('router.listSchedules');
      setSchedules(list);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, [bridge, connection.phase]);

  useEffect(() => {
    void loadSchedules();
    return bridge.on('router:scheduleChanged', () => {
      void loadSchedules();
    });
  }, [bridge, loadSchedules]);

  const handleTogglePause = async (item: RouterSchedule) => {
    void hapticTap('light');
    try {
      const nextStatus = item.status === 'active' ? 'paused' : 'active';
      await bridge.call('router.updateSchedule', { id: item.id, patch: { status: nextStatus } });
      await loadSchedules();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const confirmCancelSchedule = async () => {
    if (!cancelTarget) return;
    const targetId = cancelTarget.id;
    setCancelTarget(null);
    void hapticTap('medium');
    try {
      await bridge.call('router.cancelSchedule', { id: targetId });
      await loadSchedules();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const toggleWeekday = (day: number) => {
    void hapticTap('light');
    setDaysOfWeek((prev) => {
      if (prev.includes(day)) {
        return prev.length > 1 ? prev.filter((d) => d !== day) : prev;
      }
      return [...prev, day].sort((a, b) => a - b);
    });
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim() || !instruction.trim()) return;
    setCreating(true);
    setError(null);
    try {
      let rule: RouterScheduleRule;
      if (kind === 'once') {
        const at = new Date(onceAt).getTime();
        if (!Number.isFinite(at) || at <= Date.now()) {
          throw new Error('单次计划时间必须晚于当前时间');
        }
        rule = { kind: 'once', at };
      } else if (kind === 'weekly') {
        if (daysOfWeek.length === 0) {
          throw new Error('请至少选择一个星期执行日');
        }
        rule = { kind: 'weekly', time, daysOfWeek };
      } else {
        rule = { kind, time };
      }
      await bridge.call('router.createSchedule', {
        title: title.trim(),
        instruction: instruction.trim(),
        rule,
        timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
      });
      setTitle('');
      setInstruction('');
      setCreateOpen(false);
      void hapticTap('medium');
      await loadSchedules();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setCreating(false);
    }
  };

  return (
    <div className="mobile-scroll-pane min-h-0 flex-1 overflow-y-auto px-4 pt-3 pb-8">
      <div className="mx-auto w-full max-w-2xl space-y-4">
        {/* Content-first title & action bar */}
        <header className="flex items-center justify-between gap-3 px-0.5">
          <div className="min-w-0">
            <h1 className="text-lg font-semibold tracking-tight text-[var(--m-ink)]">定时计划</h1>
            <p className="mt-0.5 text-xs text-[var(--m-ink-tertiary)]">
              由桌面 Buddy 准点自动唤醒并向你汇报结果
            </p>
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            <button
              type="button"
              aria-label="刷新计划列表"
              onClick={() => {
                void hapticTap('light');
                void loadSchedules();
              }}
              className="mobile-touch-target inline-flex items-center justify-center rounded-full border border-[var(--m-border)] bg-[var(--m-surface)] px-2.5 text-[var(--m-ink-secondary)]"
            >
              <RefreshCw size={15} className={loading ? 'animate-spin' : ''} />
            </button>
            <button
              type="button"
              disabled={connection.phase !== 'connected'}
              onClick={() => {
                void hapticTap('light');
                setCreateOpen(true);
              }}
              className="buddy-send-button mobile-touch-target inline-flex items-center gap-1 rounded-full px-3.5 text-xs font-semibold disabled:opacity-40"
            >
              <Plus size={15} />
              新建计划
            </button>
          </div>
        </header>

        {error ? (
          <div className="rounded-2xl border border-red-500/30 bg-red-500/10 p-3 text-xs text-[var(--m-danger)]">
            {error}
          </div>
        ) : null}

        {schedules.length === 0 ? (
          <div className="rounded-2xl border border-[var(--m-border)] bg-[var(--m-surface)] px-5 py-8 text-center">
            <div className="mx-auto mb-3 flex size-11 items-center justify-center rounded-2xl bg-[var(--m-surface-muted)] text-[var(--m-accent)]">
              <CalendarClock size={20} />
            </div>
            <p className="text-sm font-medium text-[var(--m-ink)]">还没有定时计划</p>
            <p className="mt-1.5 text-xs leading-relaxed text-[var(--m-ink-tertiary)]">
              点击右上角「新建计划」，或直接在对话里说「每天早上 9 点帮我汇总行业早报」。
            </p>
          </div>
        ) : (
          <div className="space-y-3">
            {schedules.map((item) => (
              <article
                key={item.id}
                className="rounded-2xl border border-[var(--m-border)] bg-[var(--m-surface)] p-4 shadow-[var(--m-shadow-card)]"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <h2 className="text-sm font-semibold text-[var(--m-ink)]">{item.title}</h2>
                    <div className="mt-0.5 text-xs text-[var(--m-ink-tertiary)]">
                      {describeRule(item.rule)}
                    </div>
                  </div>
                  <span
                    className={`shrink-0 rounded-full px-2.5 py-0.5 text-[11px] font-medium ${
                      item.status === 'active'
                        ? 'bg-[var(--m-accent-soft)] text-[var(--m-accent-text)]'
                        : item.status === 'paused'
                          ? 'bg-amber-500/15 text-[var(--m-warning)]'
                          : 'bg-[var(--m-surface-muted)] text-[var(--m-ink-tertiary)]'
                    }`}
                  >
                    {item.status === 'active'
                      ? '运行中'
                      : item.status === 'paused'
                        ? '已暂停'
                        : item.status === 'completed'
                          ? '已完成'
                          : '已取消'}
                  </span>
                </div>

                <p className="mt-2.5 line-clamp-3 text-xs leading-relaxed text-[var(--m-ink-secondary)]">
                  {item.instruction}
                </p>

                {item.nextRunAt ? (
                  <div className="mt-2.5 text-[11px] text-[var(--m-ink-tertiary)]">
                    下次执行：{new Date(item.nextRunAt).toLocaleString()}
                  </div>
                ) : null}

                {item.status === 'active' || item.status === 'paused' ? (
                  <div className="mt-3 flex gap-2 border-t border-[var(--m-border)] pt-3">
                    <button
                      type="button"
                      onClick={() => void handleTogglePause(item)}
                      className="mobile-touch-target inline-flex flex-1 items-center justify-center gap-1.5 rounded-xl border border-[var(--m-border)] bg-[var(--m-bg)] text-xs font-medium text-[var(--m-ink)]"
                    >
                      {item.status === 'active' ? <Pause size={14} /> : <Play size={14} />}
                      {item.status === 'active' ? '暂停' : '恢复'}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        void hapticTap('light');
                        setCancelTarget(item);
                      }}
                      className="mobile-touch-target inline-flex items-center justify-center gap-1 rounded-xl border border-red-500/30 px-3.5 text-xs font-medium text-[var(--m-danger)]"
                    >
                      <Trash2 size={14} />
                      取消
                    </button>
                  </div>
                ) : null}
              </article>
            ))}
          </div>
        )}
      </div>

      {/* Bottom sheet: Create new schedule */}
      <dialog
        ref={createDialogRef}
        aria-labelledby={createTitleId}
        onClick={(e) => {
          const dialog = createDialogRef.current;
          if (!dialog) return;
          const rect = dialog.getBoundingClientRect();
          const inside =
            e.clientX >= rect.left &&
            e.clientX <= rect.right &&
            e.clientY >= rect.top &&
            e.clientY <= rect.bottom;
          if (!inside) setCreateOpen(false);
        }}
        onClose={() => {
          setCreateOpen(false);
          if (createDialogRef.current) createDialogRef.current.returnValue = '';
        }}
        className="m-sheet open:flex open:flex-col"
      >
        <div className="flex justify-center pt-2.5 pb-1">
          <span aria-hidden="true" className="h-1 w-9 rounded-full bg-[var(--m-border-strong)]" />
        </div>
        <div className="flex items-center justify-between border-b border-[var(--m-border)] px-4 py-2.5">
          <h2 id={createTitleId} className="text-base font-semibold text-[var(--m-ink)]">
            新建定时计划
          </h2>
          <button
            type="button"
            aria-label="关闭弹窗"
            onClick={() => setCreateOpen(false)}
            className="mobile-touch-target inline-flex items-center justify-center rounded-full px-2 text-[var(--m-ink-secondary)]"
          >
            <X size={18} />
          </button>
        </div>

        <form onSubmit={(e) => void handleCreate(e)} className="space-y-3.5 overflow-y-auto p-4">
          <label className="block space-y-1">
            <span className="text-xs font-medium text-[var(--m-ink-secondary)]">计划名称</span>
            <input
              required
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="例如：每日行业早报"
              className="mobile-touch-target w-full rounded-xl border border-[var(--m-border)] bg-[var(--m-bg)] px-3 text-sm text-[var(--m-ink)] outline-none focus:border-[var(--m-border-strong)]"
            />
          </label>

          <label className="block space-y-1">
            <span className="text-xs font-medium text-[var(--m-ink-secondary)]">
              到点让 Buddy 做什么
            </span>
            <textarea
              required
              rows={3}
              value={instruction}
              onChange={(e) => setInstruction(e.target.value)}
              placeholder="详细说明需要执行的任务与输出格式"
              className="w-full rounded-xl border border-[var(--m-border)] bg-[var(--m-bg)] p-3 text-sm text-[var(--m-ink)] outline-none focus:border-[var(--m-border-strong)]"
            />
          </label>

          <div className="space-y-2">
            <span className="text-xs font-medium text-[var(--m-ink-secondary)]">重复周期</span>
            <div className="grid grid-cols-4 gap-1.5 rounded-xl bg-[var(--m-surface-muted)] p-1">
              {(
                [
                  { id: 'daily', label: '每天' },
                  { id: 'weekdays', label: '工作日' },
                  { id: 'weekly', label: '每周' },
                  { id: 'once', label: '单次' },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => {
                    void hapticTap('light');
                    setKind(opt.id);
                  }}
                  className={`mobile-touch-target rounded-lg px-2 py-1.5 text-xs transition ${
                    kind === opt.id
                      ? 'bg-[var(--m-surface)] font-semibold text-[var(--m-ink)] shadow-xs'
                      : 'text-[var(--m-ink-secondary)]'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          {kind === 'weekly' ? (
            <div className="space-y-1.5">
              <span className="text-xs font-medium text-[var(--m-ink-secondary)]">选择执行星期</span>
              <div className="grid grid-cols-7 gap-1">
                {WEEKDAY_ITEMS.map((wd) => {
                  const selected = daysOfWeek.includes(wd.day);
                  return (
                    <button
                      key={wd.day}
                      type="button"
                      onClick={() => toggleWeekday(wd.day)}
                      className={`mobile-touch-target rounded-lg border text-xs font-medium transition ${
                        selected
                          ? 'border-[var(--m-accent)] bg-[var(--m-accent-soft)] text-[var(--m-accent-text)]'
                          : 'border-[var(--m-border)] bg-[var(--m-bg)] text-[var(--m-ink-secondary)]'
                      }`}
                    >
                      {wd.label.replace('周', '')}
                    </button>
                  );
                })}
              </div>
            </div>
          ) : null}

          {kind === 'once' ? (
            <label className="block space-y-1">
              <span className="text-xs font-medium text-[var(--m-ink-secondary)]">执行时间</span>
              <input
                required
                type="datetime-local"
                value={onceAt}
                onChange={(e) => setOnceAt(e.target.value)}
                className="mobile-touch-target w-full rounded-xl border border-[var(--m-border)] bg-[var(--m-bg)] px-3 text-sm text-[var(--m-ink)] outline-none focus:border-[var(--m-border-strong)]"
              />
            </label>
          ) : (
            <label className="block space-y-1">
              <span className="text-xs font-medium text-[var(--m-ink-secondary)]">
                触发时间（HH:mm）
              </span>
              <input
                required
                type="time"
                value={time}
                onChange={(e) => setTime(e.target.value)}
                className="mobile-touch-target w-full rounded-xl border border-[var(--m-border)] bg-[var(--m-bg)] px-3 text-sm text-[var(--m-ink)] outline-none focus:border-[var(--m-border-strong)]"
              />
            </label>
          )}

          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setCreateOpen(false)}
              className="mobile-touch-target rounded-xl border border-[var(--m-border)] px-4 text-xs font-medium text-[var(--m-ink-secondary)]"
            >
              取消
            </button>
            <button
              type="submit"
              disabled={creating}
              className="buddy-send-button mobile-touch-target rounded-xl px-5 text-xs font-semibold disabled:opacity-50"
            >
              {creating ? '保存中...' : '创建计划'}
            </button>
          </div>
        </form>
      </dialog>

      {/* Native <dialog> confirmation for cancelling a schedule */}
      <dialog
        ref={cancelDialogRef}
        aria-labelledby={cancelTitleId}
        onClick={(e) => {
          const dialog = cancelDialogRef.current;
          if (!dialog) return;
          const rect = dialog.getBoundingClientRect();
          const inside =
            e.clientX >= rect.left &&
            e.clientX <= rect.right &&
            e.clientY >= rect.top &&
            e.clientY <= rect.bottom;
          if (!inside) setCancelTarget(null);
        }}
        onClose={() => {
          setCancelTarget(null);
          if (cancelDialogRef.current) cancelDialogRef.current.returnValue = '';
        }}
        className="m-auto w-[min(92vw,380px)] rounded-2xl border border-[var(--m-border)] bg-[var(--m-surface)] p-5 text-[var(--m-ink)] shadow-[var(--m-shadow-popover)] backdrop:bg-black/45"
      >
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 id={cancelTitleId} className="text-base font-semibold">
              取消该定时计划？
            </h2>
            <p className="mt-1.5 text-xs leading-relaxed text-[var(--m-ink-secondary)]">
              确定取消「{cancelTarget?.title}」吗？取消后将不再自动执行。
            </p>
          </div>
          <button
            type="button"
            aria-label="关闭弹窗"
            onClick={() => setCancelTarget(null)}
            className="inline-flex size-8 shrink-0 items-center justify-center rounded-full text-[var(--m-ink-tertiary)]"
          >
            <X size={16} />
          </button>
        </div>
        <div className="mt-5 flex justify-end gap-2">
          <button
            type="button"
            onClick={() => setCancelTarget(null)}
            className="mobile-touch-target rounded-xl border border-[var(--m-border)] px-4 text-xs font-medium text-[var(--m-ink-secondary)]"
          >
            保留计划
          </button>
          <button
            type="button"
            onClick={() => void confirmCancelSchedule()}
            className="mobile-touch-target rounded-xl bg-[var(--m-danger)] px-4 text-xs font-semibold text-white"
          >
            确认取消
          </button>
        </div>
      </dialog>
    </div>
  );
}
