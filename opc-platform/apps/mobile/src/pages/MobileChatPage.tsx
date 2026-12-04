import { memo, useCallback, useEffect, useRef, useState } from 'react';
import { ArrowDown, History, Loader2, Sparkles, X } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import type { ChatAttachmentRef, Message } from '@opc/shared/domain';
import type { DocPreviewSource } from '@opc/shared/ipc';
import { useRemote } from '../app/RemoteContext';
import { hapticTap } from '../native/androidBridge';
import { DocPreviewDialog } from '../shared/DocPreviewDialog';
import { MobileBuddyMark } from '../components/MobileBuddyMark';
import { MobileComposer, type MobileComposerHandle } from '../components/MobileComposer';
import {
  ApprovalBlockCard,
  ArtifactFileButton,
  AssistantMessageFooter,
  MarkdownProse,
  QuestionBlockCard,
  RemoteAttachmentMedia,
  RemoteMediaBlock,
} from '../components/MessageBlocks';

const EMPTY_MESSAGES: Message[] = [];

const QUICK_PROMPTS = [
  '帮我总结一下今天电脑上的工作进度',
  '看看当前桌面浏览器正在打开什么页面',
  '每天早上 9 点帮我整理一份行业早报',
] as const;

function messagePlainText(msg: Message): string {
  if (msg.content && msg.content.length > 0) {
    return msg.content
      .map((b) => (b.type === 'markdown' ? b.text : ''))
      .filter(Boolean)
      .join('\n\n');
  }
  return msg.text || '';
}

