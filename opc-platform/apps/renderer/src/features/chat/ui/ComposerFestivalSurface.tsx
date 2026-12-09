import { memo, useId } from 'react';
import type { FestivalThemeId } from '@opc/shared/themePresets';
import { isSeasonalTermTheme } from '../../../shared/ui/FestivalSeasonalArtwork';
import {
  SeasonalInnerMaterialTexture,
  SeasonalTopEdgeCrown,
} from './ComposerSeasonalCrowns';

interface ComposerFestivalSurfaceProps {
  festivalTheme: FestivalThemeId;
  sendBurstNonce: number;
}

const MINI_SNOWFLAKES = [
  { left: '6%', delay: '0s', duration: '5.1s', size: 5.5, drift: '8px' },
  { left: '18%', delay: '-1.8s', duration: '5.8s', size: 4.5, drift: '-7px' },
  { left: '31%', delay: '-3.3s', duration: '4.6s', size: 4, drift: '6px' },
  { left: '46%', delay: '-0.8s', duration: '5.4s', size: 5.5, drift: '-8px' },
  { left: '61%', delay: '-2.6s', duration: '4.9s', size: 4, drift: '7px' },
  { left: '76%', delay: '-4.0s', duration: '5.7s', size: 5, drift: '-6px' },
  { left: '90%', delay: '-1.3s', duration: '4.8s', size: 5.5, drift: '-5px' },
] as const;

const SEND_PARTICLES: Record<Exclude<FestivalThemeId, 'none'>, readonly string[]> = {
  christmas: ['❄', '✦', '❄', '✧'],
  'new-year': ['✦', '★', '✧', '✦'],
  'spring-festival': ['✦', '❀', '✧', '★'],
  'spring-equinox': ['🌸', '✦', '🌿', '✧'],
  'dragon-boat': ['🍃', '✦', '🍃', '✧'],
  'summer-solstice': ['🪷', '✦', '💧', '✧'],
  'mid-autumn': ['🌕', '✦', '✨', '✧'],
  'autumn-equinox': ['🍁', '✦', '🍂', '✧'],
  'winter-solstice': ['❄', '✿', '✦', '✧'],
  'world-cup': ['⚽', '★', '✦', '⚽'],
};

/**
 * Collector-grade tactile material surface and continuous full-span top-edge
 * architectural crown for the chat Composer card:
 * - Clipped inner material layer (`z-0`) gives each theme its own physical
 *   substrate (frosted conservatory glass, engraved champagne satin, gold-flecked
 *   Xuan paper, Song celadon silk, or tactical stadium glass) plus a subtle
 *   one-shot focus sheen sweep.
 * - Unclipped full-span top rim (`z-20`) runs continuously from 0% to 100% across
 *   the entire long card edge with 1:1 non-distorted corner, quarter-span, and
 *   center sculptural details seated flush along shared baselines.
 */
export const ComposerFestivalSurface = memo(function ComposerFestivalSurface({
  festivalTheme,
  sendBurstNonce,
}: ComposerFestivalSurfaceProps) {
  const uid = useId().replace(/:/g, '');
  if (festivalTheme === 'none') return null;

  return (
    <>
      <div
        aria-hidden="true"
        className="buddy-composer-surface-inner pointer-events-none absolute inset-0 z-0 overflow-hidden rounded-[inherit]"
      >
        <InnerMaterialTexture festivalTheme={festivalTheme} uid={uid} />
        <div className="buddy-composer-focus-sheen pointer-events-none absolute inset-y-0 -left-1/3 w-1/3" />
      </div>

      <FullSpanTopEdgeCrown festivalTheme={festivalTheme} uid={uid} />

      {sendBurstNonce > 0 ? (
        <span
          key={sendBurstNonce}
          aria-hidden="true"
          className="buddy-composer-send-burst pointer-events-none absolute right-3 bottom-3 z-30"
        >
          {SEND_PARTICLES[festivalTheme].map((glyph, index) => (
            <span
              key={index}
              className={`buddy-composer-burst-item buddy-composer-burst-item-${index + 1}`}
            >
              {glyph}
            </span>
          ))}
        </span>
      ) : null}
    </>
  );
});

