#!/usr/bin/env python3
"""Build the age x years-of-service cross-tab for DER.6 (experience structure).

DER.6 (technical lead, 2026-07-20): a Snapshot-view companion to the DER.5
exit-demographics chart, same grammar of graphics: horizontal bars over the
11 canonical age brackets, each bar stacked by years-of-service band. Shows
where institutional experience sits in the current workforce.

Source: the newest OPM Federal Workforce Data Employment record cube (the
same release extract_fedscope_demographics.py reads), one row per employee,
numeric length_of_service_years, age_bracket string. The 24 CFO Act agencies
(data/cfo_act_agencies.json, batch B2b);
Defense = DD + AR + NV + AF (DATA.65).

YoS bands (numeric LOS, exact cuts):
  lt5    under 5 years
  y5_14  5-14 years
  y15_24 15-24 years
  ge25   25 or more years
Rows whose LOS fails to parse land in "unknown" (kept only if nonzero).

Output: data/age_tenure_crosstab.json
  federal.age[bracket][band] = employees   (sum of the 24 CFO Act agencies)
  agencies[CODE].age         = same shape, one agency

Validation: per-agency totals must EXACTLY match total_employees per agency
in data/fedscope_demographics.json (same cube, same filter); the snapshot
date must match too. Any drift aborts the run.

Usage:
  uv run python3 scripts/build_age_tenure_crosstab.py
"""

from __future__ import annotations

import csv
import json
import os
from datetime import datetime
from pathlib import Path

# DATA.65 (2026-08-25): fold Army, Navy and Air Force (FedScope AR, NV, AF) into DD so
# Defense covers the whole department, the same rule extract_fedscope_demographics.py
# applies (single source of truth for the map).
from extract_fedscope_demographics import MERGE_INTO_AGENCY, TARGET_AGENCIES

PROJECT_ROOT = Path(__file__).parent.parent.absolute()
# FEDSCOPE_ROOT in the environment overrides the default (see the demographics
# extractor).
FEDSCOPE_ROOT = Path(
    os.environ.get("FEDSCOPE_ROOT")
    or PROJECT_ROOT.parent / "raw-data" / "data" / "raw" / "Fedscope"
)
DEMOGRAPHICS_FILE = PROJECT_ROOT / "data" / "fedscope_demographics.json"
OUTPUT_FILE = PROJECT_ROOT / "data" / "age_tenure_crosstab.json"

# TARGET_AGENCIES (imported above): the 24 CFO Act agencies, primary FedScope
# code -> canonical name, from data/cfo_act_agencies.json via scripts/cfo_act.py.

AGE_LABELS = {
    "A": "Less than 20",
    "B": "20-24",
    "C": "25-29",
    "D": "30-34",
    "E": "35-39",
    "F": "40-44",
    "G": "45-49",
    "H": "50-54",
    "I": "55-59",
    "J": "60-64",
    "K": "65 or more",
    "Z": "Unspecified",
}
AGE_ORDER = ["A", "B", "C", "D", "E", "F", "G", "H", "I", "J", "K", "Z"]
AGE_STRING_TO_CODE = {
    "LESS THAN 20": "A",
    "20-24": "B",
    "25-29": "C",
    "30-34": "D",
    "35-39": "E",
    "40-44": "F",
    "45-49": "G",
    "50-54": "H",
    "55-59": "I",
    "60-64": "J",
    "65 OR MORE": "K",
    "UNSPECIFIED": "Z",
    "": "Z",
}

BAND_ORDER = ["lt5", "y5_14", "y15_24", "ge25", "unknown"]
BAND_LABELS = {
    "lt5": "Under 5 years",
    "y5_14": "5-14 years",
    "y15_24": "15-24 years",
    "ge25": "25 or more years",
    "unknown": "Unspecified",
}


def los_band(los_str):
    try:
        years = float(los_str)
    except ValueError:
        return "unknown"
    if years < 5:
        return "lt5"
    if years < 15:
        return "y5_14"
    if years < 25:
        return "y15_24"
    return "ge25"


def newest_fwd_cube():
    """Newest 'YYYYMM Employment' folder holding employment_*.txt fact files."""
    best = None
    for cube in sorted(FEDSCOPE_ROOT.glob("[0-9][0-9][0-9][0-9][0-9][0-9] Employment")):
        ym = cube.name[:6]
        files = sorted((cube / "Full Data Files").glob(f"employment_{ym}_*.txt"))
        if files:
            best = (f"{ym[:4]}-{ym[4:6]}", files)
    if best is None:
        raise SystemExit(f"No FWD employment cube under {FEDSCOPE_ROOT}")
    return best


