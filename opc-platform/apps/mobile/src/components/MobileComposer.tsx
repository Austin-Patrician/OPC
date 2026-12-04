import {
  useCallback,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type Ref,
} from 'react';
import {
  ArrowUp,
  Camera,
  FolderUp,
  Globe,
  Loader2,
  Mic,
  Plus,
  Square,
  X,
} from 'lucide-react';
import type { ChatAttachmentRef } from '@opc/shared/domain';
import { useRemote } from '../app/RemoteContext';
import { hapticTap } from '../native/androidBridge';
import { useAnchoredPopover } from '../shared/useAnchoredPopover';

const MAX_COMPOSER_ROWS = 5;

export interface MobileComposerHandle {
  fillDraft: (text: string, mode?: 'replace' | 'append') => void;
}

interface MobileComposerProps {
  ref: Ref<MobileComposerHandle>;
  stagedAttachments: ChatAttachmentRef[];
  onRemoveAttachment: (id: string) => void;
  onUploadFiles: (files: FileList | null) => Promise<void>;
  onSend: (text: string, attachments: ChatAttachmentRef[]) => Promise<boolean>;
  onStop: () => Promise<void>;
  onOpenBrowser: () => void;
  onError: (msg: string | null) => void;
  uploading: boolean;
  isBusy: boolean;
  canBrowserTakeover: boolean;
}

