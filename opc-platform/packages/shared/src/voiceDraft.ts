export interface LiveVoiceDraftState {
  prefix: string;
  suffix: string;
  order: string[];
  segments: Map<string, { text: string; committed: boolean }>;
  lastComposedText: string;
}

const ASCII_WORD_END = /[A-Za-z0-9]$/;
const ASCII_WORD_START = /^[A-Za-z0-9]/;
const NEEDS_SPACE_AFTER_LATIN_PUNCT = /[,.;:!?)]$/;

/**
 * Joins speech segments naturally: keeps a space between adjacent English/numeric tokens,
 * while joining Chinese text and Chinese punctuation cleanly without stray gaps.
 */
export function joinSpeechSegments(parts: readonly string[]): string {
  let out = '';
  for (const raw of parts) {
    const part = raw.trim();
    if (!part) continue;
    if (!out) {
      out = part;
      continue;
    }
    const needsSpace =
      (ASCII_WORD_END.test(out) || NEEDS_SPACE_AFTER_LATIN_PUNCT.test(out)) &&
      ASCII_WORD_START.test(part);
    out = needsSpace ? `${out} ${part}` : `${out}${part}`;
  }
  return out;
}

export function createLiveVoiceDraft(
  currentText: string,
  selectionStart?: number | null,
  selectionEnd?: number | null,
): LiveVoiceDraftState {
  const start =
    typeof selectionStart === 'number' && selectionStart >= 0 && selectionStart <= currentText.length
      ? selectionStart
      : currentText.length;
  const end =
    typeof selectionEnd === 'number' && selectionEnd >= start && selectionEnd <= currentText.length
      ? selectionEnd
      : start;
  return {
    prefix: currentText.slice(0, start),
    suffix: currentText.slice(end),
    order: [],
    segments: new Map(),
    lastComposedText: currentText,
  };
}

export function applyVoiceSegment(
  draft: LiveVoiceDraftState,
  itemId: string,
  text: string,
  committed: boolean,
): { nextText: string; caretOffset: number } {
  if (!draft.segments.has(itemId)) {
    draft.order.push(itemId);
  }
  draft.segments.set(itemId, { text, committed });

  const body = joinSpeechSegments(
    draft.order.map((id) => draft.segments.get(id)?.text ?? ''),
  );
  const head = joinWithPrefix(draft.prefix, body);
  const tail = joinWithSuffix(head, draft.suffix);
  draft.lastComposedText = tail;
  return { nextText: tail, caretOffset: head.length };
}

/** Rebases the voice insertion anchor cleanly if the user edits text mid-dictation. */
export function rebaseLiveVoiceDraft(
  draft: LiveVoiceDraftState,
  editedText: string,
): LiveVoiceDraftState {
  if (editedText === draft.lastComposedText) return draft;
  return {
    prefix: editedText,
    suffix: '',
    order: [],
    segments: new Map(),
    lastComposedText: editedText,
  };
}

function joinWithPrefix(prefix: string, body: string): string {
  if (!body) return prefix;
  if (!prefix) return body;
  if (/\s$/.test(prefix)) return `${prefix}${body}`;
  return ASCII_WORD_END.test(prefix) && ASCII_WORD_START.test(body)
    ? `${prefix} ${body}`
    : `${prefix}${body}`;
}

function joinWithSuffix(head: string, suffix: string): string {
  if (!suffix) return head;
  if (!head) return suffix;
  if (/^\s/.test(suffix) || /\s$/.test(head)) return `${head}${suffix}`;
  return ASCII_WORD_END.test(head) && ASCII_WORD_START.test(suffix)
    ? `${head} ${suffix}`
    : `${head}${suffix}`;
}

/**
 * Downsamples mono float32 samples (`[-1, 1]`) to signed 16-bit little-endian PCM
 * at `targetRate` via linear interpolation.
 */
export function resampleMonoFloatToPcm16(
  input: Float32Array,
  sourceRate: number,
  targetRate: number,
): Uint8Array {
  if (input.length === 0) return new Uint8Array(0);
  if (sourceRate <= 0 || targetRate <= 0) {
    throw new Error(`Invalid sample rates: ${sourceRate} -> ${targetRate}`);
  }

  const ratio = sourceRate / targetRate;
  const outputLength =
    Math.abs(ratio - 1) < 1e-6 ? input.length : Math.max(1, Math.floor(input.length / ratio));
  const buffer = new ArrayBuffer(outputLength * 2);
  const view = new DataView(buffer);

  if (Math.abs(ratio - 1) < 1e-6) {
    for (let i = 0; i < outputLength; i += 1) {
      const clamped = Math.max(-1, Math.min(1, input[i] ?? 0));
      view.setInt16(i * 2, clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff, true);
    }
    return new Uint8Array(buffer);
  }

  for (let i = 0; i < outputLength; i += 1) {
    const srcPos = i * ratio;
    const idx = Math.floor(srcPos);
    const frac = srcPos - idx;
    const s0 = input[idx] ?? 0;
    const s1 = input[Math.min(idx + 1, input.length - 1)] ?? s0;
    const sample = s0 + (s1 - s0) * frac;
    const clamped = Math.max(-1, Math.min(1, sample));
    view.setInt16(i * 2, clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff, true);
  }
  return new Uint8Array(buffer);
}

export function computeFloatRms(input: Float32Array): number {
  if (input.length === 0) return 0;
  let sum = 0;
  for (let i = 0; i < input.length; i += 1) {
    const v = input[i] ?? 0;
    sum += v * v;
  }
  return Math.sqrt(sum / input.length);
}

export function normalizedMeterLevel(rms: number): number {
  return Math.min(1, Math.pow(rms * 3.8, 0.75));
}
