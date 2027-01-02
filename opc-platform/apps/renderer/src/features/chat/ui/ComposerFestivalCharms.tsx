import { memo, useId } from 'react';
import type { FestivalThemeId } from '@opc/shared/themePresets';

export type ActiveFestivalThemeId = Exclude<FestivalThemeId, 'none'>;
export type CornerCharmSide = 'left' | 'right';
export type CornerCharmSize = 'composer' | 'preview';

export interface FestivalCornerCharmProps {
  festivalTheme: ActiveFestivalThemeId;
  side: CornerCharmSide;
  size?: CornerCharmSize;
  className?: string;
}

/**
 * Per-theme outer-corner anchor positioning so each charm sits naturally on the
 * composer card's 20px top-left / top-right corner curve (or the Settings
 * preview card's scaled 8px corner curve) without obscuring interior content.
 */
export const FESTIVAL_CHARM_ANCHORS: Record<
  ActiveFestivalThemeId,
  {
    composer: { left: string; right: string };
    preview: { left: string; right: string };
  }
> = {
  christmas: {
    composer: {
      left: '-top-[22px] -left-[9px] size-[44px]',
      right: '-top-[20px] -right-[12px] size-[46px]',
    },
    preview: {
      left: '-top-[12px] -left-[5px] size-[24px]',
      right: '-top-[11px] -right-[7px] size-[25px]',
    },
  },
  'new-year': {
    composer: {
      left: '-top-[21px] -left-[10px] size-[42px]',
      right: '-top-[21px] -right-[10px] size-[42px]',
    },
    preview: {
      left: '-top-[12px] -left-[6px] size-[23px]',
      right: '-top-[12px] -right-[6px] size-[23px]',
    },
  },
  'spring-festival': {
    composer: {
      left: '-top-[18px] -left-[10px] size-[44px]',
      right: '-top-[20px] -right-[10px] size-[44px]',
    },
    preview: {
      left: '-top-[10px] -left-[6px] size-[24px]',
      right: '-top-[11px] -right-[6px] size-[24px]',
    },
  },
  'spring-equinox': {
    composer: {
      left: '-top-[20px] -left-[10px] size-[44px]',
      right: '-top-[20px] -right-[10px] size-[44px]',
    },
    preview: {
      left: '-top-[11px] -left-[6px] size-[24px]',
      right: '-top-[11px] -right-[6px] size-[24px]',
    },
  },
  'dragon-boat': {
    composer: {
      left: '-top-[21px] -left-[10px] size-[42px]',
      right: '-top-[21px] -right-[10px] size-[44px]',
    },
    preview: {
      left: '-top-[12px] -left-[6px] size-[23px]',
      right: '-top-[12px] -right-[6px] size-[24px]',
    },
  },
  'summer-solstice': {
    composer: {
      left: '-top-[21px] -left-[10px] size-[44px]',
      right: '-top-[19px] -right-[10px] size-[44px]',
    },
    preview: {
      left: '-top-[12px] -left-[6px] size-[24px]',
      right: '-top-[11px] -right-[6px] size-[24px]',
    },
  },
  'mid-autumn': {
    composer: {
      left: '-top-[21px] -left-[10px] size-[44px]',
      right: '-top-[21px] -right-[10px] size-[44px]',
    },
    preview: {
      left: '-top-[12px] -left-[6px] size-[24px]',
      right: '-top-[12px] -right-[6px] size-[24px]',
    },
  },
  'autumn-equinox': {
    composer: {
      left: '-top-[20px] -left-[10px] size-[44px]',
      right: '-top-[20px] -right-[10px] size-[44px]',
    },
    preview: {
      left: '-top-[11px] -left-[6px] size-[24px]',
      right: '-top-[11px] -right-[6px] size-[24px]',
    },
  },
  'winter-solstice': {
    composer: {
      left: '-top-[20px] -left-[10px] size-[44px]',
      right: '-top-[21px] -right-[10px] size-[44px]',
    },
    preview: {
      left: '-top-[11px] -left-[6px] size-[24px]',
      right: '-top-[12px] -right-[6px] size-[24px]',
    },
  },
  'world-cup': {
    composer: {
      left: '-top-[20px] -left-[10px] size-[42px]',
      right: '-top-[22px] -right-[10px] size-[44px]',
    },
    preview: {
      left: '-top-[11px] -left-[6px] size-[23px]',
      right: '-top-[12px] -right-[6px] size-[24px]',
    },
  },
};

/**
 * Hand-crafted miniature vector ornaments designed to perch on the outer
 * top-left and top-right rounded corners of the chat Composer card.
 * Every SVG uses a React `useId()` prefix so concurrent instances (chat +
 * Settings preview cards) never collide on `<defs>` gradient IDs.
 */
export const FestivalCornerCharm = memo(function FestivalCornerCharm({
  festivalTheme,
  side,
  size = 'composer',
  className = '',
}: FestivalCornerCharmProps) {
  const uid = useId().replace(/:/g, '');
  const id = (suffix: string) => `${uid}-${festivalTheme}-${side}-${suffix}`;

  return (
    <svg
      aria-hidden="true"
      focusable="false"
      viewBox="0 0 48 48"
      fill="none"
      data-charm-size={size}
      className={`size-full overflow-visible ${className}`.trim()}
    >
      {renderCharmArtwork(festivalTheme, side, id)}
    </svg>
  );
});

function renderCharmArtwork(
  festivalTheme: ActiveFestivalThemeId,
  side: CornerCharmSide,
  id: (suffix: string) => string,
) {
  switch (festivalTheme) {
    case 'christmas':
      return side === 'left' ? renderChristmasTree(id) : renderSantaHat(id);
    case 'new-year':
      return side === 'left' ? renderNewYearFirework(id) : renderNewYearPopper(id);
    case 'spring-festival':
      return side === 'left' ? renderSpringLantern(id) : renderSpringKnotFirecrackers(id);
    case 'spring-equinox':
      return side === 'left' ? renderSakuraBranch(id) : renderSpringSwallow(id);
    case 'dragon-boat':
      return side === 'left' ? renderDragonBoatZongzi(id) : renderBambooBundle(id);
    case 'summer-solstice':
      return side === 'left' ? renderLotusBlossom(id) : renderLotusLeafDew(id);
    case 'mid-autumn':
      return side === 'left' ? renderMidAutumnMoon(id) : renderJadeRabbit(id);
    case 'autumn-equinox':
      return side === 'left' ? renderAutumnMaple(id) : renderGoldenGinkgo(id);
    case 'winter-solstice':
      return side === 'left' ? renderWinterPlumBranch(id) : renderFrostSnowflake(id);
    case 'world-cup':
      return side === 'left' ? renderWorldCupBall(id) : renderWorldCupTrophy(id);
  }
}

/* ── 1. Christmas: Left Mini Christmas Tree + Right Plush Santa Hat ────────── */

function renderChristmasTree(id: (s: string) => string) {
  const pine = id('pine');
  const pineDeep = id('pine-deep');
  const star = id('star');
  const trunk = id('trunk');

  return (
    <>
      <defs>
        <linearGradient id={pine} x1="12" y1="8" x2="36" y2="38" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#4ade80" />
          <stop offset="52%" stopColor="#16a34a" />
          <stop offset="100%" stopColor="#14532d" />
        </linearGradient>
        <linearGradient id={pineDeep} x1="14" y1="16" x2="34" y2="40" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#22c55e" />
          <stop offset="100%" stopColor="#15803d" />
        </linearGradient>
        <linearGradient id={star} x1="20" y1="3" x2="28" y2="13" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#fef08a" />
          <stop offset="55%" stopColor="#facc15" />
          <stop offset="100%" stopColor="#d97706" />
        </linearGradient>
        <linearGradient id={trunk} x1="21" y1="35" x2="27" y2="42" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#a16207" />
          <stop offset="100%" stopColor="#713f12" />
        </linearGradient>
      </defs>
      <g transform="rotate(-5 24 34)">
        {/* Subtle evergreen sprig hugging the top-left corner curve */}
        <path
          d="M11 39c3.5-4.2 8.2-6 14.5-6.2 4.6-.1 8.8 1.1 12.2 3.2-4.4 1.3-9.2 1.2-14.2.5-4.5-.6-8.6.2-12.5 2.5Z"
          fill="#15803d"
          opacity="0.9"
        />
        {/* Wooden trunk seated on the corner shoulder */}
        <rect x="21.4" y="34.5" width="5.2" height="5.6" rx="1.6" fill={`url(#${trunk})`} />

        {/* Bottom tier */}
        <path
          d="M24 22.5 10.6 35.6c-.8.8-.2 2.1.9 2.1h25c1.1 0 1.7-1.3.9-2.1L24 22.5Z"
          fill={`url(#${pine})`}
          stroke="#14532d"
          strokeOpacity="0.28"
          strokeWidth="0.7"
        />
        {/* Middle tier */}
        <path
          d="M24 15.2 13.2 28.4c-.7.8-.1 2 1 2h19.6c1.1 0 1.7-1.2 1-2L24 15.2Z"
          fill={`url(#${pineDeep})`}
          stroke="#14532d"
          strokeOpacity="0.24"
          strokeWidth="0.7"
        />
        {/* Top tier */}
        <path
          d="M24 9.5 16.3 20.6c-.6.8 0 1.9 1 1.9h13.4c1 0 1.6-1.1 1-1.9L24 9.5Z"
          fill={`url(#${pine})`}
          stroke="#14532d"
          strokeOpacity="0.22"
          strokeWidth="0.7"
        />

        {/* Delicate snow frosting along tier tips */}
        <path
          d="M17.4 20.8c1.6 1 3.2 1 4.5.1 1.3.9 2.9.9 4.2 0 1.3.9 2.9.9 4.5-.1"
          stroke="#f8fafc"
          strokeOpacity="0.88"
          strokeWidth="1.35"
          strokeLinecap="round"
        />
        <path
          d="M14.6 28.8c1.9 1.1 3.8 1.1 5.4.1 1.5 1 3.2 1 4.8.1 1.6 1 3.4 1 5.3.1 1.4.8 2.8.8 4.1-.2"
          stroke="#f8fafc"
          strokeOpacity="0.82"
          strokeWidth="1.35"
          strokeLinecap="round"
        />

        {/* Golden garland drape */}
        <path
          d="M17.2 25.3c3.9 2.2 9.4 2.1 13.7-.3M14.2 32.8c5.2 2.5 12.6 2.4 18.2-.4"
          stroke="#fde047"
          strokeOpacity="0.78"
          strokeWidth="1.05"
          strokeLinecap="round"
        />

        {/* Miniature baubles */}
        <circle cx="19.3" cy="26.8" r="2.1" fill="#ef4444" stroke="#991b1b" strokeOpacity="0.35" strokeWidth="0.5" />
        <circle cx="18.7" cy="26.2" r="0.6" fill="#fecaca" />
        <circle cx="28.8" cy="27.4" r="1.85" fill="#facc15" stroke="#b45309" strokeOpacity="0.35" strokeWidth="0.5" />
        <circle cx="28.3" cy="26.9" r="0.55" fill="#fef9c3" />
        <circle cx="23.8" cy="33.6" r="2.05" fill="#ef4444" stroke="#991b1b" strokeOpacity="0.35" strokeWidth="0.5" />
        <circle cx="23.2" cy="33" r="0.6" fill="#fecaca" />
        <circle cx="31.5" cy="34.2" r="1.65" fill="#38bdf8" stroke="#0369a1" strokeOpacity="0.35" strokeWidth="0.5" />
        <circle cx="31.1" cy="33.7" r="0.5" fill="#e0f2fe" />
        <circle cx="16.2" cy="34.1" r="1.6" fill="#fbbf24" />

        {/* Glowing golden star topper */}
        <path
          d="M24 3.4 25.55 6.85 29.3 7.25 26.45 9.75 27.25 13.4 24 11.45 20.75 13.4 21.55 9.75 18.7 7.25 22.45 6.85 Z"
          fill={`url(#${star})`}
          stroke="#b45309"
          strokeOpacity="0.38"
          strokeWidth="0.6"
          strokeLinejoin="round"
        />
        <circle cx="24" cy="8.4" r="1.15" fill="#fefce8" opacity="0.9" />
      </g>
    </>
  );
}

