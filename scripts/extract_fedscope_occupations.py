#!/usr/bin/env python3
"""Extract FedScope occupational-series data by agency.

Reads the pipe-delimited FWD Employment cube (one row per employee, with a
`count` multiplier) and writes `data/fedscope_occupations.json` with the
top-N occupational series per agency across the 24 CFO Act agencies
(Defense = DD + AR + NV + AF, DATA.65).

Usage:
    uv run python3 scripts/extract_fedscope_occupations.py \\
        --csv .../raw-data/data/raw/Fedscope/202605\\ Employment/Full\\ Data\\ Files/employment_202605_1.txt
"""

from __future__ import annotations

import argparse
import csv
import json
from collections import defaultdict
from datetime import datetime
from pathlib import Path

# DATA.65 (2026-08-25): fold Army, Navy and Air Force (FedScope AR, NV, AF) into DD so
# Defense covers the whole department, the same rule extract_fedscope_demographics.py
# applies (single source of truth for the map).
from extract_fedscope_demographics import MERGE_INTO_AGENCY, TARGET_AGENCIES

SCRIPT_DIR = Path(__file__).parent.absolute()
PROJECT_ROOT = SCRIPT_DIR.parent
OUTPUT_FILE = PROJECT_ROOT / "data" / "fedscope_occupations.json"

# TARGET_AGENCIES: the 24 CFO Act agencies (primary FedScope code -> canonical
# name, data/cfo_act_agencies.json via scripts/cfo_act.py), shared with the
# demographics extractor since batch B2b (2026-10-04). Names were upper-case
# OPM spellings before ("US AGENCY FOR INTERNATIONAL DEVELOPMENT").


def process_employment_data(csv_path: Path) -> tuple[dict, dict, dict]:
    """Walk the pipe-delimited FWD cube and aggregate by occ_code, two ways.

    Returns (agency_occ_counts, federal_occ_counts, occ_titles) where:
    - agency_occ_counts[agency_code][occ_code] = total employees (the 24 CFO Act agencies only)
    - federal_occ_counts[occ_code] = total employees across ALL agencies in the cube
    - occ_titles[occ_code] = {title, group, category}

    Ticket 2.3.1.4 needs a "full federal government" top-15 occupational-series
    chart, so we accumulate federal_occ_counts over EVERY row (before the
    TARGET_AGENCIES filter), in the same single pass. occ_titles is likewise
    captured for every occ_code (not just tracked agencies), so occupations
    that appear only in non-tracked agencies still get a title. Titles are
    identical cube-wide for a given occ code, so first-write-wins is safe.
    The per-agency accumulation below the filter is unchanged, so the existing
    `agencies` output stays byte-identical.
    """
    agency_occ_counts: dict[str, dict[str, int]] = defaultdict(lambda: defaultdict(int))
    federal_occ_counts: dict[str, int] = defaultdict(int)
    occ_titles: dict[str, dict[str, str]] = {}

    total_records = 0
    processed = 0

    print(f"Processing {csv_path}...")
    with open(csv_path, encoding="utf-8") as f:
        reader = csv.DictReader(f, delimiter="|")
        for row in reader:
            total_records += 1

            occ_code = row.get("occupational_series_code", "")
            if not occ_code:
                continue

            try:
                count = int(row.get("count", "1") or "1")
            except ValueError:
                count = 1

            # Federal-wide roll-up (ALL agencies) + title capture, before the
            # tracked-agency filter.
            federal_occ_counts[occ_code] += count
            if occ_code not in occ_titles:
                occ_titles[occ_code] = {
                    "title": row.get("occupational_series", ""),
                    "group": row.get("occupational_group", ""),
                    "category": row.get("occupational_category", ""),
                }

            # Per-agency roll-up (the 24 CFO Act agencies only).
            agency_code = row.get("agency_code", "")[:2]
            agency_code = MERGE_INTO_AGENCY.get(agency_code, agency_code)  # DATA.65: AR/NV/AF -> DD
            if agency_code not in TARGET_AGENCIES:
                continue

            agency_occ_counts[agency_code][occ_code] += count
            processed += 1

            if total_records % 500000 == 0:
                print(f"  Processed {total_records:,} records...")

    print(f"Processed {total_records:,} total records, {processed:,} for target agencies")
    return agency_occ_counts, federal_occ_counts, occ_titles


def _top_occupations(occ_counts: dict, occ_titles: dict, top_n: int) -> tuple[list, int]:
    """Build a sorted top-N top_occupations list from an {occ_code: count} dict.

    Returns (top_occs, total_employees). Shared by the per-agency blocks and the
    federal-wide block so both have an identical per-item schema.
    """
    sorted_occs = sorted(occ_counts.items(), key=lambda x: x[1], reverse=True)
    total_employees = sum(occ_counts.values())

    top_occs = []
    for occ_code, count in sorted_occs[:top_n]:
        info = occ_titles.get(
            occ_code, {"title": f"Unknown ({occ_code})", "group": "", "category": ""}
        )
        top_occs.append(
            {
                "rank": len(top_occs) + 1,
                "occ_code": occ_code,
                "title": info["title"],
                "family": info["group"],
                "type": info["category"],
                "employees": count,
                "percentage": round(count / total_employees * 100, 1) if total_employees else 0,
            }
        )
    return top_occs, total_employees


