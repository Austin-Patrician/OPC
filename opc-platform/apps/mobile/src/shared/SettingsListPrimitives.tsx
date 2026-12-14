import { useEffect, useId, useRef, type ReactNode } from 'react';
import { Check, ChevronLeft, ChevronRight, ChevronsUpDown, Search, X } from 'lucide-react';
import { useDockVisible } from '../app/MobileShell';
import { hapticTap } from '../native/androidBridge';

interface SettingsPageScaffoldProps {
  title: string;
  onBack?: () => void;
  backLabel?: string;
  hideBack?: boolean;
  leftAction?: ReactNode;
  rightAction?: ReactNode;
  searchBar?: ReactNode;
  children: ReactNode;
}

/**
 * Meta Muse grouped-card settings scaffold:
 * soft gray canvas, floating circular `<` back button, centered title, and `rounded-[24px]` white cards.
 */
export function SettingsPageScaffold({
  title,
  onBack,
  backLabel = '返回',
  hideBack = false,
  leftAction,
  rightAction,
  searchBar,
  children,
}: SettingsPageScaffoldProps) {
  const dockVisible = useDockVisible();
  const showBack = Boolean(onBack) && !hideBack;

  return (
    <div className="flex min-h-0 flex-1 flex-col bg-[var(--m-settings-bg)] text-[var(--m-ink)]">
      <header className="mobile-safe-top shrink-0 bg-[var(--m-settings-bg)] px-3.5 pt-1 pb-2">
        <div className="mx-auto grid h-12 max-w-2xl grid-cols-[56px_1fr_56px] items-center">
          <div className="flex items-center justify-start">
            {leftAction ? (
              leftAction
            ) : showBack && onBack ? (
              <button
                type="button"
                aria-label={backLabel}
                onClick={() => {
                  void hapticTap('light');
                  onBack();
                }}
                className="m-float-btn inline-flex size-[44px] items-center justify-center rounded-full text-[var(--m-ink)] transition-transform active:scale-95"
              >
                <ChevronLeft size={21} strokeWidth={2.1} />
              </button>
            ) : null}
          </div>
          <h1 className="truncate text-center text-[17px] font-semibold tracking-tight text-[var(--m-ink)]">
            {title}
          </h1>
          <div className="flex items-center justify-end">{rightAction ?? null}</div>
        </div>
        {searchBar ? <div className="mx-auto mt-2 max-w-2xl px-0.5">{searchBar}</div> : null}
      </header>

      <div
        className={`mobile-scroll-pane m-scroll min-h-0 flex-1 overflow-y-auto ${
          dockVisible ? 'pb-8' : 'pb-12'
        }`}
      >
        <div className="mx-auto w-full max-w-2xl pb-2">{children}</div>
      </div>
    </div>
  );
}

interface SettingsSearchInputProps {
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
}

export function SettingsSearchInput({
  value,
  onChange,
  placeholder = '搜索',
}: SettingsSearchInputProps) {
  return (
    <div className="relative flex h-10 items-center rounded-full bg-[var(--m-surface)] px-4 shadow-[var(--m-shadow-card)]">
      <Search size={15} className="mr-2.5 shrink-0 text-[var(--m-ink-tertiary)]" aria-hidden="true" />
      <input
        type="search"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        aria-label={placeholder}
        className="w-full min-w-0 bg-transparent text-[14.5px] text-[var(--m-ink)] placeholder:text-[var(--m-ink-quaternary)] outline-none"
      />
      {value ? (
        <button
          type="button"
          aria-label="清空搜索"
          onClick={() => onChange('')}
          className="ml-1 inline-flex size-6 shrink-0 items-center justify-center rounded-full text-[var(--m-ink-tertiary)]"
        >
          <X size={14} />
        </button>
      ) : null}
    </div>
  );
}

export function SettingsSectionGroup({
  label,
  divided = true,
  children,
}: {
  label?: string;
  divided?: boolean;
  children: ReactNode;
}) {
  return (
    <section className={label ? 'mt-4 px-4' : 'mt-4 px-4'}>
      {label ? (
        <div className="px-1.5 pb-2 text-[13.5px] font-medium text-[var(--m-ink-tertiary)]">
          {label}
        </div>
      ) : null}
      <div className={`m-muse-card ${divided ? 'm-muse-card-divided' : ''}`}>{children}</div>
    </section>
  );
}

