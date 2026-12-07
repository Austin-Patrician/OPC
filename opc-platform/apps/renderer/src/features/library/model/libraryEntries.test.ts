import { describe, expect, it } from 'vitest';
import type { Conversation, WorkTask } from '@opc/shared/domain';
import {
  classifyLibraryMedia,
  collectLibraryEntries,
  extractMarkdownImages,
  filterAndSortFiles,
  filterAndSortMedia,
  getArtifactLibraryKeys,
  isLibraryTaskArtifact,
  type LibrarySourceLabels,
} from './libraryEntries';

const LABELS: LibrarySourceLabels = {
  taskDeliverable: 'Task deliverable',
  taskMedia: 'Task media',
  chatFile: 'Chat file',
  chatMedia: 'Chat media',
  chatAttachment: 'Chat attachment',
  image: 'Image',
  video: 'Video',
  audio: 'Audio',
};

function makeTask(id: string, title: string, updatedAt: number, relPaths: string[]): WorkTask {
  return {
    id,
    title,
    brief: '',
    deliverableSpec: '',
    assigneeId: 'w-1',
    assigneeName: 'Worker',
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
    workspaceRelPath: `tasks/${id}`,
    createdAt: updatedAt - 100,
    updatedAt,
    artifacts: relPaths.map((relPath, idx) => ({
      id: `${id}-a-${idx}`,
      relPath,
      bytes: (idx + 1) * 1024,
      sha256: `sha-${idx}`,
    })),
    attempts: 1,
    tokensUsed: 100,
    costUsd: 0,
    steps: [],
  };
}

