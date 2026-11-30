#!/usr/bin/env python3
"""Compute governmentwide total OPM employment at two endpoints (ticket 2.4.1).

The SMART Goal asks: "Add text that states January '25 overall and current
overall employment based on OPM data (can be another baseline if Jan '25 is
tricky)." Until TDY.7 (2026-11-03) we held no Jan 2025 cube and used Sep 2024.
TDY.7 stages Jan 2025 from OPM's API parquet ([internal script, not in this copy]),
the same baseline the demographics-changes and occupation-changes charts use, so
this now uses Jan 2025 -> the current cube (August 2026 as of 2026-11-04).

"Overall employment" = the full governmentwide headcount across ALL agencies
(not the 15 tracked ones), summed from the raw record-level cube: the comma
cube's EMPLOYMENT column (Sep 2024) or the count column (Jan 2025 onward, FWD).

Writes data/employment_baseline.json:
  {
    "baseline": {"date": "2025-01", "label": "January 2025",   "total": 2304585},
    "current":  {"date": "2026-08", "label": "August 2026",    "total": 2024832},
    "net_change": -278592,
    "pct_change": -12.1,
    "source": "...", "created": "..."
  }

Usage:
  FEDSCOPE_ROOT=dat/fedscope-root uv run python3 scripts/build_employment_baseline.py \\
      --baseline-cube "202501 Employment" --current-cube "202608 Employment"
"""

from __future__ import annotations

import argparse
import csv
import importlib.util
import json
from datetime import datetime
from pathlib import Path

SCRIPT_DIR = Path(__file__).parent.absolute()
PROJECT_ROOT = SCRIPT_DIR.parent
OUTPUT_FILE = PROJECT_ROOT / "data" / "employment_baseline.json"

_demo_spec = importlib.util.spec_from_file_location(
    "extract_fedscope_demographics", SCRIPT_DIR / "extract_fedscope_demographics.py"
)
_demo = importlib.util.module_from_spec(_demo_spec)
_demo_spec.loader.exec_module(_demo)

_MONTHS = {
    "01": "January", "02": "February", "03": "March", "04": "April",
    "05": "May", "06": "June", "07": "July", "08": "August",
    "09": "September", "10": "October", "11": "November", "12": "December",
}


def month_label(yyyy_mm: str) -> str:
    y, m = yyyy_mm.split("-")
    return f"{_MONTHS.get(m, m)} {y}"


def total_for_cube(cube_name: str) -> tuple[str, int, str]:
    """Return (snapshot_date, total_employment, release_label) for one cube."""
    cube = _demo.discover_cube(cube_name)
    fmt = cube["format"]
    total = 0
    if fmt == "comma":
        with open(cube["fact_files"][0], encoding="latin-1") as f:
            for row in csv.DictReader(f):
                try:
                    total += int(row["EMPLOYMENT"])
                except (ValueError, KeyError):
                    pass
    elif fmt in ("fwd_record", "pipe"):
        for path in cube["fact_files"]:
            with open(path, encoding="utf-8") as f:
                for row in csv.DictReader(f, delimiter="|"):
                    try:
                        total += int(row.get("count", "1") or "1")
                    except ValueError:
                        total += 1
    else:
        raise SystemExit(f"Unsupported cube format: {fmt}")
    return cube["snapshot_date"], total, cube["release_label"]


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--baseline-cube", default="202501 Employment")
    ap.add_argument("--current-cube", default="202608 Employment")
    args = ap.parse_args()

    b_date, b_total, b_label = total_for_cube(args.baseline_cube)
    c_date, c_total, c_label = total_for_cube(args.current_cube)
    if b_date == c_date:
        raise SystemExit(f"Baseline and current are the same cube ({b_date}); refusing.")

    net = c_total - b_total
    pct = round(net / b_total * 100, 1) if b_total else 0.0

    out = {
        "version": "1.0.0",
        "created": datetime.now().isoformat(),
        "source": (
            f"OPM FedScope record-level Employment cubes, governmentwide totals "
            f"(all agencies): {b_label}; {c_label}."
        ),
        "scope": "all_agencies",
        "baseline": {"date": b_date, "label": month_label(b_date), "total": b_total},
        "current": {"date": c_date, "label": month_label(c_date), "total": c_total},
        "net_change": net,
        "pct_change": pct,
    }

    OUTPUT_FILE.parent.mkdir(parents=True, exist_ok=True)
    with open(OUTPUT_FILE, "w", encoding="utf-8") as f:
        json.dump(out, f, indent=2)
        f.write("\n")

    print(f"Wrote {OUTPUT_FILE}")
    print(f"  {out['baseline']['label']}: {b_total:,}")
    print(f"  {out['current']['label']}:  {c_total:,}")
    print(f"  Net: {net:+,} ({pct:+.1f}%)")


if __name__ == "__main__":
    main()
