import { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowLeft, ArrowRight, Check, CornerDownLeft, X } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router-dom';
import { cn } from '@/shared/lib/cn';
import { BuddyMark } from '@/shared/ui/BuddyMark';
import { useOnboarding, useOnboardingOpen } from '../model/onboardingStore';
import { useOnboardingData } from '../model/useOnboardingData';
import { AuroraBackdrop, Kbd } from './onboardingUi';
import { StepDone, type DoneTarget } from './StepDone';
import { StepGeneral } from './StepGeneral';
import { StepMcp } from './StepMcp';
import { StepModel } from './StepModel';
import { StepProfile } from './StepProfile';
import { StepSearch } from './StepSearch';
import { WelcomeHero } from './WelcomeHero';

const VIEWS = ['profile', 'model', 'search', 'mcp', 'general', 'done'] as const;
type ViewId = (typeof VIEWS)[number];

const ROUTES: Record<DoneTarget, string> = { chat: '/chat', settings: '/settings?page=llm' };

const reducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

/** Mount point: renders nothing at all once the guide is done. */
export function OnboardingGuide() {
  const open = useOnboardingOpen();
  if (!open) return null;
  return <OnboardingDialog />;
}

/**
 * First-run personal assistant guide:
 * 1. Profile & reply tone → 2. AI Model → 3. Web search → 4. Lifestyle MCPs → 5. Appearance & Buddy → 6. Ready.
 */
