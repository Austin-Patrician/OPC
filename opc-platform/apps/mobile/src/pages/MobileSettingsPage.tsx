import { useEffect, useId, useRef, useState } from 'react';
import {
  ArrowLeft,
  ChevronRight,
  Monitor,
  Palette,
  RotateCcw,
  SlidersHorizontal,
  Sparkles,
  Type,
  X,
} from 'lucide-react';
import { useNavigate, useParams } from 'react-router-dom';
import {
  FONT_FAMILIES,
  FONT_SCALES,
  fontSizePercent,
  type FontFamilyId,
  type ThemeMode,
} from '@opc/shared/themePresets';
import { useRemote } from '../app/RemoteContext';
import { MobileBuddyMark } from '../components/MobileBuddyMark';
import { hapticTap } from '../native/androidBridge';
import {
  DEFAULT_MOBILE_PREFS,
  MOBILE_PALETTES,
  resolveMobileTheme,
} from '../styles/mobileAppearance';
import { preloadMobileFonts } from '../styles/mobileFontLoader';

type SettingsSectionId = 'appearance' | 'typography' | 'buddy' | 'interaction';

const FONT_PREVIEW_STACKS: Record<FontFamilyId, string> = {
  inter: "'Inter Variable', 'Noto Sans SC Variable', -apple-system, sans-serif",
  jakarta: "'Plus Jakarta Sans Variable', 'Noto Sans SC Variable', -apple-system, sans-serif",
  serif: "'Newsreader Variable', 'Noto Serif SC Variable', Georgia, serif",
  noto: "'Noto Sans SC Variable', 'Inter Variable', sans-serif",
  mono: "'JetBrains Mono Variable', 'Noto Sans SC Variable', ui-monospace, monospace",
  system: "-apple-system, BlinkMacSystemFont, 'Roboto', 'PingFang SC', sans-serif",
};

const THEME_MODES: readonly { id: ThemeMode; label: string }[] = [
  { id: 'light', label: '浅色' },
  { id: 'dark', label: '深色' },
  { id: 'system', label: '跟随系统' },
];

function ThemePreviewThumb({ mode }: { mode: ThemeMode }) {
  if (mode === 'system') {
    return (
      <div
        aria-hidden="true"
        className="relative grid h-11 w-full grid-cols-2 overflow-hidden rounded-lg border border-[var(--m-border)]"
      >
        <div className="flex flex-col justify-between bg-[#ffffff] p-1.5">
          <span className="h-1.5 w-6 rounded-full bg-[#e4e4e7]" />
          <span className="h-2.5 w-8 self-end rounded bg-[#ececef]" />
          <span className="h-1.5 w-7 rounded-full bg-[#168352]/70" />
        </div>
        <div className="flex flex-col justify-between bg-[#141518] p-1.5">
          <span className="h-1.5 w-6 rounded-full bg-[#2c2f38]" />
          <span className="h-2.5 w-8 self-end rounded bg-[#23262e]" />
          <span className="h-1.5 w-7 rounded-full bg-[#38b679]/80" />
        </div>
      </div>
    );
  }

  const dark = mode === 'dark';
  return (
    <div
      aria-hidden="true"
      className="flex h-11 w-full flex-col justify-between overflow-hidden rounded-lg border border-[var(--m-border)] p-1.5"
      style={{ background: dark ? '#141518' : '#ffffff' }}
    >
      <div className="flex items-center justify-between">
        <span
          className="h-1.5 w-8 rounded-full"
          style={{ background: dark ? '#2c2f38' : '#e4e4e7' }}
        />
        <span
          className="size-1.5 rounded-full"
          style={{ background: dark ? '#38b679' : '#168352' }}
        />
      </div>
      <div
        className="h-2.5 w-11 self-end rounded"
        style={{ background: dark ? '#23262e' : '#ececef' }}
      />
      <div className="flex items-center gap-1">
        <span
          className="h-1.5 flex-1 rounded-full"
          style={{ background: dark ? '#262932' : '#e7e7ea' }}
        />
        <span
          className="size-2.5 rounded-full"
          style={{ background: dark ? '#eceef2' : '#18181b' }}
        />
      </div>
    </div>
  );
}

