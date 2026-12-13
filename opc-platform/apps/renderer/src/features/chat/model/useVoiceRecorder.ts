import { useCallback, useEffect, useRef, useState } from 'react';
import type { SpeechStreamEvent, SpeechStreamMode } from '@opc/shared/domain';
import { emitBuddySignal } from '@/shared/ui/buddyEvents';
import { startPcmCapture, type AudioWaveformSampler } from './pcmCapture';

export type VoiceRecorderState = 'idle' | 'connecting' | 'recording' | 'transcribing';

export interface VoiceStopResult {
  ok: boolean;
  cancelled: boolean;
}

/** Extended streaming window (3 minutes) without intermediate timeout pressure. */
const MAX_RECORDING_MS = 180_000;

interface UseVoiceRecorderOptions {
  onStreamStart?: (mode: SpeechStreamMode) => void;
  onPartial?: (itemId: string, text: string) => void;
  onCommit?: (itemId: string, text: string) => void;
  onStreamEnd?: () => void;
  /** Optional fallback callback when caller consumes committed turns one by one. */
  onTranscript?: (text: string) => void;
  onError: (message: string) => void;
}

/**
 * Streams mono PCM16 microphone audio from `AudioWorklet` over IPC into the main
 * process `SpeechService`, receiving real-time partial hypotheses and finalized
 * sentence commits as the user speaks.
 */
