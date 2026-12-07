import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { classifyMediaFileName, MarkdownProse } from './MessageBlocks';

vi.mock('../app/RemoteContext', () => ({
  useRemote: () => ({
    bridge: {
      call: vi.fn(async () => null),
      on: vi.fn(() => () => undefined),
      getState: () => ({ phase: 'connected', activeEndpoint: null }),
    },
    connection: {
      phase: 'connected',
      host: null,
      activeEndpoint: null,
      tier: 'standard',
      rttMs: null,
      lastError: null,
    },
  }),
}));

describe('mobile MessageBlocks & MarkdownProse', () => {
  it('classifies synced desktop image, video, and audio filenames cleanly', () => {
    expect(classifyMediaFileName('hero-shot.mov')).toBe('video');
    expect(classifyMediaFileName('cover.webp')).toBe('image');
    expect(classifyMediaFileName('voice-note.m4a')).toBe('audio');
    expect(classifyMediaFileName('report.pdf')).toBeNull();
  });

  it('renders GFM tables, syntax-highlighted TypeScript code blocks, and callouts', () => {
    const sample = [
      '> [!TIP]',
      '> 用表格对比与代码块核对进度。',
      '',
      '| 状态 | 触发工具 |',
      '| --- | --- |',
      '| 生成视频 | `generate_video` |',
      '',
      '```ts',
      'export const buddy = { phase: "video_gen" };',
      '```',
    ].join('\n');

    const html = renderToStaticMarkup(<MarkdownProse content={sample} />);
    expect(html).toContain('提示');
    expect(html).toContain('<table');
    expect(html).toContain('复制表格');
    expect(html).toContain('CSV');
    expect(html).toContain('hljs');
    expect(html).toContain('1 行');
    expect(html).toContain('折行');
    expect(html).toContain('复制');
  });
});