interface SettingSwitchRowProps {
  title: string;
  description: string;
  checked: boolean;
  disabled?: boolean;
  onToggle: () => void;
}

function SettingSwitchRow({
  title,
  description,
  checked,
  disabled = false,
  onToggle,
}: SettingSwitchRowProps) {
  return (
    <div className={`flex items-center justify-between gap-3 py-3 ${disabled ? 'opacity-50' : ''}`}>
      <div className="min-w-0">
        <div className="text-sm font-medium text-[var(--m-ink)]">{title}</div>
        <p className="mt-0.5 text-xs leading-relaxed text-[var(--m-ink-tertiary)]">{description}</p>
      </div>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        aria-label={title}
        disabled={disabled}
        onClick={onToggle}
        className="mobile-touch-target inline-flex shrink-0 items-center justify-end"
      >
        <span
          aria-hidden="true"
          className={`relative inline-flex h-6 w-11 items-center rounded-full border transition-colors ${
            checked
              ? 'border-transparent bg-[var(--m-accent)]'
              : 'border-[var(--m-border-strong)] bg-[var(--m-surface-muted)]'
          }`}
        >
          <span
            className={`inline-block size-4 rounded-full shadow-sm transition-transform ${
              checked ? 'translate-x-6 bg-[var(--m-primary-text)]' : 'translate-x-1 bg-white'
            }`}
          />
        </span>
      </button>
    </div>
  );
}

function SubpageBreadcrumb({
  title,
  subtitle,
  onBack,
}: {
  title: string;
  subtitle: string;
  onBack: () => void;
}) {
  return (
    <div className="space-y-2 pb-1">
      <button
        type="button"
        onClick={() => {
          void hapticTap('light');
          onBack();
        }}
        className="inline-flex min-h-[36px] items-center gap-1.5 rounded-full border border-[var(--m-border)] bg-[var(--m-surface)] px-3 text-xs font-medium text-[var(--m-ink-secondary)] shadow-2xs transition active:scale-95"
      >
        <ArrowLeft size={14} />
        返回设置目录
      </button>
      <div className="px-0.5">
        <h1 className="text-lg font-semibold tracking-tight text-[var(--m-ink)]">{title}</h1>
        <p className="mt-0.5 text-xs text-[var(--m-ink-tertiary)]">{subtitle}</p>
      </div>
    </div>
  );
}

/**
 * Hierarchical 2-level Settings Center (`#/settings` tree index + `#/settings/:section` subpages).
 * Avoids a single monolithic wall of controls while keeping every preset and preview one tap away.
 */