function renderSantaHat(id: (s: string) => string) {
  const velvet = id('velvet');
  const velvetShade = id('velvet-shade');
  const fur = id('fur');
  const pom = id('pom');

  return (
    <>
      <defs>
        <linearGradient id={velvet} x1="12" y1="8" x2="40" y2="30" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#f87171" />
          <stop offset="32%" stopColor="#dc2626" />
          <stop offset="100%" stopColor="#991b1b" />
        </linearGradient>
        <linearGradient id={velvetShade} x1="27" y1="12" x2="42" y2="25" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#991b1b" stopOpacity="0.55" />
          <stop offset="100%" stopColor="#7f1d1d" stopOpacity="0" />
        </linearGradient>
        <linearGradient id={fur} x1="10" y1="22" x2="38" y2="38" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#ffffff" />
          <stop offset="68%" stopColor="#f8fafc" />
          <stop offset="100%" stopColor="#e2e8f0" />
        </linearGradient>
        <radialGradient id={pom} cx="40%" cy="35%" r="65%">
          <stop offset="0%" stopColor="#ffffff" />
          <stop offset="72%" stopColor="#f1f5f9" />
          <stop offset="100%" stopColor="#cbd5e1" />
        </radialGradient>
      </defs>

      {/* Main plush crimson hat body draped over the top-right 20px corner */}
      <path
        d="M12.5 23.6C14.8 13.8 22.8 7.5 31.2 9.2c5.4 1.1 9.4 5.5 11.4 11.4.4 1.2-.5 2.4-1.8 2.4-2.7 0-5-.9-6.6-2.4-.7 3.8-1.4 7.7-2.6 10.8-6.4-4.2-12.5-6.8-19.1-7.8Z"
        fill={`url(#${velvet})`}
        stroke="#7f1d1d"
        strokeOpacity="0.28"
        strokeWidth="0.7"
        strokeLinejoin="round"
      />
      {/* Crease shading where the hat folds down toward the pom-pom */}
      <path
        d="M34.2 20.6c-1.8-2.8-4.7-4.7-8.4-5.4 4.1-.4 7.7 1.3 10.5 4.4l-2.1 1Z"
        fill={`url(#${velvetShade})`}
      />
      {/* Soft velvet specular highlight */}
      <path
        d="M17.2 18.8c2.3-4.6 6.8-7.4 11.8-7.1"
        stroke="#fecaca"
        strokeOpacity="0.62"
        strokeWidth="1.6"
        strokeLinecap="round"
      />

      {/* Fluffy curved white fur brim hugging the top-right rounded corner arc */}
      <path
        d="M9.6 24.4c.5-2.6 3.2-3.9 5.9-3.2 1.8-.9 4.3-.4 5.7 1 2.1-.6 4.7.3 5.9 2.2 2.2-.2 4.6 1.1 5.4 3.2 2.1.3 3.9 2 4 4.2.1 2.3-1.8 4.2-4.1 4-1.6-.1-2.8-.9-3.6-2-2.4-.2-4.5-1.3-6.1-2.8-2.5-.5-4.7-1.5-6.6-2.8-2.2.1-4.5-.6-5.7-1.7-.9-.8-1-1.3-.8-2.1Z"
        fill={`url(#${fur})`}
        stroke="#94a3b8"
        strokeOpacity="0.46"
        strokeWidth="0.85"
        strokeLinejoin="round"
      />
      {/* Tiny subtle fur dimple line for tactile fluffiness */}
      <path
        d="M15.6 24.6c3.8 1.1 7.6 2.7 11.1 4.9"
        stroke="#cbd5e1"
        strokeOpacity="0.6"
        strokeWidth="0.85"
        strokeLinecap="round"
      />

      {/* Dangling snow-white pom-pom outside the outer right edge */}
      <circle
        cx="41.8"
        cy="23.4"
        r="4.7"
        fill={`url(#${pom})`}
        stroke="#94a3b8"
        strokeOpacity="0.46"
        strokeWidth="0.85"
      />
      <circle cx="40.3" cy="21.8" r="1.4" fill="#ffffff" opacity="0.92" />
    </>
  );
}

/* ── 2. New Year: Left Golden Firework Starburst + Right Party Popper ──────── */

function renderNewYearFirework(id: (s: string) => string) {
  const gold = id('gold');
  const spark = id('spark');

  return (
    <>
      <defs>
        <linearGradient id={gold} x1="8" y1="6" x2="36" y2="34" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#fef08a" />
          <stop offset="50%" stopColor="#f59e0b" />
          <stop offset="100%" stopColor="#b45309" />
        </linearGradient>
        <linearGradient id={spark} x1="26" y1="4" x2="40" y2="18" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#93c5fd" />
          <stop offset="100%" stopColor="#2563eb" />
        </linearGradient>
      </defs>

      {/* Radiant outer burst lines */}
      <g stroke={`url(#${gold})`} strokeWidth="1.75" strokeLinecap="round">
        <path d="M21 5.5v6.2M21 26.3v5.4M7.8 19h6M28.2 19h5.6" />
        <path d="M11.7 9.7l4.3 4.3M26 24l3.8 3.8M30.3 9.7 26 14M16 24l-4.2 4.2" />
      </g>

      {/* Crisp center 4-point golden star */}
      <path
        d="M21 11.2 23.1 16.9 28.8 19 23.1 21.1 21 26.8 18.9 21.1 13.2 19 18.9 16.9 Z"
        fill={`url(#${gold})`}
        stroke="#92400e"
        strokeOpacity="0.28"
        strokeWidth="0.6"
        strokeLinejoin="round"
      />
      <circle cx="21" cy="19" r="2.1" fill="#fefce8" />

      {/* Secondary cobalt-blue & champagne sparkle */}
      <path
        d="M35.5 6.8 36.7 10.3 40.2 11.5 36.7 12.7 35.5 16.2 34.3 12.7 30.8 11.5 34.3 10.3 Z"
        fill={`url(#${spark})`}
      />
      {/* Floating champagne confetti dots */}
      <circle cx="11.5" cy="32.5" r="1.8" fill="#fbbf24" />
      <circle cx="33.8" cy="24.4" r="1.5" fill="#60a5fa" />
      <circle cx="27.2" cy="7.5" r="1.25" fill="#fde047" />
      <circle cx="13.5" cy="15.2" r="1.1" fill="#93c5fd" />
    </>
  );
}

function renderNewYearPopper(id: (s: string) => string) {
  const cone = id('cone');
  const gold = id('gold');

  return (
    <>
      <defs>
        <linearGradient id={cone} x1="18" y1="36" x2="36" y2="18" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#1d4ed8" />
          <stop offset="55%" stopColor="#3b82f6" />
          <stop offset="100%" stopColor="#60a5fa" />
        </linearGradient>
        <linearGradient id={gold} x1="18" y1="16" x2="40" y2="34" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#fef08a" />
          <stop offset="55%" stopColor="#f59e0b" />
          <stop offset="100%" stopColor="#d97706" />
        </linearGradient>
      </defs>

      {/* Festive streamers & stars bursting upward-left from the popper */}
      <path
        d="M22.5 19.2c-2.6-3.8-5.4-5.2-9.6-4.8"
        stroke="#f59e0b"
        strokeWidth="2"
        strokeLinecap="round"
      />
      <path
        d="M27.2 15.6c-.4-4 1.3-6.7 4.4-8.6"
        stroke="#fb7185"
        strokeWidth="1.9"
        strokeLinecap="round"
      />
      <path
        d="M31.6 18.8c3.2-2.2 6.4-2.2 9.2-.4"
        stroke="#38bdf8"
        strokeWidth="1.8"
        strokeLinecap="round"
      />

      {/* Party popper cone nestled diagonally on top-right corner */}
      <path
        d="M38.5 34.8 22.8 25.4c-.9-.5-1.1-1.7-.3-2.5l6.8-6.8c.8-.8 2-.6 2.5.3l9.4 15.7c.9 1.6-.9 3.6-2.7 2.7Z"
        fill={`url(#${cone})`}
        stroke="#1e3a8a"
        strokeOpacity="0.32"
        strokeWidth="0.75"
        strokeLinejoin="round"
      />
      {/* Metallic gold stripes across the cone */}
      <path
        d="M26.5 27.6 32.8 21.3M31.2 30.4 35.8 25.8"
        stroke={`url(#${gold})`}
        strokeWidth="2.2"
        strokeLinecap="round"
      />
      {/* Rim highlight */}
      <path
        d="M23.5 23.6 30 17.1"
        stroke="#fef08a"
        strokeWidth="1.6"
        strokeLinecap="round"
      />

      {/* Sparkle star + confetti */}
      <path
        d="M20.2 7.2 21.3 10.4 24.5 11.5 21.3 12.6 20.2 15.8 19.1 12.6 15.9 11.5 19.1 10.4 Z"
        fill={`url(#${gold})`}
      />
      <circle cx="37.2" cy="11.2" r="1.7" fill="#facc15" />
      <circle cx="13.8" cy="20.4" r="1.45" fill="#fb7185" />
    </>
  );
}

/* ── 3. Spring Festival: Left Palace Lantern + Right Auspicious Knot ───────── */

function renderSpringLantern(id: (s: string) => string) {
  const body = id('body');
  const gold = id('gold');
  const glow = id('glow');

  return (
    <>
      <defs>
        <radialGradient id={body} cx="42%" cy="38%" r="65%">
          <stop offset="0%" stopColor="#f87171" />
          <stop offset="48%" stopColor="#dc2626" />
          <stop offset="100%" stopColor="#991b1b" />
        </radialGradient>
        <linearGradient id={gold} x1="16" y1="8" x2="30" y2="42" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#fef08a" />
          <stop offset="55%" stopColor="#eab308" />
          <stop offset="100%" stopColor="#b45309" />
        </linearGradient>
        <radialGradient id={glow} cx="50%" cy="50%" r="50%">
          <stop offset="0%" stopColor="#fef08a" stopOpacity="0.65" />
          <stop offset="100%" stopColor="#ef4444" stopOpacity="0" />
        </radialGradient>
      </defs>

      {/* Curved golden hanger anchored cleanly to the top-left corner shoulder */}
      <path
        d="M34.5 24.5C32 16 26.5 11.2 19.8 11.2c-2 0-3.2 1-3.2 2.4"
        stroke={`url(#${gold})`}
        strokeWidth="1.9"
        strokeLinecap="round"
      />
      <circle cx="34.5" cy="24.5" r="1.8" fill={`url(#${gold})`} />

      {/* Hanging cord + top gold crown */}
      <rect x="13.4" y="13.6" width="6.4" height="2.4" rx="1" fill={`url(#${gold})`} />

      {/* Plump crimson lantern globe */}
      <ellipse
        cx="16.6"
        cy="23.5"
        rx="9.4"
        ry="8.4"
        fill={`url(#${body})`}
        stroke="#7f1d1d"
        strokeOpacity="0.32"
        strokeWidth="0.7"
      />
      <ellipse cx="16.6" cy="23.2" rx="5.2" ry="6.4" fill={`url(#${glow})`} />
      {/* Gold meridian ribs */}
      <ellipse cx="16.6" cy="23.5" rx="4.4" ry="8.1" stroke="#fde047" strokeOpacity="0.58" strokeWidth="0.85" />
      <path d="M16.6 15.6v15.8" stroke="#fde047" strokeOpacity="0.45" strokeWidth="0.75" />

      {/* Bottom gold base + silk tassel */}
      <rect x="13.6" y="31.2" width="6" height="2.3" rx="0.9" fill={`url(#${gold})`} />
      <circle cx="16.6" cy="35" r="1.45" fill={`url(#${gold})`} />
      <path
        d="M16.6 36.2v6.6M15.1 36.6l-.9 5.6M18.1 36.6l.9 5.6"
        stroke="#dc2626"
        strokeWidth="1.35"
        strokeLinecap="round"
      />
      <path d="M16.6 36.2v5.4" stroke="#facc15" strokeOpacity="0.8" strokeWidth="0.75" strokeLinecap="round" />
    </>
  );
}

function renderSpringKnotFirecrackers(id: (s: string) => string) {
  const red = id('red');
  const gold = id('gold');

  return (
    <>
      <defs>
        <linearGradient id={red} x1="16" y1="8" x2="38" y2="38" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#ef4444" />
          <stop offset="100%" stopColor="#b91c1c" />
        </linearGradient>
        <linearGradient id={gold} x1="18" y1="10" x2="38" y2="36" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#fef08a" />
          <stop offset="55%" stopColor="#eab308" />
          <stop offset="100%" stopColor="#b45309" />
        </linearGradient>
      </defs>

      {/* Festive auspicious diamond knot perched at top-right corner */}
      <g transform="translate(26 17) rotate(14)">
        {/* Outer decorative loops */}
        <circle cx="0" cy="-8.2" r="2.2" stroke={`url(#${red})`} strokeWidth="1.7" />
        <circle cx="-8.2" cy="0" r="2.2" stroke={`url(#${red})`} strokeWidth="1.7" />
        <circle cx="8.2" cy="0" r="2.2" stroke={`url(#${red})`} strokeWidth="1.7" />
        {/* Woven crimson diamond body */}
        <rect
          x="-6.2"
          y="-6.2"
          width="12.4"
          height="12.4"
          rx="2.6"
          transform="rotate(45)"
          fill={`url(#${red})`}
          stroke={`url(#${gold})`}
          strokeWidth="1.2"
        />
        {/* Inner golden lattice */}
        <path
          d="M-3.5 0 0 -3.5 3.5 0 0 3.5 Z"
          stroke="#fef08a"
          strokeWidth="1.15"
          strokeLinejoin="round"
        />
      </g>

      {/* Twin mini firecrackers dangling along outer right edge */}
      <g transform="translate(34.5 29.5) rotate(-18)">
        <rect x="-2.4" y="-5" width="4.8" height="10" rx="1.4" fill={`url(#${red})`} stroke="#7f1d1d" strokeOpacity="0.3" strokeWidth="0.6" />
        <path d="M-2.4-2.2h4.8M-2.4 2.2h4.8" stroke={`url(#${gold})`} strokeWidth="1.35" />
      </g>
      <g transform="translate(39.4 33.5) rotate(16)">
        <rect x="-2.2" y="-4.6" width="4.4" height="9.2" rx="1.3" fill={`url(#${red})`} stroke="#7f1d1d" strokeOpacity="0.3" strokeWidth="0.6" />
        <path d="M-2.2-2h4.4M-2.2 2h4.4" stroke={`url(#${gold})`} strokeWidth="1.25" />
      </g>
      {/* Golden festive sparkles */}
      <path d="M16 11.2 16.8 13.4 19 14.2 16.8 15 16 17.2 15.2 15 13 14.2 15.2 13.4 Z" fill={`url(#${gold})`} />
      <circle cx="40.5" cy="21" r="1.4" fill="#fde047" />
    </>
  );
}

