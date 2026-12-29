import { renderToStaticMarkup } from 'react-dom/server';
import { I18nextProvider } from 'react-i18next';
import { describe, expect, it, vi } from 'vitest';
import type { SpeechStreamMode } from '@opc/shared/domain';
import i18n from '@/shared/i18n';
import type { AudioWaveformSampler } from '../model/pcmCapture';
import type { VoiceRecorderState } from '../model/useVoiceRecorder';

let mockVoiceState: VoiceRecorderState = 'idle';
let mockVoiceMode: SpeechStreamMode | null = null;

vi.mock('../model/useVoiceRecorder', () => ({
  useVoiceRecorder: () => ({
    state: mockVoiceState,
    mode: mockVoiceMode,
    samplerRef: { current: null as AudioWaveformSampler | null },
    start: vi.fn(async () => undefined),
    stop: vi.fn(async () => ({ ok: true, cancelled: false })),
    cancel: vi.fn(async () => undefined),
  }),
}));

import { Composer } from './Composer';

function renderComposer(locale: 'zh-CN' | 'en-US' = 'zh-CN'): string {
  return renderToStaticMarkup(
    <I18nextProvider i18n={i18n.cloneInstance({ lng: locale })}>
      <Composer onSend={() => undefined} history={[]} />
    </I18nextProvider>,
  );
}

describe('Composer voice waveform capsule UI', () => {
  it('renders classic composer with inline editor and mic button while idle', () => {
    mockVoiceState = 'idle';
    mockVoiceMode = null;

    const html = renderComposer('zh-CN');
    expect(html).toContain('role="textbox"');
    expect(html).toContain('data-testid="composer-editor"');
    expect(html).toContain('buddy-mic-button');
    expect(html).not.toContain('data-testid="voice-waveform-bar"');
    expect(html).not.toContain('buddy-composer-voice-pill');
  });

  it('renders inline waveform pill during recording without legacy bottom status prompt', () => {
    mockVoiceState = 'recording';
    mockVoiceMode = 'vad-chunked';

    const zhHtml = renderComposer('zh-CN');
    expect(zhHtml).toContain('buddy-composer-voice-pill');
    expect(zhHtml).toContain('data-testid="voice-waveform-bar"');
    expect(zhHtml).toContain('data-voice-phase="recording"');
    expect(zhHtml).toContain('buddy-voice-stop-button');
    expect(zhHtml).toContain('buddy-voice-send-button');
    expect(zhHtml).toContain('取消录音');
    expect(zhHtml).toContain('结束录音并填入输入框');
    expect(zhHtml).toContain('结束录音并发送');
    // Collapses editor into sleek pill while draft is empty.
    expect(zhHtml).not.toContain('data-testid="composer-editor"');
    // Legacy bottom hints must never appear.
    expect(zhHtml).not.toContain('分句识别中');
    expect(zhHtml).not.toContain('停顿自动出字');
    expect(zhHtml).not.toContain('实时流式识别中');

    const enHtml = renderComposer('en-US');
    expect(enHtml).toContain('Stop recording &amp; keep text');
    expect(enHtml).toContain('Stop recording &amp; send');
    expect(enHtml).toContain('Cancel recording');
    expect(enHtml).not.toContain('Phrase streaming');
    expect(enHtml).not.toContain('Live streaming');
  });

  it('keeps stop-and-send disabled during connecting and transcribing phases', () => {
    mockVoiceState = 'connecting';
    mockVoiceMode = null;
    const connectingHtml = renderComposer('zh-CN');
    expect(connectingHtml).toContain('data-voice-phase="connecting"');
    expect(connectingHtml).toMatch(/aria-label="结束录音并发送"[^>]*disabled=""|disabled=""[^>]*aria-label="结束录音并发送"/);

    mockVoiceState = 'transcribing';
    mockVoiceMode = 'realtime';
    const transcribingHtml = renderComposer('zh-CN');
    expect(transcribingHtml).toContain('data-voice-phase="transcribing"');
    expect(transcribingHtml).toMatch(/aria-label="结束录音并填入输入框"[^>]*disabled=""|disabled=""[^>]*aria-label="结束录音并填入输入框"/);
    expect(transcribingHtml).toMatch(/aria-label="结束录音并发送"[^>]*disabled=""|disabled=""[^>]*aria-label="结束录音并发送"/);
  });
});
