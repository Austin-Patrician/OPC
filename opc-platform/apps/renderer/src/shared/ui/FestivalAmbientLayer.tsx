import { memo, useEffect, useId, useRef, useState } from 'react';
import type { FestivalThemeId } from '@opc/shared/themePresets';
import {
  isSeasonalTermTheme,
  SeasonalCeilingCrown,
  SeasonalSideFlankContinuity,
} from './FestivalSeasonalArtwork';

interface FestivalAmbientLayerProps {
  festivalTheme: FestivalThemeId;
  activeRouteIsChat: boolean;
  /** True on routes whose background becomes transparent in festival mode (Chat & Settings). */
  hasTransparentCanvas?: boolean;
}

interface Particle {
  x: number;
  y: number;
  size: number;
  vx: number;
  vy: number;
  phase: number;
  tumblePhase: number;
  tumbleSpeed: number;
  alpha: number;
  rot: number;
  vRot: number;
  variant: 0 | 1 | 2;
  depth: number;
  marginLocked: boolean;
}

const REDUCED_MOTION_QUERY = '(prefers-reduced-motion: reduce)';

/** Places ~68% of particles in the outer left/right wings so the screen feels lush without cluttering central reading text. */
function pickMarginWeightedX(width: number, marginLocked: boolean): number {
  if (!marginLocked) {
    return Math.random() * width;
  }
  const wingWidth = Math.max(48, width * 0.25);
  return Math.random() < 0.5 ? Math.random() * wingWidth : width - Math.random() * wingWidth;
}

function createParticles(
  festivalTheme: Exclude<FestivalThemeId, 'none'>,
  width: number,
  height: number,
): Particle[] {
  const count =
    festivalTheme === 'christmas'
      ? 46
      : festivalTheme === 'spring-equinox' ||
          festivalTheme === 'mid-autumn' ||
          festivalTheme === 'winter-solstice'
        ? 42
        : festivalTheme === 'new-year' ||
            festivalTheme === 'summer-solstice' ||
            festivalTheme === 'autumn-equinox'
          ? 40
          : festivalTheme === 'spring-festival'
            ? 38
            : festivalTheme === 'dragon-boat'
              ? 36
              : 40;

  const particles: Particle[] = [];
  for (let i = 0; i < count; i++) {
    const depth = i % 3 === 0 ? 0.65 : i % 3 === 1 ? 0.92 : 1.22;
    const marginLocked = i % 10 < 7;
    const upward = festivalTheme === 'new-year' || festivalTheme === 'summer-solstice';
    const baseVy = upward
      ? -(festivalTheme === 'summer-solstice' ? 7 + Math.random() * 11 : 10 + Math.random() * 15) *
        depth
      : festivalTheme === 'dragon-boat' || festivalTheme === 'mid-autumn'
        ? (8 + Math.random() * 11) * depth
        : (11 + Math.random() * 14) * depth;

    const baseVx =
      festivalTheme === 'christmas' || festivalTheme === 'winter-solstice'
        ? (2.5 + Math.random() * 5.5) * depth
        : festivalTheme === 'dragon-boat' ||
            festivalTheme === 'spring-equinox' ||
            festivalTheme === 'autumn-equinox'
          ? (5 + Math.random() * 8) * depth
          : (Math.random() - 0.5) * 10;

    particles.push({
      x: pickMarginWeightedX(width, marginLocked),
      y: Math.random() * height,
      size: (2.4 + Math.random() * 2.8) * depth,
      vx: baseVx,
      vy: baseVy,
      phase: Math.random() * Math.PI * 2,
      tumblePhase: Math.random() * Math.PI * 2,
      tumbleSpeed: 0.95 + Math.random() * 1.45,
      alpha: Math.min(0.84, (0.34 + Math.random() * 0.38) * depth),
      rot: Math.random() * Math.PI * 2,
      vRot: (Math.random() - 0.5) * 0.9,
      variant: (i % 3) as 0 | 1 | 2,
      depth,
      marginLocked,
    });
  }
  return particles;
}

/** Attenuates particle opacity smoothly across the central 760px text reading column while keeping outer margins rich and vivid. */
function computeSpatialAlphaFactor(x: number, width: number): number {
  if (width <= 0) return 1;
  const distFromCenter = Math.abs(x / width - 0.5);
  if (distFromCenter >= 0.3) return 1;
  if (distFromCenter <= 0.16) return 0.36;
  const t = (distFromCenter - 0.16) / 0.14;
  return 0.36 + t * 0.64;
}

