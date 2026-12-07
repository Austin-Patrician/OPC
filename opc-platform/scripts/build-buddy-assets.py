#!/usr/bin/env python3
"""Process raw Buddy polar-bear videos in vedios/ into transparent animated WebP assets."""

from __future__ import annotations

import argparse
from collections import deque
import os
from pathlib import Path
import shutil
import subprocess
import tempfile
import numpy as np
from PIL import Image, ImageDraw, ImageFilter

ROOT = Path(__file__).resolve().parent.parent
SRC_DIR = ROOT / 'vedios'
OUT_DIR = ROOT / 'packages' / 'shared' / 'src' / 'assets' / 'buddy'
PUBLIC_DIR = ROOT / 'apps' / 'renderer' / 'public'

OUTPUT_SIZE = 288
TARGET_STAND_H = 204
TARGET_BOTTOM = 266
TARGET_CX = OUTPUT_SIZE // 2
CANVAS_MARGIN_X = 6
CANVAS_MARGIN_TOP = 6

CLIPS: dict[str, dict[str, object]] = {
    'idle': {
        'ss': '2.0',
        'to': '5.0',
        'vf': 'fps=15',
        'fps': 15,
        'quality': 80,
    },
    'thinking': {
        'ss': '0.6',
        'to': '8.2',
        'vf': 'setpts=PTS/1.35,fps=14',
        'fps': 14,
        'quality': 78,
    },
    'working': {
        'ss': '1.0',
        'to': '4.0',
        'vf': 'fps=15',
        'fps': 15,
        'quality': 80,
    },
    'completed': {
        'ss': '0.8',
        'to': '5.1',
        'vf': 'setpts=PTS/1.2,fps=16',
        'fps': 16,
        'quality': 78,
    },
    'error': {
        'ss': '0.5',
        'to': '5.5',
        'vf': 'crop=1072:720:104:0,setpts=PTS/1.15,fps=15',
        'fps': 15,
        'quality': 78,
    },
    'video_gen': {
        'ss': '0.05',
        'to': '3.95',
        'vf': 'fps=14',
        'fps': 14,
        'quality': 76,
    },
    'image_gen': {
        'ss': '0.05',
        'to': '3.95',
        'vf': 'fps=14',
        'fps': 14,
        'quality': 76,
        'preserve_interior': True,
    },
    'searching': {
        'ss': '0.60',
        'to': '3.95',
        'vf': 'fps=14',
        'fps': 14,
        'quality': 76,
        'punch_holes': True,
        'min_hole_px': 220,
    },
    'reading_docs': {
        'ss': '0.05',
        'to': '3.95',
        'vf': 'fps=14',
        'fps': 14,
        'quality': 76,
    },
    'coding': {
        'ss': '0.05',
        'to': '3.95',
        'vf': 'fps=14',
        'fps': 14,
        'quality': 76,
    },
    'speaking': {
        'ss': '0.05',
        'to': '3.95',
        'vf': 'fps=14',
        'fps': 14,
        'quality': 76,
        'preserve_interior': True,
        'bottom_feather_px': 64,
    },
    'listening': {
        'ss': '0.05',
        'to': '3.95',
        'vf': 'fps=14',
        'fps': 14,
        'quality': 76,
        'punch_holes': True,
        'min_hole_px': 120,
    },
    'waiting_user': {
        'ss': '0.05',
        'to': '3.95',
        'vf': 'fps=14',
        'fps': 14,
        'quality': 76,
    },
    'sleeping': {
        'ss': '0.75',
        'to': '3.95',
        'vf': 'fps=14',
        'fps': 14,
        'quality': 76,
    },
}


def sample_bg_color(rgb: np.ndarray) -> np.ndarray:
    corners = np.concatenate(
        [
            rgb[:40, :40].reshape(-1, 3),
            rgb[:40, -40:].reshape(-1, 3),
        ],
        axis=0,
    )
    return np.median(corners, axis=0).astype(np.float32)


