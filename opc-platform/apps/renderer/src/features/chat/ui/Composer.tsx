import {
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ClipboardEvent,
  type KeyboardEvent,
} from 'react';
import { ArrowUp, LoaderCircle, MessageCircleMore, Mic, Paperclip, Square, X } from 'lucide-react';
import {
  MAX_CHAT_ATTACHMENT_BYTES,
  MAX_CHAT_ATTACHMENTS_PER_MESSAGE,
  MAX_CHAT_ATTACHMENT_TOTAL_BYTES,
  hasProviderKeyForScope,
  type ChatAttachmentRef,
  type MessageInlineQuote,
  type MessageQuoteMeta,
} from '@opc/shared/domain';
import { useTranslation } from 'react-i18next';
import {
  composeMessageWithQuotes,
  createComposerQuote,
  extractLeadingQuote,
  replaceComposerQuote,
  type ComposerQuoteItem,
} from '../model/composerQuotes';
import { useVoiceRecorder } from '../model/useVoiceRecorder';
import {
  applyVoiceSegment,
  createLiveVoiceDraft,
  rebaseLiveVoiceDraft,
  type LiveVoiceDraftState,
} from '../model/voiceComposerDraft';
import { formatFileSize, getFileIcon } from '@/shared/file-icon/file-icons';
import { openDocPreview } from '@/shared/model/docPreviewStore';
import { assistantName } from '@/entities/company/model/options';
import { useCompanyProfile } from '@/entities/company/model/useCompany';
import { emitBuddySignal, subscribeBuddySignal } from '@/shared/ui/buddyEvents';
import { useResolvedFestivalTheme } from '@/shared/theme/useResolvedFestivalTheme';
import { ComposerFestivalSurface } from './ComposerFestivalSurface';
import { appendShortcutHint } from '@/shared/shortcuts/matcher';
import { subscribeShortcutCommand } from '@/shared/shortcuts/shortcutEvents';
import { useEffectiveShortcuts, useShortcuts } from '@/shared/shortcuts/useShortcuts';
import {
  InlineQuoteEditor,
  type InlineQuoteDraft,
  type InlineQuoteEditorHandle,
} from './InlineQuoteEditor';
import { VoiceWaveformBar } from './VoiceWaveformBar';

export interface ComposerHistoryEntry {
  text: string;
  quoteMeta?: MessageQuoteMeta;
  inlineQuotes?: readonly MessageInlineQuote[];
}

interface ComposerProps {
  onSend: (
    text: string,
    mentionIds: string[],
    attachments?: ChatAttachmentRef[],
    quoteMeta?: MessageQuoteMeta,
    inlineQuotes?: MessageInlineQuote[],
  ) => void;
  /** Previously sent user messages, newest first. */
  history: readonly ComposerHistoryEntry[];
  /** True while Router or a background Worker is actively running. */
  busy?: boolean;
  /** Hard-stops active Router generation and running Workers. */
  onStop?: () => void;
}

const EMPTY_INLINE_DRAFT: InlineQuoteDraft = {
  bodyText: '',
  inlineQuotes: [],
  linearText: '',
  isEmpty: true,
};