export function MobileComposer({
  ref,
  stagedAttachments,
  onRemoveAttachment,
  onUploadFiles,
  onSend,
  onStop,
  onOpenBrowser,
  onError,
  uploading,
  isBusy,
  canBrowserTakeover,
}: MobileComposerProps) {
  const {
    bridge,
    connection,
    assistantDisplayName,
    prefs,
    signalBuddyTyping,
    signalBuddySent,
  } = useRemote();

  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const [recording, setRecording] = useState(false);
  const [recordingSec, setRecordingSec] = useState(0);
  const [transcribing, setTranscribing] = useState(false);

  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const cameraInputRef = useRef<HTMLInputElement | null>(null);
  const tools = useAnchoredPopover('above', 'start');
  const recorderRef = useRef<MediaRecorder | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);
  const lastTypingAtRef = useRef(0);
  const draftRef = useRef('');
  const draftRevisionRef = useRef(0);
  const sendingRef = useRef(false);
  const resizeFrameRef = useRef<number | null>(null);

  const updateDraft = useCallback((text: string) => {
    draftRef.current = text;
    draftRevisionRef.current += 1;
    setDraft(text);
  }, []);

  useImperativeHandle(ref, () => ({
    fillDraft(text, mode = 'replace') {
      const current = draftRef.current;
      updateDraft(mode === 'append' && current ? `${current}\n${text}` : text);
    },
  }), [updateDraft]);

  const scheduleResize = useCallback(() => {
    if (CSS.supports('field-sizing', 'content') || resizeFrameRef.current !== null) return;
    resizeFrameRef.current = requestAnimationFrame(() => {
      resizeFrameRef.current = null;
      const input = textareaRef.current;
      if (!input) return;
      const style = window.getComputedStyle(input);
      const lineHeight = Number.parseFloat(style.lineHeight) || 22;
      const padding = Number.parseFloat(style.paddingTop) + Number.parseFloat(style.paddingBottom);
      const maxHeight = Math.ceil(lineHeight * MAX_COMPOSER_ROWS + padding);
      input.style.height = 'auto';
      const contentHeight = input.scrollHeight;
      input.style.height = `${Math.min(contentHeight, maxHeight)}px`;
      input.style.overflowY = contentHeight > maxHeight ? 'auto' : 'hidden';
    });
  }, []);

  useLayoutEffect(() => {
    scheduleResize();
  }, [draft, prefs.fontFamily, prefs.fontScale, scheduleResize]);

  useEffect(() => {
    const input = textareaRef.current;
    if (!input || CSS.supports('field-sizing', 'content')) return undefined;
    let lastWidth = 0;
    const observer = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(([entry]) => {
      if (!entry || entry.contentRect.width === lastWidth) return;
      lastWidth = entry.contentRect.width;
      scheduleResize();
    }) : undefined;
    observer?.observe(input);
    return () => {
      observer?.disconnect();
      if (resizeFrameRef.current !== null) {
        cancelAnimationFrame(resizeFrameRef.current);
        resizeFrameRef.current = null;
      }
    };
  }, [scheduleResize]);

  useEffect(() => {
    if (!recording) {
      setRecordingSec(0);
      return undefined;
    }
    const timer = window.setInterval(() => setRecordingSec((s) => s + 1), 1000);
    return () => window.clearInterval(timer);
  }, [recording]);

  const canSend = draft.trim().length > 0 || stagedAttachments.length > 0;

  const submit = async (text: string, attachments: ChatAttachmentRef[], clearDraft: boolean) => {
    if (sendingRef.current || (!text.trim() && attachments.length === 0)) return false;
    sendingRef.current = true;
    setSending(true);
    const draftRevision = draftRevisionRef.current;
    signalBuddySent();
    try {
      const sent = await onSend(text, attachments);
      if (sent && clearDraft && draftRevisionRef.current === draftRevision) updateDraft('');
      return sent;
    } finally {
      sendingRef.current = false;
      setSending(false);
    }
  };

  const submitCurrent = () => submit(draftRef.current, stagedAttachments, true);
  const insertTranscriptRef = useRef<(text: string) => Promise<void>>(async () => undefined);
  useLayoutEffect(() => {
    insertTranscriptRef.current = async (spoken) => {
      if (!spoken) return;
      if (prefs.autoSendVoice && !draftRef.current.trim() && stagedAttachments.length === 0) {
        if (await submit(spoken, [], false)) return;
      }
      const current = draftRef.current;
      updateDraft(current ? `${current} ${spoken}` : spoken);
    };
  });

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return;
    if (event.key === 'Enter' && prefs.enterBehavior === 'send' && !event.shiftKey) {
      event.preventDefault();
      void submitCurrent();
    }
  };

  const toggleVoiceRecord = async () => {
    if (recording) {
      recorderRef.current?.stop();
      setRecording(false);
      return;
    }
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      onError('当前环境不支持麦克风录音');
      return;
    }
    onError(null);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      audioChunksRef.current = [];
      const recorder = new MediaRecorder(stream);
      recorderRef.current = recorder;
      recorder.ondataavailable = (e) => {
        if (e.data.size > 0) audioChunksRef.current.push(e.data);
      };
      recorder.onstop = () => {
        for (const t of stream.getTracks()) t.stop();
        const blob = new Blob(audioChunksRef.current, { type: recorder.mimeType || 'audio/webm' });
        void (async () => {
          setTranscribing(true);
          try {
            const buf = new Uint8Array(await blob.arrayBuffer());
            let bin = '';
            for (let i = 0; i < buf.length; i += 1) bin += String.fromCharCode(buf[i]!);
            const res = await bridge.call<{ ok: boolean; text?: string; error?: string }>(
              'speech.transcribe',
              {
                audioBase64: btoa(bin),
                mimeType: blob.type || 'audio/webm',
                language: 'auto',
              },
            );
            if (res.ok && res.text) {
              await insertTranscriptRef.current(res.text.trim());
            } else {
              onError(res.error || '语音转文字失败（请先在桌面端设置 → 模型 → Voice 配置语音模型）');
            }
          } catch (err) {
            onError(err instanceof Error ? err.message : String(err));
          } finally {
            setTranscribing(false);
          }
        })();
      };
      recorder.start();
      setRecording(true);
      void hapticTap('medium');
    } catch {
      onError('无法获取麦克风权限，请在系统设置开启麦克风授权');
    }
  };

  const formatTimer = (sec: number) =>
    `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`;

  return (
    <div className="mobile-safe-bottom shrink-0 bg-gradient-to-t from-[var(--m-bg)] via-[var(--m-bg)]/95 to-transparent px-3 pt-1">
      <div className="mx-auto max-w-2xl">
        {/* Staged Attachments Tray */}
        {stagedAttachments.length > 0 ? (
          <div className="mb-2 flex gap-1.5 overflow-x-auto pb-0.5">
            {stagedAttachments.map((att) => (
              <span
                key={att.id}
                className="inline-flex shrink-0 items-center gap-1.5 rounded-full border border-[var(--m-border)] bg-[var(--m-surface)] px-3 py-1 text-xs text-[var(--m-ink)] shadow-2xs"
              >
                <span className="max-w-[140px] truncate">{att.name}</span>
                <button
                  type="button"
                  aria-label={`移除 ${att.name}`}
                  onClick={() => onRemoveAttachment(att.id)}
                  className="rounded-full p-0.5 text-[var(--m-ink-tertiary)] hover:bg-[var(--m-surface-hover)] hover:text-[var(--m-ink)]"
                >
                  <X size={13} />
                </button>
              </span>
            ))}
          </div>
        ) : null}

        {/* Hidden file/camera inputs */}
        <input
          ref={fileInputRef}
          type="file"
          multiple
          className="hidden"
          onChange={(e) => {
            void onUploadFiles(e.target.files);
            e.target.value = '';
          }}
        />
        <input
          ref={cameraInputRef}
          type="file"
          accept="image/*"
          capture="environment"
          className="hidden"
          onChange={(e) => {
            void onUploadFiles(e.target.files);
            e.target.value = '';
          }}
        />

        {/* Desktop-parity two-row editorial composer bar */}
        <div className="buddy-composer-bar">
          <textarea
            ref={textareaRef}
            rows={1}
            value={draft}
            onChange={(e) => {
              const next = e.target.value;
              updateDraft(next);
              const now = Date.now();
              if (next.length > 0 && now - lastTypingAtRef.current >= 600) {
                lastTypingAtRef.current = now;
                signalBuddyTyping();
              }
            }}
            onKeyDown={onKeyDown}
            placeholder={
              recording
                ? '正在聆听语音输入，点下方按钮结束…'
                : transcribing
                  ? '正在转写语音为文字…'
                  : `交代 ${assistantDisplayName} 一件事…`
            }
            aria-label={`交代 ${assistantDisplayName} 一件事`}
            className="mobile-composer-input w-full min-w-0 resize-none bg-transparent px-4 pt-3.5 pb-1.5 text-[0.9375rem] leading-[1.55] text-[var(--m-ink)] placeholder:text-[var(--m-ink-quaternary)] outline-none"
          />

          <div className="flex items-center justify-between gap-2 px-2.5 pt-0.5 pb-2">
            {/* Left secondary triggers: '+' Popover + Voice */}
            <div className="flex items-center gap-1">
              <button
                type="button"
                disabled={uploading}
                {...tools.triggerProps}
                aria-label="更多输入与工具"
                className="mobile-touch-target inline-flex items-center justify-center rounded-xl text-[var(--m-ink-tertiary)] transition hover:bg-[var(--m-surface-hover)] hover:text-[var(--m-ink)] disabled:opacity-40"
              >
                {uploading ? <Loader2 size={19} className="animate-spin" /> : <Plus size={20} strokeWidth={2} />}
              </button>

              <button
                type="button"
                disabled={transcribing}
                aria-label={recording ? '停止录音' : '语音输入'}
                aria-pressed={recording}
                onClick={() => void toggleVoiceRecord()}
                className={`mobile-touch-target inline-flex items-center justify-center gap-1.5 rounded-xl px-2.5 text-xs font-medium transition ${
                  recording
                    ? 'buddy-recording-button'
                    : 'text-[var(--m-ink-tertiary)] hover:bg-[var(--m-surface-hover)] hover:text-[var(--m-ink)]'
                }`}
              >
                {transcribing ? (
                  <Loader2 size={18} className="animate-spin" />
                ) : recording ? (
                  <>
                    <Square size={13} fill="currentColor" />
                    <span className="font-mono">{formatTimer(recordingSec)}</span>
                  </>
                ) : (
                  <Mic size={19} strokeWidth={1.85} />
                )}
              </button>
            </div>

            {/* Right primary circle action */}
            <div className="flex items-center gap-1.5">
              {connection.phase !== 'connected' ? (
                <span className="px-1.5 text-[11px] font-medium text-[var(--m-warning)]">
                  离线待重连
                </span>
              ) : null}

              {isBusy && !canSend ? (
                <button
                  type="button"
                  aria-label="停止当前执行"
                  onClick={() => void onStop()}
                  className="flex size-[36px] shrink-0 items-center justify-center rounded-full bg-[var(--m-danger)] text-white shadow-2xs transition active:scale-95"
                >
                  <Square size={13} fill="currentColor" />
                </button>
              ) : (
                <button
                  type="button"
                  aria-label="发送消息"
                  disabled={!canSend || sending}
                  onClick={() => void submitCurrent()}
                  className="buddy-send-button flex size-[36px] shrink-0 items-center justify-center rounded-full disabled:cursor-default disabled:opacity-30"
                >
                  <ArrowUp size={17} strokeWidth={2.35} />
                </button>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* '+' Popover menu (MWG content-first-noise-reduction) */}
      {tools.renderPanel('w-52 p-1.5', <>
        <button
          type="button"
          onClick={() => {
            tools.close();
            cameraInputRef.current?.click();
          }}
          className="mobile-touch-target flex w-full items-center gap-2.5 rounded-xl px-3 text-left text-xs font-medium text-[var(--m-ink)] hover:bg-[var(--m-surface-hover)]"
        >
          <Camera size={16} className="text-[var(--m-ink-secondary)]" />
          拍照发给 {assistantDisplayName}
        </button>
        <button
          type="button"
          onClick={() => {
            tools.close();
            fileInputRef.current?.click();
          }}
          className="mobile-touch-target flex w-full items-center gap-2.5 rounded-xl px-3 text-left text-xs font-medium text-[var(--m-ink)] hover:bg-[var(--m-surface-hover)]"
        >
          <FolderUp size={16} className="text-[var(--m-ink-secondary)]" />
          相册图片与文档附件
        </button>
        {canBrowserTakeover ? (
          <button
            type="button"
            onClick={() => {
              tools.close();
              onOpenBrowser();
            }}
            className="mobile-touch-target flex w-full items-center gap-2.5 rounded-xl px-3 text-left text-xs font-medium text-[var(--m-ink)] hover:bg-[var(--m-surface-hover)]"
          >
            <Globe size={16} className="text-[var(--m-accent)]" />
            远程接管桌面浏览器
          </button>
        ) : null}
      </>)}
    </div>
  );
}
