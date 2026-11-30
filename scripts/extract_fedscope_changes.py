#!/usr/bin/env python3
"""
Extract FedScope year-over-year changes (Sep 2024 vs Mar 2025).

LEGACY: data/fedscope_changes.json is now built by
build_fedscope_changes_from_snapshots.py from two demographics snapshots. Running this script OVERWRITES that file with the
older Sep 2024 vs Mar 2025 schema; do not run it for the site.

Parses OPM pre-built summary comparison files to compute deltas for:
- GS grade distribution per agency
- Subagency headcount changes
- Separations by type (quit, retirement, termination, etc.)

Input: OPM Summary Data files from 202503 Employment release
Output: data/fedscope_changes.json
"""

import csv
import json
from collections import defaultdict
from datetime import datetime
from pathlib import Path

import cfo_act

SCRIPT_DIR = Path(__file__).parent.absolute()
PROJECT_ROOT = SCRIPT_DIR.parent
TSC_PARENT = PROJECT_ROOT.parent.parent  # the collaboration folder
SUMMARY_DIR = (
    TSC_PARENT / "raw-data" / "data" / "raw" / "Fedscope" / "202503 Employment" / "Summary Data"
)
SEPARATIONS_DIR = TSC_PARENT / "raw-data" / "data" / "raw" / "Fedscope" / "2025 Separations"
OUTPUT_FILE = PROJECT_ROOT / "data" / "fedscope_changes.json"

# The 24 CFO Act agencies (data/cfo_act_agencies.json): primary FedScope code ->
# canonical name. Note this legacy extractor reads OPM's pre-built summary files,
# which key Defense's components separately (AR, NV, AF are not folded into DD).
TARGET_AGENCIES = cfo_act.fedscope_names()

GS_GRADES = [
    "01",
    "02",
    "03",
    "04",
    "05",
    "06",
    "07",
    "08",
    "09",
    "10",
    "11",
    "12",
    "13",
    "14",
    "15",
]
GS_LABELS = {g: f"GS-{int(g)}" for g in GS_GRADES}


def parse_tsv(filepath):
    """Parse a TAB-delimited OPM summary file, skipping masked rows."""
    rows = []
    with open(filepath, "r", encoding="utf-8") as f:
        reader = csv.DictReader(f, delimiter="\t")
        for row in reader:
            # Skip privacy-masked rows
            if row.get("AGY") == "10_OR_LESS":
                continue
            rows.append(row)
    return rows


def extract_gs_changes():
    """Extract GS grade distribution changes per agency (Sep 2024 vs Mar 2025).

    Uses the Agency_PayPlan_Grade_Series file which has per-agency,
    per-pay-plan, per-grade rows for both periods.
    """
    filepath = (
        SUMMARY_DIR / "Status Employment by Agency_PayPlan_Grade_Series_202503_and_202409.txt"
    )
    print(f"Parsing GS grade changes from {filepath.name}...")
    rows = parse_tsv(filepath)

    # Accumulate: {agency: {period: {grade: count}}}
    gs_data = defaultdict(lambda: defaultdict(lambda: defaultdict(int)))

    for row in rows:
        agy = row.get("AGY", "")
        if agy not in TARGET_AGENCIES:
            continue
        payplan = row.get("PAYPLAN", "")
        if payplan != "GS":
            continue
        grade = row.get("GRD", "").strip()
        if grade not in GS_GRADES:
            continue
        datecode = row.get("DATECODE", "")
        count = int(row.get("EMPCOUNT", 0))
        gs_data[agy][datecode][grade] += count

    # Build per-agency change arrays
    result = {}
    for agy in sorted(TARGET_AGENCIES):
        sep2024 = gs_data[agy].get("202409", {})
        mar2025 = gs_data[agy].get("202503", {})
        changes = []
        for grade in GS_GRADES:
            old = sep2024.get(grade, 0)
            new = mar2025.get(grade, 0)
            delta = new - old
            pct = round(delta / old * 100, 1) if old > 0 else 0
            changes.append(
                {
                    "grade": GS_LABELS[grade],
                    "sep2024": old,
                    "mar2025": new,
                    "change": delta,
                    "pct": pct,
                }
            )
        result[agy] = changes
        total_old = sum(sep2024.get(g, 0) for g in GS_GRADES)
        total_new = sum(mar2025.get(g, 0) for g in GS_GRADES)
        print(f"  {agy}: {total_old:,} -> {total_new:,} GS employees ({total_new - total_old:+,})")

    return result