function drawParticle(
  ctx: CanvasRenderingContext2D,
  p: Particle,
  theme: Exclude<FestivalThemeId, 'none'>,
  isDark: boolean,
  canvasWidth: number,
) {
  const spatialFactor = computeSpatialAlphaFactor(p.x, canvasWidth);
  const effectiveAlpha = p.alpha * spatialFactor;
  if (effectiveAlpha < 0.04) return;

  ctx.save();
  ctx.globalAlpha = effectiveAlpha;
  ctx.translate(p.x, p.y);
  ctx.rotate(p.rot);

  if (theme === 'christmas') {
    if (p.variant === 2 || (p.variant === 0 && p.size > 3.6)) {
      // Crisp 6-arm snow crystal — cool glacier blue in light mode so it never vanishes on white
      ctx.strokeStyle = isDark ? 'rgba(224, 242, 254, 0.92)' : 'rgba(56, 152, 224, 0.72)';
      ctx.lineWidth = p.size > 4.2 ? 0.95 : 0.78;
      ctx.lineCap = 'round';
      const r = p.size * 1.38;
      for (let arm = 0; arm < 3; arm++) {
        ctx.beginPath();
        ctx.moveTo(-r, 0);
        ctx.lineTo(r, 0);
        ctx.stroke();
        // Delicate crystalline branch ticks on larger flakes
        if (r > 4.4) {
          ctx.beginPath();
          ctx.moveTo(r * 0.52, -r * 0.24);
          ctx.lineTo(r * 0.72, 0);
          ctx.lineTo(r * 0.52, r * 0.24);
          ctx.moveTo(-r * 0.52, -r * 0.24);
          ctx.lineTo(-r * 0.72, 0);
          ctx.lineTo(-r * 0.52, r * 0.24);
          ctx.stroke();
        }
        ctx.rotate(Math.PI / 3);
      }
    } else {
      // Soft atmospheric snow bokeh pearl with legible glacial-blue outer halo on white
      const radius = p.size * 1.45;
      const grad = ctx.createRadialGradient(0, 0, 0, 0, 0, radius);
      if (isDark) {
        grad.addColorStop(0, 'rgba(240, 249, 255, 0.96)');
        grad.addColorStop(0.55, 'rgba(186, 230, 253, 0.54)');
        grad.addColorStop(1, 'rgba(186, 230, 253, 0)');
      } else {
        grad.addColorStop(0, 'rgba(255, 255, 255, 0.98)');
        grad.addColorStop(0.45, 'rgba(125, 200, 252, 0.68)');
        grad.addColorStop(1, 'rgba(56, 152, 224, 0)');
      }
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(0, 0, radius, 0, Math.PI * 2);
      ctx.fill();
    }
  } else if (theme === 'new-year') {
    // Rising champagne starlight glints & sapphire-gold bokeh
    const pulse = 0.74 + 0.26 * Math.sin(p.tumblePhase * 1.8);
    ctx.globalAlpha = effectiveAlpha * pulse;
    if (p.variant === 0) {
      const r = p.size * 1.45;
      ctx.fillStyle = isDark ? '#fde68a' : '#d97706';
      ctx.beginPath();
      ctx.moveTo(0, -r);
      ctx.lineTo(r * 0.22, -r * 0.22);
      ctx.lineTo(r, 0);
      ctx.lineTo(r * 0.22, r * 0.22);
      ctx.lineTo(0, r);
      ctx.lineTo(-r * 0.22, r * 0.22);
      ctx.lineTo(-r, 0);
      ctx.lineTo(-r * 0.22, -r * 0.22);
      ctx.closePath();
      ctx.fill();
    } else if (p.variant === 2) {
      // Faceted midnight-sapphire / champagne micro-diamond
      const r = p.size * 0.85;
      ctx.fillStyle = isDark ? '#93c5fd' : '#1e40af';
      ctx.beginPath();
      ctx.moveTo(0, -r);
      ctx.lineTo(r * 0.7, 0);
      ctx.lineTo(0, r);
      ctx.lineTo(-r * 0.7, 0);
      ctx.closePath();
      ctx.fill();
    } else {
      const r = p.size * 1.05;
      const grad = ctx.createRadialGradient(0, 0, 0, 0, 0, r * 1.5);
      grad.addColorStop(0, isDark ? '#fef3c7' : '#f59e0b');
      grad.addColorStop(0.55, isDark ? 'rgba(251, 191, 36, 0.45)' : 'rgba(217, 119, 6, 0.36)');
      grad.addColorStop(1, 'rgba(245, 158, 11, 0)');
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(0, 0, r * 1.5, 0, Math.PI * 2);
      ctx.fill();
    }
  } else if (theme === 'spring-festival') {
    // Tumbling burnished gold-leaf foil flakes & crimson winter plum petals
    const tumble = Math.max(0.28, Math.abs(Math.cos(p.tumblePhase)));
    ctx.scale(1, tumble);
    if (p.variant === 2) {
      ctx.fillStyle = isDark ? 'rgba(248, 113, 113, 0.86)' : 'rgba(220, 38, 38, 0.62)';
      const r = p.size * 1.1;
      ctx.beginPath();
      ctx.moveTo(0, -r);
      ctx.bezierCurveTo(r * 0.92, -r * 0.5, r * 0.82, r * 0.72, 0, r * 0.88);
      ctx.bezierCurveTo(-r * 0.82, r * 0.72, -r * 0.92, -r * 0.5, 0, -r);
      ctx.fill();
    } else {
      ctx.fillStyle =
        p.variant === 0
          ? isDark
            ? '#fbbf24'
            : '#d97706'
          : isDark
            ? '#fde047'
            : '#eab308';
      const s = p.size * 1.08;
      ctx.beginPath();
      ctx.moveTo(-s * 0.85, -s * 0.38);
      ctx.lineTo(s * 0.68, -s * 0.74);
      ctx.lineTo(s * 0.94, s * 0.46);
      ctx.lineTo(-s * 0.44, s * 0.68);
      ctx.closePath();
      ctx.fill();
    }
  } else if (theme === 'dragon-boat') {
    // Slender ink-jade bamboo blades with pale midrib + jade-rimmed morning dew pearls
    if (p.variant === 2) {
      const r = p.size * 0.85;
      const grad = ctx.createRadialGradient(-r * 0.25, -r * 0.25, 0, 0, 0, r * 1.35);
      grad.addColorStop(0, isDark ? 'rgba(236, 253, 245, 0.95)' : 'rgba(236, 253, 245, 0.95)');
      grad.addColorStop(0.55, isDark ? 'rgba(52, 211, 153, 0.56)' : 'rgba(16, 185, 129, 0.56)');
      grad.addColorStop(1, 'rgba(16, 185, 129, 0)');
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(0, 0, r * 1.35, 0, Math.PI * 2);
      ctx.fill();
    } else {
      ctx.scale(1, Math.max(0.35, Math.abs(Math.cos(p.tumblePhase * 0.72))));
      ctx.fillStyle =
        p.variant === 0
          ? isDark
            ? 'rgba(74, 222, 128, 0.68)'
            : 'rgba(21, 128, 61, 0.52)'
          : isDark
            ? 'rgba(45, 212, 191, 0.58)'
            : 'rgba(13, 148, 136, 0.46)';
      const len = p.size * 2.25;
      ctx.beginPath();
      ctx.moveTo(-len, 0);
      ctx.quadraticCurveTo(0, -p.size * 0.74, len, 0);
      ctx.quadraticCurveTo(0, p.size * 0.74, -len, 0);
      ctx.fill();
      ctx.strokeStyle = isDark ? 'rgba(220, 252, 231, 0.45)' : 'rgba(236, 253, 245, 0.6)';
      ctx.lineWidth = 0.6;
      ctx.beginPath();
      ctx.moveTo(-len * 0.72, 0);
      ctx.lineTo(len * 0.72, 0);
      ctx.stroke();
    }
  } else if (theme === 'spring-equinox') {
    // Tumbling notched sakura/peach blossom petals + tender willow leaflets
    ctx.scale(1, Math.max(0.32, Math.abs(Math.cos(p.tumblePhase * 0.9))));
    if (p.variant === 2) {
      ctx.fillStyle = isDark ? 'rgba(163, 230, 53, 0.72)' : 'rgba(101, 163, 13, 0.56)';
      const len = p.size * 1.95;
      ctx.beginPath();
      ctx.moveTo(-len, 0);
      ctx.quadraticCurveTo(0, -p.size * 0.68, len, 0);
      ctx.quadraticCurveTo(0, p.size * 0.68, -len, 0);
      ctx.fill();
    } else {
      ctx.fillStyle =
        p.variant === 0
          ? isDark
            ? 'rgba(249, 168, 212, 0.86)'
            : 'rgba(219, 77, 123, 0.64)'
          : isDark
            ? 'rgba(253, 164, 175, 0.80)'
            : 'rgba(244, 114, 182, 0.60)';
      const r = p.size * 1.24;
      // Classic notched cherry-blossom petal silhouette
      ctx.beginPath();
      ctx.moveTo(0, r * 0.92);
      ctx.bezierCurveTo(-r * 0.95, r * 0.35, -r * 0.88, -r * 0.72, -r * 0.22, -r * 0.96);
      ctx.lineTo(0, -r * 0.62);
      ctx.lineTo(r * 0.22, -r * 0.96);
      ctx.bezierCurveTo(r * 0.88, -r * 0.72, r * 0.95, r * 0.35, 0, r * 0.92);
      ctx.closePath();
      ctx.fill();
    }
  } else if (theme === 'summer-solstice') {
    // Rising luminous fireflies, cyan pond dew pearls & rare coral lotus petal wisps
    if (p.variant === 2) {
      ctx.scale(1, Math.max(0.35, Math.abs(Math.cos(p.tumblePhase * 0.8))));
      ctx.fillStyle = isDark ? 'rgba(253, 164, 175, 0.74)' : 'rgba(244, 63, 94, 0.52)';
      const r = p.size * 1.15;
      ctx.beginPath();
      ctx.moveTo(0, -r);
      ctx.bezierCurveTo(r * 0.8, -r * 0.3, r * 0.7, r * 0.7, 0, r);
      ctx.bezierCurveTo(-r * 0.7, r * 0.7, -r * 0.8, -r * 0.3, 0, -r);
      ctx.fill();
    } else {
      const pulse = 0.55 + 0.45 * Math.sin(p.tumblePhase * 2.1);
      ctx.globalAlpha = effectiveAlpha * pulse;
      const radius = p.size * 1.65;
      const grad = ctx.createRadialGradient(0, 0, 0, 0, 0, radius);
      if (p.variant === 0) {
        grad.addColorStop(0, isDark ? 'rgba(236, 252, 203, 0.98)' : 'rgba(132, 204, 22, 0.92)');
        grad.addColorStop(0.45, isDark ? 'rgba(190, 242, 100, 0.58)' : 'rgba(163, 230, 53, 0.46)');
        grad.addColorStop(1, 'rgba(163, 230, 53, 0)');
      } else {
        grad.addColorStop(0, isDark ? 'rgba(207, 250, 254, 0.96)' : 'rgba(8, 145, 178, 0.84)');
        grad.addColorStop(0.5, isDark ? 'rgba(34, 211, 238, 0.52)' : 'rgba(34, 211, 238, 0.44)');
        grad.addColorStop(1, 'rgba(6, 182, 212, 0)');
      }
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(0, 0, radius, 0, Math.PI * 2);
      ctx.fill();
    }
  } else if (theme === 'mid-autumn') {
    // 4-petal golden osmanthus florets + twinkling silver-indigo moonlight dust
    if (p.variant === 2) {
      const pulse = 0.65 + 0.35 * Math.sin(p.tumblePhase * 1.9);
      ctx.globalAlpha = effectiveAlpha * pulse;
      const r = p.size * 1.35;
      ctx.fillStyle = isDark ? '#e0e7ff' : '#4f46e5';
      ctx.beginPath();
      ctx.moveTo(0, -r);
      ctx.lineTo(r * 0.24, -r * 0.24);
      ctx.lineTo(r, 0);
      ctx.lineTo(r * 0.24, r * 0.24);
      ctx.lineTo(0, r);
      ctx.lineTo(-r * 0.24, r * 0.24);
      ctx.lineTo(-r, 0);
      ctx.lineTo(-r * 0.24, -r * 0.24);
      ctx.closePath();
      ctx.fill();
    } else {
      ctx.scale(1, Math.max(0.35, Math.abs(Math.cos(p.tumblePhase * 0.85))));
      ctx.fillStyle =
        p.variant === 0
          ? isDark
            ? 'rgba(253, 224, 71, 0.88)'
            : 'rgba(217, 119, 6, 0.72)'
          : isDark
            ? 'rgba(251, 191, 36, 0.82)'
            : 'rgba(202, 138, 4, 0.66)';
      const r = p.size * 0.74;
      for (let petal = 0; petal < 4; petal++) {
        ctx.beginPath();
        ctx.ellipse(0, -r * 0.92, r * 0.44, r * 0.72, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.rotate(Math.PI / 2);
      }
    }
  } else if (theme === 'autumn-equinox') {
    // Swirling golden ginkgo fan leaves + terracotta maple leaves
    ctx.scale(1, Math.max(0.28, Math.abs(Math.cos(p.tumblePhase * 0.95))));
    if (p.variant === 0) {
      // Fan-shaped golden ginkgo leaf with notch & petiole
      ctx.fillStyle = isDark ? 'rgba(250, 204, 21, 0.84)' : 'rgba(202, 138, 4, 0.68)';
      const r = p.size * 1.45;
      ctx.beginPath();
      ctx.moveTo(0, r * 0.72);
      ctx.lineTo(-r * 0.86, -r * 0.12);
      ctx.quadraticCurveTo(-r * 0.52, -r * 0.92, -r * 0.08, -r * 0.74);
      ctx.lineTo(0, -r * 0.36);
      ctx.lineTo(r * 0.08, -r * 0.74);
      ctx.quadraticCurveTo(r * 0.52, -r * 0.92, r * 0.86, -r * 0.12);
      ctx.closePath();
      ctx.fill();
    } else if (p.variant === 1) {
      // Multi-pointed burnt-persimmon maple leaf
      ctx.fillStyle = isDark ? 'rgba(251, 146, 60, 0.82)' : 'rgba(194, 65, 12, 0.66)';
      const r = p.size * 1.4;
      ctx.beginPath();
      ctx.moveTo(0, -r);
      ctx.lineTo(r * 0.28, -r * 0.34);
      ctx.lineTo(r * 0.96, -r * 0.36);
      ctx.lineTo(r * 0.42, r * 0.14);
      ctx.lineTo(r * 0.64, r * 0.82);
      ctx.lineTo(0, r * 0.44);
      ctx.lineTo(-r * 0.64, r * 0.82);
      ctx.lineTo(-r * 0.42, r * 0.14);
      ctx.lineTo(-r * 0.96, -r * 0.36);
      ctx.lineTo(-r * 0.28, -r * 0.34);
      ctx.closePath();
      ctx.fill();
    } else {
      ctx.fillStyle = isDark ? 'rgba(253, 186, 116, 0.76)' : 'rgba(234, 88, 12, 0.58)';
      const s = p.size * 0.95;
      ctx.beginPath();
      ctx.ellipse(0, 0, s * 1.15, s * 0.55, 0, 0, Math.PI * 2);
      ctx.fill();
    }
  } else if (theme === 'winter-solstice') {
    // Ink-silver 6-arm snow crystals + crimson winter plum petals + warm hearth ember
    if (p.variant === 0) {
      ctx.strokeStyle = isDark ? 'rgba(226, 232, 240, 0.86)' : 'rgba(100, 116, 139, 0.64)';
      ctx.lineWidth = p.size > 4 ? 0.92 : 0.76;
      ctx.lineCap = 'round';
      const r = p.size * 1.32;
      for (let arm = 0; arm < 3; arm++) {
        ctx.beginPath();
        ctx.moveTo(-r, 0);
        ctx.lineTo(r, 0);
        ctx.stroke();
        ctx.rotate(Math.PI / 3);
      }
    } else if (p.variant === 1) {
      ctx.scale(1, Math.max(0.32, Math.abs(Math.cos(p.tumblePhase * 0.9))));
      ctx.fillStyle = isDark ? 'rgba(251, 113, 133, 0.84)' : 'rgba(190, 18, 60, 0.64)';
      const r = p.size * 1.05;
      ctx.beginPath();
      ctx.moveTo(0, -r);
      ctx.bezierCurveTo(r * 0.92, -r * 0.45, r * 0.82, r * 0.72, 0, r * 0.88);
      ctx.bezierCurveTo(-r * 0.82, r * 0.72, -r * 0.92, -r * 0.45, 0, -r);
      ctx.fill();
    } else {
      // Subtle warm brazier ember pearl
      const radius = p.size * 1.35;
      const grad = ctx.createRadialGradient(0, 0, 0, 0, 0, radius);
      grad.addColorStop(0, isDark ? 'rgba(254, 240, 138, 0.92)' : 'rgba(217, 119, 6, 0.74)');
      grad.addColorStop(0.55, isDark ? 'rgba(245, 158, 11, 0.36)' : 'rgba(245, 158, 11, 0.30)');
      grad.addColorStop(1, 'rgba(245, 158, 11, 0)');
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(0, 0, radius, 0, Math.PI * 2);
      ctx.fill();
    }
  } else {
    // World Cup: sleek tumbling championship gold & emerald confetti ribbons
    ctx.scale(1, Math.max(0.24, Math.abs(Math.cos(p.tumblePhase * 1.3))));
    ctx.fillStyle =
      p.variant === 0
        ? isDark
          ? '#facc15'
          : '#ca8a04'
        : p.variant === 1
          ? '#10b981'
          : isDark
            ? '#fef08a'
            : '#047857';
    ctx.fillRect(-p.size * 1.05, -p.size * 0.36, p.size * 2.1, p.size * 0.72);
  }

  ctx.restore();
}

/**
 * Full-height workspace festival atmosphere mounted inside `.buddy-main` at `y = 0`:
 * - Continuous vertical ambient veil + bespoke left/right side-flank architectural
 *   framing (`SideFlankContinuity`) bridge the top ceiling seamlessly down through
 *   the middle viewport into the Composer card — eliminating bare mid-page gaps.
 * - Rich margin-weighted drifting particle canvas (`36–46` crisp multi-depth
 *   elements) stays vivid in outer wings and attenuates gently across the central
 *   reading column; adapts cleanly for both Chat (`z-0` behind text) and opaque
 *   non-chat pages (`z-[19]` with horizontal margin mask).
 * - Identical full-span top ceiling crown & translucent skylight (`z-20`) spans
 *   100% of every page cleanly below `TitleBar` (`z-30`).
 */
export const FestivalAmbientLayer = memo(function FestivalAmbientLayer({
  festivalTheme,
  activeRouteIsChat,
  hasTransparentCanvas,
}: FestivalAmbientLayerProps) {
  const usesTransparentStage = hasTransparentCanvas ?? activeRouteIsChat;
  const uid = useId().replace(/:/g, '');
  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [reducedMotion, setReducedMotion] = useState(() =>
    typeof window !== 'undefined' && Boolean(window.matchMedia?.(REDUCED_MOTION_QUERY).matches),
  );
  const [windowFocused, setWindowFocused] = useState(() =>
    typeof document !== 'undefined' ? !document.hidden : true,
  );
  const [contentSkipped, setContentSkipped] = useState(false);

  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return undefined;
    const mq = window.matchMedia(REDUCED_MOTION_QUERY);
    const onMotion = () => setReducedMotion(mq.matches);
    onMotion();
    mq.addEventListener('change', onMotion);
    return () => mq.removeEventListener('change', onMotion);
  }, []);

  useEffect(() => {
    const onVis = () => setWindowFocused(!document.hidden);
    const onBlur = () => setWindowFocused(false);
    const onFocus = () => setWindowFocused(!document.hidden);
    document.addEventListener('visibilitychange', onVis);
    window.addEventListener('blur', onBlur);
    window.addEventListener('focus', onFocus);
    return () => {
      document.removeEventListener('visibilitychange', onVis);
      window.removeEventListener('blur', onBlur);
      window.removeEventListener('focus', onFocus);
    };
  }, []);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return undefined;
    const onAutoState = (event: Event) => {
      const skipped = Boolean((event as Event & { skipped?: boolean }).skipped);
      setContentSkipped(skipped);
    };
    el.addEventListener('contentvisibilityautostatechange', onAutoState);
    return () => el.removeEventListener('contentvisibilityautostatechange', onAutoState);
  }, []);

  const shouldAnimateParticles =
    festivalTheme !== 'none' && !reducedMotion && windowFocused && !contentSkipped;

  useEffect(() => {
    const canvas = canvasRef.current;
    const host = containerRef.current;
    if (!canvas || !host || festivalTheme === 'none') return undefined;
    const ctx = canvas.getContext('2d');
    if (!ctx) return undefined;

    if (!shouldAnimateParticles) {
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      return undefined;
    }

    let width = host.clientWidth || 960;
    let height = host.clientHeight || 680;
    const syncSize = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      width = Math.max(1, host.clientWidth);
      height = Math.max(1, host.clientHeight);
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    syncSize();

    const particles = createParticles(festivalTheme, width, height);
    const observer =
      typeof ResizeObserver !== 'undefined' ? new ResizeObserver(() => syncSize()) : null;
    observer?.observe(host);

    let rafId = 0;
    let lastTs = performance.now();

    const frame = (now: number) => {
      const dt = Math.min(0.05, Math.max(0.001, (now - lastTs) / 1000));
      lastTs = now;
      const isDark = document.documentElement.dataset.theme === 'dark';

      ctx.clearRect(0, 0, width, height);
      for (const p of particles) {
        p.phase += dt * 1.15;
        p.tumblePhase += dt * p.tumbleSpeed;
        const swayAmp =
          festivalTheme === 'dragon-boat' ||
          festivalTheme === 'spring-equinox' ||
          festivalTheme === 'autumn-equinox'
            ? 11
            : festivalTheme === 'summer-solstice'
              ? 10
              : 7;
        p.x += (p.vx + Math.sin(p.phase) * swayAmp) * dt;
        p.y += p.vy * dt;
        p.rot += p.vRot * dt;

        if (p.vy > 0 && p.y > height + 18) {
          p.y = -14;
          p.x = pickMarginWeightedX(width, p.marginLocked);
        } else if (p.vy < 0 && p.y < -18) {
          p.y = height + 14;
          p.x = pickMarginWeightedX(width, p.marginLocked);
        }
        if (p.x < -20) p.x = width + 16;
        if (p.x > width + 20) p.x = -16;

        drawParticle(ctx, p, festivalTheme, isDark, width);
      }

      rafId = window.requestAnimationFrame(frame);
    };

    rafId = window.requestAnimationFrame(frame);
    return () => {
      window.cancelAnimationFrame(rafId);
      observer?.disconnect();
    };
  }, [festivalTheme, shouldAnimateParticles]);

  if (festivalTheme === 'none') return null;

  return (
    <>
      {/* Layer 1 (z-0): Full-window vertical ambient veil + side-flank architectural continuity spanning NavRail & Chat */}
      <div
        aria-hidden="true"
        data-festival-continuity={festivalTheme}
        className="festival-ambient-backdrop pointer-events-none absolute inset-0 z-0 overflow-hidden"
      >
        <div className="festival-canvas-veil absolute inset-0" />
        <div className="festival-floor-glow absolute inset-x-0 bottom-0 h-[220px]" />
        <SideFlankContinuity festivalTheme={festivalTheme} uid={uid} />
      </div>

      {/* Layer 2: Margin-weighted drifting particles — z-0 behind transparent stages (Chat & Settings), z-[19] edge-masked on opaque pages */}
      <div
        ref={containerRef}
        aria-hidden="true"
        data-festival-particles={festivalTheme}
        className={[
          'festival-ambient-particles pointer-events-none absolute inset-0 overflow-hidden',
          usesTransparentStage ? 'z-0' : 'festival-margin-particle-mask z-[19]',
        ].join(' ')}
      >
        <canvas ref={canvasRef} className="absolute inset-0 size-full" />
      </div>

      {/* Layer 3 (z-20): Universal top skylight + full-span ceiling crown + subtle right-rail bezel continuity on EVERY page */}
      <div
        aria-hidden="true"
        data-festival-ceiling={festivalTheme}
        className="festival-ambient-ceiling pointer-events-none absolute inset-x-0 top-0 z-20 h-[124px] overflow-hidden"
      >
        <div className="festival-sky-wash absolute inset-x-0 top-0 h-[116px]" />
        <UniversalCeilingCrown festivalTheme={festivalTheme} uid={uid} />
      </div>

      {/* Subtle vertical edge hairline connecting top ceiling downward along the far right bezel on opaque pages */}
      {!usesTransparentStage ? (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-y-0 right-0 z-[19] w-[36px] overflow-hidden max-lg:hidden"
        >
          <SubtleOuterEdgeLine festivalTheme={festivalTheme} />
        </div>
      ) : null}
    </>
  );
});