/* ── 4. Spring Equinox: Left Sakura Branch + Right Spring Swallow ─────────── */

function renderSakuraBranch(id: (s: string) => string) {
  const petal = id('petal');
  const leaf = id('leaf');

  return (
    <>
      <defs>
        <linearGradient id={petal} x1="12" y1="10" x2="32" y2="30" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#fdf2f8" />
          <stop offset="55%" stopColor="#f9a8d4" />
          <stop offset="100%" stopColor="#ec4899" />
        </linearGradient>
        <linearGradient id={leaf} x1="20" y1="18" x2="38" y2="30" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#bef264" />
          <stop offset="100%" stopColor="#4d7c0f" />
        </linearGradient>
      </defs>

      {/* Delicate spring twig hugging the top-left corner */}
      <path
        d="M9.5 36.5c4.5-6.4 11.2-11.2 25.5-13.2"
        stroke="#78513c"
        strokeWidth="2.1"
        strokeLinecap="round"
      />
      <path
        d="M20.5 27.2c1.2-4.6 4.8-8.2 10.6-10.2"
        stroke="#78513c"
        strokeWidth="1.45"
        strokeLinecap="round"
      />

      {/* Fresh lime sprout leaves */}
      <path
        d="M29.4 23.6c3.8-3.6 7.8-4.2 10.5-1.9-2.7 3.1-6.5 4.2-10.5 1.9Z"
        fill={`url(#${leaf})`}
      />
      <path
        d="M15.8 29.5c-4.2-2.6-6.2-5.6-5.2-9 3.6 1.6 5.8 4.7 5.2 9Z"
        fill={`url(#${leaf})`}
      />

      {/* Hero 5-petal notched cherry blossom */}
      <g transform="translate(21.5 19.5)">
        {[0, 72, 144, 216, 288].map((deg) => (
          <path
            key={deg}
            transform={`rotate(${deg})`}
            d="M0 0C-3.4-2.8-4.2-7.8-1.4-10.3L0-8.6l1.4-1.7C4.2-7.8 3.4-2.8 0 0Z"
            fill={`url(#${petal})`}
            stroke="#db2777"
            strokeOpacity="0.24"
            strokeWidth="0.55"
          />
        ))}
        <circle cx="0" cy="0" r="2.3" fill="#fef08a" stroke="#f59e0b" strokeOpacity="0.55" strokeWidth="0.6" />
        <circle cx="0.6" cy="-0.5" r="0.7" fill="#ffffff" />
      </g>

      {/* Plump secondary blossom bud */}
      <g transform="translate(32.8 15.8) rotate(24)">
        <ellipse cx="0" cy="0" rx="3.4" ry="4.4" fill={`url(#${petal})`} stroke="#db2777" strokeOpacity="0.24" strokeWidth="0.5" />
        <path d="M-2.2 3.4C-1 1.6 1 1.6 2.2 3.4" stroke="#65a30d" strokeWidth="1.2" strokeLinecap="round" />
      </g>
    </>
  );
}

function renderSpringSwallow(id: (s: string) => string) {
  const wing = id('wing');
  const petal = id('petal');

  return (
    <>
      <defs>
        <linearGradient id={wing} x1="12" y1="8" x2="40" y2="32" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#64748b" />
          <stop offset="52%" stopColor="#334155" />
          <stop offset="100%" stopColor="#1e293b" />
        </linearGradient>
        <linearGradient id={petal} x1="16" y1="22" x2="38" y2="38" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#fce7f3" />
          <stop offset="100%" stopColor="#f472b6" />
        </linearGradient>
      </defs>

      {/* Drifting notched cherry petals around the outer right corner */}
      <path
        d="M36.8 31.2c3.2-1.8 6.4-.8 7.1 1.6l-1.5.5 1.1 1.2c-2.2 2-5.4 1.6-6.7-3.3Z"
        fill={`url(#${petal})`}
        stroke="#db2777"
        strokeOpacity="0.25"
        strokeWidth="0.5"
      />
      <path
        d="M14.2 22.8c1.6-2.4 4.3-2.9 5.9-1.5-1.1 2.2-3.3 3.2-5.9 1.5Z"
        fill={`url(#${petal})`}
      />
      {/* Slender green willow leaf accent */}
      <path
        d="M27.8 29.4c4.4-1.8 7.9.2 9.4 4.2-4.2.9-7.8-.6-9.4-4.2Z"
        fill="#84cc16"
        opacity="0.88"
      />

      {/* Graceful banking spring swallow */}
      <g transform="translate(27 17.5) rotate(8)">
        {/* Back wing */}
        <path
          d="M-2.2-2.2C-6.2-8.2-11.2-10.2-14.6-8.4c2.8 3.6 6.2 6.6 10.6 8.2Z"
          fill="#475569"
        />
        {/* Streamlined swallow body & forked tail */}
        <path
          d="M-7.5-1.5c4.5-2.6 10-2.6 14.2-.2 1.8 1 2.8 2.2 3.8 2.8-2.4.7-4.5.6-6.4.1-2.8 2.5-6.6 3.5-10.4 3.1-3.2 2.2-6.4 3.6-9.8 4 2.4-2.1 4.2-4 5.2-5.8-2.8.2-5.4-.2-7.8-1.4 3.8-.5 7.4-1.3 11.2-2.6Z"
          fill={`url(#${wing})`}
          stroke="#e2e8f0"
          strokeOpacity="0.48"
          strokeWidth="0.65"
          strokeLinejoin="round"
        />
        {/* Warm cream belly */}
        <path
          d="M-4.6 1.2c3.2 1.6 6.8 1.4 9.5-.4-2.7 2.8-6.4 3.5-9.5.4Z"
          fill="#fefce8"
        />
        {/* Sweeping front wing */}
        <path
          d="M-1.5-1.2C2.2-7.6 8.4-10.5 13.8-9.2c-2.6 4.8-6.6 8.2-12 9.4Z"
          fill={`url(#${wing})`}
          stroke="#e2e8f0"
          strokeOpacity="0.45"
          strokeWidth="0.65"
          strokeLinejoin="round"
        />
        {/* Bright eye & warm throat dot */}
        <circle cx="5.2" cy="-0.6" r="0.8" fill="#ffffff" />
      </g>
    </>
  );
}

/* ── 5. Dragon Boat: Left Reed Zongzi + Right Bamboo & 5-Color Cord ────────── */

function renderDragonBoatZongzi(id: (s: string) => string) {
  const leafFront = id('leaf-front');
  const leafSide = id('leaf-side');
  const leafTop = id('leaf-top');

  return (
    <>
      <defs>
        <linearGradient id={leafFront} x1="12" y1="12" x2="34" y2="38" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#4ade80" />
          <stop offset="55%" stopColor="#16a34a" />
          <stop offset="100%" stopColor="#14532d" />
        </linearGradient>
        <linearGradient id={leafSide} x1="22" y1="12" x2="40" y2="36" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#22c55e" />
          <stop offset="100%" stopColor="#166534" />
        </linearGradient>
        <linearGradient id={leafTop} x1="14" y1="8" x2="28" y2="28" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#86efac" />
          <stop offset="100%" stopColor="#15803d" />
        </linearGradient>
      </defs>

      <g transform="rotate(-7 24 28)">
        {/* Back reed leaf tail peeking right */}
        <path
          d="M27.2 28.5c4.6-2.4 9.5-2.1 12.6.8-4.1 2.2-8.5 2.4-12.6-.8Z"
          fill="#15803d"
        />
        {/* Main sculpted 3D pyramidal Zongzi */}
        <path
          d="M23.5 9.2c1.4 0 2.6.8 3.3 2l10 17.6c1.1 2-.2 4.5-2.5 4.8l-10.8 1.5-10.6-1.4c-2.3-.3-3.6-2.8-2.5-4.8l9.8-17.7c.7-1.2 1.9-2 3.3-2Z"
          fill={`url(#${leafFront})`}
          stroke="#14532d"
          strokeOpacity="0.34"
          strokeWidth="0.75"
          strokeLinejoin="round"
        />
        {/* Overlapping folded side leaf facet */}
        <path
          d="M24 9.4c1 .2 2 .9 2.6 2l9.8 17.4c1 1.8-.1 4.1-2.1 4.5l-10.3 1.4V9.4Z"
          fill={`url(#${leafSide})`}
        />
        {/* Crisp light-catching upper fold edge */}
        <path
          d="M23.6 9.6c-1.1.3-2 1-2.6 2.1l-6.4 11.7c3.6 1.4 7.6 1.4 11.5-.3l-2.5-13.5Z"
          fill={`url(#${leafTop})`}
          opacity="0.65"
        />
        {/* Delicate reed leaf veins */}
        <path
          d="M16.5 29.8 23.4 16.2M29.6 30.8 25.2 17.8"
          stroke="#bbf7d0"
          strokeOpacity="0.45"
          strokeWidth="0.8"
          strokeLinecap="round"
        />
        {/* Crisscrossing traditional twine & crimson bow accent */}
        <path
          d="M13.5 23.2c6.8 2.4 13.8 2.2 20.6-.4M16.6 17.6c4.8 5.2 8.4 10.6 11.4 16.4"
          stroke="#fef3c7"
          strokeWidth="1.65"
          strokeLinecap="round"
        />
        <path
          d="M13.5 23.2c6.8 2.4 13.8 2.2 20.6-.4"
          stroke="#b45309"
          strokeOpacity="0.42"
          strokeWidth="0.6"
          strokeLinecap="round"
        />
        <circle cx="22.8" cy="24.5" r="2.1" fill="#dc2626" stroke="#fef3c7" strokeWidth="0.8" />
      </g>
    </>
  );
}

function renderBambooBundle(id: (s: string) => string) {
  const leafA = id('leaf-a');
  const leafB = id('leaf-b');

  return (
    <>
      <defs>
        <linearGradient id={leafA} x1="12" y1="8" x2="34" y2="34" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#84cc16" />
          <stop offset="100%" stopColor="#15803d" />
        </linearGradient>
        <linearGradient id={leafB} x1="20" y1="12" x2="44" y2="34" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#4ade80" />
          <stop offset="100%" stopColor="#166534" />
        </linearGradient>
      </defs>

      {/* Three graceful arching bamboo / mugwort leaves */}
      <path
        d="M28.5 29.8C22 25.5 16.5 18.8 12.8 10.4c6.6 3.5 12.4 9.8 15.7 19.4Z"
        fill={`url(#${leafA})`}
        stroke="#14532d"
        strokeOpacity="0.24"
        strokeWidth="0.65"
      />
      <path
        d="M29.4 29.2C27.2 21.4 28.4 13.8 33.4 7.6c2.6 6.8 1.5 14.3-4 21.6Z"
        fill={`url(#${leafB})`}
        stroke="#14532d"
        strokeOpacity="0.24"
        strokeWidth="0.65"
      />
      <path
        d="M29.6 29.8c4.4-5.4 9.4-8.4 15.2-9.2-3.4 5.5-8.5 8.8-15.2 9.2Z"
        fill={`url(#${leafA})`}
        stroke="#14532d"
        strokeOpacity="0.24"
        strokeWidth="0.65"
      />
      {/* Leaf center ribs */}
      <path
        d="M27.6 28.6 15.5 13.6M29.8 27.8 32.8 11.4M30.8 29.2 41.6 22.4"
        stroke="#dcfce7"
        strokeOpacity="0.58"
        strokeWidth="0.8"
        strokeLinecap="round"
      />

      {/* Five-color silk cord knot tying the bundle at the top-right corner */}
      <path d="M25.8 27.2c2.2 2 4.8 3.2 7.5 3.6" stroke="#dc2626" strokeWidth="2.1" strokeLinecap="round" />
      <path d="M26.4 29.2c2.1 1.7 4.4 2.7 6.8 3" stroke="#facc15" strokeWidth="1.5" strokeLinecap="round" />
      <path d="M32.4 31.4c2.4 2.4 3.6 5.2 3.8 8.4" stroke="#dc2626" strokeWidth="1.4" strokeLinecap="round" />
      <path d="M31.6 32.2c1.2 2.6 1.2 5.4.4 8.2" stroke="#0ea5e9" strokeWidth="1.35" strokeLinecap="round" />
      <circle cx="30.2" cy="30.2" r="2.2" fill="#dc2626" stroke="#fef08a" strokeWidth="0.85" />
    </>
  );
}

