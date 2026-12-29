import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { openCompanyDatabase } from '../data/companyDatabase';
import { ChatService, ROUTER_ID } from './chatService';

/**
 * 聊天窗口里对面那个人是 Router，不是某个执行体。
 *
 * 这是 Super-agent 双层架构的第一条（docs/v2/04-superagent-check.md §1）：Router
 * 承接人类交互与分派，Worker 在隔离的上下文里干活、不直接对人说话。压扁这一层
 * 就是 v1 那个「单会话阻塞」的问题。
 */
describe('ChatService：Router 是聊天的对面', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('没有执行体也能开出一条会话——Router 常驻，不需要谁来当门面', () => {
    const chat = new ChatService({ agents: [], conversations: [] });
    const id = chat.ensureAssistant();
    const conversation = chat.getSnapshot().conversations.find((item) => item.id === id)!;

    expect(conversation.kind).toBe('dm');
    expect(conversation.memberIds).toEqual([ROUTER_ID]);
  });

  it('你说的话变成一条 Trigger，聊天本身不生成回复', async () => {
    // 故意留一个执行体在快照里：他要是不该被叫来回答，留着也不会被叫。
    const chat = new ChatService({ agents: [], conversations: [] });
    const triggers: { conversationId: string; messageId: string; text: string }[] = [];
    chat.onUserMessage = (input) => triggers.push(input);

    const id = chat.ensureAssistant();
    chat.sendMessage({ conversationId: id, text: '上次那个报表做完了吗' });
    await vi.advanceTimersByTimeAsync(1_000);

    const conversation = chat.getSnapshot().conversations.find((item) => item.id === id)!;
    // 只有你那一条。回复要等 Router 决定，不是这里编出来的。
    expect(conversation.messages).toHaveLength(1);
    expect(conversation.messages[0]!.senderId).toBe('user');
    expect(triggers).toEqual([
      {
        conversationId: id,
        messageId: conversation.messages[0]!.id,
        text: '上次那个报表做完了吗',
      },
    ]);
  });

  it('为当前会话维护助手阶段，并在完成后短暂回到在线', async () => {
    const chat = new ChatService({ agents: [], conversations: [] });
    const id = chat.ensureAssistant();

    chat.sendMessage({ conversationId: id, text: '生成一张图片' });
    expect(chat.getActivity(id)?.phase).toBe('delivered');
    chat.setActivity(id, 'thinking');
    chat.setActivity(id, 'delegating');
    chat.setActivity(id, 'working');
    chat.setActivity(id, 'organizing');
    chat.setActivity(id, 'typing');
    chat.completeActivity(id);
    expect(chat.getActivity(id)?.phase).toBe('completed');

    await vi.advanceTimersByTimeAsync(1_800);
    expect(chat.getActivity(id)?.phase).toBe('idle');
  });

  it('新一轮消息会使旧的完成回调失效', () => {
    const chat = new ChatService({ agents: [], conversations: [] });
    const id = chat.ensureAssistant();
    const first = chat.beginActivity(id)!;
    chat.completeActivity(id, first);
    const second = chat.beginActivity(id)!;

    expect(chat.completeActivity(id, first)).toBe(false);
    expect(chat.getActivity(id)?.phase).toBe('delivered');
    expect(second).toBeGreaterThan(first);
  });

  it('Router 说话走唯一的出口，署名是它自己', () => {
    const chat = new ChatService({ agents: [], conversations: [] });
    const id = chat.ensureAssistant();

    chat.appendRouterMessage(id, '三条线都在跑，最短的那条十分钟内有结果。');

    const conversation = chat.getSnapshot().conversations.find((item) => item.id === id)!;
    const reply = conversation.messages.at(-1)!;
    expect(reply.senderId).toBe(ROUTER_ID);
    expect(reply.senderName).toBe('助手');
  });

  it('Router 回复按顺序保留结构化媒体内容块', () => {
    const chat = new ChatService({ agents: [], conversations: [] });
    const id = chat.ensureAssistant();
    const content = [
      { type: 'markdown' as const, text: '结果如下' },
      { type: 'image' as const, source: { type: 'url' as const, url: 'https://example.com/chart.png' }, alt: '图表' },
    ];

    chat.appendRouterMessage(id, '结果如下', content);

    expect(chat.readTranscript(id).at(-1)?.content).toEqual(content);
  });

  it('工具审批处理后移除整条审批消息，并更新会话预览', () => {
    const chat = new ChatService({ agents: [], conversations: [] });
    const id = chat.ensureAssistant();

    chat.appendRouterMessage(id, '前一条结论');
    chat.appendApprovalCard(id, {
      type: 'approval',
      reportId: 'report-1',
      threadId: 'thread-1',
      taskId: 'task-1',
      tool: 'mcp__fs__write',
      title: '需要允许写入文件',
      body: '请确认是否继续',
      state: 'pending',
    });

    chat.updateApprovalCard('report-1', 'allowed');

    const conversation = chat.getSnapshot().conversations.find((item) => item.id === id)!;
    expect(conversation.messages).toHaveLength(1);
    expect(conversation.messages[0]?.text).toBe('前一条结论');
    expect(conversation.lastMessage).toBe('助手: 前一条结论');
  });

  it('混合消息只移除审批块，保留其他内容', () => {
    const chat = new ChatService({ agents: [], conversations: [] });
    const id = chat.ensureAssistant();

    chat.appendRouterMessage(id, '结果和权限请求', [
      { type: 'markdown', text: '结果已经准备好' },
      {
        type: 'approval',
        reportId: 'report-2',
        threadId: 'thread-2',
        taskId: 'task-2',
        tool: 'mcp__fs__write',
        title: '需要允许写入文件',
        body: '请确认是否继续',
        state: 'pending',
      },
    ]);

    chat.updateApprovalCard('report-2', 'denied');

    const message = chat.getSnapshot().conversations.find((item) => item.id === id)!.messages[0]!;
    expect(message.content).toEqual([{ type: 'markdown', text: '结果已经准备好' }]);
  });

  it('工作流确认处理后也移除卡片，而不是留下已处理状态', () => {
    const chat = new ChatService({ agents: [], conversations: [] });
    const id = chat.ensureAssistant();
    chat.appendWorkflowCard(id, {
      type: 'workflow',
      reportId: 'report-workflow-1',
      threadId: 'thread-workflow-1',
      taskId: 'task-workflow-1',
      kind: 'report',
      title: '任务需要确认',
      body: '请确认结果',
      state: 'pending',
    });

    chat.updateWorkflowCard('report-workflow-1', 'resolved');

    const conversation = chat.getSnapshot().conversations.find((item) => item.id === id)!;
    expect(conversation.messages).toEqual([]);
    expect(conversation.lastMessage).toBe('还没有对话');
  });

  it('工作流卡移除后切换页面重载不会再次出现等待确认', () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'opc-chat-workflow-'));
    const db = openCompanyDatabase(path.join(dir, 'company.db'));
    try {
      const chat = new ChatService({ agents: [], conversations: [], db });
      const id = chat.ensureAssistant();
      chat.appendWorkflowCard(id, {
        type: 'workflow',
        reportId: 'report-workflow-2',
        threadId: 'thread-workflow-2',
        kind: 'report',
        title: '任务需要确认',
        body: '请确认结果',
        state: 'pending',
      });
      chat.updateWorkflowCard('report-workflow-2', 'resolved');

      const reloaded = new ChatService({ agents: [], conversations: [], db });
      const conversation = reloaded.getSnapshot().conversations.find((item) => item.id === id)!;
      expect(conversation.messages).toEqual([]);
    } finally {
      db.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('数据库会话只载入最近 100 条，旧消息按游标分批读取且 transcript 保持完整', () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'opc-chat-pages-'));
    const db = openCompanyDatabase(path.join(dir, 'company.db'));
    try {
      const seed = new ChatService({ agents: [], conversations: [], db });
      const id = seed.ensureAssistant();
      const insert = db.prepare('INSERT INTO message (id, conversation_id, payload, created_at) VALUES (?, ?, ?, ?)');
      for (let index = 0; index < 205; index += 1) {
        const message = {
          id: `history-${index}`,
          kind: 'text',
          senderId: index % 2 === 0 ? 'user' : ROUTER_ID,
          senderName: index % 2 === 0 ? '用户' : '助手',
          timestamp: '09:00',
          text: `消息 ${index}`,
        };
        insert.run(message.id, id, JSON.stringify(message), 1_000 + index);
      }

      const chat = new ChatService({ agents: [], conversations: [], db });
      const recent = chat.getSnapshot().conversations[0]!.messages;
      expect(recent).toHaveLength(100);
      expect(recent[0]?.id).toBe('history-105');
      expect(chat.getSnapshot().hasOlderMessagesByConversation[id]).toBe(true);
      const searchPage = chat.searchMessages({ conversationId: id, query: '消息 2', senderId: ROUTER_ID, limit: 2 });
      expect(searchPage.results.map(({ message }) => message.id)).toEqual(['history-203', 'history-201']);
      expect(searchPage.hasMore).toBe(true);
      // Matching odd indices starting with "2": 21,23,25,27,29 (5) + 201,203 (2) = 7
      expect(searchPage.total).toBe(7);

      const otherConvSearch = chat.searchMessages({ conversationId: 'non-existent', query: '消息 2' });
      expect(otherConvSearch.results).toEqual([]);
      expect(otherConvSearch.total).toBe(0);
      expect(otherConvSearch.hasMore).toBe(false);

      const firstPage = chat.loadOlderMessages(id, 'history-105');
      expect(firstPage.messages.map((message) => message.id)).toEqual(
        Array.from({ length: 100 }, (_, index) => `history-${index + 5}`),
      );
      expect(firstPage.hasMore).toBe(true);

      chat.appendRouterMessage(id, '新消息');
      const nextPage = chat.loadOlderMessages(id, 'history-5');
      expect(nextPage.messages.map((message) => message.id)).toEqual(
        Array.from({ length: 5 }, (_, index) => `history-${index}`),
      );
      expect(nextPage.hasMore).toBe(false);
      expect(chat.getSnapshot().conversations[0]!.messages).toHaveLength(100);
      expect(chat.readTranscript(id)).toHaveLength(206);
    } finally {
      db.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('最新窗口之外的审批卡仍能恢复并从持久化历史中移除', () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'opc-chat-old-card-'));
    const db = openCompanyDatabase(path.join(dir, 'company.db'));
    try {
      const seed = new ChatService({ agents: [], conversations: [], db });
      const id = seed.ensureAssistant();
      const insert = db.prepare('INSERT INTO message (id, conversation_id, payload, created_at) VALUES (?, ?, ?, ?)');
      const content = [{
        type: 'approval' as const,
        reportId: 'old-report',
        threadId: 'thread-old',
        tool: 'mcp__fs__write',
        title: '需要允许写入文件',
        body: '请确认',
        state: 'pending' as const,
      }];
      insert.run('old-card-message', id, JSON.stringify({
        id: 'old-card-message', kind: 'text', senderId: ROUTER_ID, senderName: '助手', timestamp: '08:00',
        text: '请确认', content,
      }), 1);
      for (let index = 0; index < 105; index += 1) {
        const message = {
          id: `recent-${index}`, kind: 'text', senderId: 'user', senderName: '用户', timestamp: '09:00', text: `消息 ${index}`,
        };
        insert.run(message.id, id, JSON.stringify(message), 2 + index);
      }

      const chat = new ChatService({ agents: [], conversations: [], db });
      expect(chat.getSnapshot().conversations[0]!.messages).toHaveLength(100);
      expect(chat.readActionCards().some(({ block }) => block.type === 'approval' && block.reportId === 'old-report')).toBe(true);
      chat.updateApprovalCard('old-report', 'allowed');
      expect(chat.readTranscript(id).some((message) => message.id === 'old-card-message')).toBe(false);
      expect(chat.readActionCards().some(({ block }) => block.type === 'approval' && block.reportId === 'old-report')).toBe(false);
    } finally {
      db.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('审批消息删除后不会在数据库重载时复现', () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'opc-chat-approval-'));
    const db = openCompanyDatabase(path.join(dir, 'company.db'));
    try {
      const chat = new ChatService({ agents: [], conversations: [], db });
      const id = chat.ensureAssistant();
      chat.appendApprovalCard(id, {
        type: 'approval',
        reportId: 'report-3',
        threadId: 'thread-3',
        taskId: 'task-3',
        tool: 'mcp__fs__write',
        title: '需要允许写入文件',
        body: '请确认是否继续',
        state: 'pending',
      });
      chat.updateApprovalCard('report-3', 'allowed');

      const reloaded = new ChatService({ agents: [], conversations: [], db });
      const conversation = reloaded.getSnapshot().conversations.find((item) => item.id === id)!;
      expect(conversation.messages).toEqual([]);
      expect(conversation.lastMessage).toBe('还没有对话');
    } finally {
      db.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('任务进度不会写入对话消息流', () => {
    const chat = new ChatService({ agents: [], conversations: [] });
    const id = chat.ensureAssistant();
    chat.upsertTaskCard({ id: 'task-1' } as never);
    expect(chat.readTranscript(id)).toEqual([]);
  });

  it('Router 流式消息只在完成后落库，清理时不留下半截正文', () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'opc-chat-stream-'));
    const db = openCompanyDatabase(path.join(dir, 'company.db'));
    try {
      const chat = new ChatService({ agents: [], conversations: [], db });
      const id = chat.ensureAssistant();
      const messageId = chat.beginRouterStream(id)!;
      chat.updateRouterStream(id, messageId, '半截');
      const during = chat.getSnapshot().conversations.find((item) => item.id === id)!;
      expect(during.messages[0]?.streaming).toBe(true);
      expect((db.prepare('SELECT COUNT(*) AS count FROM message').get() as { count: number }).count).toBe(0);

      chat.finishRouterStream(id, messageId, '完整答复');
      const after = chat.getSnapshot().conversations.find((item) => item.id === id)!;
      expect(after.messages[0]?.text).toBe('完整答复');
      expect(after.messages[0]?.streaming).toBe(false);
      expect((db.prepare('SELECT COUNT(*) AS count FROM message').get() as { count: number }).count).toBe(1);

      const second = chat.beginRouterStream(id)!;
      chat.updateRouterStream(id, second, '会被清除');
      chat.clearRouterStream(id);
      expect(chat.getSnapshot().conversations.find((item) => item.id === id)!.messages.map((m) => m.text)).toEqual(['完整答复']);
    } finally {
      db.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('Router 流式增量更新对快照广播按 40ms 节流，但 getSnapshot 同步最新且完成时立即刷新', async () => {
    const chat = new ChatService({ agents: [], conversations: [] });
    const id = chat.ensureAssistant();
    const snapshots: string[] = [];
    chat.subscribe((snapshot) => {
      const text = snapshot.conversations.find((item) => item.id === id)?.messages.at(-1)?.text;
      if (text !== undefined) snapshots.push(text);
    });

    const messageId = chat.beginRouterStream(id)!;
    // 首包立即推送（之前的 setActivity('typing') 还没有消息正文）
    chat.updateRouterStream(id, messageId, 'A');
    expect(snapshots).toEqual(['A']);

    // 40ms 内连续高频增量：getSnapshot 始终同步最新，但订阅广播合并到 40ms 尾部一次
    await vi.advanceTimersByTimeAsync(10);
    chat.updateRouterStream(id, messageId, 'AB');
    chat.updateRouterStream(id, messageId, 'ABC');
    expect(chat.getSnapshot().conversations[0]?.messages.at(-1)?.text).toBe('ABC');
    expect(snapshots).toEqual(['A']);

    await vi.advanceTimersByTimeAsync(30);
    expect(snapshots).toEqual(['A', 'ABC']);

    // 紧接着高频更新后再立即 finishRouterStream：应取消待定定时器并立即推送最终结果
    await vi.advanceTimersByTimeAsync(5);
    chat.updateRouterStream(id, messageId, 'ABCD');
    expect(snapshots).toEqual(['A', 'ABC']);
    chat.finishRouterStream(id, messageId, 'ABCDE');
    expect(snapshots).toEqual(['A', 'ABC', 'ABCDE', 'ABCDE']);

    // 确保定时器已清空，不会再多推旧快照
    await vi.advanceTimersByTimeAsync(100);
    expect(snapshots).toEqual(['A', 'ABC', 'ABCDE', 'ABCDE']);
    chat.dispose();
  });

  it('初始旧会话会隐藏历史任务卡并从最新可见消息生成预览', () => {
    const chat = new ChatService({ agents: [], conversations: [{
      id: 'legacy', title: '旧会话', kind: 'dm', memberIds: [ROUTER_ID],
      lastMessage: '旧任务卡', timestamp: '08:00',
      messages: [
        { id: 'card', kind: 'task', senderId: 'worker', senderName: '执行体', timestamp: '08:00', task: {} } as never,
        { id: 'reply', kind: 'text', senderId: ROUTER_ID, senderName: '助手', timestamp: '08:01', text: '已经完成' },
      ],
    }] });
    const conversation = chat.getSnapshot().conversations[0]!;
    expect(conversation.messages.map((message) => message.id)).toEqual(['reply']);
    expect(conversation.lastMessage).toBe('助手: 已经完成');
  });

  it('再点一次不会开出第二条会话', () => {
    const chat = new ChatService({ agents: [], conversations: [] });
    expect(chat.ensureAssistant()).toBe(chat.ensureAssistant());
    expect(chat.getSnapshot().conversations).toHaveLength(1);
  });

  it('老数据里和执行体的旧私聊也不会有人替它回答', async () => {
    // v1 的库可能还留着"你 ↔ 某个员工"的会话。那条路上曾经有一个执行体用它的
    // 岗位人设直接回话（§2.2 明令禁止）。现在不管话落在哪条会话上，都只是给 Router
    // 的一条 Trigger。
    const chat = new ChatService({
      agents: [{ id: 'worker-1', name: '李雷', role: '工程师' } as never],
      conversations: [
        {
          id: 'dm-worker-1',
          title: '李雷',
          kind: 'dm',
          memberIds: ['worker-1'],
          messages: [],
          lastMessage: '',
          timestamp: '00:00',
        },
      ],
    });
    const triggers: { conversationId: string; messageId: string; text: string }[] = [];
    chat.onUserMessage = (input) => triggers.push(input);

    chat.sendMessage({ conversationId: 'dm-worker-1', text: '那个报表呢' });
    await vi.advanceTimersByTimeAsync(2_000);

    const conversation = chat.getSnapshot().conversations[0]!;
    expect(conversation.messages).toHaveLength(1);
    expect(conversation.messages[0]!.senderId).toBe('user');
    expect(triggers).toEqual([
      {
        conversationId: 'dm-worker-1',
        messageId: conversation.messages[0]!.id,
        text: '那个报表呢',
      },
    ]);
  });

  it('readRecentTranscript 返回倒序有界最近消息且按时间正序排列，persist 仅写变更行', () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'opc-chat-recent-'));
    const db = openCompanyDatabase(path.join(dir, 'company.db'));
    try {
      const chat = new ChatService({ agents: [], conversations: [], db });
      const id = chat.ensureAssistant();
      for (let i = 1; i <= 12; i += 1) {
        chat.sendMessage({ conversationId: id, text: `msg-${i}` });
      }
      const recent = chat.readRecentTranscript(id, 4);
      expect(recent.map((m) => m.text)).toEqual(['msg-9', 'msg-10', 'msg-11', 'msg-12']);

      const reloaded = new ChatService({ agents: [], conversations: [], db });
      expect(reloaded.readRecentTranscript(id, 3).map((m) => m.text)).toEqual(['msg-10', 'msg-11', 'msg-12']);
    } finally {
      db.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('clearConversation 会清空消息库表、重置流态与活动状态并在重载后保持空白', () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'opc-chat-clear-'));
    const db = openCompanyDatabase(path.join(dir, 'company.db'));
    try {
      const chat = new ChatService({ agents: [], conversations: [], db });
      const id = chat.ensureAssistant();
      chat.sendMessage({ conversationId: id, text: '上一轮的问题' });
      chat.appendRouterMessage(id, '上一轮的回答');
      chat.setActivity(id, 'thinking');

      const cleared = chat.clearConversation(id);
      expect(cleared).toBe(2);

      const snapshot = chat.getSnapshot();
      const conversation = snapshot.conversations.find((item) => item.id === id)!;
      expect(conversation.messages).toEqual([]);
      expect(conversation.lastMessage).toBe('还没有对话');
      expect(snapshot.activityByConversation[id]?.phase).toBe('idle');
      expect(snapshot.hasOlderMessagesByConversation[id]).toBe(false);
      expect(
        (db.prepare('SELECT COUNT(*) AS count FROM message WHERE conversation_id = ?').get(id) as { count: number })
          .count,
      ).toBe(0);

      const reloaded = new ChatService({ agents: [], conversations: [], db });
      expect(reloaded.getSnapshot().conversations.find((item) => item.id === id)?.messages).toEqual([]);
    } finally {
      db.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('toggleReaction 支持 Router 与用户双向表情表态、持久化到 SQLite 且不唤醒 Router', () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'opc-chat-react-'));
    const db = openCompanyDatabase(path.join(dir, 'company.db'));
    try {
      const chat = new ChatService({ agents: [], conversations: [], db });
      const userWakeups: string[] = [];
      chat.onUserMessage = (input) => userWakeups.push(input.messageId);
      const id = chat.ensureAssistant();

      chat.sendMessage({ conversationId: id, text: '帮我查一下今天的日志' });
      const msgId = chat.getSnapshot().conversations[0]!.messages[0]!.id;
      expect(userWakeups).toEqual([msgId]);

      const routerAck = chat.toggleReaction({
        conversationId: id,
        messageId: msgId,
        emoji: '🫡',
        actor: 'router',
        mode: 'add',
      });
      expect(routerAck).toEqual({ ok: true, action: 'added', emoji: '🫡' });

      // User toggles +1 onto the same emoji silently (no Router wakeup)
      const userPlusOne = chat.toggleReaction({
        conversationId: id,
        messageId: msgId,
        emoji: '🫡',
        actor: 'user',
        mode: 'toggle',
      });
      expect(userPlusOne).toEqual({ ok: true, action: 'added', emoji: '🫡' });
      expect(userWakeups).toHaveLength(1);

      // Persists across restart
      const reloaded = new ChatService({ agents: [], conversations: [], db });
      const persisted = reloaded.getSnapshot().conversations[0]!.messages[0]!;
      expect(persisted.reactions?.map((r) => `${r.actor}:${r.emoji}`)).toEqual([
        'router:🫡',
        'user:🫡',
      ]);

      // Toggle off user's +1 keeps Router's reaction
      const userRemoved = reloaded.toggleReaction({
        conversationId: id,
        messageId: msgId,
        emoji: '🫡',
        actor: 'user',
        mode: 'toggle',
      });
      expect(userRemoved).toEqual({ ok: true, action: 'removed', emoji: '🫡' });
      expect(reloaded.getSnapshot().conversations[0]!.messages[0]!.reactions).toHaveLength(1);
    } finally {
      db.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('reactToMirroredMessage 通过外部渠道 externalMessageId 精准关联桌面镜像气泡', () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'opc-chat-mirror-react-'));
    const db = openCompanyDatabase(path.join(dir, 'company.db'));
    try {
      const chat = new ChatService({ agents: [], conversations: [], db });
      const mirroredId = chat.appendMirroredUserMessage({
        text: '飞书发来的消息',
        channelMeta: {
          channelId: 'feishu',
          channelName: '飞书 / Lark',
          chatKind: 'p2p',
          chatId: 'oc_1',
          senderName: '张三',
          direction: 'inbound',
          externalMessageId: 'om_ext_99',
          replyAddress: 'feishu:chat:oc_1',
        },
      });
      expect(mirroredId).toBeTruthy();

      const res = chat.reactToMirroredMessage('feishu', 'om_ext_99', '👌', 'router');
      expect(res).toEqual({ ok: true, action: 'added', emoji: '👌' });

      const msg = chat.getSnapshot().conversations[0]!.messages.find((m) => m.id === mirroredId);
      expect(msg?.reactions?.map((r) => r.emoji)).toEqual(['👌']);
    } finally {
      db.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('sendMessage 持久化可选 quoteMeta 并在重载数据库后保持完整', () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'opc-chat-quote-meta-'));
    const db = openCompanyDatabase(path.join(dir, 'company.db'));
    try {
      const chat = new ChatService({ agents: [], conversations: [], db });
      const id = chat.ensureAssistant();
      chat.sendMessage({
        conversationId: id,
        text: '> 理解，但你这个号的风险其实很低\n\n那就好，我真的担心号没了',
        quoteMeta: {
          actor: 'assistant',
          sourceLabel: '小助',
          messageId: 'msg-assistant-1',
        },
      });

      const reloaded = new ChatService({ agents: [], conversations: [], db });
      const saved = reloaded.getSnapshot().conversations[0]!.messages[0];
      expect(saved?.quoteMeta).toEqual({
        actor: 'assistant',
        sourceLabel: '小助',
        messageId: 'msg-assistant-1',
      });
    } finally {
      db.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('sendMessage 持久化多个 inlineQuotes 并可与 quoteMeta 共存', () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'opc-chat-inline-quotes-'));
    const db = openCompanyDatabase(path.join(dir, 'company.db'));
    try {
      const chat = new ChatService({ agents: [], conversations: [], db });
      const id = chat.ensureAssistant();
      const body = '对比 “写，告诉我它指” 和 “第二个词”';
      const start1 = body.indexOf('“写，告诉我它指”');
      const end1 = start1 + '“写，告诉我它指”'.length;
      const start2 = body.indexOf('“第二个词”');
      const end2 = start2 + '“第二个词”'.length;
      chat.sendMessage({
        conversationId: id,
        text: `> 原整条消息\n\n${body}`,
        quoteMeta: { actor: 'assistant', sourceLabel: '小助', messageId: 'msg-reply-1' },
        inlineQuotes: [
          { start: start1, end: end1, text: '写，告诉我它指', actor: 'assistant', sourceLabel: '小助', messageId: 'msg-a1' },
          { start: start2, end: end2, text: '第二个词', actor: 'user', sourceLabel: '我', messageId: 'msg-u1' },
        ],
      });

      const reloaded = new ChatService({ agents: [], conversations: [], db });
      const saved = reloaded.getSnapshot().conversations[0]!.messages[0];
      expect(saved?.quoteMeta).toEqual({
        actor: 'assistant',
        sourceLabel: '小助',
        messageId: 'msg-reply-1',
      });
      expect(saved?.inlineQuotes).toEqual([
        { start: start1, end: end1, text: '写，告诉我它指', actor: 'assistant', sourceLabel: '小助', messageId: 'msg-a1' },
        { start: start2, end: end2, text: '第二个词', actor: 'user', sourceLabel: '我', messageId: 'msg-u1' },
      ]);
    } finally {
      db.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
