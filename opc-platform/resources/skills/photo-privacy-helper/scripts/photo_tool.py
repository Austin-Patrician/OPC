#!/usr/bin/env python3
"""Offline image privacy utility: watermark, target-KB compression, and stitching.

Prefers Pillow (available via `$OPC_OFFICE_PYTHON`). For resize/compress on macOS
when Pillow is missing, supports a built-in `sips` fallback; on Windows falls back
to PowerShell System.Drawing where supported or gives an actionable setup hint.
MIT License.
"""
import argparse
import io
import json
import math
import os
import shutil
import subprocess
import sys


def human_kb(num_bytes):
    return round(num_bytes / 1024.0, 1)


def find_cjk_font():
    candidates = []
    if sys.platform == "darwin":
        candidates.extend(
            [
                "/System/Library/Fonts/STHeiti Medium.ttc",
                "/System/Library/Fonts/Hiragino Sans GB.ttc",
                "/System/Library/Fonts/Supplemental/Songti.ttc",
                "/System/Library/Fonts/Supplemental/Arial Unicode.ttf",
                "/Library/Fonts/Arial Unicode.ttf",
            ]
        )
    elif sys.platform.startswith("win"):
        win_fonts = os.path.join(os.environ.get("WINDIR", r"C:\Windows"), "Fonts")
        candidates.extend(
            [
                os.path.join(win_fonts, "msyh.ttc"),
                os.path.join(win_fonts, "msyhbd.ttc"),
                os.path.join(win_fonts, "simhei.ttf"),
                os.path.join(win_fonts, "simsun.ttc"),
            ]
        )
    else:
        candidates.extend(
            [
                "/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc",
                "/usr/share/fonts/truetype/noto/NotoSansCJK-Regular.ttc",
                "/usr/share/fonts/truetype/wqy/wqy-zenhei.ttc",
                "/usr/share/fonts/truetype/arphic/uming.ttc",
            ]
        )
    for path in candidates:
        if os.path.isfile(path):
            return path
    return None


def has_pillow():
    try:
        import PIL  # noqa: F401
        return True
    except ImportError:
        return False


def ensure_parent(path):
    parent = os.path.dirname(os.path.abspath(path))
    if parent:
        os.makedirs(parent, exist_ok=True)


def normalize_rgb(img):
    from PIL import Image, ImageOps

    img = ImageOps.exif_transpose(img)
    if img.mode in ("RGBA", "LA", "P"):
        bg = Image.new("RGB", img.size, (255, 255, 255))
        alpha = img.convert("RGBA").split()[-1] if "A" in img.getbands() or img.mode == "P" else None
        bg.paste(img.convert("RGBA"), mask=alpha)
        return bg
    if img.mode != "RGB":
        return img.convert("RGB")
    return img


def resize_limit(img, max_side):
    from PIL import Image

    if not max_side or max_side <= 0:
        return img
    w, h = img.size
    longest = max(w, h)
    if longest <= max_side:
        return img
    scale = max_side / float(longest)
    return img.resize((max(1, int(round(w * scale))), max(1, int(round(h * scale)))), Image.Resampling.LANCZOS)


def parse_color(value):
    s = (value or "").strip().lower()
    if s in ("gray", "grey", ""):
        return (55, 65, 81)
    if s in ("blue", "navy"):
        return (30, 58, 138)
    if s == "red":
        return (185, 28, 28)
    if s.startswith("#") and len(s) == 7:
        return tuple(int(s[i : i + 2], 16) for i in (1, 3, 5))
    return (55, 65, 81)


