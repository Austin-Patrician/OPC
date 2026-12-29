import { renderToStaticMarkup } from 'react-dom/server';
import { I18nextProvider } from 'react-i18next';
import { afterEach, describe, expect, it } from 'vitest';
import type { Conversation, WorkTask } from '@opc/shared/domain';
import { mediaUrlCache } from '@/features/chat/lib/renderCache';
import i18n from '@/shared/i18n';
import type { LibraryMediaEntry } from '../model/libraryEntries';
import { DesktopMediaPreviewDialog } from './DesktopMediaPreviewDialog';
import { LibraryDeleteConfirmDialog } from './LibraryDeleteConfirmDialog';
import { LibraryView } from './LibraryView';

const TEST_CACHE_KEYS = [
  'image:artifact:task-1:output/cover.png',
  'video:artifact:task-1:output/demo.mp4',
  'audio:artifact:task-1:output/voice.mp3',
];

afterEach(() => {
  for (const key of TEST_CACHE_KEYS) {
    mediaUrlCache.delete(key);
  }
});

const sampleTasks: WorkTask[] = [
  {
    id: 'task-1',
    title: 'Q4 Launch Summary',
    brief: 'Compile deliverables',
    deliverableSpec: '',
    assigneeId: 'w-1',
    assigneeName: 'Researcher',
    priority: 'P2',
    labels: [],
    blockedBy: [],
    isReview: false,
    depth: 0,
    childCount: 0,
    estTokens: 0,
    acceptanceCommand: [],
    acceptanceTemplate: 'node-test',
    status: 'delivered',
    workspaceRelPath: 'tasks/task-1',
    createdAt: 1000,
    updatedAt: 2000,
    artifacts: [
      { id: 'a1', relPath: 'output/report.pdf', bytes: 2048, sha256: 'abc' },
      { id: 'a2', relPath: 'output/cover.png', bytes: 4096, sha256: 'def' },
      { id: 'a3', relPath: 'output/demo.mp4', bytes: 8192, sha256: 'ghi' },
    ],
    attempts: 1,
    tokensUsed: 500,
    costUsd: 0,
    steps: [],
  },
];

const sampleConversations: Conversation[] = [
  {
    id: 'conv-1',
    title: 'Buddy',
    kind: 'dm',
    lastMessage: '',
    timestamp: '',
    memberIds: [],
    messages: [],
  },
];

const sampleMediaItems: LibraryMediaEntry[] = [
  {
    key: 'media:artifact:task-1:output/cover.png',
    kind: 'image',
    title: 'cover.png',
    subtitle: 'Q4 Launch Summary',
    sizeBytes: 4096,
    cacheKey: 'image:artifact:task-1:output/cover.png',
    taskId: 'task-1',
    relPath: 'output/cover.png',
    previewSource: { kind: 'artifact', taskId: 'task-1', relPath: 'output/cover.png' },
    orderIndex: 0,
  },
  {
    key: 'media:artifact:task-1:output/demo.mp4',
    kind: 'video',
    title: 'demo.mp4',
    subtitle: 'Q4 Launch Summary',
    sizeBytes: 8192,
    cacheKey: 'video:artifact:task-1:output/demo.mp4',
    taskId: 'task-1',
    relPath: 'output/demo.mp4',
    previewSource: { kind: 'artifact', taskId: 'task-1', relPath: 'output/demo.mp4' },
    orderIndex: 1,
  },
];