def blank_block():
    return {a: {b: 0 for b in BAND_ORDER} for a in AGE_ORDER}


def main():
    snapshot_date, fact_files = newest_fwd_cube()

    demo = json.loads(DEMOGRAPHICS_FILE.read_text())
    demo_date = demo.get("snapshot_date")
    if demo_date != snapshot_date:
        raise SystemExit(
            f"Cube snapshot {snapshot_date} != live demographics snapshot {demo_date}; "
            "refresh one or the other before building the cross-tab."
        )

    federal = blank_block()
    agencies = {
        c: {"name": n, "age": blank_block(), "total": 0} for c, n in TARGET_AGENCIES.items()
    }

    for path in fact_files:
        print(f"  Processing {path.name}...")
        with open(path, encoding="utf-8") as f:
            reader = csv.DictReader(f, delimiter="|", quotechar='"')
            for i, row in enumerate(reader):
                agency = row["agency_code"].strip()  # NEXT 116: agency field, not AGYSUB prefix
                agency = MERGE_INTO_AGENCY.get(agency, agency)  # DATA.65: AR/NV/AF -> DD
                if agency not in TARGET_AGENCIES:
                    continue
                age = AGE_STRING_TO_CODE.get(row["age_bracket"].strip().upper(), "Z")
                band = los_band(row["length_of_service_years"].strip())
                try:
                    count = int(row["count"])
                except ValueError, KeyError:
                    count = 1
                federal[age][band] += count
                agencies[agency]["age"][age][band] += count
                agencies[agency]["total"] += count
                if (i + 1) % 500000 == 0:
                    print(f"    {i + 1:,} rows processed...")

    # Validate against the live demographics file, agency by agency, exactly.
    demo_agencies = demo.get("agencies", {})
    mismatches = []
    for code, a in agencies.items():
        expected = (demo_agencies.get(code) or {}).get("total_employees")
        if expected != a["total"]:
            mismatches.append(f"{code}: crosstab {a['total']:,} vs demographics {expected:,}")
    if mismatches:
        raise SystemExit("Totals do not reconcile:\n  " + "\n  ".join(mismatches))

    grand = sum(a["total"] for a in agencies.values())
    if sum(sum(b.values()) for b in federal.values()) != grand:
        raise SystemExit("federal cells do not sum to the agency grand total")

    def prune(block):
        return {a: cells for a, cells in block.items() if any(cells.values())}

    out = {
        "version": "1.0.0",
        "created": datetime.now().isoformat(),
        "snapshot_date": snapshot_date,
        "source": (
            f"OPM Federal Workforce Data Employment record cube ({snapshot_date}), "
            "one row per employee; age from age_bracket, years of service banded "
            f"from numeric length_of_service_years. The {len(agencies)} CFO Act agencies, exactly "
            "reconciled per agency against data/fedscope_demographics.json. "
            "Regenerate: uv run python3 scripts/build_age_tenure_crosstab.py"
        ),
        "band_order": [b for b in BAND_ORDER if any(federal[a][b] for a in AGE_ORDER)],
        "band_labels": BAND_LABELS,
        "age_order": AGE_ORDER,
        "age_labels": AGE_LABELS,
        "grand_total": grand,
        "federal": {"age": prune(federal)},
        "agencies": {
            code: {"name": a["name"], "total": a["total"], "age": prune(a["age"])}
            for code, a in agencies.items()
        },
    }

    OUTPUT_FILE.parent.mkdir(parents=True, exist_ok=True)
    with open(OUTPUT_FILE, "w", encoding="utf-8") as f:
        json.dump(out, f, indent=2)
        f.write("\n")

    print(f"Wrote {OUTPUT_FILE}")
    print(
        f"  Snapshot {snapshot_date}; {grand:,} employees across {len(agencies)} agencies (reconciled)."
    )
    print("  Federal age x YoS (row sums):")
    for a in AGE_ORDER:
        if any(federal[a].values()):
            cells = " ".join(
                f"{BAND_LABELS[b]}={federal[a][b]:,}" for b in BAND_ORDER if federal[a][b]
            )
            print(f"    {AGE_LABELS[a]:<14} {cells}")


if __name__ == "__main__":
    main()
