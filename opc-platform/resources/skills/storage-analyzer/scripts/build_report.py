#!/usr/bin/env python3
"""Render an analysis JSON into a self-contained static HTML storage report.

Usage:
    build_report.py <analysis.json> [output.html]

Schema (all sections optional except system):
{
  "generated_at": "2026-12-06 09:00:00",
  "scan_seconds": 12.4,
  "system": {os, build, arch, user, home, filesystem,
             disk_total, disk_used, disk_free, purgeable?, disk_name?,
             disks?: [{name, total, used, free}]},
  "top5": [{rank, tier(green|yellow|red|blue), size, type, name, path, note}],
  "green":  [{name, path, size_estimate, kill_processes:[], commands:[{label,cmd}]}],
  "yellow": [{name, path, size, content_profile, why_manual, disposal, risk}],
  "red":    [{name, path, size, why_keep, indirect_release, auto_reclaim?}],
  "denied": ["/path/one", ...],
  "summary": {overview, tier_stats:{green,yellow,red}, priority:[...], long_term:[...]}
}
"""
import json
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
TEMPLATE = os.path.join(HERE, "..", "assets", "report_template.html")


def main():
    if len(sys.argv) < 2:
        print(__doc__)
        sys.exit(1)
    src = sys.argv[1]
    out = sys.argv[2] if len(sys.argv) > 2 else os.path.join("output", "storage-report.html")

    with open(src, "r", encoding="utf-8-sig") as f:
        data = json.load(f)
    with open(TEMPLATE, "r", encoding="utf-8-sig") as f:
        tpl = f.read()

    out_dir = os.path.dirname(os.path.abspath(out))
    if out_dir:
        os.makedirs(out_dir, exist_ok=True)

    blob = json.dumps(data, ensure_ascii=False).replace("<", "\\u003c")
    html = tpl.replace("__REPORT_DATA__", blob)

    with open(out, "w", encoding="utf-8") as f:
        f.write(html)
    print(f"报告已生成: {out}")


if __name__ == "__main__":
    main()