/* ── 6. Summer Solstice: Left Blooming Lotus + Right Lotus Leaf & Dewdrop ── */

function renderLotusBlossom(id: (s: string) => string) {
  const petalOuter = id('petal-outer');
  const petalInner = id('petal-inner');

  return (
    <>
      <defs>
        <linearGradient id={petalOuter} x1="12" y1="8" x2="34" y2="34" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#ffe4e6" />
          <stop offset="58%" stopColor="#fb7185" />
          <stop offset="100%" stopColor="#e11d48" />
        </linearGradient>
        <linearGradient id={petalInner} x1="18" y1="8" x2="30" y2="30" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#fff1f2" />
          <stop offset="62%" stopColor="#fda4af" />
          <stop offset="100%" stopColor="#f43f5e" />
        </linearGradient>
      </defs>

      <g transform="rotate(-6 24 30)">
        {/* Small curved celadon sepal pad hugging the corner */}
        <path
          d="M11 33.4c4.5-2.6 9.5-3.4 13-3.2 3.8-.2 8.5.8 12.8 3.2-4.6 2-8.8 2.4-12.8 1.6-4.2.8-8.5.4-13-1.6Z"
          fill="#0d9488"
        />
        {/* Outer left & right petals */}
        <path
          d="M24 31.4c-7.5-1.2-13.2-6-13.8-12.4 5.8.6 10.6 4.8 13.8 12.4Z"
          fill={`url(#${petalOuter})`}
          stroke="#be123c"
          strokeOpacity="0.22"
          strokeWidth="0.6"
        />
        <path
          d="M24 31.4c7.5-1.2 13.2-6 13.8-12.4-5.8.6-10.6 4.8-13.8 12.4Z"
          fill={`url(#${petalOuter})`}
          stroke="#be123c"
          strokeOpacity="0.22"
          strokeWidth="0.6"
        />
        {/* Mid left & right petals */}
        <path
          d="M24 31.2c-6.2-3.4-9.2-10-7.2-16.8 5 3 7.6 8.8 7.2 16.8Z"
          fill={`url(#${petalInner})`}
          stroke="#be123c"
          strokeOpacity="0.2"
          strokeWidth="0.6"
        />
        <path
          d="M24 31.2c6.2-3.4 9.2-10 7.2-16.8-5 3-7.6 8.8-7.2 16.8Z"
          fill={`url(#${petalInner})`}
          stroke="#be123c"
          strokeOpacity="0.2"
          strokeWidth="0.6"
        />
        {/* Hero center petal */}
        <path
          d="M24 9.2c4.6 5.4 5.2 13.8 0 22-5.2-8.2-4.6-16.6 0-22Z"
          fill={`url(#${petalInner})`}
          stroke="#be123c"
          strokeOpacity="0.22"
          strokeWidth="0.65"
        />
        {/* Warm golden stamen heart */}
        <ellipse cx="24" cy="27.2" rx="3.2" ry="1.9" fill="#facc15" />
        <circle cx="22.4" cy="26.2" r="0.7" fill="#fef9c3" />
        <circle cx="24" cy="25.8" r="0.75" fill="#fef9c3" />
        <circle cx="25.6" cy="26.2" r="0.7" fill="#fef9c3" />
      </g>
    </>
  );
}

function renderLotusLeafDew(id: (s: string) => string) {
  const pad = id('pad');
  const dew = id('dew');

  return (
    <>
      <defs>
        <radialGradient id={pad} cx="46%" cy="44%" r="62%">
          <stop offset="0%" stopColor="#5eead4" />
          <stop offset="56%" stopColor="#14b8a6" />
          <stop offset="100%" stopColor="#0f766e" />
        </radialGradient>
        <radialGradient id={dew} cx="35%" cy="30%" r="70%">
          <stop offset="0%" stopColor="#ffffff" />
          <stop offset="48%" stopColor="#bae6fd" />
          <stop offset="100%" stopColor="#0284c7" />
        </radialGradient>
      </defs>

      <g transform="rotate(14 28 24)">
        {/* Slender curled stem */}
        <path d="M27.5 29c1 4.6 2.8 8.2 5.2 10.6" stroke="#0f766e" strokeWidth="1.9" strokeLinecap="round" />
        {/* Wavy scalloped lotus leaf pad hugging the top-right corner */}
        <path
          d="M27.5 11.4c4.2-.6 8.4 1.2 10.8 4.4 2.8 3.6 2.8 8.8.1 12.2-2.6 3.3-7.4 4.8-12 4.2-4.8-.6-9.2-3.2-10.8-7.4-1.5-4.1.2-8.8 3.8-11.2 2.2-1.5 5-2 7.1-.8l1-1.4Z"
          fill={`url(#${pad})`}
          stroke="#115e59"
          strokeOpacity="0.32"
          strokeWidth="0.75"
        />
        {/* Radial celadon veins */}
        <g stroke="#ccfbf1" strokeOpacity="0.52" strokeWidth="0.8" strokeLinecap="round">
          <path d="M27.5 22.6 20 16.5M27.5 22.6 29.8 13.4M27.5 22.6 36.8 19M27.5 22.6 35.6 27.6M27.5 22.6 21.2 27.2" />
        </g>
        {/* Translucent sparkling dewdrop */}
        <circle cx="27.2" cy="22.4" r="3.9" fill={`url(#${dew})`} stroke="#0369a1" strokeOpacity="0.35" strokeWidth="0.65" />
        <circle cx="25.9" cy="21" r="1.15" fill="#ffffff" opacity="0.95" />
        <circle cx="33.4" cy="18.2" r="1.5" fill={`url(#${dew})`} />
      </g>
    </>
  );
}

/* ── 7. Mid-Autumn: Left Full Moon & Osmanthus + Right Jade Rabbit ────────── */

function renderMidAutumnMoon(id: (s: string) => string) {
  const moon = id('moon');
  const cloud = id('cloud');

  return (
    <>
      <defs>
        <radialGradient id={moon} cx="38%" cy="35%" r="68%">
          <stop offset="0%" stopColor="#fefce8" />
          <stop offset="56%" stopColor="#fde047" />
          <stop offset="100%" stopColor="#eab308" />
        </radialGradient>
        <linearGradient id={cloud} x1="8" y1="24" x2="38" y2="38" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#818cf8" />
          <stop offset="55%" stopColor="#4f46e5" />
          <stop offset="100%" stopColor="#312e81" />
        </linearGradient>
      </defs>

      {/* Luminous full moon */}
      <circle
        cx="22.8"
        cy="19.5"
        r="12.2"
        fill={`url(#${moon})`}
        stroke="#ca8a04"
        strokeOpacity="0.34"
        strokeWidth="0.75"
      />
      {/* Subtle lunar craters / soft inner glow */}
      <circle cx="19" cy="15.8" r="2.3" fill="#fef9c3" opacity="0.62" />
      <circle cx="27.2" cy="17.8" r="1.7" fill="#eab308" opacity="0.28" />
      <circle cx="24.5" cy="22.5" r="2.4" fill="#eab308" opacity="0.2" />

      {/* Osmanthus sprig & golden dots peeking at upper-right of moon */}
      <path d="M29.4 13.8c3.6-2.4 6.6-2.8 9.2-1.8" stroke="#92400e" strokeOpacity="0.72" strokeWidth="1.2" strokeLinecap="round" />
      <circle cx="34.2" cy="10.8" r="1.4" fill="#fbbf24" />
      <circle cx="36.8" cy="12.6" r="1.25" fill="#f59e0b" />
      <circle cx="32.2" cy="13.4" r="1.15" fill="#fde047" />

      {/* Stylized auspicious indigo cloud hugging the corner base */}
      <path
        d="M9.6 33.4c.5-2.6 2.8-4.2 5.4-3.8 1.5-2.4 4.8-3.4 7.6-2.1 2-1.6 5.2-1.4 6.9.6 2.4-.5 4.8 1.2 4.8 3.6 0 2-1.6 3.4-3.8 3.4H13.4c-2.4 0-4.2-1.3-3.8-1.7Z"
        fill={`url(#${cloud})`}
        stroke="#c7d2fe"
        strokeOpacity="0.45"
        strokeWidth="0.7"
      />
      <path
        d="M14.5 32.2c2.5-.8 5.2-.8 7.8 0"
        stroke="#e0e7ff"
        strokeOpacity="0.55"
        strokeWidth="0.9"
        strokeLinecap="round"
      />
    </>
  );
}

function renderJadeRabbit(id: (s: string) => string) {
  const fur = id('fur');
  const ear = id('ear');

  return (
    <>
      <defs>
        <linearGradient id={fur} x1="14" y1="8" x2="38" y2="36" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#ffffff" />
          <stop offset="68%" stopColor="#fefce8" />
          <stop offset="100%" stopColor="#e2e8f0" />
        </linearGradient>
        <linearGradient id={ear} x1="20" y1="6" x2="30" y2="18" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#fbcfe8" />
          <stop offset="100%" stopColor="#f472b6" />
        </linearGradient>
      </defs>

      {/* Tiny golden star & indigo cloud accent beneath the rabbit */}
      <path d="M13 13.4 13.8 15.6 16 16.4 13.8 17.2 13 19.4 12.2 17.2 10 16.4 12.2 15.6 Z" fill="#facc15" />

      {/* Cream jade rabbit perched on the top-right corner looking left toward the moon */}
      <g transform="rotate(10 27 26)">
        {/* Back ear */}
        <path
          d="M24.2 16.8c-.4-4.8 1-9.2 3.2-10.2 2 .9 2.4 5.2.8 10.2Z"
          fill={`url(#${fur})`}
          stroke="#94a3b8"
          strokeOpacity="0.48"
          strokeWidth="0.8"
        />
        {/* Front ear */}
        <path
          d="M21 17.4c-2.6-4.2-3.4-8.8-1.6-10.6 2.4.2 4.6 4.2 5.4 9.8Z"
          fill={`url(#${fur})`}
          stroke="#94a3b8"
          strokeOpacity="0.48"
          strokeWidth="0.8"
        />
        <path d="M21.2 15.6c-1.4-2.8-1.8-5.6-.9-7 1.2.6 2.2 3.1 2.7 6.2Z" fill={`url(#${ear})`} opacity="0.72" />

        {/* Plump sitting body */}
        <path
          d="M17.4 29.6c-.4-4.5 2.4-8.6 6.8-9.8 5.2-1.4 11.4 1.6 13.2 6.8 1.2 3.5-.6 6.8-4.2 7.2-5.4.6-11.2-.8-15.8-4.2Z"
          fill={`url(#${fur})`}
          stroke="#94a3b8"
          strokeOpacity="0.48"
          strokeWidth="0.85"
          strokeLinejoin="round"
        />
        {/* Fluffy round tail */}
        <circle cx="38.2" cy="29.4" r="3.2" fill={`url(#${fur})`} stroke="#94a3b8" strokeOpacity="0.48" strokeWidth="0.8" />
        {/* Rounded head facing left */}
        <ellipse
          cx="22.4"
          cy="21.4"
          rx="6.2"
          ry="5.3"
          fill={`url(#${fur})`}
          stroke="#94a3b8"
          strokeOpacity="0.48"
          strokeWidth="0.85"
        />
        {/* Gentle dark eye + rosy cheek */}
        <circle cx="19.6" cy="20.6" r="1.05" fill="#1e293b" />
        <circle cx="19.3" cy="20.3" r="0.35" fill="#ffffff" />
        <ellipse cx="21.4" cy="22.6" rx="1.4" ry="0.85" fill="#fda4af" opacity="0.75" />
        {/* Little front paw */}
        <ellipse cx="19.6" cy="28.6" rx="2.6" ry="1.6" fill={`url(#${fur})`} stroke="#94a3b8" strokeOpacity="0.4" strokeWidth="0.7" />
      </g>
    </>
  );
}

/* ── 8. Autumn Equinox: Left Twin Maple Leaves + Right Golden Ginkgo ──────── */