export function MobileChatPage() {
  const navigate = useNavigate();
  const {
    bridge,
    connection,
    chatSnapshot,
    assistantDisplayName,
    prefs,
    pendingShare,
    consumePendingShare,
    loadOlderMessages,
    loadingOlder,
  } = useRemote();

  const composerRef = useRef<MobileComposerHandle>(null);
  const [stagedAttachments, setStagedAttachments] = useState<ChatAttachmentRef[]>([]);
  const [uploading, setUploading] = useState(false);
  const [bannerError, setBannerError] = useState<string | null>(null);
  const [previewSource, setPreviewSource] = useState<{ source: DocPreviewSource; title: string } | null>(null);
  const [imageModal, setImageModal] = useState<{ src: string; title: string } | null>(null);
  const [atBottom, setAtBottom] = useState(true);

  const scrollerRef = useRef<HTMLElement | null>(null);
  const listEndRef = useRef<HTMLDivElement | null>(null);
  const imageDialogRef = useRef<HTMLDialogElement | null>(null);
  const lastCountRef = useRef(0);

  const conversation = chatSnapshot?.conversations[0];
  const hasOlderMessages = Boolean(
    conversation && chatSnapshot?.hasOlderMessagesByConversation?.[conversation.id],
  );
  const messages = conversation?.messages ?? EMPTY_MESSAGES;
  const activity = conversation ? chatSnapshot?.activityByConversation[conversation.id] : undefined;
  const isBusy =
    Boolean(activity) &&
    ['thinking', 'delegating', 'working', 'organizing', 'typing'].includes(activity!.phase);
  const canBrowserTakeover = connection.tier === 'browser_takeover';

  // Consume Android Share Intent payloads directly into composer.
  useEffect(() => {
    if (!pendingShare) return;
    const pieces = [pendingShare.text, pendingShare.url].filter(Boolean).join('\n');
    if (pieces) composerRef.current?.fillDraft(pieces, 'append');
    if (pendingShare.dataBase64 && pendingShare.fileName && connection.phase === 'connected') {
      const bin = atob(pendingShare.dataBase64);
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i += 1) bytes[i] = bin.charCodeAt(i);
      const blob = new Blob([bytes], { type: pendingShare.mimeType || 'application/octet-stream' });
      void bridge
        .uploadAttachment(blob, pendingShare.fileName, pendingShare.mimeType)
        .then((ref) => setStagedAttachments((prev) => [...prev, ref]))
        .catch((err) => setBannerError(err instanceof Error ? err.message : String(err)));
    }
    consumePendingShare();
  }, [bridge, connection.phase, consumePendingShare, pendingShare]);

  useEffect(() => {
    if (atBottom || messages.length > lastCountRef.current) {
      listEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
    lastCountRef.current = messages.length;
  }, [atBottom, messages.length, activity?.phase]);

  useEffect(() => {
    if (imageModal && imageDialogRef.current && !imageDialogRef.current.open) {
      imageDialogRef.current.showModal();
    } else if (!imageModal && imageDialogRef.current?.open) {
      imageDialogRef.current.close();
    }
  }, [imageModal]);

  const handleScroll = useCallback(() => {
    const el = scrollerRef.current;
    if (!el) return;
    const distFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    setAtBottom(distFromBottom < 80);
  }, []);

  const jumpToBottom = () => {
    setAtBottom(true);
    listEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  };

  const handleUploadFiles = async (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    setUploading(true);
    setBannerError(null);
    try {
      const uploaded: ChatAttachmentRef[] = [];
      for (const file of Array.from(fileList)) {
        const ref = await bridge.uploadAttachment(file, file.name, file.type);
        uploaded.push(ref);
      }
      setStagedAttachments((prev) => [...prev, ...uploaded]);
    } catch (err) {
      setBannerError(err instanceof Error ? err.message : String(err));
    } finally {
      setUploading(false);
    }
  };

  const handleSend = async (draft: string, attachments: ChatAttachmentRef[]) => {
    if (connection.phase !== 'connected') {
      setBannerError('当前未连接到桌面端，请等待重连后再发送');
      return false;
    }
    void hapticTap('light');
    setBannerError(null);
    try {
      const conversationId = conversation?.id || (await bridge.call<string>('chat.ensureAssistant'));
      setAtBottom(true);
      await bridge.call('chat.sendMessage', {
        conversationId,
        text: draft.trim(),
        ...(attachments.length > 0 ? { attachments } : {}),
      });
      if (attachments.length > 0) {
        const sentIds = new Set(attachments.map((attachment) => attachment.id));
        setStagedAttachments((current) => current.filter((attachment) => !sentIds.has(attachment.id)));
      }
      return true;
    } catch (err) {
      setBannerError(err instanceof Error ? err.message : String(err));
      return false;
    }
  };

  const handleStop = async () => {
    void hapticTap('medium');
    await bridge.call('chat.interrupt', { reason: '手机端点击停止' }).catch(() => undefined);
  };

  const openBrowser = useCallback(() => navigate('/browser'), [navigate]);
  const previewImage = useCallback((src: string, title: string) => setImageModal({ src, title }), []);
  const previewDoc = useCallback((source: DocPreviewSource, title: string) => setPreviewSource({ source, title }), []);
  const useBubbleAgent = prefs.chatStyle === 'bubble';

  return (
    <div className="relative flex h-full min-h-0 flex-col bg-[var(--m-bg)]">
      {bannerError ? (
        <div
          role="alert"
          className="flex shrink-0 items-center justify-between gap-2 border-b border-[var(--m-danger)]/20 bg-[var(--m-danger)]/10 px-4 py-2 text-xs text-[var(--m-danger)]"
        >
          <span className="min-w-0 flex-1">{bannerError}</span>
          <button
            type="button"
            aria-label="关闭提示"
            onClick={() => setBannerError(null)}
            className="rounded-lg p-1"
          >
            <X size={15} />
          </button>
        </div>
      ) : null}

      {/* Scrollable conversation stream */}
      <main
        ref={scrollerRef}
        onScroll={handleScroll}
        className="mobile-scroll-pane m-scroll min-h-0 flex-1 overflow-y-auto px-4 py-4"
      >
        <div className="mx-auto flex min-h-full max-w-2xl flex-col space-y-5">
          {messages.length === 0 ? (
            <div className="flex flex-1 flex-col items-center justify-center py-6 text-center">
              <MobileBuddyMark
                size="xl"
                phase={activity?.phase ?? 'idle'}
                animated={prefs.buddyAnimated}
                interactive
              />
              <h2 className="mt-4 text-lg font-semibold tracking-tight text-[var(--m-ink)]">
                你好，我是 {assistantDisplayName}
              </h2>
              <p className="mt-1.5 max-w-xs text-[0.8125rem] leading-relaxed text-[var(--m-ink-tertiary)]">
                随时给电脑发一条指令、拍照片或传文档，成品结果会直接送回手机查阅。
              </p>

              <div className="mt-6 flex w-full max-w-sm flex-col gap-2">
                {QUICK_PROMPTS.map((prompt) => (
                  <button
                    key={prompt}
                    type="button"
                    onClick={() => {
                      void hapticTap('light');
                      composerRef.current?.fillDraft(prompt);
                    }}
                    className="mobile-touch-target flex items-center gap-2.5 rounded-2xl border border-[var(--m-border)] bg-[var(--m-surface)] px-3.5 py-2.5 text-left text-[0.8125rem] font-medium text-[var(--m-ink-secondary)] shadow-[var(--m-shadow-card)] transition hover:border-[var(--m-border-strong)] hover:text-[var(--m-ink)] active:scale-[0.99]"
                  >
                    <Sparkles size={14} className="shrink-0 text-[var(--m-accent)]" />
                    <span className="min-w-0 flex-1">{prompt}</span>
                  </button>
                ))}
              </div>
            </div>
          ) : (
            <>
              {hasOlderMessages && conversation ? (
                <div className="flex justify-center pt-1">
                  <button
                    type="button"
                    disabled={loadingOlder || connection.phase !== 'connected'}
                    onClick={() => void loadOlderMessages(conversation.id)}
                    className="mobile-touch-target inline-flex items-center gap-1.5 rounded-full border border-[var(--m-border)] bg-[var(--m-surface)] px-3.5 text-xs font-medium text-[var(--m-ink-secondary)] shadow-[var(--m-shadow-card)] disabled:opacity-50"
                  >
                    {loadingOlder ? (
                      <Loader2 size={13} className="animate-spin" />
                    ) : (
                      <History size={13} />
                    )}
                    {loadingOlder ? '正在同步更早历史记录…' : '加载更早消息与历史媒体'}
                  </button>
                </div>
              ) : null}

              <MobileMessageList
                messages={messages}
                conversationId={conversation?.id}
                assistantDisplayName={assistantDisplayName}
                useBubbleAgent={useBubbleAgent}
                canBrowserTakeover={canBrowserTakeover}
                onPreviewImage={previewImage}
                onPreviewDoc={previewDoc}
                onOpenBrowser={openBrowser}
                onError={setBannerError}
              />
            </>
          )}
          <div ref={listEndRef} className="h-2 shrink-0" />
        </div>
      </main>

      {/* Jump to latest button matching desktop MessageStream */}
      {!atBottom && messages.length > 0 ? (
        <button
          type="button"
          onClick={jumpToBottom}
          aria-label="回到底部最新消息"
          className="absolute bottom-[calc(env(safe-area-inset-bottom,0px)+6.75rem)] left-1/2 z-10 inline-flex min-h-[34px] -translate-x-1/2 items-center gap-1.5 rounded-full border border-[var(--m-border)] bg-[var(--m-surface)] px-3.5 text-xs font-medium text-[var(--m-ink-secondary)] shadow-[var(--m-shadow-popover)]"
        >
          <ArrowDown size={14} />
          回到底部
        </button>
      ) : null}

      <MobileComposer
        ref={composerRef}
        stagedAttachments={stagedAttachments}
        onRemoveAttachment={(id) =>
          setStagedAttachments((prev) => prev.filter((item) => item.id !== id))
        }
        onUploadFiles={handleUploadFiles}
        onSend={handleSend}
        onStop={handleStop}
        onOpenBrowser={openBrowser}
        onError={setBannerError}
        uploading={uploading}
        isBusy={isBusy}
        canBrowserTakeover={canBrowserTakeover}
      />

      <DocPreviewDialog
        source={previewSource?.source ?? null}
        title={previewSource?.title}
        onClose={() => setPreviewSource(null)}
      />

      <dialog
        ref={imageDialogRef}
        aria-label={imageModal?.title || '图片预览'}
        {...({ closedby: 'any' } as Record<string, string>)}
        onClose={() => {
          if (imageDialogRef.current) imageDialogRef.current.returnValue = '';
          setImageModal(null);
        }}
        className="m-auto max-h-[88dvh] max-w-[94vw] rounded-2xl border border-[var(--m-border)] bg-[var(--m-surface)] p-2 shadow-2xl backdrop:bg-black/75"
      >
        {imageModal ? (
          <div className="relative">
            <img
              src={imageModal.src}
              alt={imageModal.title}
              className="max-h-[80dvh] rounded-xl object-contain"
            />
            <button
              type="button"
              aria-label="关闭图片预览"
              onClick={() => setImageModal(null)}
              className="mobile-touch-target absolute top-2 right-2 inline-flex items-center justify-center rounded-full bg-black/60 text-white"
            >
              <X size={18} />
            </button>
          </div>
        ) : null}
      </dialog>
    </div>
  );
}

