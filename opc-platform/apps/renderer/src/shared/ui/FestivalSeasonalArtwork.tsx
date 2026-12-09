import type { FestivalThemeId } from '@opc/shared/themePresets';

export type SeasonalTermThemeId = Extract<
  FestivalThemeId,
  'spring-equinox' | 'summer-solstice' | 'mid-autumn' | 'autumn-equinox' | 'winter-solstice'
>;

export function isSeasonalTermTheme(
  id: Exclude<FestivalThemeId, 'none'>,
): id is SeasonalTermThemeId {
  return (
    id === 'spring-equinox' ||
    id === 'summer-solstice' ||
    id === 'mid-autumn' ||
    id === 'autumn-equinox' ||
    id === 'winter-solstice'
  );
}

/**
 * Full-height outer-flank botanical & architectural scenes for the 5 Chinese
 * seasonal solar-term & Mid-Autumn presets, bridging the unified top ceiling
 * seamlessly down across NavRail and the mid-viewport into the Composer card.
 */
export function SeasonalSideFlankContinuity({
  festivalTheme,
  uid,
}: {
  festivalTheme: SeasonalTermThemeId;
  uid: string;
}) {
  if (festivalTheme === 'spring-equinox') {
    const willowL = `${uid}-side-eq-wl`;
    const willowR = `${uid}-side-eq-wr`;
    const hillL = `${uid}-side-eq-hl`;
    const hillR = `${uid}-side-eq-hr`;

    return (
      <>
        {/* Mid-left weeping willow curtain & cherry blossom branch */}
        <svg
          viewBox="0 0 156 320"
          className="festival-side-breeze absolute top-[12%] left-0 h-[310px] w-[144px] opacity-80 max-xl:opacity-48 max-lg:hidden"
          fill="none"
        >
          <defs>
            <linearGradient id={willowL} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#65a30d" stopOpacity="0.46" />
              <stop offset="70%" stopColor="#84cc16" stopOpacity="0.28" />
              <stop offset="100%" stopColor="#a3e635" stopOpacity="0" />
            </linearGradient>
          </defs>
          {/* Cascading slender willow threads */}
          <path d="M18 0 C22 72, 16 154, 24 268" stroke={`url(#${willowL})`} strokeWidth="1.2" />
          <path d="M38 0 C44 82, 34 166, 46 292" stroke={`url(#${willowL})`} strokeWidth="1" />
          <path d="M60 0 C56 68, 66 132, 58 228" stroke={`url(#${willowL})`} strokeWidth="0.9" />
          {/* Tender willow leaflets */}
          <g fill="#84cc16" fillOpacity="0.34">
            <path d="M20 56 C12 60, 10 68, 16 74 C21 68, 22 61, 20 56 Z" />
            <path d="M22 118 C30 123, 31 131, 25 137 C20 131, 19 124, 22 118 Z" />
            <path d="M40 86 C32 91, 30 99, 36 105 C41 99, 42 92, 40 86 Z" />
            <path d="M42 162 C50 167, 51 175, 45 181 C40 175, 39 168, 42 162 Z" />
            <path d="M60 104 C68 109, 69 117, 63 123 C58 117, 57 110, 60 104 Z" />
          </g>
          {/* Reaching sakura twig */}
          <path
            d="M0 174 C28 164, 56 152, 92 142"
            stroke="#78350f"
            strokeOpacity="0.26"
            strokeWidth="1.5"
            strokeLinecap="round"
          />
          <g transform="translate(88 140)" fill="#f472b6" fillOpacity="0.46">
            <circle cx="0" cy="-5" r="3.4" />
            <circle cx="4.8" cy="-1.4" r="3.4" />
            <circle cx="3" cy="4.2" r="3.4" />
            <circle cx="-3" cy="4.2" r="3.4" />
            <circle cx="-4.8" cy="-1.4" r="3.4" />
            <circle cx="0" cy="0" r="1.5" fill="#fde047" fillOpacity="0.72" />
          </g>
        </svg>

        {/* Mid-right weeping willow & peach blossom bough */}
        <svg
          viewBox="0 0 156 320"
          className="festival-side-breeze absolute top-[18%] right-0 h-[310px] w-[144px] -scale-x-100 opacity-80 max-xl:opacity-48 max-lg:hidden"
          fill="none"
        >
          <defs>
            <linearGradient id={willowR} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#65a30d" stopOpacity="0.46" />
              <stop offset="70%" stopColor="#84cc16" stopOpacity="0.28" />
              <stop offset="100%" stopColor="#a3e635" stopOpacity="0" />
            </linearGradient>
          </defs>
          <path d="M18 0 C22 72, 16 154, 24 268" stroke={`url(#${willowR})`} strokeWidth="1.2" />
          <path d="M40 0 C46 82, 36 168, 48 294" stroke={`url(#${willowR})`} strokeWidth="1" />
          <path d="M64 0 C58 68, 68 136, 60 232" stroke={`url(#${willowR})`} strokeWidth="0.9" />
          <g fill="#84cc16" fillOpacity="0.32">
            <path d="M20 72 C12 76, 10 84, 16 90 C21 84, 22 77, 20 72 Z" />
            <path d="M42 138 C50 143, 51 151, 45 157 C40 151, 39 144, 42 138 Z" />
            <path d="M62 110 C70 115, 71 123, 65 129 C60 123, 59 116, 62 110 Z" />
          </g>
          <path
            d="M0 198 C30 184, 62 172, 98 164"
            stroke="#78350f"
            strokeOpacity="0.24"
            strokeWidth="1.4"
            strokeLinecap="round"
          />
          <g transform="translate(94 162)" fill="#f472b6" fillOpacity="0.44">
            <circle cx="0" cy="-4.6" r="3.1" />
            <circle cx="4.4" cy="-1.2" r="3.1" />
            <circle cx="2.7" cy="3.8" r="3.1" />
            <circle cx="-2.7" cy="3.8" r="3.1" />
            <circle cx="-4.4" cy="-1.2" r="3.1" />
            <circle cx="0" cy="0" r="1.4" fill="#fde047" fillOpacity="0.7" />
          </g>
        </svg>

        {/* Bottom misty spring hill wash */}
        <svg
          viewBox="0 0 280 150"
          className="absolute bottom-0 left-0 h-[142px] w-[264px] max-xl:opacity-55 max-lg:hidden"
          fill="none"
        >
          <defs>
            <linearGradient id={hillL} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#f472b6" stopOpacity="0.14" />
              <stop offset="100%" stopColor="#a3e635" stopOpacity="0.06" />
            </linearGradient>
          </defs>
          <path d="M0 150 L0 88 C62 66, 134 94, 240 150 Z" fill={`url(#${hillL})`} />
        </svg>
        <svg
          viewBox="0 0 280 150"
          className="absolute right-0 bottom-0 h-[142px] w-[264px] -scale-x-100 max-xl:opacity-55 max-lg:hidden"
          fill="none"
        >
          <defs>
            <linearGradient id={hillR} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#84cc16" stopOpacity="0.13" />
              <stop offset="100%" stopColor="#f472b6" stopOpacity="0.06" />
            </linearGradient>
          </defs>
          <path d="M0 150 L0 94 C66 72, 138 96, 236 150 Z" fill={`url(#${hillR})`} />
        </svg>
      </>
    );
  }

  if (festivalTheme === 'summer-solstice') {
    const padL = `${uid}-side-ss-pl`;
    const padR = `${uid}-side-ss-pr`;

    return (
      <>
        {/* Mid-left lotus pond ripples & rising lotus stem */}
        <svg
          viewBox="0 0 160 280"
          className="festival-side-breeze absolute top-[20%] left-0 h-[264px] w-[148px] opacity-78 max-xl:opacity-45 max-lg:hidden"
          fill="none"
        >
          <defs>
            <linearGradient id={padL} x1="0" y1="0" x2="1" y2="1">
              <stop offset="0%" stopColor="#06b6d4" stopOpacity="0.34" />
              <stop offset="100%" stopColor="#0891b2" stopOpacity="0.12" />
            </linearGradient>
          </defs>
          <ellipse cx="44" cy="96" rx="58" ry="18" stroke="#06b6d4" strokeOpacity="0.24" strokeWidth="1" />
          <ellipse cx="44" cy="96" rx="34" ry="10" stroke="#22d3ee" strokeOpacity="0.22" strokeWidth="0.9" />
          <path
            d="M20 278 C24 218, 36 168, 62 118"
            stroke="#0e7490"
            strokeOpacity="0.28"
            strokeWidth="1.5"
            strokeLinecap="round"
          />
          <path
            d="M24 128 C32 104, 66 96, 94 114 C84 134, 48 140, 24 128 Z"
            fill={`url(#${padL})`}
          />
          {/* Subtle coral lotus bud */}
          <path d="M62 118 C54 104, 56 90, 66 80 C74 90, 76 104, 62 118 Z" fill="#fb7185" fillOpacity="0.36" />
        </svg>

        {/* Mid-right lotus pond leaf & ripples */}
        <svg
          viewBox="0 0 160 280"
          className="festival-side-breeze absolute top-[26%] right-0 h-[264px] w-[148px] -scale-x-100 opacity-78 max-xl:opacity-45 max-lg:hidden"
          fill="none"
        >
          <defs>
            <linearGradient id={padR} x1="0" y1="0" x2="1" y2="1">
              <stop offset="0%" stopColor="#06b6d4" stopOpacity="0.34" />
              <stop offset="100%" stopColor="#0891b2" stopOpacity="0.12" />
            </linearGradient>
          </defs>
          <ellipse cx="48" cy="108" rx="56" ry="16" stroke="#06b6d4" strokeOpacity="0.24" strokeWidth="1" />
          <ellipse cx="48" cy="108" rx="32" ry="9" stroke="#22d3ee" strokeOpacity="0.22" strokeWidth="0.9" />
          <path
            d="M18 278 C26 218, 42 172, 68 124"
            stroke="#0e7490"
            strokeOpacity="0.28"
            strokeWidth="1.5"
            strokeLinecap="round"
          />
          <path
            d="M26 134 C34 110, 68 102, 96 120 C86 140, 50 146, 26 134 Z"
            fill={`url(#${padR})`}
          />
          <path d="M68 124 C60 110, 62 96, 72 86 C80 96, 82 110, 68 124 Z" fill="#fb7185" fillOpacity="0.34" />
        </svg>

        {/* Bottom cool turquoise water ripples */}
        <svg
          viewBox="0 0 280 150"
          className="absolute bottom-0 left-0 h-[142px] w-[264px] max-xl:opacity-55 max-lg:hidden"
          fill="none"
        >
          <path d="M0 150 L0 108 C64 96, 140 118, 240 150 Z" fill="#06b6d4" fillOpacity="0.11" />
          <ellipse cx="76" cy="128" rx="58" ry="12" stroke="#06b6d4" strokeOpacity="0.22" strokeWidth="1" />
          <ellipse cx="76" cy="128" rx="30" ry="6" stroke="#22d3ee" strokeOpacity="0.2" strokeWidth="0.85" />
        </svg>
        <svg
          viewBox="0 0 280 150"
          className="absolute right-0 bottom-0 h-[142px] w-[264px] -scale-x-100 max-xl:opacity-55 max-lg:hidden"
          fill="none"
        >
          <path d="M0 150 L0 108 C64 96, 140 118, 240 150 Z" fill="#06b6d4" fillOpacity="0.11" />
          <ellipse cx="76" cy="128" rx="58" ry="12" stroke="#06b6d4" strokeOpacity="0.22" strokeWidth="1" />
        </svg>
      </>
    );
  }

  if (festivalTheme === 'mid-autumn') {
    const moonHalo = `${uid}-side-ma-halo`;
    const lakeL = `${uid}-side-ma-ll`;
    const lakeR = `${uid}-side-ma-lr`;

    return (
      <>
        {/* Mid-left ethereal moonlit halo arc & cloud scrolls */}
        <svg
          viewBox="0 0 160 280"
          className="absolute top-[16%] left-0 h-[270px] w-[150px] opacity-82 max-xl:opacity-48 max-lg:hidden"
          fill="none"
        >
          <defs>
            <radialGradient id={moonHalo} cx="10%" cy="38%" r="72%">
              <stop offset="0%" stopColor="#fde68a" stopOpacity="0.34" />
              <stop offset="55%" stopColor="#818cf8" stopOpacity="0.14" />
              <stop offset="100%" stopColor="#4338ca" stopOpacity="0" />
            </radialGradient>
          </defs>
          <circle cx="16" cy="108" r="96" fill={`url(#${moonHalo})`} />
          <circle cx="16" cy="108" r="56" stroke="#fde68a" strokeOpacity="0.24" strokeWidth="0.95" strokeDasharray="3 6" />
          <path
            d="M0 156 C22 146, 46 146, 62 156 C76 148, 96 150, 108 160 H0 Z"
            stroke="#818cf8"
            strokeOpacity="0.28"
            strokeWidth="1.15"
          />
          <path d="M78 66 L79.6 70 L83.6 71.6 L79.6 73.2 L78 77.2 L76.4 73.2 L72.4 71.6 L76.4 70 Z" fill="#fde68a" fillOpacity="0.62" />
        </svg>

        {/* Mid-right silhouetted osmanthus bough & cloud scroll */}
        <svg
          viewBox="0 0 160 280"
          className="festival-side-breeze absolute top-[22%] right-0 h-[270px] w-[150px] opacity-80 max-xl:opacity-48 max-lg:hidden"
          fill="none"
        >
          <path
            d="M160 112 C126 118, 98 134, 62 152"
            stroke="#4338ca"
            strokeOpacity="0.28"
            strokeWidth="1.6"
            strokeLinecap="round"
          />
          <path
            d="M118 124 C104 108, 92 98, 76 92"
            stroke="#4338ca"
            strokeOpacity="0.22"
            strokeWidth="1.15"
            strokeLinecap="round"
          />
          {/* Osmanthus golden floret clusters */}
          <g fill="#facc15" fillOpacity="0.54">
            <circle cx="88" cy="134" r="2.2" />
            <circle cx="94" cy="130" r="1.8" />
            <circle cx="82" cy="138" r="1.9" />
            <circle cx="72" cy="96" r="2.1" />
            <circle cx="78" cy="92" r="1.7" />
            <circle cx="62" cy="152" r="2.3" />
          </g>
          <path
            d="M160 202 C136 192, 114 192, 96 202 C82 194, 62 196, 52 206 H160 Z"
            stroke="#818cf8"
            strokeOpacity="0.24"
            strokeWidth="1.1"
          />
        </svg>

        {/* Bottom moonlit mountain & glowing lake mist */}
        <svg
          viewBox="0 0 280 150"
          className="absolute bottom-0 left-0 h-[142px] w-[264px] max-xl:opacity-55 max-lg:hidden"
          fill="none"
        >
          <defs>
            <linearGradient id={lakeL} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#6366f1" stopOpacity="0.16" />
              <stop offset="100%" stopColor="#fde68a" stopOpacity="0.06" />
            </linearGradient>
          </defs>
          <path d="M0 150 L0 86 C64 62, 140 94, 244 150 Z" fill={`url(#${lakeL})`} />
        </svg>
        <svg
          viewBox="0 0 280 150"
          className="absolute right-0 bottom-0 h-[142px] w-[264px] -scale-x-100 max-xl:opacity-55 max-lg:hidden"
          fill="none"
        >
          <defs>
            <linearGradient id={lakeR} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#4338ca" stopOpacity="0.15" />
              <stop offset="100%" stopColor="#fde68a" stopOpacity="0.06" />
            </linearGradient>
          </defs>
          <path d="M0 150 L0 90 C68 68, 138 96, 236 150 Z" fill={`url(#${lakeR})`} />
        </svg>
      </>
    );
  }

  if (festivalTheme === 'autumn-equinox') {
    const mistL = `${uid}-side-ae-ml`;
    const mistR = `${uid}-side-ae-mr`;

    return (
      <>
        {/* Mid-left arching maple & ginkgo bough */}
        <svg
          viewBox="0 0 156 280"
          className="festival-side-breeze absolute top-[18%] left-0 h-[268px] w-[144px] opacity-80 max-xl:opacity-48 max-lg:hidden"
          fill="none"
        >
          <path
            d="M0 92 C32 106, 62 124, 96 148"
            stroke="#9a3412"
            strokeOpacity="0.30"
            strokeWidth="1.6"
            strokeLinecap="round"
          />
          <path
            d="M34 108 C54 94, 72 86, 90 80"
            stroke="#9a3412"
            strokeOpacity="0.24"
            strokeWidth="1.1"
            strokeLinecap="round"
          />
          {/* Ginkgo golden fan leaves */}
          <path
            d="M88 80 C84 62, 100 54, 108 66 C116 58, 126 70, 112 82 L94 84 Z"
            fill="#eab308"
            fillOpacity="0.36"
          />
          <path
            d="M92 148 C100 132, 120 132, 122 148 C114 156, 102 158, 92 148 Z"
            fill="#ea580c"
            fillOpacity="0.34"
          />
          {/* Maple leaf accent */}
          <path
            d="M52 128 L60 116 L64 126 L76 122 L66 134 L72 144 L60 140 L52 148 L54 136 L44 132 Z"
            fill="#c2410c"
            fillOpacity="0.32"
          />
        </svg>

        {/* Mid-right mirrored autumn bough */}
        <svg
          viewBox="0 0 156 280"
          className="festival-side-breeze absolute top-[24%] right-0 h-[268px] w-[144px] -scale-x-100 opacity-80 max-xl:opacity-48 max-lg:hidden"
          fill="none"
        >
          <path
            d="M0 92 C32 106, 62 124, 96 148"
            stroke="#9a3412"
            strokeOpacity="0.30"
            strokeWidth="1.6"
            strokeLinecap="round"
          />
          <path
            d="M34 108 C54 94, 72 86, 90 80"
            stroke="#9a3412"
            strokeOpacity="0.24"
            strokeWidth="1.1"
            strokeLinecap="round"
          />
          <path
            d="M88 80 C84 62, 100 54, 108 66 C116 58, 126 70, 112 82 L94 84 Z"
            fill="#eab308"
            fillOpacity="0.36"
          />
          <path
            d="M52 128 L60 116 L64 126 L76 122 L66 134 L72 144 L60 140 L52 148 L54 136 L44 132 Z"
            fill="#c2410c"
            fillOpacity="0.32"
          />
        </svg>

        {/* Bottom warm harvest twilight hills */}
        <svg
          viewBox="0 0 280 150"
          className="absolute bottom-0 left-0 h-[142px] w-[264px] max-xl:opacity-55 max-lg:hidden"
          fill="none"
        >
          <defs>
            <linearGradient id={mistL} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#ea580c" stopOpacity="0.14" />
              <stop offset="100%" stopColor="#eab308" stopOpacity="0.06" />
            </linearGradient>
          </defs>
          <path d="M0 150 L0 88 C66 68, 138 98, 240 150 Z" fill={`url(#${mistL})`} />
        </svg>
        <svg
          viewBox="0 0 280 150"
          className="absolute right-0 bottom-0 h-[142px] w-[264px] -scale-x-100 max-xl:opacity-55 max-lg:hidden"
          fill="none"
        >
          <defs>
            <linearGradient id={mistR} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#ca8a04" stopOpacity="0.14" />
              <stop offset="100%" stopColor="#ea580c" stopOpacity="0.06" />
            </linearGradient>
          </defs>
          <path d="M0 150 L0 92 C64 72, 136 96, 236 150 Z" fill={`url(#${mistR})`} />
        </svg>
      </>
    );
  }

  // Winter Solstice: Chinese ink-brush winter plum boughs & ice-crackle window lattice
  const inkL = `${uid}-side-ws-il`;
  const inkR = `${uid}-side-ws-ir`;

  return (
    <>
      <svg
        viewBox="0 0 156 300"
        className="absolute top-[16%] left-0 h-[284px] w-[144px] opacity-82 max-xl:opacity-48 max-lg:hidden"
        fill="none"
      >
        {/* Subtle ice-crackle plum window lines */}
        <path
          d="M0 40 L34 66 L18 118 L48 148 M34 66 L64 46"
          stroke="#94a3b8"
          strokeOpacity="0.24"
          strokeWidth="0.9"
        />
        {/* Angular calligraphic ink-plum branch */}
        <path
          d="M0 184 L38 166 L64 176 L102 146"
          stroke="#475569"
          strokeOpacity="0.34"
          strokeWidth="2.1"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <path
          d="M38 166 L54 132 L78 120"
          stroke="#475569"
          strokeOpacity="0.28"
          strokeWidth="1.35"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        {/* Winter crimson plum blossoms */}
        <g transform="translate(78 120)" fill="#be123c" fillOpacity="0.48">
          <circle cx="0" cy="-4.6" r="3" />
          <circle cx="4.4" cy="-1.2" r="3" />
          <circle cx="2.7" cy="3.8" r="3" />
          <circle cx="-2.7" cy="3.8" r="3" />
          <circle cx="-4.4" cy="-1.2" r="3" />
          <circle cx="0" cy="0" r="1.4" fill="#fde047" fillOpacity="0.78" />
        </g>
        <g transform="translate(102 146)" fill="#e11d48" fillOpacity="0.44">
          <circle cx="0" cy="-3.8" r="2.5" />
          <circle cx="3.6" cy="-1" r="2.5" />
          <circle cx="2.2" cy="3.1" r="2.5" />
          <circle cx="-2.2" cy="3.1" r="2.5" />
          <circle cx="-3.6" cy="-1" r="2.5" />
          <circle cx="0" cy="0" r="1.1" fill="#fef08a" fillOpacity="0.76" />
        </g>
      </svg>

      <svg
        viewBox="0 0 156 300"
        className="absolute top-[22%] right-0 h-[284px] w-[144px] -scale-x-100 opacity-82 max-xl:opacity-48 max-lg:hidden"
        fill="none"
      >
        <path
          d="M0 44 L36 70 L20 120 L52 152"
          stroke="#94a3b8"
          strokeOpacity="0.24"
          strokeWidth="0.9"
        />
        <path
          d="M0 194 L42 174 L68 182 L106 154"
          stroke="#475569"
          strokeOpacity="0.34"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <g transform="translate(104 154)" fill="#be123c" fillOpacity="0.46">
          <circle cx="0" cy="-4.2" r="2.8" />
          <circle cx="4" cy="-1.1" r="2.8" />
          <circle cx="2.4" cy="3.4" r="2.8" />
          <circle cx="-2.4" cy="3.4" r="2.8" />
          <circle cx="-4" cy="-1.1" r="2.8" />
          <circle cx="0" cy="0" r="1.2" fill="#fde047" fillOpacity="0.76" />
        </g>
      </svg>

      {/* Bottom ink-snow slope with faint hearth warmth */}
      <svg
        viewBox="0 0 280 150"
        className="absolute bottom-0 left-0 h-[142px] w-[264px] max-xl:opacity-55 max-lg:hidden"
        fill="none"
      >
        <defs>
          <linearGradient id={inkL} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#64748b" stopOpacity="0.16" />
            <stop offset="100%" stopColor="#cbd5e1" stopOpacity="0.06" />
          </linearGradient>
        </defs>
        <path d="M0 150 L0 94 C66 74, 138 100, 240 150 Z" fill={`url(#${inkL})`} />
      </svg>
      <svg
        viewBox="0 0 280 150"
        className="absolute right-0 bottom-0 h-[142px] w-[264px] -scale-x-100 max-xl:opacity-55 max-lg:hidden"
        fill="none"
      >
        <defs>
          <linearGradient id={inkR} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#9f1239" stopOpacity="0.12" />
            <stop offset="100%" stopColor="#f59e0b" stopOpacity="0.07" />
          </linearGradient>
        </defs>
        <path d="M0 150 L0 96 C66 76, 138 100, 236 150 Z" fill={`url(#${inkR})`} />
      </svg>
    </>
  );
}