export function useVoiceRecorder({
  onStreamStart,
  onPartial,
  onCommit,
  onStreamEnd,
  onTranscript,
  onError,
}: UseVoiceRecorderOptions) {
  const [state, setState] = useState<VoiceRecorderState>('idle');
  const [mode, setMode] = useState<SpeechStreamMode | null>(null);

  const stateRef = useRef<VoiceRecorderState>('idle');
  const sessionIdRef = useRef<string | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const stopCaptureRef = useRef<(() => Promise<void>) | null>(null);
  const samplerRef = useRef<AudioWaveformSampler | null>(null);
  const unsubscribeRef = useRef<(() => void) | null>(null);
  const timerRef = useRef<number | null>(null);
  const cancelledRef = useRef(false);
  const callbacksRef = useRef({
    onStreamStart,
    onPartial,
    onCommit,
    onStreamEnd,
    onTranscript,
    onError,
  });
  callbacksRef.current = {
    onStreamStart,
    onPartial,
    onCommit,
    onStreamEnd,
    onTranscript,
    onError,
  };

  const setRecorderState = useCallback((next: VoiceRecorderState) => {
    stateRef.current = next;
    setState(next);
  }, []);

  const releaseLocalAudio = useCallback(async () => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    const stopCapture = stopCaptureRef.current;
    stopCaptureRef.current = null;
    samplerRef.current = null;
    if (stopCapture) {
      await stopCapture().catch(() => undefined);
    }
    streamRef.current?.getTracks().forEach((track) => track.stop());
    streamRef.current = null;
  }, []);

  const cleanupSubscription = useCallback(() => {
    unsubscribeRef.current?.();
    unsubscribeRef.current = null;
  }, []);

  const cancel = useCallback(async () => {
    cancelledRef.current = true;
    const sessionId = sessionIdRef.current;
    sessionIdRef.current = null;
    cleanupSubscription();
    await releaseLocalAudio();
    if (sessionId) {
      void window.opc?.speech?.cancelStream(sessionId).catch(() => undefined);
    }
    emitBuddySignal({ kind: 'voice', state: 'idle', level: 0 });
    setMode(null);
    setRecorderState('idle');
    callbacksRef.current.onStreamEnd?.();
  }, [cleanupSubscription, releaseLocalAudio, setRecorderState]);

  const stop = useCallback(async (): Promise<VoiceStopResult> => {
    if (stateRef.current === 'connecting') {
      await cancel();
      return { ok: false, cancelled: true };
    }
    if (stateRef.current !== 'recording') {
      return { ok: false, cancelled: false };
    }

    const sessionId = sessionIdRef.current;
    setRecorderState('transcribing');
    emitBuddySignal({ kind: 'voice', state: 'transcribing', level: 0 });
    await releaseLocalAudio();

    let ok = true;
    try {
      if (sessionId) {
        const res = await window.opc?.speech?.stopStream(sessionId);
        if (res && !res.ok) {
          ok = false;
          if (res.error) callbacksRef.current.onError(res.error);
        }
      }
    } catch (error) {
      ok = false;
      callbacksRef.current.onError(error instanceof Error ? error.message : String(error));
    } finally {
      if (!cancelledRef.current) {
        sessionIdRef.current = null;
        cleanupSubscription();
        emitBuddySignal({ kind: 'voice', state: 'idle', level: 0 });
        setMode(null);
        setRecorderState('idle');
        callbacksRef.current.onStreamEnd?.();
      }
    }
    return { ok: ok && !cancelledRef.current, cancelled: cancelledRef.current };
  }, [cancel, cleanupSubscription, releaseLocalAudio, setRecorderState]);

  const stopRef = useRef(stop);
  stopRef.current = stop;

  const start = useCallback(async () => {
    if (stateRef.current !== 'idle') return;
    const bridge = window.opc?.speech;
    if (!bridge) {
      callbacksRef.current.onError('主进程未连接，无法启动语音识别');
      return;
    }
    if (!navigator.mediaDevices?.getUserMedia || typeof AudioContext === 'undefined') {
      callbacksRef.current.onError('当前环境不支持麦克风录音');
      return;
    }

    cancelledRef.current = false;
    setRecorderState('connecting');
    emitBuddySignal({ kind: 'voice', state: 'recording', level: 0 });

    let activeSessionId: string | null = null;
    const handleStreamEvent = (event: SpeechStreamEvent) => {
      if (!activeSessionId || event.sessionId !== activeSessionId || cancelledRef.current) return;
      if (event.type === 'partial') {
        callbacksRef.current.onPartial?.(event.itemId, event.text);
      } else if (event.type === 'commit') {
        callbacksRef.current.onCommit?.(event.itemId, event.text);
        callbacksRef.current.onTranscript?.(event.text);
      } else if (event.type === 'error') {
        callbacksRef.current.onError(event.error);
        if (event.fatal) {
          void stopRef.current();
        }
      }
    };

    try {
      const unsubscribe = bridge.onStreamEvent(handleStreamEvent);
      unsubscribeRef.current = unsubscribe;

      const [mediaStream, started] = await Promise.all([
        navigator.mediaDevices.getUserMedia({ audio: true }),
        bridge.startStream({ language: 'auto' }),
      ]);
      streamRef.current = mediaStream;

      if (cancelledRef.current) {
        if (started.ok && started.sessionId) {
          void bridge.cancelStream(started.sessionId).catch(() => undefined);
        }
        cleanupSubscription();
        await releaseLocalAudio();
        emitBuddySignal({ kind: 'voice', state: 'idle', level: 0 });
        setMode(null);
        setRecorderState('idle');
        return;
      }

      if (!started.ok || !started.sessionId) {
        throw new Error(started.error ?? '无法启动语音流会话');
      }

      activeSessionId = started.sessionId;
      sessionIdRef.current = started.sessionId;
      const activeMode = started.mode ?? 'realtime';
      const targetSampleRate = started.sampleRate ?? 16_000;
      let localActive = true;

      const stopCapture = await startPcmCapture(mediaStream, {
        targetSampleRate,
        chunkMs: 100,
        meterIntervalMs: 40,
        onAudio: (pcm16) => {
          if (!localActive || cancelledRef.current || stateRef.current === 'transcribing' || stateRef.current === 'idle') {
            return;
          }
          bridge.pushAudio(started.sessionId!, pcm16);
        },
        onLevel: (level) => {
          if (localActive && !cancelledRef.current && (stateRef.current === 'recording' || stateRef.current === 'connecting')) {
            emitBuddySignal({ kind: 'voice', state: 'recording', level });
          }
        },
        onSamplerReady: (sampler) => {
          if (localActive && !cancelledRef.current) {
            samplerRef.current = sampler;
          }
        },
      });

      if (cancelledRef.current) {
        localActive = false;
        await stopCapture();
        void bridge.cancelStream(started.sessionId).catch(() => undefined);
        sessionIdRef.current = null;
        cleanupSubscription();
        await releaseLocalAudio();
        emitBuddySignal({ kind: 'voice', state: 'idle', level: 0 });
        setMode(null);
        setRecorderState('idle');
        return;
      }

      stopCaptureRef.current = async () => {
        localActive = false;
        await stopCapture();
      };
      setMode(activeMode);
      setRecorderState('recording');
      callbacksRef.current.onStreamStart?.(activeMode);
      timerRef.current = window.setTimeout(() => {
        void stopRef.current();
      }, MAX_RECORDING_MS);
    } catch (error) {
      cleanupSubscription();
      await releaseLocalAudio();
      if (activeSessionId) {
        void bridge.cancelStream(activeSessionId).catch(() => undefined);
      }
      sessionIdRef.current = null;
      emitBuddySignal({ kind: 'voice', state: 'idle', level: 0 });
      setMode(null);
      setRecorderState('idle');
      callbacksRef.current.onError(
        error instanceof Error ? error.message : '无法打开麦克风或连接语音服务',
      );
    }
  }, [cleanupSubscription, releaseLocalAudio, setRecorderState]);

  useEffect(
    () => () => {
      cancelledRef.current = true;
      const sessionId = sessionIdRef.current;
      sessionIdRef.current = null;
      cleanupSubscription();
      if (sessionId) {
        void window.opc?.speech?.cancelStream(sessionId).catch(() => undefined);
      }
      void releaseLocalAudio();
      emitBuddySignal({ kind: 'voice', state: 'idle', level: 0 });
    },
    [cleanupSubscription, releaseLocalAudio],
  );

  return { state, mode, samplerRef, start, stop, cancel };
}