/**
 * Full-height left & right side-flank architectural & botanical framing rendered
 * behind Chat content (`z-0`), visually bridging the top ceiling down through
 * the middle viewport into the Composer card while keeping the central reading
 * column completely spotless.
 */
function SideFlankContinuity({
  festivalTheme,
  uid,
}: {
  festivalTheme: Exclude<FestivalThemeId, 'none'>;
  uid: string;
}) {
  if (isSeasonalTermTheme(festivalTheme)) {
    return <SeasonalSideFlankContinuity festivalTheme={festivalTheme} uid={uid} />;
  }

  if (festivalTheme === 'christmas') {
    const frostL = `${uid}-side-xmas-fl`;
    const frostR = `${uid}-side-xmas-fr`;
    const pineL = `${uid}-side-xmas-pl`;
    const pineR = `${uid}-side-xmas-pr`;

    return (
      <>
        {/* Mid-left frosted conservatory glass fern */}
        <svg
          viewBox="0 0 150 260"
          className="absolute top-[22%] left-0 h-[240px] w-[136px] opacity-75 max-xl:opacity-45 max-lg:hidden"
          fill="none"
        >
          <defs>
            <linearGradient id={frostL} x1="0" y1="0" x2="1" y2="0.4">
              <stop offset="0%" stopColor="#93c5fd" stopOpacity="0.62" />
              <stop offset="55%" stopColor="#bae6fd" stopOpacity="0.34" />
              <stop offset="100%" stopColor="#ffffff" stopOpacity="0" />
            </linearGradient>
          </defs>
          <g stroke={`url(#${frostL})`} strokeLinecap="round">
            <path d="M0 120 C26 104, 54 88, 92 66" strokeWidth="1.35" />
            <path d="M16 110 C22 86, 34 66, 48 48" strokeWidth="1" />
            <path d="M36 98 C56 96, 76 100, 98 110" strokeWidth="0.95" />
            <path d="M0 158 C34 166, 68 178, 108 202" strokeWidth="1.25" />
            <path d="M26 165 C42 184, 54 204, 62 226" strokeWidth="0.95" />
            <path d="M56 175 C74 164, 92 160, 112 162" strokeWidth="0.85" />
            {/* Subtle etched 6-arm snow crystals floating along left pane */}
            <path d="M44 26 V40 M37 33 H51 M39 28 L49 38 M49 28 L39 38" strokeWidth="0.9" />
            <path d="M24 224 V234 M19 229 H29" strokeWidth="0.85" />
          </g>
        </svg>

        {/* Mid-right frosted conservatory glass fern */}
        <svg
          viewBox="0 0 150 260"
          className="absolute top-[30%] right-0 h-[240px] w-[136px] -scale-x-100 opacity-75 max-xl:opacity-45 max-lg:hidden"
          fill="none"
        >
          <defs>
            <linearGradient id={frostR} x1="0" y1="0" x2="1" y2="0.4">
              <stop offset="0%" stopColor="#93c5fd" stopOpacity="0.62" />
              <stop offset="55%" stopColor="#bae6fd" stopOpacity="0.34" />
              <stop offset="100%" stopColor="#ffffff" stopOpacity="0" />
            </linearGradient>
          </defs>
          <g stroke={`url(#${frostR})`} strokeLinecap="round">
            <path d="M0 112 C28 96, 58 84, 96 64" strokeWidth="1.35" />
            <path d="M20 102 C28 80, 40 62, 54 46" strokeWidth="1" />
            <path d="M40 92 C62 92, 82 98, 104 108" strokeWidth="0.95" />
            <path d="M0 152 C32 164, 66 180, 102 206" strokeWidth="1.2" />
            <path d="M32 166 C44 186, 54 206, 60 228" strokeWidth="0.9" />
            <path d="M46 28 V42 M39 35 H53 M41 30 L51 40 M51 30 L41 40" strokeWidth="0.9" />
          </g>
        </svg>

        {/* Bottom-left & bottom-right misty Nordic pine horizon connecting into Composer snowbank */}
        <svg
          viewBox="0 0 280 180"
          className="absolute bottom-0 left-0 h-[168px] w-[260px] max-xl:opacity-55 max-lg:hidden"
          fill="none"
        >
          <defs>
            <linearGradient id={pineL} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#0f5132" stopOpacity="0.16" />
              <stop offset="100%" stopColor="#38bdf8" stopOpacity="0.06" />
            </linearGradient>
          </defs>
          <path d="M0 180 L38 66 L64 128 L96 48 L138 148 L164 102 L212 180 Z" fill={`url(#${pineL})`} />
          <path d="M38 66 L26 98 L50 98 Z M96 48 L82 84 L110 84 Z" fill="#ffffff" fillOpacity="0.28" />
          <path d="M0 156 C56 138, 128 148, 240 180 L0 180 Z" fill="#bae6fd" fillOpacity="0.18" />
        </svg>
        <svg
          viewBox="0 0 280 180"
          className="absolute right-0 bottom-0 h-[168px] w-[260px] -scale-x-100 max-xl:opacity-55 max-lg:hidden"
          fill="none"
        >
          <defs>
            <linearGradient id={pineR} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#0f5132" stopOpacity="0.15" />
              <stop offset="100%" stopColor="#38bdf8" stopOpacity="0.06" />
            </linearGradient>
          </defs>
          <path d="M0 180 L44 58 L74 126 L108 72 L152 152 L198 180 Z" fill={`url(#${pineR})`} />
          <path d="M44 58 L31 92 L57 92 Z M108 72 L96 102 L120 102 Z" fill="#ffffff" fillOpacity="0.26" />
          <path d="M0 158 C62 142, 134 150, 232 180 L0 180 Z" fill="#bae6fd" fillOpacity="0.16" />
        </svg>
      </>
    );
  }

  if (festivalTheme === 'new-year') {
    const pilL = `${uid}-side-ny-pl`;
    const pilR = `${uid}-side-ny-pr`;

    return (
      <>
        {/* Left continuous Art Deco champagne vertical pilaster & mid-flank firework filigree */}
        <svg
          viewBox="0 0 140 600"
          preserveAspectRatio="none"
          className="absolute inset-y-4 left-3 h-[calc(100%-32px)] w-[124px] max-xl:opacity-55 max-lg:hidden"
          fill="none"
        >
          <defs>
            <linearGradient id={pilL} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#f59e0b" stopOpacity="0.38" />
              <stop offset="50%" stopColor="#d97706" stopOpacity="0.22" />
              <stop offset="100%" stopColor="#f59e0b" stopOpacity="0.34" />
            </linearGradient>
          </defs>
          <line x1="6" y1="12" x2="6" y2="588" stroke={`url(#${pilL})`} strokeWidth="1" />
          <line x1="12" y1="36" x2="12" y2="564" stroke={`url(#${pilL})`} strokeOpacity="0.55" strokeWidth="0.7" />
        </svg>
        <svg
          viewBox="0 0 140 240"
          className="absolute top-[28%] left-2 h-[220px] w-[132px] max-xl:opacity-50 max-lg:hidden"
          fill="none"
        >
          {/* Mid-left Art Deco diamond node & subtle firework burst */}
          <rect x="8" y="106" width="8" height="8" transform="rotate(45 12 110)" fill="#f59e0b" fillOpacity="0.34" />
          <g stroke="#d97706" strokeOpacity="0.24" strokeWidth="0.9" strokeLinecap="round">
            <path d="M68 62 L68 38 M68 62 L86 44 M68 62 L92 62 M68 62 L84 80 M68 62 L68 86 M68 62 L50 78 M68 62 L44 62 M68 62 L52 44" />
            <circle cx="68" cy="62" r="14" strokeDasharray="2 5" />
          </g>
          <path d="M68 56 L69.8 60.2 L74 62 L69.8 63.8 L68 68 L66.2 63.8 L62 62 L66.2 60.2 Z" fill="#fbbf24" fillOpacity="0.58" />
        </svg>

        {/* Right continuous Art Deco champagne vertical pilaster & lower-mid celestial burst */}
        <svg
          viewBox="0 0 140 600"
          preserveAspectRatio="none"
          className="absolute inset-y-4 right-3 h-[calc(100%-32px)] w-[124px] max-xl:opacity-55 max-lg:hidden"
          fill="none"
        >
          <defs>
            <linearGradient id={pilR} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#f59e0b" stopOpacity="0.38" />
              <stop offset="50%" stopColor="#d97706" stopOpacity="0.22" />
              <stop offset="100%" stopColor="#f59e0b" stopOpacity="0.34" />
            </linearGradient>
          </defs>
          <line x1="134" y1="12" x2="134" y2="588" stroke={`url(#${pilR})`} strokeWidth="1" />
          <line x1="128" y1="36" x2="128" y2="564" stroke={`url(#${pilR})`} strokeOpacity="0.55" strokeWidth="0.7" />
        </svg>
        <svg
          viewBox="0 0 140 240"
          className="absolute top-[42%] right-2 h-[220px] w-[132px] max-xl:opacity-50 max-lg:hidden"
          fill="none"
        >
          <rect x="120" y="106" width="8" height="8" transform="rotate(45 124 110)" fill="#f59e0b" fillOpacity="0.34" />
          <g stroke="#d97706" strokeOpacity="0.24" strokeWidth="0.9" strokeLinecap="round">
            <path d="M64 136 L64 112 M64 136 L82 118 M64 136 L88 136 M64 136 L80 154 M64 136 L64 160 M64 136 L46 152 M64 136 L40 136 M64 136 L48 118" />
          </g>
          <path d="M64 130 L65.8 134.2 L70 136 L65.8 137.8 L64 142 L62.2 137.8 L58 136 L62.2 134.2 Z" fill="#fbbf24" fillOpacity="0.58" />
        </svg>
      </>
    );
  }

  if (festivalTheme === 'spring-festival') {
    const scL = `${uid}-side-sf-l`;
    const scR = `${uid}-side-sf-r`;
    const cloudL = `${uid}-side-sf-cl`;

    return (
      <>
        {/* Vertical Chinese scroll mounting borders (立轴朱砂鎏金双细边) */}
        <svg
          viewBox="0 0 24 600"
          preserveAspectRatio="none"
          className="absolute inset-y-4 left-2.5 h-[calc(100%-32px)] w-[20px] max-xl:opacity-55 max-lg:hidden"
          fill="none"
        >
          <defs>
            <linearGradient id={scL} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#dc2626" stopOpacity="0.4" />
              <stop offset="50%" stopColor="#f59e0b" stopOpacity="0.24" />
              <stop offset="100%" stopColor="#dc2626" stopOpacity="0.36" />
            </linearGradient>
          </defs>
          <line x1="4" y1="10" x2="4" y2="590" stroke={`url(#${scL})`} strokeWidth="1.2" />
          <line x1="9" y1="30" x2="9" y2="570" stroke="#f59e0b" strokeOpacity="0.24" strokeWidth="0.7" />
        </svg>
        <svg
          viewBox="0 0 24 600"
          preserveAspectRatio="none"
          className="absolute inset-y-4 right-2.5 h-[calc(100%-32px)] w-[20px] max-xl:opacity-55 max-lg:hidden"
          fill="none"
        >
          <defs>
            <linearGradient id={scR} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#dc2626" stopOpacity="0.4" />
              <stop offset="50%" stopColor="#f59e0b" stopOpacity="0.24" />
              <stop offset="100%" stopColor="#dc2626" stopOpacity="0.36" />
            </linearGradient>
          </defs>
          <line x1="20" y1="10" x2="20" y2="590" stroke={`url(#${scR})`} strokeWidth="1.2" />
          <line x1="15" y1="30" x2="15" y2="570" stroke="#f59e0b" strokeOpacity="0.24" strokeWidth="0.7" />
        </svg>

        {/* Mid-right ink-wash winter plum blossom branch (中景寒梅探枝) */}
        <svg
          viewBox="0 0 180 220"
          className="absolute top-[28%] right-0 h-[210px] w-[168px] opacity-55 max-xl:opacity-35 max-lg:hidden"
          fill="none"
        >
          <path d="M180 38 C144 58, 114 82, 72 114 C54 128, 36 138, 18 142" stroke="#7f1d1d" strokeOpacity="0.56" strokeWidth="2.2" strokeLinecap="round" />
          <path d="M126 72 C104 62, 82 62, 58 68" stroke="#7f1d1d" strokeOpacity="0.42" strokeWidth="1.4" strokeLinecap="round" />
          <path d="M98 95 C92 122, 82 146, 68 168" stroke="#7f1d1d" strokeOpacity="0.38" strokeWidth="1.25" strokeLinecap="round" />
          {[
            { cx: 132, cy: 66, s: 1.05 },
            { cx: 78, cy: 65, s: 0.85 },
            { cx: 92, cy: 102, s: 0.96 },
            { cx: 48, cy: 132, s: 0.82 },
            { cx: 76, cy: 156, s: 0.78 },
          ].map((b, idx) => (
            <g key={idx} transform={`translate(${b.cx}, ${b.cy}) scale(${b.s})`}>
              <circle cx="0" cy="-4.2" r="3.2" fill="#ef4444" fillOpacity="0.76" />
              <circle cx="4" cy="-1.2" r="3.2" fill="#dc2626" fillOpacity="0.76" />
              <circle cx="2.5" cy="3.5" r="3.2" fill="#ef4444" fillOpacity="0.72" />
              <circle cx="-2.5" cy="3.5" r="3.2" fill="#dc2626" fillOpacity="0.72" />
              <circle cx="-4" cy="-1.2" r="3.2" fill="#f87171" fillOpacity="0.78" />
              <circle cx="0" cy="0" r="1.8" fill="#fde047" />
            </g>
          ))}
        </svg>

        {/* Lower-left embossed auspicious cloud cluster bridging into Composer Xuan paper */}
        <svg
          viewBox="0 0 240 160"
          className="absolute bottom-4 left-2 h-[146px] w-[220px] opacity-42 max-xl:opacity-28 max-lg:hidden"
          fill="none"
        >
          <defs>
            <linearGradient id={cloudL} x1="0" y1="0" x2="1" y2="1">
              <stop offset="0%" stopColor="#f59e0b" stopOpacity="0.72" />
              <stop offset="100%" stopColor="#dc2626" stopOpacity="0.38" />
            </linearGradient>
          </defs>
          <path
            d="M12 128 C28 106, 56 106, 72 122 C84 106, 112 104, 128 118 C144 104, 174 108, 184 126 C202 120, 222 128, 226 144 H4 C4 136, 7 131, 12 128 Z"
            fill="#fef3c7"
            fillOpacity="0.22"
            stroke={`url(#${cloudL})`}
            strokeWidth="1.25"
          />
          <path
            d="M52 94 C64 82, 84 82, 94 92 C104 82, 122 84, 128 96"
            stroke={`url(#${cloudL})`}
            strokeWidth="1"
          />
        </svg>
      </>
    );
  }

  if (festivalTheme === 'dragon-boat') {
    const bamL = `${uid}-side-db-bl`;
    const bamR = `${uid}-side-db-br`;

    return (
      <>
        {/* Left full-height watercolor Song ink-jade bamboo stalk & swaying leaves */}
        <svg
          viewBox="0 0 180 420"
          className="festival-side-breeze absolute bottom-0 left-0 h-[64%] max-h-[460px] w-[168px] opacity-48 max-xl:opacity-30 max-lg:hidden"
          fill="none"
        >
          <defs>
            <linearGradient id={bamL} x1="0" y1="1" x2="1" y2="0">
              <stop offset="0%" stopColor="#065f46" stopOpacity="0.55" />
              <stop offset="55%" stopColor="#16a34a" stopOpacity="0.45" />
              <stop offset="100%" stopColor="#6ee7b7" stopOpacity="0.24" />
            </linearGradient>
          </defs>
          <path d="M24 420 C22 310, 28 210, 44 64" stroke="#15803d" strokeOpacity="0.42" strokeWidth="2.8" strokeLinecap="round" />
          <path d="M54 420 C52 340, 56 266, 68 170" stroke="#0f766e" strokeOpacity="0.28" strokeWidth="1.9" strokeLinecap="round" />
          <path d="M36 142 C68 124, 102 124, 134 140 C102 150, 68 150, 36 142 Z" fill={`url(#${bamL})`} />
          <path d="M30 198 C66 184, 98 188, 126 206 C94 214, 62 210, 30 198 Z" fill={`url(#${bamL})`} />
          <path d="M26 266 C56 254, 86 258, 114 274 C86 280, 56 276, 26 266 Z" fill="#10b981" fillOpacity="0.34" />
          <path d="M58 232 C84 222, 110 226, 136 240 C110 246, 84 242, 58 232 Z" fill="#0d9488" fillOpacity="0.28" />
          <ellipse cx="94" cy="396" rx="64" ry="8" stroke="#10b981" strokeOpacity="0.24" strokeWidth="1" />
        </svg>

        {/* Right watercolor bamboo & misty Jiangnan hills */}
        <svg
          viewBox="0 0 180 400"
          className="festival-side-breeze absolute right-0 bottom-0 h-[58%] max-h-[420px] w-[168px] -scale-x-100 opacity-44 max-xl:opacity-28 max-lg:hidden"
          fill="none"
        >
          <defs>
            <linearGradient id={bamR} x1="0" y1="1" x2="1" y2="0">
              <stop offset="0%" stopColor="#0f766e" stopOpacity="0.52" />
              <stop offset="55%" stopColor="#10b981" stopOpacity="0.4" />
              <stop offset="100%" stopColor="#a7f3d0" stopOpacity="0.22" />
            </linearGradient>
          </defs>
          <path d="M28 400 C26 300, 34 206, 50 86" stroke="#0f766e" strokeOpacity="0.38" strokeWidth="2.4" strokeLinecap="round" />
          <path d="M42 162 C72 146, 104 148, 132 164 C102 172, 72 170, 42 162 Z" fill={`url(#${bamR})`} />
          <path d="M34 226 C64 214, 94 218, 120 234 C92 240, 62 236, 34 226 Z" fill={`url(#${bamR})`} />
          <path d="M0 400 C42 332, 92 340, 168 386 L168 400 Z" fill="#0f766e" fillOpacity="0.14" />
        </svg>
      </>
    );
  }

  // World Cup: vertical stadium touchline rails + tactical penalty-arc & hex-mesh side watermarks
  const railL = `${uid}-side-wc-l`;
  const railR = `${uid}-side-wc-r`;

  return (
    <>
      <svg
        viewBox="0 0 140 600"
        preserveAspectRatio="none"
        className="absolute inset-y-4 left-2.5 h-[calc(100%-32px)] w-[120px] max-xl:opacity-50 max-lg:hidden"
        fill="none"
      >
        <defs>
          <linearGradient id={railL} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#10b981" stopOpacity="0.42" />
            <stop offset="50%" stopColor="#facc15" stopOpacity="0.28" />
            <stop offset="100%" stopColor="#10b981" stopOpacity="0.42" />
          </linearGradient>
        </defs>
        <line x1="6" y1="12" x2="6" y2="588" stroke={`url(#${railL})`} strokeWidth="1.2" />
        <line x1="11" y1="60" x2="11" y2="540" stroke="#10b981" strokeOpacity="0.2" strokeWidth="0.7" strokeDasharray="3 14" />
      </svg>
      <svg
        viewBox="0 0 140 280"
        className="absolute top-[28%] left-0 h-[260px] w-[134px] opacity-38 max-xl:opacity-25 max-lg:hidden"
        fill="none"
      >
        {/* Tactical left penalty arc & subtle hex mesh */}
        <path d="M0 54 H44 V226 H0" stroke="#10b981" strokeOpacity="0.42" strokeWidth="1.1" />
        <path d="M44 96 A56 56 0 0 1 44 184" stroke="#facc15" strokeOpacity="0.42" strokeWidth="1.1" />
        <g stroke="#10b981" strokeOpacity="0.24" strokeWidth="0.85">
          <polygon points="18,128 28,122 38,128 38,140 28,146 18,140" />
          <polygon points="28,146 38,140 48,146 48,158 38,164 28,158" />
        </g>
      </svg>

      <svg
        viewBox="0 0 140 600"
        preserveAspectRatio="none"
        className="absolute inset-y-4 right-2.5 h-[calc(100%-32px)] w-[120px] max-xl:opacity-50 max-lg:hidden"
        fill="none"
      >
        <defs>
          <linearGradient id={railR} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#10b981" stopOpacity="0.42" />
            <stop offset="50%" stopColor="#facc15" stopOpacity="0.28" />
            <stop offset="100%" stopColor="#10b981" stopOpacity="0.42" />
          </linearGradient>
        </defs>
        <line x1="134" y1="12" x2="134" y2="588" stroke={`url(#${railR})`} strokeWidth="1.2" />
        <line x1="129" y1="60" x2="129" y2="540" stroke="#10b981" strokeOpacity="0.2" strokeWidth="0.7" strokeDasharray="3 14" />
      </svg>
      <svg
        viewBox="0 0 140 280"
        className="absolute top-[30%] right-0 h-[260px] w-[134px] -scale-x-100 opacity-38 max-xl:opacity-25 max-lg:hidden"
        fill="none"
      >
        <path d="M0 54 H44 V226 H0" stroke="#10b981" strokeOpacity="0.42" strokeWidth="1.1" />
        <path d="M44 96 A56 56 0 0 1 44 184" stroke="#facc15" strokeOpacity="0.42" strokeWidth="1.1" />
      </svg>
    </>
  );
}

