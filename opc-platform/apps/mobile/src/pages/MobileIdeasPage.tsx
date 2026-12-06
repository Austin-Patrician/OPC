import { useEffect, useId, useMemo, useRef, useState } from 'react';
import {
  CalendarCheck,
  Check,
  ClipboardList,
  Copy,
  Download,
  FolderKanban,
  Heart,
  LayoutDashboard,
  Link2,
  MoreHorizontal,
  Newspaper,
  Plane,
  Scissors,
  Search,
  ShoppingBag,
  Sparkles,
  SquarePen,
  Tag,
  Wand2,
  Wifi,
} from 'lucide-react';
import { useLocation, useNavigate } from 'react-router-dom';
import { useDockVisible, useOpenDrawer } from '../app/MobileShell';
import { useRemote } from '../app/RemoteContext';
import { BuddyHeaderStage } from '../components/BuddyHeaderStage';
import { hapticTap } from '../native/androidBridge';
import { shareOrCopyItem } from '../shared/mobileFileActions';
import { useMobileI18n } from '../shared/mobileI18n';
import {
  MOBILE_IDEAS,
  MOBILE_IDEA_SECTIONS,
  type IdeaIconName,
  type MobileIdeaItem,
} from '../shared/mobileIdeasCatalog';
import type { MobileAvatarSize } from '../styles/mobileAppearance';

const HEADER_TOP_PAD: Record<MobileAvatarSize, string> = {
  sm: 'pt-[calc(env(safe-area-inset-top,0px)+6.25rem)]',
  md: 'pt-[calc(env(safe-area-inset-top,0px)+6.75rem)]',
  lg: 'pt-[calc(env(safe-area-inset-top,0px)+7.5rem)]',
  xl: 'pt-[calc(env(safe-area-inset-top,0px)+8rem)]',
};

function renderIdeaBadge(iconName: IdeaIconName, tintBg: string, tintColor: string) {
  const Icon =
    iconName === 'wand'
      ? Wand2
      : iconName === 'download'
        ? Download
        : iconName === 'scissors'
          ? Scissors
          : iconName === 'wifi'
            ? Wifi
            : iconName === 'newspaper'
              ? Newspaper
              : iconName === 'tag'
                ? Tag
                : iconName === 'shopping'
                  ? ShoppingBag
                  : iconName === 'plane'
                    ? Plane
                    : iconName === 'layout'
                      ? LayoutDashboard
                      : iconName === 'link'
                        ? Link2
                        : iconName === 'search'
                          ? Search
                          : iconName === 'folder'
                            ? FolderKanban
                            : iconName === 'calendar'
                              ? CalendarCheck
                              : iconName === 'heart'
                                ? Heart
                                : Sparkles;

  return (
    <span
      aria-hidden="true"
      style={{ backgroundColor: tintBg, color: tintColor }}
      className="mt-0.5 inline-flex size-12 shrink-0 items-center justify-center rounded-[16px]"
    >
      <Icon size={22} strokeWidth={1.9} />
    </span>
  );
}

/**
 * Meta Muse categorized Ideas feed (`#/ideas`):
 * Floating Buddy medallion header + categorized lifestyle & productivity workflows
 * (`财务与账单 / Finance`, `消费与购物 / Shopping`, `效率与办公 / Productivity`, `日常与成长 / Daily Life`).
 */