def build_output(
    agency_occ_counts: dict,
    federal_occ_counts: dict,
    occ_titles: dict,
    snapshot_date: str,
    top_n: int = 15,
) -> dict:
    output = {
        "version": "2.1.0",
        "created": datetime.now().isoformat(),
        "source": "OPM FedScope Federal Workforce Data (FWD) Employment cube",
        "snapshot_date": snapshot_date,
        "description": "Top occupational series by agency (the 24 CFO Act agencies) plus a full-federal-government roll-up (all agencies)",
        "top_n": top_n,
    }

    # Federal-wide block first (ticket 2.3.1.4): top-N occupational series
    # ranked across ALL agencies in the cube, not just the 24 CFO Act agencies.
    fed_top, fed_total = _top_occupations(federal_occ_counts, occ_titles, top_n)
    output["federal_wide"] = {
        "scope": "all_agencies",
        "name": "Full Federal Government (all agencies)",
        "total_employees": fed_total,
        "unique_occupations": len(federal_occ_counts),
        "top_occupations": fed_top,
    }

    # Per-agency blocks (the 24 CFO Act agencies), unchanged shape.
    output["agencies"] = {}
    for agency_code, occ_counts in agency_occ_counts.items():
        top_occs, total_employees = _top_occupations(occ_counts, occ_titles, top_n)
        output["agencies"][agency_code] = {
            "code": agency_code,
            "name": TARGET_AGENCIES.get(agency_code, f"Agency {agency_code}"),
            "total_employees": total_employees,
            "unique_occupations": len(occ_counts),
            "top_occupations": top_occs,
        }

    return output


def infer_snapshot_date(csv_path: Path) -> str:
    """Parse YYYYMM from a filename like employment_202605_1.txt -> '2026-05'."""
    stem = csv_path.stem
    for token in stem.split("_"):
        if len(token) == 6 and token.isdigit():
            return f"{token[:4]}-{token[4:]}"
    raise ValueError(f"Could not infer YYYYMM from {csv_path.name}")


def main():
    parser = argparse.ArgumentParser(
        description="Extract FedScope occupations from an FWD Employment cube"
    )
    parser.add_argument(
        "--csv", type=Path, required=True, help="Path to FWD Employment .txt (pipe-delimited)"
    )
    parser.add_argument("--top-n", type=int, default=15)
    args = parser.parse_args()

    snapshot_date = infer_snapshot_date(args.csv)
    print("=" * 60)
    print(f"FedScope Occupational Series Extraction ({snapshot_date})")
    print("=" * 60)

    agency_occ_counts, federal_occ_counts, occ_titles = process_employment_data(args.csv)
    output = build_output(
        agency_occ_counts, federal_occ_counts, occ_titles, snapshot_date, top_n=args.top_n
    )

    OUTPUT_FILE.parent.mkdir(parents=True, exist_ok=True)
    with open(OUTPUT_FILE, "w", encoding="utf-8") as f:
        json.dump(output, f, indent=2)
    print(f"\nOutput written to {OUTPUT_FILE}")

    # Federal-wide summary first (ticket 2.3.1.4). Explicitly print the 0610
    # NURSE line so the operator can eyeball it against the PM's ~106k example.
    fw = output["federal_wide"]
    print("\n" + "=" * 60)
    print(
        f"FULL FEDERAL GOVERNMENT (all agencies): {fw['total_employees']:,} employees, {fw['unique_occupations']} occs"
    )
    print("=" * 60)
    for occ in fw["top_occupations"]:
        print(f"  {occ['rank']:>2}. {occ['title']}: {occ['employees']:,} ({occ['percentage']}%)")
    nurse = next((o for o in fw["top_occupations"] if o["occ_code"] == "0610"), None)
    if nurse:
        print(f"\n  QA check: federal-wide 0610 NURSE = {nurse['employees']:,} (PM example ~106k)")
    else:
        print("\n  QA note: 0610 NURSE not in federal top-15; check federal_occ_counts directly.")

    print("\n" + "=" * 60)
    print(f"Per-agency summary ({len(output['agencies'])} CFO Act agencies)")
    print("=" * 60)
    for agency_code, data in sorted(output["agencies"].items()):
        print(
            f"\n{data['name']} ({agency_code}): {data['total_employees']:,} employees, {data['unique_occupations']} occs"
        )
        for occ in data["top_occupations"][:5]:
            print(f"  {occ['rank']}. {occ['title']}: {occ['employees']:,} ({occ['percentage']}%)")


if __name__ == "__main__":
    main()
