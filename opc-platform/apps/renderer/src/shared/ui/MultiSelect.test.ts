import { describe, expect, it } from 'vitest';
import {
  areAllMultiSelectOptionsSelected,
  filterMultiSelectOptions,
  summarizeMultiSelectSelection,
  toggleAllVisibleMultiSelectOptions,
  toggleMultiSelectValue,
  type MultiSelectOption,
} from './MultiSelect';

const options: MultiSelectOption[] = [
  { value: 'anthropic', label: 'Anthropic', hint: 'anthropic', keywords: 'claude' },
  { value: 'openai', label: 'OpenAI', hint: 'openai', keywords: 'gpt' },
  { value: 'legacy-history', label: '历史任务汇总', hint: 'legacy-history', disabled: true },
  { value: 'deepseek', label: 'DeepSeek', hint: 'deepseek' },
  { value: 'moonshot', label: 'Kimi', hint: 'moonshot', keywords: 'kimi' },
];

describe('MultiSelect helpers', () => {
  it('filters options case-insensitively across label, hint, keywords, and value', () => {
    expect(filterMultiSelectOptions(options, 'claude').map((entry) => entry.value)).toEqual([
      'anthropic',
    ]);
    expect(filterMultiSelectOptions(options, 'LEGACY').map((entry) => entry.value)).toEqual([
      'legacy-history',
    ]);
    expect(filterMultiSelectOptions(options, '   ')).toEqual(options);
  });

  it('toggles single values while preserving canonical option order', () => {
    expect(toggleMultiSelectValue(['deepseek'], 'anthropic', options)).toEqual([
      'anthropic',
      'deepseek',
    ]);
    expect(toggleMultiSelectValue(['anthropic', 'deepseek'], 'anthropic', options)).toEqual([
      'deepseek',
    ]);
  });

  it('toggles all visible enabled options without dropping hidden selections', () => {
    const visible = filterMultiSelectOptions(options, 's'); // legacy-history (disabled), deepseek, moonshot
    expect(visible.map((entry) => entry.value)).toEqual(['legacy-history', 'deepseek', 'moonshot']);
    expect(areAllMultiSelectOptionsSelected(['anthropic'], visible)).toBe(false);

    const added = toggleAllVisibleMultiSelectOptions(['anthropic'], visible, options);
    expect(added).toEqual(['anthropic', 'deepseek', 'moonshot']);
    expect(areAllMultiSelectOptionsSelected(added, visible)).toBe(true);

    const removed = toggleAllVisibleMultiSelectOptions(added, visible, options);
    expect(removed).toEqual(['anthropic']);
  });

  it('formats zero, single, and multi-item selection summaries cleanly', () => {
    const formatMany = (first: string, count: number) => `${first} +${count}`;
    expect(summarizeMultiSelectSelection([], options, 'All providers', formatMany)).toMatchObject({
      count: 0,
      summaryText: 'All providers',
    });
    expect(
      summarizeMultiSelectSelection(['openai'], options, 'All providers', formatMany),
    ).toMatchObject({
      count: 1,
      firstSelected: options[1],
      summaryText: 'OpenAI',
    });
    expect(
      summarizeMultiSelectSelection(['anthropic', 'openai'], options, 'All providers', formatMany),
    ).toMatchObject({
      count: 2,
      firstSelected: options[0],
      summaryText: 'Anthropic +2',
    });
  });
});
