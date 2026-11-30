#!/usr/bin/env python3
"""Build exit demographics (age/grade of the people separating) for DER.5.

DER.5 verbatim (technical lead, 2026-07-20): "build a chart of similar
grammar-of-graphics which shows age/grade of people exiting."

Source: the same OPM FedScope Separations RECORD-LEVEL cube used by ticket
2.4.2 (March_2025_Separations.txt, one row per separation, Apr 2024 -
Mar 2025). Each record carries AGELVLT (age bracket), GRD + PAYPLAN (grade),
and SEP (separation type), so the age and grade of separators is directly
published data, not an inference. Same 5 honest display categories as 2.4.2
(no fabricated DRP; see build_separations_by_agency.py for the full mapping
rationale) so the chart pair shares one legend and palette.

Output: data/separations_demographics.json
  federal.age[bracket_code][category]   = separations
  federal.grade[grade_code][category]   = separations
  agencies[i].age / .grade              = same shape, one agency
Age bracket codes A-K/Z mirror data/fedscope_demographics.json exactly.
Grade codes are GS grades "01".."15" (PAYPLAN == GS, numeric GRD) or "**"
for all non-GS pay plans, matching the demographics extractor's convention.

Validation (script refuses quietly-wrong output):
  - grand total must equal the 2.4.2 ground truth of 230,181
  - age-cell sum == grade-cell sum == grand total
  - per-agency cells sum to the federal cells
  - any unmapped SEP or age string aborts the run

Usage:
  uv run python3 scripts/build_separations_demographics.py
"""

from __future__ import annotations

import csv
import json
from collections import defaultdict
from datetime import datetime
from pathlib import Path

PROJECT_ROOT = Path(__file__).parent.parent.absolute()
DROPBOX = PROJECT_ROOT.parent / "raw-data"
SOURCE_FILE = (
    DROPBOX / "data" / "raw" / "Fedscope" / "2025 Separations" / "March_2025_Separations.txt"
)
OUTPUT_FILE = PROJECT_ROOT / "data" / "separations_demographics.json"

EXPECTED_GRAND_TOTAL = 230181  # 2.4.2 reconciled governmentwide total

SEP_TO_CATEGORY = {
    "SH": "rif",
    "SD": "retirement",
    "SE": "retirement",
    "SG": "retirement",
    "SC": "quit",
    "SA": "transfer",
    "SB": "transfer",
    "SJ": "other",
    "SL": "other",
}
CATEGORY_ORDER = ["rif", "retirement", "quit", "transfer", "other"]
CATEGORY_LABELS = {
    "rif": "Reduction in Force (RIF)",
    "retirement": "Retirement",
    "quit": "Quit / Resignation",
    "transfer": "Transfer Out",
    "other": "Other / Termination",
}

# Canonical age brackets, identical to extract_fedscope_demographics.py.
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
    "REDACTED": "Withheld (OPM redaction)",
}
AGE_ORDER = ["A", "B", "C", "D", "E", "F", "G", "H", "I", "J", "K", "Z", "REDACTED"]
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
    "REDACTED": "REDACTED",
}

GRADE_ORDER = [f"{g:02d}" for g in range(1, 16)] + ["**", "REDACTED"]
GRADE_LABELS = {
    **{f"{g:02d}": f"GS-{g}" for g in range(1, 16)},
    "**": "Non-GS pay plans",
    "REDACTED": "Withheld (OPM redaction)",
}


def cell():
    return {c: 0 for c in CATEGORY_ORDER}


def dim_block(order):
    return {k: cell() for k in order}