/** Ultra-delicate vertical accent line along the far-right window edge on non-chat pages so top & body stay visually connected. */
function SubtleOuterEdgeLine({
  festivalTheme,
}: {
  festivalTheme: Exclude<FestivalThemeId, 'none'>;
}) {
  const color =
    festivalTheme === 'christmas'
      ? 'rgba(125, 211, 252, 0.35)'
      : festivalTheme === 'new-year'
        ? 'rgba(245, 158, 11, 0.34)'
        : festivalTheme === 'spring-festival'
          ? 'rgba(220, 38, 38, 0.30)'
          : festivalTheme === 'dragon-boat'
            ? 'rgba(22, 163, 74, 0.30)'
            : festivalTheme === 'spring-equinox'
              ? 'rgba(219, 77, 123, 0.32)'
              : festivalTheme === 'summer-solstice'
                ? 'rgba(6, 182, 212, 0.34)'
                : festivalTheme === 'mid-autumn'
                  ? 'rgba(99, 102, 241, 0.34)'
                  : festivalTheme === 'autumn-equinox'
                    ? 'rgba(234, 88, 12, 0.32)'
                    : festivalTheme === 'winter-solstice'
                      ? 'rgba(159, 18, 57, 0.30)'
                      : 'rgba(16, 185, 129, 0.34)';

  return (
    <div
      className="absolute inset-y-4 right-2 w-[1.5px]"
      style={{
        background: `linear-gradient(180deg, ${color} 0%, transparent 55%, ${color} 100%)`,
      }}
    />
  );
}