function renderAutumnMaple(id: (s: string) => string) {
  const mapleMain = id('maple-main');
  const mapleSmall = id('maple-small');

  return (
    <>
      <defs>
        <linearGradient id={mapleMain} x1="10" y1="8" x2="34" y2="36" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#fb923c" />
          <stop offset="52%" stopColor="#ea580c" />
          <stop offset="100%" stopColor="#991b1b" />
        </linearGradient>
        <linearGradient id={mapleSmall} x1="22" y1="6" x2="40" y2="24" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#fde047" />
          <stop offset="62%" stopColor="#f97316" />
          <stop offset="100%" stopColor="#c2410c" />
        </linearGradient>
      </defs>

      {/* Smaller amber maple leaf peeking upper-right */}
      <g transform="translate(33 15.5) rotate(22) scale(0.58)">
        <path
          d="M0-13 3.4-5.2 11.4-7.4 7.6-0.4 13.2 4.6 5.4 6.2 6.4 10.6 0 7.6-6.4 10.6-5.4 6.2-13.2 4.6-7.6-0.4-11.4-7.4-3.4-5.2 Z"
          fill={`url(#${mapleSmall})`}
          stroke="#9a3412"
          strokeOpacity="0.3"
          strokeWidth="1"
          strokeLinejoin="round"
        />
      </g>

      {/* Hero crimson-orange maple leaf draped over top-left corner */}
      <g transform="translate(21.8 22.8) rotate(-14)">
        <path
          d="M0-14.5 3.6-5.8 12.6-8.4 8.2-0.4 14.4 5.2 5.8 6.8 6.8 11.4 0 8.2-6.8 11.4-5.8 6.8-14.4 5.2-8.2-0.4-12.6-8.4-3.6-5.8 Z"
          fill={`url(#${mapleMain})`}
          stroke="#7c2d12"
          strokeOpacity="0.3"
          strokeWidth="0.7"
          strokeLinejoin="round"
        />
        <path
          d="M0 14.2V-9.5M0 3.2 7.8-4.5M0 3.2-7.8-4.5M0 5.6 8.4 4.2M0 5.6-8.4 4.2"
          stroke="#fed7aa"
          strokeOpacity="0.58"
          strokeWidth="0.85"
          strokeLinecap="round"
        />
      </g>
    </>
  );
}

function renderGoldenGinkgo(id: (s: string) => string) {
  const ginkgo = id('ginkgo');

  return (
    <>
      <defs>
        <linearGradient id={ginkgo} x1="16" y1="8" x2="38" y2="34" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#fef08a" />
          <stop offset="56%" stopColor="#eab308" />
          <stop offset="100%" stopColor="#b45309" />
        </linearGradient>
      </defs>

      {/* Delicate osmanthus blossom clusters along the outer right corner */}
      <path d="M31.4 28.4c3.6 1.8 6.6 4.4 8.4 7.8" stroke="#92400e" strokeOpacity="0.7" strokeWidth="1.25" strokeLinecap="round" />
      <circle cx="37.2" cy="31.2" r="1.65" fill="#fbbf24" />
      <circle cx="40" cy="33.4" r="1.5" fill="#f59e0b" />
      <circle cx="35.6" cy="34.2" r="1.4" fill="#fde047" />
      <circle cx="15.4" cy="21.2" r="1.35" fill="#fbbf24" />

      {/* Iconic golden ginkgo fan perched diagonally over the top-right corner */}
      <g transform="translate(27.6 21.8) rotate(22)">
        <path d="M0 13.8V3.4" stroke="#a16207" strokeWidth="1.7" strokeLinecap="round" />
        <path
          d="M0 4.6C-7.2 1.8-13.2-3.4-13.6-10.2c3.2-2.6 7.8-2.6 11.4-.4L0-4.2l2.2-6.4c3.6-2.2 8.2-2.2 11.4.4C13.2-3.4 7.2 1.8 0 4.6Z"
          fill={`url(#${ginkgo})`}
          stroke="#92400e"
          strokeOpacity="0.32"
          strokeWidth="0.75"
          strokeLinejoin="round"
        />
        <g stroke="#fef9c3" strokeOpacity="0.62" strokeWidth="0.75" strokeLinecap="round">
          <path d="M0 3.2-7.8-8.2M0 3.2-3.4-9.2M0 3.2 3.4-9.2M0 3.2 7.8-8.2" />
        </g>
      </g>
    </>
  );
}

/* ── 9. Winter Solstice: Left Ink-Branch Red Plum + Right Frost Snowflake ─── */

function renderWinterPlumBranch(id: (s: string) => string) {
  const plum = id('plum');
  const twig = id('twig');

  return (
    <>
      <defs>
        <radialGradient id={plum} cx="42%" cy="38%" r="65%">
          <stop offset="0%" stopColor="#fda4af" />
          <stop offset="52%" stopColor="#e11d48" />
          <stop offset="100%" stopColor="#881337" />
        </radialGradient>
        <linearGradient id={twig} x1="8" y1="38" x2="36" y2="16" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#475569" />
          <stop offset="100%" stopColor="#94a3b8" />
        </linearGradient>
      </defs>

      {/* Expressive charcoal ink twig rising across the top-left corner */}
      <path
        d="M8.8 36.8c5.6-6.2 12.6-10.4 26.8-13.2"
        stroke={`url(#${twig})`}
        strokeWidth="2.3"
        strokeLinecap="round"
      />
      <path
        d="M19.8 27.6c1.4-4.8 4.6-8.6 9.6-11.2"
        stroke={`url(#${twig})`}
        strokeWidth="1.5"
        strokeLinecap="round"
      />

      {/* Primary crimson 5-petal plum blossom */}
      <g transform="translate(21.2 19.6)">
        {[0, 72, 144, 216, 288].map((deg) => (
          <circle
            key={deg}
            cx="0"
            cy="-4.6"
            r="3.8"
            transform={`rotate(${deg})`}
            fill={`url(#${plum})`}
            stroke="#881337"
            strokeOpacity="0.25"
            strokeWidth="0.45"
          />
        ))}
        <circle cx="0" cy="0" r="2.1" fill="#fef08a" />
        <circle cx="-1" cy="-0.8" r="0.6" fill="#ffffff" />
      </g>

      {/* Secondary smaller plum blossom */}
      <g transform="translate(32.2 15.4) scale(0.68)">
        {[0, 72, 144, 216, 288].map((deg) => (
          <circle key={deg} cx="0" cy="-4.4" r="3.6" transform={`rotate(${deg})`} fill={`url(#${plum})`} />
        ))}
        <circle cx="0" cy="0" r="1.9" fill="#fef08a" />
      </g>

      {/* Closed ruby bud + frost dot */}
      <ellipse cx="14.2" cy="27.2" rx="2.2" ry="3" transform="rotate(-24 14.2 27.2)" fill="#be123c" />
      <circle cx="29.4" cy="24.2" r="1.35" fill="#e0f2fe" stroke="#94a3b8" strokeOpacity="0.45" strokeWidth="0.5" />
    </>
  );
}

function renderFrostSnowflake(id: (s: string) => string) {
  const ice = id('ice');

  return (
    <>
      <defs>
        <linearGradient id={ice} x1="14" y1="8" x2="38" y2="34" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#ffffff" />
          <stop offset="48%" stopColor="#bae6fd" />
          <stop offset="100%" stopColor="#38bdf8" />
        </linearGradient>
      </defs>

      {/* Warm crimson plum petal tucked at corner curve for winter warmth */}
      <path
        d="M15.4 25.4c2.4-2.8 5.6-3.2 7.4-1.2-1.2 2.8-4.4 3.6-7.4 1.2Z"
        fill="#e11d48"
        opacity="0.9"
      />

      {/* Crisp jewel-like 6-arm frost crystal */}
      <g transform="translate(28 21.5)">
        {/* Subtle cool slate halo under-stroke so white crystal stays sharp on Light themes */}
        {[0, 60, 120].map((deg) => (
          <g key={`base-${deg}`} transform={`rotate(${deg})`} stroke="#64748b" strokeOpacity="0.34" strokeWidth="3.1" strokeLinecap="round">
            <path d="M0-13.2v26.4" />
            <path d="M-3.4-9.8 0-6.8 3.4-9.8M-3.4 9.8 0 6.8 3.4 9.8" />
          </g>
        ))}
        {[0, 60, 120].map((deg) => (
          <g key={`ice-${deg}`} transform={`rotate(${deg})`} stroke={`url(#${ice})`} strokeWidth="2.05" strokeLinecap="round" strokeLinejoin="round">
            <path d="M0-13.2v26.4" />
            <path d="M-3.4-9.8 0-6.8 3.4-9.8M-3.4 9.8 0 6.8 3.4 9.8" />
          </g>
        ))}
        <polygon
          points="0,-4.4 3.8,-2.2 3.8,2.2 0,4.4 -3.8,2.2 -3.8,-2.2"
          fill="#f0f9ff"
          stroke="#0284c7"
          strokeOpacity="0.45"
          strokeWidth="0.9"
        />
      </g>

      {/* Secondary tiny sparkle crystal outside right edge */}
      <g transform="translate(39.4 32.8)" stroke="#7dd3fc" strokeWidth="1.4" strokeLinecap="round">
        <path d="M0-3.8v7.6M-3.3-1.9 3.3 1.9M3.3-1.9-3.3 1.9" />
      </g>
    </>
  );
}

/* ── 10. World Cup: Left Classic Football + Right Golden Trophy ───────────── */

function renderWorldCupBall(id: (s: string) => string) {
  const sphere = id('sphere');
  const pitch = id('pitch');

  return (
    <>
      <defs>
        <radialGradient id={sphere} cx="36%" cy="32%" r="68%">
          <stop offset="0%" stopColor="#ffffff" />
          <stop offset="72%" stopColor="#f1f5f9" />
          <stop offset="100%" stopColor="#cbd5e1" />
        </radialGradient>
        <linearGradient id={pitch} x1="10" y1="30" x2="36" y2="38" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#34d399" />
          <stop offset="100%" stopColor="#059669" />
        </linearGradient>
      </defs>

      {/* Emerald pitch ribbon arc hugging the top-left corner curve */}
      <path
        d="M10.2 35.6c4.2-4.6 10.2-6.8 18.4-6.4 3.2.2 6.2 1 8.8 2.4-4.8 1.5-10.2 1.8-15.8 1.5-4.4-.2-8.2.8-11.4 2.5Z"
        fill={`url(#${pitch})`}
      />

      {/* Classic dimensional football */}
      <g transform="translate(22.5 21.5)">
        <circle cx="0" cy="0" r="11.6" fill={`url(#${sphere})`} stroke="#475569" strokeOpacity="0.48" strokeWidth="0.95" />
        {/* Seam lines */}
        <g stroke="#64748b" strokeOpacity="0.65" strokeWidth="0.95">
          <path d="M0-4.4V-11.2M4.2-1.4 10.4-3.6M2.6 3.6 6.8 9.2M-2.6 3.6-6.8 9.2M-4.2-1.4-10.4-3.6" />
        </g>
        {/* Center dark pentagon */}
        <polygon points="0,-4.7 4.4,-1.5 2.7,3.8 -2.7,3.8 -4.4,-1.5" fill="#1e293b" />
        {/* Edge partial pentagons */}
        <path d="M-3-11.2c1.9-.4 4.1-.4 6 0l-1.4 2.4h-3.2L-3-11.2Z" fill="#1e293b" />
        <path d="M10.6-5.2c1.1 1.7 1.2 3.8.6 5.8L8.8-1.4l.4-2.8 1.4-1Z" fill="#1e293b" />
        <path d="M-10.6-5.2c-1.1 1.7-1.2 3.8-.6 5.8l2.4-2-.4-2.8-1.4-1Z" fill="#1e293b" />
        <path d="M4.6 10.6c1.8-.8 3.2-2.2 4.1-4L6 6.8l-2 2.4.6 1.4Z" fill="#1e293b" />
        <path d="M-4.6 10.6c-1.8-.8-3.2-2.2-4.1-4l2.7.2 2 2.4-.6 1.4Z" fill="#1e293b" />
        {/* Glossy highlight */}
        <ellipse cx="-3.6" cy="-5.2" rx="2.8" ry="1.4" transform="rotate(-24 -3.6 -5.2)" fill="#ffffff" opacity="0.65" />
      </g>
    </>
  );
}