/** Floating editorial two-row composer card aligned with the 760px message column. */
export const Composer = memo(function Composer({ onSend, history, busy = false, onStop }: ComposerProps) {
  const { t } = useTranslation();
  const profile = useCompanyProfile();
  const currentAssistantName = assistantName(profile, t('company.assistantFallback'));
  const [draft, setDraft] = useState<InlineQuoteDraft>(EMPTY_INLINE_DRAFT);
  const [quote, setQuote] = useState<ComposerQuoteItem | null>(null);
  const [historyIndex, setHistoryIndex] = useState<number | null>(null);
  const [historyDraft, setHistoryDraft] = useState<InlineQuoteDraft | null>(null);
  const [historyQuoteDraft, setHistoryQuoteDraft] = useState<ComposerQuoteItem | null>(null);
  const editorRef = useRef<InlineQuoteEditorHandle>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [attachments, setAttachments] = useState<ChatAttachmentRef[]>([]);
  const [dragging, setDragging] = useState(false);
  const [attachmentError, setAttachmentError] = useState<string | null>(null);
  const [voiceError, setVoiceError] = useState<string | null>(null);
  const [stopIntent, setStopIntent] = useState<'draft' | 'send' | null>(null);
  const [sendBurstNonce, setSendBurstNonce] = useState(0);
  const festivalTheme = useResolvedFestivalTheme();
  const lastTypingSignalRef = useRef(0);
  const draftRef = useRef<InlineQuoteDraft>(draft);
  draftRef.current = draft;
  const quoteRef = useRef<ComposerQuoteItem | null>(quote);
  quoteRef.current = quote;
  const attachmentsRef = useRef<ChatAttachmentRef[]>(attachments);
  attachmentsRef.current = attachments;
  const inputPlaceholder = quote
    ? t('chat.quoteAskPlaceholder')
    : t('chat.inputPlaceholder', { name: currentAssistantName });
  const voiceDraftRef = useRef<LiveVoiceDraftState | null>(null);
  const preVoiceDraftRef = useRef<InlineQuoteDraft | null>(null);
  const pendingInlineQuoteRef = useRef<ComposerQuoteItem | null>(null);
  const pendingHydrateDraftRef = useRef<InlineQuoteDraft | null>(null);
  const stopIntentRef = useRef<'draft' | 'send' | null>(null);
  const voiceBarRef = useRef<HTMLDivElement>(null);
  const wasVoicePillRef = useRef(false);

  useEffect(() => {
    if (!voiceError) return;
    const timeout = window.setTimeout(() => setVoiceError(null), 8_000);
    return () => window.clearTimeout(timeout);
  }, [voiceError]);

  const [asrConfigured, setAsrConfigured] = useState(false);
  useEffect(() => {
    const modelsApi = window.opc?.models;
    if (!modelsApi) return undefined;
    let alive = true;
    void modelsApi
      .getDefaults()
      .then(async (defaults) => {
        if (!alive || !defaults.asr) {
          if (alive) setAsrConfigured(false);
          return;
        }
        const providers = await modelsApi.list();
        if (!alive) return;
        const asrRef = defaults.asr;
        setAsrConfigured(
          providers.some(
            (provider) =>
              provider.id === asrRef.providerId &&
              hasProviderKeyForScope(provider, 'voice') &&
              provider.models.some(
                (model) =>
                  model.id === asrRef.modelId && model.capability === 'asr' && model.voiceEnabled,
              ),
          ),
        );
      })
      .catch(() => {
        if (alive) setAsrConfigured(false);
      });
    return () => {
      alive = false;
    };
  }, []);

  /** Replaces editor draft and places the caret at the end, used when recalling history. */
  const applyComposerDraft = useCallback(
    (bodyText: string, inlineQuotes?: readonly MessageInlineQuote[]) => {
      if (editorRef.current) {
        editorRef.current.setContent(bodyText, inlineQuotes);
        window.requestAnimationFrame(() => editorRef.current?.focusAtEnd());
        return;
      }
      const next: InlineQuoteDraft = {
        bodyText,
        inlineQuotes: inlineQuotes ? [...inlineQuotes] : [],
        linearText: bodyText,
        isEmpty: bodyText.length === 0 && (!inlineQuotes || inlineQuotes.length === 0),
      };
      pendingHydrateDraftRef.current = next;
      draftRef.current = next;
      setDraft(next);
    },
    [],
  );

  const handleDraftChange = useCallback(
    (nextDraft: InlineQuoteDraft) => {
      if (voiceDraftRef.current && nextDraft.linearText !== draftRef.current.linearText) {
        voiceDraftRef.current = rebaseLiveVoiceDraft(voiceDraftRef.current, nextDraft.linearText);
      }
      draftRef.current = nextDraft;
      setDraft(nextDraft);
      const now = Date.now();
      if (!nextDraft.isEmpty && now - lastTypingSignalRef.current >= 600) {
        lastTypingSignalRef.current = now;
        emitBuddySignal({ kind: 'typing' });
      }
      if (historyIndex !== null) {
        setHistoryIndex(null);
        setHistoryDraft(nextDraft);
      }
    },
    [historyIndex],
  );

  useEffect(() => {
    return subscribeBuddySignal((signal) => {
      if (signal.kind !== 'quote') return;
      if (!signal.text.trim()) return;

      if (signal.mode === 'inline') {
        const inlineItem = createComposerQuote(signal.text, signal.sourceLabel, {
          actor: signal.actor,
          messageId: signal.messageId,
        });
        if (!inlineItem) return;
        setHistoryIndex(null);
        setHistoryDraft(null);
        setHistoryQuoteDraft(null);
        if (editorRef.current) {
          editorRef.current.insertInlineQuote(inlineItem);
        } else {
          pendingInlineQuoteRef.current = inlineItem;
          // Force out of voice-pill collapse so the editor mounts and inserts the chip.
          setDraft((current) => ({ ...current, isEmpty: false }));
        }
        return;
      }

      setQuote((current) => {
        const next = replaceComposerQuote(current, signal.text, signal.sourceLabel, {
          actor: signal.actor,
          messageId: signal.messageId,
        });
        quoteRef.current = next;
        return next;
      });
      setHistoryIndex(null);
      setHistoryDraft(null);
      setHistoryQuoteDraft(null);
      window.requestAnimationFrame(() => {
        editorRef.current?.focusAtEnd();
      });
    });
  }, []);

  const resetHistory = () => {
    setHistoryIndex(null);
    setHistoryDraft(null);
    setHistoryQuoteDraft(null);
  };

  const applyLiveVoiceSegment = useCallback(
    (itemId: string, chunkText: string, committed: boolean) => {
      if (!voiceDraftRef.current) {
        const sel = editorRef.current?.getLinearSelection();
        voiceDraftRef.current = createLiveVoiceDraft(
          draftRef.current.linearText,
          sel?.start,
          sel?.end,
        );
      }
      const { nextText, caretOffset } = applyVoiceSegment(
        voiceDraftRef.current,
        itemId,
        chunkText,
        committed,
      );
      setHistoryIndex(null);
      setHistoryDraft(null);
      setVoiceError(null);
      if (editorRef.current) {
        editorRef.current.applyLinearText(nextText, caretOffset);
      } else {
        const hydrated: InlineQuoteDraft = {
          bodyText: nextText,
          inlineQuotes: [],
          linearText: nextText,
          isEmpty: nextText.length === 0,
        };
        pendingHydrateDraftRef.current = hydrated;
        draftRef.current = hydrated;
        setDraft(hydrated);
      }
    },
    [],
  );

  const handleVoiceStreamStart = useCallback(() => {
    if (preVoiceDraftRef.current === null) {
      preVoiceDraftRef.current = draftRef.current;
    }
    const sel = editorRef.current?.getLinearSelection();
    voiceDraftRef.current = createLiveVoiceDraft(
      draftRef.current.linearText,
      sel?.start,
      sel?.end,
    );
    setHistoryIndex(null);
    setHistoryDraft(null);
    setVoiceError(null);
    if (!draftRef.current.isEmpty) {
      editorRef.current?.focus();
    }
  }, []);

  const handleVoicePartial = useCallback(
    (itemId: string, partialText: string) => {
      applyLiveVoiceSegment(itemId, partialText, false);
    },
    [applyLiveVoiceSegment],
  );

  const handleVoiceCommit = useCallback(
    (itemId: string, commitText: string) => {
      applyLiveVoiceSegment(itemId, commitText, true);
    },
    [applyLiveVoiceSegment],
  );

  const handleVoiceStreamEnd = useCallback(() => {
    voiceDraftRef.current = null;
    window.requestAnimationFrame(() => {
      editorRef.current?.focusAtEnd();
    });
  }, []);

  const handleVoiceError = useCallback((message: string) => setVoiceError(message), []);
  const voice = useVoiceRecorder({
    onStreamStart: handleVoiceStreamStart,
    onPartial: handleVoicePartial,
    onCommit: handleVoiceCommit,
    onStreamEnd: handleVoiceStreamEnd,
    onError: handleVoiceError,
  });
  const voicePhase = voice.state === 'idle' ? null : voice.state;
  const isVoiceActive = voicePhase !== null;
  const isVoicePill = isVoiceActive && draft.isEmpty && quote === null;
  const canSend =
    draft.bodyText.trim().length > 0 ||
    draft.inlineQuotes.length > 0 ||
    attachments.length > 0 ||
    quote !== null;

  useLayoutEffect(() => {
    if (isVoicePill || !editorRef.current) return;
    if (pendingHydrateDraftRef.current) {
      const pending = pendingHydrateDraftRef.current;
      pendingHydrateDraftRef.current = null;
      editorRef.current.setContent(pending.bodyText, pending.inlineQuotes);
    }
    if (pendingInlineQuoteRef.current) {
      const pendingChip = pendingInlineQuoteRef.current;
      pendingInlineQuoteRef.current = null;
      editorRef.current.insertInlineQuote(pendingChip);
    }
  }, [isVoicePill, draft]);

  useEffect(() => {
    if (isVoicePill && !wasVoicePillRef.current) {
      // Keep keyboard focus inside the composer pill when editor collapses,
      // without focusing an individual action button so plain Enter sends cleanly.
      voiceBarRef.current?.focus();
    }
    wasVoicePillRef.current = isVoicePill;
  }, [isVoicePill]);

  const appendAttachments = useCallback((incoming: readonly ChatAttachmentRef[]) => {
    setAttachments((current) => {
      const merged = [...current];
      let totalBytes = merged.reduce((sum, item) => sum + item.size, 0);
      for (const item of incoming) {
        if (item.size > MAX_CHAT_ATTACHMENT_BYTES) {
          setAttachmentError('单个附件不能超过 100MB');
          continue;
        }
        if (merged.length >= MAX_CHAT_ATTACHMENTS_PER_MESSAGE) {
          setAttachmentError(`单条消息最多添加 ${MAX_CHAT_ATTACHMENTS_PER_MESSAGE} 个附件`);
          break;
        }
        if (totalBytes + item.size > MAX_CHAT_ATTACHMENT_TOTAL_BYTES) {
          setAttachmentError('单条消息附件总大小不能超过 250MB');
          continue;
        }
        merged.push(item);
        totalBytes += item.size;
      }
      return merged;
    });
  }, []);

  const addFiles = useCallback(async (files: File[]) => {
    setAttachmentError(null);
    if (files.length === 0) return;
    const resolver = window.opc?.chat.resolveDroppedFiles;
    if (resolver) {
      try {
        const refs = await resolver(files);
        if (refs.length > 0) appendAttachments(refs);
        else setAttachmentError('无法读取该文件路径');
      } catch (error) {
        setAttachmentError(error instanceof Error ? error.message : String(error));
      }
      return;
    }
    const refs: ChatAttachmentRef[] = [];
    for (const file of files) {
      const filePath = (file as File & { path?: string }).path;
      if (!filePath) { setAttachmentError('无法读取该文件路径'); continue; }
      if (file.size > MAX_CHAT_ATTACHMENT_BYTES) { setAttachmentError('单个附件不能超过 100MB'); continue; }
      refs.push({ id: `${filePath}:${file.size}`, name: file.name, path: filePath, size: file.size, ...(file.type ? { mimeType: file.type } : {}), source: 'file', availability: 'available' });
    }
    if (refs.length > 0) appendAttachments(refs);
  }, [appendAttachments]);

  const sendDraftNow = useCallback(
    (
      outgoingDraft: InlineQuoteDraft,
      outgoingAttachments: readonly ChatAttachmentRef[],
      outgoingQuote: ComposerQuoteItem | null = quoteRef.current,
    ): boolean => {
      const composed = composeMessageWithQuotes(
        outgoingQuote,
        outgoingDraft.bodyText,
        outgoingDraft.inlineQuotes,
      );
      if (!composed.text && outgoingAttachments.length === 0) return false;
      onSend(
        composed.text,
        [],
        [...outgoingAttachments],
        composed.quoteMeta,
        composed.inlineQuotes,
      );
      emitBuddySignal({ kind: 'sent' });
      if (festivalTheme !== 'none') {
        setSendBurstNonce((count) => count + 1);
      }
      if (editorRef.current) {
        editorRef.current.setContent('');
      } else {
        draftRef.current = EMPTY_INLINE_DRAFT;
        setDraft(EMPTY_INLINE_DRAFT);
      }
      setAttachments([]);
      quoteRef.current = null;
      setQuote(null);
      resetHistory();
      window.requestAnimationFrame(() => editorRef.current?.focus());
      return true;
    },
    [festivalTheme, onSend],
  );

  const startVoice = useCallback(() => {
    setVoiceError(null);
    if (!asrConfigured) {
      setVoiceError(t('chat.speech.noAsr'));
      return;
    }
    if (voice.state !== 'idle') return;
    preVoiceDraftRef.current = draftRef.current;
    stopIntentRef.current = null;
    setStopIntent(null);
    void voice.start();
  }, [asrConfigured, t, voice]);

  const stopVoiceToDraft = useCallback(async () => {
    if (voice.state !== 'recording' && voice.state !== 'connecting') return;
    setVoiceError(null);
    stopIntentRef.current = 'draft';
    setStopIntent('draft');
    preVoiceDraftRef.current = null;
    await voice.stop();
    stopIntentRef.current = null;
    setStopIntent(null);
  }, [voice]);

  const stopVoiceAndSend = useCallback(async () => {
    if (voice.state !== 'recording') return;
    setVoiceError(null);
    stopIntentRef.current = 'send';
    setStopIntent('send');
    preVoiceDraftRef.current = null;
    const result = await voice.stop();
    const intent = stopIntentRef.current;
    stopIntentRef.current = null;
    setStopIntent(null);
    if (result.cancelled || intent !== 'send') return;
    const liveDraft = editorRef.current?.getDraft() ?? draftRef.current;
    const sent = sendDraftNow(liveDraft, attachmentsRef.current, quoteRef.current);
    if (!sent && result.ok) {
      setVoiceError(t('chat.speech.emptyTranscript'));
    }
  }, [sendDraftNow, t, voice]);

  const cancelVoice = useCallback(async () => {
    if (voice.state === 'idle') return;
    setVoiceError(null);
    stopIntentRef.current = null;
    setStopIntent(null);
    voiceDraftRef.current = null;
    const restore = preVoiceDraftRef.current;
    preVoiceDraftRef.current = null;
    await voice.cancel();
    if (restore !== null) {
      applyComposerDraft(restore.bodyText, restore.inlineQuotes);
    }
  }, [applyComposerDraft, voice]);

  const submit = useCallback(() => {
    if (voice.state === 'recording') {
      void stopVoiceAndSend();
      return;
    }
    if (voice.state !== 'idle') return;
    const liveDraft = editorRef.current?.getDraft() ?? draftRef.current;
    sendDraftNow(liveDraft, attachmentsRef.current, quoteRef.current);
  }, [sendDraftNow, stopVoiceAndSend, voice.state]);

  const onSpecialKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'Escape') {
      if (voice.state !== 'idle') {
        event.preventDefault();
        void cancelVoice();
        return;
      }
      if (busy && onStop) {
        event.preventDefault();
        onStop();
        return;
      }
    }
    if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return;
    // Leave modified arrows (selection, word jumps, shortcuts) to the editor.
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    if (history.length === 0) return;

    const recallHistoryEntry = (entry: ComposerHistoryEntry | undefined) => {
      if (!entry) return;
      const parsed = extractLeadingQuote(entry.text);
      const recalledQuote = parsed.quote
        ? createComposerQuote(parsed.quote, entry.quoteMeta?.sourceLabel, {
            actor: entry.quoteMeta?.actor,
            messageId: entry.quoteMeta?.messageId,
          })
        : null;
      quoteRef.current = recalledQuote;
      setQuote(recalledQuote);
      applyComposerDraft(parsed.body, entry.inlineQuotes);
    };

    if (event.key === 'ArrowUp') {
      if (historyIndex === null) {
        // Enter history only when the caret sits at the very start, so normal
        // cursor movement inside a draft is untouched.
        if (!draftRef.current.isEmpty && !editorRef.current?.isCaretAtStart()) return;
        event.preventDefault();
        setHistoryDraft(draftRef.current);
        setHistoryQuoteDraft(quote);
        setHistoryIndex(0);
        recallHistoryEntry(history[0]);
        return;
      }
      if (historyIndex >= history.length - 1) {
        event.preventDefault();
        return;
      }
      event.preventDefault();
      const next = historyIndex + 1;
      setHistoryIndex(next);
      recallHistoryEntry(history[next]);
      return;
    }

    if (historyIndex === null) return;
    event.preventDefault();
    if (historyIndex === 0) {
      setHistoryIndex(null);
      quoteRef.current = historyQuoteDraft;
      setQuote(historyQuoteDraft);
      const restored = historyDraft ?? EMPTY_INLINE_DRAFT;
      applyComposerDraft(restored.bodyText, restored.inlineQuotes);
      setHistoryDraft(null);
      setHistoryQuoteDraft(null);
      return;
    }
    const next = historyIndex - 1;
    setHistoryIndex(next);
    recallHistoryEntry(history[next]);
  };

  const handlePasteFiles = useCallback(
    (event: ClipboardEvent<HTMLDivElement>): boolean => {
      const files = [...event.clipboardData.files];
      const withPath = files.filter((file) => Boolean((file as File & { path?: string }).path));
      if (withPath.length > 0) {
        event.preventDefault();
        void addFiles(withPath);
        return true;
      }
      const item = [...event.clipboardData.items].find((entry) => entry.kind === 'file');
      if (item) {
        event.preventDefault();
        const blob = item.getAsFile();
        if (blob) {
          if (blob.size > MAX_CHAT_ATTACHMENT_BYTES) {
            setAttachmentError('单个附件不能超过 100MB');
            return true;
          }
          setAttachmentError(null);
          void blob
            .arrayBuffer()
            .then((bytes) =>
              window.opc!.chat.materializeClipboardAttachment({
                name: blob.name || `pasted-${Date.now()}`,
                mimeType: blob.type,
                bytes,
              }),
            )
            .then((ref) => appendAttachments([ref]))
            .catch((error) =>
              setAttachmentError(error instanceof Error ? error.message : String(error)),
            );
        }
        return true;
      }
      return false;
    },
    [addFiles, appendAttachments],
  );

  const shortcuts = useEffectiveShortcuts();

  const toggleVoice = useCallback(() => {
    if (voice.state === 'recording' || voice.state === 'connecting') {
      void stopVoiceToDraft();
    } else if (voice.state === 'idle') {
      startVoice();
    }
  }, [startVoice, stopVoiceToDraft, voice.state]);

  const openAttachmentPicker = useCallback(() => {
    setAttachmentError(null);
    void window.opc?.chat
      .chooseAttachments()
      .then((chosen) => appendAttachments(chosen))
      .catch((error) => setAttachmentError(error instanceof Error ? error.message : String(error)));
  }, [appendAttachments]);

  const toggleVoiceRef = useRef(toggleVoice);
  toggleVoiceRef.current = toggleVoice;
  const stopVoiceAndSendRef = useRef(stopVoiceAndSend);
  stopVoiceAndSendRef.current = stopVoiceAndSend;
  const cancelVoiceRef = useRef(cancelVoice);
  cancelVoiceRef.current = cancelVoice;
  const voiceStateRef = useRef(voice.state);
  voiceStateRef.current = voice.state;
  const openAttachmentPickerRef = useRef(openAttachmentPicker);
  openAttachmentPickerRef.current = openAttachmentPicker;

  useEffect(() => {
    return subscribeShortcutCommand((command) => {
      if (command === 'focus-composer') {
        if (voiceStateRef.current !== 'idle' && draftRef.current.isEmpty && quoteRef.current === null) {
          voiceBarRef.current?.focus();
        } else {
          editorRef.current?.focus();
        }
      } else if (command === 'attach-files') {
        openAttachmentPickerRef.current();
      } else if (command === 'toggle-voice') {
        toggleVoiceRef.current();
      }
    });
  }, []);

  // Recording-state keyboard gestures work anywhere in Chat, even when textarea is collapsed or unfocused.
  useEffect(() => {
    if (!isVoiceActive) return undefined;
    const onWindowKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing || event.keyCode === 229) return;
      if (useShortcuts.getState().recording) return;
      if (document.querySelector('[role="dialog"], dialog[open]')) return;
      if (event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return;

      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        void cancelVoiceRef.current();
        return;
      }

      if (event.key === 'Enter' && voiceStateRef.current === 'recording') {
        // Let focused buttons/links handle native Enter activation instead of hijacking them.
        const target = event.target instanceof HTMLElement ? event.target : null;
        if (
          target &&
          !target.closest('[data-testid="composer-editor"]') &&
          target.closest('button, a, [role="button"]')
        ) {
          return;
        }
        event.preventDefault();
        event.stopPropagation();
        void stopVoiceAndSendRef.current();
      }
    };
    window.addEventListener('keydown', onWindowKeyDown);
    return () => window.removeEventListener('keydown', onWindowKeyDown);
  }, [isVoiceActive]);

  const voiceStatusAnnouncement =
    voice.state === 'connecting'
      ? t('chat.speech.connecting')
      : voice.state === 'recording'
        ? t('chat.speech.recording')
        : voice.state === 'transcribing'
          ? t('chat.speech.transcribing')
          : '';

  const removeQuote = useCallback(() => {
    quoteRef.current = null;
    setQuote(null);
    if (historyIndex !== null) {
      setHistoryIndex(null);
      setHistoryDraft(draftRef.current);
      setHistoryQuoteDraft(null);
    }
  }, [historyIndex]);

  return (
    <div className="buddy-composer-wrap shrink-0 px-6 pt-1 pb-5">
      {attachments.length > 0 ? (
        <AttachmentTray
          attachments={attachments}
          withExtraMargin={festivalTheme !== 'none'}
          onRemove={(id) => setAttachments((current) => current.filter((item) => item.id !== id))}
        />
      ) : null}
      {attachmentError ? <div className="buddy-attachment-error mx-auto mb-2 w-full max-w-[760px]" role="status">{attachmentError}</div> : null}
      <div
        className={`buddy-composer-bar mx-auto flex w-full max-w-[760px] flex-col ${isVoicePill ? 'buddy-composer-voice-pill rounded-full' : 'rounded-[20px]'} ${isVoiceActive ? 'buddy-composer-recording' : ''} ${dragging ? 'buddy-composer-dragging' : ''}`}
        onDragOver={(event) => {
          event.preventDefault();
          if (!dragging) {
            setDragging(true);
            emitBuddySignal({ kind: 'file-drag', active: true });
          }
        }}
        onDragLeave={() => {
          setDragging(false);
          emitBuddySignal({ kind: 'file-drag', active: false });
        }}
        onDrop={(event) => {
          event.preventDefault();
          setDragging(false);
          const files = [...event.dataTransfer.files];
          if (files.length > 0) emitBuddySignal({ kind: 'file-drop' });
          else emitBuddySignal({ kind: 'file-drag', active: false });
          void addFiles(files);
        }}
      >
        <ComposerFestivalSurface festivalTheme={festivalTheme} sendBurstNonce={sendBurstNonce} />
        {dragging ? <div className="buddy-composer-drop-hint" aria-hidden="true"><Paperclip size={15} />松开即可添加附件</div> : null}
        <input ref={fileInputRef} type="file" multiple hidden onChange={(event) => { void addFiles([...event.target.files ?? []]); event.currentTarget.value = ''; }} />
        {quote ? <ComposerQuoteTray quote={quote} onRemove={removeQuote} /> : null}
        {!isVoicePill ? (
          <InlineQuoteEditor
            ref={editorRef}
            placeholder={inputPlaceholder}
            hasTopQuote={quote !== null}
            removeChipLabel={t('chat.quoteTray.remove')}
            formatSourceLabel={(source) => t('chat.quoteTray.fromSource', { source })}
            autoFocus
            onDraftChange={handleDraftChange}
            onSubmit={submit}
            onSpecialKeyDown={onSpecialKeyDown}
            onPasteFiles={handlePasteFiles}
          />
        ) : null}

        {voicePhase ? (
          <div
            ref={voiceBarRef}
            tabIndex={-1}
            role="group"
            aria-label={t('chat.speech.waveformAriaLabel')}
            className={`buddy-voice-bar relative z-10 flex items-center gap-2 outline-none ${isVoicePill ? 'min-h-[54px] px-3 py-2' : 'px-2.5 pt-1 pb-2.5'}`}
          >
            <div className="flex shrink-0 items-center gap-1">
              <button
                type="button"
                onClick={openAttachmentPicker}
                title={appendShortcutHint(t('chat.action.attach'), shortcuts.attachFiles)}
                aria-label={t('chat.action.attach')}
                className="buddy-composer-icon relative size-8 rounded-full text-ink-tertiary hover:bg-surface-hover hover:text-ink"
              >
                <Paperclip size={17} strokeWidth={1.8} />
                {attachments.length > 0 ? (
                  <span
                    aria-hidden="true"
                    className="pointer-events-none absolute top-1.5 right-1.5 size-1.5 rounded-full bg-accent"
                  />
                ) : null}
              </button>
              <button
                type="button"
                onClick={() => void cancelVoice()}
                title={`${t('chat.speech.cancelRecording')} (Esc)`}
                aria-label={t('chat.speech.cancelRecording')}
                className="buddy-voice-cancel-button flex size-8 shrink-0 items-center justify-center rounded-full transition"
              >
                <X size={16} strokeWidth={2} />
              </button>
            </div>

            <VoiceWaveformBar
              phase={voicePhase}
              samplerRef={voice.samplerRef}
              className="mx-1"
            />

            <div className="flex shrink-0 items-center gap-1.5">
              <button
                type="button"
                onClick={() => void stopVoiceToDraft()}
                disabled={voicePhase === 'transcribing'}
                title={appendShortcutHint(t('chat.speech.stopRecording'), shortcuts.toggleVoice)}
                aria-label={t('chat.speech.stopRecording')}
                className="buddy-voice-stop-button flex size-9 shrink-0 items-center justify-center rounded-full transition disabled:cursor-default disabled:opacity-50"
              >
                {voicePhase === 'transcribing' && stopIntent === 'draft' ? (
                  <LoaderCircle className="animate-spin" size={15} />
                ) : (
                  <Square size={12} fill="currentColor" strokeWidth={2} />
                )}
              </button>
              <button
                type="button"
                onClick={() => void stopVoiceAndSend()}
                disabled={voicePhase !== 'recording'}
                title={`${t('chat.speech.stopAndSend')} (Enter)`}
                aria-label={t('chat.speech.stopAndSend')}
                className="buddy-voice-send-button flex size-9 shrink-0 items-center justify-center rounded-full transition disabled:cursor-default disabled:opacity-45"
              >
                {voicePhase === 'transcribing' && stopIntent === 'send' ? (
                  <LoaderCircle className="animate-spin" size={16} />
                ) : (
                  <ArrowUp size={17} strokeWidth={2.2} />
                )}
              </button>
            </div>
          </div>
        ) : (
          <div className="relative z-10 flex items-center justify-between gap-2 px-2.5 pt-1 pb-2.5">
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={openAttachmentPicker}
                title={appendShortcutHint(t('chat.action.attach'), shortcuts.attachFiles)}
                aria-label={t('chat.action.attach')}
                className="buddy-composer-icon size-8 rounded-lg text-ink-tertiary hover:bg-surface-hover hover:text-ink"
              >
                <Paperclip size={17} strokeWidth={1.8} />
              </button>
              <button
                type="button"
                onClick={toggleVoice}
                disabled={!asrConfigured}
                title={
                  asrConfigured
                    ? appendShortcutHint(t('chat.action.voice'), shortcuts.toggleVoice)
                    : t('chat.speech.noAsr')
                }
                aria-label={asrConfigured ? t('chat.action.voice') : t('chat.speech.noAsr')}
                aria-pressed={false}
                className="buddy-composer-icon buddy-mic-button flex size-8 shrink-0 items-center justify-center rounded-lg disabled:cursor-not-allowed disabled:opacity-35"
              >
                <Mic size={17} strokeWidth={1.8} />
              </button>
            </div>
            <div className="flex items-center gap-1.5">
              {busy && onStop && !canSend ? (
                <button
                  type="button"
                  onClick={onStop}
                  title={appendShortcutHint('停止当前执行', shortcuts.stopGeneration)}
                  aria-label="停止当前执行"
                  className="flex size-8 shrink-0 items-center justify-center rounded-full bg-danger text-white shadow-card transition hover:opacity-90"
                >
                  <Square size={12} fill="currentColor" />
                </button>
              ) : (
                <button
                  type="button"
                  onClick={submit}
                  disabled={!canSend}
                  title={busy ? '发送并立即打断/调整当前执行' : t('common.send')}
                  aria-label={t('common.send')}
                  className="buddy-send-button flex size-8 shrink-0 items-center justify-center rounded-full transition disabled:cursor-default disabled:opacity-35 disabled:shadow-none"
                >
                  <ArrowUp size={16} strokeWidth={2.3} />
                </button>
              )}
            </div>
          </div>
        )}
      </div>
      <span className="sr-only" aria-live="polite">
        {voiceStatusAnnouncement}
      </span>
      {voiceError ? (
        <div
          className="mx-auto mt-2 flex w-full max-w-[760px] items-center gap-2 px-2 text-[11px] text-danger"
          role="alert"
        >
          <span>{voiceError}</span>
        </div>
      ) : null}
    </div>
  );
});