function OnboardingDialog() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const finish = useOnboarding((state) => state.finish);
  const dismiss = useOnboarding((state) => state.dismiss);
  const status = useOnboarding((state) => state.status);
  const data = useOnboardingData();

  const [phase, setPhase] = useState<'welcome' | 'leaving' | 'wizard'>('welcome');
  const [step, setStep] = useState(0);
  const [maxStep, setMaxStep] = useState(0);
  const [direction, setDirection] = useState<'next' | 'prev'>('next');
  const scrollRef = useRef<HTMLDivElement>(null);

  const currentId = VIEWS[step] as ViewId;

  const go = useCallback(
    (next: number) => {
      setDirection(next > step ? 'next' : 'prev');
      setStep(next);
      setMaxStep((current) => Math.max(current, next));
      if (VIEWS[next] === 'done') {
        void data.reload();
      }
    },
    [data, step],
  );

  const start = () => {
    setPhase('leaving');
    window.setTimeout(() => setPhase('wizard'), reducedMotion() ? 0 : 380);
  };

  const skipAll = () => finish('skipped');

  const complete = (target: DoneTarget) => {
    navigate(ROUTES[target]);
    finish('completed');
  };

  const back = () => (step === 0 ? setPhase('welcome') : go(step - 1));

  const advance = async () => {
    if (currentId === 'done') {
      complete('chat');
      return;
    }
    go(step + 1);
  };

  useEffect(() => {
    if (phase !== 'wizard') return;
    scrollRef.current?.scrollTo({ top: 0 });
    if (!scrollRef.current?.contains(document.activeElement)) {
      scrollRef.current?.focus({ preventScroll: true });
    }
  }, [step, phase]);

  const advanceRef = useRef(advance);
  advanceRef.current = advance;
  const backRef = useRef(back);
  backRef.current = back;

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.isComposing || event.keyCode === 229 || event.defaultPrevented) return;
      const target = event.target as HTMLElement | null;
      if (target?.closest('dialog[open]') || document.querySelector('dialog[open]')) return;
      const tag = target?.tagName;
      if (
        event.key === 'Enter' &&
        !event.shiftKey &&
        !event.metaKey &&
        !event.ctrlKey &&
        !event.altKey
      ) {
        if (
          tag === 'BUTTON' ||
          tag === 'SELECT' ||
          tag === 'TEXTAREA' ||
          tag === 'A' ||
          target?.getAttribute('role') === 'button'
        ) {
          return;
        }
        event.preventDefault();
        if (phase === 'welcome') start();
        else if (phase === 'wizard') void advanceRef.current();
      } else if (
        event.key === 'Escape' &&
        phase === 'wizard' &&
        tag !== 'INPUT' &&
        tag !== 'SELECT'
      ) {
        backRef.current();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [phase]);

  const primaryLabel =
    currentId === 'done' ? t('onboarding.finish') : t('onboarding.next');

  const skipLabel =
    currentId === 'model' || currentId === 'search' || currentId === 'mcp'
      ? t('onboarding.laterConfig')
      : t('onboarding.skipStep');

  const content = (() => {
    switch (currentId) {
      case 'profile':
        return <StepProfile />;
      case 'model':
        return <StepModel />;
      case 'search':
        return <StepSearch />;
      case 'mcp':
        return <StepMcp />;
      case 'general':
        return <StepGeneral />;
      case 'done':
        return (
          <StepDone
            providers={data.providers}
            defaults={data.defaults}
            thinking={data.thinking}
            searchSettings={data.searchSettings}
            mcpServers={data.mcpServers}
            onAction={complete}
          />
        );
    }
  })();

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={t('onboarding.ariaLabel')}
      className="onb-root fixed inset-0 z-[100] overflow-hidden bg-app text-ink select-none"
    >
      <AuroraBackdrop dimmed={phase === 'wizard'} />

      {phase !== 'wizard' ? (
        <WelcomeHero leaving={phase === 'leaving'} onStart={start} onSkip={skipAll} />
      ) : (
        <div className="absolute inset-0 flex flex-col">
          <header className="onb-fade flex h-16 shrink-0 items-center justify-between gap-4 px-8 lg:px-12">
            <div className="flex min-w-0 items-center gap-2.5">
              <BuddyMark size="xs" animated={false} showAura={false} showShadow={false} />
              <span className="truncate text-md font-semibold tracking-tight text-ink">
                {t('onboarding.welcome.brandName')}
              </span>
            </div>

            {/* Labeled horizontal stepper */}
            <nav
              aria-label={t('onboarding.stepNav')}
              className="hidden items-center gap-1 rounded-full border border-line bg-surface/80 p-1 md:flex"
            >
              {VIEWS.map((id, index) => {
                const active = index === step;
                const completed = index < step;
                const reachable = index <= maxStep && index !== step;
                return (
                  <button
                    key={id}
                    type="button"
                    disabled={!reachable}
                    onClick={() => go(index)}
                    className={cn(
                      'inline-flex h-7 items-center gap-1.5 rounded-full px-2.5 text-xs transition-all',
                      active
                        ? 'bg-accent font-semibold text-white'
                        : reachable
                          ? 'cursor-pointer text-ink-secondary hover:bg-surface-muted hover:text-ink'
                          : 'text-ink-quaternary',
                    )}
                  >
                    <span
                      className={cn(
                        'inline-flex size-4 items-center justify-center rounded-full text-[10px] font-semibold tabular-nums',
                        active
                          ? 'bg-white/20 text-white'
                          : completed
                            ? 'bg-success/15 text-success'
                            : 'bg-surface-muted text-ink-tertiary',
                      )}
                    >
                      {completed ? <Check className="size-2.5" strokeWidth={3} /> : index + 1}
                    </span>
                    <span>{t(`onboarding.step.${id}`)}</span>
                  </button>
                );
              })}
            </nav>

            <button
              type="button"
              onClick={() => (status === 'pending' ? skipAll() : dismiss())}
              className="flex h-8 cursor-pointer items-center gap-1.5 rounded-full border border-line bg-surface/75 pr-3 pl-3.5 text-sm-plus text-ink-secondary transition-all hover:bg-surface hover:text-ink"
            >
              {t('onboarding.skip')}
              <X className="size-3.5" />
            </button>
          </header>

          <div className="flex min-h-0 flex-1 items-center justify-center px-6 pb-8">
            <section className="onb-panel-in flex max-h-full w-full max-w-[54rem] flex-col overflow-hidden rounded-xl border border-line bg-surface/95 shadow-[0_32px_90px_-24px_rgba(15,23,42,0.14),0_2px_8px_rgba(15,23,42,0.04)] backdrop-blur-2xl">
              <div
                ref={scrollRef}
                tabIndex={-1}
                className="my-2 mr-1 min-h-0 flex-1 overflow-y-auto outline-none select-text"
              >
                <div
                  key={step}
                  className={`px-8 pt-6 pb-5 sm:px-11 ${direction === 'next' ? 'onb-slide-next' : 'onb-slide-prev'}`}
                >
                  {content}
                </div>
              </div>

              <footer className="grid h-[4.25rem] shrink-0 grid-cols-3 items-center border-t border-line bg-surface px-8 sm:px-11">
                <div className="flex items-center">
                  <button
                    type="button"
                    onClick={back}
                    className="flex h-9 cursor-pointer items-center gap-1.5 rounded-full pr-3.5 pl-2.5 text-base font-medium text-ink-secondary transition-colors hover:bg-ink/5 hover:text-ink"
                  >
                    <ArrowLeft className="size-4" />
                    {currentId === 'done'
                      ? t('onboarding.backToEdit')
                      : step === 0
                        ? t('onboarding.backHome')
                        : t('onboarding.back')}
                  </button>
                </div>

                <div
                  className="flex items-center justify-center gap-2"
                  role="tablist"
                  aria-label={t('onboarding.stepNav')}
                >
                  {VIEWS.map((id, index) => {
                    const active = index === step;
                    const reachable = index <= maxStep && index !== step;
                    return (
                      <button
                        key={id}
                        type="button"
                        role="tab"
                        aria-selected={active}
                        aria-label={t(`onboarding.step.${id}`)}
                        disabled={!reachable}
                        onClick={() => go(index)}
                        className={`h-2 rounded-full transition-all duration-300 ${
                          active
                            ? 'w-6 bg-accent'
                            : reachable
                              ? 'w-2 cursor-pointer bg-ink/20 hover:bg-ink/40'
                              : 'w-2 bg-ink/12'
                        }`}
                      />
                    );
                  })}
                </div>

                <div className="flex items-center justify-end gap-2.5">
                  {currentId !== 'done' ? (
                    <button
                      type="button"
                      onClick={() => go(step + 1)}
                      className="h-9 cursor-pointer rounded-full px-3 text-base text-ink-tertiary transition-colors hover:text-ink"
                    >
                      {skipLabel}
                    </button>
                  ) : null}
                  <button
                    type="button"
                    onClick={() => void advance()}
                    className="group flex h-10 cursor-pointer items-center gap-2 rounded-full bg-accent pr-4 pl-5 text-base-plus font-semibold text-white shadow-[0_10px_24px_-10px_color-mix(in_srgb,var(--accent)_65%,transparent)] transition-all hover:bg-accent-hover disabled:cursor-not-allowed disabled:opacity-40 disabled:shadow-none"
                  >
                    {primaryLabel}
                    <ArrowRight className="size-4 transition-transform group-hover:translate-x-0.5" />
                  </button>
                  <span className="hidden items-center text-xs text-ink-quaternary xl:flex">
                    <Kbd>
                      <CornerDownLeft className="size-3" />
                    </Kbd>
                  </span>
                </div>
              </footer>
            </section>
          </div>
        </div>
      )}
    </div>
  );
}
