import { Languages } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { TRANSLATE_MAX_CHARS } from '@opc/shared/domain';
import { cn } from '@/shared/lib/cn';

interface SelectionTranslateTriggerProps {
  position: { left: number; top: number };
  charCount: number;
  overLimit: boolean;
  onOpen: () => void;
}

/**
 * Compact Chrome-extension-style floating button anchored near the tail of a
 * text selection inside readable Markdown/message content.
 */
export function SelectionTranslateTrigger({
  position,
  charCount,
  overLimit,
  onOpen,
}: SelectionTranslateTriggerProps) {
  const { t } = useTranslation();
  const label = overLimit
    ? t('translation.triggerOverLimit', { count: charCount, limit: TRANSLATE_MAX_CHARS })
    : t('translation.trigger');

  return (
    <button
      type="button"
      data-translate-ui="true"
      data-testid="selection-translate-trigger"
      aria-label={label}
      title={label}
      style={{ position: 'fixed', left: position.left, top: position.top }}
      onMouseDown={(event) => {
        event.preventDefault();
        event.stopPropagation();
      }}
      onClick={(event) => {
        event.stopPropagation();
        onOpen();
      }}
      className={cn(
        'fixed z-[115] inline-flex size-8 items-center justify-center rounded-full border border-line bg-surface text-ink-secondary shadow-popover transition-[transform,border-color,color,background-color] hover:scale-105 hover:border-accent/45 hover:bg-surface-hover hover:text-accent focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent select-none',
        overLimit && 'border-warning/50 text-warning hover:border-warning hover:text-warning',
      )}
    >
      <Languages className="size-4" aria-hidden="true" />
      {overLimit ? (
        <span
          aria-hidden="true"
          className="absolute -top-0.5 -right-0.5 size-2.5 rounded-full border border-surface bg-warning"
        />
      ) : null}
    </button>
  );
}