function AttachmentTray({ attachments, withExtraMargin = false, onRemove }: { attachments: readonly ChatAttachmentRef[]; withExtraMargin?: boolean; onRemove: (id: string) => void }) {
  return (
    <div className={`buddy-attachment-tray mx-auto ${withExtraMargin ? 'mb-4' : 'mb-2'} w-full max-w-[760px]`} aria-label={`已选择 ${attachments.length} 个附件`}>
      <div className="buddy-attachment-tray-head">
        <span className="buddy-attachment-tray-label">附件</span>
        <span className="buddy-attachment-tray-count">{attachments.length}/20</span>
      </div>
      <div className="buddy-attachment-list">
        {attachments.map((file) => <AttachmentChip key={file.id} file={file} onRemove={() => onRemove(file.id)} />)}
      </div>
    </div>
  );
}

function AttachmentChip({ file, onRemove }: { file: ChatAttachmentRef; onRemove: () => void }) {
  const { t } = useTranslation();
  const extension = file.name.includes('.') ? file.name.split('.').pop() : undefined;
  const missing = file.availability === 'missing';
  return (
    <div className="buddy-attachment-chip group">
      <button
        type="button"
        disabled={missing}
        title={missing ? undefined : t('chat.artifact.preview')}
        onClick={() => {
          if (missing) return;
          openDocPreview({
            source: { kind: 'staged', attachmentId: file.id },
            fileName: file.name,
            bytes: file.size,
          });
        }}
        className="flex min-w-0 flex-1 items-center gap-[9px] text-left disabled:cursor-default"
      >
        <span className="buddy-attachment-icon" dangerouslySetInnerHTML={{ __html: getFileIcon(extension, file.name) }} aria-hidden="true" />
        <span className="buddy-attachment-meta">
          <span className="buddy-attachment-name" title={file.name}>{file.name}</span>
          <span className="buddy-attachment-size">{formatFileSize(file.size)}{missing ? ' · 文件不可用' : ''}</span>
        </span>
      </button>
      <button type="button" className="buddy-attachment-remove" onClick={onRemove} aria-label={`移除 ${file.name}`} title="移除附件"><X size={14} strokeWidth={2.2} /></button>
    </div>
  );
}

