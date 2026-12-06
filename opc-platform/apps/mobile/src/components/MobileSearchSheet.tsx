import { useEffect, useId, useMemo, useRef, useState } from 'react';
import {
  FileText,
  FolderOpen,
  Lightbulb,
  Loader2,
  MessageCircle,
  Search,
  Settings,
  X,
} from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import type { ChatSearchPage, ChatSearchResult } from '@opc/shared/ipc';
import { useRemote } from '../app/RemoteContext';
import { hapticTap } from '../native/androidBridge';
import { useMobileI18n } from '../shared/mobileI18n';
import { MOBILE_IDEAS } from '../shared/mobileIdeasCatalog';

interface MobileSearchSheetProps {
  open: boolean;
  onClose: () => void;
}

const SETTING_SHORTCUTS = [
  {
    titleZh: '外观与主题',
    titleEn: 'Appearance',
    subtitleZh: '7 套气泡主题、桌宠尺寸与深浅模式',
    subtitleEn: '7 chat themes, Buddy avatar size & light/dark mode',
    path: '/settings/appearance',
  },
  {
    titleZh: '语言与地区',
    titleEn: 'Language & Region',
    subtitleZh: '界面语言与语音识别语言偏好',
    subtitleEn: 'Interface language & speech recognition preference',
    path: '/settings/language',
  },
  {
    titleZh: '字体与排版',
    titleEn: 'Typography & Layout',
    subtitleZh: '字体、字号、时间戳与消息密度',
    subtitleEn: 'Fonts, size, timestamps & message density',
    path: '/settings/typography',
  },
  {
    titleZh: '语音与输入',
    titleEn: 'Voice & Input',
    subtitleZh: '语音识别引擎、自动滚动与回车行为',
    subtitleEn: 'Speech engine, auto-scroll & Enter key behavior',
    path: '/settings/interaction',
  },
  {
    titleZh: '通知与后台',
    titleEn: 'Notifications & Navigation',
    subtitleZh: '推送开关、仅确认提醒与底部导航形态',
    subtitleEn: 'Alerts, approval-only filter & navigation mode',
    path: '/settings/notifications',
  },
  {
    titleZh: '电脑主机与连接',
    titleEn: 'Host & Connection',
    subtitleZh: '局域网直连、中继配置与设备解绑',
    subtitleEn: 'LAN direct, relay & paired computer details',
    path: '/host',
  },
  {
    titleZh: '存储与数据安全',
    titleEn: 'Storage & Privacy',
    subtitleZh: '媒体自动加载、缓存清理与加密信息',
    subtitleEn: 'Media auto-load, cache cleanup & encryption',
    path: '/settings/data',
  },
] as const;