def extract_subagency_changes():
    """Extract subagency headcount changes (Sep 2024 vs Mar 2025)."""
    filepath = SUMMARY_DIR / "Status Employment by Agency and SubAgency_202503_and_202409.txt"
    print(f"\nParsing subagency changes from {filepath.name}...")
    rows = parse_tsv(filepath)

    # Accumulate: {agency: {agysub: {period: {count, name}}}}
    sub_data = defaultdict(lambda: defaultdict(lambda: defaultdict(dict)))

    for row in rows:
        agy = row.get("AGY", "")
        if agy not in TARGET_AGENCIES:
            continue
        agysub = row.get("AGYSUB", "")
        if agysub == "10_OR_LESS":
            continue
        datecode = row.get("DATECODE", "")
        count = int(row.get("EMPCOUNT", 0))
        name = row.get("AGYSUBT", agysub)
        sub_data[agy][agysub][datecode] = {"count": count, "name": name}

    result = {}
    for agy in sorted(TARGET_AGENCIES):
        changes = []
        for agysub, periods in sub_data[agy].items():
            old_data = periods.get("202409", {"count": 0, "name": agysub})
            new_data = periods.get("202503", {"count": 0, "name": agysub})
            old = old_data["count"]
            new = new_data["count"]
            name = new_data.get("name", old_data.get("name", agysub))
            delta = new - old
            pct = round(delta / old * 100, 1) if old > 0 else 0
            changes.append(
                {
                    "code": agysub,
                    "name": name,
                    "sep2024": old,
                    "mar2025": new,
                    "change": delta,
                    "pct": pct,
                }
            )
        # Sort by absolute change (biggest reductions first)
        changes.sort(key=lambda x: x["change"])
        result[agy] = changes
        n_decrease = sum(1 for c in changes if c["change"] < 0)
        n_increase = sum(1 for c in changes if c["change"] > 0)
        print(
            f"  {agy}: {len(changes)} subagencies ({n_decrease} decreased, {n_increase} increased)"
        )

    return result


def extract_separations():
    """Extract separations by type per agency (Apr 2024 - Mar 2025)."""
    filepath = SEPARATIONS_DIR / "Dynamics Separations by Agency and SubAgency_202404_to_202503.txt"
    print(f"\nParsing separations from {filepath.name}...")
    rows = parse_tsv(filepath)

    # Accumulate: {agency: {sep_type: count}}
    sep_data = defaultdict(lambda: defaultdict(int))

    for row in rows:
        agy = row.get("AGY", "")
        if agy not in TARGET_AGENCIES:
            continue
        sep_type = row.get("SEPT", row.get("SEP", "Unknown"))
        count = int(row.get("SEP_COUNT", 0))
        sep_data[agy][sep_type] += count

    result = {}
    for agy in sorted(TARGET_AGENCIES):
        types = sep_data[agy]
        total = sum(types.values())
        by_type = sorted(
            [
                {
                    "type": t,
                    "count": c,
                    "pct": round(c / total * 100, 1) if total else 0,
                }
                for t, c in types.items()
            ],
            key=lambda x: x["count"],
            reverse=True,
        )
        result[agy] = {
            "total": total,
            "period": "Apr 2024 - Mar 2025",
            "by_type": by_type,
        }
        top3 = ", ".join(f"{t['type']}={t['count']:,}" for t in by_type[:3])
        print(f"  {agy}: {total:,} total separations (top: {top3})")

    return result


def main():
    print("=" * 60)
    print("FedScope Year-over-Year Changes Extraction")
    print("=" * 60)

    gs_changes = extract_gs_changes()
    subagency_changes = extract_subagency_changes()
    separations = extract_separations()

    # Build combined output
    output = {
        "version": "1.0.0",
        "created": datetime.now().isoformat(),
        "source": "OPM FedScope Summary Data (202503 release)",
        "periods": ["2024-09", "2025-03"],
        "description": "Year-over-year workforce changes: GS grade shifts, subagency headcounts, and separations by type",
        "agencies": {},
    }

    for agy in sorted(TARGET_AGENCIES):
        output["agencies"][agy] = {
            "code": agy,
            "name": TARGET_AGENCIES[agy],
            "gs_changes": gs_changes.get(agy, []),
            "subagency_changes": subagency_changes.get(agy, []),
            "separations": separations.get(agy, {}),
        }

    OUTPUT_FILE.parent.mkdir(parents=True, exist_ok=True)
    with open(OUTPUT_FILE, "w", encoding="utf-8") as f:
        json.dump(output, f, indent=2)

    size_kb = OUTPUT_FILE.stat().st_size / 1024
    print(f"\nOutput written to {OUTPUT_FILE} ({size_kb:.0f} KB)")
    print(f"Agencies: {len(output['agencies'])}")


if __name__ == "__main__":
    main()
