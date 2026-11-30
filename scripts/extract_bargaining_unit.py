#!/usr/bin/env python3
"""Aggregate bargaining-unit status by department from the FedScope cube.

PM.20 (2026-07-20 stakeholder call): federal labor unions are a data
channel and a validation network; first actionable step is surfacing the
Bargaining Unit Status field already present in the raw employment cube.

Source: an OPM FedScope employment cube (record level, one row per
employee, pipe-delimited), field bargaining_unit_status with values
ELIGIBLE_IN_BU / ELIGIBLE_NOT_IN_BU / NOT_ELIGIBLE / UNKNOWN / REDACTED.
"ELIGIBLE_IN_BU" is OPM's marker for an employee whose position is in a
certified bargaining unit (union-represented position; membership is not
recorded by OPM).

REDACTED (2026-11-04): OPM's republished files (202605 v2 onward) withhold
the status for about 48% of rows, all of Defense and most of DHS and Justice
([internal note, not in this copy]). Redacted rows are counted
in their own bucket, pct_in_unit is computed over the rows whose status OPM
published, and a department with more than REDACTED_LIMIT percent redacted
gets pct_in_unit null, since the published remainder cannot stand for it.
Any other unexpected value stops the run rather than landing in "unknown".

Output: data/bargaining_unit_status.json
  {snapshot, source, redacted_limit, governmentwide: {...}, departments:
   {code: {name, total, in_unit, eligible_not_in_unit, not_eligible,
           unknown, redacted, published, pct_redacted, pct_in_unit}}}

Usage: uv run python3 scripts/extract_bargaining_unit.py --cube "202608 Employment"
  (FEDSCOPE_ROOT selects the root, as for the other FedScope builders.)
"""

from __future__ import annotations

import argparse
import csv
import json
import os
import sys
from collections import defaultdict
from pathlib import Path

ROOT = Path(__file__).parent.parent.absolute()
FEDSCOPE_ROOT = Path(
    os.environ.get("FEDSCOPE_ROOT") or ROOT.parent / "raw-data" / "data" / "raw" / "Fedscope"
)
OUTPUT = ROOT / "data" / "bargaining_unit_status.json"
MONTHS = "January February March April May June July August September October November December".split()

STATUS_KEYS = {
    "ELIGIBLE_IN_BU": "in_unit",
    "ELIGIBLE_NOT_IN_BU": "eligible_not_in_unit",
    "NOT_ELIGIBLE": "not_eligible",
    "UNKNOWN": "unknown",
    "REDACTED": "redacted",
}
REDACTED_LIMIT = 50  # percent


def month_label(yyyymm):
    return f"{MONTHS[int(yyyymm[4:]) - 1]} {yyyymm[:4]}"


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--cube", default="202608 Employment", help='folder under FEDSCOPE_ROOT, e.g. "202608 Employment"')
    args = ap.parse_args()
    month = args.cube.split()[0]
    cube = FEDSCOPE_ROOT / args.cube / "Full Data Files" / f"employment_{month}_1.txt"
    if not cube.is_file():
        sys.exit(f"cube not found: {cube}")

    depts = defaultdict(lambda: defaultdict(int))
    names = {}
    gov = defaultdict(int)
    snapshot = None
    with open(cube, encoding="utf-8", errors="replace") as f:
        reader = csv.DictReader(f, delimiter="|")
        for row in reader:
            code = row["department_code"]
            names[code] = row["department"]
            status = row["bargaining_unit_status"]
            if status not in STATUS_KEYS:
                sys.exit(f"unexpected bargaining_unit_status {status!r} in {cube}")
            key = STATUS_KEYS[status]
            n = int(row.get("count") or 1)
            depts[code][key] += n
            gov[key] += n
            snapshot = snapshot or row.get("snapshot_yyyymm")

    def pack(counts, limit=True):
        total = sum(counts.values())
        out = {"total": total}
        for k in STATUS_KEYS.values():
            out[k] = counts.get(k, 0)
        out["published"] = total - out["redacted"]
        out["pct_redacted"] = round(100 * out["redacted"] / total, 1) if total else None
        hidden = limit and out["pct_redacted"] is not None and out["pct_redacted"] > REDACTED_LIMIT
        out["pct_in_unit"] = (
            round(100 * out["in_unit"] / out["published"], 1) if out["published"] and not hidden else None
        )
        return out

    label = month_label(snapshot or month)
    out = {
        "snapshot": snapshot,
        "snapshot_label": label,
        "redacted_limit": REDACTED_LIMIT,
        "source": (
            f"OPM FedScope Employment Cube {month} ({label}, record level), field "
            "bargaining_unit_status. ELIGIBLE_IN_BU means the employee's "
            "position is in a certified bargaining unit; OPM does not record "
            "union membership. Shares are over employees whose status OPM "
            "published; OPM redacts the status for some agencies, and a "
            f"department with more than {REDACTED_LIMIT}% redacted has no share. "
            f'Regenerate: uv run python3 scripts/extract_bargaining_unit.py --cube "{args.cube}"'
        ),
        "governmentwide": pack(gov, limit=False),
        "departments": {
            code: {"name": names[code], **pack(counts)} for code, counts in sorted(depts.items())
        },
    }
    OUTPUT.write_text(json.dumps(out, indent=1) + "\n")
    g = out["governmentwide"]
    hidden = sorted(c for c, d in out["departments"].items() if d["pct_in_unit"] is None)
    print(
        f"Wrote {OUTPUT}: {label}, {len(out['departments'])} departments, "
        f"{g['total']:,} employees, {g['pct_redacted']}% redacted, "
        f"{g['pct_in_unit']}% of published in a bargaining unit; no share for {len(hidden)}: {hidden}"
    )


if __name__ == "__main__":
    main()
