#!/usr/bin/env python3
"""Generate transparent multi-platform OPC Agent Brand icons from Buddy assets."""

from __future__ import annotations

import importlib.util
from pathlib import Path
import numpy as np
from PIL import Image, ImageDraw, ImageFilter

ROOT = Path(__file__).resolve().parent.parent
BUILD_DIR = ROOT / 'build'
PUBLIC_DIR = ROOT / 'apps' / 'renderer' / 'public'
MOBILE_ANDROID_RES = ROOT / 'apps' / 'mobile' / 'android' / 'app' / 'src' / 'main' / 'res'
BUDDY_STATIC = ROOT / 'packages' / 'shared' / 'src' / 'assets' / 'buddy' / 'static.webp'
RAW_BASE_JPG = ROOT / 'vedios' / 'base.jpg'
BUDDY_SCRIPT = ROOT / 'scripts' / 'build-buddy-assets.py'

CANVAS = 1024
ICO_SIZES = [(256, 256), (128, 128), (64, 64), (48, 48), (32, 32), (24, 24), (16, 16)]
ANDROID_BG_HEX = '#F2F4F3'
ANDROID_BG_RGB = (242, 244, 243)
ANDROID_MIPMAP_DENSITIES = [
    ('mdpi', 48, 108),
    ('hdpi', 72, 162),
    ('xhdpi', 96, 216),
    ('xxhdpi', 144, 324),
    ('xxxhdpi', 192, 432),
]
ANDROID_NOTIF_DENSITIES = [
    ('mdpi', 24),
    ('hdpi', 36),
    ('xhdpi', 48),
    ('xxhdpi', 72),
    ('xxxhdpi', 96),
]
ANDROID_SPLASH_SPECS = [
    ('drawable', 480, 320),
    ('drawable-land-mdpi', 480, 320),
    ('drawable-land-hdpi', 800, 480),
    ('drawable-land-xhdpi', 1280, 720),
    ('drawable-land-xxhdpi', 1600, 960),
    ('drawable-land-xxxhdpi', 1920, 1280),
    ('drawable-port-mdpi', 320, 480),
    ('drawable-port-hdpi', 480, 800),
    ('drawable-port-xhdpi', 720, 1280),
    ('drawable-port-xxhdpi', 960, 1600),
    ('drawable-port-xxxhdpi', 1280, 1920),
]


def load_bear_rgba() -> Image.Image:
    """Prefer high-resolution studio source vedios/base.jpg when available."""
    if RAW_BASE_JPG.exists() and BUDDY_SCRIPT.exists():
        spec = importlib.util.spec_from_file_location('build_buddy_assets', BUDDY_SCRIPT)
        if spec and spec.loader:
            mod = importlib.util.module_from_spec(spec)
            spec.loader.exec_module(mod)
            base_rgb = np.array(Image.open(RAW_BASE_JPG).convert('RGB'))
            bg_rgb = mod.sample_bg_color(base_rgb)
            rgba = mod.matte_frame(base_rgb, bg_rgb)
            im = Image.fromarray(rgba, mode='RGBA')
        else:
            im = Image.open(BUDDY_STATIC).convert('RGBA')
    elif BUDDY_STATIC.exists():
        im = Image.open(BUDDY_STATIC).convert('RGBA')
    else:
        raise FileNotFoundError('Neither vedios/base.jpg nor static.webp was found')

    alpha = np.array(im.getchannel('A'))
    ys, xs = np.where(alpha > 20)
    if len(ys) == 0:
        raise RuntimeError('Empty bear foreground')
    bbox = (int(xs.min()), int(ys.min()), int(xs.max()) + 1, int(ys.max()) + 1)
    return im.crop(bbox)


