import type { SeasonalTermThemeId } from '../../../shared/ui/FestivalSeasonalArtwork';

/**
 * Tactile inner card substrates for the 5 Chinese seasonal solar-term &
 * Mid-Autumn themes (sakura silk, ice-crackle lotus porcelain, moonlit indigo
 * silk, autumn parchment, and ink-frost Xuan paper).
 */
export function SeasonalInnerMaterialTexture({
  festivalTheme,
  uid,
}: {
  festivalTheme: SeasonalTermThemeId;
  uid: string;
}) {
  if (festivalTheme === 'spring-equinox') {
    const petalGrad = `${uid}-eq-in-petal`;
    return (
      <div className="buddy-composer-equinox-inner absolute inset-0">
        <div className="buddy-composer-equinox-glow absolute inset-0" />
        {/* Delicate willow & cherry blossom silk corner filigree */}
        <svg
          viewBox="0 0 200 88"
          className="absolute right-0 bottom-0 h-[66px] w-[156px] opacity-42"
          fill="none"
        >
          <defs>
            <linearGradient id={petalGrad} x1="0" y1="0" x2="1" y2="1">
              <stop offset="0%" stopColor="#f472b6" stopOpacity="0.62" />
              <stop offset="100%" stopColor="#84cc16" stopOpacity="0.34" />
            </linearGradient>
          </defs>
          <path d="M196 84 C168 62, 134 52, 92 48" stroke={`url(#${petalGrad})`} strokeWidth="1.2" strokeLinecap="round" />
          <path d="M156 62 C148 46, 138 38, 126 32" stroke="#84cc16" strokeOpacity="0.44" strokeWidth="0.95" strokeLinecap="round" />
          <g transform="translate(92 48)" fill="#f472b6" fillOpacity="0.38">
            <circle cx="0" cy="-4" r="2.6" />
            <circle cx="3.8" cy="-1" r="2.6" />
            <circle cx="2.3" cy="3.2" r="2.6" />
            <circle cx="-2.3" cy="3.2" r="2.6" />
            <circle cx="-3.8" cy="-1" r="2.6" />
          </g>
        </svg>
      </div>
    );
  }

  if (festivalTheme === 'summer-solstice') {
    return (
      <div className="buddy-composer-solstice-inner absolute inset-0">
        <div className="buddy-composer-solstice-glow absolute inset-0" />
        {/* Ice-crackle porcelain lines & subtle pond ripple */}
        <svg
          viewBox="0 0 210 86"
          className="absolute right-0 bottom-0 h-[68px] w-[166px] opacity-40"
          fill="none"
        >
          <path
            d="M142 84 L166 56 L208 62 M166 56 L186 24 L208 16 M116 84 L134 62 L166 56"
            stroke="#06b6d4"
            strokeOpacity="0.32"
            strokeWidth="0.9"
          />
          <ellipse cx="78" cy="72" rx="34" ry="5.5" stroke="#0891b2" strokeOpacity="0.30" strokeWidth="0.95" />
          <ellipse cx="78" cy="72" rx="17" ry="2.8" stroke="#22d3ee" strokeOpacity="0.26" strokeWidth="0.85" />
        </svg>
      </div>
    );
  }

  if (festivalTheme === 'mid-autumn') {
    const cloudGrad = `${uid}-ma-in-cloud`;
    return (
      <div className="buddy-composer-midautumn-inner absolute inset-0">
        <div className="buddy-composer-midautumn-glow absolute inset-0" />
        {/* Moonlit cloud-lattice bottom-left corner & auspicious clouds bottom-right */}
        <svg
          viewBox="0 0 48 48"
          className="absolute bottom-[5px] left-[5px] size-8 opacity-38"
          fill="none"
        >
          <path d="M4 20 V44 H28 M10 28 V38 H20" stroke="#6366f1" strokeWidth="1" />
        </svg>
        <svg
          viewBox="0 0 186 84"
          className="absolute right-1 bottom-0.5 h-[62px] w-[144px] opacity-44"
          fill="none"
        >
          <defs>
            <linearGradient id={cloudGrad} x1="0" y1="0" x2="1" y2="1">
              <stop offset="0%" stopColor="#fde047" stopOpacity="0.72" />
              <stop offset="100%" stopColor="#6366f1" stopOpacity="0.44" />
            </linearGradient>
          </defs>
          <path
            d="M44 72c10-10 24-10 32-2 6-9 20-10 28-2 8-8 22-5 27 4 9-3 19 2 20 11H36c1-5 4-8 8-11Z"
            stroke={`url(#${cloudGrad})`}
            strokeWidth="1.2"
          />
          <circle cx="144" cy="28" r="14" stroke="#fde047" strokeOpacity="0.34" strokeWidth="0.9" strokeDasharray="3 4" />
        </svg>
      </div>
    );
  }

  if (festivalTheme === 'autumn-equinox') {
    return (
      <div className="buddy-composer-autumn-inner absolute inset-0">
        <div className="buddy-composer-autumn-glow absolute inset-0" />
        {/* Pressed golden ginkgo fan & maple vein embossing */}
        <svg
          viewBox="0 0 190 86"
          className="absolute right-0 bottom-0 h-[66px] w-[150px] opacity-42"
          fill="none"
        >
          <path
            d="M150 82 L122 50 C134 32, 162 30, 168 48 C178 38, 190 54, 174 68 Z"
            fill="#eab308"
            fillOpacity="0.26"
            stroke="#ca8a04"
            strokeOpacity="0.38"
            strokeWidth="0.9"
          />
          <path
            d="M94 78 L104 60 L114 66 L124 58 L116 74 L122 82 H90 Z"
            fill="#ea580c"
            fillOpacity="0.20"
          />
        </svg>
      </div>
    );
  }

  // Winter Solstice: frosted ice-plum Xuan paper & subtle lower-right brazier glow
  return (
    <div className="buddy-composer-winter-inner absolute inset-0">
      <div className="buddy-composer-winter-glow absolute inset-0" />
      <svg
        viewBox="0 0 200 88"
        className="absolute right-0 bottom-0 h-[68px] w-[156px] opacity-42"
        fill="none"
      >
        {/* Ice-crackle plum window lattice */}
        <path
          d="M118 86 L146 62 L182 70 M146 62 L166 28 L198 20 M166 28 L198 46"
          stroke="#94a3b8"
          strokeOpacity="0.44"
          strokeWidth="0.9"
        />
        <g transform="translate(166 28)" fill="#be123c" fillOpacity="0.42">
          <circle cx="0" cy="-3.5" r="2.2" />
          <circle cx="3.3" cy="-0.9" r="2.2" />
          <circle cx="2" cy="2.8" r="2.2" />
          <circle cx="-2" cy="2.8" r="2.2" />
          <circle cx="-3.3" cy="-0.9" r="2.2" />
          <circle cx="0" cy="0" r="1" fill="#fde047" />
        </g>
      </svg>
    </div>
  );
}