function InnerMaterialTexture({
  festivalTheme,
  uid,
}: {
  festivalTheme: Exclude<FestivalThemeId, 'none'>;
  uid: string;
}) {
  if (isSeasonalTermTheme(festivalTheme)) {
    return <SeasonalInnerMaterialTexture festivalTheme={festivalTheme} uid={uid} />;
  }

  if (festivalTheme === 'christmas') {
    const frostL = `${uid}-frost-l`;
    const frostR = `${uid}-frost-r`;
    const frostT = `${uid}-frost-t`;
    return (
      <div className="buddy-composer-frost-layer absolute inset-0">
        <div className="buddy-composer-frost-haze absolute inset-0" />
        {/* Bottom-left crystalline frost dendrites */}
        <svg
          viewBox="0 0 210 104"
          className="buddy-composer-frost-fern absolute bottom-0 left-0 h-[82px] w-[166px]"
          fill="none"
        >
          <defs>
            <linearGradient id={frostL} x1="0" y1="1" x2="1" y2="0">
              <stop offset="0%" stopColor="#bae6fd" stopOpacity="0.92" />
              <stop offset="52%" stopColor="#e0f2fe" stopOpacity="0.56" />
              <stop offset="100%" stopColor="#ffffff" stopOpacity="0" />
            </linearGradient>
          </defs>
          <g stroke={`url(#${frostL})`} strokeLinecap="round">
            <path d="M2 102 C22 80, 44 64, 78 44" strokeWidth="1.4" />
            <path d="M14 90 C14 73, 22 58, 34 45" strokeWidth="1.05" />
            <path d="M29 77 C46 72, 62 70, 82 72" strokeWidth="1.05" />
            <path d="M46 64 C52 50, 61 39, 72 30" strokeWidth="0.95" />
            <path d="M60 55 C78 52, 95 55, 112 62" strokeWidth="0.85" />
            <path d="M20 64 C10 58, 5 48, 3 38" strokeWidth="0.8" />
            <path d="M4 100 C34 98, 66 94, 104 99" strokeWidth="1.15" />
            <path d="M54 97 C64 85, 76 80, 90 78" strokeWidth="0.8" />
            <circle cx="78" cy="44" r="1.4" fill="#e0f2fe" stroke="none" opacity="0.72" />
            <circle cx="34" cy="45" r="1.1" fill="#ffffff" stroke="none" opacity="0.7" />
          </g>
        </svg>

        {/* Bottom-right crystalline frost corner */}
        <svg
          viewBox="0 0 184 96"
          className="buddy-composer-frost-fern absolute right-0 bottom-0 h-[74px] w-[142px] -scale-x-100"
          fill="none"
        >
          <defs>
            <linearGradient id={frostR} x1="0" y1="1" x2="1" y2="0">
              <stop offset="0%" stopColor="#bae6fd" stopOpacity="0.88" />
              <stop offset="56%" stopColor="#e0f2fe" stopOpacity="0.48" />
              <stop offset="100%" stopColor="#ffffff" stopOpacity="0" />
            </linearGradient>
          </defs>
          <g stroke={`url(#${frostR})`} strokeLinecap="round">
            <path d="M2 94 C22 76, 44 65, 72 47" strokeWidth="1.3" />
            <path d="M18 78 C20 62, 28 52, 38 42" strokeWidth="1" />
            <path d="M34 70 C50 68, 66 71, 84 75" strokeWidth="0.95" />
            <path d="M48 61 C54 49, 64 41, 74 35" strokeWidth="0.85" />
            <path d="M6 92 C34 90, 64 90, 96 93" strokeWidth="1.05" />
          </g>
        </svg>

        {/* Subtle upper-left frost feather */}
        <svg
          viewBox="0 0 160 70"
          className="buddy-composer-frost-fern absolute top-0 left-0 h-[50px] w-[126px] -scale-y-100"
          fill="none"
        >
          <defs>
            <linearGradient id={frostT} x1="0" y1="1" x2="1" y2="0">
              <stop offset="0%" stopColor="#e0f2fe" stopOpacity="0.72" />
              <stop offset="100%" stopColor="#ffffff" stopOpacity="0" />
            </linearGradient>
          </defs>
          <g stroke={`url(#${frostT})`} strokeLinecap="round">
            <path d="M4 66 C18 52, 36 42, 58 32" strokeWidth="1.1" />
            <path d="M14 55 C16 44, 22 36, 30 28" strokeWidth="0.85" />
            <path d="M28 47 C42 46, 54 49, 68 53" strokeWidth="0.8" />
          </g>
        </svg>
      </div>
    );
  }

  if (festivalTheme === 'new-year') {
    return (
      <div className="buddy-composer-newyear-inner absolute inset-0">
        <div className="buddy-composer-newyear-sheen absolute inset-0" />
        {/* Engraved double-hairline luxury invitation inset frame */}
        <div className="buddy-composer-newyear-inlay pointer-events-none absolute inset-[5px] rounded-[15px]" />
        {/* Bottom-left subtle stepped Art Deco corner tick */}
        <svg
          viewBox="0 0 48 48"
          className="absolute bottom-[5px] left-[5px] size-8 opacity-38"
          fill="none"
        >
          <path d="M4 22 V44 H26 M10 30 V38 H18" stroke="#d97706" strokeWidth="0.95" />
        </svg>
        {/* Bottom-right Art Deco sunburst corner engraving */}
        <svg
          viewBox="0 0 160 80"
          className="absolute right-1 bottom-0.5 h-[62px] w-[124px] opacity-42"
          fill="none"
        >
          <g stroke="#d97706" strokeOpacity="0.46" strokeWidth="0.85">
            <path d="M156 78 L112 42 M156 78 L128 32 M156 78 L142 26 M156 78 L98 56" />
            <path d="M126 78 A30 30 0 0 1 156 48" />
            <path d="M108 78 A48 48 0 0 1 156 30" strokeOpacity="0.28" />
          </g>
          <path
            d="M94 56 L95.5 60 L99.5 61.5 L95.5 63 L94 67 L92.5 63 L88.5 61.5 L92.5 60 Z"
            fill="#f59e0b"
            fillOpacity="0.52"
          />
        </svg>
      </div>
    );
  }

  if (festivalTheme === 'spring-festival') {
    const cloudGrad = `${uid}-cloud-grad`;
    return (
      <div className="buddy-composer-spring-inner absolute inset-0">
        <div className="buddy-composer-spring-glow absolute inset-0" />
        {/* Authentic gold-flecked Xuan paper (洒金宣纸) perimeter shimmer */}
        <svg
          viewBox="0 0 760 110"
          preserveAspectRatio="none"
          className="absolute inset-0 size-full opacity-60"
          fill="none"
        >
          <g fill="#eab308">
            <rect x="24" y="20" width="3.8" height="2.4" transform="rotate(18 24 20)" fillOpacity="0.44" />
            <rect x="64" y="82" width="4.4" height="2.6" transform="rotate(-24 64 82)" fillOpacity="0.36" />
            <rect x="118" y="32" width="2.8" height="2.2" transform="rotate(35 118 32)" fillOpacity="0.3" />
            <rect x="194" y="94" width="3.2" height="2.1" transform="rotate(12 194 94)" fillOpacity="0.26" />
            <rect x="282" y="92" width="3.4" height="2.1" transform="rotate(-16 282 92)" fillOpacity="0.24" />
            <rect x="524" y="90" width="3.8" height="2.4" transform="rotate(28 524 90)" fillOpacity="0.3" />
            <rect x="638" y="28" width="3.2" height="2.2" transform="rotate(-32 638 28)" fillOpacity="0.38" />
            <rect x="698" y="74" width="4.2" height="2.6" transform="rotate(20 698 74)" fillOpacity="0.44" />
            <rect x="732" y="38" width="3" height="2.2" transform="rotate(-16 732 38)" fillOpacity="0.4" />
          </g>
        </svg>

        {/* Bottom-left Huiwen inner corner bracket */}
        <svg
          viewBox="0 0 48 48"
          className="absolute bottom-[5px] left-[5px] size-8 opacity-38"
          fill="none"
        >
          <path d="M4 18 V44 H30 M10 26 V38 H22" stroke="#dc2626" strokeWidth="1.15" />
        </svg>

        {/* Delicate embossed auspicious clouds in bottom-right */}
        <svg
          viewBox="0 0 180 84"
          className="absolute right-1 bottom-0.5 h-[62px] w-[138px] opacity-40"
          fill="none"
        >
          <defs>
            <linearGradient id={cloudGrad} x1="0" y1="0" x2="1" y2="1">
              <stop offset="0%" stopColor="#f59e0b" stopOpacity="0.72" />
              <stop offset="100%" stopColor="#dc2626" stopOpacity="0.38" />
            </linearGradient>
          </defs>
          <path
            d="M42 72c9-11 24-11 32-2 6-9 20-10 28-2 8-8 22-5 27 4 9-3 19 2 20 11H34c1-5 4-8 8-11Z"
            stroke={`url(#${cloudGrad})`}
            strokeWidth="1.25"
          />
          <path
            d="M74 70c5-6 13-6 17 0 5-5 13-4 16 2"
            stroke={`url(#${cloudGrad})`}
            strokeWidth="1"
          />
        </svg>
      </div>
    );
  }

  if (festivalTheme === 'dragon-boat') {
    return (
      <div className="buddy-composer-dragon-inner absolute inset-0">
        <div className="buddy-composer-dragon-mist absolute inset-0" />
        {/* Song celadon ink-wash bamboo silhouette & water ripples */}
        <svg
          viewBox="0 0 210 86"
          className="absolute right-0 bottom-0 h-[68px] w-[166px] opacity-40"
          fill="none"
        >
          <path
            d="M174 82 C164 56, 168 30, 190 8"
            stroke="#15803d"
            strokeOpacity="0.52"
            strokeWidth="1.35"
            strokeLinecap="round"
          />
          <path
            d="M168 56 C150 49, 136 51, 120 59 C136 62, 154 61, 168 56Z"
            fill="#16a34a"
            fillOpacity="0.24"
          />
          <path
            d="M172 36 C154 27, 140 28, 126 35 C142 40, 158 40, 172 36Z"
            fill="#0d9488"
            fillOpacity="0.22"
          />
          <ellipse cx="82" cy="74" rx="36" ry="5.5" stroke="#10b981" strokeOpacity="0.3" strokeWidth="1" />
          <ellipse cx="82" cy="74" rx="19" ry="2.8" stroke="#10b981" strokeOpacity="0.22" strokeWidth="0.9" />
        </svg>
      </div>
    );
  }

  // World Cup: precision-mowed turf sheen + tactical pitch linework + twin stadium floodlights
  return (
    <div className="buddy-composer-worldcup-inner absolute inset-0">
      <div className="buddy-composer-worldcup-pitch absolute inset-0" />
      <div className="buddy-composer-worldcup-lights absolute inset-0" />
      <svg
        viewBox="0 0 760 110"
        preserveAspectRatio="none"
        className="absolute inset-0 size-full opacity-32"
        fill="none"
      >
        <circle cx="0" cy="55" r="46" stroke="#10b981" strokeOpacity="0.42" strokeWidth="1" />
        <circle cx="760" cy="55" r="46" stroke="#10b981" strokeOpacity="0.42" strokeWidth="1" />
        <line x1="380" y1="0" x2="380" y2="110" stroke="#10b981" strokeOpacity="0.18" strokeWidth="1" strokeDasharray="4 6" />
        <circle cx="380" cy="55" r="24" stroke="#10b981" strokeOpacity="0.16" strokeWidth="0.9" />
      </svg>
    </div>
  );
}

/**
 * Continuous 100%-width top-edge architectural crown for the Composer card.
 * Combines a seamless edge-to-edge structural substrate with 1:1 non-distorted
 * corner, quarter-span (`27%` / `73%`), and center focal ornaments so the entire
 * 760px long edge reads as one cohesive sculpted piece at every viewport width.
 */