def render_brand_icon() -> Image.Image:
    bear = load_bear_rgba()
    target_h = round(CANVAS * 0.88)
    scale = target_h / bear.height
    bear_w = max(1, round(bear.width * scale))
    bear_h = max(1, round(bear.height * scale))
    bear_resized = bear.resize((bear_w, bear_h), Image.Resampling.LANCZOS)

    paste_x = round((CANVAS - bear_w) / 2)
    paste_y = round((CANVAS - bear_h) / 2)

    fg = Image.new('RGBA', (CANVAS, CANVAS), (0, 0, 0, 0))
    fg.paste(bear_resized, (paste_x, paste_y), bear_resized)

    # Very subtle neutral contour halo so white fur stays legible on bright light taskbars
    # without adding any boxed background.
    alpha_ch = fg.getchannel('A')
    halo_alpha = alpha_ch.filter(ImageFilter.GaussianBlur(radius=10))
    halo_arr = np.zeros((CANVAS, CANVAS, 4), dtype=np.uint8)
    halo_arr[..., 0] = 24
    halo_arr[..., 1] = 24
    halo_arr[..., 2] = 28
    halo_arr[..., 3] = np.clip(np.array(halo_alpha, dtype=np.float32) * 0.22, 0, 255).astype(
        np.uint8
    )
    halo = Image.fromarray(halo_arr, mode='RGBA')

    halo_shifted = Image.new('RGBA', (CANVAS, CANVAS), (0, 0, 0, 0))
    halo_shifted.paste(halo, (0, 6), halo)

    return Image.alpha_composite(halo_shifted, fg)


def render_buddy_silhouette_mask(padding_ratio: float = 0.08) -> Image.Image:
    """High-res monochrome alpha mask of Buddy's rounded bear ears, face, eyes, and muzzle."""
    base = 320
    mask = Image.new('L', (base, base), 0)
    draw = ImageDraw.Draw(mask)
    # Drawn at 2x coordinates of the original 160px tray silhouette so small sizes stay razor-sharp.
    draw.ellipse((26, 40, 122, 136), fill=255)
    draw.ellipse((196, 40, 292, 136), fill=255)
    draw.ellipse((24, 62, 294, 276), fill=255)
    draw.ellipse((96, 144, 132, 182), fill=0)
    draw.ellipse((188, 144, 224, 182), fill=0)
    draw.ellipse((142, 182, 176, 206), fill=0)
    bbox = mask.getbbox()
    if not bbox:
        return mask
    cropped = mask.crop(bbox)
    canvas = Image.new('L', (base, base), 0)
    inner = max(1, round(base * (1.0 - 2 * padding_ratio)))
    scale = min(inner / cropped.width, inner / cropped.height)
    tw = max(1, round(cropped.width * scale))
    th = max(1, round(cropped.height * scale))
    resized = cropped.resize((tw, th), Image.Resampling.LANCZOS)
    canvas.paste(resized, (round((base - tw) / 2), round((base - th) / 2)))
    return canvas


def save_tray_template_icons() -> None:
    mask = render_buddy_silhouette_mask(padding_ratio=0.075)
    for size, suffix, dpi in [(16, '', 72), (32, '@2x', 144)]:
        icon = Image.new('RGBA', (size, size))
        icon.putalpha(mask.resize((size, size), Image.Resampling.LANCZOS))
        icon.save(BUILD_DIR / f'trayTemplate{suffix}.png', dpi=(dpi, dpi), optimize=True)


def save_android_notification_icons() -> None:
    """Generates white-on-transparent Buddy bear alpha masks (`ic_stat_buddy.png`) across Android DPIs."""
    if not MOBILE_ANDROID_RES.exists():
        return
    # Remove any legacy speech-bubble vector that would conflict with density-specific PNG drawables.
    legacy_xml = MOBILE_ANDROID_RES / 'drawable' / 'ic_stat_buddy.xml'
    if legacy_xml.exists():
        legacy_xml.unlink()

    # Material Design notification icon guideline leaves ~12% optical margin inside the 24dp box.
    mask = render_buddy_silhouette_mask(padding_ratio=0.11)
    for density, px in ANDROID_NOTIF_DENSITIES:
        out_dir = MOBILE_ANDROID_RES / f'drawable-{density}'
        out_dir.mkdir(parents=True, exist_ok=True)
        icon = Image.new('RGBA', (px, px), (255, 255, 255, 0))
        icon.putalpha(mask.resize((px, px), Image.Resampling.LANCZOS))
        icon.save(out_dir / 'ic_stat_buddy.png', format='PNG', optimize=True)


def paste_centered(base: Image.Image, overlay: Image.Image, target_size: int) -> Image.Image:
    resized = overlay.resize((target_size, target_size), Image.Resampling.LANCZOS)
    x = round((base.width - target_size) / 2)
    y = round((base.height - target_size) / 2)
    layer = Image.new('RGBA', base.size, (0, 0, 0, 0))
    layer.paste(resized, (x, y), resized)
    return Image.alpha_composite(base, layer)


