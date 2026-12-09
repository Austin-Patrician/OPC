import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { ComposerFestivalSurface } from './ComposerFestivalSurface';

describe('ComposerFestivalSurface', () => {
  it('renders nothing when festivalTheme is none', () => {
    const html = renderToStaticMarkup(
      <ComposerFestivalSurface festivalTheme="none" sendBurstNonce={0} />,
    );
    expect(html).toBe('');
  });

  it('renders full-span alpine snowdrift crown, focus sheen, frost interior, snow strip, and send burst for christmas', () => {
    const html = renderToStaticMarkup(
      <ComposerFestivalSurface festivalTheme="christmas" sendBurstNonce={2} />,
    );
    expect(html).toContain('buddy-composer-surface-inner');
    expect(html).toContain('buddy-composer-focus-sheen');
    expect(html).toContain('buddy-composer-frost-layer');
    expect(html).toContain('buddy-composer-frost-fern');
    expect(html).toContain('data-composer-crown="christmas"');
    expect(html).toContain('viewBox="0 0 760 22"');
    expect(html).toContain('buddy-composer-snow-strip');
    expect(html).toContain('buddy-composer-send-burst');
  });

  it('renders distinct full-span top-edge crowns and inner tactile surfaces for every festival', () => {
    const newYear = renderToStaticMarkup(
      <ComposerFestivalSurface festivalTheme="new-year" sendBurstNonce={0} />,
    );
    const spring = renderToStaticMarkup(
      <ComposerFestivalSurface festivalTheme="spring-festival" sendBurstNonce={0} />,
    );
    const dragonBoat = renderToStaticMarkup(
      <ComposerFestivalSurface festivalTheme="dragon-boat" sendBurstNonce={0} />,
    );
    const worldCup = renderToStaticMarkup(
      <ComposerFestivalSurface festivalTheme="world-cup" sendBurstNonce={0} />,
    );

    expect(newYear).toContain('buddy-composer-newyear-inner');
    expect(newYear).toContain('buddy-composer-newyear-inlay');
    expect(newYear).toContain('data-composer-crown="new-year"');
    expect(newYear).toContain('viewBox="0 0 760 14"');

    expect(spring).toContain('buddy-composer-spring-inner');
    expect(spring).toContain('data-composer-crown="spring-festival"');
    expect(spring).toContain('buddy-composer-lantern-pendulum');
    expect(spring).toContain('viewBox="0 0 760 16"');

    expect(dragonBoat).toContain('buddy-composer-dragon-inner');
    expect(dragonBoat).toContain('data-composer-crown="dragon-boat"');
    expect(dragonBoat).toContain('buddy-composer-sachet-pendulum');
    expect(dragonBoat).toContain('viewBox="0 0 760 16"');

    expect(worldCup).toContain('buddy-composer-worldcup-inner');
    expect(worldCup).toContain('data-composer-crown="world-cup"');
    expect(worldCup).toContain('buddy-composer-ball-spin');
    expect(worldCup).toContain('viewBox="0 0 760 14"');

    const seasonalCases = [
      ['spring-equinox', 'buddy-composer-equinox-inner'],
      ['summer-solstice', 'buddy-composer-solstice-inner'],
      ['mid-autumn', 'buddy-composer-midautumn-inner'],
      ['autumn-equinox', 'buddy-composer-autumn-inner'],
      ['winter-solstice', 'buddy-composer-winter-inner'],
    ] as const;

    for (const [id, innerClass] of seasonalCases) {
      const html = renderToStaticMarkup(
        <ComposerFestivalSurface festivalTheme={id} sendBurstNonce={1} />,
      );
      expect(html).toContain(innerClass);
      expect(html).toContain(`data-composer-crown="${id}"`);
      expect(html).toContain('buddy-composer-seasonal-pendulum');
      expect(html).toContain('viewBox="0 0 760 16"');
      expect(html).toContain('buddy-composer-send-burst');
    }
  });
});
