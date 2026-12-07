import { describe, expect, it } from 'vitest';
import { splitStreamingMarkdownBlocks } from './streamingMarkdown';

describe('splitStreamingMarkdownBlocks', () => {
  it('splits completed paragraphs while keeping the trailing paragraph active', () => {
    const result = splitStreamingMarkdownBlocks('第一段结论。\n\n第二段要点。\n\n第三段还在输');
    expect(result).toEqual({
      stableBlocks: ['第一段结论。', '第二段要点。'],
      activeBlock: '第三段还在输',
    });
  });

  it('never splits inside an open or closed fenced code block containing blank lines', () => {
    const input = [
      '先看代码示例：',
      '',
      '```ts',
      'function a() {',
      '  return 1;',
      '}',
      '',
      'function b() {',
      '  return 2;',
    ].join('\n');

    const result = splitStreamingMarkdownBlocks(input);
    expect(result.stableBlocks).toEqual(['先看代码示例：']);
    expect(result.activeBlock).toContain('function a()');
    expect(result.activeBlock).toContain('function b()');
  });

  it('keeps display math blocks intact across blank lines', () => {
    const input = '公式如下：\n\n$$\na + b\n\n= c\n$$\n\n解释文本';
    const result = splitStreamingMarkdownBlocks(input);
    expect(result).toEqual({
      stableBlocks: ['公式如下：', '$$\na + b\n\n= c\n$$'],
      activeBlock: '解释文本',
    });
  });
});