def render_android_plate(master: Image.Image, size: int, rounded: bool) -> Image.Image:
    scale = 4
    hi = size * scale
    canvas = Image.new('RGBA', (hi, hi), (0, 0, 0, 0))
    draw = ImageDraw.Draw(canvas)
    inset = max(2, round(hi * 0.04))
    bounds = (inset, inset, hi - inset - 1, hi - inset - 1)
    fill = (*ANDROID_BG_RGB, 255)
    outline = (0, 0, 0, 18)
    stroke_w = max(2, round(scale * 0.75))

    if rounded:
        draw.ellipse(bounds, fill=fill, outline=outline, width=stroke_w)
    else:
        radius = round(hi * 0.21)
        draw.rounded_rectangle(bounds, radius=radius, fill=fill, outline=outline, width=stroke_w)

    canvas = paste_centered(canvas, master, round(hi * 0.80))
    return canvas.resize((size, size), Image.Resampling.LANCZOS)


def render_android_foreground(master: Image.Image, fg_size: int) -> Image.Image:
    # Adaptive Icon safe zone is 66/108 (~61%); master bear already fills 88%, so 68% keeps ears & paws unclipped.
    canvas = Image.new('RGBA', (fg_size, fg_size), (0, 0, 0, 0))
    return paste_centered(canvas, master, round(fg_size * 0.68))


def render_android_splash(master: Image.Image, width: int, height: int) -> Image.Image:
    canvas = Image.new('RGBA', (width, height), (255, 255, 255, 255))
    bear_size = max(64, round(min(width, height) * 0.30))
    return paste_centered(canvas, master, bear_size).convert('RGB')


def save_android_assets(master: Image.Image) -> None:
    if not MOBILE_ANDROID_RES.exists():
        return

    for density, icon_size, fg_size in ANDROID_MIPMAP_DENSITIES:
        mipmap_dir = MOBILE_ANDROID_RES / f'mipmap-{density}'
        mipmap_dir.mkdir(parents=True, exist_ok=True)
        render_android_plate(master, icon_size, rounded=False).save(
            mipmap_dir / 'ic_launcher.png', format='PNG', optimize=True
        )
        render_android_plate(master, icon_size, rounded=True).save(
            mipmap_dir / 'ic_launcher_round.png', format='PNG', optimize=True
        )
        render_android_foreground(master, fg_size).save(
            mipmap_dir / 'ic_launcher_foreground.png', format='PNG', optimize=True
        )

    for folder, width, height in ANDROID_SPLASH_SPECS:
        splash_dir = MOBILE_ANDROID_RES / folder
        splash_dir.mkdir(parents=True, exist_ok=True)
        render_android_splash(master, width, height).save(
            splash_dir / 'splash.png', format='PNG', optimize=True
        )

    bg_color_xml = MOBILE_ANDROID_RES / 'values' / 'ic_launcher_background.xml'
    bg_color_xml.parent.mkdir(parents=True, exist_ok=True)
    bg_color_xml.write_text(
        "<?xml version=\"1.0\" encoding=\"utf-8\"?>\n"
        "<resources>\n"
        f"    <color name=\"ic_launcher_background\">{ANDROID_BG_HEX}</color>\n"
        "</resources>\n",
        encoding='utf-8',
    )


def main() -> None:
    BUILD_DIR.mkdir(parents=True, exist_ok=True)
    PUBLIC_DIR.mkdir(parents=True, exist_ok=True)

    master = render_brand_icon()
    icon_512 = master.resize((512, 512), Image.Resampling.LANCZOS)
    icon_512.save(BUILD_DIR / 'icon.png', format='PNG', optimize=True)

    master.save(BUILD_DIR / 'icon.ico', format='ICO', sizes=ICO_SIZES)

    favicon = master.resize((128, 128), Image.Resampling.LANCZOS)
    favicon.save(PUBLIC_DIR / 'favicon.png', format='PNG', optimize=True)
    save_tray_template_icons()
    save_android_assets(master)
    save_android_notification_icons()

    print(
        f'Generated transparent brand icons: build/icon.png ({(BUILD_DIR / "icon.png").stat().st_size} B), '
        f'build/icon.ico ({(BUILD_DIR / "icon.ico").stat().st_size} B), '
        f'apps/renderer/public/favicon.png ({(PUBLIC_DIR / "favicon.png").stat().st_size} B), '
        f'plus Android launcher mipmaps & splash assets'
    )


if __name__ == '__main__':
    main()