describe('desktop libraryEntries helpers', () => {
  it('classifies images, videos, and audio accurately by MIME type or extension', () => {
    expect(classifyLibraryMedia('chart.png')).toBe('image');
    expect(classifyLibraryMedia('clip.MP4')).toBe('video');
    expect(classifyLibraryMedia('voice.m4a')).toBe('audio');
    expect(classifyLibraryMedia('blob', 'image/webp')).toBe('image');
    expect(classifyLibraryMedia('blob', 'video/webm')).toBe('video');
    expect(classifyLibraryMedia('blob', 'audio/mpeg')).toBe('audio');
    expect(classifyLibraryMedia('report.pdf')).toBeNull();
    expect(classifyLibraryMedia('notes.md')).toBeNull();
  });

  it('collects and deduplicates task deliverables, chat files, media, and non-missing attachments', () => {
    const tasks: WorkTask[] = [
      makeTask('task-old', 'Older task', 100, ['out/alpha.pdf']),
      makeTask('task-new', 'Newest task', 200, ['out/zeta.md', 'out/poster.png']),
    ];

    const conversations: Conversation[] = [
      {
        id: 'conv-1',
        title: 'Buddy',
        kind: 'dm',
        lastMessage: '',
        timestamp: '',
        memberIds: [],
        messages: [
          {
            id: 'msg-1',
            kind: 'text',
            senderId: 'assistant',
            senderName: 'Buddy',
            senderRole: 'Router',
            timestamp: '10:00',
            text: '',
            content: [
              // Duplicate artifact reference from task-new should be deduplicated
              {
                type: 'file',
                name: 'out/zeta.md',
                source: { type: 'artifact', taskId: 'task-new', relPath: 'out/zeta.md' },
              },
              {
                type: 'video',
                title: 'Walkthrough clip',
                source: { type: 'url', url: 'https://example.com/demo.mp4' },
              },
            ],
            attachments: [
              {
                id: 'att-doc',
                name: 'budget.xlsx',
                path: '/tmp/budget.xlsx',
                size: 4096,
                source: 'file',
              },
              {
                id: 'att-img',
                name: 'receipt.jpg',
                path: '/tmp/receipt.jpg',
                size: 2048,
                mimeType: 'image/jpeg',
                source: 'file',
              },
              {
                id: 'att-gone',
                name: 'missing.txt',
                path: '/tmp/missing.txt',
                size: 120,
                source: 'file',
                availability: 'missing',
              },
            ],
          },
        ],
      },
    ];

    const { fileEntries, mediaEntries } = collectLibraryEntries({
      tasks,
      conversations,
      labels: LABELS,
    });

    expect(fileEntries.map((f) => f.name)).toEqual(['zeta.md', 'alpha.pdf', 'budget.xlsx']);
    expect(fileEntries.find((f) => f.name === 'zeta.md')?.subtitle).toBe('Newest task');
    expect(fileEntries.find((f) => f.name === 'budget.xlsx')?.localPath).toBe('/tmp/budget.xlsx');

    expect(mediaEntries.map((m) => m.title)).toEqual([
      'poster.png',
      'Walkthrough clip',
      'receipt.jpg',
    ]);
    expect(mediaEntries.find((m) => m.title === 'Walkthrough clip')?.kind).toBe('video');
    expect(mediaEntries.find((m) => m.title === 'receipt.jpg')?.kind).toBe('image');
  });

  it('filters by query, places pinned items first, and switches between recent and name sort', () => {
    const tasks: WorkTask[] = [
      makeTask('t1', 'First', 200, ['out/zoo.md', 'out/apple.pdf']),
      makeTask('t2', 'Second', 100, ['out/beta.docx']),
    ];
    const { fileEntries } = collectLibraryEntries({ tasks, conversations: [], labels: LABELS });
    const pinSet = new Set(['doc:artifact:t2:out/beta.docx']);

    const recent = filterAndSortFiles(fileEntries, {
      query: '',
      sortMode: 'recent',
      pinSet,
      locale: 'en-US',
    });
    expect(recent.map((f) => f.name)).toEqual(['beta.docx', 'zoo.md', 'apple.pdf']);

    const byName = filterAndSortFiles(fileEntries, {
      query: '',
      sortMode: 'name',
      pinSet: new Set(),
      locale: 'en-US',
    });
    expect(byName.map((f) => f.name)).toEqual(['apple.pdf', 'beta.docx', 'zoo.md']);

    const searched = filterAndSortFiles(fileEntries, {
      query: 'first',
      sortMode: 'recent',
      pinSet,
      locale: 'en-US',
    });
    expect(searched.map((f) => f.name)).toEqual(['zoo.md', 'apple.pdf']);

    const mediaFiltered = filterAndSortMedia(
      [
        {
          key: 'm1',
          kind: 'image',
          title: 'Zebra.png',
          subtitle: 'Task A',
          cacheKey: 'k1',
          orderIndex: 0,
        },
        {
          key: 'm2',
          kind: 'video',
          title: 'Alpha.mp4',
          subtitle: 'Task B',
          cacheKey: 'k2',
          orderIndex: 1,
        },
      ],
      { query: '', sortMode: 'name', pinSet: new Set(), locale: 'en-US' },
    );
    expect(mediaFiltered.map((m) => m.title)).toEqual(['Alpha.mp4', 'Zebra.png']);
  });

  it('deduplicates ./ artifact paths and extracts HTTPS Markdown images while skipping code and non-HTTPS URLs', () => {
    const markdownText = [
      'Here is the chart ![Revenue Chart](https://cdn.example.com/chart.png "Q4")',
      '',
      '```markdown',
      '![Ignored fenced](https://cdn.example.com/fenced.png)',
      '```',
      '',
      'Inline code `![Ignored inline](https://cdn.example.com/inline.png)` should also be skipped.',
      '',
      'Unsafe scheme ![Http img](http://insecure.example.com/a.png) and ![Unnamed](https://cdn.example.com/chart.png)',
    ].join('\n');

    expect(extractMarkdownImages(markdownText)).toEqual([
      { url: 'https://cdn.example.com/chart.png', alt: 'Revenue Chart' },
      { url: 'https://cdn.example.com/chart.png', alt: 'Unnamed' },
    ]);

    const tasks = [makeTask('task-dot', 'Dot path task', 300, ['./out/banner.png'])];
    const conversations: Conversation[] = [
      {
        id: 'conv-md',
        title: 'Buddy',
        kind: 'dm',
        lastMessage: '',
        timestamp: '',
        memberIds: [],
        messages: [
          {
            id: 'msg-md',
            kind: 'text',
            senderId: 'assistant',
            senderName: 'Buddy',
            senderRole: 'Router',
            timestamp: '10:05',
            text: '',
            content: [
              {
                type: 'image',
                alt: 'Duplicate relative path',
                source: { type: 'artifact', taskId: 'task-dot', relPath: 'out/banner.png' },
              },
              {
                type: 'markdown',
                text: markdownText,
              },
            ],
          },
        ],
      },
    ];

    const { mediaEntries } = collectLibraryEntries({ tasks, conversations, labels: LABELS });
    expect(mediaEntries.map((m) => [m.title, m.cacheKey])).toEqual([
      ['banner.png', 'image:artifact:task-dot:out/banner.png'],
      ['Revenue Chart', 'md-image:https://cdn.example.com/chart.png'],
    ]);
  });

  it('distinguishes task artifacts from reference entries, respects hiddenKeys, and hides deleted task artifacts referenced in chat', () => {
    const tasks: WorkTask[] = [
      makeTask('task-live', 'Live task', 200, ['out/remain.pdf']),
      // Suppose `out/deleted.pdf` and `out/deleted.png` were deleted from task-live
    ];
    const conversations: Conversation[] = [
      {
        id: 'conv-del',
        title: 'Buddy',
        kind: 'dm',
        lastMessage: '',
        timestamp: '',
        memberIds: [],
        messages: [
          {
            id: 'msg-del',
            kind: 'text',
            senderId: 'assistant',
            senderName: 'Buddy',
            senderRole: 'Router',
            timestamp: '10:10',
            text: '',
            content: [
              {
                type: 'file',
                name: 'out/deleted.pdf',
                source: { type: 'artifact', taskId: 'task-live', relPath: 'out/deleted.pdf' },
              },
              {
                type: 'image',
                alt: 'Deleted image',
                source: { type: 'artifact', taskId: 'task-live', relPath: 'out/deleted.png' },
              },
              {
                type: 'image',
                alt: 'External photo',
                source: { type: 'url', url: 'https://cdn.example.com/keep.png' },
              },
            ],
            attachments: [
              {
                id: 'att-hide',
                name: 'secret.docx',
                path: '/tmp/secret.docx',
                size: 512,
                source: 'file',
              },
            ],
          },
        ],
      },
    ];

    const initial = collectLibraryEntries({ tasks, conversations, labels: LABELS });
    expect(initial.fileEntries.map((f) => f.name)).toEqual(['remain.pdf', 'secret.docx']);
    expect(initial.mediaEntries.map((m) => m.title)).toEqual(['External photo']);

    expect(isLibraryTaskArtifact(initial.fileEntries[0]!)).toBe(true);
    expect(isLibraryTaskArtifact(initial.fileEntries[1]!)).toBe(false);
    expect(isLibraryTaskArtifact(initial.mediaEntries[0]!)).toBe(false);
    expect(getArtifactLibraryKeys('task-live', './out/remain.pdf')).toEqual([
      'doc:artifact:task-live:out/remain.pdf',
      'media:artifact:task-live:out/remain.pdf',
    ]);

    const hiddenKeys = new Set(['doc:att:att-hide', 'media:url:https://cdn.example.com/keep.png']);
    const afterHide = collectLibraryEntries({ tasks, conversations, labels: LABELS, hiddenKeys });
    expect(afterHide.fileEntries.map((f) => f.name)).toEqual(['remain.pdf']);
    expect(afterHide.mediaEntries).toEqual([]);
  });
});