describe('Desktop LibraryView & NavRail integration', () => {
  it('renders Meta Muse Library layout with Files | Media switcher in zh-CN and en-US', () => {
    const zh = i18n.cloneInstance({ lng: 'zh-CN' });
    const zhHtml = renderToStaticMarkup(
      <I18nextProvider i18n={zh}>
        <LibraryView tasksOverride={sampleTasks} conversationsOverride={sampleConversations} />
      </I18nextProvider>,
    );
    expect(zhHtml).toContain('>产出库<');
    expect(zhHtml).toContain('role="tablist"');
    expect(zhHtml).toContain('>文件<');
    expect(zhHtml).toContain('>媒体<');
    expect(zhHtml).toContain('report.pdf');
    expect(zhHtml).toContain('Q4 Launch Summary');
    expect(zhHtml).toContain('2 KB');
    expect(zhHtml).toContain('<svg');
    expect(zhHtml).toContain('aria-label="产出库选项"');
    expect(zhHtml).toContain('aria-label="批量管理"');
    expect(zhHtml).toContain('aria-label="更多操作 report.pdf"');

    const en = i18n.cloneInstance({ lng: 'en-US' });
    const enHtml = renderToStaticMarkup(
      <I18nextProvider i18n={en}>
        <LibraryView tasksOverride={sampleTasks} conversationsOverride={sampleConversations} />
      </I18nextProvider>,
    );
    expect(enHtml).toContain('>Library<');
    expect(enHtml).toContain('>Files<');
    expect(enHtml).toContain('>Media<');
    expect(enHtml).toContain('aria-label="Library options"');
    expect(enHtml).toContain('aria-label="Select items"');
    expect(enHtml).toContain('aria-label="More actions for report.pdf"');
  });

  it('renders the media tile grid when initialTab="media" with resolved thumbnails', () => {
    mediaUrlCache.set('image:artifact:task-1:output/cover.png', 'opc-media://asset/cover-token');
    mediaUrlCache.set('video:artifact:task-1:output/demo.mp4', 'opc-media://asset/video-token');

    const zh = i18n.cloneInstance({ lng: 'zh-CN' });
    const html = renderToStaticMarkup(
      <I18nextProvider i18n={zh}>
        <LibraryView
          initialTab="media"
          tasksOverride={sampleTasks}
          conversationsOverride={sampleConversations}
        />
      </I18nextProvider>,
    );
    expect(html).toContain('aria-label="预览图片内容 cover.png"');
    expect(html).toContain('aria-label="删除 cover.png"');
    expect(html).toContain('src="opc-media://asset/cover-token"');
    expect(html).toContain('aria-label="预览视频内容 demo.mp4"');
    expect(html).toContain('<video src="opc-media://asset/video-token"');

    const en = i18n.cloneInstance({ lng: 'en-US' });
    const enHtml = renderToStaticMarkup(
      <I18nextProvider i18n={en}>
        <LibraryView
          initialTab="media"
          tasksOverride={sampleTasks}
          conversationsOverride={sampleConversations}
        />
      </I18nextProvider>,
    );
    expect(enHtml).toContain('aria-label="Preview Image cover.png"');
    expect(enHtml).toContain('aria-label="Delete cover.png"');
    expect(enHtml).toContain('aria-label="Preview Video demo.mp4"');
  });

  it('renders localized zoomable image preview with gallery navigation and actions in DesktopMediaPreviewDialog', () => {
    mediaUrlCache.set('image:artifact:task-1:output/cover.png', 'opc-media://asset/cover-token');

    const zh = i18n.cloneInstance({ lng: 'zh-CN' });
    const zhHtml = renderToStaticMarkup(
      <I18nextProvider i18n={zh}>
        <DesktopMediaPreviewDialog
          item={sampleMediaItems[0]!}
          items={sampleMediaItems}
          pinned={false}
          onSelectItem={() => undefined}
          onTogglePin={() => undefined}
          onSaveAs={() => undefined}
          onOpenExternal={() => undefined}
          onReveal={() => undefined}
          onClose={() => undefined}
        />
      </I18nextProvider>,
    );
    expect(zhHtml).toContain('data-testid="desktop-media-preview-dialog"');
    expect(zhHtml).toContain('data-testid="zoomable-image-viewport"');
    expect(zhHtml).toContain('src="opc-media://asset/cover-token"');
    expect(zhHtml).toContain('100%');
    expect(zhHtml).toContain('1 / 2');
    expect(zhHtml).toContain('role="toolbar"');
    expect(zhHtml).toContain('focusgroup="toolbar wrap"');
    expect(zhHtml).toContain('aria-label="置顶"');
    expect(zhHtml).toContain('aria-pressed="false"');
    expect(zhHtml).toContain('aria-label="另存为"');
    expect(zhHtml).toContain('aria-label="用默认应用打开"');
    expect(zhHtml).toContain('aria-label="在文件夹中显示"');
    expect(zhHtml).not.toContain('<span>另存为</span>');
    expect(zhHtml).not.toContain('<span>用默认应用打开</span>');
    expect(zhHtml).not.toContain('<span>在文件夹中显示</span>');
    expect(zhHtml).toContain('popover="hint"');
    expect(zhHtml).toContain('role="tooltip"');
    expect(zhHtml).toContain('interestfor=');
    expect(zhHtml).toContain('aria-describedby=');
    expect(zhHtml).toContain('固定到产出库顶部，方便随时查看');
    expect(zhHtml).toContain('导出并保存副本到电脑指定位置');
    expect(zhHtml).toContain('使用系统默认程序打开此文件');
    expect(zhHtml).toContain('在文件管理器中定位原文件');
    expect(zhHtml).toContain('aria-label="上一个媒体"');
    expect(zhHtml).toContain('aria-label="下一个媒体"');
    expect(zhHtml).toContain('4 KB');

    const en = i18n.cloneInstance({ lng: 'en-US' });
    const enHtml = renderToStaticMarkup(
      <I18nextProvider i18n={en}>
        <DesktopMediaPreviewDialog
          item={sampleMediaItems[0]!}
          items={sampleMediaItems}
          pinned
          onSelectItem={() => undefined}
          onTogglePin={() => undefined}
          onSaveAs={() => undefined}
          onOpenExternal={() => undefined}
          onReveal={() => undefined}
          onClose={() => undefined}
        />
      </I18nextProvider>,
    );
    expect(enHtml).toContain('aria-label="Pin"');
    expect(enHtml).toContain('aria-pressed="true"');
    expect(enHtml).toContain('Unpin');
    expect(enHtml).toContain('Pinned at the top — click to unpin');
    expect(enHtml).toContain('aria-label="Save as…"');
    expect(enHtml).toContain('Save a copy to a chosen folder');
    expect(enHtml).toContain('aria-label="Open with default app"');
    expect(enHtml).toContain('Open this file with your system default app');
    expect(enHtml).toContain('aria-label="Reveal in folder"');
    expect(enHtml).toContain('Locate the original file in your file manager');
    expect(enHtml).not.toContain('<span>Save as…</span>');
    expect(enHtml).not.toContain('<span>Open with default app</span>');
    expect(enHtml).toContain('aria-label="Previous media"');
    expect(enHtml).toContain('aria-label="Next media"');
    expect(enHtml).toContain('aria-label="Close media preview"');
  });

  it('renders video, audio, and empty states cleanly', () => {
    const zh = i18n.cloneInstance({ lng: 'zh-CN' });
    const emptyHtml = renderToStaticMarkup(
      <I18nextProvider i18n={zh}>
        <LibraryView tasksOverride={[]} conversationsOverride={[]} />
      </I18nextProvider>,
    );
    expect(emptyHtml).toContain('暂无文件产物');

    mediaUrlCache.set('video:artifact:task-1:output/demo.mp4', 'opc-media://asset/video-token');
    mediaUrlCache.set('audio:artifact:task-1:output/voice.mp3', 'opc-media://asset/audio-token');

    const en = i18n.cloneInstance({ lng: 'en-US' });
    const videoHtml = renderToStaticMarkup(
      <I18nextProvider i18n={en}>
        <DesktopMediaPreviewDialog
          item={sampleMediaItems[1]!}
          items={sampleMediaItems}
          pinned={false}
          onSelectItem={() => undefined}
          onTogglePin={() => undefined}
          onSaveAs={() => undefined}
          onReveal={() => undefined}
          onClose={() => undefined}
        />
      </I18nextProvider>,
    );
    expect(videoHtml).toContain('<video src="opc-media://asset/video-token" controls');
    expect(videoHtml).toContain('2 / 2');

    const audioHtml = renderToStaticMarkup(
      <I18nextProvider i18n={en}>
        <DesktopMediaPreviewDialog
          item={{
            key: 'media:artifact:task-1:output/voice.mp3',
            kind: 'audio',
            title: 'voice.mp3',
            subtitle: 'Voice memo',
            cacheKey: 'audio:artifact:task-1:output/voice.mp3',
            taskId: 'task-1',
            relPath: 'output/voice.mp3',
            orderIndex: 2,
          }}
          pinned={false}
          onTogglePin={() => undefined}
          onSaveAs={() => undefined}
          onReveal={() => undefined}
          onClose={() => undefined}
        />
      </I18nextProvider>,
    );
    expect(audioHtml).toContain('<audio');
    expect(audioHtml).toContain('src="opc-media://asset/audio-token"');
  });

  it('renders delete/remove triggers in DesktopMediaPreviewDialog and localized confirmation states in LibraryDeleteConfirmDialog', () => {
    mediaUrlCache.set('image:artifact:task-1:output/cover.png', 'opc-media://asset/cover-token');
    const zh = i18n.cloneInstance({ lng: 'zh-CN' });
    const en = i18n.cloneInstance({ lng: 'en-US' });

    const previewWithDelete = renderToStaticMarkup(
      <I18nextProvider i18n={zh}>
        <DesktopMediaPreviewDialog
          item={sampleMediaItems[0]!}
          pinned={false}
          onTogglePin={() => undefined}
          onSaveAs={() => undefined}
          onReveal={() => undefined}
          onDelete={() => undefined}
          onClose={() => undefined}
        />
      </I18nextProvider>,
    );
    expect(previewWithDelete).toContain('aria-label="移到回收站"');
    expect(previewWithDelete).toContain('移入系统回收站，可随时还原');
    expect(previewWithDelete).not.toContain('>删除<');

    const singleFileTrash = renderToStaticMarkup(
      <I18nextProvider i18n={zh}>
        <LibraryDeleteConfirmDialog
          payload={{
            total: 1,
            artifactCount: 1,
            referenceCount: 0,
            singleName: 'report.pdf',
            singleKind: 'file',
          }}
          deleting={false}
          onConfirm={() => undefined}
          onCancel={() => undefined}
        />
      </I18nextProvider>,
    );
    expect(singleFileTrash).toContain('data-testid="library-delete-confirm-dialog"');
    expect(singleFileTrash).toContain('将此文件移到回收站？');
    expect(singleFileTrash).toContain('report.pdf');
    expect(singleFileTrash).toContain('>移到回收站<');

    const singleRefRemove = renderToStaticMarkup(
      <I18nextProvider i18n={en}>
        <LibraryDeleteConfirmDialog
          payload={{
            total: 1,
            artifactCount: 0,
            referenceCount: 1,
            singleName: 'receipt.jpg',
            singleKind: 'media',
          }}
          deleting={false}
          onConfirm={() => undefined}
          onCancel={() => undefined}
        />
      </I18nextProvider>,
    );
    expect(singleRefRemove).toContain('Remove from Library?');
    expect(singleRefRemove).toContain('receipt.jpg');
    expect(singleRefRemove).toContain('>Remove from Library<');

    const mixedBatch = renderToStaticMarkup(
      <I18nextProvider i18n={zh}>
        <LibraryDeleteConfirmDialog
          payload={{
            total: 3,
            artifactCount: 2,
            referenceCount: 1,
          }}
          deleting={false}
          onConfirm={() => undefined}
          onCancel={() => undefined}
        />
      </I18nextProvider>,
    );
    expect(mixedBatch).toContain('清理已选 3 项？');
    expect(mixedBatch).toContain('2 项任务产物');
    expect(mixedBatch).toContain('1 项对话附件');
    expect(mixedBatch).toContain('>确认清理（3）<');
  });
});