/**
 * Full-span (`0% → 100%`) architectural top ceiling crowns for the 5 seasonal
 * solar-term & Mid-Autumn presets, calibrated to span NavRail + main workspace
 * symmetrically while keeping y = 0..26px completely unobstructed.
 */
export function SeasonalCeilingCrown({
  festivalTheme,
  uid,
}: {
  festivalTheme: SeasonalTermThemeId;
  uid: string;
}) {
  if (festivalTheme === 'spring-equinox') {
    const railGrad = `${uid}-ceil-eq-rail`;
    return (
      <>
        <svg
          viewBox="0 0 1200 22"
          preserveAspectRatio="none"
          className="absolute inset-x-0 top-0 h-[22px] w-full"
          fill="none"
        >
          <defs>
            <linearGradient id={railGrad} x1="0" y1="0" x2="1" y2="0">
              <stop offset="0%" stopColor="#db4d7b" stopOpacity="0.58" />
              <stop offset="30%" stopColor="#84cc16" stopOpacity="0.46" />
              <stop offset="50%" stopColor="#f472b6" stopOpacity="0.62" />
              <stop offset="72%" stopColor="#84cc16" stopOpacity="0.46" />
              <stop offset="100%" stopColor="#db4d7b" stopOpacity="0.58" />
            </linearGradient>
          </defs>
          <path
            d="M0 5 C180 9, 360 3, 600 6 C840 9, 1020 3, 1200 6"
            stroke={`url(#${railGrad})`}
            strokeWidth="1.5"
          />
          <path
            d="M0 9 Q150 18 300 9 T600 9 T900 9 T1200 9"
            stroke="#84cc16"
            strokeOpacity="0.28"
            strokeWidth="0.95"
          />
        </svg>

        {/* Left corner peach blossom bough */}
        <svg
          viewBox="0 0 156 26"
          className="absolute top-0 left-2 h-[26px] w-[156px] max-sm:hidden"
          fill="none"
        >
          <path d="M2 5 C34 11, 74 11, 120 4" stroke="#92400e" strokeOpacity="0.54" strokeWidth="1.6" strokeLinecap="round" />
          <path d="M18 8 C24 14, 30 16, 36 14 C32 9, 25 7, 18 8 Z" fill="#84cc16" fillOpacity="0.72" />
          <path d="M72 9 C80 14, 88 14, 94 10 C86 7, 79 7, 72 9 Z" fill="#65a30d" fillOpacity="0.64" />
          <g transform="translate(48 11)" fill="#f472b6">
            <circle cx="0" cy="-3.2" r="2.2" />
            <circle cx="3" cy="-0.8" r="2.2" />
            <circle cx="1.8" cy="2.6" r="2.2" />
            <circle cx="-1.8" cy="2.6" r="2.2" />
            <circle cx="-3" cy="-0.8" r="2.2" />
            <circle cx="0" cy="0" r="1" fill="#fef08a" />
          </g>
        </svg>

        {/* Quarter-left returning swallow gliding toward center */}
        <svg
          viewBox="0 0 88 26"
          className="absolute top-0 left-[calc(24%+32px)] h-[26px] w-[88px] -translate-x-1/2 max-md:hidden"
          fill="none"
        >
          <path
            d="M22 14 C32 8, 42 8, 48 12 C56 6, 66 6, 72 11 C64 13, 56 15, 48 15 C42 19, 34 20, 26 21 C32 17, 34 15, 22 14 Z"
            fill="#475569"
            fillOpacity="0.68"
          />
          <circle cx="52" cy="11.5" r="1.2" fill="#f472b6" />
        </svg>

        {/* Quarter-right returning swallow mirrored */}
        <svg
          viewBox="0 0 88 26"
          className="absolute top-0 right-[calc(24%-32px)] h-[26px] w-[88px] translate-x-1/2 max-md:hidden"
          fill="none"
        >
          <path
            d="M66 14 C56 8, 46 8, 40 12 C32 6, 22 6, 16 11 C24 13, 32 15, 40 15 C46 19, 54 20, 62 21 C56 17, 54 15, 66 14 Z"
            fill="#475569"
            fillOpacity="0.68"
          />
          <circle cx="36" cy="11.5" r="1.2" fill="#f472b6" />
        </svg>
      </>
    );
  }

  if (festivalTheme === 'summer-solstice') {
    const waveGrad = `${uid}-ceil-ss-wave`;
    const glowL = `${uid}-ceil-ss-gl`;
    const glowR = `${uid}-ceil-ss-gr`;
    return (
      <>
        <svg
          viewBox="0 0 1200 22"
          preserveAspectRatio="none"
          className="absolute inset-x-0 top-0 h-[22px] w-full"
          fill="none"
        >
          <defs>
            <linearGradient id={waveGrad} x1="0" y1="0" x2="1" y2="0">
              <stop offset="0%" stopColor="#0891b2" stopOpacity="0.62" />
              <stop offset="35%" stopColor="#22d3ee" stopOpacity="0.48" />
              <stop offset="50%" stopColor="#fb7185" stopOpacity="0.56" />
              <stop offset="68%" stopColor="#22d3ee" stopOpacity="0.48" />
              <stop offset="100%" stopColor="#0891b2" stopOpacity="0.62" />
            </linearGradient>
          </defs>
          <rect x="0" y="0" width="1200" height="2" fill={`url(#${waveGrad})`} />
          <path
            d="M0 9 Q100 15 200 9 T400 9 T600 9 T800 9 T1000 9 T1200 9"
            stroke="#06b6d4"
            strokeOpacity="0.34"
            strokeWidth="1"
          />
        </svg>

        {/* Left corner fluted lotus pad & morning dew */}
        <svg
          viewBox="0 0 156 26"
          className="absolute top-0 left-2 h-[26px] w-[156px] max-sm:hidden"
          fill="none"
        >
          <path d="M2 0 H108 C92 12, 54 16, 18 12 C10 11, 4 7, 2 0 Z" fill="#0891b2" fillOpacity="0.22" />
          <path d="M16 10 C42 15, 76 14, 104 4" stroke="#06b6d4" strokeOpacity="0.56" strokeWidth="1.2" />
          <circle cx="48" cy="11" r="2.2" fill="#ecfeff" stroke="#22d3ee" strokeWidth="0.7" />
          <circle cx="82" cy="9" r="1.7" fill="#fb7185" fillOpacity="0.78" />
        </svg>

        {/* Quarter-left luminous firefly-dewdrop */}
        <svg
          viewBox="0 0 64 26"
          className="festival-ceiling-twinkle absolute top-0 left-[calc(24%+32px)] h-[26px] w-[64px] -translate-x-1/2 max-md:hidden"
          fill="none"
        >
          <defs>
            <radialGradient id={glowL} cx="50%" cy="50%" r="50%">
              <stop offset="0%" stopColor="#bef264" stopOpacity="0.92" />
              <stop offset="55%" stopColor="#22d3ee" stopOpacity="0.34" />
              <stop offset="100%" stopColor="#0891b2" stopOpacity="0" />
            </radialGradient>
          </defs>
          <line x1="32" y1="0" x2="32" y2="12" stroke="#06b6d4" strokeOpacity="0.42" strokeWidth="0.85" />
          <circle cx="32" cy="15" r="8" fill={`url(#${glowL})`} />
          <circle cx="32" cy="15" r="2.2" fill="#ecfccb" />
        </svg>

        {/* Quarter-right luminous firefly-dewdrop */}
        <svg
          viewBox="0 0 64 26"
          className="festival-ceiling-twinkle absolute top-0 right-[calc(24%-32px)] h-[26px] w-[64px] translate-x-1/2 max-md:hidden"
          fill="none"
        >
          <defs>
            <radialGradient id={glowR} cx="50%" cy="50%" r="50%">
              <stop offset="0%" stopColor="#bef264" stopOpacity="0.92" />
              <stop offset="55%" stopColor="#22d3ee" stopOpacity="0.34" />
              <stop offset="100%" stopColor="#0891b2" stopOpacity="0" />
            </radialGradient>
          </defs>
          <line x1="32" y1="0" x2="32" y2="12" stroke="#06b6d4" strokeOpacity="0.42" strokeWidth="0.85" />
          <circle cx="32" cy="15" r="8" fill={`url(#${glowR})`} />
          <circle cx="32" cy="15" r="2.2" fill="#ecfccb" />
        </svg>
      </>
    );
  }

  if (festivalTheme === 'mid-autumn') {
    const skyRail = `${uid}-ceil-ma-rail`;
    const lanL = `${uid}-ceil-ma-ll`;
    const lanR = `${uid}-ceil-ma-lr`;

    return (
      <>
        <svg
          viewBox="0 0 1200 22"
          preserveAspectRatio="none"
          className="absolute inset-x-0 top-0 h-[22px] w-full"
          fill="none"
        >
          <defs>
            <linearGradient id={skyRail} x1="0" y1="0" x2="1" y2="0">
              <stop offset="0%" stopColor="#4338ca" stopOpacity="0.68" />
              <stop offset="30%" stopColor="#818cf8" stopOpacity="0.54" />
              <stop offset="50%" stopColor="#fde047" stopOpacity="0.78" />
              <stop offset="70%" stopColor="#818cf8" stopOpacity="0.54" />
              <stop offset="100%" stopColor="#4338ca" stopOpacity="0.68" />
            </linearGradient>
          </defs>
          <rect x="0" y="0" width="1200" height="2" fill={`url(#${skyRail})`} />
          <path
            d="M0 9 C90 4, 180 14, 270 9 C360 4, 450 14, 540 9 C630 4, 720 14, 810 9 C900 4, 990 14, 1080 9 C1140 6, 1170 8, 1200 9"
            stroke="#eab308"
            strokeOpacity="0.34"
            strokeWidth="0.95"
          />
        </svg>

        {/* Left corner moon-cloud scroll & crescent star */}
        <svg
          viewBox="0 0 148 24"
          className="absolute top-0 left-2 h-[24px] w-[148px] max-sm:hidden"
          fill="none"
        >
          <path
            d="M6 12 C16 6, 30 6, 38 12 C46 7, 60 8, 66 14"
            stroke="#818cf8"
            strokeOpacity="0.62"
            strokeWidth="1.25"
            strokeLinecap="round"
          />
          <path
            d="M84 5 A5.5 5.5 0 1 0 91 12.5 A4.4 4.4 0 1 1 84 5 Z"
            fill="#facc15"
          />
          <circle cx="102" cy="9" r="1.4" fill="#fde68a" />
        </svg>

        {/* Quarter-left warm glass moon-lantern */}
        <svg
          viewBox="0 0 44 26"
          className="festival-ceiling-twinkle absolute top-0 left-[calc(24%+32px)] h-[26px] w-[44px] -translate-x-1/2 max-md:hidden"
          fill="none"
        >
          <defs>
            <radialGradient id={lanL} cx="50%" cy="50%" r="50%">
              <stop offset="0%" stopColor="#fef9c3" stopOpacity="0.94" />
              <stop offset="60%" stopColor="#facc15" stopOpacity="0.34" />
              <stop offset="100%" stopColor="#4338ca" stopOpacity="0" />
            </radialGradient>
          </defs>
          <line x1="22" y1="0" x2="22" y2="7" stroke="#eab308" strokeWidth="1" />
          <circle cx="22" cy="13" r="9.5" fill={`url(#${lanL})`} />
          <circle cx="22" cy="13" r="4.8" fill="#fef08a" stroke="#4338ca" strokeOpacity="0.6" strokeWidth="0.9" />
          <line x1="22" y1="18" x2="22" y2="24" stroke="#eab308" strokeWidth="0.9" strokeLinecap="round" />
        </svg>

        {/* Quarter-right warm glass moon-lantern */}
        <svg
          viewBox="0 0 44 26"
          className="festival-ceiling-twinkle absolute top-0 right-[calc(24%-32px)] h-[26px] w-[44px] translate-x-1/2 max-md:hidden"
          fill="none"
        >
          <defs>
            <radialGradient id={lanR} cx="50%" cy="50%" r="50%">
              <stop offset="0%" stopColor="#fef9c3" stopOpacity="0.94" />
              <stop offset="60%" stopColor="#facc15" stopOpacity="0.34" />
              <stop offset="100%" stopColor="#4338ca" stopOpacity="0" />
            </radialGradient>
          </defs>
          <line x1="22" y1="0" x2="22" y2="7" stroke="#eab308" strokeWidth="1" />
          <circle cx="22" cy="13" r="9.5" fill={`url(#${lanR})`} />
          <circle cx="22" cy="13" r="4.8" fill="#fef08a" stroke="#4338ca" strokeOpacity="0.6" strokeWidth="0.9" />
          <line x1="22" y1="18" x2="22" y2="24" stroke="#eab308" strokeWidth="0.9" strokeLinecap="round" />
        </svg>
      </>
    );
  }

  if (festivalTheme === 'autumn-equinox') {
    const copperRail = `${uid}-ceil-ae-rail`;
    return (
      <>
        <svg
          viewBox="0 0 1200 22"
          preserveAspectRatio="none"
          className="absolute inset-x-0 top-0 h-[22px] w-full"
          fill="none"
        >
          <defs>
            <linearGradient id={copperRail} x1="0" y1="0" x2="1" y2="0">
              <stop offset="0%" stopColor="#c2410c" stopOpacity="0.66" />
              <stop offset="28%" stopColor="#eab308" stopOpacity="0.58" />
              <stop offset="50%" stopColor="#ea580c" stopOpacity="0.68" />
              <stop offset="72%" stopColor="#eab308" stopOpacity="0.58" />
              <stop offset="100%" stopColor="#c2410c" stopOpacity="0.66" />
            </linearGradient>
          </defs>
          <rect x="0" y="0" width="1200" height="2" fill={`url(#${copperRail})`} />
          <path
            d="M0 7 C180 12, 380 4, 600 8 C820 12, 1020 4, 1200 8"
            stroke="#d97706"
            strokeOpacity="0.34"
            strokeWidth="1"
          />
        </svg>

        {/* Left corner crimson maple & golden ginkgo sprig */}
        <svg
          viewBox="0 0 156 26"
          className="absolute top-0 left-2 h-[26px] w-[156px] max-sm:hidden"
          fill="none"
        >
          <path d="M2 5 C36 10, 74 10, 118 4" stroke="#9a3412" strokeOpacity="0.58" strokeWidth="1.5" strokeLinecap="round" />
          {/* Ginkgo fan */}
          <path d="M36 9 C34 18, 44 22, 48 16 C52 22, 60 17, 54 9 Z" fill="#eab308" fillOpacity="0.82" />
          {/* Maple leaf */}
          <path d="M78 6 L84 14 L92 11 L86 18 L89 23 L81 20 L74 23 L76 17 L70 12 Z" fill="#ea580c" fillOpacity="0.78" />
        </svg>

        {/* Quarter-left suspended ginkgo fan */}
        <svg
          viewBox="0 0 56 26"
          className="absolute top-0 left-[calc(24%+32px)] h-[26px] w-[56px] -translate-x-1/2 max-md:hidden"
          fill="none"
        >
          <line x1="28" y1="0" x2="28" y2="9" stroke="#b45309" strokeOpacity="0.55" strokeWidth="0.95" />
          <path d="M28 9 C18 11, 15 19, 24 22 L28 17 L32 22 C41 19, 38 11, 28 9 Z" fill="#eab308" fillOpacity="0.80" stroke="#fef08a" strokeWidth="0.6" />
        </svg>

        {/* Quarter-right suspended ginkgo fan */}
        <svg
          viewBox="0 0 56 26"
          className="absolute top-0 right-[calc(24%-32px)] h-[26px] w-[56px] translate-x-1/2 max-md:hidden"
          fill="none"
        >
          <line x1="28" y1="0" x2="28" y2="9" stroke="#b45309" strokeOpacity="0.55" strokeWidth="0.95" />
          <path d="M28 9 C18 11, 15 19, 24 22 L28 17 L32 22 C41 19, 38 11, 28 9 Z" fill="#ea580c" fillOpacity="0.76" stroke="#fed7aa" strokeWidth="0.6" />
        </svg>
      </>
    );
  }

  // Winter Solstice: Ink-wash plum branch & frost-silver Nine-Nine Plum ceiling crown
  const frostRail = `${uid}-ceil-ws-rail`;
  return (
    <>
      <svg
        viewBox="0 0 1200 24"
        preserveAspectRatio="none"
        className="absolute inset-x-0 top-0 h-[24px] w-full"
        fill="none"
      >
        <defs>
          <linearGradient id={frostRail} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#e2e8f0" stopOpacity="0.88" />
            <stop offset="65%" stopColor="#cbd5e1" stopOpacity="0.40" />
            <stop offset="100%" stopColor="#94a3b8" stopOpacity="0" />
          </linearGradient>
        </defs>
        <path
          d="M0 0 H1200 V7 C1060 11, 900 4, 720 8 C540 12, 360 4, 180 9 C90 11, 36 8, 0 11 Z"
          fill={`url(#${frostRail})`}
        />
        <path
          d="M0 5 L210 8 L390 4 L600 7 L820 4 L1010 8 L1200 5"
          stroke="#475569"
          strokeOpacity="0.34"
          strokeWidth="1.2"
        />
      </svg>

      {/* Left corner ink-plum twig & crimson blossom */}
      <svg
        viewBox="0 0 156 26"
        className="absolute top-0 left-2 h-[26px] w-[156px] max-sm:hidden"
        fill="none"
      >
        <path d="M2 5 L38 10 L68 6 L112 11" stroke="#334155" strokeOpacity="0.68" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" />
        <g transform="translate(46 11)" fill="#be123c">
          <circle cx="0" cy="-3.2" r="2.2" />
          <circle cx="3" cy="-0.8" r="2.2" />
          <circle cx="1.8" cy="2.6" r="2.2" />
          <circle cx="-1.8" cy="2.6" r="2.2" />
          <circle cx="-3" cy="-0.8" r="2.2" />
          <circle cx="0" cy="0" r="1" fill="#fde047" />
        </g>
        <circle cx="88" cy="9" r="2.1" fill="#e11d48" />
      </svg>

      {/* Quarter-left Nine-Nine Plum blossom prism */}
      <svg
        viewBox="0 0 56 26"
        className="absolute top-0 left-[calc(24%+32px)] h-[26px] w-[56px] -translate-x-1/2 max-md:hidden"
        fill="none"
      >
        <line x1="28" y1="0" x2="28" y2="10" stroke="#64748b" strokeOpacity="0.48" strokeWidth="0.9" />
        <g transform="translate(28 14)" fill="#be123c" fillOpacity="0.82">
          <circle cx="0" cy="-3.2" r="2.1" />
          <circle cx="3" cy="-0.8" r="2.1" />
          <circle cx="1.8" cy="2.5" r="2.1" />
          <circle cx="-1.8" cy="2.5" r="2.1" />
          <circle cx="-3" cy="-0.8" r="2.1" />
          <circle cx="0" cy="0" r="1" fill="#fde047" />
        </g>
      </svg>

      {/* Quarter-right Nine-Nine Plum blossom prism */}
      <svg
        viewBox="0 0 56 26"
        className="absolute top-0 right-[calc(24%-32px)] h-[26px] w-[56px] translate-x-1/2 max-md:hidden"
        fill="none"
      >
        <line x1="28" y1="0" x2="28" y2="10" stroke="#64748b" strokeOpacity="0.48" strokeWidth="0.9" />
        <g transform="translate(28 14)" fill="#be123c" fillOpacity="0.82">
          <circle cx="0" cy="-3.2" r="2.1" />
          <circle cx="3" cy="-0.8" r="2.1" />
          <circle cx="1.8" cy="2.5" r="2.1" />
          <circle cx="-1.8" cy="2.5" r="2.1" />
          <circle cx="-3" cy="-0.8" r="2.1" />
          <circle cx="0" cy="0" r="1" fill="#fde047" />
        </g>
      </svg>
    </>
  );
}
