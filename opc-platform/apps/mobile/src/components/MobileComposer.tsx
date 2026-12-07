import {
  useCallback,
  useEffect,
  useId,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  useState,
  type FormEvent,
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
import {
  MAX_CHAT_ATTACHMENTS_PER_MESSAGE,
  type ChatAttachmentRef,
  type SpeechStreamEvent,
  type SpeechStreamStartResult,
} from '@opc/shared/domain';
import { formatFileSize } from '@opc/shared/fileIcons';
import {
  applyVoiceSegment,
  createLiveVoiceDraft,
  rebaseLiveVoiceDraft,
  type LiveVoiceDraftState,
} from '@opc/shared/voiceDraft';
import { useDockVisible } from '../app/MobileShell';
import { emitMobileBuddySignal } from '../app/buddySignals';
import { useRemote } from '../app/RemoteContext';
import {
  cancelNativeSpeech,
  ensureMicrophonePermission,
  hapticTap,
  isAndroidNative,
  startNativeSpeech,
  stopNativeSpeech,
  subscribeNativeSpeech,
} from '../native/androidBridge';
import {
  describeMicrophoneError,
  encodeBytesToBase64,
  startMobilePcmCapture,
} from '../native/mobilePcmCapture';
import { MobileFileIcon } from '../shared/MobileFileIcon';
import { useMobileI18n } from '../shared/mobileI18n';
import { useAnchoredPopover } from '../shared/useAnchoredPopover';

const MAX_COMPOSER_ROWS = 5;

/**
 * Decides whether the composer should switch into the 2-row Meta Muse layout
 * (`textarea` on top, `+` and `[mic, send]` on the bottom row), with a 14px
 * hysteresis band to prevent width-oscillation jitter near the 1-line boundary.
 */
export function computeComposerMultiline(input: {
  draft: string;
  textWidthPx: number;
  singleRowBudgetPx: number;
  wasMultiline: boolean;
}): boolean {
  if (!input.draft) return false;
  if (input.draft.includes('\n')) return true;
  if (input.singleRowBudgetPx <= 0) return input.wasMultiline;
  const expandThreshold = Math.max(0, input.singleRowBudgetPx - 4);
  const collapseThreshold = Math.max(0, input.singleRowBudgetPx - 18);
  return input.wasMultiline
    ? input.textWidthPx >= collapseThreshold
    : input.textWidthPx > expandThreshold;
}

export function shouldSubmitComposerKey(input: {
  key: string;
  shiftKey: boolean;
  isComposing: boolean;
  keyCode?: number;
  enterBehavior: 'send' | 'newline';
}): boolean {
  if (input.isComposing || input.keyCode === 229) return false;
  return input.key === 'Enter' && input.enterBehavior !== 'newline' && !input.shiftKey;
}

export interface MobileComposerHandle {
  fillDraft: (text: string, mode?: 'replace' | 'append', options?: { focus?: boolean }) => void;
}

interface MobileComposerProps {
  ref: Ref<MobileComposerHandle>;
  stagedAttachments: ChatAttachmentRef[];
  onRemoveAttachment: (id: string) => void;
  onPreviewAttachment?: (attachment: ChatAttachmentRef) => void;
  onUploadFiles: (files: FileList | null) => Promise<void>;
  onSend: (text: string, attachments: ChatAttachmentRef[]) => Promise<boolean>;
  onStop: () => Promise<void>;
  onOpenBrowser: () => void;
  onError: (msg: string | null) => void;
  uploading: boolean;
  isBusy: boolean;
  canBrowserTakeover: boolean;
}

type VoicePhase = 'idle' | 'starting' | 'listening' | 'finishing';
type VoiceSource = 'native' | 'desktop' | null;

export function MobileComposer({
  ref,
  stagedAttachments,
  onRemoveAttachment,
  onPreviewAttachment,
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
    keyboardOpen,
    signalBuddyTyping,
    signalBuddySent,
  } = useRemote();
  const { t } = useMobileI18n();
  const speechLanguage = prefs.speechLanguage ?? 'auto';

  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const [isMultiline, setIsMultiline] = useState(false);
  const [voicePhase, setVoicePhase] = useState<VoicePhase>('idle');
  const [voiceSource, setVoiceSource] = useState<VoiceSource>(null);
  const [recordingSec, setRecordingSec] = useState(0);

  const formRef = useRef<HTMLFormElement | null>(null);
  const mirrorRef = useRef<HTMLSpanElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const isMultilineRef = useRef(false);
  isMultilineRef.current = isMultiline;
  const inputId = useId();
  const dockVisible = useDockVisible();
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const cameraInputRef = useRef<HTMLInputElement | null>(null);
  const tools = useAnchoredPopover('above', 'start');
  const lastTypingAtRef = useRef(0);
  const draftRef = useRef('');
  const draftRevisionRef = useRef(0);
  const sendingRef = useRef(false);
  const resizeFrameRef = useRef<number | null>(null);

  const voiceDraftRef = useRef<LiveVoiceDraftState | null>(null);
  const startedEmptyRef = useRef(false);
  const voiceGenRef = useRef(0);
  const stopVoiceHandlerRef = useRef<(() => Promise<void>) | null>(null);
  const cancelVoiceHandlerRef = useRef<(() => Promise<void>) | null>(null);
  const voicePhaseRef = useRef<VoicePhase>('idle');
  voicePhaseRef.current = voicePhase;

  const updateDraft = useCallback((text: string) => {
    draftRef.current = text;
    draftRevisionRef.current += 1;
    setDraft(text);
  }, []);

  useImperativeHandle(ref, () => ({
    fillDraft(text, mode = 'replace', options) {
      const current = draftRef.current;
      const next = mode === 'append' && current ? `${current}\n${text}` : text;
      voiceDraftRef.current = null;
      updateDraft(next);
      if (options?.focus !== false) {
        requestAnimationFrame(() => textareaRef.current?.focus());
      }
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

  const measureMultiline = useCallback(() => {
    const currentDraft = draftRef.current;
    if (!currentDraft) {
      if (isMultilineRef.current) {
        isMultilineRef.current = false;
        setIsMultiline(false);
      }
      return;
    }
    if (currentDraft.includes('\n')) {
      if (!isMultilineRef.current) {
        isMultilineRef.current = true;
        setIsMultiline(true);
      }
      return;
    }
    const formWidth = formRef.current?.clientWidth ?? 0;
    const textWidthPx = mirrorRef.current?.offsetWidth ?? 0;
    const singleRowBudgetPx = formWidth - 154;
    const next = computeComposerMultiline({
      draft: currentDraft,
      textWidthPx,
      singleRowBudgetPx,
      wasMultiline: isMultilineRef.current,
    });
    if (next !== isMultilineRef.current) {
      isMultilineRef.current = next;
      setIsMultiline(next);
    }
  }, []);

  useLayoutEffect(() => {
    measureMultiline();
  }, [draft, prefs.fontFamily, prefs.fontScale, measureMultiline]);

  useLayoutEffect(() => {
    scheduleResize();
  }, [draft, isMultiline, prefs.fontFamily, prefs.fontScale, scheduleResize]);

  useEffect(() => {
    const formEl = formRef.current;
    if (!formEl || typeof ResizeObserver === 'undefined') return undefined;
    let lastFormWidth = formEl.clientWidth;
    const observer = new ResizeObserver(([entry]) => {
      if (!entry) return;
      const nextWidth = Math.round(entry.contentRect.width);
      if (nextWidth === lastFormWidth) return;
      lastFormWidth = nextWidth;
      measureMultiline();
    });
    observer.observe(formEl);
    return () => observer.disconnect();
  }, [measureMultiline]);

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

  const isListening = voicePhase === 'listening';
  const isBusyVoice = voicePhase === 'starting' || voicePhase === 'finishing';

  useEffect(() => {
    const recordingActive = isListening || voicePhase === 'starting';
    emitMobileBuddySignal({ kind: 'recording', active: recordingActive });
    return () => {
      if (recordingActive) emitMobileBuddySignal({ kind: 'recording', active: false });
    };
  }, [isListening, voicePhase]);

  useEffect(() => {
    if (!isListening) {
      setRecordingSec(0);
      return undefined;
    }
    const timer = window.setInterval(() => setRecordingSec((s) => s + 1), 1000);
    return () => window.clearInterval(timer);
  }, [isListening]);

  useEffect(() => {
    return () => {
      voiceGenRef.current += 1;
      void cancelVoiceHandlerRef.current?.().catch(() => undefined);
    };
  }, []);

  const canSend = draft.trim().length > 0 || stagedAttachments.length > 0;
  const keyboardSendMode = prefs.enterBehavior !== 'newline';

  const submit = useCallback(async (
    text: string,
    attachments: ChatAttachmentRef[],
    clearDraft: boolean,
  ) => {
    if (sendingRef.current || (!text.trim() && attachments.length === 0)) return false;
    if (voicePhaseRef.current !== 'idle') {
      voiceGenRef.current += 1;
      await cancelVoiceHandlerRef.current?.().catch(() => undefined);
      stopVoiceHandlerRef.current = null;
      cancelVoiceHandlerRef.current = null;
      voiceDraftRef.current = null;
      setVoicePhase('idle');
      setVoiceSource(null);
    }
    sendingRef.current = true;
    setSending(true);
    const draftRevision = draftRevisionRef.current;
    signalBuddySent();
    try {
      const sent = await onSend(text, attachments);
      if (sent && clearDraft && draftRevisionRef.current === draftRevision) {
        voiceDraftRef.current = null;
        updateDraft('');
      }
      return sent;
    } finally {
      sendingRef.current = false;
      setSending(false);
    }
  }, [onSend, signalBuddySent, updateDraft]);

  const submitCurrent = () => submit(draftRef.current, stagedAttachments, true);

  const maybeAutoSendRef = useRef<() => Promise<void>>(async () => undefined);
  useLayoutEffect(() => {
    maybeAutoSendRef.current = async () => {
      const text = draftRef.current.trim();
      if (!text) return;
      if (prefs.autoSendVoice && startedEmptyRef.current && stagedAttachments.length === 0) {
        await submit(text, [], true);
        return;
      }
      requestAnimationFrame(() => textareaRef.current?.focus());
    };
  });

  const applyLiveVoiceSegment = useCallback(
    (itemId: string, text: string, committed: boolean) => {
      if (!voiceDraftRef.current) {
        const el = textareaRef.current;
        voiceDraftRef.current = createLiveVoiceDraft(
          draftRef.current,
          el?.selectionStart ?? null,
          el?.selectionEnd ?? null,
        );
      }
      const result = applyVoiceSegment(voiceDraftRef.current, itemId, text, committed);
      updateDraft(result.nextText);
    },
    [updateDraft],
  );

  const resetVoiceUi = useCallback((gen: number) => {
    if (voiceGenRef.current !== gen) return;
    stopVoiceHandlerRef.current = null;
    cancelVoiceHandlerRef.current = null;
    voiceDraftRef.current = null;
    setVoicePhase('idle');
    setVoiceSource(null);
  }, []);

  const startDesktopStreamSession = useCallback(async (gen: number) => {
    if (voiceGenRef.current !== gen) return;
    setVoiceSource('desktop');
    setVoicePhase('starting');

    if (connection.phase !== 'connected') {
      resetVoiceUi(gen);
      onError('尚未连接桌面 Buddy，无法启动电脑端语音转写');
      return;
    }

    const granted = await ensureMicrophonePermission();
    if (voiceGenRef.current !== gen) return;
    if (!granted) {
      resetVoiceUi(gen);
      onError('无法获取麦克风权限，请在系统设置开启麦克风授权');
      return;
    }

    let startRes: SpeechStreamStartResult;
    try {
      startRes = await bridge.call<SpeechStreamStartResult>('speech.startStream', {
        language: speechLanguage,
      });
    } catch (err) {
      if (voiceGenRef.current !== gen) return;
      resetVoiceUi(gen);
      onError(err instanceof Error ? err.message : String(err));
      return;
    }

    if (voiceGenRef.current !== gen) {
      if (startRes.ok && startRes.sessionId) {
        void bridge.call('speech.cancelStream', { sessionId: startRes.sessionId }).catch(() => undefined);
      }
      return;
    }

    if (!startRes.ok || !startRes.sessionId) {
      resetVoiceUi(gen);
      onError(startRes.error || '语音转写启动失败（请先在桌面端设置 → 模型 → Voice 启用语音识别）');
      return;
    }

    const sessionId = startRes.sessionId;
    let pushChain: Promise<void> = Promise.resolve();
    let stopCaptureFn: (() => Promise<void>) | null = null;
    let unsubStream: (() => void) | null = null;
    let cleaned = false;

    const cleanup = () => {
      if (cleaned) return;
      cleaned = true;
      unsubStream?.();
      unsubStream = null;
    };

    let resolveEndWaiter: () => void = () => undefined;
    const endedPromise = new Promise<void>((resolve) => {
      resolveEndWaiter = resolve;
    });
    let finalized = false;
    const finalizeSession = (triggerAutoSend: boolean) => {
      if (finalized) return;
      finalized = true;
      cleanup();
      resolveEndWaiter();
      resetVoiceUi(gen);
      if (triggerAutoSend) void maybeAutoSendRef.current();
    };

    unsubStream = bridge.on('speech:stream', (raw) => {
      const event = raw as SpeechStreamEvent | undefined;
      if (!event || event.sessionId !== sessionId || voiceGenRef.current !== gen) return;
      if (event.type === 'partial' && event.text) {
        applyLiveVoiceSegment(event.itemId, event.text, false);
      } else if (event.type === 'commit' && event.text) {
        applyLiveVoiceSegment(event.itemId, event.text, true);
      } else if (event.type === 'error') {
        if (event.error) onError(event.error);
        if (event.fatal) {
          finalizeSession(false);
        }
      } else if (event.type === 'ended') {
        finalizeSession(true);
      }
    });

    cancelVoiceHandlerRef.current = async () => {
      cleanup();
      await stopCaptureFn?.().catch(() => undefined);
      stopCaptureFn = null;
      finalized = true;
      resolveEndWaiter();
      await bridge.call('speech.cancelStream', { sessionId }).catch(() => undefined);
    };

    stopVoiceHandlerRef.current = async () => {
      if (voiceGenRef.current !== gen) return;
      setVoicePhase('finishing');
      await stopCaptureFn?.().catch(() => undefined);
      stopCaptureFn = null;
      await pushChain.catch(() => undefined);
      const stopResult = await bridge
        .call<{ ok: boolean; error?: string }>('speech.stopStream', { sessionId })
        .catch(() => ({ ok: false, error: undefined }));
      if (!stopResult.ok && stopResult.error) {
        onError(stopResult.error);
      }
      await Promise.race([
        endedPromise,
        new Promise<void>((resolve) => window.setTimeout(resolve, 1500)),
      ]);
      finalizeSession(Boolean(stopResult.ok));
    };

    try {
      stopCaptureFn = await startMobilePcmCapture({
        targetSampleRate: startRes.sampleRate ?? 16_000,
        chunkMs: 200,
        meterIntervalMs: 60,
        onAudio: (pcm16) => {
          if (voiceGenRef.current !== gen || cleaned) return;
          const pcm16Base64 = encodeBytesToBase64(pcm16);
          pushChain = pushChain
            .then(() => bridge.call('speech.pushAudio', { sessionId, pcm16Base64 }))
            .then(() => undefined)
            .catch(() => undefined);
        },
        onLevel: () => undefined,
      });
    } catch (err) {
      await cancelVoiceHandlerRef.current?.().catch(() => undefined);
      if (voiceGenRef.current !== gen) return;
      resetVoiceUi(gen);
      onError(describeMicrophoneError(err));
      return;
    }

    if (voiceGenRef.current !== gen) {
      await cancelVoiceHandlerRef.current?.().catch(() => undefined);
      return;
    }

    setVoicePhase('listening');
    void hapticTap('medium');
  }, [applyLiveVoiceSegment, bridge, connection.phase, onError, resetVoiceUi, speechLanguage]);

  const startNativeSpeechSession = useCallback(async (gen: number) => {
    if (voiceGenRef.current !== gen) return;
    setVoiceSource('native');
    setVoicePhase('starting');

    const granted = await ensureMicrophonePermission();
    if (voiceGenRef.current !== gen) return;
    if (!granted) {
      resetVoiceUi(gen);
      onError('无法获取麦克风权限，请在系统设置开启麦克风授权');
      return;
    }

    let unsubNative: (() => void) | null = null;
    let resolveFinishWait: () => void = () => undefined;
    const finishPromise = new Promise<void>((resolve) => {
      resolveFinishWait = resolve;
    });
    let closed = false;

    const cleanup = () => {
      if (closed) return;
      closed = true;
      unsubNative?.();
      unsubNative = null;
    };

    let finalized = false;
    const finalizeNative = (triggerAutoSend: boolean) => {
      if (finalized) return;
      finalized = true;
      cleanup();
      resolveFinishWait();
      resetVoiceUi(gen);
      if (triggerAutoSend) void maybeAutoSendRef.current();
    };

    cancelVoiceHandlerRef.current = async () => {
      finalized = true;
      cleanup();
      resolveFinishWait();
      await cancelNativeSpeech();
    };

    stopVoiceHandlerRef.current = async () => {
      if (voiceGenRef.current !== gen) return;
      setVoicePhase('finishing');
      await stopNativeSpeech();
      await Promise.race([
        finishPromise,
        new Promise<void>((resolve) => window.setTimeout(resolve, 1500)),
      ]);
      finalizeNative(true);
    };

    unsubNative = subscribeNativeSpeech((event) => {
      if (voiceGenRef.current !== gen || closed) return;
      if (event.type === 'ready') {
        setVoicePhase('listening');
        return;
      }
      if (event.type === 'partial' && event.text) {
        setVoicePhase('listening');
        applyLiveVoiceSegment('native-0', event.text, false);
        return;
      }
      if (event.type === 'final' && event.text) {
        applyLiveVoiceSegment('native-0', event.text, true);
        return;
      }
      if (event.type === 'ended') {
        finalizeNative(true);
        return;
      }
      if (event.type === 'error') {
        cleanup();
        resolveFinishWait();
        finalized = true;
        if (event.permissionDenied) {
          resetVoiceUi(gen);
          onError('无法获取麦克风权限，请在系统设置开启麦克风授权');
          return;
        }
        if (event.fallbackRecommended) {
          void cancelNativeSpeech();
          void startDesktopStreamSession(gen);
          return;
        }
        resetVoiceUi(gen);
        onError(event.message || '手机系统语音识别失败');
      }
    });

    const started = await startNativeSpeech(speechLanguage);
    if (voiceGenRef.current !== gen || closed) {
      cleanup();
      if (started.started) void cancelNativeSpeech();
      return;
    }

    if (!started.started) {
      cleanup();
      resolveFinishWait();
      if (started.permissionDenied) {
        resetVoiceUi(gen);
        onError('无法获取麦克风权限，请在系统设置开启麦克风授权');
        return;
      }
      if (started.fallbackRecommended) {
        await startDesktopStreamSession(gen);
        return;
      }
      resetVoiceUi(gen);
      onError(started.error || '无法启动手机语音识别');
      return;
    }

    setVoicePhase('listening');
    void hapticTap('medium');
  }, [applyLiveVoiceSegment, onError, resetVoiceUi, speechLanguage, startDesktopStreamSession]);

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    // Respect IME composition across Chromium WebView and iOS/Android WebKit (`keyCode === 229`).
    if (
      shouldSubmitComposerKey({
        key: event.key,
        shiftKey: event.shiftKey,
        isComposing: event.nativeEvent.isComposing,
        keyCode: event.nativeEvent.keyCode,
        enterBehavior: prefs.enterBehavior,
      })
    ) {
      event.preventDefault();
      void submitCurrent();
    }
  };

  const onBeforeInput = (event: FormEvent<HTMLTextAreaElement>) => {
    const native = event.nativeEvent as InputEvent;
    if (!keyboardSendMode || native.isComposing) return;
    if (native.inputType === 'insertLineBreak') {
      event.preventDefault();
      void submitCurrent();
    }
  };

  const toggleVoiceRecord = async () => {
    if (voicePhase === 'listening') {
      await stopVoiceHandlerRef.current?.();
      return;
    }
    if (voicePhase === 'starting' || voicePhase === 'finishing') {
      return;
    }

    onError(null);
    const gen = ++voiceGenRef.current;
    const el = textareaRef.current;
    startedEmptyRef.current = !draftRef.current.trim();
    voiceDraftRef.current = createLiveVoiceDraft(
      draftRef.current,
      el?.selectionStart ?? null,
      el?.selectionEnd ?? null,
    );

    if (isAndroidNative() && prefs.voiceEngine === 'native_first') {
      await startNativeSpeechSession(gen);
    } else {
      await startDesktopStreamSession(gen);
    }
  };

  const formatTimer = (sec: number) =>
    `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`;

  return (
    <div
      className={`${
        keyboardOpen ? 'pb-2' : dockVisible ? 'pb-1.5' : 'mobile-safe-bottom'
      } shrink-0 bg-gradient-to-t from-[var(--m-bg)] via-[var(--m-bg)]/94 to-transparent px-3.5 pt-1`}
    >
      <div className="mx-auto max-w-2xl">
        {connection.phase !== 'connected' ? (
          <div className="mb-1.5 flex justify-center">
            <span className="rounded-full border border-[var(--m-warning)]/30 bg-[var(--m-warning)]/10 px-2.5 py-0.5 text-[11px] font-medium text-[var(--m-warning)]">
              {t('离线待重连 · 连上桌面端后可发送', 'Offline · will reconnect to desktop')}
            </span>
          </div>
        ) : null}

        {/* Desktop-parity Staged Attachments Tray (includes subtle send pill for keyboard-free attachment sending) */}
        {stagedAttachments.length > 0 ? (
          <div
            className="buddy-attachment-tray mb-2"
            aria-label={`已选择 ${stagedAttachments.length} 个附件`}
          >
            <div className="buddy-attachment-tray-head justify-between pr-0.5">
              <div className="flex items-center gap-2">
                <span>附件</span>
                <span className="buddy-attachment-tray-count">
                  {stagedAttachments.length}/{MAX_CHAT_ATTACHMENTS_PER_MESSAGE}
                </span>
              </div>
              {keyboardSendMode ? (
                <button
                  type="button"
                  disabled={!canSend || sending}
                  onClick={() => void submitCurrent()}
                  className="inline-flex h-6 items-center gap-1 rounded-full bg-[var(--m-primary-bg)] px-2.5 text-[11px] font-semibold tracking-normal text-[var(--m-primary-text)] normal-case shadow-2xs transition active:scale-95 disabled:opacity-40"
                >
                  发送附件
                </button>
              ) : null}
            </div>
            <div className="buddy-attachment-list m-scroll">
              {stagedAttachments.map((att) => {
                const missing = att.availability === 'missing';
                const extension = att.name.includes('.') ? att.name.split('.').pop() : undefined;
                return (
                  <div key={att.id} className="buddy-attachment-chip group">
                    <button
                      type="button"
                      disabled={missing || !onPreviewAttachment}
                      title={missing ? undefined : '点击预览附件'}
                      onClick={() => {
                        if (missing || !onPreviewAttachment) return;
                        void hapticTap('light');
                        onPreviewAttachment(att);
                      }}
                      className="flex min-w-0 flex-1 items-center gap-[9px] text-left disabled:cursor-default"
                    >
                      <span className="buddy-attachment-icon">
                        <MobileFileIcon
                          fileName={att.name}
                          extension={extension}
                          className="h-[34px] w-[30px]"
                        />
                      </span>
                      <span className="buddy-attachment-meta">
                        <span className="buddy-attachment-name" title={att.name}>
                          {att.name}
                        </span>
                        <span className="buddy-attachment-size">
                          {formatFileSize(att.size)}
                          {missing ? ' · 文件不可用' : ''}
                        </span>
                      </span>
                    </button>
                    <button
                      type="button"
                      aria-label={`移除 ${att.name}`}
                      title="移除附件"
                      onClick={() => {
                        void hapticTap('light');
                        onRemoveAttachment(att.id);
                      }}
                      className="buddy-attachment-remove"
                    >
                      <X size={14} strokeWidth={2.2} />
                    </button>
                  </div>
                );
              })}
            </div>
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

        {/* Adaptive Meta Muse composer: 1-row pill when short/empty -> 2-row card when multiline */}
        <form
          ref={formRef}
          data-multiline={isMultiline ? 'true' : 'false'}
          onSubmit={(e) => {
            e.preventDefault();
            void submitCurrent();
          }}
          className="buddy-composer-pill m-composer-capsule m-composer-grid relative rounded-[26px]"
        >
          <span
            ref={mirrorRef}
            aria-hidden="true"
            className="pointer-events-none invisible absolute top-0 left-0 whitespace-pre text-[0.96875rem] leading-[1.45]"
          >
            {draft}
          </span>

          <label htmlFor={inputId} className="sr-only">
            交代 {assistantDisplayName} 一件事
          </label>

          {/* Left '+' trigger */}
          <button
            type="button"
            disabled={uploading}
            {...tools.triggerProps}
            aria-label="更多输入与工具"
            className="m-composer-plus mobile-touch-target inline-flex size-[40px] shrink-0 items-center justify-center rounded-full text-[var(--m-ink)] transition hover:bg-[var(--m-surface-hover)] active:scale-95 disabled:opacity-40"
          >
            {uploading ? <Loader2 size={19} className="animate-spin" /> : <Plus size={21} strokeWidth={1.9} />}
          </button>

          {/* Persistent textarea kept mounted across single-line & multi-line transitions */}
          <textarea
            id={inputId}
            ref={textareaRef}
            rows={1}
            enterKeyHint={keyboardSendMode ? 'send' : 'enter'}
            value={draft}
            onBeforeInput={onBeforeInput}
            onChange={(e) => {
              const next = e.target.value;
              if (voiceDraftRef.current) {
                voiceDraftRef.current = rebaseLiveVoiceDraft(voiceDraftRef.current, next);
              }
              updateDraft(next);
              const now = Date.now();
              if (next.length > 0 && now - lastTypingAtRef.current >= 600) {
                lastTypingAtRef.current = now;
                signalBuddyTyping();
              }
            }}
            onKeyDown={onKeyDown}
            placeholder={
              voicePhase === 'listening'
                ? voiceSource === 'native'
                  ? t('正在聆听（语音实时上屏）…', 'Listening (live dictation)…')
                  : t('正在实时流式转写，点右侧结束…', 'Streaming transcription…')
                : voicePhase === 'finishing'
                  ? t('正在收尾语音结果…', 'Finalizing voice input…')
                  : t(`发消息或交代 ${assistantDisplayName}…`, `Message ${assistantDisplayName}…`)
            }
            aria-label={`交代 ${assistantDisplayName} 一件事`}
            className="m-composer-field mobile-composer-input resize-none bg-transparent px-2 py-[8px] text-[0.96875rem] leading-[1.45] text-[var(--m-ink)] placeholder:text-[var(--m-ink-tertiary)] outline-none"
          />

          {/* Semantic form submit target when visible send button is hidden (!canSend) */}
          {!canSend ? (
            <button type="submit" disabled className="sr-only">
              发送消息
            </button>
          ) : null}

          {/* Right action group: [ Stop ] when running & empty, otherwise [ Mic ] (+ [ Send ] when canSend) */}
          <div className="m-composer-actions">
            {isBusy && !canSend ? (
              <button
                type="button"
                aria-label="停止当前执行"
                onClick={() => void onStop()}
                className="flex size-[38px] shrink-0 items-center justify-center rounded-full bg-[var(--m-danger)] text-white shadow-2xs transition active:scale-95"
              >
                <Square size={12} fill="currentColor" />
              </button>
            ) : (
              <>
                <button
                  type="button"
                  disabled={isBusyVoice}
                  aria-label={isListening ? '停止语音输入' : '语音输入'}
                  aria-pressed={isListening}
                  onClick={() => void toggleVoiceRecord()}
                  className={`mobile-touch-target inline-flex shrink-0 items-center justify-center gap-1 rounded-full transition active:scale-95 ${
                    isListening
                      ? 'buddy-recording-button px-3 text-xs font-medium'
                      : 'size-[40px] text-[var(--m-ink)] hover:bg-[var(--m-surface-hover)]'
                  }`}
                >
                  {isBusyVoice ? (
                    <Loader2 size={18} className="animate-spin" />
                  ) : isListening ? (
                    <>
                      <Square size={12} fill="currentColor" />
                      <span className="font-mono">{formatTimer(recordingSec)}</span>
                    </>
                  ) : (
                    <Mic size={20} strokeWidth={1.85} />
                  )}
                </button>

                {canSend ? (
                  <button
                    type="submit"
                    aria-label="发送消息"
                    disabled={sending}
                    className="m-composer-send-btn inline-flex size-[38px] shrink-0 items-center justify-center rounded-full disabled:cursor-default disabled:opacity-40"
                  >
                    <ArrowUp size={18} strokeWidth={2.3} />
                  </button>
                ) : null}
              </>
            )}
          </div>
        </form>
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
          {t(`拍照发给 ${assistantDisplayName}`, `Take photo for ${assistantDisplayName}`)}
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
          {t('相册图片与文档附件', 'Photos & files')}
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
            {t('远程接管桌面浏览器', 'Take over desktop browser')}
          </button>
        ) : null}
      </>)}
    </div>
  );
}