export function MobileSearchSheet({ open, onClose }: MobileSearchSheetProps) {
  const navigate = useNavigate();
  const { bridge, connection, chatSnapshot, tasks } = useRemote();
  const { isEn, t } = useMobileI18n();
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const titleId = useId();

  const [query, setQuery] = useState('');
  const [msgLoading, setMsgLoading] = useState(false);
  const [msgResults, setMsgResults] = useState<ChatSearchResult[]>([]);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open) {
      if (!dialog.open) dialog.showModal();
      const timer = window.setTimeout(() => inputRef.current?.focus(), 40);
      return () => window.clearTimeout(timer);
    } else if (dialog.open) {
      dialog.close();
      setQuery('');
      setMsgResults([]);
    }
    return undefined;
  }, [open]);

  const trimmed = query.trim();

  // Debounced server-side message search when connected.
  useEffect(() => {
    if (!open || !trimmed || connection.phase !== 'connected') {
      setMsgResults([]);
      setMsgLoading(false);
      return undefined;
    }
    let alive = true;
    setMsgLoading(true);
    const timer = window.setTimeout(() => {
      void bridge
        .call<ChatSearchPage>('chat.searchMessages', { query: trimmed, limit: 12 })
        .then((page) => {
          if (alive) setMsgResults(Array.isArray(page?.results) ? page.results : []);
        })
        .catch(() => {
          if (alive) setMsgResults([]);
        })
        .finally(() => {
          if (alive) setMsgLoading(false);
        });
    }, 260);
    return () => {
      alive = false;
      window.clearTimeout(timer);
    };
  }, [bridge, connection.phase, open, trimmed]);

  const lower = trimmed.toLowerCase();

  const matchedIdeas = useMemo(() => {
    if (!lower) return MOBILE_IDEAS.slice(0, 3);
    return MOBILE_IDEAS.filter(
      (item) =>
        item.titleZh.toLowerCase().includes(lower) ||
        item.titleEn.toLowerCase().includes(lower) ||
        item.descZh.toLowerCase().includes(lower) ||
        item.descEn.toLowerCase().includes(lower),
    ).slice(0, 5);
  }, [lower]);

  const matchedArtifacts = useMemo(() => {
    const items: Array<{ key: string; name: string; subtitle: string; target: string }> = [];
    const seen = new Set<string>();
    for (const task of tasks) {
      for (const art of task.artifacts) {
        const name = art.relPath.split(/[\\/]/).pop() || art.relPath;
        const key = `${task.id}:${art.relPath}`;
        if (seen.has(key)) continue;
        seen.add(key);
        if (!lower || name.toLowerCase().includes(lower) || task.title.toLowerCase().includes(lower)) {
          items.push({ key, name, subtitle: task.title, target: '/library' });
        }
      }
    }
    for (const msg of chatSnapshot?.conversations[0]?.messages ?? []) {
      for (const att of msg.attachments ?? []) {
        const key = `att:${att.id}`;
        if (seen.has(key)) continue;
        seen.add(key);
        if (!lower || att.name.toLowerCase().includes(lower)) {
          items.push({ key, name: att.name, subtitle: t('对话附件', 'Chat attachment'), target: '/library' });
        }
      }
    }
    return items.slice(0, 6);
  }, [chatSnapshot?.conversations, lower, t, tasks]);

  const matchedSettings = useMemo(() => {
    if (!lower) return SETTING_SHORTCUTS.slice(0, 3);
    return SETTING_SHORTCUTS.filter(
      (s) =>
        s.titleZh.toLowerCase().includes(lower) ||
        s.titleEn.toLowerCase().includes(lower) ||
        s.subtitleZh.toLowerCase().includes(lower) ||
        s.subtitleEn.toLowerCase().includes(lower),
    );
  }, [lower]);

  const go = (to: string) => {
    void hapticTap('light');
    onClose();
    navigate(to);
  };

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={titleId}
      {...({ closedby: 'any' } as Record<string, string>)}
      onClose={() => {
        if (dialogRef.current) dialogRef.current.returnValue = '';
        onClose();
      }}
      className="m-sheet max-h-[90dvh] bg-[var(--m-settings-bg)]"
    >
      <div className="flex max-h-[90dvh] flex-col">
        <div className="shrink-0 px-4 pt-4 pb-3">
          <h2 id={titleId} className="sr-only">
            {t('全局搜索', 'Global search')}
          </h2>
          <div className="flex items-center gap-2">
            <div className="flex h-11 min-w-0 flex-1 items-center gap-2 rounded-full bg-[var(--m-surface)] px-4 shadow-[var(--m-shadow-card)]">
              <Search size={17} className="shrink-0 text-[var(--m-ink-tertiary)]" />
              <input
                ref={inputRef}
                type="search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder={t('搜索消息、灵感、文件或设置…', 'Search chats, ideas, files, or settings…')}
                aria-label={t('搜索消息、灵感、文件或设置', 'Search chats, ideas, files, or settings')}
                className="min-w-0 flex-1 bg-transparent text-[15px] text-[var(--m-ink)] placeholder:text-[var(--m-ink-quaternary)] outline-none"
              />
              {query ? (
                <button
                  type="button"
                  aria-label={t('清空', 'Clear')}
                  onClick={() => setQuery('')}
                  className="inline-flex size-6 items-center justify-center rounded-full text-[var(--m-ink-tertiary)]"
                >
                  <X size={14} />
                </button>
              ) : null}
            </div>
            <button
              type="button"
              onClick={onClose}
              className="mobile-touch-target shrink-0 px-2 text-[14px] font-medium text-[var(--m-ink-secondary)]"
            >
              {t('取消', 'Cancel')}
            </button>
          </div>
        </div>

        <div className="m-scroll min-h-0 flex-1 space-y-4 overflow-y-auto px-4 pb-6">
          {trimmed ? (
            <div>
              <div className="mb-1.5 flex items-center gap-2 px-1 text-[12px] font-medium text-[var(--m-ink-tertiary)]">
                <span>{t('历史消息', 'Messages')}</span>
                {msgLoading ? <Loader2 size={12} className="animate-spin" /> : null}
              </div>
              {msgResults.length > 0 ? (
                <div className="m-muse-card m-muse-card-divided">
                  {msgResults.map((hit) => (
                    <button
                      key={`${hit.conversationId}:${hit.message.id}`}
                      type="button"
                      onClick={() => go('/chat')}
                      className="flex w-full items-start gap-3 px-4 py-3 text-left active:bg-[var(--m-surface-hover)]"
                    >
                      <MessageCircle size={17} className="mt-0.5 shrink-0 text-[var(--m-ink-tertiary)]" />
                      <div className="min-w-0 flex-1">
                        <div className="line-clamp-2 text-[14px] text-[var(--m-ink)]">
                          {hit.message.text ||
                            hit.message.content
                              ?.map((b) => (b.type === 'markdown' ? b.text : ''))
                              .join(' ') ||
                            t('多媒体消息', 'Media message')}
                        </div>
                        <div className="mt-0.5 text-[11.5px] text-[var(--m-ink-tertiary)]">
                          {hit.message.senderName} · {hit.message.timestamp}
                        </div>
                      </div>
                    </button>
                  ))}
                </div>
              ) : !msgLoading ? (
                <div className="m-muse-card px-4 py-3 text-xs text-[var(--m-ink-tertiary)]">
                  {connection.phase === 'connected'
                    ? t('未找到匹配的历史消息', 'No matching messages')
                    : t('连接电脑后可检索完整历史消息', 'Connect to desktop to search full chat history')}
                </div>
              ) : null}
            </div>
          ) : null}

          {matchedIdeas.length > 0 ? (
            <div>
              <div className="mb-1.5 px-1 text-[12px] font-medium text-[var(--m-ink-tertiary)]">
                {trimmed ? t('匹配灵感', 'Matching ideas') : t('推荐灵感', 'Featured ideas')}
              </div>
              <div className="m-muse-card m-muse-card-divided">
                {matchedIdeas.map((idea) => (
                  <button
                    key={idea.id}
                    type="button"
                    onClick={() => go(`/ideas?idea=${encodeURIComponent(idea.id)}`)}
                    className="flex w-full items-start gap-3 px-4 py-3 text-left active:bg-[var(--m-surface-hover)]"
                  >
                    <Lightbulb size={17} className="mt-0.5 shrink-0 text-[var(--m-action-link)]" />
                    <div className="min-w-0 flex-1">
                      <div className="line-clamp-1 text-[14.5px] font-medium text-[var(--m-ink)]">
                        {isEn ? idea.titleEn : idea.titleZh}
                      </div>
                      <div className="line-clamp-1 text-[11.5px] text-[var(--m-ink-tertiary)]">
                        {isEn ? idea.descEn : idea.descZh}
                      </div>
                    </div>
                  </button>
                ))}
              </div>
            </div>
          ) : null}

          {matchedArtifacts.length > 0 ? (
            <div>
              <div className="mb-1.5 px-1 text-[12px] font-medium text-[var(--m-ink-tertiary)]">
                {trimmed ? t('产出文件与附件', 'Matching files') : t('近期文件', 'Recent files')}
              </div>
              <div className="m-muse-card m-muse-card-divided">
                {matchedArtifacts.map((item) => (
                  <button
                    key={item.key}
                    type="button"
                    onClick={() => go(item.target)}
                    className="flex w-full items-center gap-3 px-4 py-3 text-left active:bg-[var(--m-surface-hover)]"
                  >
                    {item.subtitle === t('对话附件', 'Chat attachment') ? (
                      <FolderOpen size={17} className="shrink-0 text-[var(--m-ink-tertiary)]" />
                    ) : (
                      <FileText size={17} className="shrink-0 text-[var(--m-ink-tertiary)]" />
                    )}
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-[14.5px] font-medium text-[var(--m-ink)]">
                        {item.name}
                      </div>
                      <div className="truncate text-[11.5px] text-[var(--m-ink-tertiary)]">
                        {item.subtitle}
                      </div>
                    </div>
                  </button>
                ))}
              </div>
            </div>
          ) : null}

          {matchedSettings.length > 0 ? (
            <div>
              <div className="mb-1.5 px-1 text-[12px] font-medium text-[var(--m-ink-tertiary)]">
                {t('功能与设置', 'Settings')}
              </div>
              <div className="m-muse-card m-muse-card-divided">
                {matchedSettings.map((item) => (
                  <button
                    key={item.path}
                    type="button"
                    onClick={() => go(item.path)}
                    className="flex w-full items-center gap-3 px-4 py-3 text-left active:bg-[var(--m-surface-hover)]"
                  >
                    <Settings size={17} className="shrink-0 text-[var(--m-ink-tertiary)]" />
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-[14.5px] font-medium text-[var(--m-ink)]">
                        {isEn ? item.titleEn : item.titleZh}
                      </div>
                      <div className="truncate text-[11.5px] text-[var(--m-ink-tertiary)]">
                        {isEn ? item.subtitleEn : item.subtitleZh}
                      </div>
                    </div>
                  </button>
                ))}
              </div>
            </div>
          ) : null}
        </div>
      </div>
    </dialog>
  );
}