export interface ComposerQuoteTrayProps {
  quote: ComposerQuoteItem | null;
  onRemove: () => void;
}

export function ComposerQuoteTray({
  quote,
  onRemove,
}: ComposerQuoteTrayProps) {
  const { t } = useTranslation();

  if (!quote) return null;

  // Collapse line breaks into spaces for single-line rendering while preserving the full text in DOM.
  const singleLineText = quote.text.replace(/\s*\n+\s*/g, ' ').trim();
  const fullTooltip = quote.sourceLabel
    ? `${t('chat.quoteTray.fromSource', { source: quote.sourceLabel })}: ${quote.text}`
    : quote.text;

  return (
    <div
      data-testid="composer-quote-tray"
      className="buddy-quote-tray relative z-10 flex min-w-0 items-center gap-1.5 px-4 pt-3 pb-1"
      aria-label={t('chat.quoteTray.regionLabel')}
    >
      <span className="buddy-quote-icon" aria-hidden="true">
        <MessageCircleMore size={14} strokeWidth={1.85} />
      </span>

      <p
        data-testid="composer-quote-text"
        title={fullTooltip}
        className="buddy-quote-inline-text"
      >
        <span className="buddy-quote-mark" aria-hidden="true">“</span>
        <span className="buddy-quote-snippet">{singleLineText}</span>
        <span className="buddy-quote-mark" aria-hidden="true">”</span>
      </p>

      <button
        type="button"
        data-testid="composer-quote-remove"
        onClick={onRemove}
        aria-label={t('chat.quoteTray.remove')}
        title={t('chat.quoteTray.remove')}
        className="buddy-quote-remove"
      >
        <X size={13} strokeWidth={2} aria-hidden="true" />
      </button>
    </div>
  );
}