export function MobileIdeasPage() {
  const navigate = useNavigate();
  const location = useLocation();
  const { prefs } = useRemote();
  const dockVisible = useDockVisible();
  const openDrawer = useOpenDrawer();
  const { isEn, t } = useMobileI18n();

  const ideaParam = useMemo(() => {
    const params = new URLSearchParams(location.search);
    return params.get('idea');
  }, [location.search]);

  const [selectedIdea, setSelectedIdea] = useState<MobileIdeaItem | null>(() =>
    ideaParam ? MOBILE_IDEAS.find((item) => item.id === ideaParam) ?? null : null,
  );
  const [menuOpen, setMenuOpen] = useState(false);
  const [toast, setToast] = useState<string | null>(null);

  const sheetRef = useRef<HTMLDialogElement | null>(null);
  const sheetTitleId = useId();
  const toastTimerRef = useRef<number | null>(null);

  useEffect(() => {
    if (!ideaParam) return;
    const match = MOBILE_IDEAS.find((item) => item.id === ideaParam);
    if (match) setSelectedIdea(match);
  }, [ideaParam]);

  useEffect(() => {
    const dialog = sheetRef.current;
    if (!dialog) return;
    if (selectedIdea) {
      setMenuOpen(false);
      if (!dialog.open) dialog.showModal();
    } else if (dialog.open) {
      dialog.close();
      dialog.returnValue = '';
    }
  }, [selectedIdea]);

  useEffect(() => {
    return () => {
      if (toastTimerRef.current !== null && typeof window !== 'undefined') {
        window.clearTimeout(toastTimerRef.current);
      }
    };
  }, []);

  const showToast = (message: string) => {
    setToast(message);
    if (toastTimerRef.current !== null && typeof window !== 'undefined') {
      window.clearTimeout(toastTimerRef.current);
    }
    if (typeof window !== 'undefined') {
      toastTimerRef.current = window.setTimeout(() => {
        toastTimerRef.current = null;
        setToast(null);
      }, 1800);
    }
  };

  const closeSheet = () => {
    setMenuOpen(false);
    setSelectedIdea(null);
    if (ideaParam) {
      navigate('/ideas', { replace: true });
    }
  };

  const launchIdea = (item: MobileIdeaItem, autoSend: boolean) => {
    const prompt = isEn ? item.promptEn : item.promptZh;
    void hapticTap(autoSend ? 'medium' : 'light');
    setMenuOpen(false);
    setSelectedIdea(null);
    navigate('/chat', {
      state: { prefillPrompt: prompt, autoSend },
    });
  };

  const copyIdeaPrompt = async (item: MobileIdeaItem) => {
    setMenuOpen(false);
    const prompt = isEn ? item.promptEn : item.promptZh;
    const res = await shareOrCopyItem({
      title: isEn ? item.titleEn : item.titleZh,
      text: prompt,
    });
    if (res === 'copied') showToast(t('已复制提示词', 'Prompt copied'));
    else if (res === 'failed') showToast(t('复制失败', 'Unable to copy'));
  };

  const topPadClass = prefs.buddyVisible
    ? (HEADER_TOP_PAD[prefs.avatarSize] ?? HEADER_TOP_PAD.lg)
    : 'pt-[calc(env(safe-area-inset-top,0px)+4.5rem)]';

  return (
    <div className="relative flex min-h-0 flex-1 flex-col bg-[var(--m-bg)] text-[var(--m-ink)]">
      {/* Floating Meta Muse Header fading smoothly over scrolling Ideas feed */}
      <BuddyHeaderStage
        mode="buddy"
        floating
        drawerOpen={false}
        onOpenDrawer={openDrawer}
        rightSlot={null}
      />

      <div
        className={`mobile-scroll-pane m-scroll min-h-0 flex-1 overflow-y-auto px-5 ${topPadClass} ${
          dockVisible ? 'pb-24' : 'pb-12'
        }`}
      >
        <div className="mx-auto w-full max-w-2xl">
          {MOBILE_IDEA_SECTIONS.map((section, idx) => (
            <section key={section.id} className={idx === 0 ? '' : 'mt-5'}>
              <h2
                className={
                  idx === 0
                    ? 'pb-2 text-[28px] leading-tight font-bold tracking-[-0.025em] text-[var(--m-ink)]'
                    : 'pt-2 pb-1 text-[23px] leading-tight font-bold tracking-[-0.02em] text-[var(--m-ink)]'
                }
              >
                {isEn ? section.titleEn : section.titleZh}
              </h2>

              <div className="divide-y divide-[var(--m-border)]">
                {section.items.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      void hapticTap('light');
                      setSelectedIdea(item);
                    }}
                    className="flex w-full items-start gap-4 py-5 text-left transition active:bg-[var(--m-surface-hover)]/45"
                  >
                    {renderIdeaBadge(item.iconName, item.tintBg, item.tintColor)}
                    <div className="min-w-0 flex-1">
                      <h3 className="text-[17px] leading-[1.35] font-semibold tracking-[-0.01em] text-[var(--m-ink)]">
                        {isEn ? item.titleEn : item.titleZh}
                      </h3>
                      <p className="mt-1.5 text-[14.5px] leading-[1.45] text-[var(--m-ink-tertiary)]">
                        {isEn ? item.descEn : item.descZh}
                      </p>
                    </div>
                  </button>
                ))}
              </div>
            </section>
          ))}
        </div>
      </div>

      {/* Idea Detail Bottom Sheet */}
      <dialog
        ref={sheetRef}
        aria-labelledby={sheetTitleId}
        {...({ closedby: 'any' } as Record<string, string>)}
        onCancel={(e) => {
          if (menuOpen) {
            e.preventDefault();
            setMenuOpen(false);
          }
        }}
        onClick={(e) => {
          const dialog = sheetRef.current;
          if (!dialog) return;
          const rect = dialog.getBoundingClientRect();
          const inside =
            e.clientX >= rect.left &&
            e.clientX <= rect.right &&
            e.clientY >= rect.top &&
            e.clientY <= rect.bottom;
          if (!inside) closeSheet();
        }}
        onClose={() => {
          if (sheetRef.current) sheetRef.current.returnValue = '';
          closeSheet();
        }}
        className="m-sheet max-h-[86dvh] bg-[var(--m-surface)]"
      >
        {selectedIdea ? (
          <div className="relative flex flex-col px-6 pt-3 pb-6">
            <div
              aria-hidden="true"
              className="mx-auto mb-5 h-1 w-10 rounded-full bg-[var(--m-border-strong)]"
            />

            <h2
              id={sheetTitleId}
              className="text-[22px] leading-[1.28] font-bold tracking-[-0.02em] text-[var(--m-ink)]"
            >
              {isEn ? selectedIdea.titleEn : selectedIdea.titleZh}
            </h2>
            <p className="mt-2.5 text-[15.5px] leading-[1.5] text-[var(--m-ink-tertiary)]">
              {isEn ? selectedIdea.descEn : selectedIdea.descZh}
            </p>

            <div className="my-5 h-px bg-[var(--m-border)]" />

            <div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-[17px] font-semibold text-[var(--m-ink)]">
                  {t('包含内容', "What's included")}
                </span>
                <ClipboardList
                  size={19}
                  strokeWidth={1.85}
                  className="shrink-0 text-[var(--m-ink-tertiary)]"
                />
              </div>

              <div className="mt-4 space-y-4">
                {selectedIdea.includes.map((inc) => (
                  <div key={inc.labelEn} className="flex items-start justify-between gap-3.5">
                    <div className="min-w-0 flex-1">
                      <div className="text-[15.5px] font-medium text-[var(--m-ink)]">
                        {isEn ? inc.labelEn : inc.labelZh}
                      </div>
                      <div className="mt-0.5 text-[14px] leading-[1.42] text-[var(--m-ink-tertiary)]">
                        {isEn ? inc.detailEn : inc.detailZh}
                      </div>
                    </div>
                    <span
                      aria-hidden="true"
                      className="mt-0.5 inline-flex size-6 shrink-0 items-center justify-center rounded-full bg-[var(--m-action-link)] text-white"
                    >
                      <Check size={14} strokeWidth={2.75} />
                    </span>
                  </div>
                ))}
              </div>
            </div>

            <div className="relative mt-7 flex items-center gap-3">
              <button
                type="button"
                aria-label={t('更多操作', 'More options')}
                aria-expanded={menuOpen}
                onClick={() => {
                  void hapticTap('light');
                  setMenuOpen((v) => !v);
                }}
                className="inline-flex size-[50px] shrink-0 items-center justify-center rounded-full bg-[var(--m-surface-muted)] text-[var(--m-ink)] transition active:scale-95"
              >
                <MoreHorizontal size={20} strokeWidth={2} />
              </button>

              <button
                type="button"
                onClick={() => launchIdea(selectedIdea, true)}
                className="inline-flex h-[50px] min-w-0 flex-1 items-center justify-center gap-2 rounded-full bg-[var(--m-action-link)] px-5 text-[16px] font-semibold text-white shadow-sm transition active:scale-[0.98]"
              >
                <Wand2 size={18} strokeWidth={2.1} />
                <span>{t('马上开始', "Let's do it")}</span>
              </button>

              {menuOpen ? (
                <>
                  <div
                    aria-hidden="true"
                    onClick={() => setMenuOpen(false)}
                    className="fixed inset-0 z-30"
                  />
                  <div
                    role="menu"
                    aria-label={t('灵感操作菜单', 'Idea actions')}
                    className="absolute bottom-14 left-0 z-40 w-[224px] rounded-[24px] border border-[var(--m-border)] bg-[var(--m-surface)] p-2 shadow-[var(--m-shadow-popover)]"
                  >
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => launchIdea(selectedIdea, false)}
                      className="flex h-11 w-full items-center gap-3 rounded-2xl px-3 text-left text-[15px] font-medium text-[var(--m-ink)] transition active:bg-[var(--m-surface-hover)]"
                    >
                      <SquarePen size={17} strokeWidth={1.85} className="text-[var(--m-ink-secondary)]" />
                      <span>{t('在输入框编辑后发送', 'Edit before sending')}</span>
                    </button>
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => void copyIdeaPrompt(selectedIdea)}
                      className="flex h-11 w-full items-center gap-3 rounded-2xl px-3 text-left text-[15px] font-medium text-[var(--m-ink)] transition active:bg-[var(--m-surface-hover)]"
                    >
                      <Copy size={17} strokeWidth={1.85} className="text-[var(--m-ink-secondary)]" />
                      <span>{t('复制提示词', 'Copy prompt')}</span>
                    </button>
                  </div>
                </>
              ) : null}
            </div>
          </div>
        ) : null}
      </dialog>

      {toast ? (
        <div
          role="status"
          className="pointer-events-none fixed bottom-24 left-1/2 z-50 -translate-x-1/2 whitespace-nowrap rounded-full bg-[var(--m-ink)] px-4 py-2 text-xs font-medium text-[var(--m-bg)] shadow-[var(--m-shadow-popover)]"
        >
          {toast}
        </div>
      ) : null}
    </div>
  );
}