interface MobileMessageListProps {
  messages: Message[];
  conversationId?: string;
  assistantDisplayName: string;
  useBubbleAgent: boolean;
  canBrowserTakeover: boolean;
  onPreviewImage: (src: string, title: string) => void;
  onPreviewDoc: (source: DocPreviewSource, title: string) => void;
  onOpenBrowser: () => void;
  onError: (message: string | null) => void;
}

const MobileMessageList = memo(function MobileMessageList({
  messages,
  conversationId,
  assistantDisplayName,
  useBubbleAgent,
  canBrowserTakeover,
  onPreviewImage,
  onPreviewDoc,
  onOpenBrowser,
  onError,
}: MobileMessageListProps) {
  return (
    <>
      {messages.map((msg) => {
        const isUser = msg.senderId === 'user' || msg.senderId === 'boss';

        if (msg.kind === 'system') {
          return (
            <div key={msg.id} className="flex justify-center py-1">
              <span className="rounded-full border border-[var(--m-border)] bg-[var(--m-surface-muted)] px-3 py-1 text-[0.6875rem] text-[var(--m-ink-tertiary)]">
                {msg.text}
              </span>
            </div>
          );
        }

        if (isUser) {
          return (
            <div key={msg.id} className="flex flex-col items-end">
              <div className="buddy-user-bubble max-w-[85%] rounded-[20px] rounded-br-[6px] px-4 py-2.5 text-[0.9375rem] leading-[1.6] break-words">
                {msg.text?.trim() ? <div className="whitespace-pre-wrap">{msg.text}</div> : null}
                {msg.attachments && msg.attachments.length > 0 ? (
                  <div className="mt-2 flex flex-col items-end gap-2">
                    {msg.attachments.map((att) => (
                      <RemoteAttachmentMedia
                        key={att.id}
                        conversationId={conversationId}
                        messageId={msg.id}
                        attachment={att}
                        onPreviewImage={onPreviewImage}
                        onOpenDoc={onPreviewDoc}
                      />
                    ))}
                  </div>
                ) : null}
              </div>
            </div>
          );
        }

        const plainText = messagePlainText(msg);
        const timeLabel = msg.timestamp || '';

        return (
          <article
            key={msg.id}
            className={
              useBubbleAgent
                ? 'max-w-[92%] rounded-[20px] rounded-bl-[6px] border border-[var(--m-border)] bg-[var(--m-surface)] px-4 py-3 shadow-[var(--m-shadow-card)]'
                : 'min-w-0 max-w-full'
            }
          >
            {/* Subtle Identity Strip (Meta Muse + Desktop Buddy editorial cadence) */}
            <div className="mb-1.5 flex items-center gap-2">
              <MobileBuddyMark size="xs" animated={false} showShadow={false} showAura={false} />
              <span className="text-xs font-semibold text-[var(--m-ink-secondary)]">
                {msg.senderId === 'router' ? assistantDisplayName : msg.senderName || assistantDisplayName}
              </span>
              {timeLabel ? (
                <span className="text-[0.6875rem] text-[var(--m-ink-quaternary)]">{timeLabel}</span>
              ) : null}
            </div>

            <div className="min-w-0 space-y-2.5">
              {msg.content && msg.content.length > 0 ? (
                msg.content.map((block, idx) => {
                  if (block.type === 'markdown') {
                    return (
                      <MarkdownProse
                        key={idx}
                        content={block.text}
                        onPreviewImage={onPreviewImage}
                      />
                    );
                  }
                  if (block.type === 'image' || block.type === 'video' || block.type === 'audio') {
                    return (
                      <RemoteMediaBlock
                        key={idx}
                        block={block}
                        onPreview={onPreviewImage}
                      />
                    );
                  }
                  if (block.type === 'file') {
                    return (
                      <ArtifactFileButton
                        key={idx}
                        block={block}
                        onOpenPreview={onPreviewDoc}
                        onPreviewImage={onPreviewImage}
                      />
                    );
                  }
                  if (block.type === 'approval') {
                    return (
                      <ApprovalBlockCard
                        key={block.reportId}
                        block={block}
                        canBrowserTakeover={canBrowserTakeover}
                        onOpenTakeover={onOpenBrowser}
                      />
                    );
                  }
                  if (block.type === 'workflow' && block.kind === 'question') {
                    return <QuestionBlockCard key={block.reportId} block={block} />;
                  }
                  return null;
                })
              ) : (
                <MarkdownProse
                  content={msg.text || ''}
                  onPreviewImage={onPreviewImage}
                />
              )}

              {msg.attachments && msg.attachments.length > 0 ? (
                <div className="flex flex-wrap gap-2">
                  {msg.attachments.map((att) => (
                    <RemoteAttachmentMedia
                      key={att.id}
                      conversationId={conversationId}
                      messageId={msg.id}
                      attachment={att}
                      onPreviewImage={onPreviewImage}
                      onOpenDoc={onPreviewDoc}
                    />
                  ))}
                </div>
              ) : null}
            </div>

            {!msg.streaming ? (
              <AssistantMessageFooter plainText={plainText} onError={onError} />
            ) : null}
          </article>
        );
      })}
    </>
  );
});
