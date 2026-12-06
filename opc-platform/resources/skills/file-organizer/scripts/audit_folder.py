#!/usr/bin/env python3
"""Read-only folder auditor & duplicate detector for `file-organizer`.

Strictly read-only when inspecting targets: hashes candidate files with matching
non-zero sizes via SHA-256 and classifies entries by everyday office types.
Adapted from ComposioHQ/awesome-claude-skills (Apache-2.0 License).
"""
import argparse
from collections import defaultdict
from datetime import datetime
import hashlib
import json
import os
import sys

CATEGORY_RULES = {
    "01_文档与合同": {".pdf", ".doc", ".docx", ".rtf", ".txt", ".md", ".wps", ".ofd"},
    "02_表格与财务": {".xls", ".xlsx", ".csv", ".et", ".ods"},
    "03_演示PPT": {".ppt", ".pptx", ".key", ".dps"},
    "04_图片与截图": {".png", ".jpg", ".jpeg", ".webp", ".gif", ".bmp", ".heic", ".svg"},
    "05_安装包与压缩包": {".exe", ".msi", ".dmg", ".pkg", ".zip", ".rar", ".7z", ".tar", ".gz", ".appimage", ".deb"},
    "06_音视频文件": {".mp4", ".mov", ".mkv", ".avi", ".mp3", ".wav", ".m4a", ".flac"},
}

INSTALLER_EXTS = {".exe", ".msi", ".dmg", ".pkg", ".deb", ".appimage"}
FORBIDDEN_NAMES = {"windows", "program files", "program files (x86)", "system32", ".git", "node_modules"}


def human_bytes(n):
    val = float(n)
    for unit in ("B", "KB", "MB", "GB", "TB"):
        if val < 1024 or unit == "TB":
            return f"{int(val)} {unit}" if unit in ("B", "KB") else f"{val:.1f} {unit}"
        val /= 1024


def classify_ext(ext):
    lower = ext.lower()
    for folder, exts in CATEGORY_RULES.items():
        if lower in exts:
            return folder
    return "07_其他文件"


def sha256_file(path):
    h = hashlib.sha256()
    with open(path, "rb") as f:
        while True:
            chunk = f.read(65536)
            if not chunk:
                break
            h.update(chunk)
    return h.hexdigest()


def is_safe_folder(target):
    abs_path = os.path.abspath(target)
    drive, tail = os.path.splitdrive(abs_path)
    if tail in ("\\", "/", ""):
        return False, "不能直接整理磁盘根目录"
    parts = [p.lower() for p in abs_path.replace("\\", "/").split("/") if p]
    if any(p in FORBIDDEN_NAMES for p in parts):
        return False, "目标位于系统目录或代码仓库受保护目录"
    if os.path.abspath(abs_path) == os.path.abspath(os.path.expanduser("~")):
        return False, "不能直接扫描整理整个用户主目录，请指定如 Desktop、Downloads 或具体文件夹"
    return True, abs_path


def audit_directory(target, max_files=2000):
    ok, detail = is_safe_folder(target)
    if not ok:
        raise ValueError(detail)
    if not os.path.isdir(detail):
        raise FileNotFoundError(f"目录不存在: {detail}")

    now_ts = datetime.now().timestamp()
    entries = []
    by_category = defaultdict(lambda: {"count": 0, "bytes": 0, "samples": []})
    by_size = defaultdict(list)
    stale_installers = []
    truncated = False

    with os.scandir(detail) as it:
        for entry in it:
            if entry.name.startswith(".") or entry.name.lower() in FORBIDDEN_NAMES:
                continue
            try:
                if entry.is_symlink():
                    continue
                if not entry.is_file(follow_symlinks=False):
                    continue
                st = entry.stat(follow_symlinks=False)
            except OSError:
                continue

            if len(entries) >= max_files:
                truncated = True
                break

            ext = os.path.splitext(entry.name)[1].lower()
            category = classify_ext(ext)
            age_days = int((now_ts - st.st_mtime) / 86400)
            item = {
                "name": entry.name,
                "path": entry.path,
                "size": st.st_size,
                "size_h": human_bytes(st.st_size),
                "ext": ext,
                "category": category,
                "age_days": max(0, age_days),
                "mtime": datetime.fromtimestamp(st.st_mtime).strftime("%Y-%m-%d"),
            }
            entries.append(item)

            bucket = by_category[category]
            bucket["count"] += 1
            bucket["bytes"] += st.st_size
            if len(bucket["samples"]) < 8:
                bucket["samples"].append(entry.name)

            if st.st_size > 0:
                by_size[st.st_size].append(item)
            if ext in INSTALLER_EXTS and age_days >= 30:
                stale_installers.append(item)

    duplicates = []
    duplicate_reclaim_bytes = 0
    for size_bytes, group in by_size.items():
        if len(group) < 2:
            continue
        by_hash = defaultdict(list)
        for item in group:
            try:
                digest = sha256_file(item["path"])
                by_hash[digest].append(item)
            except OSError:
                continue
        for digest, same_files in by_hash.items():
            if len(same_files) < 2:
                continue
            # Keep the shortest/cleanest name first, latest modified second
            ordered = sorted(same_files, key=lambda x: (len(x["name"]), x["name"]))
            duplicates.append(
                {
                    "sha256_short": digest[:12],
                    "size": size_bytes,
                    "size_h": human_bytes(size_bytes),
                    "keep_suggested": ordered[0]["name"],
                    "files": [f["name"] for f in ordered],
                    "reclaim_bytes": size_bytes * (len(ordered) - 1),
                    "reclaim_h": human_bytes(size_bytes * (len(ordered) - 1)),
                }
            )
            duplicate_reclaim_bytes += size_bytes * (len(ordered) - 1)

    duplicates.sort(key=lambda d: d["reclaim_bytes"], reverse=True)
    stale_installers.sort(key=lambda x: x["size"], reverse=True)

    categories_summary = [
        {
            "category": cat,
            "count": info["count"],
            "bytes": info["bytes"],
            "size_h": human_bytes(info["bytes"]),
            "samples": info["samples"],
        }
        for cat, info in sorted(by_category.items(), key=lambda kv: kv[1]["bytes"], reverse=True)
    ]

    total_bytes = sum(e["size"] for e in entries)
    return {
        "target": detail,
        "audited_at": datetime.now().strftime("%Y-%m-%d %H:%M:%S"),
        "file_count": len(entries),
        "total_bytes": total_bytes,
        "total_h": human_bytes(total_bytes),
        "truncated": truncated,
        "categories": categories_summary,
        "duplicate_groups": duplicates,
        "duplicate_reclaim_h": human_bytes(duplicate_reclaim_bytes),
        "stale_installers": stale_installers[:30],
    }


