import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { FestivalAmbientLayer } from './FestivalAmbientLayer';

describe('FestivalAmbientLayer', () => {
  it('renders nothing when festivalTheme is none', () => {
    expect(renderToStaticMarkup(<FestivalAmbientLayer festivalTheme="none" />)).toBe('');
  });

  it('renders a lightweight pure-CSS ambient backdrop with zero canvas or SVG clutter for every preset', () => {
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
      const html = renderToStaticMarkup(<FestivalAmbientLayer festivalTheme={id} />);
      expect(html).toContain(`data-festival-ambient="${id}"`);
      expect(html).toContain('festival-chat-ambient');
      expect(html).not.toContain('<canvas');
      expect(html).not.toContain('<svg');
      expect(html).not.toContain('data-festival-ceiling');
    }
  });
});
