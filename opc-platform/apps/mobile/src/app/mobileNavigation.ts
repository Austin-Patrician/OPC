import {
  CalendarClock,
  LayoutGrid,
  Lightbulb,
  MessageCircle,
  Monitor,
  type LucideIcon,
} from 'lucide-react';
import type { NavigateFunction, NavigateOptions, To } from 'react-router-dom';
import {
  normalizeMobileTabOrder,
  type MobileTabId,
} from '../styles/mobileAppearance';

export interface MobileTabMeta {
  id: MobileTabId;
  path: string;
  label: string;
  labelEn: string;
  shortLabel: string;
  shortLabelEn: string;
  icon: LucideIcon;
}

export const MOBILE_TABS: Record<MobileTabId, MobileTabMeta> = {
  chat: {
    id: 'chat',
    path: '/chat',
    label: '主对话',
    labelEn: 'Main chat',
    shortLabel: '对话',
    shortLabelEn: 'Chats',
    icon: MessageCircle,
  },
  ideas: {
    id: 'ideas',
    path: '/ideas',
    label: '灵感',
    labelEn: 'Ideas',
    shortLabel: '灵感',
    shortLabelEn: 'Ideas',
    icon: Lightbulb,
  },
  schedules: {
    id: 'schedules',
    path: '/schedules',
    label: '定时计划',
    labelEn: 'Schedules',
    shortLabel: '计划',
    shortLabelEn: 'Schedules',
    icon: CalendarClock,
  },
  library: {
    id: 'library',
    path: '/library',
    label: '产出库',
    labelEn: 'Library',
    shortLabel: '产出库',
    shortLabelEn: 'Library',
    icon: LayoutGrid,
  },
  host: {
    id: 'host',
    path: '/host',
    label: '远程主机',
    labelEn: 'Host',
    shortLabel: '主机',
    shortLabelEn: 'Host',
    icon: Monitor,
  },
};

export function getOrderedTabs(order?: readonly MobileTabId[]): MobileTabMeta[] {
  return normalizeMobileTabOrder(order).map((id) => MOBILE_TABS[id]);
}

type ViewTransitionCapableDocument = Document & {
  startViewTransition?: (
    arg: (() => void) | { update: () => void; types?: string[] },
  ) => { finished?: Promise<void> };
};

/**
 * Navigates between stack screens using CSS View Transitions with directional types
 * (`forward` / `backward`), degrading cleanly when unsupported or reduced-motion is set.
 */
export function navigateWithTransition(
  navigate: NavigateFunction,
  to: To | number,
  direction: 'forward' | 'backward' = 'forward',
  options?: NavigateOptions,
): void {
  const perform = () => {
    if (typeof to === 'number') {
      navigate(to);
    } else {
      navigate(to, options);
    }
  };

  if (typeof document === 'undefined' || typeof window === 'undefined') {
    perform();
    return;
  }

  const reducedMotion = Boolean(
    window.matchMedia?.('(prefers-reduced-motion: reduce)').matches,
  );
  const doc = document as ViewTransitionCapableDocument;

  if (reducedMotion || typeof doc.startViewTransition !== 'function') {
    perform();
    return;
  }

  try {
    doc.startViewTransition({
      update: perform,
      types: [direction],
    });
  } catch {
    perform();
  }
}