function FullSpanTopEdgeCrown({
  festivalTheme,
  uid,
}: {
  festivalTheme: Exclude<FestivalThemeId, 'none'>;
  uid: string;
}) {
  if (isSeasonalTermTheme(festivalTheme)) {
    return <SeasonalTopEdgeCrown festivalTheme={festivalTheme} uid={uid} />;
  }

  if (festivalTheme === 'christmas') {
    const spanSnow = `${uid}-span-snow`;
    const leftSnow = `${uid}-left-snow`;
    const leftIce = `${uid}-left-ice`;
    const qIceL = `${uid}-q-icel`;
    const qIceR = `${uid}-q-icer`;
    const midIce = `${uid}-mid-ice`;
    const rightSnow = `${uid}-right-snow`;
    const rightIce = `${uid}-right-ice`;
    const bulbGlow = `${uid}-bulb-glow`;

    return (
      <div
        aria-hidden="true"
        data-composer-crown="christmas"
        className="buddy-composer-crown pointer-events-none absolute inset-x-0 top-0 z-20"
      >
        <div className="buddy-composer-snow-strip pointer-events-none absolute -top-7 right-3 left-3 h-8 overflow-hidden">
          {MINI_SNOWFLAKES.map((flake, idx) => (
            <span
              key={idx}
              className="buddy-composer-flake"
              style={
                {
                  left: flake.left,
                  width: `${flake.size}px`,
                  height: `${flake.size}px`,
                  '--flake-delay': flake.delay,
                  '--flake-duration': flake.duration,
                  '--flake-drift': flake.drift,
                } as React.CSSProperties
              }
            />
          ))}
        </div>

        {/* 1. Continuous 100%-width volumetric alpine snowdrift blanket + festooned fairy wire */}
        <svg
          viewBox="0 0 760 22"
          preserveAspectRatio="none"
          className="absolute -top-[10px] right-[4px] left-[4px] h-[22px] w-[calc(100%-8px)]"
          fill="none"
        >
          <defs>
            <linearGradient id={spanSnow} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#ffffff" />
              <stop offset="58%" stopColor="#f0f9ff" />
              <stop offset="100%" stopColor="#bae6fd" />
            </linearGradient>
          </defs>
          <path
            d="M4 13 C58 11, 134 14, 224 12 C320 10, 420 14, 526 12 C620 10, 700 13, 756 14 L756 19 C676 17, 586 20, 492 17 C382 15, 274 20, 166 17 C92 15, 36 18, 4 20 Z"
            fill="#0284c7"
            fillOpacity="0.15"
          />
          <path
            d="M0 16 C8 8, 28 4, 62 4 C112 4, 158 9, 220 7 C286 5, 336 3, 392 6 C452 9, 514 4, 578 6 C638 8, 692 3, 730 5 C746 6, 756 10, 760 16 C734 15, 694 12, 646 14 C584 16, 520 12, 456 14 C390 16, 326 11, 258 14 C190 17, 122 12, 58 15 C30 16, 12 17, 0 18 Z"
            fill={`url(#${spanSnow})`}
          />
          <path
            d="M20 9 C56 4.5, 118 6, 186 8 C264 10, 326 4.5, 392 7 C462 9.5, 532 5, 606 7 C662 8.5, 708 4.5, 742 9"
            stroke="#ffffff"
            strokeWidth="1.45"
            strokeLinecap="round"
          />
          <path
            d="M28 12 Q104 18 182 11 Q266 17 346 10 Q428 17 512 11 Q594 17 672 11 Q708 15 734 12"
            stroke="#d97706"
            strokeOpacity="0.34"
            strokeWidth="0.85"
          />
        </svg>

        {/* 2. Left Shoulder 1:1 — Frosted Nordic spruce sprig + glossy holly berries + icicle */}
        <svg
          viewBox="0 0 156 38"
          className="absolute -top-[12px] left-[4px] h-[38px] w-[156px]"
          fill="none"
        >
          <defs>
            <linearGradient id={leftSnow} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#ffffff" />
              <stop offset="72%" stopColor="#eff8ff" />
              <stop offset="100%" stopColor="#bae6fd" />
            </linearGradient>
            <linearGradient id={leftIce} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#e0f2fe" stopOpacity="0.96" />
              <stop offset="100%" stopColor="#38bdf8" stopOpacity="0.34" />
            </linearGradient>
          </defs>
          <path
            d="M1 22 C4 12, 16 5, 34 4 C54 3, 72 8, 96 8 C114 8, 128 10, 144 12 L144 16 C118 17, 94 14, 68 16 C44 18, 22 16, 4 26 Z"
            fill={`url(#${leftSnow})`}
          />
          <g transform="translate(8, 3)">
            <path d="M2 12 C12 5, 24 2, 38 5 C28 10, 16 12, 2 12 Z" fill="#15803d" />
            <path d="M6 14 C18 11, 30 12, 42 17 C29 19, 17 17, 6 14 Z" fill="#166534" />
            <path d="M12 7 L24 5 M18 13 L31 14" stroke="#dcfce7" strokeOpacity="0.54" strokeWidth="0.8" strokeLinecap="round" />
            <circle cx="14" cy="10" r="3" fill="#dc2626" />
            <circle cx="13" cy="9" r="0.95" fill="#fecaca" />
            <circle cx="20.5" cy="12" r="2.6" fill="#ef4444" />
            <circle cx="19.6" cy="11.1" r="0.8" fill="#fecaca" />
            <circle cx="16.5" cy="15" r="2.2" fill="#b91c1c" />
          </g>
          <path d="M32 18 L37 18 L34.5 34 Z" fill={`url(#${leftIce})`} />
          <path d="M33.8 19 L34.5 30" stroke="#ffffff" strokeOpacity="0.88" strokeWidth="0.7" strokeLinecap="round" />
          <g className="buddy-composer-fairy-glow">
            <circle cx="102" cy="15" r="6" fill="#fbbf24" fillOpacity="0.28" />
            <circle cx="102" cy="15" r="2.1" fill="#fef3c7" />
          </g>
        </svg>

        {/* 3. Quarter-left 1:1 — Frosted micro-pine twig + crystal icicle + warm fairy bokeh */}
        <svg
          viewBox="0 0 76 34"
          className="absolute -top-[10px] left-[27%] h-[34px] w-[76px] -translate-x-1/2 max-md:hidden"
          fill="none"
        >
          <defs>
            <linearGradient id={qIceL} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#e0f2fe" stopOpacity="0.94" />
              <stop offset="100%" stopColor="#38bdf8" stopOpacity="0.3" />
            </linearGradient>
          </defs>
          <path d="M10 10 C20 5, 32 5, 42 8 C32 11, 20 12, 10 10 Z" fill="#15803d" fillOpacity="0.82" />
          <circle cx="24" cy="8.5" r="1.8" fill="#dc2626" />
          <path d="M46 13 L50 13 L48 27 Z" fill={`url(#${qIceL})`} />
          <g className="buddy-composer-fairy-glow">
            <circle cx="60" cy="13" r="5.5" fill="#fbbf24" fillOpacity="0.3" />
            <circle cx="60" cy="13" r="1.9" fill="#fef9c3" />
          </g>
        </svg>

        {/* 4. Center Span 1:1 — Sculpted fairy bokeh + crystal icicles + holly crest + snow star */}
        <svg
          viewBox="0 0 220 36"
          className="absolute -top-[11px] left-1/2 h-[36px] w-[220px] -translate-x-1/2 max-sm:hidden"
          fill="none"
        >
          <defs>
            <linearGradient id={midIce} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#e0f2fe" stopOpacity="0.94" />
              <stop offset="100%" stopColor="#38bdf8" stopOpacity="0.3" />
            </linearGradient>
            <radialGradient id={bulbGlow} cx="50%" cy="50%" r="50%">
              <stop offset="0%" stopColor="#fef9c3" stopOpacity="0.96" />
              <stop offset="48%" stopColor="#fbbf24" stopOpacity="0.44" />
              <stop offset="100%" stopColor="#fbbf24" stopOpacity="0" />
            </radialGradient>
          </defs>
          <path d="M44 15 L49 15 L46.5 30 Z" fill={`url(#${midIce})`} />
          <path d="M45.8 16 L46.5 26" stroke="#ffffff" strokeOpacity="0.82" strokeWidth="0.65" strokeLinecap="round" />
          <path d="M172 15 L177 15 L174.5 28 Z" fill={`url(#${midIce})`} />
          <g className="buddy-composer-fairy-glow">
            <circle cx="22" cy="15" r="6.5" fill={`url(#${bulbGlow})`} />
            <circle cx="22" cy="15" r="2" fill="#fef9c3" />
            <circle cx="110" cy="12" r="7.5" fill={`url(#${bulbGlow})`} />
            <circle cx="110" cy="12" r="2.2" fill="#ffffff" />
            <circle cx="198" cy="15" r="6.5" fill={`url(#${bulbGlow})`} />
            <circle cx="198" cy="15" r="2" fill="#fde68a" />
          </g>
          {/* Miniature pine & holly centerpiece */}
          <path d="M84 9 C92 4, 102 3, 110 7 C102 10, 92 11, 84 9 Z" fill="#15803d" fillOpacity="0.86" />
          <path d="M136 9 C128 4, 118 3, 110 7 C118 10, 128 11, 136 9 Z" fill="#166534" fillOpacity="0.86" />
          <circle cx="107.5" cy="7.5" r="2.1" fill="#dc2626" />
          <circle cx="112.5" cy="8.2" r="1.9" fill="#ef4444" />
          <circle cx="107" cy="6.8" r="0.65" fill="#fecaca" />
        </svg>

        {/* 5. Quarter-right 1:1 — Etched snow crystal + warm bokeh + slender icicle */}
        <svg
          viewBox="0 0 76 34"
          className="absolute -top-[10px] right-[27%] h-[34px] w-[76px] translate-x-1/2 max-md:hidden"
          fill="none"
        >
          <defs>
            <linearGradient id={qIceR} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#e0f2fe" stopOpacity="0.94" />
              <stop offset="100%" stopColor="#38bdf8" stopOpacity="0.3" />
            </linearGradient>
          </defs>
          <g stroke="#38bdf8" strokeOpacity="0.72" strokeWidth="0.9" strokeLinecap="round">
            <path d="M22 4 V12 M18 8 H26 M19.2 5.2 L24.8 10.8 M24.8 5.2 L19.2 10.8" />
          </g>
          <path d="M44 13 L48 13 L46 26 Z" fill={`url(#${qIceR})`} />
          <g className="buddy-composer-fairy-glow">
            <circle cx="62" cy="14" r="5.5" fill="#fbbf24" fillOpacity="0.3" />
            <circle cx="62" cy="14" r="1.9" fill="#fde68a" />
          </g>
        </svg>

        {/* 6. Right Shoulder 1:1 — Curled snow cap + beveled icicle trio + crystal snowflake */}
        <svg
          viewBox="0 0 166 40"
          className="absolute -top-[12px] right-[4px] h-[40px] w-[166px]"
          fill="none"
        >
          <defs>
            <linearGradient id={rightSnow} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#ffffff" />
              <stop offset="72%" stopColor="#eff8ff" />
              <stop offset="100%" stopColor="#bae6fd" />
            </linearGradient>
            <linearGradient id={rightIce} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#e0f2fe" stopOpacity="0.96" />
              <stop offset="100%" stopColor="#38bdf8" stopOpacity="0.34" />
            </linearGradient>
          </defs>
          <path
            d="M16 12 C42 10, 74 7, 108 6 C134 5, 156 10, 164 23 C154 19, 136 16, 112 16 C82 16, 48 17, 16 16 Z"
            fill={`url(#${rightSnow})`}
          />
          <path
            d="M66 9 C96 8, 128 6, 148 11 C154 13, 158 16, 161 19"
            stroke="#ffffff"
            strokeWidth="1.4"
            strokeLinecap="round"
          />
          <path d="M98 15 L104 15 L101 30 Z" fill={`url(#${rightIce})`} />
          <path d="M118 15 L125 15 L121.5 36 Z" fill={`url(#${rightIce})`} />
          <path d="M134 16 L139 16 L136.5 28 Z" fill={`url(#${rightIce})`} />
          <path d="M120.5 16.5 L121.5 31" stroke="#ffffff" strokeOpacity="0.9" strokeWidth="0.75" strokeLinecap="round" />
          <g stroke="#38bdf8" strokeOpacity="0.78" strokeWidth="1" strokeLinecap="round">
            <path d="M144 3 V13 M139 8 H149 M140.5 4.5 L147.5 11.5 M147.5 4.5 L140.5 11.5" />
          </g>
          <circle cx="144" cy="8" r="1.4" fill="#ffffff" />
          <g className="buddy-composer-fairy-glow">
            <circle cx="54" cy="14" r="6" fill="#fbbf24" fillOpacity="0.28" />
            <circle cx="54" cy="14" r="2" fill="#fef3c7" />
          </g>
        </svg>
      </div>
    );
  }

  if (festivalTheme === 'new-year') {
    const railGold = `${uid}-ny-rail`;
    const leftGold = `${uid}-ny-lgold`;
    const qGoldL = `${uid}-ny-qgl`;
    const midGold = `${uid}-ny-mgold`;
    const qGoldR = `${uid}-ny-qgr`;
    const rightGold = `${uid}-ny-rgold`;

    return (
      <div
        aria-hidden="true"
        data-composer-crown="new-year"
        className="buddy-composer-crown pointer-events-none absolute inset-x-0 top-0 z-20"
      >
        {/* 1. Full-span Art Deco triple-tier brushed champagne-gold & sapphire bezel rail */}
        <svg
          viewBox="0 0 760 14"
          preserveAspectRatio="none"
          className="absolute -top-[5px] right-[18px] left-[18px] h-[14px] w-[calc(100%-36px)]"
          fill="none"
        >
          <defs>
            <linearGradient id={railGold} x1="0" y1="0" x2="1" y2="0">
              <stop offset="0%" stopColor="#b45309" stopOpacity="0.78" />
              <stop offset="22%" stopColor="#fde68a" stopOpacity="0.96" />
              <stop offset="50%" stopColor="#f59e0b" stopOpacity="0.98" />
              <stop offset="78%" stopColor="#fde68a" stopOpacity="0.96" />
              <stop offset="100%" stopColor="#b45309" stopOpacity="0.78" />
            </linearGradient>
          </defs>
          <rect x="0" y="3.5" width="760" height="2.2" rx="1" fill={`url(#${railGold})`} />
          <rect x="0" y="6" width="760" height="1.35" fill="#1e3a8a" fillOpacity="0.56" />
          <rect x="0" y="7.8" width="760" height="1" fill={`url(#${railGold})`} fillOpacity="0.78" />
          <line x1="10" y1="4.6" x2="750" y2="4.6" stroke="#ffffff" strokeOpacity="0.45" strokeWidth="0.6" strokeDasharray="3 18" />
        </svg>

        {/* 2. Left 1:1 Stepped Art Deco corner clasp */}
        <svg
          viewBox="0 0 116 32"
          className="absolute -top-[6px] left-[2px] h-[32px] w-[116px]"
          fill="none"
        >
          <defs>
            <linearGradient id={leftGold} x1="0" y1="0" x2="1" y2="1">
              <stop offset="0%" stopColor="#fef08a" />
              <stop offset="55%" stopColor="#f59e0b" />
              <stop offset="100%" stopColor="#b45309" />
            </linearGradient>
          </defs>
          <path
            d="M1 24 C1 12, 10 5, 22 5 H86 L80 9 H23 C13 9, 6 15, 6 24 Z"
            fill={`url(#${leftGold})`}
          />
          <path
            d="M16 5 H54 L48 2 H22 Z"
            fill="#1e3a8a"
            fillOpacity="0.82"
            stroke="#fde68a"
            strokeWidth="0.65"
          />
          <rect x="92" y="3.5" width="5.5" height="5.5" transform="rotate(45 94.75 6.25)" fill={`url(#${leftGold})`} />
        </svg>

        {/* 3. Quarter-left 1:1 Art Deco miniature fan inlay */}
        <svg
          viewBox="0 0 68 20"
          className="absolute -top-[10px] left-[26%] h-[20px] w-[68px] -translate-x-1/2 max-md:hidden"
          fill="none"
        >
          <defs>
            <linearGradient id={qGoldL} x1="0" y1="0" x2="1" y2="1">
              <stop offset="0%" stopColor="#fef9c3" />
              <stop offset="100%" stopColor="#d97706" />
            </linearGradient>
          </defs>
          <path d="M16 10 A18 18 0 0 1 52 10 Z" fill="#1e3a8a" fillOpacity="0.72" stroke={`url(#${qGoldL})`} strokeWidth="0.85" />
          <path d="M34 10 L26 4 M34 10 L34 2 M34 10 L42 4" stroke="#fde68a" strokeOpacity="0.78" strokeWidth="0.75" />
          <circle cx="34" cy="9.5" r="1.8" fill="#fef9c3" />
        </svg>

        {/* 4. Center 1:1 Sculptural Art Deco Sunburst Fan & 8-Point Starburst Crown */}
        <svg
          viewBox="0 0 240 30"
          className="absolute -top-[14px] left-1/2 h-[30px] w-[240px] -translate-x-1/2"
          fill="none"
        >
          <defs>
            <linearGradient id={midGold} x1="0" y1="0" x2="1" y2="1">
              <stop offset="0%" stopColor="#fef9c3" />
              <stop offset="48%" stopColor="#f59e0b" />
              <stop offset="100%" stopColor="#b45309" />
            </linearGradient>
          </defs>
          <path
            d="M44 15 H196 L186 11 H54 Z"
            fill="#1e3a8a"
            fillOpacity="0.84"
            stroke={`url(#${midGold})`}
            strokeWidth="0.9"
          />
          <path d="M78 11 H162 L152 7 H88 Z" fill={`url(#${midGold})`} fillOpacity="0.92" />
          <g stroke={`url(#${midGold})`} strokeOpacity="0.78" strokeWidth="0.9" strokeLinecap="round">
            <path d="M120 13 L100 5 M120 13 L109 2.5 M120 13 L131 2.5 M120 13 L140 5" />
          </g>
          <g className="buddy-composer-ornament-pulse">
            <path
              d="M120 1.5 L122.4 9.2 L130 11.5 L122.4 13.8 L120 21.5 L117.6 13.8 L110 11.5 L117.6 9.2 Z"
              fill={`url(#${midGold})`}
              stroke="#fef9c3"
              strokeWidth="0.65"
            />
            <circle cx="120" cy="11.5" r="2.2" fill="#ffffff" fillOpacity="0.92" />
          </g>
          <path d="M22 10 L23.4 13.4 L26.8 14.8 L23.4 16.2 L22 19.6 L20.6 16.2 L17.2 14.8 L20.6 13.4 Z" fill="#fde047" />
          <path d="M218 10 L219.4 13.4 L222.8 14.8 L219.4 16.2 L218 19.6 L216.6 16.2 L213.2 14.8 L216.6 13.4 Z" fill="#fde047" />
          <circle cx="64" cy="13" r="1.4" fill="#fef08a" />
          <circle cx="176" cy="13" r="1.4" fill="#fef08a" />
        </svg>

        {/* 5. Quarter-right 1:1 Art Deco miniature fan inlay */}
        <svg
          viewBox="0 0 68 20"
          className="absolute -top-[10px] right-[26%] h-[20px] w-[68px] translate-x-1/2 max-md:hidden"
          fill="none"
        >
          <defs>
            <linearGradient id={qGoldR} x1="0" y1="0" x2="1" y2="1">
              <stop offset="0%" stopColor="#fef9c3" />
              <stop offset="100%" stopColor="#d97706" />
            </linearGradient>
          </defs>
          <path d="M16 10 A18 18 0 0 1 52 10 Z" fill="#1e3a8a" fillOpacity="0.72" stroke={`url(#${qGoldR})`} strokeWidth="0.85" />
          <path d="M34 10 L26 4 M34 10 L34 2 M34 10 L42 4" stroke="#fde68a" strokeOpacity="0.78" strokeWidth="0.75" />
          <circle cx="34" cy="9.5" r="1.8" fill="#fef9c3" />
        </svg>

        {/* 6. Right 1:1 Stepped Art Deco corner clasp */}
        <svg
          viewBox="0 0 116 32"
          className="absolute -top-[6px] right-[2px] h-[32px] w-[116px]"
          fill="none"
        >
          <defs>
            <linearGradient id={rightGold} x1="1" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#fef08a" />
              <stop offset="55%" stopColor="#f59e0b" />
              <stop offset="100%" stopColor="#b45309" />
            </linearGradient>
          </defs>
          <path
            d="M115 24 C115 12, 106 5, 94 5 H30 L36 9 H93 C103 9, 110 15, 110 24 Z"
            fill={`url(#${rightGold})`}
          />
          <path
            d="M100 5 H62 L68 2 H94 Z"
            fill="#1e3a8a"
            fillOpacity="0.82"
            stroke="#fde68a"
            strokeWidth="0.65"
          />
          <rect x="18.5" y="3.5" width="5.5" height="5.5" transform="rotate(45 21.25 6.25)" fill={`url(#${rightGold})`} />
        </svg>
      </div>
    );
  }

  if (festivalTheme === 'spring-festival') {
    const beamGold = `${uid}-sf-beam`;
    const leftGold = `${uid}-sf-lgold`;
    const midGold = `${uid}-sf-mgold`;
    const qGoldR = `${uid}-sf-qgr`;
    const rightGold = `${uid}-sf-rgold`;
    const lanternGrad = `${uid}-sf-lantern`;

    return (
      <div
        aria-hidden="true"
        data-composer-crown="spring-festival"
        className="buddy-composer-crown pointer-events-none absolute inset-x-0 top-0 z-20"
      >
        {/* 1. Continuous 100%-width cinnabar-and-gold lacquer scroll cornice */}
        <svg
          viewBox="0 0 760 16"
          preserveAspectRatio="none"
          className="absolute -top-[6px] right-[16px] left-[16px] h-[16px] w-[calc(100%-32px)]"
          fill="none"
        >
          <defs>
            <linearGradient id={beamGold} x1="0" y1="0" x2="1" y2="0">
              <stop offset="0%" stopColor="#b45309" />
              <stop offset="20%" stopColor="#fde047" />
              <stop offset="50%" stopColor="#f59e0b" />
              <stop offset="80%" stopColor="#fde047" />
              <stop offset="100%" stopColor="#b45309" />
            </linearGradient>
          </defs>
          <rect x="0" y="4.5" width="760" height="4.2" rx="1.2" fill="#b91c1c" fillOpacity="0.9" />
          <rect x="0" y="3.6" width="760" height="1.3" fill={`url(#${beamGold})`} />
          <rect x="0" y="8.4" width="760" height="1.1" fill={`url(#${beamGold})`} fillOpacity="0.86" />
          <path
            d="M12 6.6 Q36 4.4 60 6.6 T108 6.6 T156 6.6 T204 6.6 T252 6.6 T300 6.6 T348 6.6 T396 6.6 T444 6.6 T492 6.6 T540 6.6 T588 6.6 T636 6.6 T684 6.6 T748 6.6"
            stroke="#fef08a"
            strokeOpacity="0.48"
            strokeWidth="0.9"
          />
        </svg>

        {/* 2. Left 1:1 Huiwen gilded corner clasp + blooming winter plum branch */}
        <svg
          viewBox="0 0 198 40"
          className="absolute -top-[14px] left-[2px] h-[40px] w-[198px]"
          fill="none"
        >
          <defs>
            <linearGradient id={leftGold} x1="0" y1="0" x2="1" y2="1">
              <stop offset="0%" stopColor="#fef08a" />
              <stop offset="55%" stopColor="#f59e0b" />
              <stop offset="100%" stopColor="#b45309" />
            </linearGradient>
          </defs>
          <path
            d="M1 32 C1 19, 10 12, 22 12 H72 V17 H23 C14 17, 7 22, 7 32 Z"
            fill="#b91c1c"
            stroke={`url(#${leftGold})`}
            strokeWidth="1.05"
          />
          <path d="M12 24 C12 19, 16 16, 22 16 H44 V19 H22" stroke="#fde047" strokeOpacity="0.72" strokeWidth="0.8" />
          <path
            d="M18 15 C54 14, 102 9, 152 13 C168 14, 180 11, 192 6"
            stroke="#5c1313"
            strokeWidth="1.8"
            strokeLinecap="round"
          />
          <path d="M76 12 C90 6, 104 4, 118 5" stroke="#5c1313" strokeWidth="1.2" strokeLinecap="round" />
          {[
            { cx: 56, cy: 12, s: 0.96 },
            { cx: 104, cy: 6.5, s: 0.86 },
            { cx: 142, cy: 13, s: 0.92 },
            { cx: 178, cy: 9, s: 0.74 },
          ].map((b, idx) => (
            <g key={idx} transform={`translate(${b.cx}, ${b.cy}) scale(${b.s})`}>
              <circle cx="0" cy="-3.6" r="2.7" fill="#ef4444" />
              <circle cx="3.4" cy="-1.1" r="2.7" fill="#dc2626" />
              <circle cx="2.1" cy="2.9" r="2.7" fill="#ef4444" />
              <circle cx="-2.1" cy="2.9" r="2.7" fill="#dc2626" />
              <circle cx="-3.4" cy="-1.1" r="2.7" fill="#f87171" />
              <circle cx="0" cy="0" r="1.5" fill="#fef08a" />
            </g>
          ))}
        </svg>

        {/* 3. Center 1:1 Sculpted Gilded Ruyi Auspicious Cloud Medallion */}
        <svg
          viewBox="0 0 156 26"
          className="absolute -top-[12px] left-1/2 h-[26px] w-[156px] -translate-x-1/2 max-sm:hidden"
          fill="none"
        >
          <defs>
            <linearGradient id={midGold} x1="0" y1="0" x2="1" y2="1">
              <stop offset="0%" stopColor="#fef9c3" />
              <stop offset="52%" stopColor="#f59e0b" />
              <stop offset="100%" stopColor="#b45309" />
            </linearGradient>
          </defs>
          <path
            d="M16 14 C28 14, 34 7, 46 8 C54 9, 58 13, 68 11 C72 5, 84 5, 88 11 C98 13, 102 9, 110 8 C122 7, 128 14, 140 14 C126 17, 106 16, 88 16 L78 19.5 L68 16 C50 16, 30 17, 16 14 Z"
            fill="#b91c1c"
            stroke={`url(#${midGold})`}
            strokeWidth="1.2"
          />
          <circle cx="78" cy="11.5" r="3.6" fill={`url(#${midGold})`} />
          <rect x="76.3" y="9.8" width="3.4" height="3.4" transform="rotate(45 78 11.5)" fill="#991b1b" />
        </svg>

        {/* 4. Quarter-right 1:1 Delicate gilded plum bud & ruyi scroll accent */}
        <svg
          viewBox="0 0 84 24"
          className="absolute -top-[11px] right-[26%] h-[24px] w-[84px] translate-x-1/2 max-md:hidden"
          fill="none"
        >
          <defs>
            <linearGradient id={qGoldR} x1="0" y1="0" x2="1" y2="1">
              <stop offset="0%" stopColor="#fef08a" />
              <stop offset="100%" stopColor="#d97706" />
            </linearGradient>
          </defs>
          <path d="M12 12 C26 9, 44 9, 64 12" stroke="#5c1313" strokeWidth="1.35" strokeLinecap="round" />
          <g transform="translate(34, 9) scale(0.75)">
            <circle cx="0" cy="-3.4" r="2.5" fill="#ef4444" />
            <circle cx="3.2" cy="-1" r="2.5" fill="#dc2626" />
            <circle cx="2" cy="2.7" r="2.5" fill="#ef4444" />
            <circle cx="-2" cy="2.7" r="2.5" fill="#dc2626" />
            <circle cx="-3.2" cy="-1" r="2.5" fill="#f87171" />
            <circle cx="0" cy="0" r="1.4" fill="#fef08a" />
          </g>
          <circle cx="56" cy="10.5" r="2.1" fill={`url(#${qGoldR})`} />
        </svg>

        {/* 5. Right 1:1 Huiwen corner clasp + suspended swaying 3D silk palace lantern */}
        <svg
          viewBox="0 0 124 48"
          className="absolute -top-[8px] right-[2px] h-[48px] w-[124px]"
          fill="none"
        >
          <defs>
            <linearGradient id={rightGold} x1="1" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#fef08a" />
              <stop offset="55%" stopColor="#f59e0b" />
              <stop offset="100%" stopColor="#b45309" />
            </linearGradient>
            <radialGradient id={lanternGrad} cx="38%" cy="32%" r="68%">
              <stop offset="0%" stopColor="#fecaca" />
              <stop offset="42%" stopColor="#ef4444" />
              <stop offset="100%" stopColor="#991b1b" />
            </radialGradient>
          </defs>
          <path
            d="M123 26 C123 13, 114 6, 102 6 H50 V11 H101 C110 11, 117 16, 117 26 Z"
            fill="#b91c1c"
            stroke={`url(#${rightGold})`}
            strokeWidth="1.05"
          />
          <g className="buddy-composer-ornament-sway buddy-composer-lantern-pendulum">
            <g transform="translate(76, 8)">
              <line x1="13" y1="0" x2="13" y2="5.5" stroke={`url(#${rightGold})`} strokeWidth="1.2" />
              <ellipse cx="13" cy="15.5" rx="10" ry="8.5" fill={`url(#${lanternGrad})`} stroke="#991b1b" strokeWidth="0.7" />
              <ellipse cx="13" cy="15.5" rx="5" ry="8.3" stroke="#fecaca" strokeOpacity="0.48" strokeWidth="0.85" />
              <rect x="8.5" y="6" width="9" height="2.4" rx="1" fill={`url(#${rightGold})`} />
              <rect x="9" y="23" width="8" height="2.2" rx="1" fill={`url(#${rightGold})`} />
              <line x1="13" y1="25.5" x2="13" y2="36" stroke="#dc2626" strokeWidth="1.6" strokeLinecap="round" />
              <line x1="10.8" y1="26" x2="10.2" y2="33" stroke="#f59e0b" strokeWidth="0.85" strokeLinecap="round" />
              <line x1="15.2" y1="26" x2="15.8" y2="33" stroke="#f59e0b" strokeWidth="0.85" strokeLinecap="round" />
            </g>
          </g>
        </svg>
      </div>
    );
  }

  if (festivalTheme === 'dragon-boat') {
    const stemGrad = `${uid}-db-stem`;
    const leftLeaf = `${uid}-db-lleaf`;
    const qLeafL = `${uid}-db-qll`;
    const midLeaf = `${uid}-db-mleaf`;
    const qLeafR = `${uid}-db-qlr`;
    const rightLeaf = `${uid}-db-rleaf`;

    return (
      <div
        aria-hidden="true"
        data-composer-crown="dragon-boat"
        className="buddy-composer-crown pointer-events-none absolute inset-x-0 top-0 z-20"
      >
        {/* 1. Continuous 100%-width slender celadon bamboo culm & braided 5-color silk longevity rim */}
        <svg
          viewBox="0 0 760 16"
          preserveAspectRatio="none"
          className="absolute -top-[6px] right-[16px] left-[16px] h-[16px] w-[calc(100%-32px)]"
          fill="none"
        >
          <defs>
            <linearGradient id={stemGrad} x1="0" y1="0" x2="1" y2="0">
              <stop offset="0%" stopColor="#15803d" />
              <stop offset="28%" stopColor="#22c55e" />
              <stop offset="52%" stopColor="#10b981" />
              <stop offset="76%" stopColor="#22c55e" />
              <stop offset="100%" stopColor="#0f766e" />
            </linearGradient>
          </defs>
          <path
            d="M0 7.5 C110 6.2, 230 8.5, 380 7.2 C530 6, 650 8.2, 760 7.4"
            stroke={`url(#${stemGrad})`}
            strokeWidth="3.2"
            strokeLinecap="round"
          />
          <path
            d="M14 6.6 C140 5.6, 260 7.6, 380 6.4 C520 5.4, 640 7.2, 746 6.5"
            stroke="#dcfce7"
            strokeOpacity="0.68"
            strokeWidth="0.85"
            strokeLinecap="round"
          />
          <g stroke="#14532d" strokeOpacity="0.62" strokeWidth="1.2">
            <line x1="152" y1="5" x2="152" y2="10" />
            <line x1="304" y1="5" x2="304" y2="10" />
            <line x1="456" y1="5" x2="456" y2="10" />
            <line x1="608" y1="5" x2="608" y2="10" />
          </g>
          <path
            d="M90 7.5 Q120 4.5 150 7.5 T210 7.5 T270 7.5 T330 7.5 T390 7.5 T450 7.5 T510 7.5 T570 7.5 T630 7.5 T670 7.5"
            stroke="#facc15"
            strokeOpacity="0.72"
            strokeWidth="0.95"
            strokeDasharray="10 6"
          />
          <path
            d="M105 7.5 Q135 10.2 165 7.5 T225 7.5 T285 7.5 T345 7.5 T405 7.5 T465 7.5 T525 7.5 T585 7.5 T645 7.5"
            stroke="#ef4444"
            strokeOpacity="0.48"
            strokeWidth="0.8"
            strokeDasharray="6 12"
          />
        </svg>

        {/* 2. Left 1:1 Cascading reed leaves + morning dewdrops + sculpted reed zongzi charm */}
        <svg
          viewBox="0 0 164 40"
          className="absolute -top-[14px] left-[4px] h-[40px] w-[164px]"
          fill="none"
        >
          <defs>
            <linearGradient id={leftLeaf} x1="0" y1="0" x2="1" y2="1">
              <stop offset="0%" stopColor="#86efac" />
              <stop offset="52%" stopColor="#22c55e" />
              <stop offset="100%" stopColor="#15803d" />
            </linearGradient>
          </defs>
          <path d="M2 27 C14 14, 42 7, 78 13 C56 20, 26 24, 2 27 Z" fill={`url(#${leftLeaf})`} />
          <path d="M12 23 C30 16, 52 14, 72 15" stroke="#dcfce7" strokeOpacity="0.65" strokeWidth="0.85" />
          <path d="M36 17 C62 8, 92 9, 122 17 C94 21, 64 21, 36 17 Z" fill="#16a34a" fillOpacity="0.88" />
          <path d="M78 16 C102 10, 128 11, 152 18 C128 21, 102 20, 78 16 Z" fill="#0d9488" fillOpacity="0.72" />
          <path d="M40 7 L53 23 L27 23 Z" fill="#15803d" stroke="#86efac" strokeWidth="0.85" />
          <path d="M40 7 L45 23 L27 23 Z" fill="#22c55e" fillOpacity="0.52" />
          <path d="M33 16 L47 16 M40 7 L40 23" stroke="#fef08a" strokeWidth="1.05" />
          <circle cx="88" cy="12" r="2" fill="#ecfdf5" />
          <circle cx="128" cy="14" r="1.5" fill="#d1fae5" />
        </svg>

        {/* 3. Quarter-left 1:1 Organic reed blade & dewdrop bridging smoothly into center */}
        <svg
          viewBox="0 0 88 26"
          className="absolute -top-[11px] left-[27%] h-[26px] w-[88px] -translate-x-1/2 max-md:hidden"
          fill="none"
        >
          <defs>
            <linearGradient id={qLeafL} x1="0" y1="0" x2="1" y2="1">
              <stop offset="0%" stopColor="#86efac" />
              <stop offset="100%" stopColor="#15803d" />
            </linearGradient>
          </defs>
          <path d="M8 13 C26 5, 48 5, 70 12 C50 16, 28 16, 8 13 Z" fill={`url(#${qLeafL})`} fillOpacity="0.84" />
          <circle cx="70" cy="12.5" r="1.7" fill="#ecfdf5" />
        </svg>

        {/* 4. Center 1:1 Asymmetrical airy bamboo leaf sprigs */}
        <svg
          viewBox="0 0 240 30"
          className="absolute -top-[12px] left-1/2 h-[30px] w-[240px] -translate-x-1/2 max-sm:hidden"
          fill="none"
        >
          <defs>
            <linearGradient id={midLeaf} x1="0" y1="0" x2="1" y2="1">
              <stop offset="0%" stopColor="#6ee7b7" />
              <stop offset="58%" stopColor="#16a34a" />
              <stop offset="100%" stopColor="#065f46" />
            </linearGradient>
          </defs>
          <path d="M24 14 C44 6, 68 6, 88 13 C66 17, 44 17, 24 14 Z" fill={`url(#${midLeaf})`} fillOpacity="0.88" />
          <path d="M52 13 C68 5, 86 5, 102 12 C84 15, 68 15, 52 13 Z" fill="#22c55e" fillOpacity="0.78" />
          <path d="M138 13 C158 5, 182 6, 204 14 C182 17, 160 17, 138 13 Z" fill={`url(#${midLeaf})`} fillOpacity="0.86" />
          <path d="M168 13 C186 7, 204 8, 222 15 C204 18, 186 17, 168 13 Z" fill="#10b981" fillOpacity="0.76" />
          <circle cx="118" cy="11.5" r="2.2" fill="#ecfdf5" stroke="#34d399" strokeWidth="0.7" />
          <circle cx="192" cy="9.5" r="1.6" fill="#ecfdf5" />
        </svg>

        {/* 5. Quarter-right 1:1 Slender cascading bamboo sprig */}
        <svg
          viewBox="0 0 88 26"
          className="absolute -top-[11px] right-[27%] h-[26px] w-[88px] translate-x-1/2 max-md:hidden"
          fill="none"
        >
          <defs>
            <linearGradient id={qLeafR} x1="1" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#6ee7b7" />
              <stop offset="100%" stopColor="#0f766e" />
            </linearGradient>
          </defs>
          <path d="M80 13 C62 5, 40 6, 18 13 C38 16, 60 16, 80 13 Z" fill={`url(#${qLeafR})`} fillOpacity="0.82" />
          <circle cx="18" cy="13" r="1.6" fill="#d1fae5" />
        </svg>

        {/* 6. Right 1:1 Sweeping reed tip + embroidered silk herbal sachet */}
        <svg
          viewBox="0 0 132 46"
          className="absolute -top-[10px] right-[4px] h-[46px] w-[132px]"
          fill="none"
        >
          <defs>
            <linearGradient id={rightLeaf} x1="1" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#86efac" />
              <stop offset="55%" stopColor="#16a34a" />
              <stop offset="100%" stopColor="#0f766e" />
            </linearGradient>
          </defs>
          <path d="M128 24 C112 11, 86 6, 52 11 C74 17, 102 20, 128 24 Z" fill={`url(#${rightLeaf})`} />
          <path d="M116 20 C98 14, 78 12, 60 13" stroke="#dcfce7" strokeOpacity="0.6" strokeWidth="0.8" />
          <g className="buddy-composer-ornament-sway buddy-composer-sachet-pendulum">
            <g transform="translate(82, 10)">
              <line x1="11" y1="0" x2="11" y2="4.5" stroke="#facc15" strokeWidth="1.15" />
              <path d="M11 4.5 L20 14 L11 23.5 L2 14 Z" fill="#15803d" stroke="#fde047" strokeWidth="1" />
              <path d="M11 8.5 L15.5 14 L11 19.5 L6.5 14 Z" fill="#22c55e" fillOpacity="0.55" />
              <circle cx="11" cy="14" r="1.9" fill="#fef08a" />
              <line x1="7.8" y1="22.5" x2="6.8" y2="33" stroke="#ef4444" strokeWidth="1.15" strokeLinecap="round" />
              <line x1="9.4" y1="23.5" x2="8.8" y2="35" stroke="#facc15" strokeWidth="1.15" strokeLinecap="round" />
              <line x1="11" y1="23.8" x2="11" y2="36" stroke="#22c55e" strokeWidth="1.15" strokeLinecap="round" />
              <line x1="12.6" y1="23.5" x2="13.2" y2="35" stroke="#3b82f6" strokeWidth="1.15" strokeLinecap="round" />
              <line x1="14.2" y1="22.5" x2="15.2" y2="33" stroke="#f8fafc" strokeWidth="1.15" strokeLinecap="round" />
            </g>
          </g>
        </svg>
      </div>
    );
  }

  // 5. World Cup — Full-Span Championship Stadium Lightbar + Floodlight Pods + Golden Laurel Crown
  const barGold = `${uid}-wc-bar`;
  const leftPod = `${uid}-wc-lpod`;
  const midCup = `${uid}-wc-cup`;
  const rightPod = `${uid}-wc-rpod`;

  return (
    <div
      aria-hidden="true"
      data-composer-crown="world-cup"
      className="buddy-composer-crown pointer-events-none absolute inset-x-0 top-0 z-20"
    >
      {/* 1. Continuous 100%-width carbon-emerald & champagne-gold metallic stadium lightbar */}
      <svg
        viewBox="0 0 760 14"
        preserveAspectRatio="none"
        className="absolute -top-[5px] right-[16px] left-[16px] h-[14px] w-[calc(100%-32px)]"
        fill="none"
      >
        <defs>
          <linearGradient id={barGold} x1="0" y1="0" x2="1" y2="0">
            <stop offset="0%" stopColor="#059669" />
            <stop offset="18%" stopColor="#34d399" />
            <stop offset="38%" stopColor="#fde047" />
            <stop offset="50%" stopColor="#fef9c3" />
            <stop offset="62%" stopColor="#fde047" />
            <stop offset="82%" stopColor="#34d399" />
            <stop offset="100%" stopColor="#059669" />
          </linearGradient>
        </defs>
        <rect x="0" y="4" width="760" height="3.8" rx="1.8" fill="#064e3b" fillOpacity="0.9" />
        <rect x="0" y="5" width="760" height="1.6" rx="0.8" fill={`url(#${barGold})`} />
        <line x1="16" y1="5.8" x2="744" y2="5.8" stroke="#ffffff" strokeOpacity="0.45" strokeWidth="0.6" strokeDasharray="2 20" />
      </svg>

      {/* 2. Left 1:1 Stadium LED Floodlight Pod & Speed Chevrons */}
      <svg
        viewBox="0 0 132 30"
        className="absolute -top-[10px] left-[4px] h-[30px] w-[132px]"
        fill="none"
      >
        <defs>
          <radialGradient id={leftPod} cx="50%" cy="50%" r="50%">
            <stop offset="0%" stopColor="#fef9c3" stopOpacity="0.88" />
            <stop offset="55%" stopColor="#facc15" stopOpacity="0.28" />
            <stop offset="100%" stopColor="#10b981" stopOpacity="0" />
          </radialGradient>
        </defs>
        <ellipse cx="46" cy="11" rx="34" ry="10" fill={`url(#${leftPod})`} />
        <path d="M2 24 C3 14, 11 9, 22 9 H96" stroke="#10b981" strokeWidth="2.2" strokeLinecap="round" />
        <rect x="22" y="5.5" width="48" height="6.2" rx="3" fill="#064e3b" stroke="#facc15" strokeWidth="0.9" />
        <circle cx="32" cy="8.6" r="1.5" fill="#fef9c3" />
        <circle cx="41" cy="8.6" r="1.5" fill="#fef9c3" />
        <circle cx="50" cy="8.6" r="1.5" fill="#fef9c3" />
        <circle cx="59" cy="8.6" r="1.5" fill="#fef9c3" />
        <path d="M84 6 L90 9 L84 12 M92 6 L98 9 L92 12" stroke="#facc15" strokeOpacity="0.84" strokeWidth="1.15" strokeLinecap="round" strokeLinejoin="round" />
      </svg>

      {/* 3. Quarter-left & Quarter-right 1:1 broadcast speed blades */}
      <svg
        viewBox="0 0 56 16"
        className="absolute -top-[7px] left-[27%] h-[16px] w-[56px] -translate-x-1/2 max-md:hidden"
        fill="none"
      >
        <path d="M8 4 L15 7.5 L8 11 M18 4 L25 7.5 L18 11 M28 4 L35 7.5 L28 11" stroke="#34d399" strokeOpacity="0.82" strokeWidth="1.1" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
      <svg
        viewBox="0 0 56 16"
        className="absolute -top-[7px] right-[27%] h-[16px] w-[56px] translate-x-1/2 max-md:hidden"
        fill="none"
      >
        <path d="M48 4 L41 7.5 L48 11 M38 4 L31 7.5 L38 11 M28 4 L21 7.5 L28 11" stroke="#34d399" strokeOpacity="0.82" strokeWidth="1.1" strokeLinecap="round" strokeLinejoin="round" />
      </svg>

      {/* 4. Center 1:1 Sculpted Championship Golden Laurel Wings + Faceted Trophy & Geometric Football */}
      <svg
        viewBox="0 0 216 32"
        className="absolute -top-[14px] left-1/2 h-[32px] w-[216px] -translate-x-1/2"
        fill="none"
      >
        <defs>
          <linearGradient id={midCup} x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stopColor="#fef9c3" />
            <stop offset="52%" stopColor="#eab308" />
            <stop offset="100%" stopColor="#a16207" />
          </linearGradient>
        </defs>
        <path
          d="M36 16 H180 L170 11 H46 Z"
          fill="#064e3b"
          fillOpacity="0.92"
          stroke={`url(#${midCup})`}
          strokeWidth="0.9"
        />
        <g fill={`url(#${midCup})`}>
          <path d="M56 12 C62 8, 70 8, 76 12 C70 13.5, 62 13.5, 56 12 Z" />
          <path d="M72 10 C78 6, 86 6, 92 11 C86 12.5, 78 12.5, 72 10 Z" />
          <path d="M160 12 C154 8, 146 8, 140 12 C146 13.5, 154 13.5, 160 12 Z" />
          <path d="M144 10 C138 6, 130 6, 124 11 C130 12.5, 138 12.5, 144 10 Z" />
        </g>
        <path
          d="M101 3.5 H115 L113.2 12.5 C112.6 15.6, 110.4 17.2, 108 17.2 C105.6 17.2, 103.4 15.6, 102.8 12.5 Z"
          fill={`url(#${midCup})`}
          stroke="#fef9c3"
          strokeWidth="0.7"
        />
        <rect x="106.5" y="17.2" width="3" height="3.2" fill="#ca8a04" />
        <rect x="103" y="20.2" width="10" height="2.4" rx="1" fill="#065f46" stroke="#facc15" strokeWidth="0.6" />
        <g className="buddy-composer-ball-spin">
          <circle cx="29" cy="14" r="6.8" fill="#ffffff" stroke="#94a3b8" strokeWidth="0.8" />
          <polygon points="29,10.8 32,13 30.8,16.5 27.2,16.5 26,13" fill="#1e293b" />
          <path d="M29 10.8 V7.5 M32 13 L35.2 12 M30.8 16.5 L32.8 19.2 M27.2 16.5 L25.2 19.2 M26 13 L22.8 12" stroke="#1e293b" strokeWidth="0.75" />
        </g>
        <path
          d="M187 8.5 L188.6 12.3 L192.6 12.6 L189.6 15.2 L190.5 19.2 L187 17 L183.5 19.2 L184.4 15.2 L181.4 12.6 L185.4 12.3 Z"
          fill={`url(#${midCup})`}
        />
      </svg>

      {/* 5. Right 1:1 Stadium LED Floodlight Pod & Speed Chevrons */}
      <svg
        viewBox="0 0 132 30"
        className="absolute -top-[10px] right-[4px] h-[30px] w-[132px]"
        fill="none"
      >
        <defs>
          <radialGradient id={rightPod} cx="50%" cy="50%" r="50%">
            <stop offset="0%" stopColor="#fef9c3" stopOpacity="0.88" />
            <stop offset="55%" stopColor="#facc15" stopOpacity="0.28" />
            <stop offset="100%" stopColor="#10b981" stopOpacity="0" />
          </radialGradient>
        </defs>
        <ellipse cx="86" cy="11" rx="34" ry="10" fill={`url(#${rightPod})`} />
        <path d="M130 24 C129 14, 121 9, 110 9 H36" stroke="#10b981" strokeWidth="2.2" strokeLinecap="round" />
        <rect x="62" y="5.5" width="48" height="6.2" rx="3" fill="#064e3b" stroke="#facc15" strokeWidth="0.9" />
        <circle cx="73" cy="8.6" r="1.5" fill="#fef9c3" />
        <circle cx="82" cy="8.6" r="1.5" fill="#fef9c3" />
        <circle cx="91" cy="8.6" r="1.5" fill="#fef9c3" />
        <circle cx="100" cy="8.6" r="1.5" fill="#fef9c3" />
        <path d="M48 6 L42 9 L48 12 M40 6 L34 9 L40 12" stroke="#facc15" strokeOpacity="0.84" strokeWidth="1.15" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    </div>
  );
}
