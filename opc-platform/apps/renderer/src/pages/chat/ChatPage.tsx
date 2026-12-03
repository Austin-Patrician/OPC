import { useEffect, useState } from 'react';
import { useNavigate, useOutletContext, useParams, useSearchParams } from 'react-router-dom';
import { ChatPanel } from '@/features/chat/ui/ChatPanel';
import { useChatRuntime } from '@/features/chat/model/useChatRuntime';
import type { AssistantActivity } from '@opc/shared/ipc';

/**
 * 对话页。
 *
 * 这里曾经是「左边会话列表 + 右边聊天」。v2 之后没有列表了：你始终只在和
 * 一个助手说话（Super-agent 的连续感），任务结果和需要用户处理的动作都回到这条会话里。
 */
export function ChatPage() {
  const { setChatActivity, setWelcomeVisible } = useOutletContext<{
    setChatActivity: (activity: AssistantActivity | undefined) => void;
    setWelcomeVisible: (visible: boolean) => void;
  }>();
  const { conversationId } = useParams<{ conversationId: string }>();
  const [searchParams] = useSearchParams();
  const targetMessageId = searchParams.get('message') ?? undefined;
  const navigate = useNavigate();
  const {
    conversations,
    agents,
    typingByConversation,
    activityByConversation,
    hasOlderMessagesByConversation,
    hydrated,
    sendMessage,
    markRead,
    loadOlderMessages,
  } = useChatRuntime();

  const active = conversations.find((item) => item.id === conversationId) ?? conversations[0];
  const activity = active ? activityByConversation[active.id] : undefined;
  const [resolving, setResolving] = useState(false);

  useEffect(() => {
    setChatActivity(activity);
    return () => setChatActivity(undefined);
  }, [activity, setChatActivity]);

  useEffect(() => {
    if (!active) setWelcomeVisible(false);
  }, [active, setWelcomeVisible]);

  // 没有会话就建一条：等首包快照到达后再判定，避免启动竞态重复调用 ensureAssistant。
  useEffect(() => {
    if (!hydrated || active || resolving) return;
    if (!window.opc?.chat.ensureAssistant) return;
    setResolving(true);
    void window.opc.chat
      .ensureAssistant()
      .then((id) => navigate(`/chat/${id}`, { replace: true }))
      .finally(() => setResolving(false));
  }, [active, hydrated, navigate, resolving]);

  useEffect(() => {
    if (!conversationId && active) {
      navigate(`/chat/${active.id}`, { replace: true });
    }
  }, [active, conversationId, navigate]);

  useEffect(() => {
    if (active) markRead(active.id);
  }, [active, markRead]);

  if (!active) {
    return (
      <div className="flex flex-1 flex-col items-center justify-center gap-3 bg-panel px-6 text-center">
        <p className="text-sm-plus font-medium text-ink">还没有可以对话的执行体</p>
        <p className="max-w-[24rem] text-xs leading-relaxed text-ink-tertiary">
          配好模型之后，这里会直接出现和助手的对话——不需要先挑一个人。
        </p>
      </div>
    );
  }

  return (
    <ChatPanel
      key={active.id}
      conversation={active}
      agents={agents}
      typingNames={typingByConversation[active.id] ?? []}
      activityPhase={activity?.phase}
      targetMessageId={targetMessageId}
      hasOlderMessages={hasOlderMessagesByConversation[active.id] ?? false}
      loadOlderMessages={(beforeMessageId) => loadOlderMessages(active.id, beforeMessageId)}
      onWelcomeVisibilityChange={setWelcomeVisible}
      onSend={(text, mentionIds, attachments) => sendMessage({ conversationId: active.id, text, mentionIds, attachments })}
    />
  );
}
