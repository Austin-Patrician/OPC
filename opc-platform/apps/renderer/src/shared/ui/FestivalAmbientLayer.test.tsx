import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { FestivalAmbientLayer } from './FestivalAmbientLayer';

describe('FestivalAmbientLayer universal ceiling, vertical continuity, and margin-weighted particles', () => {
  it('renders nothing when festivalTheme is none', () => {
    expect(
      renderToStaticMarkup(
        <FestivalAmbientLayer festivalTheme="none" activeRouteIsChat />,
      ),
    ).toBe('');
  });

  it('renders unified ceiling crown and active particle layer across BOTH chat and non-chat pages', () => {
    const chatHtml = renderToStaticMarkup(
      <FestivalAmbientLayer festivalTheme="spring-festival" activeRouteIsChat />,
    );
    const settingsHtml = renderToStaticMarkup(
      <FestivalAmbientLayer festivalTheme="spring-festival" activeRouteIsChat={false} />,
    );

    // Top ceiling crown & skylight stay identical on every page
    expect(chatHtml).toContain('data-festival-ceiling="spring-festival"');
    expect(settingsHtml).toContain('data-festival-ceiling="spring-festival"');
    expect(chatHtml).toContain('festival-sky-wash');
    expect(settingsHtml).toContain('festival-sky-wash');

    // Vertical mid-page continuity veil stays rendered behind translucent NavRail on every page
    expect(chatHtml).toContain('data-festival-continuity="spring-festival"');
    expect(settingsHtml).toContain('data-festival-continuity="spring-festival"');
    expect(chatHtml).toContain('festival-canvas-veil');
    expect(settingsHtml).toContain('festival-canvas-veil');

    // Particle canvas renders at z-0 behind transparent stages (Chat & Settings) and edge-masked at z-[19] on opaque pages
    const transparentSettingsHtml = renderToStaticMarkup(
      <FestivalAmbientLayer
        festivalTheme="spring-festival"
        activeRouteIsChat={false}
        hasTransparentCanvas
      />,
    );
    expect(chatHtml).toContain('data-festival-particles="spring-festival"');
    expect(chatHtml).not.toContain('festival-margin-particle-mask');
    expect(transparentSettingsHtml).toContain('data-festival-particles="spring-festival"');
    expect(transparentSettingsHtml).not.toContain('festival-margin-particle-mask');
    expect(settingsHtml).toContain('data-festival-particles="spring-festival"');
    expect(settingsHtml).toContain('festival-margin-particle-mask');
  });

  it('renders distinct full-span ceilings and vertical side-flank continuity across all 10 seasonal & festival presets', () => {
    for (const id of [
      'christmas',
      'new-year',
      'spring-festival',
      'spring-equinox',
      'dragon-boat',
      'summer-solstice',
      'mid-autumn',
      'autumn-equinox',
      'winter-solstice',
      'world-cup',
    ] as const) {
      const html = renderToStaticMarkup(
        <FestivalAmbientLayer festivalTheme={id} activeRouteIsChat />,
      );
      expect(html).toContain(`data-festival-ceiling="${id}"`);
      expect(html).toContain(`data-festival-continuity="${id}"`);
      expect(html).toContain('viewBox="0 0 1200');
    }
  });
});
