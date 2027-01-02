import { memo } from 'react';
import type { FestivalThemeId } from '@opc/shared/themePresets';
import {
  FESTIVAL_CHARM_ANCHORS,
  FestivalCornerCharm,
  FestivalEdgeAccent,
} from './ComposerFestivalCharms';

interface ComposerFestivalSurfaceProps {
  festivalTheme: FestivalThemeId;
  /** Hide outer corner charms and edge trails when the composer morphs into a voice pill or drag overlay. */
  compact?: boolean;
}

/**
 * Seasonal composer card surface:
 * - Layer 1 (clipped `z-0`): flush 1px top & bottom specular hairlines framing the card.
 * - Layer 2 (unclipped `z-20`): paired miniature ornaments perched on the outer top-left
 *   and top-right rounded corners, harmoniously bridged by low-profile top-edge accents.
 * - Interior stays 100% clean, solid, and distraction-free with zero inner badges or textures.
 */
export const ComposerFestivalSurface = memo(function ComposerFestivalSurface({
  festivalTheme,
  compact = false,
}: ComposerFestivalSurfaceProps) {
  if (festivalTheme === 'none') return null;

  const anchors = FESTIVAL_CHARM_ANCHORS[festivalTheme].composer;

  return (
    <>
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 z-0 overflow-hidden rounded-[inherit]"
      >
        <span
          data-composer-rim={festivalTheme}
          className="buddy-composer-rim-line absolute top-0 right-[28px] left-[28px] h-px"
        />
        <span
          data-composer-bottom-rim={festivalTheme}
          className="buddy-composer-bottom-rim absolute right-[32px] bottom-0 left-[32px] h-px"
        />
      </div>

      {!compact ? (
        <div
          key={festivalTheme}
          aria-hidden="true"
          className="buddy-composer-charms-layer pointer-events-none absolute inset-0 z-20 overflow-visible"
        >
          {/* Organic, asymmetrically spaced top-edge ornaments with breathing room from both corners */}
          <span
            data-composer-edge-left={festivalTheme}
            className="buddy-composer-edge-accent buddy-composer-edge-left absolute -top-[15px] left-[clamp(62px,15%,118px)] block h-[24px] w-[100px]"
          >
            <FestivalEdgeAccent festivalTheme={festivalTheme} slot="left-trail" />
          </span>
          <span
            data-composer-edge-center={festivalTheme}
            className="buddy-composer-edge-accent buddy-composer-edge-center absolute -top-[17px] left-[52%] block h-[24px] w-[116px]"
          >
            <FestivalEdgeAccent festivalTheme={festivalTheme} slot="center" />
          </span>
          <span
            data-composer-edge-right={festivalTheme}
            className="buddy-composer-edge-accent buddy-composer-edge-right absolute -top-[14px] right-[clamp(60px,12%,96px)] block h-[24px] w-[92px]"
          >
            <FestivalEdgeAccent festivalTheme={festivalTheme} slot="right-trail" />
          </span>

          {/* Hero outer top-left & top-right corner charms */}
          <span
            data-composer-charm-left={festivalTheme}
            className={`buddy-composer-charm buddy-composer-charm-left absolute block ${anchors.left}`}
          >
            <FestivalCornerCharm festivalTheme={festivalTheme} side="left" size="composer" />
          </span>
          <span
            data-composer-charm-right={festivalTheme}
            className={`buddy-composer-charm buddy-composer-charm-right absolute block ${anchors.right}`}
          >
            <FestivalCornerCharm festivalTheme={festivalTheme} side="right" size="composer" />
          </span>
        </div>
      ) : null}
    </>
  );
});
