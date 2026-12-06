import { describe, expect, it } from 'vitest';
import {
  applyVoiceSegment,
  createLiveVoiceDraft,
  joinSpeechSegments,
  rebaseLiveVoiceDraft,
} from './voiceComposerDraft';

describe('voiceComposerDraft', () => {
  it('joins CJK and English segments with natural spacing', () => {
    expect(joinSpeechSegments(['你好，', '请问明天天气如何？'])).toBe('你好，请问明天天气如何？');
    expect(joinSpeechSegments(['Hello', 'world'])).toBe('Hello world');
    expect(joinSpeechSegments(['请打开', 'OpenAI Whisper'])).toBe('请打开OpenAI Whisper');
  });

  it('updates live partial hypotheses in place at the cursor anchor and preserves suffix', () => {
    const draft = createLiveVoiceDraft('请帮我看看吧', 3, 3); // "请帮我" | "看看吧"

    const step1 = applyVoiceSegment(draft, 'seg-1', '实时', false);
    expect(step1.nextText).toBe('请帮我实时看看吧');
    expect(step1.caretOffset).toBe(5);

    const step2 = applyVoiceSegment(draft, 'seg-1', '实时语音效果，', true);
    expect(step2.nextText).toBe('请帮我实时语音效果，看看吧');

    const step3 = applyVoiceSegment(draft, 'seg-2', '如何', false);
    expect(step3.nextText).toBe('请帮我实时语音效果，如何看看吧');
  });

  it('rebases safely if the user manually edits the textarea mid-recording', () => {
    const draft = createLiveVoiceDraft('');
    applyVoiceSegment(draft, 'seg-1', '旧识别文本', true);

    const rebased = rebaseLiveVoiceDraft(draft, '手动改写：');
    const next = applyVoiceSegment(rebased, 'seg-2', '继续识别', false);
    expect(next.nextText).toBe('手动改写：继续识别');
  });
});