/**
 * Continuous 100%-width full-span top-edge crowns for all 5 seasonal solar-term
 * & Mid-Autumn themes, pairing edge-to-edge structural substrates with 1:1
 * non-distorted corner, quarter-span, and centerpiece focal ornaments.
 */
export function SeasonalTopEdgeCrown({
  festivalTheme,
  uid,
}: {
  festivalTheme: SeasonalTermThemeId;
  uid: string;
}) {
  if (festivalTheme === 'spring-equinox') {
    const boughGrad = `${uid}-eq-bough`;
    const leftBloom = `${uid}-eq-lbloom`;
    const rightBloom = `${uid}-eq-rbloom`;

    return (
      <div
        aria-hidden="true"
        data-composer-crown="spring-equinox"
        className="buddy-composer-crown pointer-events-none absolute inset-x-0 top-0 z-20"
      >
        {/* 1. Continuous 100%-width cherry-wood branch & jade willow filament */}
        <svg
          viewBox="0 0 760 16"
          preserveAspectRatio="none"
          className="absolute -top-[6px] right-[16px] left-[16px] h-[16px] w-[calc(100%-32px)]"
          fill="none"
        >
          <defs>
            <linearGradient id={boughGrad} x1="0" y1="0" x2="1" y2="0">
              <stop offset="0%" stopColor="#92400e" />
              <stop offset="28%" stopColor="#db4d7b" />
              <stop offset="50%" stopColor="#84cc16" />
              <stop offset="72%" stopColor="#db4d7b" />
              <stop offset="100%" stopColor="#78350f" />
            </linearGradient>
          </defs>
          <path
            d="M0 7.6 C140 5.8, 260 9.0, 380 7.2 C500 5.6, 620 8.8, 760 7.4"
            stroke={`url(#${boughGrad})`}
            strokeWidth="2.8"
            strokeLinecap="round"
          />
          <path
            d="M16 6.8 C150 5.2, 260 8.0, 380 6.4 C500 5.0, 620 7.8, 744 6.6"
            stroke="#fce7f3"
            strokeOpacity="0.72"
            strokeWidth="0.85"
          />
        </svg>

        {/* 2. Left 1:1 Layered peach & cherry blossoms with tender willow leaves */}
        <svg
          viewBox="0 0 160 40"
          className="absolute -top-[14px] left-[4px] h-[40px] w-[160px]"
          fill="none"
        >
          <defs>
            <linearGradient id={leftBloom} x1="0" y1="0" x2="1" y2="1">
              <stop offset="0%" stopColor="#fbcfe8" />
              <stop offset="100%" stopColor="#db4d7b" />
            </linearGradient>
          </defs>
          <path d="M4 25 C28 16, 64 13, 128 16" stroke="#78350f" strokeWidth="2.1" strokeLinecap="round" />
          <path d="M12 22 C24 10, 44 10, 56 17 C42 21, 24 22, 12 22 Z" fill="#84cc16" fillOpacity="0.86" />
          <path d="M84 15 C98 9, 114 9, 128 16 C114 19, 98 19, 84 15 Z" fill="#65a30d" fillOpacity="0.78" />
          <g transform="translate(46 15)" fill={`url(#${leftBloom})`}>
            <circle cx="0" cy="-5.2" r="3.6" />
            <circle cx="5" cy="-1.4" r="3.6" />
            <circle cx="3.1" cy="4.4" r="3.6" />
            <circle cx="-3.1" cy="4.4" r="3.6" />
            <circle cx="-5" cy="-1.4" r="3.6" />
            <circle cx="0" cy="0" r="1.8" fill="#fef08a" />
          </g>
          <g transform="translate(76 12)" fill="#f9a8d4">
            <circle cx="0" cy="-3.4" r="2.3" />
            <circle cx="3.2" cy="-0.9" r="2.3" />
            <circle cx="2" cy="2.8" r="2.3" />
            <circle cx="-2" cy="2.8" r="2.3" />
            <circle cx="-3.2" cy="-0.9" r="2.3" />
            <circle cx="0" cy="0" r="1.1" fill="#fde047" />
          </g>
        </svg>

        {/* 3. Quarter-left 1:1 Blossom bud & willow sprout */}
        <svg
          viewBox="0 0 88 26"
          className="absolute -top-[11px] left-[27%] h-[26px] w-[88px] -translate-x-1/2 max-md:hidden"
          fill="none"
        >
          <path d="M14 14 C30 7, 50 7, 68 13 C50 16, 30 16, 14 14 Z" fill="#84cc16" fillOpacity="0.78" />
          <circle cx="52" cy="11" r="2.8" fill="#f472b6" />
          <circle cx="52" cy="11" r="1" fill="#fef08a" />
        </svg>

        {/* 4. Center 1:1 Returning swallow crest poised over cherry blossoms */}
        <svg
          viewBox="0 0 240 30"
          className="absolute -top-[13px] left-1/2 h-[30px] w-[240px] -translate-x-1/2 max-sm:hidden"
          fill="none"
        >
          <path d="M36 15 C68 11, 92 11, 120 13 C148 11, 172 11, 204 15" stroke="#84cc16" strokeOpacity="0.74" strokeWidth="1.4" strokeLinecap="round" />
          <g className="buddy-composer-ornament-pulse">
            <path
              d="M96 13 C106 4, 114 5, 120 11 C126 5, 134 4, 144 13 C135 14, 127 16, 120 15 C113 16, 105 14, 96 13 Z"
              fill="#334155"
              stroke="#fbcfe8"
              strokeWidth="0.7"
            />
            <path d="M114 15 L108 21 L120 16 L132 21 L126 15 Z" fill="#475569" />
            <circle cx="120" cy="11.5" r="2" fill="#f472b6" />
          </g>
          <circle cx="64" cy="12" r="2.2" fill="#f9a8d4" />
          <circle cx="176" cy="12" r="2.2" fill="#f9a8d4" />
        </svg>

        {/* 5. Quarter-right 1:1 Unfurling peach bud */}
        <svg
          viewBox="0 0 88 26"
          className="absolute -top-[11px] right-[27%] h-[26px] w-[88px] translate-x-1/2 max-md:hidden"
          fill="none"
        >
          <path d="M74 14 C58 7, 38 7, 20 13 C38 16, 58 16, 74 14 Z" fill="#65a30d" fillOpacity="0.76" />
          <circle cx="36" cy="11" r="2.6" fill="#f472b6" />
          <circle cx="36" cy="11" r="0.9" fill="#fef08a" />
        </svg>

        {/* 6. Right 1:1 Sweeping willow sprig + swaying suspended blossom charm */}
        <svg
          viewBox="0 0 132 46"
          className="absolute -top-[10px] right-[4px] h-[46px] w-[132px]"
          fill="none"
        >
          <defs>
            <linearGradient id={rightBloom} x1="1" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#fbcfe8" />
              <stop offset="100%" stopColor="#db4d7b" />
            </linearGradient>
          </defs>
          <path d="M126 22 C104 12, 82 9, 54 12" stroke="#78350f" strokeWidth="1.8" strokeLinecap="round" />
          <path d="M124 20 C110 10, 92 7, 74 11 C90 15, 108 17, 124 20 Z" fill="#84cc16" fillOpacity="0.82" />
          <g className="buddy-composer-ornament-sway buddy-composer-seasonal-pendulum">
            <g transform="translate(81, 10)">
              <line x1="11" y1="0" x2="11" y2="9" stroke="#84cc16" strokeWidth="1.15" />
              <g transform="translate(11 14)" fill={`url(#${rightBloom})`}>
                <circle cx="0" cy="-4.2" r="3" />
                <circle cx="4" cy="-1.1" r="3" />
                <circle cx="2.5" cy="3.5" r="3" />
                <circle cx="-2.5" cy="3.5" r="3" />
                <circle cx="-4" cy="-1.1" r="3" />
                <circle cx="0" cy="0" r="1.4" fill="#fef08a" />
              </g>
              <line x1="11" y1="20" x2="11" y2="32" stroke="#f472b6" strokeWidth="1.15" strokeLinecap="round" />
              <line x1="8.5" y1="20" x2="7.5" y2="29" stroke="#a3e635" strokeWidth="0.95" strokeLinecap="round" />
              <line x1="13.5" y1="20" x2="14.5" y2="29" stroke="#a3e635" strokeWidth="0.95" strokeLinecap="round" />
            </g>
          </g>
        </svg>
      </div>
    );
  }

  if (festivalTheme === 'summer-solstice') {
    const railGrad = `${uid}-ss-rail`;
    const lotusGrad = `${uid}-ss-lotus`;
    const glowCharm = `${uid}-ss-charm`;

    return (
      <div
        aria-hidden="true"
        data-composer-crown="summer-solstice"
        className="buddy-composer-crown pointer-events-none absolute inset-x-0 top-0 z-20"
      >
        {/* 1. Continuous 100%-width turquoise celadon pond-ripple glass rail */}
        <svg
          viewBox="0 0 760 16"
          preserveAspectRatio="none"
          className="absolute -top-[6px] right-[16px] left-[16px] h-[16px] w-[calc(100%-32px)]"
          fill="none"
        >
          <defs>
            <linearGradient id={railGrad} x1="0" y1="0" x2="1" y2="0">
              <stop offset="0%" stopColor="#0e7490" />
              <stop offset="30%" stopColor="#06b6d4" />
              <stop offset="50%" stopColor="#22d3ee" />
              <stop offset="72%" stopColor="#06b6d4" />
              <stop offset="100%" stopColor="#0e7490" />
            </linearGradient>
          </defs>
          <path
            d="M0 7.6 Q95 5.2 190 7.6 T380 7.6 T570 7.6 T760 7.6"
            stroke={`url(#${railGrad})`}
            strokeWidth="3"
            strokeLinecap="round"
          />
          <path
            d="M12 6.8 Q95 4.6 190 6.8 T380 6.8 T570 6.8 T748 6.8"
            stroke="#ecfeff"
            strokeOpacity="0.72"
            strokeWidth="0.9"
          />
        </svg>

        {/* 2. Left 1:1 Sculpted coral-pink lotus blossom resting on fluted jade pad */}
        <svg
          viewBox="0 0 164 40"
          className="absolute -top-[14px] left-[4px] h-[40px] w-[164px]"
          fill="none"
        >
          <defs>
            <linearGradient id={lotusGrad} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#fecdd3" />
              <stop offset="60%" stopColor="#fb7185" />
              <stop offset="100%" stopColor="#e11d48" />
            </linearGradient>
          </defs>
          <path d="M6 23 C24 14, 72 13, 122 20 C90 25, 40 27, 6 23 Z" fill="#0891b2" fillOpacity="0.84" />
          <path d="M22 20 C48 16, 82 17, 110 20" stroke="#a5f3fc" strokeOpacity="0.65" strokeWidth="0.85" />
          {/* Layered lotus petals */}
          <path d="M46 21 C34 14, 34 6, 46 3 C58 6, 58 14, 46 21 Z" fill={`url(#${lotusGrad})`} />
          <path d="M46 21 C28 19, 24 11, 32 7 C40 10, 44 15, 46 21 Z" fill="#fda4af" fillOpacity="0.92" />
          <path d="M46 21 C64 19, 68 11, 60 7 C52 10, 48 15, 46 21 Z" fill="#fda4af" fillOpacity="0.92" />
          <circle cx="46" cy="14" r="2.1" fill="#fef08a" />
          <circle cx="90" cy="17" r="2.2" fill="#ecfeff" stroke="#22d3ee" strokeWidth="0.7" />
        </svg>

        {/* 3. Quarter-left 1:1 Rolled lotus leaf & crystal dew pearl */}
        <svg
          viewBox="0 0 88 26"
          className="absolute -top-[11px] left-[27%] h-[26px] w-[88px] -translate-x-1/2 max-md:hidden"
          fill="none"
        >
          <path d="M16 14 C32 7, 52 7, 70 13 C52 17, 32 17, 16 14 Z" fill="#06b6d4" fillOpacity="0.78" />
          <circle cx="62" cy="11.5" r="2" fill="#ecfeff" />
        </svg>

        {/* 4. Center 1:1 Filigree dragonfly poised over a lotus bud */}
        <svg
          viewBox="0 0 240 30"
          className="absolute -top-[13px] left-1/2 h-[30px] w-[240px] -translate-x-1/2 max-sm:hidden"
          fill="none"
        >
          <path d="M36 16 C74 12, 166 12, 204 16" stroke="#22d3ee" strokeOpacity="0.65" strokeWidth="1.2" />
          <g className="buddy-composer-ornament-pulse">
            {/* Upper & lower translucent dragonfly wings */}
            <path d="M120 11 C104 4, 88 5, 84 11 C94 14, 108 13, 120 11 Z" fill="#a5f3fc" fillOpacity="0.82" stroke="#0891b2" strokeWidth="0.7" />
            <path d="M120 11 C136 4, 152 5, 156 11 C146 14, 132 13, 120 11 Z" fill="#a5f3fc" fillOpacity="0.82" stroke="#0891b2" strokeWidth="0.7" />
            <path d="M120 12 C108 12, 98 15, 96 18 C106 18, 114 15, 120 12 Z" fill="#67e8f9" fillOpacity="0.72" />
            <path d="M120 12 C132 12, 142 15, 144 18 C134 18, 126 15, 120 12 Z" fill="#67e8f9" fillOpacity="0.72" />
            <line x1="120" y1="7" x2="120" y2="21" stroke="#0e7490" strokeWidth="1.9" strokeLinecap="round" />
            <circle cx="120" cy="7.5" r="2.2" fill="#fb7185" />
          </g>
        </svg>

        {/* 5. Quarter-right 1:1 Rippling lotus bud */}
        <svg
          viewBox="0 0 88 26"
          className="absolute -top-[11px] right-[27%] h-[26px] w-[88px] translate-x-1/2 max-md:hidden"
          fill="none"
        >
          <path d="M72 14 C56 7, 36 7, 18 13 C36 17, 56 17, 72 14 Z" fill="#0891b2" fillOpacity="0.76" />
          <path d="M44 13 C40 8, 42 5, 46 3 C50 5, 52 8, 44 13 Z" fill="#fb7185" />
        </svg>

        {/* 6. Right 1:1 Lotus canopy + swaying bioluminescent firefly-dewdrop charm */}
        <svg
          viewBox="0 0 132 46"
          className="absolute -top-[10px] right-[4px] h-[46px] w-[132px]"
          fill="none"
        >
          <defs>
            <radialGradient id={glowCharm} cx="50%" cy="50%" r="50%">
              <stop offset="0%" stopColor="#ecfccb" stopOpacity="0.98" />
              <stop offset="55%" stopColor="#bef264" stopOpacity="0.58" />
              <stop offset="100%" stopColor="#06b6d4" stopOpacity="0" />
            </radialGradient>
          </defs>
          <path d="M126 22 C108 11, 82 7, 52 12 C76 18, 102 20, 126 22 Z" fill="#0891b2" fillOpacity="0.86" />
          <g className="buddy-composer-ornament-sway buddy-composer-seasonal-pendulum">
            <g transform="translate(81, 10)">
              <line x1="11" y1="0" x2="11" y2="8" stroke="#22d3ee" strokeWidth="1.1" />
              <circle cx="11" cy="17" r="10" fill={`url(#${glowCharm})`} />
              <path d="M11 8 C16 14, 16 21, 11 23 C6 21, 6 14, 11 8 Z" fill="#ecfeff" stroke="#06b6d4" strokeWidth="0.95" />
              <circle cx="11" cy="17" r="2.2" fill="#bef264" />
            </g>
          </g>
        </svg>
      </div>
    );
  }

  if (festivalTheme === 'mid-autumn') {
    const railGrad = `${uid}-ma-rail`;
    const moonDisc = `${uid}-ma-moon`;
    const lanGlow = `${uid}-ma-lan`;

    return (
      <div
        aria-hidden="true"
        data-composer-crown="mid-autumn"
        className="buddy-composer-crown pointer-events-none absolute inset-x-0 top-0 z-20"
      >
        {/* 1. Continuous 100%-width moonlit indigo-lacquer & brushed moon-gold rail */}
        <svg
          viewBox="0 0 760 16"
          preserveAspectRatio="none"
          className="absolute -top-[6px] right-[16px] left-[16px] h-[16px] w-[calc(100%-32px)]"
          fill="none"
        >
          <defs>
            <linearGradient id={railGrad} x1="0" y1="0" x2="1" y2="0">
              <stop offset="0%" stopColor="#3730a3" />
              <stop offset="28%" stopColor="#6366f1" />
              <stop offset="50%" stopColor="#fde047" />
              <stop offset="72%" stopColor="#6366f1" />
              <stop offset="100%" stopColor="#3730a3" />
            </linearGradient>
          </defs>
          <rect x="0" y="5.5" width="760" height="3.2" rx="1.6" fill={`url(#${railGrad})`} />
          <line x1="16" y1="6.4" x2="744" y2="6.4" stroke="#fef9c3" strokeOpacity="0.72" strokeWidth="0.8" />
        </svg>

        {/* 2. Left 1:1 Cloud scroll & golden osmanthus bough */}
        <svg
          viewBox="0 0 160 36"
          className="absolute -top-[12px] left-[4px] h-[36px] w-[160px]"
          fill="none"
        >
          <path
            d="M8 20 C20 11, 38 11, 48 18 C58 11, 76 12, 84 19 H8 Z"
            fill="#4338ca"
            fillOpacity="0.88"
            stroke="#fde68a"
            strokeWidth="0.85"
          />
          <g fill="#facc15">
            <circle cx="98" cy="14" r="2.2" />
            <circle cx="105" cy="11" r="1.9" />
            <circle cx="111" cy="15" r="2.1" />
            <circle cx="118" cy="12" r="1.6" />
          </g>
        </svg>

        {/* 3. Quarter-left 1:1 Crescent moon & star filigree */}
        <svg
          viewBox="0 0 80 26"
          className="absolute -top-[11px] left-[27%] h-[26px] w-[80px] -translate-x-1/2 max-md:hidden"
          fill="none"
        >
          <path d="M38 6 A5.5 5.5 0 1 0 45 13.5 A4.4 4.4 0 1 1 38 6 Z" fill="#fde047" />
          <circle cx="52" cy="10" r="1.3" fill="#e0e7ff" />
        </svg>

        {/* 4. Center 1:1 Luminous Full Moon medallion with leaping Jade Rabbit silhouette */}
        <svg
          viewBox="0 0 240 32"
          className="absolute -top-[14px] left-1/2 h-[32px] w-[240px] -translate-x-1/2 max-sm:hidden"
          fill="none"
        >
          <defs>
            <radialGradient id={moonDisc} cx="46%" cy="42%" r="54%">
              <stop offset="0%" stopColor="#fefce8" />
              <stop offset="68%" stopColor="#fde047" />
              <stop offset="100%" stopColor="#eab308" />
            </radialGradient>
          </defs>
          {/* Flanking cloud scrolls */}
          <path d="M46 18 C62 11, 80 12, 92 17" stroke="#818cf8" strokeWidth="1.6" strokeLinecap="round" />
          <path d="M194 18 C178 11, 160 12, 148 17" stroke="#818cf8" strokeWidth="1.6" strokeLinecap="round" />
          <g className="buddy-composer-ornament-pulse">
            <circle cx="120" cy="13.5" r="11.5" fill={`url(#${moonDisc})`} stroke="#fef9c3" strokeWidth="1" />
            {/* Delicate Jade Rabbit silhouette */}
            <path
              d="M115 17 C115 13.5, 118 11.5, 121.5 12 C123 9.2, 124.2 7.2, 125 6.8 C125.6 8.2, 125 10.6, 123.6 12.2 C125.2 12.6, 126.2 14, 125.8 15.8 C125.4 17.2, 123.4 18.2, 121.2 18.2 H116.5 C115.6 18.2, 115 17.6, 115 17 Z"
              fill="#3730a3"
              fillOpacity="0.84"
            />
            <circle cx="114.2" cy="16.2" r="1.3" fill="#3730a3" fillOpacity="0.82" />
          </g>
        </svg>

        {/* 5. Quarter-right 1:1 Four-point starlight & cloud curl */}
        <svg
          viewBox="0 0 80 26"
          className="absolute -top-[11px] right-[27%] h-[26px] w-[80px] translate-x-1/2 max-md:hidden"
          fill="none"
        >
          <path d="M40 5 L41.5 9.5 L46 11 L41.5 12.5 L40 17 L38.5 12.5 L34 11 L38.5 9.5 Z" fill="#fde047" />
        </svg>

        {/* 6. Right 1:1 Cloud bracket + swaying Mid-Autumn moon-lantern */}
        <svg
          viewBox="0 0 132 46"
          className="absolute -top-[10px] right-[4px] h-[46px] w-[132px]"
          fill="none"
        >
          <defs>
            <radialGradient id={lanGlow} cx="50%" cy="46%" r="55%">
              <stop offset="0%" stopColor="#fefce8" />
              <stop offset="65%" stopColor="#facc15" />
              <stop offset="100%" stopColor="#d97706" />
            </radialGradient>
          </defs>
          <path
            d="M124 20 C112 11, 94 11, 84 18 C76 12, 62 12, 54 18 H124 Z"
            fill="#4338ca"
            fillOpacity="0.88"
            stroke="#fde68a"
            strokeWidth="0.8"
          />
          <g className="buddy-composer-ornament-sway buddy-composer-seasonal-pendulum">
            <g transform="translate(81, 10)">
              <line x1="11" y1="0" x2="11" y2="5.5" stroke="#fde047" strokeWidth="1.15" />
              <rect x="7" y="5.5" width="8" height="2" rx="1" fill="#3730a3" stroke="#fde047" strokeWidth="0.6" />
              <circle cx="11" cy="14" r="7" fill={`url(#${lanGlow})`} stroke="#4338ca" strokeWidth="0.95" />
              <rect x="7" y="20.5" width="8" height="2" rx="1" fill="#3730a3" stroke="#fde047" strokeWidth="0.6" />
              <line x1="11" y1="22.5" x2="11" y2="35" stroke="#facc15" strokeWidth="1.25" strokeLinecap="round" />
              <line x1="9" y1="22.5" x2="8.2" y2="32.5" stroke="#818cf8" strokeWidth="0.95" strokeLinecap="round" />
              <line x1="13" y1="22.5" x2="13.8" y2="32.5" stroke="#818cf8" strokeWidth="0.95" strokeLinecap="round" />
            </g>
          </g>
        </svg>
      </div>
    );
  }

  if (festivalTheme === 'autumn-equinox') {
    const twigGrad = `${uid}-ae-twig`;
    const leftFan = `${uid}-ae-lfan`;
    const midFan = `${uid}-ae-mfan`;

    return (
      <div
        aria-hidden="true"
        data-composer-crown="autumn-equinox"
        className="buddy-composer-crown pointer-events-none absolute inset-x-0 top-0 z-20"
      >
        {/* 1. Continuous 100%-width copper-amber branch & harvest gold inlaid rail */}
        <svg
          viewBox="0 0 760 16"
          preserveAspectRatio="none"
          className="absolute -top-[6px] right-[16px] left-[16px] h-[16px] w-[calc(100%-32px)]"
          fill="none"
        >
          <defs>
            <linearGradient id={twigGrad} x1="0" y1="0" x2="1" y2="0">
              <stop offset="0%" stopColor="#9a3412" />
              <stop offset="30%" stopColor="#ea580c" />
              <stop offset="50%" stopColor="#eab308" />
              <stop offset="70%" stopColor="#ea580c" />
              <stop offset="100%" stopColor="#9a3412" />
            </linearGradient>
          </defs>
          <path
            d="M0 7.6 C140 6.2, 260 8.6, 380 7.2 C500 5.8, 620 8.6, 760 7.4"
            stroke={`url(#${twigGrad})`}
            strokeWidth="3"
            strokeLinecap="round"
          />
          <path
            d="M14 6.8 C140 5.6, 260 7.6, 380 6.4 C500 5.2, 620 7.6, 746 6.6"
            stroke="#fef3c7"
            strokeOpacity="0.66"
            strokeWidth="0.85"
          />
        </svg>

        {/* 2. Left 1:1 Crimson maple leaf & golden ginkgo fan cluster */}
        <svg
          viewBox="0 0 164 40"
          className="absolute -top-[14px] left-[4px] h-[40px] w-[164px]"
          fill="none"
        >
          <defs>
            <linearGradient id={leftFan} x1="0" y1="0" x2="1" y2="1">
              <stop offset="0%" stopColor="#fef08a" />
              <stop offset="60%" stopColor="#eab308" />
              <stop offset="100%" stopColor="#ca8a04" />
            </linearGradient>
          </defs>
          {/* Ginkgo fan */}
          <path
            d="M22 25 C12 10, 32 2, 42 12 C50 4, 66 14, 52 24 L30 26 Z"
            fill={`url(#${leftFan})`}
            stroke="#fef9c3"
            strokeWidth="0.7"
          />
          {/* Crimson-terracotta maple */}
          <path
            d="M78 6 L84 15 L96 13 L87 21 L92 29 L78 24 L65 29 L69 21 L60 13 L72 15 Z"
            fill="#ea580c"
            stroke="#fed7aa"
            strokeWidth="0.7"
          />
          <circle cx="116" cy="17" r="2.2" fill="#facc15" />
        </svg>

        {/* 3. Quarter-left 1:1 Golden wheat / ginkgo accent */}
        <svg
          viewBox="0 0 88 26"
          className="absolute -top-[11px] left-[27%] h-[26px] w-[88px] -translate-x-1/2 max-md:hidden"
          fill="none"
        >
          <path d="M24 14 C32 7, 46 6, 52 13 C58 7, 68 9, 60 16 Z" fill="#eab308" fillOpacity="0.86" />
        </svg>

        {/* 4. Center 1:1 Symmetrical golden ginkgo twin-fan & harvest persimmon jewel */}
        <svg
          viewBox="0 0 240 30"
          className="absolute -top-[13px] left-1/2 h-[30px] w-[240px] -translate-x-1/2 max-sm:hidden"
          fill="none"
        >
          <defs>
            <linearGradient id={midFan} x1="0" y1="0" x2="1" y2="1">
              <stop offset="0%" stopColor="#fef08a" />
              <stop offset="100%" stopColor="#d97706" />
            </linearGradient>
          </defs>
          <g className="buddy-composer-ornament-pulse">
            <path d="M120 16 C104 6, 86 6, 80 15 C92 20, 108 20, 120 16 Z" fill={`url(#${midFan})`} />
            <path d="M120 16 C136 6, 154 6, 160 15 C148 20, 132 20, 120 16 Z" fill={`url(#${midFan})`} />
            <circle cx="120" cy="13.5" r="5.5" fill="#ea580c" stroke="#fef08a" strokeWidth="0.95" />
            <path d="M117 8.5 L120 6.5 L123 8.5" stroke="#15803d" strokeWidth="1.2" strokeLinecap="round" />
          </g>
        </svg>

        {/* 5. Quarter-right 1:1 Autumn leaf accent */}
        <svg
          viewBox="0 0 88 26"
          className="absolute -top-[11px] right-[27%] h-[26px] w-[88px] translate-x-1/2 max-md:hidden"
          fill="none"
        >
          <path d="M64 14 C56 7, 42 6, 36 13 C30 7, 20 9, 28 16 Z" fill="#ea580c" fillOpacity="0.82" />
        </svg>

        {/* 6. Right 1:1 Autumn maple spray + swaying miniature persimmon charm */}
        <svg
          viewBox="0 0 132 46"
          className="absolute -top-[10px] right-[4px] h-[46px] w-[132px]"
          fill="none"
        >
          <path d="M124 22 C108 11, 86 8, 60 13 C82 18, 104 20, 124 22 Z" fill="#eab308" fillOpacity="0.84" />
          <g className="buddy-composer-ornament-sway buddy-composer-seasonal-pendulum">
            <g transform="translate(81, 10)">
              <line x1="11" y1="0" x2="11" y2="7" stroke="#ca8a04" strokeWidth="1.15" />
              <path d="M7.5 8 L11 6.5 L14.5 8 L11 10.5 Z" fill="#15803d" />
              <ellipse cx="11" cy="14.5" rx="6.8" ry="5.5" fill="#ea580c" stroke="#fed7aa" strokeWidth="0.85" />
              <line x1="11" y1="20" x2="11" y2="34" stroke="#eab308" strokeWidth="1.2" strokeLinecap="round" />
              <line x1="9" y1="20" x2="8" y2="31" stroke="#c2410c" strokeWidth="0.95" strokeLinecap="round" />
              <line x1="13" y1="20" x2="14" y2="31" stroke="#c2410c" strokeWidth="0.95" strokeLinecap="round" />
            </g>
          </g>
        </svg>
      </div>
    );
  }

  // Winter Solstice: Calligraphic Ink Plum Bough + Nine-Nine Winter Plum Crest + Hearth Bell
  const boughInk = `${uid}-ws-ink`;
  const plumMid = `${uid}-ws-mid`;

  return (
    <div
      aria-hidden="true"
      data-composer-crown="winter-solstice"
      className="buddy-composer-crown pointer-events-none absolute inset-x-0 top-0 z-20"
    >
      {/* 1. Continuous 100%-width calligraphic dark-ink plum bough dusted with silver frost */}
      <svg
        viewBox="0 0 760 16"
        preserveAspectRatio="none"
        className="absolute -top-[6px] right-[16px] left-[16px] h-[16px] w-[calc(100%-32px)]"
        fill="none"
      >
        <defs>
          <linearGradient id={boughInk} x1="0" y1="0" x2="1" y2="0">
            <stop offset="0%" stopColor="#334155" />
            <stop offset="30%" stopColor="#64748b" />
            <stop offset="50%" stopColor="#9f1239" />
            <stop offset="70%" stopColor="#64748b" />
            <stop offset="100%" stopColor="#334155" />
          </linearGradient>
        </defs>
        <path
          d="M0 7.8 L145 6.4 L268 8.4 L380 6.8 L496 8.4 L620 6.4 L760 7.8"
          stroke={`url(#${boughInk})`}
          strokeWidth="2.8"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <path
          d="M12 6.8 L145 5.4 L268 7.3 L380 5.8 L496 7.3 L620 5.4 L748 6.8"
          stroke="#f1f5f9"
          strokeOpacity="0.82"
          strokeWidth="0.95"
        />
      </svg>

      {/* 2. Left 1:1 Gnarled ink plum fork with crimson-rose blossoms */}
      <svg
        viewBox="0 0 164 40"
        className="absolute -top-[14px] left-[4px] h-[40px] w-[164px]"
        fill="none"
      >
        <path d="M6 25 L40 16 L76 19 L126 15" stroke="#334155" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
        <path d="M40 16 L58 8 L78 10" stroke="#475569" strokeWidth="1.4" strokeLinecap="round" />
        <g transform="translate(56 14)" fill="#be123c">
          <circle cx="0" cy="-4.8" r="3.2" />
          <circle cx="4.6" cy="-1.3" r="3.2" />
          <circle cx="2.8" cy="4" r="3.2" />
          <circle cx="-2.8" cy="4" r="3.2" />
          <circle cx="-4.6" cy="-1.3" r="3.2" />
          <circle cx="0" cy="0" r="1.5" fill="#fde047" />
        </g>
        <g transform="translate(88 15)" fill="#e11d48">
          <circle cx="0" cy="-3.2" r="2.2" />
          <circle cx="3" cy="-0.8" r="2.2" />
          <circle cx="1.9" cy="2.6" r="2.2" />
          <circle cx="-1.9" cy="2.6" r="2.2" />
          <circle cx="-3" cy="-0.8" r="2.2" />
          <circle cx="0" cy="0" r="1" fill="#fef08a" />
        </g>
        <circle cx="112" cy="14" r="2.1" fill="#fb7185" />
      </svg>

      {/* 3. Quarter-left 1:1 Frosted plum bud */}
      <svg
        viewBox="0 0 80 26"
        className="absolute -top-[11px] left-[27%] h-[26px] w-[80px] -translate-x-1/2 max-md:hidden"
        fill="none"
      >
        <circle cx="36" cy="12" r="2.6" fill="#be123c" />
        <circle cx="44" cy="10" r="2" fill="#e2e8f0" />
      </svg>

      {/* 4. Center 1:1 Nine-Nine Winter Plum Medallion (九九消寒梅徽) */}
      <svg
        viewBox="0 0 240 30"
        className="absolute -top-[13px] left-1/2 h-[30px] w-[240px] -translate-x-1/2 max-sm:hidden"
        fill="none"
      >
        <defs>
          <radialGradient id={plumMid} cx="50%" cy="50%" r="55%">
            <stop offset="0%" stopColor="#fb7185" />
            <stop offset="100%" stopColor="#9f1239" />
          </radialGradient>
        </defs>
        <path d="M52 15 L96 12 L144 12 L188 15" stroke="#475569" strokeWidth="1.5" strokeLinecap="round" />
        <g className="buddy-composer-ornament-pulse">
          <circle cx="120" cy="12" r="9.5" fill="#1e293b" fillOpacity="0.14" stroke="#cbd5e1" strokeWidth="0.9" />
          <g transform="translate(120 12)" fill={`url(#${plumMid})`}>
            <circle cx="0" cy="-5.2" r="3.6" />
            <circle cx="5" cy="-1.5" r="3.6" />
            <circle cx="3.1" cy="4.2" r="3.6" />
            <circle cx="-3.1" cy="4.2" r="3.6" />
            <circle cx="-5" cy="-1.5" r="3.6" />
            <circle cx="0" cy="0" r="2" fill="#fde047" />
          </g>
        </g>
      </svg>

      {/* 5. Quarter-right 1:1 Snowy twin plum buds */}
      <svg
        viewBox="0 0 80 26"
        className="absolute -top-[11px] right-[27%] h-[26px] w-[80px] translate-x-1/2 max-md:hidden"
        fill="none"
      >
        <circle cx="44" cy="12" r="2.5" fill="#be123c" />
        <circle cx="36" cy="10" r="1.9" fill="#e2e8f0" />
      </svg>

      {/* 6. Right 1:1 Ink twig + swaying crimson-gold hearth-bell charm */}
      <svg
        viewBox="0 0 132 46"
        className="absolute -top-[10px] right-[4px] h-[46px] w-[132px]"
        fill="none"
      >
        <path d="M126 22 L96 13 L56 15" stroke="#334155" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
        <circle cx="72" cy="13" r="2.2" fill="#e11d48" />
        <g className="buddy-composer-ornament-sway buddy-composer-seasonal-pendulum">
          <g transform="translate(81, 10)">
            <line x1="11" y1="0" x2="11" y2="7" stroke="#94a3b8" strokeWidth="1.1" />
            <path d="M6 17 C6 10, 16 10, 16 17 L18 20 H4 Z" fill="#9f1239" stroke="#fde047" strokeWidth="0.9" />
            <circle cx="11" cy="21.5" r="2" fill="#fde047" />
            <line x1="11" y1="23.5" x2="11" y2="35" stroke="#be123c" strokeWidth="1.2" strokeLinecap="round" />
            <line x1="9" y1="23.5" x2="8.2" y2="32" stroke="#cbd5e1" strokeWidth="0.9" strokeLinecap="round" />
            <line x1="13" y1="23.5" x2="13.8" y2="32" stroke="#cbd5e1" strokeWidth="0.9" strokeLinecap="round" />
          </g>
        </g>
      </svg>
    </div>
  );
}