function renderWorldCupTrophy(id: (s: string) => string) {
  const gold = id('gold');
  const goldDeep = id('gold-deep');

  return (
    <>
      <defs>
        <linearGradient id={gold} x1="18" y1="6" x2="36" y2="34" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#fef08a" />
          <stop offset="46%" stopColor="#facc15" />
          <stop offset="100%" stopColor="#b45309" />
        </linearGradient>
        <linearGradient id={goldDeep} x1="20" y1="24" x2="36" y2="36" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#f59e0b" />
          <stop offset="100%" stopColor="#92400e" />
        </linearGradient>
      </defs>

      {/* Victory sparkle stars */}
      <path d="M14.8 11.4 15.8 14.2 18.6 15.2 15.8 16.2 14.8 19 13.8 16.2 11 15.2 13.8 14.2 Z" fill="#facc15" />
      <path d="M40.6 14.2 41.3 16.2 43.3 16.9 41.3 17.6 40.6 19.6 39.9 17.6 37.9 16.9 39.9 16.2 Z" fill="#34d399" />

      {/* Sculptural golden championship cup tilted proudly on the top-right corner */}
      <g transform="translate(27.5 23) rotate(13)">
        {/* Graceful side handles */}
        <path
          d="M-6.4-10.2c-4.2 0-5.4 3.4-4 6.6 1 2.2 3.2 3.4 5.4 3.4"
          stroke={`url(#${gold})`}
          strokeWidth="2.1"
          strokeLinecap="round"
        />
        <path
          d="M6.4-10.2c4.2 0 5.4 3.4 4 6.6-1 2.2-3.2 3.4-5.4 3.4"
          stroke={`url(#${gold})`}
          strokeWidth="2.1"
          strokeLinecap="round"
        />
        {/* Cup chalice */}
        <path
          d="M-7.2-13.2h14.4l-.8 7.8c-.4 3.8-3 6.6-6.4 6.6s-6-2.8-6.4-6.6l-.8-7.8Z"
          fill={`url(#${gold})`}
          stroke="#92400e"
          strokeOpacity="0.34"
          strokeWidth="0.7"
          strokeLinejoin="round"
        />
        {/* Rim & specular shine */}
        <rect x="-8" y="-14.2" width="16" height="2.2" rx="1.1" fill="#fef08a" stroke="#b45309" strokeOpacity="0.32" strokeWidth="0.6" />
        <path d="M-3.2-10.5c.2 3.6.8 6.4 1.6 8.2" stroke="#fefce8" strokeOpacity="0.75" strokeWidth="1.5" strokeLinecap="round" />
        {/* Stem */}
        <path d="M-2.2 1.2h4.4l1 5.6h-6.4l1-5.6Z" fill={`url(#${goldDeep})`} />
        {/* Emerald & gold marble pedestal base */}
        <rect x="-6.4" y="6.8" width="12.8" height="3.2" rx="1.2" fill="#065f46" stroke="#10b981" strokeOpacity="0.6" strokeWidth="0.7" />
        <rect x="-7.6" y="9.8" width="15.2" height="2.4" rx="1.1" fill={`url(#${gold})`} stroke="#92400e" strokeOpacity="0.32" strokeWidth="0.6" />
      </g>
    </>
  );
}

export type EdgeAccentSlot = 'left-trail' | 'center' | 'right-trail';

export interface FestivalEdgeAccentProps {
  festivalTheme: ActiveFestivalThemeId;
  slot: EdgeAccentSlot;
  className?: string;
}

/**
 * Expressive yet airy (12–15px protrusion above the border, 4–6px drape onto it)
 * 1:1 aspect-ratio accents seated along the composer card's top edge to richly
 * bridge the left and right outer corner charms without blocking input text.
 */
export const FestivalEdgeAccent = memo(function FestivalEdgeAccent({
  festivalTheme,
  slot,
  className = '',
}: FestivalEdgeAccentProps) {
  const uid = useId().replace(/:/g, '');
  const id = (suffix: string) => `${uid}-${festivalTheme}-${slot}-${suffix}`;
  const viewBox =
    slot === 'center' ? '0 0 116 24' : slot === 'left-trail' ? '0 0 100 24' : '0 0 92 24';

  return (
    <svg
      aria-hidden="true"
      focusable="false"
      viewBox={viewBox}
      fill="none"
      className={`size-full overflow-visible ${className}`.trim()}
    >
      {renderEdgeAccentArtwork(festivalTheme, slot, id)}
    </svg>
  );
});

function renderEdgeAccentArtwork(
  festivalTheme: ActiveFestivalThemeId,
  slot: EdgeAccentSlot,
  id: (suffix: string) => string,
) {
  switch (festivalTheme) {
    case 'christmas':
      return renderChristmasEdge(slot, id);
    case 'new-year':
      return renderNewYearEdge(slot);
    case 'spring-festival':
      return renderSpringFestivalEdge(slot);
    case 'spring-equinox':
      return renderSpringEquinoxEdge(slot);
    case 'dragon-boat':
      return renderDragonBoatEdge(slot);
    case 'summer-solstice':
      return renderSummerSolsticeEdge(slot);
    case 'mid-autumn':
      return renderMidAutumnEdge(slot);
    case 'autumn-equinox':
      return renderAutumnEquinoxEdge(slot);
    case 'winter-solstice':
      return renderWinterSolsticeEdge(slot);
    case 'world-cup':
      return renderWorldCupEdge(slot);
  }
}

/* ── Organic non-mirrored edge ornaments (border baseline at y = 16) ──────── */

function renderChristmasEdge(slot: EdgeAccentSlot, id: (s: string) => string) {
  const snow = id('snow');
  const bell = id('bell');
  const defs = (
    <defs>
      <linearGradient id={snow} x1="0" y1="6" x2="0" y2="20" gradientUnits="userSpaceOnUse">
        <stop offset="0%" stopColor="#ffffff" />
        <stop offset="72%" stopColor="#f1f5f9" />
        <stop offset="100%" stopColor="#dbeafe" />
      </linearGradient>
      <linearGradient id={bell} x1="52" y1="4" x2="64" y2="18" gradientUnits="userSpaceOnUse">
        <stop offset="0%" stopColor="#fef08a" />
        <stop offset="52%" stopColor="#facc15" />
        <stop offset="100%" stopColor="#ca8a04" />
      </linearGradient>
    </defs>
  );

  if (slot === 'left-trail') {
    // Left vignette: plush snow pillow + holly sprig & berries + 1 tiny drifting ice crystal
    return (
      <>
        {defs}
        <path
          d="M10 16.8c4.4-4.4 11.4-6.4 19-4.6 5.6-3.8 14.4-3.6 20 .8 5-2.2 11.2-1.2 14.8 3-9 1.6-17.8.8-26.6 1.4-9.2.7-18.2 1.8-27.2-.6Z"
          fill={`url(#${snow})`}
          stroke="#94a3b8"
          strokeOpacity="0.44"
          strokeWidth="0.75"
        />
        <path d="M24 14.2c3.8-4.4 8.6-5.2 11.8-2.4-2.8 3.6-7.6 4.6-11.8 2.4Z" fill="#15803d" stroke="#14532d" strokeOpacity="0.28" strokeWidth="0.55" />
        <path d="M36 14.6c3.2-3.4 7.4-3.8 10-1.4-2.6 2.8-6.8 3.4-10 1.4Z" fill="#22c55e" stroke="#14532d" strokeOpacity="0.25" strokeWidth="0.5" />
        <circle cx="35.6" cy="13.8" r="2.15" fill="#dc2626" />
        <circle cx="38.2" cy="15.3" r="1.7" fill="#ef4444" />
        <circle cx="35" cy="13.2" r="0.6" fill="#fecaca" />
        <g transform="translate(76 9.2)" stroke="#7dd3fc" strokeWidth="1.2" strokeLinecap="round">
          <path d="M0-3.5v7M-3-1.75 3 1.75M3-1.75-3 1.75" />
        </g>
        <circle cx="88" cy="14.4" r="1.6" fill="#facc15" />
      </>
    );
  }

  if (slot === 'right-trail') {
    // Right vignette (intentionally distinct from left): glowing fairy-light swag & micro snow stars
    return (
      <>
        {defs}
        <path
          d="M8 15.6c15 5.8 33 6 52 .6 8.5-2.4 17-2 25 .4"
          stroke="#166534"
          strokeOpacity="0.66"
          strokeWidth="1.25"
          strokeLinecap="round"
        />
        <circle cx="24" cy="19.2" r="4.5" fill="#facc15" opacity="0.24" />
        <circle cx="24" cy="19.2" r="2.2" fill="#facc15" stroke="#b45309" strokeOpacity="0.36" strokeWidth="0.5" />
        <circle cx="43" cy="19.8" r="4.2" fill="#ef4444" opacity="0.22" />
        <circle cx="43" cy="19.8" r="2.1" fill="#ef4444" stroke="#991b1b" strokeOpacity="0.36" strokeWidth="0.5" />
        <circle cx="62" cy="17.2" r="4" fill="#38bdf8" opacity="0.22" />
        <circle cx="62" cy="17.2" r="2" fill="#38bdf8" stroke="#0369a1" strokeOpacity="0.36" strokeWidth="0.5" />
        <circle cx="77" cy="15.4" r="3.4" fill="#facc15" opacity="0.2" />
        <circle cx="77" cy="15.4" r="1.75" fill="#fde047" />
        <g transform="translate(34 8.2)" stroke="#38bdf8" strokeWidth="1.15" strokeLinecap="round">
          <path d="M0-3.2v6.4M-2.8-1.6 2.8 1.6M2.8-1.6-2.8 1.6" />
        </g>
        <circle cx="54" cy="9.6" r="1.25" fill="#e0f2fe" stroke="#94a3b8" strokeOpacity="0.4" strokeWidth="0.45" />
      </>
    );
  }

  return (
    <>
      {defs}
      {/* Center vignette: sculpted snow crest + mini golden bell & crimson bow */}
      <path
        d="M18 16.8c5.8-3.4 14-4.2 21.2-1.8 5.6-3.4 13.4-3.6 19.2-.4 6-2.6 14-2 19.6.8 4.4-1.6 8.8-.8 12.2 1.4-12.2 1.6-23.8.8-36.2 1-12.4.2-24.2 1-36-1Z"
        fill={`url(#${snow})`}
        stroke="#94a3b8"
        strokeOpacity="0.4"
        strokeWidth="0.75"
      />
      <path d="M58 13.4c-6.4-3.6-12.8-4-17.8-1.4 4.8 3 11.2 3.6 17.8 1.4Z" fill="#15803d" />
      <path d="M58 13.4c6.4-3.6 12.8-4 17.8-1.4-4.8 3-11.2 3.6-17.8 1.4Z" fill="#16a34a" />
      <path
        d="M58 5.4c3.4 0 5.6 2.6 6.2 6.6l1.4 2.4H50.4l1.4-2.4c.6-4 2.8-6.6 6.2-6.6Z"
        fill={`url(#${bell})`}
        stroke="#a16207"
        strokeOpacity="0.4"
        strokeWidth="0.7"
        strokeLinejoin="round"
      />
      <circle cx="58" cy="15.8" r="1.8" fill="#d97706" />
      <path d="M58 6.4c-2.6-2.4-5.4-2.4-6-.6-.5 1.5 2 2.4 6 .6Z" fill="#dc2626" />
      <path d="M58 6.4c2.6-2.4 5.4-2.4 6-.6.5 1.5-2 2.4-6 .6Z" fill="#ef4444" />
      <circle cx="58" cy="6.6" r="1.4" fill="#b91c1c" />
      <g transform="translate(86 8.4)" stroke="#38bdf8" strokeWidth="1.2" strokeLinecap="round">
        <path d="M0-3.6v7.2M-3.1-1.8 3.1 1.8M3.1-1.8-3.1 1.8" />
      </g>
      <circle cx="32" cy="11.2" r="1.6" fill="#facc15" />
    </>
  );
}

function renderNewYearEdge(slot: EdgeAccentSlot) {
  if (slot === 'left-trail') {
    // Sweeping golden celebratory ribbon + bright star
    return (
      <>
        <path d="M8 16.4c11-6.2 21-6 31 .4 10 6 21 5.4 32-1" stroke="#f59e0b" strokeOpacity="0.84" strokeWidth="1.95" strokeLinecap="round" />
        <path d="M22 15.8c9-3.6 17-3.4 26 .6" stroke="#3b82f6" strokeOpacity="0.72" strokeWidth="1.3" strokeLinecap="round" />
        <path d="M36 5.2 37.6 9.4 41.8 11 37.6 12.6 36 16.8 34.4 12.6 30.2 11 34.4 9.4 Z" fill="#facc15" stroke="#b45309" strokeOpacity="0.3" strokeWidth="0.55" />
        <rect x="54" y="7.4" width="5.2" height="2.4" rx="1" transform="rotate(-26 54 7.4)" fill="#fb7185" />
        <circle cx="78" cy="12.2" r="1.8" fill="#60a5fa" />
      </>
    );
  }
  if (slot === 'right-trail') {
    // Playful floating confetti cluster & rising blue/gold star duo (non-mirrored)
    return (
      <>
        <path d="M16 14.8c8-3.4 15-2.6 22 1.2" stroke="#3b82f6" strokeOpacity="0.74" strokeWidth="1.6" strokeLinecap="round" />
        <path d="M36 6.4 37.4 10 41 11.4 37.4 12.8 36 16.4 34.6 12.8 31 11.4 34.6 10 Z" fill="#3b82f6" />
        <path d="M62 4.8 63.3 8.2 66.7 9.5 63.3 10.8 62 14.2 60.7 10.8 57.3 9.5 60.7 8.2 Z" fill="#facc15" />
        <rect x="46" y="13.2" width="5.2" height="2.4" rx="1" transform="rotate(24 46 13.2)" fill="#f59e0b" />
        <rect x="72" y="10.8" width="4.6" height="2.2" rx="1" transform="rotate(-18 72 10.8)" fill="#fb7185" />
        <circle cx="24" cy="9.6" r="1.7" fill="#fbbf24" />
        <circle cx="80" cy="16.2" r="1.6" fill="#60a5fa" />
      </>
    );
  }
  return (
    <>
      <path d="M18 16.2c12-4.4 24-4.4 38 0 14-4.4 26-4.4 38 0" stroke="#f59e0b" strokeOpacity="0.62" strokeWidth="1.45" strokeLinecap="round" />
      <path
        d="M58 3.2 60.2 10.4 67.4 12.6 60.2 14.8 58 22 55.8 14.8 48.6 12.6 55.8 10.4 Z"
        fill="#f59e0b"
        stroke="#92400e"
        strokeOpacity="0.3"
        strokeWidth="0.6"
        strokeLinejoin="round"
      />
      <circle cx="58" cy="12.6" r="2.2" fill="#fefce8" />
      <path d="M33 7.6 34.3 11 37.7 12.3 34.3 13.6 33 17 31.7 13.6 28.3 12.3 31.7 11 Z" fill="#60a5fa" />
      <rect x="74" y="8.2" width="4.8" height="2.2" rx="0.9" transform="rotate(20 74 8.2)" fill="#fb7185" />
      <circle cx="86" cy="12.4" r="1.6" fill="#facc15" />
    </>
  );
}

