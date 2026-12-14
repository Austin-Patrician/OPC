import { useEffect, useId, useMemo, useRef, useState } from 'react';
import {
  Bell,
  Download,
  Languages,
  Mic,
  MonitorSmartphone,
  Palette,
  ShieldCheck,
  Sparkles,
  Type,
  X,
} from 'lucide-react';
import { useNavigate, useParams } from 'react-router-dom';
import type { RouterContextStats } from '@opc/shared/domain';
import {
  FONT_FAMILIES,
  FONT_SCALES,
  fontSizePercent,
  type FontFamilyId,
  type FontScaleId,
  type ThemeMode,
} from '@opc/shared/themePresets';
import { navigateWithTransition } from '../app/mobileNavigation';
import { useRemote } from '../app/RemoteContext';
import { MobileBuddyMark } from '../components/MobileBuddyMark';
import {
  hapticTap,
  isAndroidNative,
  openAndroidBatteryOptimizationSettings,
} from '../native/androidBridge';
import { mediaUrlCache } from '../shared/mediaUrlCache';
import { writeLibraryPins } from '../shared/mobileFileActions';
import {
  useMobileI18n,
  type MobileLanguage,
  type MobileSpeechLanguage,
} from '../shared/mobileI18n';
import {
  SettingsActionRow,
  SettingsInfoRow,
  SettingsLinkRow,
  SettingsOptionSheet,
  SettingsPageScaffold,
  SettingsRadioRow,
  SettingsSectionGroup,
  SettingsSelectRow,
  SettingsToggleRow,
} from '../shared/SettingsListPrimitives';
import {
  DEFAULT_MOBILE_PREFS,
  DEFAULT_MOBILE_TAB_ORDER,
  getChatThemeOption,
  MOBILE_AVATAR_BACKDROPS,
  MOBILE_AVATAR_SIZES,
  MOBILE_CHAT_THEMES,
  resolveMobileTheme,
  type MobileAvatarBackdrop,
  type MobileAvatarSize,
} from '../styles/mobileAppearance';
import { preloadMobileFonts } from '../styles/mobileFontLoader';

type SettingsSectionId =
  | 'appearance'
  | 'typography'
  | 'buddy'
  | 'language'
  | 'interaction'
  | 'notifications'
  | 'data';

const FONT_PREVIEW_STACKS: Record<FontFamilyId, string> = {
  inter: "'Inter Variable', 'Noto Sans SC Variable', -apple-system, sans-serif",
  jakarta: "'Plus Jakarta Sans Variable', 'Noto Sans SC Variable', -apple-system, sans-serif",
  serif: "'Newsreader Variable', 'Noto Serif SC Variable', Georgia, serif",
  noto: "'Noto Sans SC Variable', 'Inter Variable', sans-serif",
  mono: "'JetBrains Mono Variable', 'Noto Sans SC Variable', ui-monospace, monospace",
  system: "-apple-system, BlinkMacSystemFont, 'Roboto', 'PingFang SC', sans-serif",
};

const FONT_FAMILY_LABELS_EN: Record<FontFamilyId, string> = {
  inter: 'Inter Modern',
  jakarta: 'Plus Jakarta Sans',
  serif: 'Newsreader Serif',
  noto: 'Noto Sans SC',
  mono: 'JetBrains Mono',
  system: 'System Default',
};

const FONT_SCALE_LABELS_EN: Record<FontScaleId, string> = {
  sm: 'Compact',
  md: 'Standard',
  lg: 'Comfortable',
  xl: 'Large',
};

const PREVIEW_AVATAR_BOX: Record<MobileAvatarSize, { box: string; mark: 'sm' | 'md' }> = {
  sm: { box: 'size-9', mark: 'sm' },
  md: { box: 'size-11', mark: 'sm' },
  lg: { box: 'size-12', mark: 'md' },
  xl: { box: 'size-14', mark: 'md' },
};

const PREVIEW_AVATAR_BACKDROP: Record<MobileAvatarBackdrop, string> = {
  system: 'bg-[var(--m-surface)] border border-[var(--m-border)]',
  warm: 'bg-[#FBF9F5] dark:bg-[#23211E] border border-black/5 dark:border-white/10',
  tinted: 'bg-[var(--m-avatar-tint)] border border-[var(--m-border)]',
  clear: 'bg-transparent border-0',
};

const FIXED_LOCALE_SAMPLE_DATE = new Date('2026-12-06T14:30:00Z');

