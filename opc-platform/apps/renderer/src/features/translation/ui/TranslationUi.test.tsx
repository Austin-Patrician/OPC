import { renderToStaticMarkup } from 'react-dom/server';
import { I18nextProvider } from 'react-i18next';
import { describe, expect, it, vi } from 'vitest';
import { TRANSLATE_MAX_CHARS } from '@opc/shared/domain';
import i18n from '@/shared/i18n';
import { SelectionContextMenu } from './SelectionContextMenu';
import { SelectionTranslateTrigger } from './SelectionTranslateTrigger';
import { TranslationPopoverCard } from './TranslationPopoverCard';

describe('Translation overlay UI components', () => {
  it('renders floating trigger pill with over-limit warning indicator', () => {
    const html = renderToStaticMarkup(
      <I18nextProvider i18n={i18n.cloneInstance({ lng: 'zh-CN' })}>
        <SelectionTranslateTrigger
          position={{ left: 100, top: 200 }}
          charCount={TRANSLATE_MAX_CHARS + 50}
          overLimit={true}
          onOpen={vi.fn()}
        />
      </I18nextProvider>,
    );

    expect(html).toContain('data-testid="selection-translate-trigger"');
    expect(html).toContain('bg-warning');
    expect(html).toContain(String(TRANSLATE_MAX_CHARS + 50));
  });

  it('renders custom context menu with copy, primary translate item, and over-limit badge', () => {
    const html = renderToStaticMarkup(
      <I18nextProvider i18n={i18n.cloneInstance({ lng: 'zh-CN' })}>
        <SelectionContextMenu
          position={{ left: 80, top: 120, submenuSide: 'right' }}
          charCount={2450}
          overLimit={true}
          targetLanguage="en"
          onCopy={vi.fn()}
          onTranslate={vi.fn()}
        />
      </I18nextProvider>,
    );

    expect(html).toContain('data-testid="selection-context-menu"');
    expect(html).toContain('复制');
    expect(html).toContain('翻译成「English」');
    expect(html).toContain('2450');
    expect(html).toContain('翻译为其他语言');
  });

  it('renders minimal popover card in awaiting-truncate state without char badge or source box', () => {
    const html = renderToStaticMarkup(
      <I18nextProvider i18n={i18n.cloneInstance({ lng: 'zh-CN' })}>
        <TranslationPopoverCard
          charCount={2300}
          sourceHint="zh"
          targetLanguage="en"
          status="awaiting-truncate"
          translatedText=""
          pinned={false}
          position={{ left: 40, top: 60 }}
          onChangeTargetLanguage={vi.fn()}
          onConfirmTruncate={vi.fn()}
          onRetranslate={vi.fn()}
          onTogglePin={vi.fn()}
          onOpenModelSettings={vi.fn()}
          onPositionChange={vi.fn()}
          onClose={vi.fn()}
        />
      </I18nextProvider>,
    );

    expect(html).toContain('data-testid="translation-over-limit-banner"');
    expect(html).toContain('data-testid="translation-confirm-truncate"');
    expect(html).toContain('仅翻译前 2000 字');
    expect(html).toContain('data-testid="translate-target-select"');
    expect(html).not.toContain('data-testid="translation-char-badge"');
    expect(html).not.toContain('data-testid="translate-model-select"');
    expect(html).not.toContain('检测到：');
    expect(html).not.toContain('展开原文');
  });

  it('renders translated Markdown directly without char badge, source preview, or arrow chrome', () => {
    const html = renderToStaticMarkup(
      <I18nextProvider i18n={i18n.cloneInstance({ lng: 'en-US' })}>
        <TranslationPopoverCard
          charCount={128}
          sourceHint="en"
          targetLanguage="zh-CN"
          status="done"
          translatedText={'**你好**，`Markdown` 译文'}
          pinned={true}
          position={{ left: 40, top: 60 }}
          onChangeTargetLanguage={vi.fn()}
          onConfirmTruncate={vi.fn()}
          onRetranslate={vi.fn()}
          onTogglePin={vi.fn()}
          onOpenModelSettings={vi.fn()}
          onPositionChange={vi.fn()}
          onClose={vi.fn()}
        />
      </I18nextProvider>,
    );

    expect(html).toContain('<strong>你好</strong>');
    expect(html).toContain('>Markdown</code>');
    expect(html).not.toContain('node="[object Object]"');
    expect(html).not.toContain('data-testid="translation-char-badge"');
    expect(html).not.toContain('Show original');
    expect(html).not.toContain('Detected:');
    expect(html).toContain('data-testid="translation-copy-button"');
    expect(html).toContain('data-testid="translation-retranslate-button"');
    expect(html).toContain('aria-label="Copy translation"');
    expect(html).toContain('aria-label="Retranslate"');
    expect(html).not.toContain('>Copy translation<');
    expect(html).not.toContain('>Retranslate<');
  });
});
