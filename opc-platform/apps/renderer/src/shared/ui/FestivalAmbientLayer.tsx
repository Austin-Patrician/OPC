import { memo } from 'react';
import type { FestivalThemeId } from '@opc/shared/themePresets';

interface FestivalAmbientLayerProps {
  festivalTheme: FestivalThemeId;
}

/**
 * Whisper-quiet pure-CSS seasonal atmosphere mounted strictly behind `.buddy-chat`.
 * Uses static layered radial washes (0 canvas particles, 0 animation loops) and
 * yields automatically when the user configures a custom wallpaper.
 */
export const FestivalAmbientLayer = memo(function FestivalAmbientLayer({
  festivalTheme,
}: FestivalAmbientLayerProps) {
  if (festivalTheme === 'none') return null;

  return (
    <div
      aria-hidden="true"
      data-festival-ambient={festivalTheme}
      className="festival-chat-ambient pointer-events-none absolute inset-0 z-0 overflow-hidden"
    />
  );
});
