import type { BuddyActionKind } from '@opc/shared/buddyActions';
import type { BuddyBubble } from './buddyLogic';

interface BuddyStatusBubbleProps {
  bubble: BuddyBubble;
  actionKind: BuddyActionKind;
  alignRightEdge?: boolean;
  withOverlayHitTest?: boolean;
  onActionClick?: (route: string) => void;
}

/**
 * Shared floating status & micro-reaction bubble rendered above desktop Buddy
 * in both the main window and the standalone overlay window.
 */
export function BuddyStatusBubble({
  bubble,
  actionKind,
  alignRightEdge = false,
  withOverlayHitTest = false,
  onActionClick,
}: BuddyStatusBubbleProps) {
  const alignClass = alignRightEdge ? 'right-1' : 'left-1/2 -translate-x-1/2';
  const liveClass = bubble.persistent ? 'buddy-companion-bubble-live' : '';
  const body = (
    <span className="flex flex-col items-center gap-0.5">
      <span className="inline-flex items-center gap-1.5">
        {bubble.persistent ? (
          <span
            className={`buddy-live-dot buddy-live-dot-${actionKind}`}
            aria-hidden="true"
          />
        ) : null}
        <span>{bubble.text}</span>
      </span>
      {bubble.detail ? (
        <span className="buddy-bubble-detail max-w-[196px] truncate">
          {bubble.detail}
        </span>
      ) : null}
    </span>
  );

  if (bubble.actionRoute && onActionClick) {
    return (
      <button
        type="button"
        {...(withOverlayHitTest ? { 'data-buddy-hit': 'true' } : {})}
        data-buddy-control="true"
        onClick={() => onActionClick(bubble.actionRoute!)}
        className={[
          'buddy-companion-bubble buddy-companion-bubble-action pointer-events-auto',
          liveClass,
          alignClass,
        ]
          .filter(Boolean)
          .join(' ')}
      >
        {body}
      </button>
    );
  }

  return (
    <div
      role="status"
      className={[
        'buddy-companion-bubble pointer-events-none',
        liveClass,
        alignClass,
      ]
        .filter(Boolean)
        .join(' ')}
    >
      {body}
    </div>
  );
}
