#!/usr/bin/env python3
"""Safe reversible Recycle Bin helper for Windows (`storage-analyzer` Plan A).

Only runs on Windows. Always defaults to `--dry-run` unless `--confirm` is passed.
Strictly refuses system roots, Program Files, WinSxS, Buddy data folders, symlinks,
and Windows Junctions so ordinary users cannot accidentally break the OS.
"""
import argparse
import ctypes
import json
import os
import stat
import sys

FORBIDDEN_DIR_NAMES = {
    "windows",
    "program files",
    "program files (x86)",
    "programdata",
    "$recycle.bin",
    "system volume information",
    "recovery",
    "boot",
}

FORBIDDEN_SUBPATHS = (
    os.path.normcase(os.path.join(os.path.expanduser("~"), ".ssh")),
    os.path.normcase(os.path.join(os.path.expanduser("~"), ".gnupg")),
    os.path.normcase(os.path.join(os.path.expanduser("~"), "appdata", "roaming", "buddy")),
    os.path.normcase(os.path.join(os.path.expanduser("~"), "appdata", "roaming", "opc agent 工作台")),
)


def is_reparse_or_link(target):
    try:
        st = os.lstat(target)
        return stat.S_ISLNK(st.st_mode) or getattr(st, "st_reparse_tag", 0) in (0xA0000003, 0xA000000C)
    except OSError:
        return True


def validate_safe_target(raw_path):
    if not raw_path or not raw_path.strip():
        return None, "路径为空"
    abs_path = os.path.abspath(raw_path)
    norm = os.path.normcase(abs_path)

    if not os.path.exists(abs_path):
        return None, "路径不存在"

    drive, tail = os.path.splitdrive(abs_path)
    if tail in ("\\", "/", ""):
        return None, "禁止操作磁盘根目录"

    profile = os.path.normcase(os.path.expanduser("~"))
    if norm == profile:
        return None, "禁止直接移走整个用户主目录"

    parts = [p.lower() for p in abs_path.replace("/", "\\").split("\\") if p]
    # Reject drive:\Windows, drive:\Program Files, or nested WinSxS / SoftwareDistribution
    if len(parts) >= 2 and parts[1] in FORBIDDEN_DIR_NAMES:
        return None, f"系统保护目录禁止删除: {abs_path}"
    if "winsxs" in parts or "softwaredistribution" in parts:
        return None, f"系统更新组件目录禁止删除: {abs_path}"

    for blocked in FORBIDDEN_SUBPATHS:
        if norm == blocked or norm.startswith(blocked + os.sep):
            return None, f"敏感数据目录禁止删除: {abs_path}"

    if is_reparse_or_link(abs_path):
        return None, f"跳过符号链接/联接点以防误伤原目录: {abs_path}"

    return abs_path, None


def move_to_recycle_bin_windows(paths):
    """Send paths to Windows Recycle Bin using Shell API (reversible FOF_ALLOWUNDO)."""
    from ctypes import wintypes

    class SHFILEOPSTRUCTW(ctypes.Structure):
        _fields_ = [
            ("hwnd", wintypes.HWND),
            ("wFunc", wintypes.UINT),
            ("pFrom", wintypes.LPCWSTR),
            ("pTo", wintypes.LPCWSTR),
            ("fFlags", ctypes.c_ushort),
            ("fAnyOperationsAborted", wintypes.BOOL),
            ("hNameMappings", ctypes.c_void_p),
            ("lpszProgressTitle", wintypes.LPCWSTR),
        ]

    FO_DELETE = 0x0003
    FOF_SILENT = 0x0004
    FOF_NOCONFIRMATION = 0x0010
    FOF_ALLOWUNDO = 0x0040
    FOF_NOERRORUI = 0x0400

    shell32 = ctypes.windll.shell32
    moved = []
    errors = []
    for p in paths:
        op = SHFILEOPSTRUCTW()
        op.wFunc = FO_DELETE
        op.pFrom = p + "\0\0"
        op.pTo = None
        op.fFlags = FOF_ALLOWUNDO | FOF_NOCONFIRMATION | FOF_SILENT | FOF_NOERRORUI
        rc = shell32.SHFileOperationW(ctypes.byref(op))
        if rc == 0 and not op.fAnyOperationsAborted:
            moved.append(p)
        else:
            errors.append({"path": p, "code": int(rc)})
    return moved, errors


def main():
    parser = argparse.ArgumentParser(description="Safe reversible Windows Recycle Bin cleanup helper")
    parser.add_argument("paths", nargs="+", help="Explicitly user-approved safe file/folder paths")
    parser.add_argument("--dry-run", action="store_true", help="Only validate and preview targets (default)")
    parser.add_argument("--confirm", action="store_true", help="Actually move validated targets to Recycle Bin")
    args = parser.parse_args()

    valid = []
    rejected = []
    for raw in args.paths:
        safe, reason = validate_safe_target(raw)
        if safe:
            valid.append(safe)
        else:
            rejected.append({"path": raw, "reason": reason})

    if not args.confirm or args.dry_run:
        print(json.dumps({"mode": "dry-run", "valid": valid, "rejected": rejected}, ensure_ascii=False, indent=2))
        return

    if not sys.platform.startswith("win"):
        print(
            json.dumps(
                {
                    "mode": "blocked",
                    "error": "safe_trash_win.py 仅用于在 Windows 下将用户确认项安全送入回收站",
                    "valid": valid,
                    "rejected": rejected,
                },
                ensure_ascii=False,
                indent=2,
            )
        )
        sys.exit(1)

    moved, errors = move_to_recycle_bin_windows(valid)
    print(
        json.dumps(
            {"mode": "recycle-bin", "moved": moved, "errors": errors, "rejected": rejected},
            ensure_ascii=False,
            indent=2,
        )
    )


if __name__ == "__main__":
    main()