/**
 * Full-span (`0% → 100%`) architectural window ceiling crown rendered identically
 * across Chat, Schedules, Library, and Settings. Compact along `y = 0..22px` so
 * Settings headings (`y = 28px`), center `VoiceOrb`, and top-right window chrome
 * remain crisp and completely unobstructed.
 */
function UniversalCeilingCrown({
  festivalTheme,
  uid,
}: {
  festivalTheme: Exclude<FestivalThemeId, 'none'>;
  uid: string;
}) {
  if (isSeasonalTermTheme(festivalTheme)) {
    return <SeasonalCeilingCrown festivalTheme={festivalTheme} uid={uid} />;
  }

  if (festivalTheme === 'christmas') {
    const snowSpan = `${uid}-ceil-xmas-snow`;
    const iceL = `${uid}-ceil-xmas-icel`;
    const iceR = `${uid}-ceil-xmas-icer`;
    const bulbL = `${uid}-ceil-xmas-bulbl`;
    const bulbR = `${uid}-ceil-xmas-bulbr`;

    return (
      <>
        <svg
          viewBox="0 0 1200 26"
          preserveAspectRatio="none"
          className="absolute inset-x-0 top-0 h-[24px] w-full"
          fill="none"
        >
          <defs>
            <linearGradient id={snowSpan} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#ffffff" stopOpacity="0.94" />
              <stop offset="62%" stopColor="#e0f2fe" stopOpacity="0.62" />
              <stop offset="100%" stopColor="#bae6fd" stopOpacity="0" />
            </linearGradient>
          </defs>
          <path
            d="M0 0 H1200 V9 C1120 15, 1020 6, 910 11 C800 16, 700 6, 600 9 C500 12, 390 5, 280 11 C170 16, 74 8, 0 14 Z"
            fill={`url(#${snowSpan})`}
          />
          <path
            d="M0 6 Q150 22 300 8 Q450 18 600 7 Q750 18 900 8 Q1050 22 1200 7"
            stroke="#d97706"
            strokeOpacity="0.28"
            strokeWidth="0.9"
          />
        </svg>

        <svg
          viewBox="0 0 164 26"
          className="absolute top-0 left-2 h-[26px] w-[164px] max-sm:hidden"
          fill="none"
        >
          <path d="M2 5 C26 11, 56 11, 96 4" stroke="#15803d" strokeOpacity="0.6" strokeWidth="2.1" strokeLinecap="round" />
          <path d="M8 12 C28 15, 50 13, 74 7" stroke="#166534" strokeOpacity="0.5" strokeWidth="1.6" strokeLinecap="round" />
          <path d="M18 6 L12 14 M32 8 L26 15 M48 8 L42 15 M66 6 L61 13" stroke="#15803d" strokeOpacity="0.45" strokeWidth="1" strokeLinecap="round" />
          <path d="M0 0 H108 C82 5, 56 4, 28 7 C14 8, 6 7, 0 9 Z" fill="#ffffff" fillOpacity="0.82" />
          <circle cx="24" cy="11" r="2.7" fill="#dc2626" />
          <circle cx="23.2" cy="10.1" r="0.85" fill="#fecaca" />
          <circle cx="30" cy="13" r="2.3" fill="#ef4444" />
          <circle cx="29.3" cy="12.2" r="0.7" fill="#fecaca" />
        </svg>

        <svg
          viewBox="0 0 160 44"
          className="absolute top-0 left-[calc(24%+32px)] h-[44px] w-[160px] -translate-x-1/2 max-md:hidden"
          fill="none"
        >
          <defs>
            <linearGradient id={iceL} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#e0f2fe" stopOpacity="0.92" />
              <stop offset="100%" stopColor="#38bdf8" stopOpacity="0.22" />
            </linearGradient>
            <radialGradient id={bulbL} cx="50%" cy="50%" r="50%">
              <stop offset="0%" stopColor="#fef9c3" stopOpacity="0.95" />
              <stop offset="48%" stopColor="#fbbf24" stopOpacity="0.46" />
              <stop offset="100%" stopColor="#fbbf24" stopOpacity="0" />
            </radialGradient>
          </defs>
          <path d="M36 9 L41 9 L38.5 29 Z" fill={`url(#${iceL})`} />
          <path d="M37.8 10 L38.5 25" stroke="#ffffff" strokeOpacity="0.85" strokeWidth="0.65" strokeLinecap="round" />
          <path d="M116 8 L120 8 L118 22 Z" fill={`url(#${iceL})`} />
          <g className="festival-ceiling-twinkle">
            <circle cx="76" cy="15" r="8" fill={`url(#${bulbL})`} />
            <circle cx="76" cy="15" r="2.1" fill="#fef9c3" />
            <circle cx="136" cy="12" r="6.5" fill={`url(#${bulbL})`} />
            <circle cx="136" cy="12" r="1.8" fill="#fde68a" />
          </g>
          <g stroke="#38bdf8" strokeOpacity="0.65" strokeWidth="0.95" strokeLinecap="round">
            <path d="M18 12 V22 M13 17 H23 M14.5 13.5 L21.5 20.5 M21.5 13.5 L14.5 20.5" />
          </g>
        </svg>

        <svg
          viewBox="0 0 160 44"
          className="absolute top-0 right-[calc(24%-32px)] h-[44px] w-[160px] translate-x-1/2 max-md:hidden"
          fill="none"
        >
          <defs>
            <linearGradient id={iceR} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#e0f2fe" stopOpacity="0.92" />
              <stop offset="100%" stopColor="#38bdf8" stopOpacity="0.22" />
            </linearGradient>
            <radialGradient id={bulbR} cx="50%" cy="50%" r="50%">
              <stop offset="0%" stopColor="#fef9c3" stopOpacity="0.95" />
              <stop offset="48%" stopColor="#fbbf24" stopOpacity="0.46" />
              <stop offset="100%" stopColor="#fbbf24" stopOpacity="0" />
            </radialGradient>
          </defs>
          <path d="M44 8 L48 8 L46 23 Z" fill={`url(#${iceR})`} />
          <path d="M118 9 L124 9 L121 31 Z" fill={`url(#${iceR})`} />
          <path d="M120.2 10 L121 26" stroke="#ffffff" strokeOpacity="0.88" strokeWidth="0.7" strokeLinecap="round" />
          <g className="festival-ceiling-twinkle">
            <circle cx="24" cy="12" r="6.5" fill={`url(#${bulbR})`} />
            <circle cx="24" cy="12" r="1.8" fill="#fde68a" />
            <circle cx="84" cy="15" r="8" fill={`url(#${bulbR})`} />
            <circle cx="84" cy="15" r="2.1" fill="#fef9c3" />
          </g>
          <path d="M88 5 C100 3, 114 4, 126 8 C114 10, 100 9, 88 5 Z" fill="#15803d" fillOpacity="0.58" />
          <circle cx="104" cy="7.5" r="2" fill="#dc2626" fillOpacity="0.86" />
        </svg>
      </>
    );
  }

  if (festivalTheme === 'new-year') {
    const railGrad = `${uid}-ceil-ny-rail`;
    const fanL = `${uid}-ceil-ny-fanl`;
    const fanR = `${uid}-ceil-ny-fanr`;

    return (
      <>
        <svg
          viewBox="0 0 1200 12"
          preserveAspectRatio="none"
          className="absolute inset-x-0 top-0 h-[12px] w-full"
          fill="none"
        >
          <defs>
            <linearGradient id={railGrad} x1="0" y1="0" x2="1" y2="0">
              <stop offset="0%" stopColor="#b45309" stopOpacity="0.72" />
              <stop offset="22%" stopColor="#fde68a" stopOpacity="0.92" />
              <stop offset="50%" stopColor="#f59e0b" stopOpacity="0.45" />
              <stop offset="78%" stopColor="#fde68a" stopOpacity="0.92" />
              <stop offset="100%" stopColor="#b45309" stopOpacity="0.72" />
            </linearGradient>
          </defs>
          <rect x="0" y="0" width="1200" height="2.4" fill={`url(#${railGrad})`} />
          <rect x="0" y="2.6" width="1200" height="1.4" fill="#1e3a8a" fillOpacity="0.42" />
          <rect x="0" y="4.5" width="1200" height="0.9" fill={`url(#${railGrad})`} fillOpacity="0.65" />
        </svg>

        <svg
          viewBox="0 0 120 22"
          className="absolute top-0 left-0 h-[22px] w-[120px] max-sm:hidden"
          fill="none"
        >
          <path d="M0 0 H88 L78 7 H16 L8 15 H0 Z" fill="#1e3a8a" fillOpacity="0.18" />
          <path d="M0 4 H76 L68 10 H12 L4 18 H0" stroke="#f59e0b" strokeOpacity="0.6" strokeWidth="0.9" />
          <rect x="92" y="2" width="4.5" height="4.5" transform="rotate(45 94.25 4.25)" fill="#fde047" />
        </svg>

        <svg
          viewBox="0 0 156 44"
          className="absolute top-0 left-[calc(24%+32px)] h-[44px] w-[156px] -translate-x-1/2 max-md:hidden"
          fill="none"
        >
          <defs>
            <linearGradient id={fanL} x1="0" y1="0" x2="1" y2="1">
              <stop offset="0%" stopColor="#fef9c3" />
              <stop offset="55%" stopColor="#f59e0b" />
              <stop offset="100%" stopColor="#b45309" />
            </linearGradient>
          </defs>
          <path d="M36 4 H120 L110 10 H46 Z" fill="#1e3a8a" fillOpacity="0.58" stroke={`url(#${fanL})`} strokeWidth="0.8" />
          <g className="festival-ceiling-twinkle">
            <line x1="78" y1="10" x2="78" y2="28" stroke={`url(#${fanL})`} strokeOpacity="0.58" strokeWidth="0.85" />
            <path d="M78 21 L80.2 26.8 L86 29 L80.2 31.2 L78 37 L75.8 31.2 L70 29 L75.8 26.8 Z" fill={`url(#${fanL})`} />
            <line x1="34" y1="5" x2="34" y2="18" stroke={`url(#${fanL})`} strokeOpacity="0.42" strokeWidth="0.7" />
            <circle cx="34" cy="20" r="1.8" fill="#fef08a" />
            <line x1="122" y1="5" x2="122" y2="16" stroke={`url(#${fanL})`} strokeOpacity="0.42" strokeWidth="0.7" />
            <rect x="120" y="16" width="4" height="4" transform="rotate(45 122 18)" fill="#fde047" />
          </g>
        </svg>

        <svg
          viewBox="0 0 156 44"
          className="absolute top-0 right-[calc(24%-32px)] h-[44px] w-[156px] translate-x-1/2 max-md:hidden"
          fill="none"
        >
          <defs>
            <linearGradient id={fanR} x1="0" y1="0" x2="1" y2="1">
              <stop offset="0%" stopColor="#fef9c3" />
              <stop offset="55%" stopColor="#f59e0b" />
              <stop offset="100%" stopColor="#b45309" />
            </linearGradient>
          </defs>
          <path d="M36 4 H120 L110 10 H46 Z" fill="#1e3a8a" fillOpacity="0.58" stroke={`url(#${fanR})`} strokeWidth="0.8" />
          <g className="festival-ceiling-twinkle">
            <line x1="78" y1="10" x2="78" y2="26" stroke={`url(#${fanR})`} strokeOpacity="0.58" strokeWidth="0.85" />
            <path d="M78 19 L80.2 24.8 L86 27 L80.2 29.2 L78 35 L75.8 29.2 L70 27 L75.8 24.8 Z" fill={`url(#${fanR})`} />
            <line x1="34" y1="5" x2="34" y2="16" stroke={`url(#${fanR})`} strokeOpacity="0.42" strokeWidth="0.7" />
            <rect x="32" y="16" width="4" height="4" transform="rotate(45 34 18)" fill="#fde047" />
            <line x1="122" y1="5" x2="122" y2="20" stroke={`url(#${fanR})`} strokeOpacity="0.42" strokeWidth="0.7" />
            <circle cx="122" cy="22" r="1.8" fill="#fef08a" />
          </g>
        </svg>
      </>
    );
  }

  if (festivalTheme === 'spring-festival') {
    const beamGold = `${uid}-ceil-sf-beam`;
    const goldL = `${uid}-ceil-sf-gl`;
    const lantL = `${uid}-ceil-sf-ll`;
    const goldR = `${uid}-ceil-sf-gr`;
    const lantR = `${uid}-ceil-sf-lr`;

    return (
      <>
        <svg
          viewBox="0 0 1200 14"
          preserveAspectRatio="none"
          className="absolute inset-x-0 top-0 h-[14px] w-full"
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
          <rect x="0" y="0" width="1200" height="4.4" fill="#b91c1c" fillOpacity="0.82" />
          <rect x="0" y="4.2" width="1200" height="1.2" fill={`url(#${beamGold})`} />
          <path
            d="M0 2.2 Q30 0.4 60 2.2 T120 2.2 T180 2.2 T240 2.2 T300 2.2 T360 2.2 T420 2.2 T480 2.2 T540 2.2 T600 2.2 T660 2.2 T720 2.2 T780 2.2 T840 2.2 T900 2.2 T960 2.2 T1020 2.2 T1080 2.2 T1140 2.2 T1200 2.2"
            stroke="#fef08a"
            strokeOpacity="0.48"
            strokeWidth="0.9"
          />
        </svg>

        <svg
          viewBox="0 0 184 26"
          className="absolute top-0 left-0 h-[26px] w-[184px] max-sm:hidden"
          fill="none"
        >
          <path d="M0 4 H54 V9 H10 V21 H4 V4 Z" fill="#b91c1c" fillOpacity="0.45" stroke="#fbbf24" strokeOpacity="0.72" strokeWidth="0.85" />
          <path d="M12 10 C48 12, 88 7, 134 12 C152 14, 166 10, 178 6" stroke="#7f1d1d" strokeOpacity="0.62" strokeWidth="1.6" strokeLinecap="round" />
          {[
            { cx: 52, cy: 10, s: 0.85 },
            { cx: 98, cy: 9.5, s: 0.78 },
            { cx: 138, cy: 12.5, s: 0.82 },
            { cx: 168, cy: 8.5, s: 0.65 },
          ].map((b, idx) => (
            <g key={idx} transform={`translate(${b.cx}, ${b.cy}) scale(${b.s})`}>
              <circle cx="0" cy="-3.4" r="2.5" fill="#ef4444" />
              <circle cx="3.2" cy="-1" r="2.5" fill="#dc2626" />
              <circle cx="2" cy="2.7" r="2.5" fill="#ef4444" />
              <circle cx="-2" cy="2.7" r="2.5" fill="#dc2626" />
              <circle cx="-3.2" cy="-1" r="2.5" fill="#f87171" />
              <circle cx="0" cy="0" r="1.4" fill="#fef08a" />
            </g>
          ))}
        </svg>

        <svg
          viewBox="0 0 92 52"
          className="absolute top-0 left-[calc(24%+32px)] h-[52px] w-[92px] -translate-x-1/2 max-md:hidden"
          fill="none"
        >
          <defs>
            <linearGradient id={goldL} x1="0" y1="0" x2="1" y2="1">
              <stop offset="0%" stopColor="#fef08a" />
              <stop offset="55%" stopColor="#f59e0b" />
              <stop offset="100%" stopColor="#b45309" />
            </linearGradient>
            <radialGradient id={lantL} cx="38%" cy="32%" r="68%">
              <stop offset="0%" stopColor="#fecaca" />
              <stop offset="44%" stopColor="#ef4444" />
              <stop offset="100%" stopColor="#991b1b" />
            </radialGradient>
          </defs>
          <path d="M18 4 C28 9, 36 9, 46 6 C56 9, 64 9, 74 4 Z" fill="#b91c1c" stroke={`url(#${goldL})`} strokeWidth="0.9" />
          <g className="festival-corner-ornament festival-corner-sway">
            <line x1="46" y1="6" x2="46" y2="13" stroke={`url(#${goldL})`} strokeWidth="1.2" />
            <ellipse cx="46" cy="23" rx="10.5" ry="9" fill={`url(#${lantL})`} stroke="#991b1b" strokeWidth="0.7" />
            <ellipse cx="46" cy="23" rx="5.2" ry="8.8" stroke="#fecaca" strokeOpacity="0.46" strokeWidth="0.85" />
            <rect x="41" y="13" width="10" height="2.4" rx="1" fill={`url(#${goldL})`} />
            <rect x="41.5" y="31" width="9" height="2.2" rx="1" fill={`url(#${goldL})`} />
            <line x1="46" y1="33.5" x2="46" y2="46" stroke="#dc2626" strokeWidth="1.5" strokeLinecap="round" />
            <line x1="43.6" y1="34" x2="43" y2="42" stroke="#f59e0b" strokeWidth="0.85" strokeLinecap="round" />
            <line x1="48.4" y1="34" x2="49" y2="42" stroke="#f59e0b" strokeWidth="0.85" strokeLinecap="round" />
          </g>
        </svg>

        <svg
          viewBox="0 0 92 52"
          className="absolute top-0 right-[calc(24%-32px)] h-[52px] w-[92px] translate-x-1/2 max-md:hidden"
          fill="none"
        >
          <defs>
            <linearGradient id={goldR} x1="0" y1="0" x2="1" y2="1">
              <stop offset="0%" stopColor="#fef08a" />
              <stop offset="55%" stopColor="#f59e0b" />
              <stop offset="100%" stopColor="#b45309" />
            </linearGradient>
            <radialGradient id={lantR} cx="38%" cy="32%" r="68%">
              <stop offset="0%" stopColor="#fecaca" />
              <stop offset="44%" stopColor="#ef4444" />
              <stop offset="100%" stopColor="#991b1b" />
            </radialGradient>
          </defs>
          <path d="M18 4 C28 9, 36 9, 46 6 C56 9, 64 9, 74 4 Z" fill="#b91c1c" stroke={`url(#${goldR})`} strokeWidth="0.9" />
          <g className="festival-corner-ornament festival-corner-sway-alt">
            <line x1="46" y1="6" x2="46" y2="14" stroke={`url(#${goldR})`} strokeWidth="1.2" />
            <ellipse cx="46" cy="24" rx="9.5" ry="8.2" fill={`url(#${lantR})`} stroke="#991b1b" strokeWidth="0.7" />
            <ellipse cx="46" cy="24" rx="4.8" ry="8" stroke="#fecaca" strokeOpacity="0.46" strokeWidth="0.85" />
            <rect x="41.5" y="14.8" width="9" height="2.2" rx="1" fill={`url(#${goldR})`} />
            <rect x="42" y="31.4" width="8" height="2" rx="0.9" fill={`url(#${goldR})`} />
            <line x1="46" y1="33.8" x2="46" y2="45" stroke="#dc2626" strokeWidth="1.4" strokeLinecap="round" />
            <line x1="43.8" y1="34.2" x2="43.2" y2="41.5" stroke="#f59e0b" strokeWidth="0.8" strokeLinecap="round" />
            <line x1="48.2" y1="34.2" x2="48.8" y2="41.5" stroke="#f59e0b" strokeWidth="0.8" strokeLinecap="round" />
          </g>
        </svg>
      </>
    );
  }

  if (festivalTheme === 'dragon-boat') {
    const stemGrad = `${uid}-ceil-db-stem`;
    const leafL = `${uid}-ceil-db-ll`;
    const leafM = `${uid}-ceil-db-lm`;
    const leafR = `${uid}-ceil-db-lr`;

    return (
      <>
        <svg
          viewBox="0 0 1200 14"
          preserveAspectRatio="none"
          className="absolute inset-x-0 top-0 h-[14px] w-full"
          fill="none"
        >
          <defs>
            <linearGradient id={stemGrad} x1="0" y1="0" x2="1" y2="0">
              <stop offset="0%" stopColor="#15803d" />
              <stop offset="28%" stopColor="#22c55e" />
              <stop offset="50%" stopColor="#10b981" />
              <stop offset="72%" stopColor="#22c55e" />
              <stop offset="100%" stopColor="#0f766e" />
            </linearGradient>
          </defs>
          <rect x="0" y="0" width="1200" height="3.2" fill={`url(#${stemGrad})`} fillOpacity="0.82" />
          <g stroke="#14532d" strokeOpacity="0.6" strokeWidth="1.2">
            <line x1="200" y1="0" x2="200" y2="4.2" />
            <line x1="420" y1="0" x2="420" y2="4.2" />
            <line x1="780" y1="0" x2="780" y2="4.2" />
            <line x1="1000" y1="0" x2="1000" y2="4.2" />
          </g>
          <path
            d="M40 3.2 Q80 6.2 120 3.2 T200 3.2 T280 3.2 T360 3.2 T440 3.2 T520 3.2 T600 3.2 T680 3.2 T760 3.2 T840 3.2 T920 3.2 T1000 3.2 T1080 3.2 T1160 3.2"
            stroke="#facc15"
            strokeOpacity="0.68"
            strokeWidth="0.95"
            strokeDasharray="14 8"
          />
          <path
            d="M60 3.2 Q100 5.6 140 3.2 T220 3.2 T300 3.2 T380 3.2 T460 3.2 T540 3.2 T620 3.2 T700 3.2 T780 3.2 T860 3.2 T940 3.2 T1020 3.2 T1100 3.2"
            stroke="#ef4444"
            strokeOpacity="0.4"
            strokeWidth="0.8"
            strokeDasharray="8 16"
          />
        </svg>

        <svg
          viewBox="0 0 180 26"
          className="absolute top-0 left-2 h-[26px] w-[180px] max-sm:hidden"
          fill="none"
        >
          <defs>
            <linearGradient id={leafL} x1="0" y1="0" x2="1" y2="1">
              <stop offset="0%" stopColor="#86efac" stopOpacity="0.88" />
              <stop offset="55%" stopColor="#16a34a" stopOpacity="0.72" />
              <stop offset="100%" stopColor="#065f46" stopOpacity="0.56" />
            </linearGradient>
          </defs>
          <path d="M4 3 C26 14, 54 17, 86 10 C60 6, 32 4, 4 3 Z" fill={`url(#${leafL})`} />
          <path d="M42 4 C66 13, 94 15, 126 9 C100 5, 70 4, 42 4 Z" fill="#10b981" fillOpacity="0.52" />
          <path d="M12 10 C28 17, 46 21, 64 20 C46 14, 28 11, 12 10 Z" fill="#15803d" fillOpacity="0.48" />
          <circle cx="86" cy="11" r="1.9" fill="#ecfdf5" />
          <circle cx="126" cy="9.5" r="1.5" fill="#d1fae5" />
        </svg>

        <svg
          viewBox="0 0 132 34"
          className="absolute top-0 left-[calc(24%+32px)] h-[34px] w-[132px] -translate-x-1/2 max-md:hidden"
          fill="none"
        >
          <defs>
            <linearGradient id={leafM} x1="0" y1="0" x2="1" y2="1">
              <stop offset="0%" stopColor="#6ee7b7" stopOpacity="0.82" />
              <stop offset="60%" stopColor="#16a34a" stopOpacity="0.62" />
              <stop offset="100%" stopColor="#0f766e" stopOpacity="0.48" />
            </linearGradient>
          </defs>
          <g className="festival-corner-ornament festival-corner-sway">
            <path d="M18 3 C38 14, 62 18, 88 12 C64 7, 40 4, 18 3 Z" fill={`url(#${leafM})`} />
            <path d="M46 4 C64 16, 86 22, 108 18 C88 11, 68 6, 46 4 Z" fill="#15803d" fillOpacity="0.52" />
            <circle cx="108" cy="19" r="2" fill="#ecfdf5" stroke="#34d399" strokeWidth="0.6" />
          </g>
        </svg>

        <svg
          viewBox="0 0 112 52"
          className="absolute top-0 right-[calc(24%-32px)] h-[52px] w-[112px] translate-x-1/2 max-md:hidden"
          fill="none"
        >
          <defs>
            <linearGradient id={leafR} x1="1" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#86efac" stopOpacity="0.85" />
              <stop offset="55%" stopColor="#16a34a" stopOpacity="0.68" />
              <stop offset="100%" stopColor="#0f766e" stopOpacity="0.52" />
            </linearGradient>
          </defs>
          <path d="M98 3 C76 13, 52 16, 22 10 C48 6, 74 4, 98 3 Z" fill={`url(#${leafR})`} />
          <g className="festival-corner-ornament festival-corner-sway-alt">
            <line x1="56" y1="5" x2="56" y2="14" stroke="#facc15" strokeWidth="1.1" />
            <path d="M56 14 L64.5 23.5 L56 33 L47.5 23.5 Z" fill="#15803d" stroke="#fde047" strokeWidth="0.95" />
            <path d="M56 18 L60.5 23.5 L56 29 L51.5 23.5 Z" fill="#22c55e" fillOpacity="0.55" />
            <circle cx="56" cy="23.5" r="1.8" fill="#fef08a" />
            <line x1="53" y1="32.5" x2="52" y2="43" stroke="#ef4444" strokeWidth="1.1" strokeLinecap="round" />
            <line x1="54.5" y1="33.2" x2="54" y2="45" stroke="#facc15" strokeWidth="1.1" strokeLinecap="round" />
            <line x1="56" y1="33.5" x2="56" y2="46" stroke="#22c55e" strokeWidth="1.1" strokeLinecap="round" />
            <line x1="57.5" y1="33.2" x2="58" y2="45" stroke="#3b82f6" strokeWidth="1.1" strokeLinecap="round" />
            <line x1="59" y1="32.5" x2="60" y2="43" stroke="#f8fafc" strokeWidth="1.1" strokeLinecap="round" />
          </g>
        </svg>
      </>
    );
  }

  // World Cup
  const wcBar = `${uid}-ceil-wc-bar`;
  const wcBeamL = `${uid}-ceil-wc-bl`;
  const wcBeamR = `${uid}-ceil-wc-br`;

  return (
    <>
      <svg
        viewBox="0 0 1200 10"
        preserveAspectRatio="none"
        className="absolute inset-x-0 top-0 h-[10px] w-full"
        fill="none"
      >
        <defs>
          <linearGradient id={wcBar} x1="0" y1="0" x2="1" y2="0">
            <stop offset="0%" stopColor="#059669" />
            <stop offset="22%" stopColor="#facc15" />
            <stop offset="50%" stopColor="#10b981" stopOpacity="0.65" />
            <stop offset="78%" stopColor="#facc15" />
            <stop offset="100%" stopColor="#059669" />
          </linearGradient>
        </defs>
        <rect x="0" y="0" width="1200" height="3.8" fill="#064e3b" fillOpacity="0.82" />
        <rect x="0" y="1.2" width="1200" height="1.4" fill={`url(#${wcBar})`} />
      </svg>

      <div
        className="absolute top-0 left-[12%] h-[120px] w-[320px] max-md:hidden"
        style={{
          background:
            'conic-gradient(from 122deg at 36% 0px, transparent 0deg, rgba(254, 240, 138, 0.14) 14deg, rgba(16, 185, 129, 0.08) 30deg, transparent 50deg)',
        }}
      />
      <div
        className="absolute top-0 right-[12%] h-[120px] w-[320px] max-md:hidden"
        style={{
          background:
            'conic-gradient(from 190deg at 64% 0px, transparent 0deg, rgba(16, 185, 129, 0.08) 18deg, rgba(254, 240, 138, 0.14) 34deg, transparent 52deg)',
        }}
      />

      <svg
        viewBox="0 0 130 22"
        className="absolute top-0 left-2 h-[22px] w-[130px] max-sm:hidden"
        fill="none"
      >
        <path d="M8 7 L14 10 L8 13 M16 7 L22 10 L16 13" stroke="#facc15" strokeOpacity="0.72" strokeWidth="1.15" strokeLinecap="round" strokeLinejoin="round" />
        <g stroke="#10b981" strokeOpacity="0.22" strokeWidth="0.8">
          <polygon points="44,4 52,0 60,4 60,12 52,16 44,12" />
          <polygon points="60,4 68,0 76,4 76,12 68,16 60,12" />
        </g>
      </svg>

      <svg
        viewBox="0 0 96 24"
        className="absolute top-0 left-[calc(24%+32px)] h-[24px] w-[96px] -translate-x-1/2 max-md:hidden"
        fill="none"
      >
        <defs>
          <radialGradient id={wcBeamL} cx="50%" cy="30%" r="55%">
            <stop offset="0%" stopColor="#fef9c3" stopOpacity="0.82" />
            <stop offset="60%" stopColor="#facc15" stopOpacity="0.24" />
            <stop offset="100%" stopColor="#10b981" stopOpacity="0" />
          </radialGradient>
        </defs>
        <ellipse cx="48" cy="10" rx="38" ry="10" fill={`url(#${wcBeamL})`} />
        <rect x="24" y="2" width="48" height="5.6" rx="2.8" fill="#064e3b" stroke="#facc15" strokeWidth="0.85" />
        <circle cx="34" cy="4.8" r="1.4" fill="#fef9c3" />
        <circle cx="43.5" cy="4.8" r="1.4" fill="#fef9c3" />
        <circle cx="52.5" cy="4.8" r="1.4" fill="#fef9c3" />
        <circle cx="62" cy="4.8" r="1.4" fill="#fef9c3" />
      </svg>

      <svg
        viewBox="0 0 96 24"
        className="absolute top-0 right-[calc(24%-32px)] h-[24px] w-[96px] translate-x-1/2 max-md:hidden"
        fill="none"
      >
        <defs>
          <radialGradient id={wcBeamR} cx="50%" cy="30%" r="55%">
            <stop offset="0%" stopColor="#fef9c3" stopOpacity="0.82" />
            <stop offset="60%" stopColor="#facc15" stopOpacity="0.24" />
            <stop offset="100%" stopColor="#10b981" stopOpacity="0" />
          </radialGradient>
        </defs>
        <ellipse cx="48" cy="10" rx="38" ry="10" fill={`url(#${wcBeamR})`} />
        <rect x="24" y="2" width="48" height="5.6" rx="2.8" fill="#064e3b" stroke="#facc15" strokeWidth="0.85" />
        <circle cx="34" cy="4.8" r="1.4" fill="#fef9c3" />
        <circle cx="43.5" cy="4.8" r="1.4" fill="#fef9c3" />
        <circle cx="52.5" cy="4.8" r="1.4" fill="#fef9c3" />
        <circle cx="62" cy="4.8" r="1.4" fill="#fef9c3" />
      </svg>
    </>
  );
}
