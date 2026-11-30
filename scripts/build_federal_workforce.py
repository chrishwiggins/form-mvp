#!/usr/bin/env python3
"""Rebuild data/federal_workforce.json from two FedScope cubes.

Refreshes the workforce-change table used by /federal-analysis.html
(js/federal-app.js): the 24 CFO Act agencies (Defense as its four FedScope
components) plus six select independent agencies that the page shows as one
"Other agencies" entry (plan B1, PI decision of Oct 9 2026). Baseline is
January 2025 (TDY.7, 2026-11-03): the OPM API parquet staged as a pipe cube
by [internal script, not in this copy]. A legacy FACTDATA comma cube
(Sep 2024) still works as --baseline; the format is read from the header.
Current is the latest FWD Employment cube (pipe-delimited, e.g. August 2026).

Keying: every row keys on the 2-char FedScope `agency_code`.
That code rolls the Department of Defense up into its four military-department
components (Army=AR, Navy=NV, Air Force=AF, Defense-wide=DD), which is exactly
how the published file splits DoD. Civilian departments get their own 2-char
code (State=ST, VA=VA, ...). Verified 2026-07-18: the 2-char prefix on the Sep
2024 AGYSUB column reproduces the old file's `sept_2024` values byte-for-byte.

What is re-derived from the cubes: headcounts, change, percent_change, and the
`severity` / `size` buckets (pure functions of the numbers). What is preserved
from the existing file (editorial, not in the cube): each agency's `id`,
display `department` name, and functional `category`.

Usage:
    uv run python3 scripts/build_federal_workforce.py \\
        --baseline "dat/fedscope-root/202501 Employment/Full Data Files/employment_202501_1.txt" \\
        --current  "dat/fedscope-root/202608 Employment/Full Data Files/employment_202608_1.txt"
"""

from __future__ import annotations

import argparse
import csv
import json
import re
from collections import defaultdict
from pathlib import Path

import cfo_act
import fedscope_agency

MONTHS = "January February March April May June July August September October November December".split()

SCRIPT_DIR = Path(__file__).parent.absolute()
PROJECT_ROOT = SCRIPT_DIR.parent
OLD_FILE = PROJECT_ROOT / "data" / "federal_workforce.json"
OUTPUT_FILE = PROJECT_ROOT / "data" / "federal_workforce.json"

# The 29 published rows -> FedScope 2-char agency_code. Names come from the
# existing file; codes are the FedScope agency_code (col 3 of FWD, first 2
# chars of AGYSUB in FACTDATA). DoD's four components share department DOD but
# have distinct agency_codes.
DEPT_TO_CODE = {
    "U.S. AGENCY FOR INTERNATIONAL DEVELOPMENT": "AM",
    "DEPARTMENT OF EDUCATION": "ED",
    "U.S. AGENCY FOR GLOBAL MEDIA": "IB",
    "DEPARTMENT OF HOUSING AND URBAN DEVELOPMENT": "HU",
    "DEPARTMENT OF AGRICULTURE": "AG",
    "SMALL BUSINESS ADMINISTRATION": "SB",
    "ADMIN CONFERENCE OF THE UNITED STATES": "AA",
    "GENERAL SERVICES ADMINISTRATION": "GS",
    "DEPARTMENT OF STATE": "ST",
    "DEPARTMENT OF TREASURY": "TR",
    "DEPARTMENT OF HEALTH AND HUMAN SERVICES": "HE",
    "SECURITIES AND EXCHANGE COMMISSION": "SE",
    "DEPARTMENT OF THE INTERIOR": "IN",
    "NATIONAL ARCHIVES AND RECORDS ADMINISTRATION": "NQ",
    "DEPARTMENT OF ENERGY": "DN",
    "DEPARTMENT OF COMMERCE": "CM",
    "SOCIAL SECURITY ADMINISTRATION": "SZ",
    "FEDERAL DEPOSIT INSURANCE CORPORATION": "FD",
    "RAILROAD RETIREMENT BOARD": "RR",
    "ENVIRONMENTAL PROTECTION AGENCY": "EP",
    "DEPARTMENT OF THE ARMY": "AR",
    "DEPARTMENT OF THE AIR FORCE": "AF",
    "DEPARTMENT OF JUSTICE": "DJ",
    "DEPARTMENT OF DEFENSE": "DD",
    "DEPARTMENT OF THE NAVY": "NV",
    "DEPARTMENT OF VETERANS AFFAIRS": "VA",
    "NATIONAL AERONAUTICS AND SPACE ADMINISTRATION": "NN",
    "DEPARTMENT OF TRANSPORTATION": "TD",
    "DEPARTMENT OF HOMELAND SECURITY": "HS",
    # Plan B1 ([internal note, not in this copy]): the four CFO Act agencies the 29-row
    # file lacked, so the chart covers all 24.
    "DEPARTMENT OF LABOR": "DL",
    "NATIONAL SCIENCE FOUNDATION": "NF",
    "NUCLEAR REGULATORY COMMISSION": "NU",
    "OFFICE OF PERSONNEL MANAGEMENT": "OM",
}

