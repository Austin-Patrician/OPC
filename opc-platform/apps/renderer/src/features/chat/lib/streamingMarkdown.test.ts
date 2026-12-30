import { describe, expect, it } from 'vitest';
import { parseOpenCodeFence, splitStreamingMarkdownBlocks } from './streamingMarkdown';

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

  it('flushes leading prose immediately before a fenced code block even without a blank line', () => {
    const result = splitStreamingMarkdownBlocks('示例代码：\n```python\nprint(1)');
    expect(result).toEqual({
      stableBlocks: ['示例代码：'],
      activeBlock: '```python\nprint(1)',
    });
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

describe('parseOpenCodeFence', () => {
  it('parses an unclosed code fence for the O(1) streaming code fast-path', () => {
    expect(parseOpenCodeFence('```typescript\nconst a = 1;\n\nconst b = 2;')).toEqual({
      language: 'typescript',
      code: 'const a = 1;\n\nconst b = 2;',
    });
    expect(parseOpenCodeFence('~~~\nplain text')).toEqual({
      language: 'code',
      code: 'plain text',
    });
  });

  it('returns null once the code fence is closed or for normal markdown text', () => {
    expect(parseOpenCodeFence('```ts\nconst a = 1;\n```')).toBeNull();
    expect(parseOpenCodeFence('普通段落文本')).toBeNull();
  });
});
