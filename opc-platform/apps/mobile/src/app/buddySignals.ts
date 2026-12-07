import { useEffect, useRef, useState } from 'react';
import {
  createBuddyVisualSmoother,
  type BuddyVisualSmoother,
  type BuddyVisualState,
} from '@opc/shared/buddyActions';

export type MobileBuddySignal =
  | { kind: 'recording'; active: boolean }
  | { kind: 'tts'; speaking: boolean };

const bus = new EventTarget();
const EVENT_NAME = 'mobile:buddy-signal';

export function emitMobileBuddySignal(signal: MobileBuddySignal): void {
  bus.dispatchEvent(new CustomEvent<MobileBuddySignal>(EVENT_NAME, { detail: signal }));
}

export function subscribeMobileBuddySignal(
  listener: (signal: MobileBuddySignal) => void,
): () => void {
  const handler = (event: Event) => {
    listener((event as CustomEvent<MobileBuddySignal>).detail);
  };
  bus.addEventListener(EVENT_NAME, handler);
  return () => bus.removeEventListener(EVENT_NAME, handler);
}

/**
 * Smooths rapid tool-action bursts on mobile so the header mascot glides
 * calmly between clips while keeping voice, TTS, and taps instant.
 */
export function useSmoothedMobileBuddyVisualState(
  rawState: BuddyVisualState,
  urgentInteraction = false,
): BuddyVisualState {
  const [smoothed, setSmoothed] = useState(rawState);
  const smootherRef = useRef<BuddyVisualSmoother | null>(null);

  useEffect(() => {
    if (!smootherRef.current) {
      smootherRef.current = createBuddyVisualSmoother(rawState, setSmoothed);
    } else {
      smootherRef.current.update(rawState, { urgentInteraction });
    }
  }, [rawState, urgentInteraction]);

  useEffect(() => {
    return () => {
      smootherRef.current?.dispose();
      smootherRef.current = null;
    };
  }, []);

  return smoothed;
}