# Editorial fields for rows that are not in the existing file yet. The
# categories are judgment calls, recorded in
# [internal note, not in this copy].
NEW_EDITORIAL = {
    "DEPARTMENT OF LABOR": {"id": "department-of-labor", "category": "Labor & Workforce"},
    "NATIONAL SCIENCE FOUNDATION": {
        "id": "national-science-foundation",
        "category": "Environment & Natural Resources",
    },
    "NUCLEAR REGULATORY COMMISSION": {
        "id": "nuclear-regulatory-commission",
        "category": "Environment & Natural Resources",
    },
    "OFFICE OF PERSONNEL MANAGEMENT": {
        "id": "office-of-personnel-management",
        "category": "Government Operations",
    },
}

# The PIs (Oct 9 2026) keep the non-CFO Act rows in the totals, shown on the
# chart as one "Other agencies" entry; the label reads "24 CFO Act agencies and
# select independent agencies". Each row carries `cfo_act_key` (null for the
# others) from the canonical list, data/cfo_act_agencies.json.


def load_factdata_by_agency(path: Path) -> dict[str, int]:
    """Sep 2024 comma cube: sum EMPLOYMENT by agency code.

    FACTDATA has no agency column; the AGY comes from the cube's own DTagy.txt
    (NEXT item 116: never the AGYSUB prefix)."""
    counts: dict[str, int] = defaultdict(int)
    dtagy = fedscope_agency.load_dtagy(fedscope_agency.dtagy_path(path))
    with open(path, encoding="utf-8", errors="replace") as f:
        reader = csv.DictReader(f)
        for row in reader:
            agysub = row.get("AGYSUB", "")
            if len(agysub) < 2:
                continue
            code = fedscope_agency.comma_agency(agysub, dtagy)
            try:
                emp = int(row.get("EMPLOYMENT", "1") or "1")
            except ValueError:
                emp = 1
            counts[code] += emp
    return counts


def load_fwd_by_agency(path: Path) -> dict[str, int]:
    """Current FWD pipe cube: sum count by agency_code (col `agency_code`)."""
    counts: dict[str, int] = defaultdict(int)
    with open(path, encoding="utf-8", errors="replace") as f:
        reader = csv.DictReader(f, delimiter="|")
        for row in reader:
            code = row.get("agency_code", "")
            if len(code) < 2:
                continue
            try:
                cnt = int(row.get("count", "1") or "1")
            except ValueError:
                cnt = 1
            counts[code] += cnt
    return counts


def severity_bucket(pct: float) -> str:
    """Map a percent change (negative = decrease) to the published buckets."""
    drop = -pct  # positive magnitude of decrease
    if pct >= 0:
        return "Increase"
    if drop > 30:
        return ">30% Decrease"
    if drop >= 20:
        return "20-30% Decrease"
    if drop >= 10:
        return "10-20% Decrease"
    if drop >= 5:
        return "5-10% Decrease"
    return "<5% Decrease"


def size_bucket(n: int) -> str:
    """Map a headcount to the published size band (uses baseline headcount)."""
    if n >= 100_000:
        return "Massive (100k+)"
    if n >= 50_000:
        return "Very Large (50-100k)"
    if n >= 10_000:
        return "Large (10-50k)"
    if n >= 1_000:
        return "Medium (1-10k)"
    if n >= 100:
        return "Small (100-1k)"
    return "Tiny (<100)"


SEVERITY_ORDER = [
    ">30% Decrease",
    "20-30% Decrease",
    "10-20% Decrease",
    "5-10% Decrease",
    "<5% Decrease",
    "Increase",
]