def exterior_flood_mask(candidate_bg: np.ndarray) -> np.ndarray:
    """Flood-fill from all 4 image edges through background candidates (1/2-res for speed)."""
    h, w = candidate_bg.shape
    dh, dw = max(1, h // 2), max(1, w // 2)
    small = (
        np.array(
            Image.fromarray(candidate_bg.astype(np.uint8) * 255, mode='L').resize(
                (dw, dh), Image.Resampling.BILINEAR
            )
        )
        > 127
    )

    ext = np.zeros_like(small, dtype=bool)
    q: deque[tuple[int, int]] = deque()
    for x in range(dw):
        if small[0, x] and not ext[0, x]:
            ext[0, x] = True
            q.append((0, x))
        if small[dh - 1, x] and not ext[dh - 1, x]:
            ext[dh - 1, x] = True
            q.append((dh - 1, x))
    for y in range(dh):
        if small[y, 0] and not ext[y, 0]:
            ext[y, 0] = True
            q.append((y, 0))
        if small[y, dw - 1] and not ext[y, dw - 1]:
            ext[y, dw - 1] = True
            q.append((y, dw - 1))

    while q:
        y, x = q.popleft()
        for ny, nx in ((y - 1, x), (y + 1, x), (y, x - 1), (y, x + 1)):
            if 0 <= ny < dh and 0 <= nx < dw and small[ny, nx] and not ext[ny, nx]:
                ext[ny, nx] = True
                q.append((ny, nx))

    up = (
        np.array(
            Image.fromarray(ext.astype(np.uint8) * 255, mode='L').resize(
                (w, h), Image.Resampling.BILINEAR
            )
        )
        > 127
    )
    return up


def large_enclosed_holes(bg_candidate: np.ndarray, exterior: np.ndarray, min_area: int) -> np.ndarray:
    """Detect enclosed pure-blue holes (e.g. background seen inside a magnifying glass)."""
    holes = bg_candidate & (~exterior)
    ys, xs = np.where(holes)
    if len(xs) < min_area:
        return np.zeros_like(holes, dtype=bool)
    coords = set(zip(ys.tolist(), xs.tolist()))
    matched = np.zeros_like(holes, dtype=bool)
    visited: set[tuple[int, int]] = set()
    for start in coords:
        if start in visited:
            continue
        comp: list[tuple[int, int]] = []
        q: deque[tuple[int, int]] = deque([start])
        visited.add(start)
        while q:
            y, x = q.popleft()
            comp.append((y, x))
            for ny, nx in ((y - 1, x), (y + 1, x), (y, x - 1), (y, x + 1)):
                pt = (ny, nx)
                if pt in coords and pt not in visited:
                    visited.add(pt)
                    q.append(pt)
        if len(comp) >= min_area:
            for cy, cx in comp:
                matched[cy, cx] = True
    return matched


def matte_frame(
    rgb: np.ndarray,
    bg_rgb: np.ndarray,
    *,
    punch_holes: bool = False,
    min_hole_px: int = 220,
    preserve_interior: bool = False,
    bottom_feather_px: int = 0,
) -> np.ndarray:
    rgb_f = rgb.astype(np.float32)
    r = rgb_f[..., 0]
    g = rgb_f[..., 1]
    b = rgb_f[..., 2]

    blue_ex = b - np.maximum(r, g)

    # Interior vs exterior silhouette: exterior studio blue/floor-shadow has high blue_ex AND low R,
    # while interior shaded fur retains high R (>= 138) so interior hip/belly never gets punched out.
    bg_candidate = (blue_ex > 22.0) & (r < 138.0)
    exterior = exterior_flood_mask(bg_candidate)
    if punch_holes:
        holes = large_enclosed_holes(bg_candidate, exterior, min_hole_px)
        if holes.any():
            exterior = exterior | holes

    # Soft feather band only along pixels reachable from exterior background (~3-4px border)
    # Using dilated interior boundary so inner body stays 100% solid (alpha = 1.0).
    interior_im = Image.fromarray((~exterior).astype(np.uint8) * 255, mode='L')
    inner_solid = (
        np.array(interior_im.filter(ImageFilter.MinFilter(7)), dtype=np.float32) / 255.0 > 0.5
    )

    edge_alpha = np.clip((54.0 - blue_ex) / (54.0 - 16.0), 0.0, 1.0)
    edge_alpha = np.where(edge_alpha < 0.05, 0.0, edge_alpha) ** 1.15

    # Strictly exterior deep-blue gets alpha=0; strictly interior gets alpha=1; border gets feathered alpha
    alpha = np.where(inner_solid, 1.0, np.where(exterior, np.minimum(edge_alpha, 0.45), edge_alpha))

    # Color unmix + gentle blue despill on bear fur
    a_safe = np.maximum(alpha, 0.25)
    unmixed = np.clip(
        (rgb_f - (1.0 - alpha[..., None]) * bg_rgb[None, None, :]) / a_safe[..., None],
        0.0,
        255.0,
    )
    solid_blend = np.clip((alpha - 0.88) / 0.12, 0.0, 1.0)[..., None]
    fg = unmixed * (1.0 - solid_blend) + rgb_f * solid_blend

    # Despill blue bounce while lifting R/G gently on white edge fur; keep deep interior prop pigment intact when enabled
    deep_core = np.zeros_like(inner_solid, dtype=bool)
    if preserve_interior:
        deep_core = (
            np.array(interior_im.filter(ImageFilter.MinFilter(15)), dtype=np.float32) / 255.0 > 0.5
        )
    limit_b = np.maximum(fg[..., 0], fg[..., 1]) + 1.0
    spill = np.where(deep_core, 0.0, np.maximum(0.0, fg[..., 2] - limit_b))
    fg[..., 2] = fg[..., 2] - spill
    lift = 0.28 * spill * (alpha > 0.08)
    fg[..., 0] = np.clip(fg[..., 0] + lift, 0.0, 255.0)
    fg[..., 1] = np.clip(fg[..., 1] + lift, 0.0, 255.0)

    # Ensure outer fur halo never dips into dark grey on light backgrounds
    outer_halo = (~inner_solid) & (alpha > 0.0) & (alpha < 0.9)
    floor_luma = np.maximum(fg[..., 0], np.maximum(fg[..., 1], fg[..., 2]))
    needs_clean = outer_halo & (floor_luma < 195.0)
    for ch, target in ((0, 238.0), (1, 232.0), (2, 228.0)):
        fg[..., ch] = np.where(needs_clean, np.maximum(fg[..., ch], target * 0.85), fg[..., ch])

    if bottom_feather_px > 0:
        h = alpha.shape[0]
        band = min(h, bottom_feather_px)
        t = np.linspace(1.0, 0.0, band, dtype=np.float32)[:, None]
        # Smoothstep fade along bottom edge for medium-close-up bust framing
        alpha[-band:, :] *= t * t * (3.0 - 2.0 * t)

    fg = np.where((alpha > 0.0)[..., None], fg, 0.0)
    rgba = np.empty((rgb.shape[0], rgb.shape[1], 4), dtype=np.uint8)
    rgba[..., :3] = np.clip(np.rint(fg), 0, 255).astype(np.uint8)
    rgba[..., 3] = np.clip(np.rint(alpha * 255.0), 0, 255).astype(np.uint8)
    return rgba


def measure_standing_bbox(rgba: np.ndarray) -> tuple[float, int, int]:
    ys, xs = np.where(rgba[..., 3] > 128)
    if len(ys) == 0:
        raise RuntimeError('Empty foreground detected in reference frame')
    y0, y1 = int(ys.min()), int(ys.max())
    x0, x1 = int(xs.min()), int(xs.max())
    return (x0 + x1) / 2.0, y1, y1 - y0


def measure_union_bbox(frames_rgba: list[np.ndarray]) -> tuple[int, int, int, int]:
    min_x = min_y = 10**9
    max_x = max_y = -1
    for rgba in frames_rgba:
        ys, xs = np.where(rgba[..., 3] > 64)
        if len(ys) == 0:
            continue
        min_x = min(min_x, int(xs.min()))
        max_x = max(max_x, int(xs.max()))
        min_y = min(min_y, int(ys.min()))
        max_y = max(max_y, int(ys.max()))
    if max_x < 0:
        raise RuntimeError('No opaque pixels across sequence')
    return min_x, min_y, max_x, max_y


def resolve_sequence_placement(
    stand_cx: float,
    stand_bottom: int,
    stand_h: int,
    union_bbox: tuple[int, int, int, int],
    *,
    canvas_size: int = OUTPUT_SIZE,
    target_h: int = TARGET_STAND_H,
    target_bottom: int = TARGET_BOTTOM,
    target_cx: int = TARGET_CX,
) -> tuple[float, int, int]:
    ux0, uy0, ux1, _uy1 = union_bbox
    union_w = max(1, ux1 - ux0 + 1)
    scale = target_h / stand_h
    max_w = canvas_size - 2 * CANVAS_MARGIN_X
    if union_w * scale > max_w:
        scale = max_w / union_w
    head_span = max(1, stand_bottom - uy0)
    if head_span * scale > target_bottom - CANVAS_MARGIN_TOP:
        scale = min(scale, (target_bottom - CANVAS_MARGIN_TOP) / head_span)

    paste_x = round(target_cx - stand_cx * scale)
    paste_y = round(target_bottom - stand_bottom * scale)
    # Keep wide extended arms/brushes/palettes cleanly inside horizontal safe margin
    scaled_left = paste_x + round(ux0 * scale)
    scaled_right = paste_x + round(ux1 * scale)
    if scaled_left < CANVAS_MARGIN_X:
        paste_x += CANVAS_MARGIN_X - scaled_left
    elif scaled_right > canvas_size - CANVAS_MARGIN_X:
        paste_x -= scaled_right - (canvas_size - CANVAS_MARGIN_X)

    return scale, paste_x, paste_y


def place_normalized(
    rgba: np.ndarray,
    stand_cx: float,
    stand_bottom: int,
    stand_h: int,
    canvas_size: int = OUTPUT_SIZE,
    target_h: int = TARGET_STAND_H,
    target_bottom: int = TARGET_BOTTOM,
    target_cx: int = TARGET_CX,
    placement: tuple[float, int, int] | None = None,
) -> Image.Image:
    if placement is None:
        scale = target_h / stand_h
        paste_x = round(target_cx - stand_cx * scale)
        paste_y = round(target_bottom - stand_bottom * scale)
    else:
        scale, paste_x, paste_y = placement
    im = Image.fromarray(rgba, mode='RGBA')
    new_w = max(1, round(im.width * scale))
    new_h = max(1, round(im.height * scale))
    resized = im.resize((new_w, new_h), Image.Resampling.LANCZOS)

    canvas = Image.new('RGBA', (canvas_size, canvas_size), (0, 0, 0, 0))
    canvas.paste(resized, (paste_x, paste_y), resized)
    return canvas


def extract_frames(video_path: Path, ss: str, to: str, vf: str, work_dir: Path) -> list[Path]:
    work_dir.mkdir(parents=True, exist_ok=True)
    cmd = [
        'ffmpeg',
        '-y',
        '-v',
        'error',
        '-ss',
        ss,
        '-to',
        to,
        '-i',
        str(video_path),
        '-vf',
        vf,
        str(work_dir / 'f_%04d.png'),
    ]
    subprocess.run(cmd, check=True)
    return sorted(work_dir.glob('f_*.png'))


def build_static_and_favicon() -> tuple[Image.Image, Image.Image]:
    base_rgb = np.array(Image.open(SRC_DIR / 'base.jpg').convert('RGB'))
    bg_rgb = sample_bg_color(base_rgb)
    rgba = matte_frame(base_rgb, bg_rgb)
    stand_cx, stand_bottom, stand_h = measure_standing_bbox(rgba)
    static_img = place_normalized(rgba, stand_cx, stand_bottom, stand_h)
    static_img.save(
        OUT_DIR / 'static.webp',
        format='WEBP',
        quality=88,
        method=6,
    )

    fav = place_normalized(
        rgba,
        stand_cx,
        stand_bottom,
        stand_h,
        canvas_size=128,
        target_h=106,
        target_bottom=117,
        target_cx=64,
    )
    fav.save(PUBLIC_DIR / 'favicon.png', format='PNG', optimize=True)
    return static_img, fav


def build_verification_grid(samples: list[tuple[str, list[Image.Image]]], out_path: Path) -> None:
    cell = 180
    pad = 12
    cols = len(samples)
    per_row = max((len(imgs) for _, imgs in samples), default=2)
    rows = per_row * 2
    w = max(240, cols * cell + pad * 2)
    h = rows * cell + 36
    canvas = Image.new('RGB', (w, h), (250, 249, 247))
    draw = ImageDraw.Draw(canvas)

    dark_y0 = 36 + per_row * cell
    draw.rectangle([0, dark_y0, w, h], fill=(21, 23, 28))

    for col, (label, imgs) in enumerate(samples):
        x0 = pad + col * cell
        draw.text((x0 + 8, 10), label, fill=(35, 35, 42))
        for pair_idx, img in enumerate(imgs):
            thumb = img.resize((cell - 12, cell - 12), Image.Resampling.LANCZOS)
            yl = 36 + pair_idx * cell + 6
            yd = dark_y0 + pair_idx * cell + 6
            canvas.paste(thumb, (x0 + 6, yl), thumb)
            canvas.paste(thumb, (x0 + 6, yd), thumb)

    out_path.parent.mkdir(parents=True, exist_ok=True)
    canvas.save(out_path, format='PNG')


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description='Build Buddy transparent animated WebP assets.')
    parser.add_argument(
        '--clip',
        action='append',
        choices=sorted(CLIPS.keys()),
        help='Process only specified clip(s). Repeatable; omits rebuilding static/favicon unless --with-static.',
    )
    parser.add_argument(
        '--with-static',
        action='store_true',
        help='Also rebuild static.webp and favicon.png when --clip is specified.',
    )
    parser.add_argument(
        '--verify-grid',
        type=Path,
        default=None,
        help='Custom path for preview-grid.png verification image.',
    )
    return parser.parse_args()