def main():
    if not SOURCE_FILE.exists():
        raise SystemExit(f"Missing source cube: {SOURCE_FILE}")

    federal = {"age": dim_block(AGE_ORDER), "grade": dim_block(GRADE_ORDER)}
    agencies = {}
    months = set()
    grand = 0
    unmapped_sep = defaultdict(int)
    unmapped_age = defaultdict(int)

    with open(SOURCE_FILE, encoding="utf-8", newline="") as f:
        reader = csv.DictReader(f, delimiter="|")
        for row in reader:
            months.add(row["EFDATE"])
            sep = row["SEP"].strip()
            catg = SEP_TO_CATEGORY.get(sep)
            n = int(row["COUNT"])
            if catg is None:
                unmapped_sep[sep] += n
                continue

            age_raw = row.get("AGELVLT", "").strip().upper()
            age = AGE_STRING_TO_CODE.get(age_raw)
            if age is None:
                unmapped_age[age_raw] += n
                continue

            grd = row.get("GRD", "").strip()
            payplan = row.get("PAYPLAN", "").strip().upper()
            if grd.upper() == "REDACTED" or payplan == "REDACTED":
                # OPM withholds age+grade on the same rows; keep the withheld
                # mass visible as its own bin, never mislabeled as Non-GS.
                grade = "REDACTED"
            elif payplan == "GS" and grd.isdigit() and 1 <= int(grd) <= 15:
                grade = grd.zfill(2)
            else:
                grade = "**"

            a = agencies.setdefault(
                row["AGY"].strip(),
                {
                    "name": row["AGYT"].strip(),
                    "age": dim_block(AGE_ORDER),
                    "grade": dim_block(GRADE_ORDER),
                    "total": 0,
                },
            )
            federal["age"][age][catg] += n
            federal["grade"][grade][catg] += n
            a["age"][age][catg] += n
            a["grade"][grade][catg] += n
            a["total"] += n
            grand += n

    if unmapped_sep:
        raise SystemExit(f"Unmapped SEP codes: {dict(unmapped_sep)}")
    if unmapped_age:
        raise SystemExit(f"Unmapped AGELVLT strings: {dict(unmapped_age)}")
    if grand != EXPECTED_GRAND_TOTAL:
        raise SystemExit(
            f"Grand total {grand:,} != expected {EXPECTED_GRAND_TOTAL:,} (2.4.2 ground truth)"
        )

    def block_sum(block):
        return sum(sum(c.values()) for c in block.values())

    for dim in ("age", "grade"):
        if block_sum(federal[dim]) != grand:
            raise SystemExit(f"federal.{dim} cells sum != grand total")
        agency_sum = sum(block_sum(a[dim]) for a in agencies.values())
        if agency_sum != grand:
            raise SystemExit(f"per-agency {dim} cells sum != grand total")

    # Drop all-zero Z / ** rows only if genuinely empty, keeping honest bins.
    def prune(block):
        return {
            k: v for k, v in block.items() if any(v.values()) or k not in ("Z",)
        }

    agency_list = [
        {"agency_code": code, **a, "age": prune(a["age"]), "grade": prune(a["grade"])}
        for code, a in agencies.items()
    ]
    agency_list.sort(key=lambda a: -a["total"])

    months_sorted = sorted(months)
    period = f"{months_sorted[0]} to {months_sorted[-1]}"

    out = {
        "version": "1.0.0",
        "created": datetime.now().isoformat(),
        "source": (
            "OPM FedScope Separations record-level cube "
            f"({period}), one row per separation; age from AGELVLT, grade from "
            "GRD+PAYPLAN (GS grades only; all other pay plans grouped as Non-GS). "
            "File: 'March_2025_Separations.txt'. "
            "Regenerate: uv run python3 scripts/build_separations_demographics.py"
        ),
        "period": period,
        "months": months_sorted,
        "note": (
            "Same cube, window, and 5 separation categories as "
            "data/separations_by_agency.json (ticket 2.4.2): RIF is OPM's exact "
            "field; OPM publishes no DRP category. Window Apr 2024 - Mar 2025 "
            "pre-dates most of the 2025 RIF/DRP wave. OPM redacts age and grade "
            "on a subset of records; that withheld mass is kept visible as its "
            "own bin rather than dropped or mislabeled."
        ),
        "category_order": CATEGORY_ORDER,
        "category_labels": CATEGORY_LABELS,
        "age_order": AGE_ORDER,
        "age_labels": AGE_LABELS,
        "grade_order": GRADE_ORDER,
        "grade_labels": GRADE_LABELS,
        "grand_total": grand,
        "federal": {"age": prune(federal["age"]), "grade": prune(federal["grade"])},
        "agency_count": len(agency_list),
        "agencies": agency_list,
    }

    OUTPUT_FILE.parent.mkdir(parents=True, exist_ok=True)
    with open(OUTPUT_FILE, "w", encoding="utf-8") as f:
        json.dump(out, f, indent=2)
        f.write("\n")

    print(f"Wrote {OUTPUT_FILE}")
    print(f"  Period {period}; grand total {grand:,} (matches 2.4.2 ground truth)")
    print("  Federal separations by age bracket:")
    for code in AGE_ORDER:
        row = federal["age"].get(code)
        if row and any(row.values()):
            print(f"    {AGE_LABELS[code]:<14} {sum(row.values()):>9,}")
    print("  Federal separations by grade (top lines):")
    for code in GRADE_ORDER:
        row = federal["grade"].get(code)
        if row and any(row.values()):
            print(f"    {GRADE_LABELS[code]:<16} {sum(row.values()):>9,}")


if __name__ == "__main__":
    main()