def render_markdown(report):
    lines = [
        "# 文件整理预览清单（只读方案 · 未动任何原文件）",
        "",
        f"- **目标目录**：`{report['target']}`",
        f"- **盘点时间**：{report['audited_at']}",
        f"- **散落文件总数**：{report['file_count']} 个（共 {report['total_h']}）",
        f"- **重复文件可省空间**：{report['duplicate_reclaim_h']}（共 {len(report['duplicate_groups'])} 组完全一致副本）",
        "",
        "## 一、建议归档分类方案",
        "",
        "| 目标文件夹 | 文件数 | 总体积 | 示例文件 |",
        "| --- | ---: | ---: | --- |",
    ]
    for cat in report["categories"]:
        samples = "、".join(cat["samples"][:4])
        lines.append(f"| `{cat['category']}/` | {cat['count']} | {cat['size_h']} | {samples} |")

    if report["duplicate_groups"]:
        lines.extend(["", "## 二、发现完全一样的重复文件（建议留 1 份，其余挪入 `_待确认重复文件/`）", ""])
        for grp in report["duplicate_groups"][:20]:
            all_names = "、".join(f"`{name}`" for name in grp["files"])
            lines.append(
                f"- 单个 **{grp['size_h']}** · 可省 {grp['reclaim_h']} · 建议保留 `{grp['keep_suggested']}` ← {all_names}"
            )

    if report["stale_installers"]:
        lines.extend(["", "## 三、超过 30 天的旧安装包（装完软件后通常无需留存）", ""])
        for item in report["stale_installers"][:15]:
            lines.append(f"- `{item['name']}`（{item['size_h']}，更新于 {item['mtime']}）")

    lines.append("")
    return "\n".join(lines)


def main():
    parser = argparse.ArgumentParser(description="Read-only folder auditor for file-organizer")
    parser.add_argument("directory", help="Target directory to inspect")
    parser.add_argument("--json-out", help="Optional path to save full JSON report")
    parser.add_argument("--md-out", help="Optional path to save Markdown preview plan")
    args = parser.parse_args()

    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8")

    target = os.path.expanduser(args.directory)
    try:
        report = audit_directory(target)
    except Exception as exc:
        print(json.dumps({"error": str(exc)}, ensure_ascii=False))
        sys.exit(1)

    if args.json_out:
        os.makedirs(os.path.dirname(os.path.abspath(args.json_out)), exist_ok=True)
        with open(args.json_out, "w", encoding="utf-8") as f:
            json.dump(report, f, ensure_ascii=False, indent=2)
    if args.md_out:
        os.makedirs(os.path.dirname(os.path.abspath(args.md_out)), exist_ok=True)
        with open(args.md_out, "w", encoding="utf-8") as f:
            f.write(render_markdown(report))

    print(json.dumps({
        "target": report["target"],
        "file_count": report["file_count"],
        "total_h": report["total_h"],
        "duplicate_groups": len(report["duplicate_groups"]),
        "duplicate_reclaim_h": report["duplicate_reclaim_h"],
        "stale_installers": len(report["stale_installers"]),
    }, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
