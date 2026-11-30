#!/usr/bin/env python3
"""Aggregate the recovered July-2025 Plum snapshot for ticket 3.5.

Ticket 3.5: a "Biden vs 2025 vs 2026" time-point toggle on the Management/Plum
view. We held only two points (Biden archive + current July-2026). This adds a
genuine 2025 point from the Internet Archive Wayback capture of OPM's ESCS PLUM
CSV (2025-07-11), recovered 2026-07-19 (see [internal note, not in this copy]).

Source: data/source/plum_book_2025_07.csv (the Wayback 2025-07-11 capture). This
script emits data/plum_book_2025.json in the SAME per-agency shape as
plum_book_current.json (total_positions/filled/vacant/by_type + organizations),
so the frontend can treat it as a third snapshot in the toggle.

PII: same rule as 3.4.2 -- counts and org names only, NO incumbent person names.
aggregate_positions() (reused from fetch_plum_book.py) only reads AgencyName /
OrganizationName / AppointmentTypeDescription / PositionStatus, never the
Incumbent* columns.

Usage:
  uv run python3 scripts/build_plum_2025_snapshot.py
"""

from __future__ import annotations

import csv
import importlib.util
import json
from datetime import datetime
from pathlib import Path

SCRIPT_DIR = Path(__file__).parent.absolute()
PROJECT_ROOT = SCRIPT_DIR.parent
SOURCE_CSV = PROJECT_ROOT / "data" / "source" / "plum_book_2025_07.csv"
OUTPUT_FILE = PROJECT_ROOT / "data" / "plum_book_2025.json"

# Wayback capture identity, for transparent provenance in the output + UI.
WAYBACK_DATE = "2025-07-11"
WAYBACK_URL = "http://web.archive.org/web/20250711211406id_/https://escs.opm.gov/escs-net/api/pbpub/download-data"


def _load_fetch_module():
    spec = importlib.util.spec_from_file_location(
        "fetch_plum_book", SCRIPT_DIR / "fetch_plum_book.py"
    )
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


_fetch = _load_fetch_module()


def main():
    if not SOURCE_CSV.exists():
        raise SystemExit(
            f"Missing {SOURCE_CSV}. It is the Wayback 2025-07-11 ESCS capture; "
            "re-fetch from [internal note, not in this copy] if absent."
        )

    with open(SOURCE_CSV, encoding="utf-8-sig") as f:
        rows = list(csv.DictReader(f))

    # Reuse the exact aggregator that builds plum_book_current.json's shape.
    agg = _fetch.aggregate_positions(rows)
    agencies = _fetch.defaultdict_to_dict(agg)

    out = {
        "source": "OPM Plum Book (ESCS API), as archived by the Internet Archive Wayback Machine",
        "as_of": WAYBACK_DATE,
        "as_of_note": (
            f"Snapshot of the OPM ESCS PLUM directory as archived {WAYBACK_DATE} "
            f"(Internet Archive). Source: {WAYBACK_URL}. Recovered 2026-07-19; the "
            "ESCS live API only serves the current snapshot, so intermediate points "
            "are recovered from Wayback. See [internal note, not in this copy]."
        ),
        "description": "Political and career senior positions by agency, mid-2025 snapshot",
        "agency_set": _fetch.AGENCY_SET,
        "regenerate": "uv run python3 scripts/build_plum_2025_snapshot.py (reads data/source/plum_book_2025_07.csv)",
        "created": datetime.now().isoformat(),
        "agencies": agencies,
    }

    OUTPUT_FILE.parent.mkdir(parents=True, exist_ok=True)
    with open(OUTPUT_FILE, "w", encoding="utf-8") as f:
        json.dump(out, f, indent=2)
        f.write("\n")

    print(f"Wrote {OUTPUT_FILE}")
    tracked = sorted(agencies.keys())
    print(f"  {len(rows):,} CSV rows -> {len(tracked)} tracked agencies.")
    total = sum(a["total_positions"] for a in agencies.values())
    filled = sum(a["filled"] for a in agencies.values())
    vacant = sum(a["vacant"] for a in agencies.values())
    print(f"  CFO Act totals: {total:,} positions, {filled:,} filled, {vacant:,} vacant")
    print("\n  agency   total  filled  vacant   #orgs")
    for k in tracked:
        a = agencies[k]
        print(
            f"  {k:>7}  {a['total_positions']:>5} {a['filled']:>6} {a['vacant']:>6}   {len(a['organizations'])}"
        )


if __name__ == "__main__":
    main()
