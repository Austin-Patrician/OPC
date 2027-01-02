import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { ComposerFestivalSurface } from './ComposerFestivalSurface';

const ALL_FESTIVALS = [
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
] as const;

describe('ComposerFestivalSurface', () => {
  it('renders nothing when festivalTheme is none', () => {
    expect(renderToStaticMarkup(<ComposerFestivalSurface festivalTheme="none" />)).toBe('');
  });

  it('renders rim hairlines, paired outer corner charms, and low-profile top-edge accents without inside corner icons', () => {
    for (const id of ALL_FESTIVALS) {
      const html = renderToStaticMarkup(<ComposerFestivalSurface festivalTheme={id} />);
      expect(html).toContain(`data-composer-rim="${id}"`);
      expect(html).toContain(`data-composer-bottom-rim="${id}"`);
      expect(html).toContain(`data-composer-charm-left="${id}"`);
      expect(html).toContain(`data-composer-charm-right="${id}"`);
      expect(html).toContain(`data-composer-edge-left="${id}"`);
      expect(html).toContain(`data-composer-edge-center="${id}"`);
      expect(html).toContain(`data-composer-edge-right="${id}"`);
      expect(html).toContain('buddy-composer-rim-line');
      expect(html).toContain('buddy-composer-charm-left');
      expect(html).toContain('buddy-composer-charm-right');
      expect(html).not.toContain('data-composer-glyph');
      expect(html).not.toContain('buddy-composer-corner-glyph');
      expect(html).not.toContain('data-composer-crown');
      expect(html).not.toContain('buddy-composer-send-burst');
      expect(html).not.toContain('buddy-composer-frost-layer');

      // Every SVG <defs> gradient ID rendered across charms and edge accents must be unique.
      const defIds = [...html.matchAll(/\bid="([^"]+)"/g)].map((m) => m[1]);
      expect(new Set(defIds).size).toBe(defIds.length);
    }
  });

  it('omits outer corner charms and edge accents when compact mode is active (voice pill or drag overlay)', () => {
    const html = renderToStaticMarkup(<ComposerFestivalSurface festivalTheme="christmas" compact />);
    expect(html).toContain('data-composer-rim="christmas"');
    expect(html).not.toContain('data-composer-charm-left');
    expect(html).not.toContain('data-composer-charm-right');
    expect(html).not.toContain('data-composer-edge-left');
    expect(html).not.toContain('data-composer-edge-center');
    expect(html).not.toContain('data-composer-edge-right');
  });
});