def main() -> None:
    args = parse_args()
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    PUBLIC_DIR.mkdir(parents=True, exist_ok=True)

    selected_names = args.clip if args.clip else list(CLIPS.keys())
    rebuild_static = (args.clip is None) or bool(args.with_static)

    tmp_root = Path(tempfile.mkdtemp(prefix='buddy-build-'))
    verify_path = args.verify_grid or (Path(os.environ['TEMP']) / 'buddy-verify' / 'preview-grid.png')
    samples: list[tuple[str, list[Image.Image]]] = []

    try:
        if rebuild_static:
            static_img, fav_img = build_static_and_favicon()
            samples.append(('static', [static_img, static_img, static_img]))
            samples.append(('favicon', [fav_img, fav_img, fav_img]))
            print(f'{"static":12s} size={(OUT_DIR / "static.webp").stat().st_size / 1024:.1f} KB')
            print(f'{"favicon":12s} size={(PUBLIC_DIR / "favicon.png").stat().st_size / 1024:.1f} KB')

        for name in selected_names:
            cfg = CLIPS[name]
            src_video = SRC_DIR / f'{name}.mp4'
            if not src_video.exists():
                raise FileNotFoundError(f'Missing source clip: {src_video}')
            frame_paths = extract_frames(
                src_video,
                str(cfg['ss']),
                str(cfg['to']),
                str(cfg['vf']),
                tmp_root / name,
            )
            if not frame_paths:
                raise RuntimeError(f'No frames extracted for {name}')

            punch_holes = bool(cfg.get('punch_holes', False))
            min_hole_px = int(cfg.get('min_hole_px', 220))
            preserve_interior = bool(cfg.get('preserve_interior', False))
            bottom_feather_px = int(cfg.get('bottom_feather_px', 0))

            first_rgb = np.array(Image.open(frame_paths[0]).convert('RGB'))
            bg_rgb = sample_bg_color(first_rgb)
            frames_rgba: list[np.ndarray] = []
            for idx, fp in enumerate(frame_paths):
                rgb = first_rgb if idx == 0 else np.array(Image.open(fp).convert('RGB'))
                frames_rgba.append(
                    matte_frame(
                        rgb,
                        bg_rgb,
                        punch_holes=punch_holes,
                        min_hole_px=min_hole_px,
                        preserve_interior=preserve_interior,
                        bottom_feather_px=bottom_feather_px,
                    )
                )

            stand_cx, stand_bottom, stand_h = measure_standing_bbox(frames_rgba[0])
            union_bbox = measure_union_bbox(frames_rgba)
            placement = resolve_sequence_placement(stand_cx, stand_bottom, stand_h, union_bbox)
            out_frames = [
                place_normalized(
                    rgba,
                    stand_cx,
                    stand_bottom,
                    stand_h,
                    placement=placement,
                )
                for rgba in frames_rgba
            ]

            duration_ms = round(1000 / int(cfg['fps']))
            out_path = OUT_DIR / f'{name}.webp'
            out_frames[0].save(
                out_path,
                format='WEBP',
                save_all=True,
                append_images=out_frames[1:],
                loop=0,
                duration=duration_ms,
                quality=int(cfg['quality']),
                method=4,
                minimize_size=True,
            )

            mid = min(len(out_frames) - 1, max(1, len(out_frames) // 2))
            late = max(0, len(out_frames) - 2)
            samples.append((name, [out_frames[0], out_frames[mid], out_frames[late]]))
            print(
                f'{name:12s} frames={len(out_frames):2d} stand=({stand_cx:.1f}, bottom={stand_bottom}, h={stand_h}) '
                f'scale={placement[0]:.3f} size={out_path.stat().st_size / 1024:.1f} KB'
            )

        total_kb = sum(p.stat().st_size for p in OUT_DIR.glob('*.webp')) / 1024
        print(f'total_webp size={total_kb:.1f} KB')

        build_verification_grid(samples, verify_path)
        print(f'verify_grid={verify_path}')
    finally:
        shutil.rmtree(tmp_root, ignore_errors=True)


if __name__ == '__main__':
    main()