export function SettingsLinkRow({
  title,
  icon,
  value,
  subtitle,
  onClick,
}: {
  title: string;
  icon?: ReactNode;
  value?: string;
  subtitle?: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={() => {
        void hapticTap('light');
        onClick();
      }}
      className="mobile-touch-target flex min-h-[60px] w-full items-center justify-between gap-4 px-5 py-3.5 text-left transition-colors active:bg-[var(--m-surface-hover)]"
    >
      <div className="flex min-w-0 flex-1 items-center gap-3.5">
        {icon ? <span className="shrink-0 text-[var(--m-ink)]">{icon}</span> : null}
        <div className="min-w-0 flex-1">
          <div className="truncate whitespace-nowrap text-[16px] leading-snug font-medium text-[var(--m-ink)]">
            {title}
          </div>
          {subtitle ? (
            <div className="mt-0.5 truncate text-[12px] text-[var(--m-ink-tertiary)]">{subtitle}</div>
          ) : null}
        </div>
      </div>
      <div className="flex min-w-0 max-w-[42%] shrink items-center gap-1.5">
        {value ? (
          <span className="truncate text-[14px] text-[var(--m-ink-tertiary)]">{value}</span>
        ) : null}
        <ChevronRight size={17} className="shrink-0 text-[var(--m-ink-quaternary)]" aria-hidden="true" />
      </div>
    </button>
  );
}

export function SettingsSelectRow({
  title,
  value,
  subtitle,
  onClick,
}: {
  title: string;
  value: string;
  subtitle?: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={() => {
        void hapticTap('light');
        onClick();
      }}
      className="mobile-touch-target flex min-h-[58px] w-full items-center justify-between gap-3 px-5 py-3.5 text-left transition-colors active:bg-[var(--m-surface-hover)]"
    >
      <div className="min-w-0 flex-1">
        <div className="truncate whitespace-nowrap text-[16px] leading-snug font-medium text-[var(--m-ink)]">
          {title}
        </div>
        {subtitle ? (
          <div className="mt-0.5 truncate text-[12px] text-[var(--m-ink-tertiary)]">{subtitle}</div>
        ) : null}
      </div>
      <div className="flex min-w-0 max-w-[45%] shrink items-center gap-1.5 text-[var(--m-ink-tertiary)]">
        <span className="truncate text-[15px]">{value}</span>
        <ChevronsUpDown size={16} className="shrink-0" aria-hidden="true" />
      </div>
    </button>
  );
}

export function SettingsInfoRow({
  label,
  value,
  mono = false,
}: {
  label: string;
  value: string;
  mono?: boolean;
}) {
  return (
    <div className="flex min-h-[54px] items-center justify-between gap-4 px-5 py-3">
      <span className="shrink-0 text-[15px] font-medium text-[var(--m-ink)]">{label}</span>
      <span
        className={`min-w-0 truncate text-right text-[14px] text-[var(--m-ink-tertiary)] ${
          mono ? 'font-mono text-[12.5px]' : ''
        }`}
      >
        {value}
      </span>
    </div>
  );
}

export function SettingsToggleRow({
  title,
  description,
  checked,
  disabled = false,
  onToggle,
}: {
  title: string;
  description?: string;
  checked: boolean;
  disabled?: boolean;
  onToggle: () => void;
}) {
  return (
    <div
      className={`flex min-h-[58px] items-center justify-between gap-4 px-5 py-3.5 ${
        disabled ? 'opacity-50' : ''
      }`}
    >
      <div className="min-w-0 flex-1">
        <div className="text-[15.5px] leading-snug font-medium text-[var(--m-ink)]">{title}</div>
        {description ? (
          <p className="mt-0.5 text-[12px] leading-relaxed text-[var(--m-ink-tertiary)]">
            {description}
          </p>
        ) : null}
      </div>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        aria-label={title}
        disabled={disabled}
        onClick={() => {
          void hapticTap('light');
          onToggle();
        }}
        className="mobile-touch-target inline-flex shrink-0 items-center justify-end"
      >
        <span
          aria-hidden="true"
          className={`relative inline-flex h-[28px] w-[48px] items-center rounded-full transition-colors ${
            checked ? 'bg-[var(--m-ink)]' : 'bg-[var(--m-border-strong)]'
          }`}
        >
          <span
            className={`inline-block size-[22px] rounded-full bg-[var(--m-surface)] shadow-xs transition-transform ${
              checked ? 'translate-x-[23px]' : 'translate-x-[3px]'
            }`}
          />
        </span>
      </button>
    </div>
  );
}

