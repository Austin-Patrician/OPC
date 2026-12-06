import { lazy, Suspense, useEffect } from 'react';
import { HashRouter, Navigate, Route, Routes } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { installScrollReveal } from '@/shared/lib/scrollReveal';
import { useOnboardingOpen } from '@/features/onboarding/model/onboardingStore';
import { AppShell } from './AppShell';
import { ThemeSync } from './ThemeSync';
import { ChatPage } from '@/pages/chat/ChatPage';
import { NotFoundPage } from '@/pages/not-found/NotFoundPage';

const LazySettingsPage = lazy(() =>
  import('@/pages/settings/SettingsPage').then((mod) => ({ default: mod.SettingsPage })),
);
const LazySchedulesPage = lazy(() =>
  import('@/pages/schedules/SchedulesPage').then((mod) => ({ default: mod.SchedulesPage })),
);
const LazyLibraryPage = lazy(() =>
  import('@/pages/library/LibraryPage').then((mod) => ({ default: mod.LibraryPage })),
);
const LazyOnboardingGuide = lazy(() =>
  import('@/features/onboarding/ui/OnboardingGuide').then((mod) => ({
    default: mod.OnboardingGuide,
  })),
);

/**
 * Hash routing keeps deep links working from `file://` inside the packaged app
 * (and from the dev server) without any server-side rewrites.
 */
export function App() {
  const onboardingOpen = useOnboardingOpen();
  useEffect(() => installScrollReveal(), []);

  // Electron-only by design: without the preload bridge there is no data layer.
  if (!window.opc) return <DesktopOnlyNotice />;

  return (
    <HashRouter>
      <ThemeSync />
      <Routes>
        <Route element={<AppShell />}>
          {/* 对话是唯一的人机入口；旧的注意力/运行态深链接统一回到 Router。 */}
          <Route index element={<Navigate to="/chat" replace />} />
          <Route path="attention" element={<Navigate to="/chat" replace />} />
          <Route path="runtime" element={<Navigate to="/chat" replace />} />
          <Route path="chat" element={<ChatPage />} />
          <Route path="chat/:conversationId" element={<ChatPage />} />
          <Route path="tasks" element={<Navigate to="/chat" replace />} />
          {/* 技能与工具已并入设置：旧深链接重定向到对应的设置子页。 */}
          <Route path="skills" element={<Navigate to="/settings?page=capabilitiesSkills" replace />} />
          <Route
            path="schedules"
            element={
              <Suspense fallback={null}>
                <LazySchedulesPage />
              </Suspense>
            }
          />
          <Route
            path="library"
            element={
              <Suspense fallback={null}>
                <LazyLibraryPage />
              </Suspense>
            }
          />
          <Route
            path="settings"
            element={
              <Suspense fallback={null}>
                <LazySettingsPage />
              </Suspense>
            }
          />
          <Route path="*" element={<NotFoundPage />} />
        </Route>
      </Routes>
      {/* First-run guide: load chunk only while onboarding is open. */}
      {onboardingOpen ? (
        <Suspense fallback={null}>
          <LazyOnboardingGuide />
        </Suspense>
      ) : null}
    </HashRouter>
  );
}

function DesktopOnlyNotice() {
  const { t } = useTranslation();

  return (
    <div className="flex h-full items-center justify-center bg-app p-6">
      <div className="max-w-md space-y-2 rounded-xl border border-line bg-surface p-6 shadow-card">
        <h1 className="text-xl font-semibold text-ink">{t('desktopOnly.title')}</h1>
        <p className="text-sm leading-relaxed text-ink-secondary">{t('desktopOnly.description')}</p>
      </div>
    </div>
  );
}
