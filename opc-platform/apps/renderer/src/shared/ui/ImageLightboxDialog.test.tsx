import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import i18n from '@/shared/i18n';
import { ZoomableImageViewport } from './ZoomableImageViewport';

describe('ZoomableImageViewport & imagePreview i18n', () => {
  it('renders ZoomableImageViewport with non-draggable image and initial centered transform', () => {
    const html = renderToStaticMarkup(
      <ZoomableImageViewport
        src="https://example.com/chart.png"
        alt="Quarterly sales chart"
        surface="dark"
      />,
    );

    expect(html).toContain('data-testid="zoomable-image-viewport"');
    expect(html).toContain('draggable="false"');
    expect(html).toContain('cursor-zoom-in');
    expect(html).toContain('translate(0px, 0px) scale(1)');
    expect(html).toContain('alt="Quarterly sales chart"');
  });

  it('supports light and muted canvas surfaces', () => {
    const lightHtml = renderToStaticMarkup(
      <ZoomableImageViewport src="https://example.com/qr.png" alt="QR" surface="light" />,
    );
    const mutedHtml = renderToStaticMarkup(
      <ZoomableImageViewport src="https://example.com/doc.png" alt="Doc" surface="muted" />,
    );

    expect(lightHtml).toContain('bg-white');
    expect(mutedHtml).toContain('bg-surface-muted/75');
  });

  it('resolves imagePreview i18n keys cleanly in both zh-CN and en-US', () => {
    const zh = i18n.cloneInstance({ lng: 'zh-CN' });
    const en = i18n.cloneInstance({ lng: 'en-US' });

    expect(zh.t('chat.imagePreview.hint')).toContain('Ctrl');
    expect(zh.t('chat.imagePreview.zoomPercentReset', { percent: 150 })).toContain('150%');
    expect(en.t('chat.imagePreview.hint')).toContain('Ctrl');
    expect(en.t('chat.imagePreview.zoomPercentReset', { percent: 150 })).toContain('150%');
  });
});
