import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import { formatFileSize, getFileIconForPath } from '@opc/shared/fileIcons';
import {
  ArtifactFileButton,
  groupChatContentBlocks,
  RemoteAttachmentMedia,
} from '../components/MessageBlocks';
import {
  computeComposerMultiline,
  MobileComposer,
  shouldSubmitComposerKey,
} from '../components/MobileComposer';
import { describeMicrophoneError, encodeBytesToBase64 } from '../native/mobilePcmCapture';
import { HostSettingsPage } from '../pages/HostSettingsPage';
import { MobileIdeasPage } from '../pages/MobileIdeasPage';
import { getLibraryMenuCopy, MobileLibraryPage } from '../pages/MobileLibraryPage';
import { MobileSettingsPage } from '../pages/MobileSettingsPage';
import { DEFAULT_MOBILE_PREFS, type MobileLanguage } from '../styles/mobileAppearance';
import { DocPreviewDialog, isMarkdownPreviewFile } from './DocPreviewDialog';
import { formatMediaDuration } from './mobileFileActions';
import { getCachedMediaUrl, mediaUrlCache, setCachedMediaUrl } from './mediaUrlCache';
import { MobileFileIcon } from './MobileFileIcon';
import { MobileLibraryDeleteDialog } from './MobileLibraryDeleteDialog';
import { MobileMediaPreviewDialog } from './MobileMediaPreviewDialog';
import {
  SettingsLinkRow,
  SettingsPageScaffold,
  SettingsRadioRow,
  SettingsSectionGroup,
  SettingsSelectRow,
} from './SettingsListPrimitives';

const remoteMockState = {
  keyboardOpen: false,
  language: 'system' as MobileLanguage,
};

vi.mock('../app/RemoteContext', () => ({
  useBuddyListening: () => false,
  useRemote: () => ({
    bridge: {
      call: vi.fn(async () => ({})),
      on: vi.fn(() => () => undefined),
      getState: () => ({ activeEndpoint: { httpBaseUrl: 'http://127.0.0.1:18790' } }),
      resolveAssetUrl: (u: string) => u,
      reconnectNow: vi.fn(),
    },
    connection: {
      phase: 'connected',
      tier: 'standard',
      rttMs: 12,
      host: { hostId: 'host-mac-1', hostName: 'MacBook Pro', endpoints: [] },
    },
    chatSnapshot: {
      conversations: [
        {
          id: 'conv-1',
          title: 'Buddy',
          kind: 'dm',
          lastMessage: '',
          timestamp: '',
          memberIds: [],
          messages: [],
        },
      ],
      activityByConversation: {},
      hasOlderMessagesByConversation: {},
    },
    tasks: [
      {
        id: 'task-1',
        title: '整理季度分析报告',
        brief: '汇总本周数据并输出摘要',
        deliverableSpec: '',
        assigneeId: 'w-1',
        assigneeName: '小助手',
        priority: 'P2',
        labels: [],
        blockedBy: [],
        isReview: false,
        depth: 0,
        childCount: 0,
        estTokens: 0,
        acceptanceCommand: [],
        acceptanceTemplate: { kind: 'none' },
        status: 'running',
        workspaceRelPath: 'tasks/t1',
        createdAt: Date.now(),
        updatedAt: Date.now(),
        artifacts: [
          {
            id: 'art-1',
            relPath: 'output/summary.md',
            bytes: 2048,
            sha256: 'abc',
          },
          {
            id: 'art-2',
            relPath: 'output/demo.mp4',
            bytes: 102400,
            sha256: 'def',
          },
        ],
        attempts: 1,
        tokensUsed: 1200,
        costUsd: 0,
        steps: [],
      },
    ],
    assistantDisplayName: 'Buddy',
    progress: null,
    keyboardOpen: remoteMockState.keyboardOpen,
    prefs: { ...DEFAULT_MOBILE_PREFS, language: remoteMockState.language },
    updatePrefs: vi.fn(),
    refreshChat: vi.fn(async () => undefined),
    refreshTasks: vi.fn(async () => undefined),
    signalBuddyTyping: vi.fn(),
    signalBuddySent: vi.fn(),
  }),
}));

