import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import { DEFAULT_MOBILE_PREFS } from '../styles/mobileAppearance';
import { BuddyHeaderStage } from './BuddyHeaderStage';

const mockUseRemoteState = {
  actionKind: 'video_gen' as const,
  phase: 'working' as const,
  toolName: 'generate_video',
};

vi.mock('../app/RemoteContext', () => ({
  useBuddyListening: () => false,
  useRemote: () => ({
    bridge: {
      call: vi.fn(async () => []),
      on: vi.fn(() => () => undefined),
      reconnectNow: vi.fn(async () => undefined),
    },
    connection: {
      phase: 'connected',
      host: {
        hostId: 'host-1',
        hostName: 'Studio Desktop',
        hostSignPub: 'pub',
        tier: 'standard',
        endpoints: [],
        pairedAt: 1,
      },
      activeEndpoint: {
        endpoint: { kind: 'lan', url: 'https://192.168.1.10:9000' },
        priority: 0,
      },
      tier: 'standard',
      rttMs: 12,
      lastError: null,
    },
    chatSnapshot: {
      agents: [],
      conversations: [
        {
          id: 'conv-1',
          kind: 'dm',
          title: 'Buddy',
          memberIds: ['router'],
          messages: [],
        },
      ],
      hasOlderMessagesByConversation: {},
      typingByConversation: {},
      activityByConversation: {
        'conv-1': {
          phase: mockUseRemoteState.phase,
          updatedAt: 1,
        },
      },
    },
    companyProfile: null,
    assistantDisplayName: 'Buddy',
    tasks: [],
    progress: null,
    activeThreads: {
      thr_media: {
        threadId: 'thr_media',
        title: '制作动画短片',
        toolName: mockUseRemoteState.toolName,
        actionKind: mockUseRemoteState.actionKind,
        updatedAt: Date.now() - 32_000,
      },
    },
    browserTakeover: { active: false },
    prefs: {
      ...DEFAULT_MOBILE_PREFS,
      language: 'zh-CN',
      buddyVisible: true,
      buddyBubbles: true,
    },
    resolvedTheme: 'light',
    keyboardOpen: false,
    pendingShare: null,
    consumePendingShare: vi.fn(),
    updatePrefs: vi.fn(),
    refreshChat: vi.fn(async () => undefined),
    loadOlderMessages: vi.fn(async () => 0),
    loadingOlder: false,
    refreshTasks: vi.fn(async () => undefined),
    signalBuddyTyping: vi.fn(),
    signalBuddySent: vi.fn(),
  }),
}));

describe('BuddyHeaderStage live action states', () => {
  it('renders semantic video generation clip and non-timed live bubble in header', () => {
    const html = renderToStaticMarkup(
      <MemoryRouter initialEntries={['/chat']}>
        <BuddyHeaderStage onOpenDrawer={() => undefined} drawerOpen={false} />
      </MemoryRouter>,
    );

    expect(html).toContain('buddy-mark-action-video_gen');
    expect(html).toContain('buddy-live-dot-video_gen');
    expect(html).toContain('正在为你生成视频');
    expect(html).not.toMatch(/\b\d+s\b/i);
  });

  it('renders dedicated waiting_user and listening clips and live pills cleanly', () => {
    mockUseRemoteState.phase = 'waiting_user' as never;
    const waitHtml = renderToStaticMarkup(
      <MemoryRouter initialEntries={['/chat']}>
        <BuddyHeaderStage onOpenDrawer={() => undefined} drawerOpen={false} />
      </MemoryRouter>,
    );
    expect(waitHtml).toContain('buddy-mark-action-waiting_user');
    expect(waitHtml).toContain('等你确认一下哦~');

    mockUseRemoteState.phase = 'working';
  });

  it('never leaks raw shell commands into the live header capsule when bash runs', () => {
    mockUseRemoteState.actionKind = 'coding' as never;
    mockUseRemoteState.toolName = 'bash' as never;
    const html = renderToStaticMarkup(
      <MemoryRouter initialEntries={['/chat']}>
        <BuddyHeaderStage onOpenDrawer={() => undefined} drawerOpen={false} />
      </MemoryRouter>,
    );
    expect(html).toContain('buddy-mark-action-coding');
    expect(html).toContain('正在编写调试代码');
    expect(html).not.toContain('python');

    mockUseRemoteState.actionKind = 'video_gen';
    mockUseRemoteState.toolName = 'generate_video';
  });
});