def main() -> None:
    parser = argparse.ArgumentParser(description="Rebuild federal_workforce.json")
    parser.add_argument(
        "--baseline", type=Path, required=True, help="Baseline cube (FWD pipe or FACTDATA comma)"
    )
    parser.add_argument("--current", type=Path, required=True, help="Current FWD Employment .txt")
    parser.add_argument(
        "--current-label", default="current", help="JSON field name for current snapshot"
    )
    parser.add_argument(
        "--baseline-label", default="jan_2025", help="JSON field name for baseline snapshot"
    )
    args = parser.parse_args()

    old = json.loads(OLD_FILE.read_text())
    # Preserve editorial fields (id, display name, category) keyed by dept name.
    editorial = {
        a["department"]: {"id": a["id"], "category": a["category"]} for a in old["agencies"]
    }
    for dept, meta in NEW_EDITORIAL.items():
        editorial.setdefault(dept, meta)
    cfo_targets = cfo_act.fedscope_targets()  # FedScope code -> CFO Act key (DoD's 4 -> defense)

    print(f"Scanning baseline {args.baseline.name} ...")
    with open(args.baseline, encoding="utf-8", errors="replace") as f:
        is_pipe = "|" in f.readline()
    load_base = load_fwd_by_agency if is_pipe else load_factdata_by_agency
    base_counts = load_base(args.baseline)
    print(f"Scanning current  {args.current.name} ...")
    curr_counts = load_fwd_by_agency(args.current)

    cur = args.current_label  # "current"; the month itself is stats.current_month
    m = re.search(r"employment_(\d{4})(\d{2})_", args.current.name)
    if not m:
        raise SystemExit(f"cannot read the month from {args.current.name}")
    current_month = f"{MONTHS[int(m.group(2)) - 1]} {m.group(1)}"
    base = args.baseline_label  # e.g. "jan_2025"

    agencies = []
    for dept, meta in editorial.items():
        code = DEPT_TO_CODE.get(dept)
        if code is None:
            raise SystemExit(f"No agency_code mapping for '{dept}'")
        b = base_counts.get(code, 0)
        c = curr_counts.get(code, 0)
        if b == 0:
            print(f"  WARNING: baseline 0 for {dept} ({code})")
        change = c - b
        pct = round(change / b * 100, 2) if b else 0.0
        agencies.append(
            {
                "id": meta["id"],
                "department": dept,
                base: b,
                cur: c,
                "change": change,
                "percent_change": pct,
                "category": meta["category"],
                "severity": severity_bucket(pct),
                "size": size_bucket(b),
                "cfo_act_key": cfo_targets.get(code),
            }
        )

    covered = {a["cfo_act_key"] for a in agencies if a["cfo_act_key"]}
    missing = [a["key"] for a in cfo_act.load() if a["key"] not in covered]
    if missing:
        raise SystemExit(f"CFO Act agencies missing from DEPT_TO_CODE: {missing}")

    # Sort by percent_change ascending (biggest drop first) to match old file order.
    agencies.sort(key=lambda a: a["percent_change"])

    # Rebuild categories aggregate.
    cat_names = []
    for a in agencies:
        if a["category"] not in cat_names:
            cat_names.append(a["category"])
    categories = []
    for name in cat_names:
        members = [a for a in agencies if a["category"] == name]
        tb = sum(a[base] for a in members)
        tc = sum(a[cur] for a in members)
        categories.append(
            {
                "name": name,
                "agencies": len(members),
                f"total_{base}": tb,
                f"total_{cur}": tc,
                "total_change": tc - tb,
                "percent_change": round((tc - tb) / tb * 100, 2) if tb else 0.0,
            }
        )
    categories.sort(key=lambda c: c["percent_change"])

    # Rebuild severity_levels.
    severity_levels = []
    for level in SEVERITY_ORDER:
        members = [a for a in agencies if a["severity"] == level]
        if not members:
            continue
        severity_levels.append(
            {
                "level": level,
                "count": len(members),
                "agencies": [a["department"] for a in members],
            }
        )

    total_b = sum(a[base] for a in agencies)
    total_c = sum(a[cur] for a in agencies)
    others = [a for a in agencies if not a["cfo_act_key"]]
    stats = {
        # Agencies, not rows: Defense's four FedScope components count once.
        "total_agencies": len(covered) + len(others),
        "cfo_act_agencies": len(covered),
        "other_agencies": len(others),
        f"total_workforce_{base}": total_b,
        f"total_workforce_{cur}": total_c,
        "total_change": total_c - total_b,
        "percent_change": round((total_c - total_b) / total_b * 100, 2) if total_b else 0.0,
        "current_month": current_month,
    }

    output = {
        "agencies": agencies,
        "categories": categories,
        "severity_levels": severity_levels,
        "stats": stats,
    }

    OUTPUT_FILE.write_text(json.dumps(output, indent=2) + "\n")
    print(f"\nWrote {OUTPUT_FILE}")
    print(
        f"  {len(agencies)} rows ({stats['cfo_act_agencies']} CFO Act + {stats['other_agencies']} other agencies), baseline {total_b:,} -> current {total_c:,} ({stats['percent_change']}%)"
    )
    for a in agencies[:5]:
        print(f"    {a['department']}: {a[base]:,} -> {a[cur]:,} ({a['percent_change']}%)")


if __name__ == "__main__":
    main()
