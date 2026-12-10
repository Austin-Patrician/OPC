import { describe, expect, it } from 'vitest';
import { TRANSLATE_MAX_CHARS } from '@opc/shared/domain';
import {
  analyzeSelectionText,
  cleanSelectionFragmentText,
  computeContextMenuPosition,
  computeTranslateCardPosition,
  computeTriggerPosition,
  detectSourceLanguageHint,
  suggestedQuickSwapTarget,
  type FragmentNodeLike,
} from './selectionExtract';

function textNode(value: string): FragmentNodeLike {
  return { nodeType: 3, nodeValue: value };
}

function elNode(
  tagName: string,
  children: FragmentNodeLike[] = [],
  attrs: Record<string, string> = {},
): FragmentNodeLike {
  return {
    nodeType: 1,
    tagName,
    childNodes: children,
    getAttribute: (name) => attrs[name] ?? null,
  };
}

describe('selectionExtract helpers', () => {
  it('strips code block chrome, table toolbars, sr-only, and KaTeX mathml while preserving blocks', () => {
    const fragment: FragmentNodeLike = {
      nodeType: 11,
      childNodes: [
        elNode('p', [textNode('First paragraph.')]),
        elNode('div', [
          elNode('div', [textNode('typescript'), elNode('button', [textNode('Copy code')])], {
            'data-search-ignore': 'true',
          }),
          elNode('pre', [textNode('const x = 1;')]),
        ]),
        elNode('span', [textNode('x^2')], { class: 'katex-mathml' }),
        elNode('span', [textNode('x²')], { class: 'katex-html' }),
        elNode('span', [textNode('Copied announcement')], { class: 'sr-only' }),
      ],
    };

    const cleaned = cleanSelectionFragmentText(fragment);
    expect(cleaned).toBe('First paragraph.\nconst x = 1;\nx²');
    expect(cleaned).not.toContain('typescript');
    expect(cleaned).not.toContain('Copy code');
    expect(cleaned).not.toContain('x^2');
    expect(cleaned).not.toContain('Copied announcement');
  });

  it('keeps table cell delimiters tidy across rows', () => {
    const fragment: FragmentNodeLike = {
      nodeType: 11,
      childNodes: [
        elNode('table', [
          elNode('tr', [elNode('th', [textNode('Key')]), elNode('th', [textNode('Value')])]),
          elNode('tr', [elNode('td', [textNode('timeout')]), elNode('td', [textNode('30s')])]),
        ]),
      ],
    };

    expect(cleanSelectionFragmentText(fragment)).toBe('Key\tValue\ntimeout\t30s');
  });

  it('counts Unicode code points accurately and flags selections over limit', () => {
    const emojiText = '😀'.repeat(TRANSLATE_MAX_CHARS + 5);
    expect(emojiText.length).toBeGreaterThan(TRANSLATE_MAX_CHARS * 2);

    const analysis = analyzeSelectionText(emojiText);
    expect(analysis.charCount).toBe(TRANSLATE_MAX_CHARS + 5);
    expect(analysis.overLimit).toBe(true);
    expect(Array.from(analysis.truncatedText)).toHaveLength(TRANSLATE_MAX_CHARS);
  });

  it('detects common source script hints and suggests natural quick swap targets', () => {
    expect(detectSourceLanguageHint('这是用于测试的中文段落')).toBe('zh');
    expect(detectSourceLanguageHint('Hello world from markdown selection')).toBe('en');
    expect(detectSourceLanguageHint('こんにちは、世界')).toBe('ja');
    expect(detectSourceLanguageHint('안녕하세요 세계')).toBe('ko');

    expect(suggestedQuickSwapTarget('zh', 'zh-CN')).toBe('en');
    expect(suggestedQuickSwapTarget('en', 'en')).toBe('zh-CN');
    expect(suggestedQuickSwapTarget('en', 'zh-CN')).toBeNull();
  });

  it('clamps trigger, context menu, and card positions within viewport bounds', () => {
    const viewport = { width: 1000, height: 700 };

    const triggerNearBottom = computeTriggerPosition(
      { left: 970, top: 675, right: 995, bottom: 695, width: 25, height: 20 },
      viewport,
    );
    expect(triggerNearBottom.left).toBeLessThanOrEqual(viewport.width - 32 - 8);
    expect(triggerNearBottom.top).toBeLessThan(675);

    const menuOpenRight = computeContextMenuPosition(
      { x: 100, y: 120 },
      { width: 220, height: 180 },
      viewport,
    );
    expect(menuOpenRight.submenuSide).toBe('right');

    const menuNearRight = computeContextMenuPosition(
      { x: 950, y: 650 },
      { width: 220, height: 180 },
      viewport,
    );
    expect(menuNearRight.submenuSide).toBe('left');
    expect(menuNearRight.left).toBeLessThanOrEqual(950);
    expect(menuNearRight.top).toBeLessThanOrEqual(viewport.height - 180 - 8);

    const menuFlushRight = computeContextMenuPosition(
      { x: 880, y: 120 },
      { width: 220, height: 180 },
      { width: 900, height: 700 },
    );
    expect(menuFlushRight.submenuSide).toBe('left');

    // Short selection in left/center places card cleanly to the right with zero overlap.
    const cardToRight = computeTranslateCardPosition(
      { left: 120, top: 200, right: 320, bottom: 230, width: 200, height: 30 },
      { width: 348, height: 272 },
      viewport,
    );
    expect(cardToRight.left).toBe(332);
    expect(cardToRight.top).toBe(200);

    // Selection near the right edge places card cleanly to the left with zero overlap.
    const cardToLeft = computeTranslateCardPosition(
      { left: 720, top: 200, right: 940, bottom: 230, width: 220, height: 30 },
      { width: 348, height: 272 },
      viewport,
    );
    expect(cardToLeft.left).toBe(720 - 12 - 348);
    expect(cardToLeft.top).toBe(200);

    // Wide selection near bottom falls back above with zero overlap.
    const cardAboveWide = computeTranslateCardPosition(
      { left: 160, top: 560, right: 860, bottom: 590, width: 700, height: 30 },
      { width: 348, height: 272 },
      viewport,
    );
    expect(cardAboveWide.top).toBe(560 - 12 - 272);

    // Full-height wide selection picks whichever horizontal edge yields less overlap.
    const cardMinOverlapRight = computeTranslateCardPosition(
      { left: 160, top: 40, right: 780, bottom: 660, width: 620, height: 620 },
      { width: 348, height: 272 },
      viewport,
    );
    expect(cardMinOverlapRight.left).toBe(viewport.width - 348 - 8);

    const cardMinOverlapLeft = computeTranslateCardPosition(
      { left: 220, top: 40, right: 840, bottom: 660, width: 620, height: 620 },
      { width: 348, height: 272 },
      viewport,
    );
    expect(cardMinOverlapLeft.left).toBe(8);
  });
});