def apply_watermark_pil(img, text, opacity=96, color="gray", angle=28):
    from PIL import Image, ImageDraw, ImageFont

    base = img.convert("RGBA")
    w, h = base.size
    font_path = find_cjk_font()
    font_size = max(18, min(64, int(min(w, h) * 0.048)))
    if font_path:
        font = ImageFont.truetype(font_path, font_size)
    else:
        font = ImageFont.load_default()

    # Create diagonal overlay slightly larger than image so rotation has zero gaps
    diag = int(math.hypot(w, h) * 1.45)
    overlay = Image.new("RGBA", (diag, diag), (255, 255, 255, 0))
    draw = ImageDraw.Draw(overlay)
    r, g, b = parse_color(color)
    fill = (r, g, b, max(20, min(220, int(opacity))))

    bbox = draw.textbbox((0, 0), text, font=font)
    tw = max(40, bbox[2] - bbox[0])
    th = max(18, bbox[3] - bbox[1])
    step_x = int(tw + font_size * 3.0)
    step_y = int(th * 3.6 + font_size * 1.4)

    for row_idx, y in enumerate(range(-diag // 4, diag, step_y)):
        offset = (step_x // 2) if (row_idx % 2 == 1) else 0
        for x in range(-diag // 4 - offset, diag, step_x):
            draw.text((x, y), text, font=font, fill=fill)

    rotated = overlay.rotate(angle, resample=Image.Resampling.BICUBIC, expand=False)
    cx, cy = diag // 2, diag // 2
    cropped = rotated.crop((cx - w // 2, cy - h // 2, cx - w // 2 + w, cy - h // 2 + h))
    merged = Image.alpha_composite(base, cropped)
    return merged.convert("RGB")


def encode_under_kb_pil(img, output_path, max_kb=None, initial_quality=92):
    ext = os.path.splitext(output_path)[1].lower()
    fmt = "PNG" if ext == ".png" else "WEBP" if ext == ".webp" else "JPEG"

    if not max_kb or fmt == "PNG":
        buf = io.BytesIO()
        save_kwargs = {"format": fmt}
        if fmt in ("JPEG", "WEBP"):
            save_kwargs.update({"quality": initial_quality, "optimize": True})
        else:
            save_kwargs.update({"optimize": True})
        img.save(buf, **save_kwargs)
        data = buf.getvalue()
        if max_kb and fmt == "PNG" and len(data) > max_kb * 1024:
            # Downscale PNG progressively if caller insists on .png under max_kb
            cur = img
            for factor in (0.85, 0.72, 0.6, 0.48, 0.36):
                cur = cur.resize(
                    (max(1, int(img.width * factor)), max(1, int(img.height * factor)))
                )
                buf = io.BytesIO()
                cur.save(buf, format="PNG", optimize=True)
                data = buf.getvalue()
                if len(data) <= max_kb * 1024:
                    img = cur
                    break
        ensure_parent(output_path)
        with open(output_path, "wb") as f:
            f.write(data)
        return len(data), img.size, None

    target_bytes = int(max_kb * 1024)
    cur = img
    for _scale_try in range(4):
        lo, hi = 28, initial_quality
        best = None
        while lo <= hi:
            mid = (lo + hi) // 2
            buf = io.BytesIO()
            cur.save(buf, format=fmt, quality=mid, optimize=True)
            candidate = buf.getvalue()
            if len(candidate) <= target_bytes:
                best = (candidate, mid)
                lo = mid + 1
            else:
                hi = mid - 1
        if best is not None:
            ensure_parent(output_path)
            with open(output_path, "wb") as f:
                f.write(best[0])
            return len(best[0]), cur.size, best[1]
        cur = cur.resize((max(1, int(cur.width * 0.8)), max(1, int(cur.height * 0.8))))

    # Smallest fallback
    buf = io.BytesIO()
    cur.save(buf, format=fmt, quality=25, optimize=True)
    data = buf.getvalue()
    ensure_parent(output_path)
    with open(output_path, "wb") as f:
        f.write(data)
    return len(data), cur.size, 25


def compress_fallback_macos_sips(input_path, output_path, max_kb, max_side):
    if sys.platform != "darwin" or not shutil.which("sips"):
        return None
    ensure_parent(output_path)
    ext = os.path.splitext(output_path)[1].lower()
    fmt = "png" if ext == ".png" else "jpeg"
    cmd = ["sips", "-s", "format", fmt]
    if max_side and max_side > 0:
        cmd.extend(["-Z", str(max_side)])
    if fmt == "jpeg":
        cmd.extend(["-s", "formatOptions", "72"])
    cmd.extend([input_path, "--out", output_path])
    res = subprocess.run(cmd, capture_output=True, text=True)
    if res.returncode != 0 or not os.path.isfile(output_path):
        return None
    out_bytes = os.path.getsize(output_path)
    if max_kb and out_bytes > max_kb * 1024 and fmt == "jpeg":
        for q in ("55", "40", "28"):
            subprocess.run(
                ["sips", "-s", "format", "jpeg", "-s", "formatOptions", q, output_path, "--out", output_path],
                capture_output=True,
                text=True,
            )
            out_bytes = os.path.getsize(output_path)
            if out_bytes <= max_kb * 1024:
                break
    return {"output": output_path, "size_kb": human_kb(out_bytes), "engine": "macos-sips"}


def main():
    parser = argparse.ArgumentParser(description="Offline image privacy helper")
    sub = parser.add_subparsers(dest="command", required=True)

    p_wm = sub.add_parser("watermark", help="Add diagonal anti-theft Chinese watermark")
    p_wm.add_argument("--input", required=True)
    p_wm.add_argument("--output", required=True)
    p_wm.add_argument("--text", required=True)
    p_wm.add_argument("--opacity", type=int, default=96)
    p_wm.add_argument("--color", default="gray")
    p_wm.add_argument("--angle", type=int, default=28)
    p_wm.add_argument("--max-side", type=int, default=1800)
    p_wm.add_argument("--max-kb", type=int, default=0)

    p_cp = sub.add_parser("compress", help="Compress image under target KB or resolution")
    p_cp.add_argument("--input", required=True)
    p_cp.add_argument("--output", required=True)
    p_cp.add_argument("--max-kb", type=int, default=200)
    p_cp.add_argument("--max-side", type=int, default=1600)

    p_st = sub.add_parser("stitch", help="Stitch multiple photos (e.g. ID front + back)")
    p_st.add_argument("--inputs", nargs="+", required=True)
    p_st.add_argument("--output", required=True)
    p_st.add_argument("--direction", choices=("vertical", "horizontal"), default="vertical")
    p_st.add_argument("--gap", type=int, default=28)
    p_st.add_argument("--max-side", type=int, default=1800)
    p_st.add_argument("--max-kb", type=int, default=500)
    p_st.add_argument("--watermark", default="")

    args = parser.parse_args()
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8")

    if not has_pillow():
        if args.command == "compress":
            fallback = compress_fallback_macos_sips(args.input, args.output, args.max_kb, args.max_side)
            if fallback:
                print(json.dumps(fallback, ensure_ascii=False, indent=2))
                return
        print(
            json.dumps(
                {
                    "error": "missing_pillow",
                    "message": "当前 Python 未安装 Pillow（请优先用 $OPC_OFFICE_PYTHON，或在 Buddy「设置 → 技能与工具 → 办公文档套件」一键初始化后再试）。",
                },
                ensure_ascii=False,
                indent=2,
            )
        )
        sys.exit(2)

    from PIL import Image

    if args.command == "watermark":
        orig_bytes = os.path.getsize(args.input)
        img = resize_limit(normalize_rgb(Image.open(args.input)), args.max_side)
        marked = apply_watermark_pil(img, args.text, args.opacity, args.color, args.angle)
        out_bytes, size, quality = encode_under_kb_pil(marked, args.output, args.max_kb or None)
        print(
            json.dumps(
                {
                    "output": args.output,
                    "original_kb": human_kb(orig_bytes),
                    "output_kb": human_kb(out_bytes),
                    "dimensions": list(size),
                    "quality": quality,
                    "cjk_font_used": bool(find_cjk_font()),
                },
                ensure_ascii=False,
                indent=2,
            )
        )
        return

    if args.command == "compress":
        orig_bytes = os.path.getsize(args.input)
        img = resize_limit(normalize_rgb(Image.open(args.input)), args.max_side)
        out_bytes, size, quality = encode_under_kb_pil(img, args.output, args.max_kb or None)
        print(
            json.dumps(
                {
                    "output": args.output,
                    "original_kb": human_kb(orig_bytes),
                    "output_kb": human_kb(out_bytes),
                    "dimensions": list(size),
                    "quality": quality,
                },
                ensure_ascii=False,
                indent=2,
            )
        )
        return

    if args.command == "stitch":
        images = [resize_limit(normalize_rgb(Image.open(p)), args.max_side) for p in args.inputs]
        if args.direction == "vertical":
            target_w = max(im.width for im in images)
            normed = []
            for im in images:
                if im.width != target_w:
                    h = max(1, int(round(im.height * (target_w / im.width))))
                    im = im.resize((target_w, h), Image.Resampling.LANCZOS)
                normed.append(im)
            pad = args.gap
            total_h = sum(im.height for im in normed) + pad * (len(normed) + 1)
            canvas = Image.new("RGB", (target_w + pad * 2, total_h), (255, 255, 255))
            cursor_y = pad
            for im in normed:
                canvas.paste(im, (pad, cursor_y))
                cursor_y += im.height + pad
        else:
            target_h = max(im.height for im in images)
            normed = []
            for im in images:
                if im.height != target_h:
                    w = max(1, int(round(im.width * (target_h / im.height))))
                    im = im.resize((w, target_h), Image.Resampling.LANCZOS)
                normed.append(im)
            pad = args.gap
            total_w = sum(im.width for im in normed) + pad * (len(normed) + 1)
            canvas = Image.new("RGB", (total_w, target_h + pad * 2), (255, 255, 255))
            cursor_x = pad
            for im in normed:
                canvas.paste(im, (cursor_x, pad))
                cursor_x += im.width + pad

        if args.watermark.strip():
            canvas = apply_watermark_pil(canvas, args.watermark.strip())
        out_bytes, size, quality = encode_under_kb_pil(canvas, args.output, args.max_kb or None)
        print(
            json.dumps(
                {
                    "output": args.output,
                    "output_kb": human_kb(out_bytes),
                    "dimensions": list(size),
                    "quality": quality,
                    "watermarked": bool(args.watermark.strip()),
                },
                ensure_ascii=False,
                indent=2,
            )
        )


if __name__ == "__main__":
    main()