function renderSpringFestivalEdge(slot: EdgeAccentSlot) {
  if (slot === 'left-trail') {
    // Left vignette: ornate golden cloud-scroll & vermilion accent pearl
    return (
      <>
        <path
          d="M12 16h26c4.4 0 7-2.4 7-5.6 0-2.6-2.1-4.4-4.8-4.4-2.1 0-3.8 1.5-3.8 3.4 0 1.5 1.1 2.4 2.4 2.4"
          stroke="#eab308"
          strokeWidth="1.95"
          strokeLinecap="round"
        />
        <path d="M52 16c8-3.4 17-3.4 26 0" stroke="#dc2626" strokeOpacity="0.72" strokeWidth="1.45" strokeLinecap="round" />
        <circle cx="65" cy="11.2" r="2.2" fill="#dc2626" stroke="#fde047" strokeWidth="0.75" />
        <circle cx="86" cy="14.2" r="1.5" fill="#eab308" />
      </>
    );
  }
  if (slot === 'right-trail') {
    // Right vignette: draped crimson silk swag with dangling golden coin medallion (distinct!)
    return (
      <>
        <path d="M10 15.8c16 5.8 36 5.8 56 0" stroke="#dc2626" strokeOpacity="0.86" strokeWidth="1.75" strokeLinecap="round" />
        <circle cx="38" cy="20" r="3.2" fill="#eab308" stroke="#92400e" strokeOpacity="0.4" strokeWidth="0.65" />
        <rect x="36.8" y="18.8" width="2.4" height="2.4" rx="0.35" fill="#dc2626" />
        <path d="M38 23.1v2.6" stroke="#dc2626" strokeWidth="1.3" strokeLinecap="round" />
        <path d="M68 15.8c5.5-3.2 11.5-3.2 16 0" stroke="#eab308" strokeWidth="1.55" strokeLinecap="round" />
        <circle cx="24" cy="11.6" r="1.5" fill="#fde047" />
        <circle cx="76" cy="10.8" r="1.7" fill="#ef4444" />
      </>
    );
  }
  return (
    <>
      <path
        d="M16 16.2h20c2.8-5 7.4-6.8 12.2-4.6 2.2-3.4 7.4-3.4 9.6 0 4.8-2.2 9.4-.4 12.2 4.6h20"
        stroke="#eab308"
        strokeWidth="2.1"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="M40 15.8c2.6-3.4 6.2-4.4 9.6-3.2 2.2-2.6 6.2-2.6 8.4 0 3.4-1.2 7-.2 9.6 3.2"
        fill="#fef08a"
        fillOpacity="0.3"
      />
      <rect
        x="53.4"
        y="9.2"
        width="9.2"
        height="9.2"
        rx="2"
        transform="rotate(45 58 13.8)"
        fill="#dc2626"
        stroke="#fde047"
        strokeWidth="1.25"
      />
      <circle cx="58" cy="13.8" r="1.8" fill="#fef08a" />
      <circle cx="28" cy="12.4" r="1.7" fill="#ef4444" />
      <circle cx="88" cy="12.4" r="1.7" fill="#ef4444" />
    </>
  );
}

function renderSpringEquinoxEdge(slot: EdgeAccentSlot) {
  const miniSakura = (cx: number, cy: number, scale = 1) => (
    <g transform={`translate(${cx} ${cy}) scale(${scale})`}>
      {[0, 72, 144, 216, 288].map((deg) => (
        <path
          key={deg}
          transform={`rotate(${deg})`}
          d="M0 0C-2.2-1.8-2.6-5.2-.9-6.6L0-5.4l.9-1.2C2.6-5.2 2.2-1.8 0 0Z"
          fill="#f9a8d4"
          stroke="#db2777"
          strokeOpacity="0.26"
          strokeWidth="0.45"
        />
      ))}
      <circle cx="0" cy="0" r="1.5" fill="#fef08a" />
    </g>
  );

  if (slot === 'left-trail') {
    // Tender twig with 1 lush sakura blossom & spring leaves
    return (
      <>
        <path d="M10 16.8c18-4.4 36-3.6 54 .4" stroke="#78513c" strokeOpacity="0.62" strokeWidth="1.5" strokeLinecap="round" />
        <path d="M20 14.8c4.6-4.8 10.4-5.2 13.8-2-3.4 3.8-9 4.6-13.8 2Z" fill="#84cc16" />
        {miniSakura(42, 10.8, 1.12)}
        <path d="M62 12.6c3.2-2.8 7-2.2 8.2.8l-1.6.4 1.1 1.3c-2.6 2.2-6 1.5-7.7-2.5Z" fill="#fbcfe8" stroke="#ec4899" strokeOpacity="0.28" strokeWidth="0.55" />
        <circle cx="84" cy="14" r="1.5" fill="#f472b6" opacity="0.82" />
      </>
    );
  }
  if (slot === 'right-trail') {
    // Airy drifting notched petals & willow leaf gliding toward the swallow (non-mirrored)
    return (
      <>
        <path d="M14 14.4c3.4-3 7.6-2.4 8.8.8l-1.8.5 1.2 1.4c-2.8 2.4-6.4 1.6-8.2-2.7Z" fill="#f9a8d4" stroke="#db2777" strokeOpacity="0.26" strokeWidth="0.5" />
        <path d="M40 16.2c5.4-4.4 12-4.6 16.4-1.4-4.4 3.4-11 3.8-16.4 1.4Z" fill="#84cc16" />
        <path d="M58 9.2c3-2.6 6.8-2 7.8.7l-1.6.4 1 1.2c-2.4 2-5.6 1.4-7.2-2.3Z" fill="#f472b6" opacity="0.92" />
        <ellipse cx="76" cy="13.4" rx="2.6" ry="3.6" transform="rotate(28 76 13.4)" fill="#fbcfe8" stroke="#ec4899" strokeOpacity="0.28" strokeWidth="0.5" />
      </>
    );
  }
  return (
    <>
      <path d="M22 16.2c11-3.2 23-3.2 36 0 13-3.2 25-3.2 36 0" stroke="#a3e635" strokeOpacity="0.65" strokeWidth="1.35" strokeLinecap="round" />
      <path d="M40 14.6c4.6-4.2 10-4 13.4-1.2-3.6 3.2-9 3.6-13.4 1.2Z" fill="#84cc16" />
      <path d="M76 14.6c-4.6-4.2-10-4-13.4-1.2 3.6 3.2 9 3.6 13.4 1.2Z" fill="#a3e635" />
      {miniSakura(58, 11.2, 1.22)}
      <path d="M84 9.8c2.6-2.4 6-2 7 .5-2 1.8-5 1.6-7-.5Z" fill="#f472b6" opacity="0.88" />
    </>
  );
}

function renderDragonBoatEdge(slot: EdgeAccentSlot) {
  if (slot === 'left-trail') {
    // Sweeping emerald bamboo spray + dewdrop
    return (
      <>
        <path d="M10 16.8c9.2-6.8 19.2-8.2 29.2-4.2-8.8 4.2-18.8 5.6-29.2 4.2Z" fill="#16a34a" stroke="#14532d" strokeOpacity="0.24" strokeWidth="0.6" />
        <path d="M28 15.6c7.8-5.6 16.2-6.4 24.2-3-7.4 3.6-15.8 4.4-24.2 3Z" fill="#84cc16" />
        <path d="M56 15.4c5.2-3.8 11-4.2 16-1.4-4.8 2.6-10.6 3-16 1.4Z" fill="#22c55e" opacity="0.88" />
        <circle cx="80" cy="11.8" r="2" fill="#bae6fd" stroke="#0284c7" strokeOpacity="0.4" strokeWidth="0.55" />
      </>
    );
  }
  if (slot === 'right-trail') {
    // Five-color silk cord swag + single reed tip (non-mirrored!)
    return (
      <>
        <path d="M12 16c15 4.6 31 4.4 47-.6" stroke="#15803d" strokeOpacity="0.68" strokeWidth="1.6" strokeLinecap="round" />
        <path d="M18 17.6c10 2.6 22 2.4 34-.4" stroke="#facc15" strokeWidth="1.45" strokeLinecap="round" />
        <path d="M24 19c7 1.4 15 1.2 22-.4" stroke="#0ea5e9" strokeWidth="1.2" strokeLinecap="round" />
        <circle cx="36" cy="18.6" r="2.5" fill="#dc2626" stroke="#fef08a" strokeWidth="0.85" />
        <path d="M60 15.4c6-4.4 13.4-5 20.6-2-6.4 3.2-13.8 3.6-20.6 2Z" fill="#84cc16" />
      </>
    );
  }
  return (
    <>
      <path
        d="M16 16.6c6.4-5.2 13.6-5.4 20.6-.8 6.8-6.6 14.4-6.8 21.4-.4 7-6.4 14.6-6.2 21.4.4 7-4.6 14.2-4.4 20.6.8"
        stroke="#15803d"
        strokeOpacity="0.82"
        strokeWidth="1.95"
        strokeLinecap="round"
      />
      <path
        d="M30 16.2c5.4-4 11.4-4.2 17-.4 5.6-4.8 11.4-4.8 17 0 5.6-3.8 11.6-3.6 17 .4"
        fill="#4ade80"
        fillOpacity="0.26"
      />
      <circle cx="58" cy="7.8" r="2.2" fill="#84cc16" />
      <circle cx="40" cy="9.4" r="1.75" fill="#38bdf8" />
      <circle cx="76" cy="9.4" r="1.75" fill="#facc15" />
    </>
  );
}

function renderSummerSolsticeEdge(slot: EdgeAccentSlot) {
  if (slot === 'left-trail') {
    // Floating pink lotus petal + glistening dewdrop
    return (
      <>
        <path d="M12 16.6c6.4-5.4 14.2-5.6 20.2-1-6 3.8-13.8 4-20.2 1Z" fill="#fda4af" stroke="#e11d48" strokeOpacity="0.24" strokeWidth="0.55" />
        <path d="M28 16.2c6.8-3.6 14.4-3.6 21-.4-6.6 2.6-14.2 2.8-21 .4Z" fill="#14b8a6" opacity="0.85" />
        <circle cx="62" cy="11.4" r="3.4" fill="#bae6fd" stroke="#0284c7" strokeOpacity="0.45" strokeWidth="0.7" />
        <circle cx="60.8" cy="10.2" r="1" fill="#ffffff" />
        <circle cx="78" cy="14" r="2" fill="#38bdf8" />
      </>
    );
  }
  if (slot === 'right-trail') {
    // Curled celadon leaf ripple + trio of staggered dewdrops (distinct from left!)
    return (
      <>
        <path d="M14 16.2c12-3.6 25-3.6 37 0" stroke="#0d9488" strokeOpacity="0.65" strokeWidth="1.5" strokeLinecap="round" />
        <circle cx="24" cy="11.8" r="2.1" fill="#fb7185" />
        <circle cx="38" cy="9.6" r="3.1" fill="#bae6fd" stroke="#0284c7" strokeOpacity="0.45" strokeWidth="0.65" />
        <circle cx="36.9" cy="8.5" r="0.9" fill="#ffffff" />
        <path d="M54 16.6c6.6-5.2 14.4-5.4 20.4-.8-6 3.6-13.8 3.8-20.4.8Z" fill="#2dd4bf" stroke="#0f766e" strokeOpacity="0.28" strokeWidth="0.55" />
        <circle cx="80" cy="12" r="1.7" fill="#7dd3fc" />
      </>
    );
  }
  return (
    <>
      <path d="M18 16.4c12-3.4 26-3.4 40 0 14-3.4 28-3.4 40 0" stroke="#0891b2" strokeOpacity="0.65" strokeWidth="1.55" strokeLinecap="round" />
      <path d="M58 16.2c-6.2-.8-10.2-4-10.6-8.4 4.8.6 8.4 3.4 10.6 8.4Z" fill="#fda4af" stroke="#e11d48" strokeOpacity="0.24" strokeWidth="0.55" />
      <path d="M58 16.2c6.2-.8 10.2-4 10.6-8.4-4.8.6-8.4 3.4-10.6 8.4Z" fill="#fda4af" stroke="#e11d48" strokeOpacity="0.24" strokeWidth="0.55" />
      <path d="M58 4.2c3.8 4 4.2 8.8 0 12.6-4.2-3.8-3.8-8.6 0-12.6Z" fill="#fb7185" stroke="#be123c" strokeOpacity="0.26" strokeWidth="0.6" />
      <circle cx="38" cy="11.4" r="2.2" fill="#bae6fd" stroke="#0284c7" strokeOpacity="0.4" strokeWidth="0.6" />
      <circle cx="78" cy="11.4" r="2.2" fill="#bae6fd" stroke="#0284c7" strokeOpacity="0.4" strokeWidth="0.6" />
    </>
  );
}

