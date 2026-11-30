#!/usr/bin/env python3
"""Build the separations-by-agency file for the 2.4.2 horizontal bar chart.

Ticket 2.4.2: "view separations in a horizontal bar plot. Default = full federal
government. Bars = agencies, stacks = separation type. Select an agency -> bars
become first-level sub-agencies."

Source: OPM FedScope Separations RECORD-LEVEL cube (March_2025_Separations.txt,
one row per separation, Apr 2024 - Mar 2025). We use the record cube, NOT the
pre-aggregated by-agency dynamics file, because the dynamics file masks every
agency x subagency x sep-type cell of 10 or fewer into a "10_OR_LESS" pseudo-
agency (16% of all separations there could not be attributed to an agency). The
record cube has no such masking, so every separation is attributed exactly. The
governmentwide totals of both sources reconcile to 230,181, and the record cube's
per-type totals (SC 85,356 / SD 60,948 / SJ 33,265 / SA 27,477 / SL 17,845 /
SG 4,194 / SE 908 / SB 119 / SH 69) are the ground truth we build from.

This is the newest OPM separations release; the rest of the site runs on May 2026
EMPLOYMENT data, so the separations window pre-dates the 2025 RIF/DRP wave. That
currency gap is stated in the output `source`/`note` and surfaced to PMs
([internal note, not in this copy], 2.4.2).

SEPARATION TYPES (native OPM SEP field; there is NO "DRP" category in OPM data):
  SA Transfer Out - Individual Transfer
  SB Transfer Out - Mass Transfer
  SC Quit
  SD Retirement - Voluntary
  SE Retirement - Early Out
  SG Retirement - Other
  SH Reduction In Force (RIF)
  SJ Termination (Expired Appt/Other)
  SL Other Separation

The PM ask named "DRP / RIF / Other" stacks. RIF is native and exact (SH). DRP
(Deferred Resignation Program / "Fork in the Road") is NOT an OPM-published
separation type; those resignations are recorded as Quit (SC) or Other (SL) and
are not separable here. We do NOT fabricate a DRP bucket (site should not lie).
Instead we group into five honest display categories, RIF broken out:

  rif         = SH
  retirement  = SD + SE + SG
  quit        = SC
  transfer    = SA + SB
  other       = SJ + SL

The record cube has no small-cell masking, so every separation is attributed to
a real agency and subagency; `masked_small_cells` stays zero (kept in the schema
so a masked pre-agg source could still be plugged in without a shape change).

Usage:
  uv run python3 scripts/build_separations_by_agency.py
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
OUTPUT_FILE = PROJECT_ROOT / "data" / "separations_by_agency.json"

# SEP code -> display category. RIF broken out per the PM ask; no fabricated DRP.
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

# The masking pseudo-agency: OPM rolls cells with <=10 seps into this key.
MASK_KEY = "10_OR_LESS"


def zero_cats():
    return {c: 0 for c in CATEGORY_ORDER}


def main():
    if not SOURCE_FILE.exists():
        raise SystemExit(f"Missing source cube: {SOURCE_FILE}")

    # agency code -> {name, totals{cat:n}, subagencies{code:{name, totals}}}
    agencies = {}
    months = set()
    masked = zero_cats()  # the 10_OR_LESS pseudo-agency line
    grand = zero_cats()
    unmapped_sep = defaultdict(int)

    with open(SOURCE_FILE, encoding="utf-8", newline="") as f:
        reader = csv.DictReader(f, delimiter="|")
        for row in reader:
            months.add(row["EFDATE"])
            sep = row["SEP"].strip()
            cat = SEP_TO_CATEGORY.get(sep)
            # COUNT is 1 per row in the record cube; read it rather than assume, so
            # a future pre-summed cube would still tally correctly.
            n = int(row["COUNT"])
            if cat is None:
                unmapped_sep[sep] += n
                continue

            agy = row["AGY"].strip()
            if agy == MASK_KEY:
                # Record cube has no <=10 masking; this branch is defensive only.
                masked[cat] += n
                grand[cat] += n
                continue

            a = agencies.setdefault(
                agy,
                {"name": row["AGYT"].strip(), "totals": zero_cats(), "subagencies": {}},
            )
            a["totals"][cat] += n
            grand[cat] += n

            sub = row["AGYSUB"].strip()
            subt = row["AGYSUBT"].strip()
            s = a["subagencies"].setdefault(sub, {"name": subt, "totals": zero_cats()})
            s["totals"][cat] += n

    if unmapped_sep:
        # A SEP code we did not classify would silently shrink columns; refuse quietly-wrong output.
        raise SystemExit(f"Unmapped SEP codes (fix SEP_TO_CATEGORY): {dict(unmapped_sep)}")

    # Serialize agencies sorted by total separations desc; subagencies likewise.
    def total_of(totals):
        return sum(totals.values())

    agency_list = []
    for code, a in agencies.items():
        subs = [
            {
                "subagency_code": scode,
                "name": s["name"],
                "totals": s["totals"],
                "total": total_of(s["totals"]),
            }
            for scode, s in a["subagencies"].items()
        ]
        subs.sort(key=lambda s: -s["total"])
        agency_list.append(
            {
                "agency_code": code,
                "name": a["name"],
                "totals": a["totals"],
                "total": total_of(a["totals"]),
                "subagencies": subs,
            }
        )
    agency_list.sort(key=lambda a: -a["total"])

    grand_total = total_of(grand)
    months_sorted = sorted(months)
    period = f"{months_sorted[0]} to {months_sorted[-1]}"

    out = {
        "version": "1.0.0",
        "created": datetime.now().isoformat(),
        "source": (
            "OPM FedScope Separations record-level cube "
            f"({period}), one row per separation, aggregated over all "
            f"{len(months_sorted)} months. "
            "File: 'March_2025_Separations.txt'. "
            "Regenerate: uv run python3 scripts/build_separations_by_agency.py"
        ),
        "period": period,
        "months": months_sorted,
        "note": (
            "Separation types are OPM's native SEP field. RIF (SH) is exact. There "
            "is no DRP (Deferred Resignation Program) category in OPM data; those "
            "resignations are recorded as Quit or Other and are not separable here. "
            "This window (Apr 2024 - Mar 2025) is OPM's newest separations release "
            "and pre-dates most of the 2025 RIF/DRP wave. Built from the record-level "
            "cube (no small-cell masking); every separation is attributed to a real "
            "agency and subagency."
        ),
        "category_order": CATEGORY_ORDER,
        "category_labels": CATEGORY_LABELS,
        "grand_totals": grand,
        "grand_total": grand_total,
        "masked_small_cells": {"totals": masked, "total": total_of(masked)},
        "agency_count": len(agency_list),
        "agencies": agency_list,
    }

    OUTPUT_FILE.parent.mkdir(parents=True, exist_ok=True)
    with open(OUTPUT_FILE, "w", encoding="utf-8") as f:
        json.dump(out, f, indent=2)
        f.write("\n")

    print(f"Wrote {OUTPUT_FILE}")
    print(f"  Period {period}; {len(months_sorted)} months; {len(agency_list)} agencies.")
    print(f"  Grand total separations: {grand_total:,}")
    for c in CATEGORY_ORDER:
        print(f"    {CATEGORY_LABELS[c]:<28} {grand[c]:>9,}")
    print(f"    {'(masked <=10 cells)':<28} {total_of(masked):>9,}")
    print("\n  Top 8 agencies by total separations:")
    for a in agency_list[:8]:
        print(f"    {a['total']:>8,}  {a['name']} ({len(a['subagencies'])} subagencies)")


if __name__ == "__main__":
    main()