function formatApkMb(bytes: number): string {
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/**
 * Meta Muse Settings Hub & Subpages:
 * - Hub (`/settings`): top Context & Host Hero card + grouped rounded-[24px] white icon rows
 * - Appearance, Language & Region, Typography, Buddy, Voice & Input, Notifications, Data & Privacy
 */
export function MobileSettingsPage() {
  const navigate = useNavigate();
  const { section } = useParams<{ section?: string }>();
  const {
    bridge,
    assistantDisplayName,
    connection,
    prefs,
    updatePrefs,
    mobileUpdate,
    checkForAppUpdate,
    startAppUpdateInstall,
    retryPendingApkInstall,
    cancelAppUpdateDownload,
    openAppUpdateInBrowser,
    dismissUpdateBanner,
  } = useRemote();
  const { lang, isEn, t } = useMobileI18n();

  const [contextStats, setContextStats] = useState<RouterContextStats | null>(null);
  const [compactStatus, setCompactStatus] = useState<string | null>(null);
  const [cacheStatus, setCacheStatus] = useState<string | null>(null);

  const appVersion = mobileUpdate?.appVersion ?? '0.1.0';
  const checkingUpdate = Boolean(mobileUpdate?.checking);
  const updateResult = mobileUpdate?.result ?? null;
  const updatePhase = mobileUpdate?.phase ?? 'idle';
  const updateNotice = mobileUpdate?.notice ?? null;
  const updatePercent = mobileUpdate?.percent ?? null;
  const updateReceivedBytes = mobileUpdate?.receivedBytes ?? 0;
  const updateTotalBytes = mobileUpdate?.totalBytes ?? 0;
  const updateDismissedVersion = mobileUpdate?.dismissedVersion ?? null;
  const isUpdateDownloading =
    updatePhase === 'preparing' || updatePhase === 'downloading' || updatePhase === 'verifying';
  const hasAppUpdate = Boolean(updateResult?.hasUpdate && updateResult.latestVersion);
  const updateProgressText = (() => {
    if (updatePhase === 'preparing') return t('正在准备安装包…', 'Preparing APK…');
    if (updatePhase === 'verifying') return t('正在校验安装包完整性…', 'Verifying APK checksum…');
    if (updatePhase === 'downloading') {
      const pct = updatePercent !== null ? `${updatePercent}%` : '';
      if (updateTotalBytes > 0) {
        return `${formatApkMb(updateReceivedBytes)} / ${formatApkMb(updateTotalBytes)}${pct ? ` · ${pct}` : ''}`;
      }
      if (updateReceivedBytes > 0) {
        return formatApkMb(updateReceivedBytes);
      }
      return t('正在下载安装包…', 'Downloading APK…');
    }
    return null;
  })();

  const handleCheckUpdate = async (refresh = true) => {
    if (checkingUpdate) return;
    void hapticTap('light');
    await checkForAppUpdate({ refresh, silent: false });
  };

  const handleInstallOrRetryUpdate = async () => {
    if (isUpdateDownloading) return;
    void hapticTap('medium');
    if (updatePhase === 'permission_required') {
      await retryPendingApkInstall();
      return;
    }
    await startAppUpdateInstall();
  };
  const [tabResetStatus, setTabResetStatus] = useState<string | null>(null);
  const [compacting, setCompacting] = useState(false);
  const [pickerSheet, setPickerSheet] = useState<'size' | 'backdrop' | null>(null);
  const [confirmResetOpen, setConfirmResetOpen] = useState(false);
  const resetDialogRef = useRef<HTMLDialogElement | null>(null);
  const resetTitleId = useId();

  const activeSection: SettingsSectionId | null =
    section === 'appearance' ||
    section === 'typography' ||
    section === 'buddy' ||
    section === 'language' ||
    section === 'interaction' ||
    section === 'notifications' ||
    section === 'data'
      ? section
      : null;

  useEffect(() => {
    if (activeSection === 'typography') {
      void preloadMobileFonts();
    }
  }, [activeSection]);

  useEffect(() => {
    if (activeSection !== null || connection.phase !== 'connected') return undefined;
    let alive = true;
    void bridge
      .call<RouterContextStats>('chat.getContextStats')
      .then((stats) => {
        if (alive && stats) setContextStats(stats);
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [activeSection, bridge, connection.phase]);

  useEffect(() => {
    const dialog = resetDialogRef.current;
    if (!dialog) return;
    if (confirmResetOpen) {
      if (!dialog.open) dialog.showModal();
    } else if (dialog.open) {
      dialog.close();
    }
  }, [confirmResetOpen]);

  const prefersDark =
    typeof window !== 'undefined' &&
    Boolean(window.matchMedia?.('(prefers-color-scheme: dark)').matches);
  const effectiveTheme = resolveMobileTheme(prefs.theme, prefersDark);
  const scalePercent = fontSizePercent(prefs.fontScale);

  const dateSample = useMemo(() => {
    try {
      return new Intl.DateTimeFormat(lang, {
        month: 'short',
        day: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
      }).format(FIXED_LOCALE_SAMPLE_DATE);
    } catch {
      return '2026-12-06';
    }
  }, [lang]);

  const handleSelect = <K extends keyof typeof prefs>(key: K, value: (typeof prefs)[K]) => {
    void hapticTap('light');
    updatePrefs({ [key]: value });
  };

  const activeThemeOption = getChatThemeOption(prefs.chatTheme);
  const activeAvatarSize =
    MOBILE_AVATAR_SIZES.find((s) => s.id === prefs.avatarSize) ?? MOBILE_AVATAR_SIZES[2]!;
  const activeAvatarBackdrop =
    MOBILE_AVATAR_BACKDROPS.find((b) => b.id === prefs.avatarBackdrop) ??
    MOBILE_AVATAR_BACKDROPS[0]!;
  const activeFontLabel = isEn
    ? FONT_FAMILY_LABELS_EN[prefs.fontFamily] ?? 'Inter Modern'
    : FONT_FAMILIES.find((f) => f.id === prefs.fontFamily)?.labelZh ?? 'Inter 现代';
  const speechLanguageValue = prefs.speechLanguage ?? 'auto';
  const speechLanguageSummary =
    speechLanguageValue === 'zh'
      ? t('中文优先', 'Chinese')
      : speechLanguageValue === 'en'
        ? 'English'
        : t('自动识别', 'Auto detect');

  const themeModes: readonly { id: ThemeMode; label: string }[] = [
    { id: 'system', label: t('跟随系统', 'System') },
    { id: 'light', label: t('浅色', 'Light') },
    { id: 'dark', label: t('深色', 'Dark') },
  ];

  const goSubpage = (target: string, state?: Record<string, unknown>) => {
    navigateWithTransition(navigate, target, 'forward', state ? { state } : undefined);
  };
  const goBackToHub = () => {
    navigateWithTransition(navigate, '/settings', 'backward');
  };

  const handleCompactContext = async () => {
    if (compacting) return;
    if (connection.phase !== 'connected') {
      void hapticTap('light');
      await bridge.reconnectNow();
      return;
    }
    setCompacting(true);
    setCompactStatus(null);
    void hapticTap('medium');
    try {
      const res = await bridge.call<{ ok: boolean; reason?: string }>('chat.compactContext');
      setCompactStatus(
        res.ok
          ? t('上下文已整理压缩', 'Context compacted')
          : res.reason || t('当前无需压缩', 'No compaction needed'),
      );
      const nextStats = await bridge
        .call<RouterContextStats>('chat.getContextStats')
        .catch(() => null);
      if (nextStats) setContextStats(nextStats);
    } catch (err) {
      setCompactStatus(err instanceof Error ? err.message : String(err));
    } finally {
      setCompacting(false);
    }
  };

  // ── Subpage: 外观与主题 ───────────────────────────────────────────────────
  if (activeSection === 'appearance') {
    const previewFrameBorder =
      effectiveTheme === 'dark'
        ? activeThemeOption.previewFrameDark
        : activeThemeOption.previewFrameLight;
    const previewAvatarBox = PREVIEW_AVATAR_BOX[prefs.avatarSize] ?? PREVIEW_AVATAR_BOX.lg;
    const previewAvatarBg =
      PREVIEW_AVATAR_BACKDROP[prefs.avatarBackdrop] ?? PREVIEW_AVATAR_BACKDROP.system;

    return (
      <SettingsPageScaffold
        title={t('外观', 'Appearance')}
        backLabel={t('返回设置', 'Back to Settings')}
        onBack={goBackToHub}
      >
        {/* Live Mini-Phone Preview Stage */}
        <div className="flex justify-center px-4 pt-1 pb-2">
          <div
            aria-label={t('聊天外观实时预览', 'Chat appearance preview')}
            style={{ borderColor: previewFrameBorder }}
            className="relative w-[228px] overflow-hidden rounded-t-[34px] border-[3px] border-b-0 bg-[var(--m-bg)] px-3.5 pt-3 pb-4 shadow-[var(--m-shadow-card)]"
          >
            <div className="relative flex flex-col items-center">
              <div
                className={`relative z-20 flex items-center justify-center overflow-hidden rounded-full transition-[width,height] duration-200 ${previewAvatarBox.box} ${previewAvatarBg}`}
              >
                <MobileBuddyMark
                  size={previewAvatarBox.mark}
                  fill
                  phase="idle"
                  animated={false}
                  showAura={false}
                  showShadow={false}
                />
              </div>
              <div className="m-float-pill relative z-10 -mt-2.5 rounded-full px-2.5 pt-2 pb-0.5 text-[10px] font-semibold text-[var(--m-ink)]">
                {assistantDisplayName}
              </div>
            </div>

            <div className="-mt-6 space-y-2 pt-7">
              <div className="h-9 w-[74%] rounded-[14px] bg-[var(--m-bubble-assistant)]" />
              <div className="flex justify-end">
                <div className="h-7 w-[58%] rounded-[13px] bg-[var(--m-bubble-user)]" />
              </div>
              <div className="h-5 w-[64%] rounded-[10px] bg-[var(--m-bubble-assistant)]" />
              <div className="flex justify-end">
                <div className="h-5 w-[52%] rounded-[10px] bg-[var(--m-bubble-user)]" />
              </div>
            </div>

            <div className="pointer-events-none absolute inset-x-0 bottom-0 h-8 bg-gradient-to-t from-[var(--m-settings-bg)]/85 to-transparent" />
          </div>
        </div>

        <SettingsSectionGroup label={t('对话主题', 'Chat theme')} divided={false}>
          <div
            role="radiogroup"
            aria-label={t('对话主题', 'Chat theme')}
            className="flex items-center justify-between gap-2 overflow-x-auto px-4 py-3.5"
          >
            {MOBILE_CHAT_THEMES.map((item) => {
              const selected = prefs.chatTheme === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  role="radio"
                  aria-checked={selected}
                  aria-label={item.label}
                  onClick={() => handleSelect('chatTheme', item.id)}
                  className={`relative flex size-[42px] shrink-0 items-center justify-center rounded-full transition-transform active:scale-92 ${
                    selected
                      ? 'ring-2 ring-[var(--m-theme-ring)] ring-offset-2 ring-offset-[var(--m-surface)]'
                      : ''
                  }`}
                  style={{
                    backgroundColor: item.isAvatarSwatch ? '#E7F2FD' : item.swatchColor,
                  }}
                >
                  {item.isAvatarSwatch ? (
                    <MobileBuddyMark
                      size="sm"
                      animated={false}
                      showAura={false}
                      showShadow={false}
                    />
                  ) : null}
                </button>
              );
            })}
          </div>
        </SettingsSectionGroup>

        <SettingsSectionGroup label={t('桌宠外观', 'Buddy medallion')}>
          <SettingsSelectRow
            title={t('尺寸', 'Size')}
            value={activeAvatarSize.label}
            onClick={() => setPickerSheet('size')}
          />
          <SettingsSelectRow
            title={t('背景色', 'Backdrop')}
            value={activeAvatarBackdrop.label}
            onClick={() => setPickerSheet('backdrop')}
          />
        </SettingsSectionGroup>

        <SettingsSectionGroup label={t('模式', 'Color mode')}>
          <div role="radiogroup" aria-label={t('深浅外观模式', 'Appearance mode')}>
            {themeModes.map((item) => (
              <SettingsRadioRow
                key={item.id}
                title={item.label}
                selected={prefs.theme === item.id}
                onSelect={() => handleSelect('theme', item.id)}
              />
            ))}
          </div>
        </SettingsSectionGroup>

        <SettingsOptionSheet
          open={pickerSheet === 'size'}
          title={t('桌宠尺寸', 'Avatar size')}
          options={MOBILE_AVATAR_SIZES}
          value={prefs.avatarSize}
          onSelect={(id) => handleSelect('avatarSize', id as MobileAvatarSize)}
          onClose={() => setPickerSheet(null)}
        />
        <SettingsOptionSheet
          open={pickerSheet === 'backdrop'}
          title={t('桌宠背景色', 'Avatar backdrop')}
          options={MOBILE_AVATAR_BACKDROPS}
          value={prefs.avatarBackdrop}
          onSelect={(id) => handleSelect('avatarBackdrop', id as MobileAvatarBackdrop)}
          onClose={() => setPickerSheet(null)}
        />
      </SettingsPageScaffold>
    );
  }

  // ── Subpage: 语言与地区 ───────────────────────────────────────────────────
  if (activeSection === 'language') {
    const languageOptions: Array<{ id: MobileLanguage; title: string; desc: string }> = [
      {
        id: 'system',
        title: t('跟随系统语言', 'Follow system language'),
        desc: t(
          '自动依据手机系统设置切换简体中文或英文界面',
          'Automatically matches your device locale between Chinese and English',
        ),
      },
      {
        id: 'zh-CN',
        title: '简体中文',
        desc: t('手机端菜单、提示语与设置项全部使用简体中文', 'Use Simplified Chinese across Buddy Mobile'),
      },
      {
        id: 'en-US',
        title: 'English',
        desc: 'Use English across navigation, Ideas, Library, and Settings',
      },
    ];

    const speechOptions: Array<{ id: MobileSpeechLanguage; title: string; desc: string }> = [
      {
        id: 'auto',
        title: t('自动混合识别（推荐）', 'Auto detect (Recommended)'),
        desc: t('智能兼容中英文口语与专业术语混合输入', 'Supports seamless Chinese & English dictation'),
      },
      {
        id: 'zh',
        title: t('中文优先', 'Chinese (zh-CN)'),
        desc: t('优先按中文声学与词库优化语音转写准确率', 'Optimized for Mandarin Chinese speech'),
      },
      {
        id: 'en',
        title: t('英文优先', 'English (en-US)'),
        desc: t('适合纯英文沟通与口语指令场景', 'Optimized for English voice input'),
      },
    ];

    return (
      <SettingsPageScaffold
        title={t('语言与地区', 'Language & Region')}
        backLabel={t('返回设置', 'Back to Settings')}
        onBack={goBackToHub}
      >
        <SettingsSectionGroup label={t('界面语言', 'Interface language')}>
          <div role="radiogroup" aria-label={t('界面语言', 'Interface language')}>
            {languageOptions.map((item) => (
              <SettingsRadioRow
                key={item.id}
                title={item.title}
                description={item.desc}
                selected={(prefs.language ?? 'system') === item.id}
                onSelect={() => handleSelect('language', item.id)}
              />
            ))}
          </div>
        </SettingsSectionGroup>

        <SettingsSectionGroup label={t('语音识别语言', 'Speech recognition language')}>
          <div role="radiogroup" aria-label={t('语音识别语言', 'Speech recognition language')}>
            {speechOptions.map((item) => (
              <SettingsRadioRow
                key={item.id}
                title={item.title}
                description={item.desc}
                selected={speechLanguageValue === item.id}
                onSelect={() => handleSelect('speechLanguage', item.id)}
              />
            ))}
          </div>
        </SettingsSectionGroup>

        <SettingsSectionGroup label={t('区域预览', 'Locale preview')}>
          <SettingsInfoRow
            label={t('当前生效语言', 'Active UI locale')}
            value={lang === 'en-US' ? 'English (en-US)' : '简体中文 (zh-CN)'}
          />
          <SettingsInfoRow
            label={t('语音识别策略', 'Dictation mode')}
            value={speechLanguageSummary}
          />
          <SettingsInfoRow
            label={t('日期时间格式', 'Date & time format')}
            value={dateSample}
          />
        </SettingsSectionGroup>
      </SettingsPageScaffold>
    );
  }

  // ── Subpage: 字体与排版 ───────────────────────────────────────────────────
  if (activeSection === 'typography') {
    return (
      <SettingsPageScaffold
        title={t('字体与排版', 'Typography & Layout')}
        backLabel={t('返回设置', 'Back to Settings')}
        onBack={goBackToHub}
      >
        <SettingsSectionGroup label={t('排版预览', 'Typography preview')} divided={false}>
          <div className="p-5">
            <div className="mb-2.5 flex items-center justify-between text-xs text-[var(--m-ink-tertiary)]">
              <span>{activeFontLabel}</span>
              <span className="font-mono">{scalePercent}%</span>
            </div>
            <div
              className="rounded-2xl bg-[var(--m-surface-muted)] p-3.5 text-[13.5px] leading-relaxed text-[var(--m-ink)]"
              style={{ fontFamily: FONT_PREVIEW_STACKS[prefs.fontFamily] }}
            >
              {t(
                '中英文混排示例：Buddy Mobile 内置离线字体家族，长文档与代码清晰易读。',
                'Typography sample: Buddy Mobile supports bundled variable typography with offline CJK glyphs.',
              )}
            </div>
          </div>
        </SettingsSectionGroup>

        <SettingsSectionGroup label={t('消息显示', 'Message display')}>
          <SettingsToggleRow
            title={t('显示消息时间戳', 'Show message timestamps')}
            description={t('在对话分组与消息旁展示时间分割线', 'Show centered time dividers in chat')}
            checked={prefs.showTimestamps ?? true}
            onToggle={() => handleSelect('showTimestamps', !(prefs.showTimestamps ?? true))}
          />
          <SettingsToggleRow
            title={t('紧凑对话间距', 'Compact message spacing')}
            description={t('适当减小气泡间距，同屏显示更多聊天内容', 'Fit more conversation turns on screen')}
            checked={Boolean(prefs.compactMessageDensity)}
            onToggle={() =>
              handleSelect('compactMessageDensity', !prefs.compactMessageDensity)
            }
          />
        </SettingsSectionGroup>

        <SettingsSectionGroup label={t('字体族（离线内置 CJK）', 'Font family (Offline CJK)')}>
          <div role="radiogroup" aria-label={t('字体族', 'Font family')}>
            {FONT_FAMILIES.map((font) => (
              <SettingsRadioRow
                key={font.id}
                title={isEn ? FONT_FAMILY_LABELS_EN[font.id] : font.labelZh}
                description={font.sample}
                selected={prefs.fontFamily === font.id}
                titleStyle={{ fontFamily: FONT_PREVIEW_STACKS[font.id] }}
                onSelect={() => handleSelect('fontFamily', font.id)}
              />
            ))}
          </div>
        </SettingsSectionGroup>

        <SettingsSectionGroup label={t('阅读字号', 'Font scale')}>
          <div role="radiogroup" aria-label={t('阅读字号', 'Font scale')}>
            {FONT_SCALES.map((scale) => (
              <SettingsRadioRow
                key={scale.id}
                title={`${isEn ? FONT_SCALE_LABELS_EN[scale.id] : scale.labelZh} (${scale.percent}%)`}
                selected={prefs.fontScale === scale.id}
                onSelect={() => handleSelect('fontScale', scale.id)}
              />
            ))}
          </div>
        </SettingsSectionGroup>

        <SettingsSectionGroup label={t('助手回复样式', 'Assistant message style')}>
          <div role="radiogroup" aria-label={t('助手回复排版', 'Assistant message style')}>
            <SettingsRadioRow
              title={t('柔和气泡（推荐）', 'Soft bubbles (Recommended)')}
              description={t(
                '柔和浅灰大圆角气泡卡片，对话边界清晰舒适',
                'Rounded Meta Muse cards with clear turn boundaries',
              )}
              selected={prefs.chatStyle === 'bubble'}
              onSelect={() => handleSelect('chatStyle', 'bubble')}
            />
            <SettingsRadioRow
              title={t('无框编排（桌面同源）', 'Frameless prose (Desktop style)')}
              description={t(
                '全宽沉浸阅读，适合高频阅读长代码与表格',
                'Full-width editorial flow ideal for code and tables',
              )}
              selected={prefs.chatStyle === 'buddy'}
              onSelect={() => handleSelect('chatStyle', 'buddy')}
            />
          </div>
        </SettingsSectionGroup>
      </SettingsPageScaffold>
    );
  }

  // ── Subpage: 桌宠与互动 ─────────────────────────────────────────────────────
  if (activeSection === 'buddy') {
    return (
      <SettingsPageScaffold
        title={t('桌宠与互动', 'Buddy & Presence')}
        backLabel={t('返回设置', 'Back to Settings')}
        onBack={goBackToHub}
      >
        <SettingsSectionGroup divided={false}>
          <div className="flex flex-col items-center px-5 py-6 text-center">
            <div className="relative z-20 flex size-22 items-center justify-center overflow-hidden rounded-full border border-[var(--m-border)] bg-[var(--m-bg)] shadow-[var(--m-shadow-card)]">
              <MobileBuddyMark
                size="lg"
                fill
                phase="idle"
                animated={prefs.buddyAnimated}
                showAura={false}
                showShadow={false}
                interactive
              />
            </div>
            <div className="m-float-pill relative z-10 -mt-3 rounded-full px-4 pt-2.5 pb-1 text-xs font-semibold text-[var(--m-ink)]">
              {assistantDisplayName}
            </div>
            <p className="mt-2.5 text-xs text-[var(--m-ink-tertiary)]">
              {t(
                '轻拍小熊触发互动反馈，点击名字胶囊可查看实时运行状态',
                'Tap Buddy for playful feedback, or tap the name pill for live status',
              )}
            </p>
          </div>
        </SettingsSectionGroup>

        <SettingsSectionGroup label={t('桌宠行为', 'Buddy behavior')}>
          <SettingsToggleRow
            title={t('顶端圆形桌宠陪伴', 'Floating header Buddy')}
            description={t('在聊天、灵感与产出库顶栏显示可轻拍的小熊徽章', 'Show Buddy badge in top navigation bar')}
            checked={prefs.buddyVisible}
            onToggle={() => handleSelect('buddyVisible', !prefs.buddyVisible)}
          />
          <SettingsToggleRow
            title={t('桌宠微动画表情', 'Animated expressions')}
            description={t('开启思考、执行、开心拍头等动态表情', 'Animate Buddy while thinking, working, and poked')}
            checked={prefs.buddyAnimated}
            disabled={!prefs.buddyVisible}
            onToggle={() => handleSelect('buddyAnimated', !prefs.buddyAnimated)}
          />
          <SettingsToggleRow
            title={t('倾听姿态与气泡提示', 'Listening lean & poke bubbles')}
            description={t('输入文字时轻微倾身倾听，轻拍时弹出气泡', 'Lean while typing and show playful poke bubbles')}
            checked={prefs.buddyBubbles}
            disabled={!prefs.buddyVisible}
            onToggle={() => handleSelect('buddyBubbles', !prefs.buddyBubbles)}
          />
        </SettingsSectionGroup>
      </SettingsPageScaffold>
    );
  }

  // ── Subpage: 语音与输入 ───────────────────────────────────────────────────
  if (activeSection === 'interaction') {
    return (
      <SettingsPageScaffold
        title={t('语音与输入', 'Voice & Input')}
        backLabel={t('返回设置', 'Back to Settings')}
        onBack={goBackToHub}
      >
        <SettingsSectionGroup label={t('语音识别来源', 'Speech engine')}>
          <div role="radiogroup" aria-label={t('语音识别来源', 'Speech engine')}>
            <SettingsRadioRow
              title={t('手机系统语音识别优先', 'Device speech first')}
              description={t(
                '直接调用手机系统语音服务实时上屏；若设备无语音服务，自动无缝切换电脑端流式识别',
                'Uses native Android speech recognition when available, falling back smoothly to desktop ASR',
              )}
              selected={prefs.voiceEngine === 'native_first'}
              onSelect={() => handleSelect('voiceEngine', 'native_first')}
            />
            <SettingsRadioRow
              title={t('始终使用电脑端语音模型', 'Always use desktop ASR')}
              description={t(
                '用手机麦克风实时采集音频流，经加密通道交给桌面端配置的语音模型识别',
                'Streams encrypted mic audio directly to your paired desktop speech model',
              )}
              selected={prefs.voiceEngine === 'desktop'}
              onSelect={() => handleSelect('voiceEngine', 'desktop')}
            />
          </div>
        </SettingsSectionGroup>

        <SettingsSectionGroup label={t('语音行为', 'Voice behavior')}>
          <SettingsToggleRow
            title={t('语音转写后自动发送', 'Auto-send after dictation')}
            description={t(
              '单句识别完成且输入框原本为空时自动发出',
              'Automatically send finished dictation when starting from an empty box',
            )}
            checked={prefs.autoSendVoice}
            onToggle={() => handleSelect('autoSendVoice', !prefs.autoSendVoice)}
          />
          <SettingsLinkRow
            title={t('语音识别语言', 'Dictation language')}
            value={speechLanguageSummary}
            onClick={() => goSubpage('/settings/language')}
          />
        </SettingsSectionGroup>

        <SettingsSectionGroup label={t('回车键与对话输入', 'Keyboard & chat input')}>
          <div role="radiogroup" aria-label={t('发送与回车方式', 'Enter key behavior')}>
            <SettingsRadioRow
              title={t('键盘回车直接发送', 'Enter sends message')}
              description={t(
                '输入文字后自动出现圆形发送按钮，键盘回车也可一键发送',
                'Press Enter/Send on keyboard to submit immediately (Shift+Enter adds newline)',
              )}
              selected={prefs.enterBehavior === 'send'}
              onSelect={() => handleSelect('enterBehavior', 'send')}
            />
            <SettingsRadioRow
              title={t('键盘回车插入换行', 'Enter inserts newline')}
              description={t(
                '敲击回车键插入新行，通过输入框右下角发送按钮提交消息',
                'Press Enter to add a new line; tap the send button to submit',
              )}
              selected={prefs.enterBehavior === 'newline'}
              onSelect={() => handleSelect('enterBehavior', 'newline')}
            />
          </div>
        </SettingsSectionGroup>

        <SettingsSectionGroup label={t('对话体验与触感', 'Chat & haptics')}>
          <SettingsToggleRow
            title={t('新回复自动滚动到底部', 'Auto-scroll on new replies')}
            description={t(
              '收到桌面端流式消息时平滑跟随滚动至最新内容',
              'Smoothly follow new incoming desktop messages',
            )}
            checked={prefs.autoScrollChat ?? true}
            onToggle={() => handleSelect('autoScrollChat', !(prefs.autoScrollChat ?? true))}
          />
          <SettingsToggleRow
            title={t('原生触感震动反馈', 'Haptic feedback')}
            checked={prefs.hapticsEnabled}
            onToggle={() => handleSelect('hapticsEnabled', !prefs.hapticsEnabled)}
          />
        </SettingsSectionGroup>
      </SettingsPageScaffold>
    );
  }

  // ── Subpage: 通知与后台 ───────────────────────────────────────────────────
  if (activeSection === 'notifications') {
    return (
      <SettingsPageScaffold
        title={t('通知与后台', 'Notifications & Navigation')}
        backLabel={t('返回设置', 'Back to Settings')}
        onBack={goBackToHub}
      >
        <SettingsSectionGroup label={t('消息推送提醒', 'Alert preferences')}>
          <SettingsToggleRow
            title={t('开启后台消息通知', 'Push notifications')}
            description={t(
              '应用切至后台时接收 Buddy 完成回复或审批提醒',
              'Show local notifications when Buddy replies while app is backgrounded',
            )}
            checked={prefs.notificationsEnabled ?? true}
            onToggle={() =>
              handleSelect('notificationsEnabled', !(prefs.notificationsEnabled ?? true))
            }
          />
          <SettingsToggleRow
            title={t('仅在需要确认/审批时提醒', 'Approval alerts only')}
            description={t(
              '过滤普通对话通知，只在需要你批准桌面操作或回答关键问题时弹窗',
              'Notify only when an explicit approval or question is waiting for you',
            )}
            checked={Boolean(prefs.notifyApprovalsOnly)}
            disabled={!(prefs.notificationsEnabled ?? true)}
            onToggle={() => handleSelect('notifyApprovalsOnly', !prefs.notifyApprovalsOnly)}
          />
          <SettingsToggleRow
            title={t('后台保活与长任务唤醒', 'Background keep-alive')}
            description={t(
              '在桌面执行长任务期间维持加密通道心跳活跃',
              'Maintain an active encrypted heartbeat service while paired on Android',
            )}
            checked={prefs.keepAliveEnabled}
            onToggle={() => handleSelect('keepAliveEnabled', !prefs.keepAliveEnabled)}
          />
          {isAndroidNative() ? (
            <SettingsLinkRow
              title={t('系统电池优化白名单', 'Battery optimization whitelist')}
              subtitle={t(
                '将 Buddy 设为“不受限制”，减少国产机型熄屏后冻结断连',
                'Allow unrestricted background activity to reduce Doze disconnects',
              )}
              onClick={() => {
                void hapticTap('light');
                void openAndroidBatteryOptimizationSettings();
              }}
            />
          ) : null}
        </SettingsSectionGroup>

        <SettingsSectionGroup label={t('导航形态', 'Navigation mode')}>
          <div role="radiogroup" aria-label={t('导航形态', 'Navigation mode')}>
            <SettingsRadioRow
              title={t('底部开放式 5 图标栏', '5-icon bottom bar')}
              description={t(
                '对话、灵感、计划、产出库、主机一键直达，弹起键盘自动收起',
                'Quick access across all 5 views; hides automatically when keyboard opens',
              )}
              selected={prefs.navMode === 'dock'}
              onSelect={() => handleSelect('navMode', 'dock')}
            />
            <SettingsRadioRow
              title={t('仅手势侧边抽屉', 'Drawer only')}
              description={t(
                '隐藏底部图标栏，专注于更沉浸的对话空间',
                'Hides the bottom bar for a distraction-free canvas',
              )}
              selected={prefs.navMode === 'drawer'}
              onSelect={() => handleSelect('navMode', 'drawer')}
            />
          </div>
        </SettingsSectionGroup>

        <SettingsActionRow
          label={t('恢复默认底部菜单顺序', 'Reset tab bar order')}
          tone="accent"
          onClick={() => {
            void hapticTap('light');
            updatePrefs({ tabOrder: [...DEFAULT_MOBILE_TAB_ORDER] });
            setTabResetStatus(t('已恢复默认排序', 'Restored default tab order'));
          }}
        />
        {tabResetStatus ? (
          <div className="px-5 pt-2 text-center text-xs font-medium text-[var(--m-ink-secondary)]">
            {tabResetStatus}
          </div>
        ) : null}
      </SettingsPageScaffold>
    );
  }

  // ── Subpage: 存储与数据安全 ───────────────────────────────────────────────
  if (activeSection === 'data') {
    return (
      <SettingsPageScaffold
        title={t('存储与数据安全', 'Storage & Privacy')}
        backLabel={t('返回设置', 'Back to Settings')}
        onBack={goBackToHub}
      >
        <SettingsSectionGroup label={t('媒体与流量', 'Media & data usage')}>
          <SettingsToggleRow
            title={t('自动加载产出库媒体缩略图', 'Auto-load media thumbnails')}
            description={t(
              '关闭后在「产出库」仅显示占位图，点击时才从电脑拉取图片或视频（省流量）',
              'Turn off to load full-resolution media only on tap (saves mobile data)',
            )}
            checked={prefs.mediaAutoLoad ?? true}
            onToggle={() => handleSelect('mediaAutoLoad', !(prefs.mediaAutoLoad ?? true))}
          />
        </SettingsSectionGroup>

        <SettingsActionRow
          label={t('清理媒体缓存与置顶记录', 'Clear media cache & Library pins')}
          tone="accent"
          onClick={() => {
            void hapticTap('light');
            mediaUrlCache.clear();
            writeLibraryPins([]);
            setCacheStatus(t('已清理本地媒体缓存与置顶记录', 'Cleared local media cache & pins'));
          }}
        />
        {cacheStatus ? (
          <div className="px-5 pt-2 text-center text-xs font-medium text-[var(--m-ink-secondary)]">
            {cacheStatus}
          </div>
        ) : null}

        <SettingsSectionGroup label={t('应用与安全加密', 'App & security')}>
          <SettingsInfoRow
            label={t('应用版本', 'App version')}
            value={`Buddy Mobile v${appVersion}`}
          />
          <SettingsActionRow
            label={
              checkingUpdate
                ? t('正在检查更新…', 'Checking for updates…')
                : isUpdateDownloading
                  ? updateProgressText || t('正在下载安装包…', 'Downloading APK…')
                  : updatePhase === 'permission_required'
                    ? t('已下载就绪 · 点击继续安装', 'Downloaded · Tap to continue install')
                    : hasAppUpdate
                      ? updatePhase === 'error'
                        ? t(
                            `重试下载 v${updateResult!.latestVersion}`,
                            `Retry download v${updateResult!.latestVersion}`,
                          )
                        : t(
                            `发现新版本 v${updateResult!.latestVersion} · 立即更新`,
                            `Update available v${updateResult!.latestVersion} · Install now`,
                          )
                      : t('检查安卓端更新', 'Check for app updates')
            }
            tone="accent"
            disabled={checkingUpdate || isUpdateDownloading}
            onClick={() => {
              if (hasAppUpdate) {
                void handleInstallOrRetryUpdate();
              } else {
                void handleCheckUpdate(true);
              }
            }}
          />
          {isUpdateDownloading ? (
            <div className="space-y-2 px-5 py-3.5">
              <progress
                className="m-update-progress block h-1.5 w-full"
                max={100}
                {...(updatePercent !== null ? { value: updatePercent } : {})}
                aria-label={t('安卓安装包下载进度', 'Android APK download progress')}
              />
              <div className="flex items-center justify-between gap-2 text-xs text-[var(--m-ink-tertiary)]">
                <span className="tabular-nums">{updateProgressText}</span>
                {updatePhase === 'downloading' ? (
                  <button
                    type="button"
                    onClick={() => void cancelAppUpdateDownload()}
                    className="font-medium text-[var(--m-danger)] active:opacity-70"
                  >
                    {t('取消下载', 'Cancel')}
                  </button>
                ) : null}
              </div>
            </div>
          ) : null}
          {hasAppUpdate && (updatePhase === 'error' || updatePhase === 'permission_required') ? (
            <div className="flex flex-wrap items-center justify-between gap-2 px-5 py-3 text-xs">
              <button
                type="button"
                onClick={() => void openAppUpdateInBrowser()}
                className="font-medium text-[var(--m-action-link)] active:opacity-70"
              >
                {t('改用浏览器下载', 'Download in browser instead')}
              </button>
              <button
                type="button"
                onClick={() => void handleCheckUpdate(true)}
                className="text-[var(--m-ink-tertiary)] active:opacity-70"
              >
                {t('重新检查', 'Check again')}
              </button>
            </div>
          ) : null}
          <SettingsInfoRow
            label={t('通信加密', 'Encryption')}
            value="ECDH P-256 + AES-256-GCM"
            mono
          />
          <SettingsInfoRow
            label={t('已配对主机', 'Paired host')}
            value={connection.host?.hostName || t('未配对电脑', 'Not paired')}
          />
        </SettingsSectionGroup>

        {updateNotice ? (
          <div
            role="status"
            aria-live="polite"
            className="px-5 pt-2 text-center text-xs font-medium text-[var(--m-ink-secondary)]"
          >
            {updateNotice}
          </div>
        ) : null}

        <SettingsActionRow
          label={t('整理压缩对话上下文', 'Compact conversation context')}
          tone="accent"
          onClick={() => void handleCompactContext()}
        />

        {compactStatus ? (
          <div className="px-5 pt-2 text-center text-xs font-medium text-[var(--m-ink-secondary)]">
            {compactStatus}
          </div>
        ) : null}

        <SettingsActionRow
          label={t('恢复默认手机端设置', 'Reset all mobile settings')}
          tone="danger"
          onClick={() => setConfirmResetOpen(true)}
        />

        <dialog
          ref={resetDialogRef}
          aria-labelledby={resetTitleId}
          onClick={(e) => {
            const dialog = resetDialogRef.current;
            if (!dialog) return;
            const rect = dialog.getBoundingClientRect();
            const inside =
              e.clientX >= rect.left &&
              e.clientX <= rect.right &&
              e.clientY >= rect.top &&
              e.clientY <= rect.bottom;
            if (!inside) setConfirmResetOpen(false);
          }}
          onClose={() => {
            setConfirmResetOpen(false);
            if (resetDialogRef.current) resetDialogRef.current.returnValue = '';
          }}
          className="m-auto w-[min(92vw,360px)] rounded-[24px] bg-[var(--m-surface)] p-5 text-[var(--m-ink)] shadow-[var(--m-shadow-popover)] backdrop:bg-black/45"
        >
          <div className="flex items-start justify-between gap-3">
            <div>
              <h2 id={resetTitleId} className="text-base font-semibold">
                {t('恢复默认设置？', 'Reset mobile settings?')}
              </h2>
              <p className="mt-1.5 text-xs leading-relaxed text-[var(--m-ink-secondary)]">
                {t(
                  '将还原外观主题、语言、桌宠设置、字体与交互为默认配置（不会解除电脑配对）。',
                  'Restores appearance, language, Buddy, fonts, and notifications to defaults. Host pairing stays intact.',
                )}
              </p>
            </div>
            <button
              type="button"
              aria-label={t('关闭弹窗', 'Close dialog')}
              onClick={() => setConfirmResetOpen(false)}
              className="inline-flex size-8 shrink-0 items-center justify-center rounded-full bg-[var(--m-surface-muted)] text-[var(--m-ink-tertiary)]"
            >
              <X size={16} />
            </button>
          </div>
          <div className="mt-5 flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setConfirmResetOpen(false)}
              className="mobile-touch-target rounded-full bg-[var(--m-surface-muted)] px-4 text-xs font-medium text-[var(--m-ink-secondary)]"
            >
              {t('取消', 'Cancel')}
            </button>
            <button
              type="button"
              onClick={() => {
                void hapticTap('medium');
                updatePrefs(DEFAULT_MOBILE_PREFS);
                setConfirmResetOpen(false);
              }}
              className="mobile-touch-target rounded-full bg-[var(--m-ink)] px-4 text-xs font-semibold text-[var(--m-bg)]"
            >
              {t('确认恢复', 'Reset')}
            </button>
          </div>
        </dialog>
      </SettingsPageScaffold>
    );
  }

  // ── Root Settings View (`#/settings`) ────────────────────────────────────
  const usagePct = contextStats
    ? Math.min(100, Math.max(0, Math.round((contextStats.usageRatio || 0) * 100)))
    : 0;
  const estK = contextStats ? Math.round(contextStats.estimatedTokens / 1000) : 0;
  const winK = contextStats ? Math.round(contextStats.contextWindow / 1000) : 128;
  const hostChannelDesc =
    connection.phase === 'connected'
      ? connection.activeEndpoint?.endpoint.kind === 'lan'
        ? `${t('局域网直连', 'LAN direct')}${connection.rttMs ? ` · ${connection.rttMs}ms` : ''}`
        : connection.activeEndpoint?.endpoint.kind === 'relay'
          ? t('E2EE 加密中继在线', 'E2EE Relay online')
          : t('已加密直连在线', 'Encrypted direct online')
      : t('未连接到电脑主机', 'Not connected to desktop host');

  return (
    <SettingsPageScaffold
      title={t('设置', 'Settings')}
      backLabel={t('返回对话', 'Back to chat')}
      onBack={() => navigateWithTransition(navigate, '/chat', 'backward')}
    >
      {/* Top Hero Card: Context Window & Desktop Host Status */}
      <section className="mt-1 px-4">
        <div className="m-muse-card p-5">
          <div>
            <div className="flex items-baseline justify-between gap-2">
              <span className="text-[16px] font-medium text-[var(--m-ink)]">
                {t('对话上下文', 'Conversation context')}
              </span>
              <span className="text-[14px] text-[var(--m-ink-tertiary)] tabular-nums">
                {connection.phase === 'connected' ? `${usagePct}%` : '--'}
              </span>
            </div>
            <div className="mt-0.5 text-[13px] text-[var(--m-ink-tertiary)]">
              {contextStats
                ? t(
                    `共 ${contextStats.entryCount} 条记录 · 约 ${estK}K / ${winK}K`,
                    `${contextStats.entryCount} entries · ~${estK}K / ${winK}K tokens`,
                  )
                : t('连接桌面端后自动同步上下文容量', 'Syncs context capacity once connected')}
            </div>
            <div className="mt-2.5 h-1.5 w-full overflow-hidden rounded-full bg-[var(--m-surface-muted)]">
              <div
                className="h-full rounded-full bg-[var(--m-action-link)] transition-[width] duration-300"
                style={{ width: `${usagePct}%` }}
              />
            </div>
          </div>

          <div className="mt-5">
            <div className="flex items-baseline justify-between gap-2">
              <span className="text-[16px] font-medium text-[var(--m-ink)]">
                {connection.host?.hostName || t('桌面端主机', 'Desktop host')}
              </span>
              <span className="text-[14px] text-[var(--m-ink-tertiary)] tabular-nums">
                {connection.phase === 'connected' ? t('在线就绪', 'Online') : t('离线', 'Offline')}
              </span>
            </div>
            <div className="mt-0.5 text-[13px] text-[var(--m-ink-tertiary)]">{hostChannelDesc}</div>
            <div className="mt-2.5 h-1.5 w-full overflow-hidden rounded-full bg-[var(--m-surface-muted)]">
              <div
                className={`h-full rounded-full transition-[width] duration-300 ${
                  connection.phase === 'connected' ? 'bg-[var(--m-success)]' : 'bg-[var(--m-warning)]'
                }`}
                style={{ width: connection.phase === 'connected' ? '100%' : '22%' }}
              />
            </div>
          </div>

          <div className="my-4 h-px bg-[var(--m-border)]" />

          <div className="flex items-center justify-between gap-2">
            <button
              type="button"
              disabled={compacting}
              onClick={() => void handleCompactContext()}
              className="text-[16px] font-medium text-[var(--m-action-link)] active:opacity-65 disabled:opacity-50"
            >
              {connection.phase === 'connected'
                ? compacting
                  ? t('正在整理上下文…', 'Compacting context…')
                  : t('整理压缩上下文', 'Compact context')
                : t('重新连接电脑', 'Reconnect desktop')}
            </button>
            {compactStatus ? (
              <span className="text-xs text-[var(--m-ink-tertiary)]">{compactStatus}</span>
            ) : null}
          </div>
        </div>
      </section>

      {/* In-App Android Update Banner Card */}
      {hasAppUpdate &&
      (updateDismissedVersion !== updateResult!.latestVersion ||
        isUpdateDownloading ||
        updatePhase === 'permission_required' ||
        updatePhase === 'error') ? (
        <section className="mt-4 px-4">
          <div className="m-muse-card p-4">
            <div className="flex items-start justify-between gap-3">
              <div className="flex min-w-0 items-start gap-3">
                <span className="mt-0.5 inline-flex size-9 shrink-0 items-center justify-center rounded-full bg-[var(--m-accent-soft)] text-[var(--m-action-link)]">
                  <Download size={18} strokeWidth={2} />
                </span>
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="text-[15.5px] font-semibold text-[var(--m-ink)]">
                      {t(
                        `发现安卓新版本 v${updateResult!.latestVersion}`,
                        `Buddy Android v${updateResult!.latestVersion} available`,
                      )}
                    </span>
                    {updateResult?.size ? (
                      <span className="rounded-full bg-[var(--m-surface-muted)] px-2 py-0.5 font-mono text-[11px] text-[var(--m-ink-tertiary)] tabular-nums">
                        {formatApkMb(updateResult.size)}
                      </span>
                    ) : null}
                  </div>
                  <p className="mt-0.5 line-clamp-2 text-[13px] text-[var(--m-ink-tertiary)]">
                    {updateNotice ||
                      t(
                        `当前版本 v${appVersion}，支持原地覆盖升级且保留电脑配对密钥。`,
                        `Current v${appVersion}. In-place upgrade keeps your desktop pairing keys.`,
                      )}
                  </p>
                </div>
              </div>
              {!isUpdateDownloading && updateResult?.latestVersion ? (
                <button
                  type="button"
                  aria-label={t('稍后提醒', 'Dismiss update banner')}
                  onClick={() => dismissUpdateBanner(updateResult.latestVersion!)}
                  className="inline-flex size-7 shrink-0 items-center justify-center rounded-full text-[var(--m-ink-quaternary)] active:bg-[var(--m-surface-hover)]"
                >
                  <X size={15} />
                </button>
              ) : null}
            </div>

            {isUpdateDownloading ? (
              <div className="mt-3 space-y-1.5">
                <progress
                  className="m-update-progress block h-1.5 w-full"
                  max={100}
                  {...(updatePercent !== null ? { value: updatePercent } : {})}
                  aria-label={t('安卓安装包下载进度', 'Android APK download progress')}
                />
                <div
                  role="status"
                  aria-live="polite"
                  className="flex items-center justify-between gap-2 text-xs text-[var(--m-ink-tertiary)]"
                >
                  <span className="tabular-nums">{updateProgressText}</span>
                  {updatePhase === 'downloading' ? (
                    <button
                      type="button"
                      onClick={() => void cancelAppUpdateDownload()}
                      className="font-medium text-[var(--m-danger)] active:opacity-70"
                    >
                      {t('取消', 'Cancel')}
                    </button>
                  ) : null}
                </div>
              </div>
            ) : (
              <div className="mt-3.5 flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => void handleInstallOrRetryUpdate()}
                  className="rounded-full bg-[var(--m-primary-bg)] px-4 py-2 text-[13.5px] font-medium text-[var(--m-primary-text)] active:opacity-80"
                >
                  {updatePhase === 'permission_required'
                    ? t('继续安装', 'Continue install')
                    : updatePhase === 'error'
                      ? t('重试更新', 'Retry')
                      : t('立即更新', 'Update now')}
                </button>
                {updatePhase === 'error' ? (
                  <button
                    type="button"
                    onClick={() => void openAppUpdateInBrowser()}
                    className="rounded-full bg-[var(--m-surface-muted)] px-3.5 py-2 text-[13px] font-medium text-[var(--m-ink-secondary)] active:opacity-75"
                  >
                    {t('改用浏览器下载', 'Open in browser')}
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => dismissUpdateBanner(updateResult!.latestVersion!)}
                    className="rounded-full px-3 py-2 text-[13px] text-[var(--m-ink-tertiary)] active:opacity-70"
                  >
                    {t('稍后', 'Later')}
                  </button>
                )}
              </div>
            )}
          </div>
        </section>
      ) : null}

      {/* Menu Card 1: Personalization & Language (Meta Muse clean icon + single-line title rows) */}
      <SettingsSectionGroup>
        <SettingsLinkRow
          icon={<Palette size={20} strokeWidth={1.8} />}
          title={t('外观与主题', 'Appearance')}
          onClick={() => goSubpage('/settings/appearance')}
        />
        <SettingsLinkRow
          icon={<Languages size={20} strokeWidth={1.8} />}
          title={t('语言与地区', 'Language & Region')}
          onClick={() => goSubpage('/settings/language')}
        />
        <SettingsLinkRow
          icon={<Type size={20} strokeWidth={1.8} />}
          title={t('字体与排版', 'Typography & Layout')}
          onClick={() => goSubpage('/settings/typography')}
        />
        <SettingsLinkRow
          icon={<Sparkles size={20} strokeWidth={1.8} />}
          title={t('桌宠与互动', 'Buddy & Presence')}
          onClick={() => goSubpage('/settings/buddy')}
        />
      </SettingsSectionGroup>

      {/* Menu Card 2: Input & Notifications */}
      <SettingsSectionGroup>
        <SettingsLinkRow
          icon={<Mic size={20} strokeWidth={1.8} />}
          title={t('语音与输入', 'Voice & Input')}
          onClick={() => goSubpage('/settings/interaction')}
        />
        <SettingsLinkRow
          icon={<Bell size={20} strokeWidth={1.8} />}
          title={t('通知与后台', 'Notifications & Navigation')}
          onClick={() => goSubpage('/settings/notifications')}
        />
      </SettingsSectionGroup>

      {/* Menu Card 3: Remote Host & Privacy */}
      <SettingsSectionGroup>
        <SettingsLinkRow
          icon={<MonitorSmartphone size={20} strokeWidth={1.8} />}
          title={t('电脑主机与连接', 'Host & Connection')}
          onClick={() => goSubpage('/host', { fromSettings: true })}
        />
        <SettingsLinkRow
          icon={<ShieldCheck size={20} strokeWidth={1.8} />}
          title={t('存储与数据安全', 'Storage & Privacy')}
          value={hasAppUpdate && updateResult?.latestVersion ? `v${updateResult.latestVersion}` : undefined}
          onClick={() => goSubpage('/settings/data')}
        />
      </SettingsSectionGroup>
    </SettingsPageScaffold>
  );
}