function renderMidAutumnEdge(slot: EdgeAccentSlot) {
  if (slot === 'left-trail') {
    // Twilight indigo cloud + osmanthus cluster
    return (
      <>
        <path
          d="M10 16.4c.8-3.4 3.8-5.4 7.4-4.8 2.4-3 7-3.8 10.6-1.8 2.8-1.8 6.8-1.2 8.8 1.6 3.2-.4 5.8 1.8 5.4 5H10Z"
          fill="#6366f1"
          fillOpacity="0.82"
          stroke="#c7d2fe"
          strokeOpacity="0.5"
          strokeWidth="0.65"
        />
        <circle cx="24" cy="7.8" r="2.1" fill="#fbbf24" />
        <circle cx="29.5" cy="6.2" r="1.65" fill="#fde047" />
        <path d="M46 16.2c12-3.4 24-3.4 36 0" stroke="#818cf8" strokeOpacity="0.62" strokeWidth="1.4" strokeLinecap="round" />
        <circle cx="66" cy="10.8" r="2" fill="#facc15" />
      </>
    );
  }
  if (slot === 'right-trail') {
    // Airy twilight stardust & crescent-like osmanthus arc leading to Jade Rabbit (distinct!)
    return (
      <>
        <path d="M12 16c12-3.8 24-3.8 36 0 10 3 20 2.6 30-.6" stroke="#818cf8" strokeOpacity="0.64" strokeWidth="1.4" strokeLinecap="round" />
        <path d="M30 6.2 31.4 9.6 34.8 11 31.4 12.4 30 15.8 28.6 12.4 25.2 11 28.6 9.6 Z" fill="#facc15" />
        <path d="M64 8.2 65.1 10.8 67.7 11.9 65.1 13 64 15.6 62.9 13 60.3 11.9 62.9 10.8 Z" fill="#fde047" />
        <circle cx="48" cy="11.2" r="1.8" fill="#fbbf24" />
        <circle cx="78" cy="10.4" r="1.5" fill="#a5b4fc" />
      </>
    );
  }
  return (
    <>
      <path d="M16 16.2c10-3 20-3 30 0M70 16.2c10-3 20-3 30 0" stroke="#818cf8" strokeOpacity="0.6" strokeWidth="1.45" strokeLinecap="round" />
      <path
        d="M40 16.2c1.2-3.2 4.6-4.8 8.2-3.8 2.4-2.8 7-3.4 9.8-1.2 2.8-2.2 7.4-1.6 9.8 1.2 3.6-1 7 .6 8.2 3.8H40Z"
        fill="#4f46e5"
        fillOpacity="0.72"
        stroke="#c7d2fe"
        strokeOpacity="0.48"
        strokeWidth="0.65"
      />
      <path d="M58 3.4 59.8 8.8 65.2 10.6 59.8 12.4 58 17.8 56.2 12.4 50.8 10.6 56.2 8.8 Z" fill="#facc15" />
      <circle cx="32" cy="10.2" r="2.1" fill="#fbbf24" />
      <circle cx="84" cy="10.2" r="2.1" fill="#fde047" />
    </>
  );
}

function renderAutumnEquinoxEdge(slot: EdgeAccentSlot) {
  if (slot === 'left-trail') {
    // Tumbled mini crimson maple + osmanthus cluster
    return (
      <>
        <path d="M10 16.4c16-3.8 34-3.4 52 .2" stroke="#c2410c" strokeOpacity="0.54" strokeWidth="1.4" strokeLinecap="round" />
        <g transform="translate(30 11.2) rotate(-18) scale(0.58)">
          <path d="M0-13 3.4-5.2 11.4-7.4 7.6-.4 13.2 4.6 5.4 6.2 6.4 10.6 0 7.6-6.4 10.6-5.4 6.2-13.2 4.6-7.6-.4-11.4-7.4-3.4-5.2 Z" fill="#ea580c" stroke="#9a3412" strokeOpacity="0.35" strokeWidth="1" />
        </g>
        <circle cx="56" cy="10.8" r="2.2" fill="#fbbf24" />
        <circle cx="62" cy="12.6" r="1.8" fill="#f59e0b" />
        <circle cx="59" cy="8.6" r="1.5" fill="#fde047" />
        <circle cx="80" cy="14" r="1.6" fill="#f97316" />
      </>
    );
  }
  if (slot === 'right-trail') {
    // Tilted golden ginkgo leaf + gentle arc of warm amber specks (non-mirrored!)
    return (
      <>
        <path d="M14 16.2c16-3.4 34-3.2 52 .4" stroke="#ca8a04" strokeOpacity="0.58" strokeWidth="1.4" strokeLinecap="round" />
        <path d="M48 16.6c-5-2.2-9-5.4-9-9.8 2.4-2 5.6-1.8 8 0l1 4.2 1-4.2c2.4-1.8 5.6-2 8 0 0 4.4-4 7.6-9 9.8Z" fill="#eab308" stroke="#a16207" strokeOpacity="0.35" strokeWidth="0.6" />
        <circle cx="24" cy="11.4" r="2" fill="#f97316" />
        <circle cx="70" cy="10.4" r="2.1" fill="#fbbf24" />
        <circle cx="76" cy="12.4" r="1.6" fill="#fde047" />
      </>
    );
  }
  return (
    <>
      <path d="M18 16.2c14-3.2 26-3.2 40 0 14-3.2 26-3.2 40 0" stroke="#ea580c" strokeOpacity="0.52" strokeWidth="1.4" strokeLinecap="round" />
      <g transform="translate(50 11.6) rotate(-18) scale(0.58)">
        <path d="M0-13 3.4-5.2 11.4-7.4 7.6-.4 13.2 4.6 5.4 6.2 6.4 10.6 0 7.6-6.4 10.6-5.4 6.2-13.2 4.6-7.6-.4-11.4-7.4-3.4-5.2 Z" fill="#ea580c" stroke="#9a3412" strokeOpacity="0.35" strokeWidth="1" />
      </g>
      <path d="M68 16.8c-5.4-2.2-9.6-5.8-9.6-10.6 2.6-2 6-1.8 8.4 0l1.2 4.6 1.2-4.6c2.4-1.8 5.8-2 8.4 0 0 4.8-4.2 8.4-9.6 10.6Z" fill="#eab308" stroke="#a16207" strokeOpacity="0.35" strokeWidth="0.65" />
      <circle cx="32" cy="11.4" r="2" fill="#fbbf24" />
      <circle cx="86" cy="11.4" r="2" fill="#f97316" />
    </>
  );
}

function renderWinterSolsticeEdge(slot: EdgeAccentSlot) {
  const miniPlum = (cx: number, cy: number, r = 2.4) => (
    <g transform={`translate(${cx} ${cy})`}>
      {[0, 72, 144, 216, 288].map((deg) => (
        <circle key={deg} cx="0" cy={-r * 1.15} r={r} transform={`rotate(${deg})`} fill="#e11d48" />
      ))}
      <circle cx="0" cy="0" r={r * 0.55} fill="#fef08a" />
    </g>
  );

  if (slot === 'left-trail') {
    // Snow pillow + vibrant crimson mini plum blossom
    return (
      <>
        <path
          d="M10 16.8c5.6-4 13.6-5 22.2-3 5.6-2.2 12.2-1.4 16.4 2-12.8 1.8-25.8 2.2-38.6 1Z"
          fill="#f8fafc"
          stroke="#94a3b8"
          strokeOpacity="0.44"
          strokeWidth="0.75"
        />
        <path d="M44 16.2c12-3.2 25-3.2 38 0" stroke="#64748b" strokeOpacity="0.65" strokeWidth="1.5" strokeLinecap="round" />
        {miniPlum(58, 11.2, 2.4)}
        <circle cx="84" cy="13.2" r="1.8" fill="#fb7185" />
      </>
    );
  }
  if (slot === 'right-trail') {
    // Crisp staggered frost crystals + closed ruby plum bud (no duplicate snow pillow!)
    return (
      <>
        <g transform="translate(26 10.6)" stroke="#38bdf8" strokeWidth="1.45" strokeLinecap="round">
          <path d="M0-5.2v10.4M-4.5-2.6 4.5 2.6M4.5-2.6-4.5 2.6" />
        </g>
        <ellipse cx="49" cy="12.6" rx="2.4" ry="3.2" transform="rotate(24 49 12.6)" fill="#e11d48" />
        <g transform="translate(70 11.4)" stroke="#7dd3fc" strokeWidth="1.25" strokeLinecap="round">
          <path d="M0-3.8v7.6M-3.3-1.9 3.3 1.9M3.3-1.9-3.3 1.9" />
        </g>
        <circle cx="14" cy="14.4" r="1.6" fill="#bae6fd" stroke="#64748b" strokeOpacity="0.38" strokeWidth="0.45" />
      </>
    );
  }
  return (
    <>
      <path
        d="M22 16.8c7.4-3.4 16.4-3.4 23.6-.6 4.8-2.6 10.4-2.6 15.2 0 7.2-2.8 16.2-2.8 23.6.6-20.6 1.6-41.8 1.6-62.4 0Z"
        fill="#f8fafc"
        stroke="#94a3b8"
        strokeOpacity="0.4"
        strokeWidth="0.75"
      />
      <g transform="translate(58 10.2)" stroke="#38bdf8" strokeWidth="1.65" strokeLinecap="round">
        <path d="M0-6.4v12.8M-5.5-3.2 5.5 3.2M5.5-3.2-5.5 3.2" />
      </g>
      <circle cx="58" cy="10.2" r="2" fill="#e0f2fe" stroke="#0284c7" strokeOpacity="0.55" strokeWidth="0.7" />
      {miniPlum(36, 12.2, 2.05)}
      <circle cx="80" cy="11.6" r="1.8" fill="#e11d48" />
    </>
  );
}

function renderWorldCupEdge(slot: EdgeAccentSlot) {
  if (slot === 'left-trail') {
    // Emerald pitch turf + sleek golden streak
    return (
      <>
        <path d="M10 16.8c6.6-5.4 14.6-6.2 23-2.6-7.4 3.4-15.4 3.8-23 2.6Z" fill="#10b981" />
        <path d="M24 16.2c5.4-4 11.4-4.4 17.6-1.8-5.6 2.6-11.8 2.8-17.6 1.8Z" fill="#34d399" />
        <path d="M48 16h26" stroke="#facc15" strokeWidth="2.1" strokeLinecap="round" />
        <path d="M84 8.2 85.2 11 88 12.2 85.2 13.4 84 16.2 82.8 13.4 80 12.2 82.8 11 Z" fill="#facc15" />
      </>
    );
  }
  if (slot === 'right-trail') {
    // Staggered victory star cluster + golden ribbon dash (distinct from left!)
    return (
      <>
        <path d="M24 6.6 25.4 10.2 29 11.6 25.4 13 24 16.6 22.6 13 19 11.6 22.6 10.2 Z" fill="#34d399" />
        <path d="M44 16h28" stroke="#facc15" strokeWidth="2.1" strokeLinecap="round" />
        <path d="M58 6.4 59.3 9.6 62.5 10.9 59.3 12.2 58 15.4 56.7 12.2 53.5 10.9 56.7 9.6 Z" fill="#facc15" />
        <circle cx="80" cy="12.6" r="2" fill="#10b981" />
      </>
    );
  }
  return (
    <>
      <path d="M16 16h28a14 14 0 0 1 28 0h28" stroke="#10b981" strokeWidth="2.1" strokeLinecap="round" />
      <path d="M44 16a14 14 0 0 1 28 0Z" fill="#10b981" fillOpacity="0.16" />
      <path d="M58 4.8 59.5 8.8 63.5 10.3 59.5 11.8 58 15.8 56.5 11.8 52.5 10.3 56.5 8.8 Z" fill="#facc15" stroke="#b45309" strokeOpacity="0.32" strokeWidth="0.55" />
      <path d="M34 8 35 10.4 37.4 11.4 35 12.4 34 14.8 33 12.4 30.6 11.4 33 10.4 Z" fill="#34d399" />
      <circle cx="82" cy="11.4" r="1.8" fill="#facc15" />
    </>
  );
}