describe('mobile file icons, markdown preview, Meta Muse settings primitives, and workstation pages', () => {
  it('renders identical SVG file icons as desktop for diverse extensions', () => {
    for (const fileName of ['report.pdf', 'notes.md', 'metrics.xlsx', 'slides.pptx', 'app.tsx']) {
      const html = renderToStaticMarkup(<MobileFileIcon fileName={fileName} />);
      expect(html).toContain('<svg');
      expect(html).toContain(getFileIconForPath(fileName));
    }
  });

  it('recognizes markdown documents by extension or filename case-insensitively', () => {
    expect(isMarkdownPreviewFile('.md', 'README.txt')).toBe(true);
    expect(isMarkdownPreviewFile('markdown', 'doc')).toBe(true);
    expect(isMarkdownPreviewFile('', 'PLAN.MD')).toBe(true);
    expect(isMarkdownPreviewFile('.mdx', 'guide.mdx')).toBe(true);
    expect(isMarkdownPreviewFile('.ts', 'index.ts')).toBe(false);
    expect(isMarkdownPreviewFile('.txt', 'readme.txt')).toBe(false);
  });

  it('renders Meta Muse rounded-card settings primitives with floating back button, select row, and circular radio', () => {
    const html = renderToStaticMarkup(
      <SettingsPageScaffold title="设置" onBack={() => undefined}>
        <SettingsSectionGroup label="外观">
          <SettingsLinkRow title="外观与主题" value="Buddy 天青" onClick={() => undefined} />
          <SettingsSelectRow title="尺寸" value="大" onClick={() => undefined} />
          <div role="radiogroup">
            <SettingsRadioRow title="跟随系统" selected onSelect={() => undefined} />
            <SettingsRadioRow title="浅色" selected={false} onSelect={() => undefined} />
          </div>
        </SettingsSectionGroup>
      </SettingsPageScaffold>,
    );
    expect(html).toContain('>设置<');
    expect(html).toContain('m-float-btn');
    expect(html).toContain('m-muse-card');
    expect(html).toContain('m-muse-card-divided');
    expect(html).toContain('whitespace-nowrap');
    expect(html).toContain('外观与主题');
    expect(html).toContain('Buddy 天青');
    expect(html).toContain('尺寸');
    expect(html).toContain('跟随系统');
    expect(html).toContain('aria-checked="true"');
    expect(html).toContain('aria-checked="false"');
  });

  it('renders Meta Muse settings hub and live-preview appearance subpage cleanly', () => {
    const hubHtml = renderToStaticMarkup(
      <MemoryRouter initialEntries={['/settings']}>
        <Routes>
          <Route path="/settings" element={<MobileSettingsPage />} />
        </Routes>
      </MemoryRouter>,
    );
    expect(hubHtml).toContain('对话上下文');
    expect(hubHtml).toContain('整理压缩上下文');
    expect(hubHtml).toContain('外观与主题');
    expect(hubHtml).toContain('语言与地区');
    expect(hubHtml).toContain('通知与后台');
    expect(hubHtml).toContain('存储与数据安全');
    expect(hubHtml).toContain('电脑主机与连接');

    const appearHtml = renderToStaticMarkup(
      <MemoryRouter initialEntries={['/settings/appearance']}>
        <Routes>
          <Route path="/settings/:section" element={<MobileSettingsPage />} />
        </Routes>
      </MemoryRouter>,
    );
    expect(appearHtml).toContain('aria-label="聊天外观实时预览"');
    expect(appearHtml).toContain('对话主题');
    expect(appearHtml).toContain('桌宠外观');
    expect(appearHtml).toContain('跟随系统');

    const langHtml = renderToStaticMarkup(
      <MemoryRouter initialEntries={['/settings/language']}>
        <Routes>
          <Route path="/settings/:section" element={<MobileSettingsPage />} />
        </Routes>
      </MemoryRouter>,
    );
    expect(langHtml).toContain('>语言与地区<');
    expect(langHtml).toContain('界面语言');
    expect(langHtml).toContain('语音识别语言');
    expect(langHtml).toContain('简体中文');

    const notifHtml = renderToStaticMarkup(
      <MemoryRouter initialEntries={['/settings/notifications']}>
        <Routes>
          <Route path="/settings/:section" element={<MobileSettingsPage />} />
        </Routes>
      </MemoryRouter>,
    );
    expect(notifHtml).toContain('>通知与后台<');
    expect(notifHtml).toContain('开启后台消息通知');
    expect(notifHtml).toContain('恢复默认底部菜单顺序');
  });

  it('renders Meta Muse MobileIdeasPage, Idea detail sheet, and MobileLibraryPage cleanly', () => {
    const ideasHtml = renderToStaticMarkup(
      <MemoryRouter initialEntries={['/ideas?idea=tour']}>
        <Routes>
          <Route path="/ideas" element={<MobileIdeasPage />} />
        </Routes>
      </MemoryRouter>,
    );
    expect(ideasHtml).toContain('Buddy');
    expect(ideasHtml).toContain('>灵感<');
    expect(ideasHtml).toContain('>财务与账单<');
    expect(ideasHtml).toContain('>消费与购物<');
    expect(ideasHtml).toContain('>效率与办公<');
    expect(ideasHtml).toContain('>日常与成长<');
    expect(ideasHtml).toContain('第一次用 Buddy');
    expect(ideasHtml).toContain('包含内容');
    expect(ideasHtml).toContain('马上开始');
    const avatarCircleIdx = ideasHtml.indexOf('relative z-20 flex items-center justify-center');
    const namePillIdx = ideasHtml.indexOf('m-float-pill relative z-10');
    expect(avatarCircleIdx).toBeGreaterThan(-1);
    expect(namePillIdx).toBeGreaterThan(avatarCircleIdx);

    const libHtml = renderToStaticMarkup(
      <MemoryRouter initialEntries={['/library']}>
        <Routes>
          <Route path="/library" element={<MobileLibraryPage />} />
        </Routes>
      </MemoryRouter>,
    );
    expect(libHtml).toContain('Buddy');
    expect(libHtml).toContain('aria-label="产出库选项"');
    expect(libHtml).toContain('role="tablist"');
    expect(libHtml).toContain('>文件<');
    expect(libHtml).toContain('>媒体<');
    expect(libHtml).toContain('summary.md');
    expect(libHtml).toContain('aria-label="更多操作 summary.md"');
    expect(libHtml).toContain('整理季度分析报告');
    expect(libHtml).toContain('2 KB');
    expect(libHtml).not.toContain('demo.mp4');
  });

  it('renders Meta Muse DocPreviewDialog header and MobileMediaPreviewDialog floating controls', () => {
    const docHtml = renderToStaticMarkup(
      <DocPreviewDialog
        source={{ kind: 'artifact', taskId: 'task-1', relPath: 'output/summary.md' }}
        title="summary.md"
        pinned
        onTogglePin={() => undefined}
        onDelete={() => undefined}
        onClose={() => undefined}
      />,
    );
    expect(docHtml).toContain('aria-label="关闭预览"');
    expect(docHtml).toContain('>summary.md<');
    expect(docHtml).toContain('aria-label="更多文档操作"');

    const mediaHtml = renderToStaticMarkup(
      <MobileMediaPreviewDialog
        item={{
          key: 'media:artifact:task-1:output/demo.mp4',
          kind: 'video',
          title: 'demo.mp4',
          cacheKey: 'video:artifact:task-1:output/demo.mp4',
          taskId: 'task-1',
          relPath: 'output/demo.mp4',
        }}
        pinned={false}
        onTogglePin={() => undefined}
        onDelete={() => undefined}
        onClose={() => undefined}
      />,
    );
    expect(mediaHtml).toContain('aria-label="关闭媒体预览"');
    expect(mediaHtml).toContain('m-float-pill');
    expect(mediaHtml).toContain('aria-label="下载媒体"');
    expect(mediaHtml).toContain('aria-label="更多媒体操作"');

    expect(formatMediaDuration(0)).toBe('0:00');
    expect(formatMediaDuration(65)).toBe('1:05');
    expect(formatMediaDuration(Number.NaN)).toBe('0:00');
    expect(formatMediaDuration(-5)).toBe('0:00');
  });

  it('encodes PCM bytes cleanly and classifies microphone errors accurately', () => {
    const sample = new Uint8Array([1, 2, 3, 255]);
    expect(Buffer.from(encodeBytesToBase64(sample), 'base64')).toEqual(Buffer.from(sample));
    expect(describeMicrophoneError(new DOMException('denied', 'NotAllowedError'))).toContain('麦克风权限');
    expect(describeMicrophoneError(new DOMException('none', 'NotFoundError'))).toContain('未检测到');
    expect(describeMicrophoneError(new DOMException('busy', 'NotReadableError'))).toContain('占用');
  });

  it('formats attachment sizes cleanly and expires signed media URLs in cache', () => {
    expect(formatFileSize(512)).toBe('512 B');
    expect(formatFileSize(2048)).toBe('2 KB');
    expect(formatFileSize(3 * 1024 * 1024)).toBe('3.0 MB');

    setCachedMediaUrl('k-exp', 'http://127.0.0.1/media', -1);
    expect(getCachedMediaUrl('k-exp')).toBeNull();
    setCachedMediaUrl('k-ok', 'data:image/png;base64,AAA');
    expect(mediaUrlCache.get('k-ok')).toBe('data:image/png;base64,AAA');
    mediaUrlCache.clear();
  });

  it('renders adaptive composer pill hiding send when empty and showing [mic, send] when ready', () => {
    remoteMockState.keyboardOpen = false;
    const emptyHtml = renderToStaticMarkup(
      <MobileComposer
        ref={{ current: null }}
        stagedAttachments={[]}
        onRemoveAttachment={() => undefined}
        onUploadFiles={async () => undefined}
        onSend={async () => true}
        onStop={async () => undefined}
        onOpenBrowser={() => undefined}
        onError={() => undefined}
        uploading={false}
        isBusy={false}
        canBrowserTakeover={false}
      />,
    );
    expect(emptyHtml).toContain('mobile-safe-bottom');
    expect(emptyHtml).toContain('m-composer-grid');
    expect(emptyHtml).toContain('data-multiline="false"');
    expect(emptyHtml).toContain('aria-label="更多输入与工具"');
    expect(emptyHtml).toContain('aria-label="语音输入"');
    expect(emptyHtml).not.toContain('m-composer-send-btn');

    remoteMockState.keyboardOpen = true;
    const kbOpenHtml = renderToStaticMarkup(
      <MobileComposer
        ref={{ current: null }}
        stagedAttachments={[]}
        onRemoveAttachment={() => undefined}
        onUploadFiles={async () => undefined}
        onSend={async () => true}
        onStop={async () => undefined}
        onOpenBrowser={() => undefined}
        onError={() => undefined}
        uploading={false}
        isBusy={false}
        canBrowserTakeover={false}
      />,
    );
    expect(kbOpenHtml).not.toContain('mobile-safe-bottom');
    expect(kbOpenHtml).toContain('pb-2');
    remoteMockState.keyboardOpen = false;

    const readyHtml = renderToStaticMarkup(
      <MobileComposer
        ref={{ current: null }}
        stagedAttachments={[
          {
            id: 'att-1',
            name: 'quarterly-report.pdf',
            path: '/tmp/quarterly-report.pdf',
            size: 2048,
            source: 'file',
          },
        ]}
        onRemoveAttachment={() => undefined}
        onUploadFiles={async () => undefined}
        onSend={async () => true}
        onStop={async () => undefined}
        onOpenBrowser={() => undefined}
        onError={() => undefined}
        uploading={false}
        isBusy={false}
        canBrowserTakeover={false}
      />,
    );
    expect(readyHtml).toContain('buddy-composer-pill');
    expect(readyHtml).toContain('m-composer-capsule');
    expect(readyHtml).toContain('enterKeyHint="send"');
    expect(readyHtml).toContain('buddy-attachment-tray');
    expect(readyHtml).toContain('1/20');
    expect(readyHtml).toContain('quarterly-report.pdf');
    expect(readyHtml).toContain('2 KB');
    expect(readyHtml).toContain('发送附件');
    expect(readyHtml).toContain('m-composer-actions');
    const micIdx = readyHtml.indexOf('aria-label="语音输入"');
    const sendBtnIdx = readyHtml.indexOf('m-composer-send-btn');
    expect(micIdx).toBeGreaterThan(-1);
    expect(sendBtnIdx).toBeGreaterThan(micIdx);
    expect(readyHtml).toContain('<svg');

    const busyHtml = renderToStaticMarkup(
      <MobileComposer
        ref={{ current: null }}
        stagedAttachments={[]}
        onRemoveAttachment={() => undefined}
        onUploadFiles={async () => undefined}
        onSend={async () => true}
        onStop={async () => undefined}
        onOpenBrowser={() => undefined}
        onError={() => undefined}
        uploading={false}
        isBusy={true}
        canBrowserTakeover={false}
      />,
    );
    expect(busyHtml).toContain('aria-label="停止当前执行"');
    expect(busyHtml).not.toContain('m-composer-send-btn');
  });

  it('computes composer single-line vs multi-line transition with hysteresis', () => {
    expect(
      computeComposerMultiline({
        draft: '',
        textWidthPx: 400,
        singleRowBudgetPx: 220,
        wasMultiline: true,
      }),
    ).toBe(false);
    expect(
      computeComposerMultiline({
        draft: '你好',
        textWidthPx: 40,
        singleRowBudgetPx: 220,
        wasMultiline: false,
      }),
    ).toBe(false);
    expect(
      computeComposerMultiline({
        draft: '这一句话刚好已经超出单行可用预算了',
        textWidthPx: 217,
        singleRowBudgetPx: 220,
        wasMultiline: false,
      }),
    ).toBe(true);
    // Hysteresis keeps multiline active inside [202..216]px to avoid width flicker.
    expect(
      computeComposerMultiline({
        draft: '稍微删掉一点点但仍在迟滞区间内',
        textWidthPx: 205,
        singleRowBudgetPx: 220,
        wasMultiline: true,
      }),
    ).toBe(true);
    // Collapses back to single line once comfortably below collapse threshold (220 - 18 = 202).
    expect(
      computeComposerMultiline({
        draft: '短了很多',
        textWidthPx: 180,
        singleRowBudgetPx: 220,
        wasMultiline: true,
      }),
    ).toBe(false);
    expect(
      computeComposerMultiline({
        draft: '第一行\n第二行',
        textWidthPx: 20,
        singleRowBudgetPx: 220,
        wasMultiline: false,
      }),
    ).toBe(true);
  });

  it('guards keyboard Enter submit against IME composition and respects newline preference', () => {
    expect(
      shouldSubmitComposerKey({
        key: 'Enter',
        shiftKey: false,
        isComposing: false,
        keyCode: 13,
        enterBehavior: 'send',
      }),
    ).toBe(true);
    expect(
      shouldSubmitComposerKey({
        key: 'Enter',
        shiftKey: false,
        isComposing: true,
        keyCode: 229,
        enterBehavior: 'send',
      }),
    ).toBe(false);
    expect(
      shouldSubmitComposerKey({
        key: 'Enter',
        shiftKey: false,
        isComposing: false,
        keyCode: 229,
        enterBehavior: 'send',
      }),
    ).toBe(false);
    expect(
      shouldSubmitComposerKey({
        key: 'Enter',
        shiftKey: true,
        isComposing: false,
        keyCode: 13,
        enterBehavior: 'send',
      }),
    ).toBe(false);
    expect(
      shouldSubmitComposerKey({
        key: 'Enter',
        shiftKey: false,
        isComposing: false,
        keyCode: 13,
        enterBehavior: 'newline',
      }),
    ).toBe(false);
  });

  it('renders png artifact file card without embedded image preview and keeps sent attachment card with size', () => {
    const mediaFileHtml = renderToStaticMarkup(
      <ArtifactFileButton
        block={{
          type: 'file',
          name: 'output/charts/revenue.png',
          source: { type: 'artifact', taskId: 'task-1', relPath: 'output/charts/revenue.png' },
        }}
        onOpenPreview={() => undefined}
      />,
    );
    expect(mediaFileHtml).toContain('revenue.png');
    expect(mediaFileHtml).not.toContain('<img');
    expect(mediaFileHtml).toContain('<svg');

    const sentDocHtml = renderToStaticMarkup(
      <RemoteAttachmentMedia
        messageId="msg-1"
        attachment={{
          id: 'att-doc',
          name: 'notes.md',
          path: '/tmp/notes.md',
          size: 4096,
          source: 'file',
        }}
        onOpenDoc={() => undefined}
      />,
    );
    expect(sentDocHtml).toContain('buddy-sent-attachment');
    expect(sentDocHtml).toContain('notes.md');
    expect(sentDocHtml).toContain('4 KB');
    expect(sentDocHtml).toContain('<svg');
  });

  it('localizes Library sort/more menus, preview dialogs, and HostSettingsPage across zh-CN and en-US', () => {
    const zhMenu = getLibraryMenuCopy(false);
    expect(zhMenu.sortRecent).toBe('按最新排序');
    expect(zhMenu.sortName).toBe('按名称排序');
    expect(zhMenu.searchShow).toBe('搜索文件与媒体');
    expect(zhMenu.refresh).toBe('刷新产出库');
    expect(zhMenu.batchManage).toBe('批量管理');
    expect(zhMenu.moveToTrash).toBe('移到回收站');
    expect(zhMenu.removeFromLibrary).toBe('从产出库移除');

    const enMenu = getLibraryMenuCopy(true);
    expect(enMenu.sortRecent).toBe('Sort by newest');
    expect(enMenu.sortName).toBe('Sort by name');
    expect(enMenu.searchShow).toBe('Search files & media');
    expect(enMenu.refresh).toBe('Refresh library');
    expect(enMenu.preview).toBe('Preview');
    expect(enMenu.download).toBe('Download');
    expect(enMenu.pin).toBe('Pin');
    expect(enMenu.unpin).toBe('Unpin');
    expect(enMenu.share).toBe('Share');
    expect(enMenu.batchManage).toBe('Select items');
    expect(enMenu.moveToTrash).toBe('Move to Trash');
    expect(enMenu.removeFromLibrary).toBe('Remove from Library');

    const mobileDeleteZh = renderToStaticMarkup(
      <MobileLibraryDeleteDialog
        payload={{
          total: 2,
          artifactCount: 1,
          referenceCount: 1,
        }}
        deleting={false}
        onConfirm={() => undefined}
        onCancel={() => undefined}
      />,
    );
    expect(mobileDeleteZh).toContain('data-testid="mobile-library-delete-confirm-dialog"');
    expect(mobileDeleteZh).toContain('清理已选 2 项？');
    expect(mobileDeleteZh).toContain('确认清理（2）');

    remoteMockState.language = 'en-US';
    try {
      const mobileDeleteEn = renderToStaticMarkup(
        <MobileLibraryDeleteDialog
          payload={{
            total: 1,
            artifactCount: 1,
            referenceCount: 0,
            singleName: 'demo.mp4',
            singleKind: 'media',
          }}
          deleting={false}
          onConfirm={() => undefined}
          onCancel={() => undefined}
        />,
      );
      expect(mobileDeleteEn).toContain('Move this media item to Trash?');
      expect(mobileDeleteEn).toContain('demo.mp4');
      expect(mobileDeleteEn).toContain('Move to Trash');
    } finally {
      remoteMockState.language = 'system';
    }

    remoteMockState.language = 'zh-CN';
    const zhHostHtml = renderToStaticMarkup(
      <MemoryRouter initialEntries={['/host']}>
        <Routes>
          <Route path="/host" element={<HostSettingsPage onUnpaired={() => undefined} />} />
        </Routes>
      </MemoryRouter>,
    );
    expect(zhHostHtml).toContain('电脑主机与连接');
    expect(zhHostHtml).toContain('外网穿透与中继地址');
    expect(zhHostHtml).toContain('保存并测试重连');
    expect(zhHostHtml).toContain('解除当前电脑配对');

    remoteMockState.language = 'en-US';
    try {
      const enHostHtml = renderToStaticMarkup(
        <MemoryRouter initialEntries={['/host']}>
          <Routes>
            <Route path="/host" element={<HostSettingsPage onUnpaired={() => undefined} />} />
          </Routes>
        </MemoryRouter>,
      );
      expect(enHostHtml).toContain('Host &amp; Connection');
      expect(enHostHtml).toContain('Tunnel &amp; Relay Endpoints');
      expect(enHostHtml).toContain('Save &amp; Test Reconnect');
      expect(enHostHtml).toContain('Unpair This Computer');
      expect(enHostHtml).toContain('Encrypted · Online');

      const enLibHtml = renderToStaticMarkup(
        <MemoryRouter initialEntries={['/library']}>
          <Routes>
            <Route path="/library" element={<MobileLibraryPage />} />
          </Routes>
        </MemoryRouter>,
      );
      expect(enLibHtml).toContain('aria-label="Library options"');
      expect(enLibHtml).toContain('>Files<');
      expect(enLibHtml).toContain('>Media<');
      expect(enLibHtml).toContain('aria-label="More actions for summary.md"');

      const enDocHtml = renderToStaticMarkup(
        <DocPreviewDialog
          source={{ kind: 'artifact', taskId: 'task-1', relPath: 'output/summary.md' }}
          title="summary.md"
          onClose={() => undefined}
        />,
      );
      expect(enDocHtml).toContain('aria-label="Close preview"');
      expect(enDocHtml).toContain('aria-label="More document actions"');

      const enMediaHtml = renderToStaticMarkup(
        <MobileMediaPreviewDialog
          item={{
            key: 'media:artifact:task-1:output/demo.mp4',
            kind: 'video',
            title: 'demo.mp4',
            cacheKey: 'video:artifact:task-1:output/demo.mp4',
            taskId: 'task-1',
            relPath: 'output/demo.mp4',
          }}
          onClose={() => undefined}
        />,
      );
      expect(enMediaHtml).toContain('aria-label="Close media preview"');
      expect(enMediaHtml).toContain('aria-label="Download media"');
      expect(enMediaHtml).toContain('aria-label="More media actions"');
    } finally {
      remoteMockState.language = 'system';
    }
  });

  it('groups consecutive chat file blocks for 2-up rows and supports compact mobile ArtifactFileButton', () => {
    const groups = groupChatContentBlocks([
      {
        type: 'file',
        name: 'report.pdf',
        source: { type: 'artifact', taskId: 't-1', relPath: 'out/report.pdf' },
      },
      {
        type: 'file',
        name: 'data.xlsx',
        source: { type: 'artifact', taskId: 't-1', relPath: 'out/data.xlsx' },
      },
      { type: 'markdown', text: '中间文本' },
      {
        type: 'file',
        name: 'notes.md',
        source: { type: 'artifact', taskId: 't-1', relPath: 'out/notes.md' },
      },
    ]);
    expect(groups.map((g) => (g.kind === 'files' ? `files:${g.items.length}` : g.block.type))).toEqual([
      'files:2',
      'markdown',
      'files:1',
    ]);

    const fileBlock = {
      type: 'file' as const,
      name: 'report.pdf',
      title: '季度报告',
      source: { type: 'artifact' as const, taskId: 't-1', relPath: 'out/report.pdf' },
    };
    const standardHtml = renderToStaticMarkup(
      <ArtifactFileButton block={fileBlock} onOpenPreview={() => undefined} />,
    );
    expect(standardHtml).toContain('max-w-[320px]');
    expect(standardHtml).toContain('w-[26px]');
    expect(standardHtml).toContain('lucide-eye');

    const compactHtml = renderToStaticMarkup(
      <ArtifactFileButton block={fileBlock} compact onOpenPreview={() => undefined} />,
    );
    expect(compactHtml).not.toContain('max-w-[320px]');
    expect(compactHtml).toContain('min-w-0');
    expect(compactHtml).toContain('w-[22px]');
    expect(compactHtml).not.toContain('lucide-eye');
  });
});