export function SettingsRadioRow({
  title,
  description,
  selected,
  titleStyle,
  rightExtra,
  onSelect,
}: {
  title: string;
  description?: string;
  selected: boolean;
  titleStyle?: React.CSSProperties;
  rightExtra?: ReactNode;
  onSelect: () => void;
}) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={selected}
      onClick={() => {
        void hapticTap('light');
        onSelect();
      }}
      className="mobile-touch-target flex min-h-[56px] w-full items-center justify-between gap-3 px-5 py-3.5 text-left transition-colors active:bg-[var(--m-surface-hover)]"
    >
      <div className="min-w-0 flex-1">
        <div className="text-[15.5px] leading-snug font-medium text-[var(--m-ink)]" style={titleStyle}>
          {title}
        </div>
        {description ? (
          <p className="mt-0.5 text-[12px] leading-relaxed text-[var(--m-ink-tertiary)]">
            {description}
          </p>
        ) : null}
      </div>
      <div className="flex shrink-0 items-center gap-3">
        {rightExtra}
        <span
          aria-hidden="true"
          className={`inline-flex size-[22px] items-center justify-center rounded-full transition ${
            selected
              ? 'bg-[var(--m-ink)] text-[var(--m-bg)]'
              : 'border-[1.75px] border-[var(--m-border-strong)] bg-transparent'
          }`}
        >
          {selected ? <Check size={13} strokeWidth={3} /> : null}
        </span>
      </div>
    </button>
  );
}

export function SettingsActionRow({
  label,
  tone = 'default',
  disabled = false,
  onClick,
}: {
  label: string;
  tone?: 'default' | 'danger' | 'accent';
  disabled?: boolean;
  onClick: () => void;
}) {
  const toneCls =
    tone === 'danger'
      ? 'text-[var(--m-danger)] font-semibold'
      : tone === 'accent'
        ? 'text-[var(--m-action-link)] font-semibold'
        : 'text-[var(--m-ink)] font-medium';

  return (
    <div className="mt-4 px-4">
      <div className="m-muse-card">
        <button
          type="button"
          disabled={disabled}
          onClick={() => {
            void hapticTap('light');
            onClick();
          }}
          className={`mobile-touch-target flex min-h-[54px] w-full items-center justify-center px-5 text-[15.5px] transition-colors active:bg-[var(--m-surface-hover)] disabled:opacity-50 ${toneCls}`}
        >
          {label}
        </button>
      </div>
    </div>
  );
}

export function SettingsOptionSheet({
  open,
  title,
  options,
  value,
  onSelect,
  onClose,
}: {
  open: boolean;
  title: string;
  options: readonly { id: string; label: string; desc?: string }[];
  value: string;
  onSelect: (id: string) => void;
  onClose: () => void;
}) {
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const titleId = useId();

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open) {
      if (!dialog.open) dialog.showModal();
    } else if (dialog.open) {
      dialog.close();
    }
  }, [open]);

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={titleId}
      {...({ closedby: 'any' } as Record<string, string>)}
      onClose={() => {
        if (dialogRef.current) dialogRef.current.returnValue = '';
        onClose();
      }}
      className="m-sheet bg-[var(--m-settings-bg)]"
    >
      <div className="px-4 pt-4 pb-6">
        <div className="mb-3 flex items-center justify-between px-1">
          <h2 id={titleId} className="text-[16px] font-semibold text-[var(--m-ink)]">
            {title}
          </h2>
          <button
            type="button"
            aria-label="关闭选择"
            onClick={onClose}
            className="inline-flex size-8 items-center justify-center rounded-full bg-[var(--m-surface)] text-[var(--m-ink-secondary)] shadow-2xs"
          >
            <X size={16} />
          </button>
        </div>
        <div role="radiogroup" aria-label={title} className="m-muse-card m-muse-card-divided">
          {options.map((opt) => (
            <SettingsRadioRow
              key={opt.id}
              title={opt.label}
              description={opt.desc}
              selected={value === opt.id}
              onSelect={() => {
                onSelect(opt.id);
                onClose();
              }}
            />
          ))}
        </div>
      </div>
    </dialog>
  );
}