export function MobileSettingsPage() {
  const navigate = useNavigate();
  const { section } = useParams<{ section?: string }>();
  const { assistantDisplayName, connection, prefs, updatePrefs } = useRemote();
  const [confirmResetOpen, setConfirmResetOpen] = useState(false);
  const resetDialogRef = useRef<HTMLDialogElement | null>(null);
  const resetTitleId = useId();

  const activeSection: SettingsSectionId | null =
    section === 'appearance' ||
    section === 'typography' ||
    section === 'buddy' ||
    section === 'interaction'
      ? section
      : null;

  useEffect(() => {
    if (activeSection === 'typography') {
      void preloadMobileFonts();
    }
  }, [activeSection]);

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

  const handleSelect = <K extends keyof typeof prefs>(key: K, value: (typeof prefs)[K]) => {
    void hapticTap('light');
    updatePrefs({ [key]: value });
  };

  const activePaletteLabel =
    MOBILE_PALETTES.find((p) => p.id === prefs.palette)?.label ?? 'Buddy 同源';
  const activeThemeLabel =
    prefs.theme === 'system' ? `跟随(${effectiveTheme === 'dark' ? '深色' : '浅色'})` : prefs.theme === 'dark' ? '深色' : '浅色';
  const activeFontLabel =
    FONT_FAMILIES.find((f) => f.id === prefs.fontFamily)?.labelZh ?? 'Inter 现代';

  // ── Tree Subpage Views ──────────────────────────────────────────────────
  if (activeSection === 'appearance') {
    return (
      <div className="mobile-scroll-pane min-h-0 flex-1 overflow-y-auto px-4 pt-3 pb-8">
        <div className="mx-auto w-full max-w-2xl space-y-4">
          <SubpageBreadcrumb
            title="主题与色彩系统"
            subtitle="深浅模式与精选调色板均支持即时无缝切换"
            onBack={() => navigate('/settings')}
          />

          {/* Live Theme Miniature Preview */}
          <section
            aria-label="实时质感预览"
            className="rounded-2xl border border-[var(--m-border)] bg-[var(--m-surface)] p-4 shadow-[var(--m-shadow-card)]"
          >
            <div className="mb-2.5 flex items-center justify-between text-xs text-[var(--m-ink-secondary)]">
              <span className="font-medium">{activePaletteLabel} · {activeThemeLabel}</span>
              <span className="rounded-full bg-[var(--m-surface-muted)] px-2 py-0.5 text-[10px]">
                实时生效
              </span>
            </div>
            <div
              className="space-y-2.5 rounded-xl border border-[var(--m-border)] bg-[var(--m-bg)] p-3.5"
              style={{ fontFamily: FONT_PREVIEW_STACKS[prefs.fontFamily] }}
            >
              <div className="flex justify-end">
                <div className="buddy-user-bubble max-w-[82%] rounded-2xl rounded-br-sm px-3 py-1.5 text-xs">
                  对比一下深浅配色和卡片对比度。
                </div>
              </div>
              <div className="text-xs leading-relaxed text-[var(--m-ink)]">
                背景、对话气泡与 <code className="rounded bg-[var(--m-inline-code-bg)] px-1 text-[11px]">行内代码</code> 已同步应用当前主题。
              </div>
            </div>
          </section>

          <section className="space-y-4 rounded-2xl border border-[var(--m-border)] bg-[var(--m-surface)] p-4">
            <div role="radiogroup" aria-label="深浅模式" className="grid grid-cols-3 gap-2">
              {THEME_MODES.map((item) => {
                const active = prefs.theme === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    onClick={() => handleSelect('theme', item.id)}
                    className={`mobile-touch-target flex flex-col gap-1.5 rounded-xl border p-2 text-left transition-transform active:scale-[0.98] ${
                      active
                        ? 'border-[var(--m-accent)] bg-[var(--m-accent-soft)]'
                        : 'border-[var(--m-border)] bg-[var(--m-bg)]'
                    }`}
                  >
                    <ThemePreviewThumb mode={item.id} />
                    <span
                      className={`px-0.5 text-xs font-medium ${
                        active ? 'text-[var(--m-accent-text)]' : 'text-[var(--m-ink-secondary)]'
                      }`}
                    >
                      {item.label}
                    </span>
                  </button>
                );
              })}
            </div>

            <div className="space-y-2 border-t border-[var(--m-border)] pt-3">
              <div className="text-xs font-medium text-[var(--m-ink-secondary)]">精选调色板</div>
              <div role="radiogroup" aria-label="界面调色板" className="space-y-2">
                {MOBILE_PALETTES.map((palette) => {
                  const active = prefs.palette === palette.id;
                  return (
                    <button
                      key={palette.id}
                      type="button"
                      role="radio"
                      aria-checked={active}
                      onClick={() => handleSelect('palette', palette.id)}
                      className={`mobile-touch-target flex w-full items-center justify-between gap-3 rounded-xl border px-3 py-2.5 text-left transition-transform active:scale-[0.99] ${
                        active
                          ? 'border-[var(--m-accent)] bg-[var(--m-accent-soft)]'
                          : 'border-[var(--m-border)] bg-[var(--m-bg)]'
                      }`}
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-2 text-xs font-semibold text-[var(--m-ink)]">
                          <span>{palette.label}</span>
                          {palette.id === 'buddy' ? (
                            <span className="rounded-full bg-[var(--m-surface-muted)] px-1.5 py-0.5 text-[10px] font-normal text-[var(--m-ink-tertiary)]">
                              桌面同源
                            </span>
                          ) : null}
                        </div>
                        <p className="mt-0.5 text-[11px] text-[var(--m-ink-tertiary)]">{palette.desc}</p>
                      </div>
                      <span className="flex shrink-0 items-center -space-x-1">
                        <span
                          className="size-4 rounded-full border border-black/15"
                          style={{ background: palette.lightSwatch }}
                        />
                        <span
                          className="size-4 rounded-full border border-white/20"
                          style={{ background: palette.darkSwatch }}
                        />
                        <span
                          className="size-4 rounded-full border border-white/25"
                          style={{ background: palette.accentSwatch }}
                        />
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          </section>
        </div>
      </div>
    );
  }

  if (activeSection === 'typography') {
    return (
      <div className="mobile-scroll-pane min-h-0 flex-1 overflow-y-auto px-4 pt-3 pb-8">
        <div className="mx-auto w-full max-w-2xl space-y-4">
          <SubpageBreadcrumb
            title="字体与阅读排版"
            subtitle="内置全量 CJK 离线可变字体，断网依然保持高清排版质感"
            onBack={() => navigate('/settings')}
          />

          <section
            aria-label="字体实时预览"
            className="rounded-2xl border border-[var(--m-border)] bg-[var(--m-surface)] p-4 shadow-[var(--m-shadow-card)]"
          >
            <div className="mb-2.5 flex items-center justify-between text-xs text-[var(--m-ink-secondary)]">
              <span className="font-medium">{activeFontLabel}</span>
              <span className="rounded-md bg-[var(--m-surface-muted)] px-2 py-0.5 font-mono text-[10px]">
                {scalePercent}%
              </span>
            </div>
            <div
              className="space-y-2.5 rounded-xl border border-[var(--m-border)] bg-[var(--m-bg)] p-3.5"
              style={{ fontFamily: FONT_PREVIEW_STACKS[prefs.fontFamily] }}
            >
              <div
                className={
                  prefs.chatStyle === 'bubble'
                    ? 'rounded-xl border border-[var(--m-border)] bg-[var(--m-surface)] p-2.5 text-xs leading-relaxed text-[var(--m-ink)]'
                    : 'text-xs leading-relaxed text-[var(--m-ink)]'
                }
              >
                中英文混排示例：Buddy Mobile supports variable typography with crisp contrast & 100% offline Chinese glyphs.
              </div>
            </div>
          </section>

          <section className="space-y-4 rounded-2xl border border-[var(--m-border)] bg-[var(--m-surface)] p-4">
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-[var(--m-ink-secondary)]">选择字体族</span>
              <span className="rounded-full bg-[var(--m-accent-soft)] px-2 py-0.5 text-[10px] font-medium text-[var(--m-accent-text)]">
                CJK 离线内置
              </span>
            </div>

            <div role="radiogroup" aria-label="字体族" className="grid grid-cols-2 gap-2">
              {FONT_FAMILIES.map((font) => {
                const active = prefs.fontFamily === font.id;
                return (
                  <button
                    key={font.id}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    onClick={() => handleSelect('fontFamily', font.id)}
                    className={`mobile-touch-target flex flex-col items-start justify-between gap-1 rounded-xl border px-3 py-2.5 text-left transition-transform active:scale-[0.98] ${
                      active
                        ? 'border-[var(--m-accent)] bg-[var(--m-accent-soft)]'
                        : 'border-[var(--m-border)] bg-[var(--m-bg)]'
                    }`}
                  >
                    <span
                      className="text-sm font-medium text-[var(--m-ink)]"
                      style={{ fontFamily: FONT_PREVIEW_STACKS[font.id] }}
                    >
                      {font.sample}
                    </span>
                    <span
                      className={`text-[11px] ${
                        active ? 'font-medium text-[var(--m-accent-text)]' : 'text-[var(--m-ink-tertiary)]'
                      }`}
                    >
                      {font.labelZh}
                    </span>
                  </button>
                );
              })}
            </div>

            <div className="space-y-2 border-t border-[var(--m-border)] pt-3">
              <div className="flex items-center justify-between text-xs">
                <span className="font-medium text-[var(--m-ink-secondary)]">阅读字号</span>
                <span className="font-mono text-[11px] text-[var(--m-ink-tertiary)]">
                  当前 {scalePercent}%
                </span>
              </div>
              <div
                role="radiogroup"
                aria-label="阅读字号"
                className="grid grid-cols-4 gap-1.5 rounded-xl bg-[var(--m-surface-muted)] p-1"
              >
                {FONT_SCALES.map((scale) => {
                  const active = prefs.fontScale === scale.id;
                  return (
                    <button
                      key={scale.id}
                      type="button"
                      role="radio"
                      aria-checked={active}
                      onClick={() => handleSelect('fontScale', scale.id)}
                      className={`mobile-touch-target rounded-lg px-2 py-1.5 text-xs ${
                        active
                          ? 'bg-[var(--m-surface)] font-semibold text-[var(--m-ink)] shadow-xs'
                          : 'text-[var(--m-ink-secondary)]'
                      }`}
                    >
                      <div>{scale.labelZh}</div>
                      <div className="text-[10px] text-[var(--m-ink-tertiary)]">{scale.percent}%</div>
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="space-y-1.5 border-t border-[var(--m-border)] pt-3">
              <span className="text-xs font-medium text-[var(--m-ink-secondary)]">助手回复排版</span>
              <div
                role="radiogroup"
                aria-label="助手回复排版"
                className="grid grid-cols-2 gap-1.5 rounded-xl bg-[var(--m-surface-muted)] p-1"
              >
                <button
                  type="button"
                  role="radio"
                  aria-checked={prefs.chatStyle === 'buddy'}
                  onClick={() => handleSelect('chatStyle', 'buddy')}
                  className={`mobile-touch-target rounded-lg px-2.5 py-2 text-xs ${
                    prefs.chatStyle === 'buddy'
                      ? 'bg-[var(--m-surface)] font-semibold text-[var(--m-ink)] shadow-xs'
                      : 'text-[var(--m-ink-secondary)]'
                  }`}
                >
                  无框编排（桌面同源）
                </button>
                <button
                  type="button"
                  role="radio"
                  aria-checked={prefs.chatStyle === 'bubble'}
                  onClick={() => handleSelect('chatStyle', 'bubble')}
                  className={`mobile-touch-target rounded-lg px-2.5 py-2 text-xs ${
                    prefs.chatStyle === 'bubble'
                      ? 'bg-[var(--m-surface)] font-semibold text-[var(--m-ink)] shadow-xs'
                      : 'text-[var(--m-ink-secondary)]'
                  }`}
                >
                  柔和卡片气泡
                </button>
              </div>
            </div>
          </section>
        </div>
      </div>
    );
  }

  if (activeSection === 'buddy') {
    return (
      <div className="mobile-scroll-pane min-h-0 flex-1 overflow-y-auto px-4 pt-3 pb-8">
        <div className="mx-auto w-full max-w-2xl space-y-4">
          <SubpageBreadcrumb
            title="桌宠与动态互动"
            subtitle="自定义顶部小熊圆章形象、微动画和倾听反馈"
            onBack={() => navigate('/settings')}
          />

          <section className="flex flex-col items-center rounded-2xl border border-[var(--m-border)] bg-[var(--m-surface)] py-5 text-center shadow-[var(--m-shadow-card)]">
            <div className="flex size-20 items-center justify-center overflow-hidden rounded-full border border-[var(--m-border)] bg-[var(--m-bg)] shadow-xs">
              <MobileBuddyMark
                size="lg"
                phase="idle"
                animated={prefs.buddyAnimated}
                showAura={false}
                showShadow={false}
                interactive
              />
            </div>
            <div className="-mt-2.5 rounded-2xl border border-[var(--m-border)] bg-[var(--m-surface-muted)] px-3.5 py-0.5 text-xs font-semibold text-[var(--m-ink)] shadow-2xs">
              {assistantDisplayName}
            </div>
            <p className="mt-2.5 text-xs text-[var(--m-ink-tertiary)]">
              轻拍小熊可触发互动反馈，点击名字胶囊可查看实时任务
            </p>
          </section>

          <section className="divide-y divide-[var(--m-border)] rounded-2xl border border-[var(--m-border)] bg-[var(--m-surface)] px-4">
            <SettingSwitchRow
              title="顶端圆形桌宠陪伴"
              description="在顶栏居中圆形徽章中显示可轻拍互动的小熊桌宠"
              checked={prefs.buddyVisible}
              onToggle={() => handleSelect('buddyVisible', !prefs.buddyVisible)}
            />
            <SettingSwitchRow
              title="桌宠微动画表情"
              description="开启思考、执行、开心拍头等 WebP 动态表情（省电模式下可关闭）"
              checked={prefs.buddyAnimated}
              disabled={!prefs.buddyVisible}
              onToggle={() => handleSelect('buddyAnimated', !prefs.buddyAnimated)}
            />
            <SettingSwitchRow
              title="倾听姿态与气泡提示"
              description="输入文字时桌宠轻微倾身倾听，并在拍头时弹出心情气泡"
              checked={prefs.buddyBubbles}
              disabled={!prefs.buddyVisible}
              onToggle={() => handleSelect('buddyBubbles', !prefs.buddyBubbles)}
            />
          </section>
        </div>
      </div>
    );
  }

  if (activeSection === 'interaction') {
    return (
      <div className="mobile-scroll-pane min-h-0 flex-1 overflow-y-auto px-4 pt-3 pb-8">
        <div className="mx-auto w-full max-w-2xl space-y-4">
          <SubpageBreadcrumb
            title="导航、输入与交互手感"
            subtitle="路由菜单样式、发送快捷键、语音习惯与触感反馈"
            onBack={() => navigate('/settings')}
          />

          <section className="space-y-4 rounded-2xl border border-[var(--m-border)] bg-[var(--m-surface)] p-4">
            <div className="space-y-1.5">
              <span className="text-xs font-medium text-[var(--m-ink-secondary)]">路由菜单栏形态</span>
              <div
                role="radiogroup"
                aria-label="菜单栏形态"
                className="grid grid-cols-2 gap-1.5 rounded-xl bg-[var(--m-surface-muted)] p-1"
              >
                <button
                  type="button"
                  role="radio"
                  aria-checked={prefs.navMode === 'drawer'}
                  onClick={() => handleSelect('navMode', 'drawer')}
                  className={`mobile-touch-target rounded-lg px-2 py-2 text-xs ${
                    prefs.navMode === 'drawer'
                      ? 'bg-[var(--m-surface)] font-semibold text-[var(--m-ink)] shadow-xs'
                      : 'text-[var(--m-ink-secondary)]'
                  }`}
                >
                  沉浸手势抽屉
                </button>
                <button
                  type="button"
                  role="radio"
                  aria-checked={prefs.navMode === 'dock'}
                  onClick={() => handleSelect('navMode', 'dock')}
                  className={`mobile-touch-target rounded-lg px-2 py-2 text-xs ${
                    prefs.navMode === 'dock'
                      ? 'bg-[var(--m-surface)] font-semibold text-[var(--m-ink)] shadow-xs'
                      : 'text-[var(--m-ink-secondary)]'
                  }`}
                >
                  底部悬浮导航
                </button>
              </div>
            </div>

            <div className="space-y-1.5 border-t border-[var(--m-border)] pt-3">
              <span className="text-xs font-medium text-[var(--m-ink-secondary)]">回车键行为</span>
              <div
                role="radiogroup"
                aria-label="回车键行为"
                className="grid grid-cols-2 gap-1.5 rounded-xl bg-[var(--m-surface-muted)] p-1"
              >
                <button
                  type="button"
                  role="radio"
                  aria-checked={prefs.enterBehavior === 'send'}
                  onClick={() => handleSelect('enterBehavior', 'send')}
                  className={`mobile-touch-target rounded-lg px-2 py-2 text-xs ${
                    prefs.enterBehavior === 'send'
                      ? 'bg-[var(--m-surface)] font-semibold text-[var(--m-ink)] shadow-xs'
                      : 'text-[var(--m-ink-secondary)]'
                  }`}
                >
                  回车发送
                </button>
                <button
                  type="button"
                  role="radio"
                  aria-checked={prefs.enterBehavior === 'newline'}
                  onClick={() => handleSelect('enterBehavior', 'newline')}
                  className={`mobile-touch-target rounded-lg px-2 py-2 text-xs ${
                    prefs.enterBehavior === 'newline'
                      ? 'bg-[var(--m-surface)] font-semibold text-[var(--m-ink)] shadow-xs'
                      : 'text-[var(--m-ink-secondary)]'
                  }`}
                >
                  回车换行
                </button>
              </div>
            </div>
          </section>

          <section className="divide-y divide-[var(--m-border)] rounded-2xl border border-[var(--m-border)] bg-[var(--m-surface)] px-4">
            <SettingSwitchRow
              title="原生触感震动反馈"
              description="发送消息、轻拍桌宠或批准操作时提供微妙震动回馈"
              checked={prefs.hapticsEnabled}
              onToggle={() => handleSelect('hapticsEnabled', !prefs.hapticsEnabled)}
            />
            <SettingSwitchRow
              title="语音转写后自动发送"
              description="按住麦克风说话松手完成转写后立即发给电脑，无需再次点击发送"
              checked={prefs.autoSendVoice}
              onToggle={() => handleSelect('autoSendVoice', !prefs.autoSendVoice)}
            />
            <SettingSwitchRow
              title="后台保活与长任务唤醒"
              description="运行定时与耗时任务时保持本地加密通道心跳活跃"
              checked={prefs.keepAliveEnabled}
              onToggle={() => handleSelect('keepAliveEnabled', !prefs.keepAliveEnabled)}
            />
          </section>
        </div>
      </div>
    );
  }

  // ── Root Tree Directory Menu (`#/settings`) ─────────────────────────────
  const treeItems: readonly {
    id: SettingsSectionId;
    title: string;
    subtitle: string;
    value: string;
    icon: typeof Palette;
  }[] = [
    {
      id: 'appearance',
      title: '主题与色彩系统',
      subtitle: '浅色 / 深色模式、Buddy 同源与黑曜石配色',
      value: `${activePaletteLabel} · ${activeThemeLabel}`,
      icon: Palette,
    },
    {
      id: 'typography',
      title: '字体与阅读排版',
      subtitle: '6 款离线 CJK 字体、字号比例与对话呈现方式',
      value: `${activeFontLabel} · ${scalePercent}%`,
      icon: Type,
    },
    {
      id: 'buddy',
      title: '桌宠与动态互动',
      subtitle: '顶栏小熊圆章形象、微表情动画与倾听姿态',
      value: prefs.buddyVisible ? (prefs.buddyAnimated ? '动态陪伴' : '静态显示') : '已隐藏',
      icon: Sparkles,
    },
    {
      id: 'interaction',
      title: '导航、键盘与语音',
      subtitle: '手势抽屉 / 悬浮栏、回车行为、震动与语音习惯',
      value: `${prefs.navMode === 'drawer' ? '手势抽屉' : '底部栏'} · ${prefs.enterBehavior === 'send' ? '回车发送' : '换行'}`,
      icon: SlidersHorizontal,
    },
  ];

  return (
    <div className="mobile-scroll-pane min-h-0 flex-1 overflow-y-auto px-4 pt-3 pb-8">
      <div className="mx-auto w-full max-w-2xl space-y-4">
        <header className="px-0.5">
          <h1 className="text-lg font-semibold tracking-tight text-[var(--m-ink)]">设置</h1>
          <p className="mt-0.5 text-xs text-[var(--m-ink-tertiary)]">
            选择分类进入配置项，所有修改均即时生效
          </p>
        </header>

        {/* Hierarchical Tree Menu */}
        <nav
          aria-label="设置分类目录"
          className="divide-y divide-[var(--m-border)] overflow-hidden rounded-2xl border border-[var(--m-border)] bg-[var(--m-surface)] shadow-[var(--m-shadow-card)]"
        >
          {treeItems.map((item) => {
            const Icon = item.icon;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  void hapticTap('light');
                  navigate(`/settings/${item.id}`);
                }}
                className="mobile-touch-target flex w-full items-center justify-between gap-3 px-4 py-3.5 text-left transition hover:bg-[var(--m-surface-hover)] active:bg-[var(--m-surface-hover)]"
              >
                <div className="flex min-w-0 items-center gap-3">
                  <span className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-[var(--m-accent-soft)] text-[var(--m-accent-text)]">
                    <Icon size={17} />
                  </span>
                  <div className="min-w-0">
                    <div className="text-sm font-medium text-[var(--m-ink)]">{item.title}</div>
                    <p className="mt-0.5 truncate text-[11px] text-[var(--m-ink-tertiary)]">
                      {item.subtitle}
                    </p>
                  </div>
                </div>
                <div className="flex shrink-0 items-center gap-1.5">
                  <span className="max-w-[110px] truncate text-xs text-[var(--m-ink-secondary)]">
                    {item.value}
                  </span>
                  <ChevronRight size={16} className="text-[var(--m-ink-quaternary)]" />
                </div>
              </button>
            );
          })}
        </nav>

        {/* Host Connection Entry */}
        <section className="overflow-hidden rounded-2xl border border-[var(--m-border)] bg-[var(--m-surface)] shadow-[var(--m-shadow-card)]">
          <button
            type="button"
            onClick={() => {
              void hapticTap('light');
              navigate('/host');
            }}
            className="mobile-touch-target flex w-full items-center justify-between gap-3 px-4 py-3.5 text-left transition hover:bg-[var(--m-surface-hover)]"
          >
            <div className="flex min-w-0 items-center gap-3">
              <span className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-[var(--m-surface-muted)] text-[var(--m-ink-secondary)]">
                <Monitor size={17} />
              </span>
              <div className="min-w-0">
                <div className="text-sm font-medium text-[var(--m-ink)]">电脑主机与连接</div>
                <p className="mt-0.5 truncate text-[11px] text-[var(--m-ink-tertiary)]">
                  {connection.host?.hostName || '未配对主机'} · 管理直连地址、中继与安全解绑
                </p>
              </div>
            </div>
            <ChevronRight size={16} className="shrink-0 text-[var(--m-ink-quaternary)]" />
          </button>
        </section>

        {/* Subtle Reset Trigger */}
        <button
          type="button"
          onClick={() => {
            void hapticTap('light');
            setConfirmResetOpen(true);
          }}
          className="mobile-touch-target inline-flex w-full items-center justify-center gap-2 rounded-2xl border border-[var(--m-border)] bg-[var(--m-surface)] px-4 py-3 text-xs font-medium text-[var(--m-ink-secondary)] transition active:scale-[0.99]"
        >
          <RotateCcw size={14} />
          恢复默认外观与通用配置
        </button>
      </div>

      {/* Native confirmation modal for reset defaults */}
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
        className="m-auto w-[min(92vw,380px)] rounded-2xl border border-[var(--m-border)] bg-[var(--m-surface)] p-5 text-[var(--m-ink)] shadow-[var(--m-shadow-popover)] backdrop:bg-black/45"
      >
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 id={resetTitleId} className="text-base font-semibold">
              恢复默认配置？
            </h2>
            <p className="mt-1.5 text-xs leading-relaxed text-[var(--m-ink-secondary)]">
              将还原为 Buddy 同源外观、Inter 字体、100% 字号、沉浸抽屉与默认交互偏好（不会解除电脑配对）。
            </p>
          </div>
          <button
            type="button"
            aria-label="关闭弹窗"
            onClick={() => setConfirmResetOpen(false)}
            className="inline-flex size-8 shrink-0 items-center justify-center rounded-full text-[var(--m-ink-tertiary)]"
          >
            <X size={16} />
          </button>
        </div>
        <div className="mt-5 flex justify-end gap-2">
          <button
            type="button"
            onClick={() => setConfirmResetOpen(false)}
            className="mobile-touch-target rounded-xl border border-[var(--m-border)] px-4 text-xs font-medium text-[var(--m-ink-secondary)]"
          >
            取消
          </button>
          <button
            type="button"
            onClick={() => {
              void hapticTap('medium');
              updatePrefs(DEFAULT_MOBILE_PREFS);
              setConfirmResetOpen(false);
            }}
            className="buddy-send-button mobile-touch-target rounded-xl px-4 text-xs font-semibold"
          >
            确认恢复
          </button>
        </div>
      </dialog>
    </div>
  );
}
