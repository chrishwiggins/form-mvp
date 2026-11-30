#!/usr/bin/env python3
"""Build the position-level Plum file for ticket 3.4.2.

Ticket 3.4.2: "Click on sub-agency and get names of positions and filled or not
(perhaps with color coding)." The shipped Plum files (plum_book_current.json)
carry only per-org COUNTS (total/filled/vacant/by_type). To show the actual
position list when a subagency row is clicked, we need position-level detail:
each position's TITLE, appointment type, and filled/vacant status, grouped by
agency and organization.

Source: data/source/plum_book_current.csv, the same cached ESCS PLUM export that
built plum_book_current.json (as retrieved 2026-07-18). No re-fetch needed; the
position rows are already on disk. We reuse fetch_plum_book.py's AGENCY_MAP,
normalize_whitespace, and PII_COLUMNS so agency keys and org names match the
existing files exactly and the same PII rule is enforced.

PII (critical): the CSV also carries IncumbentFirstName / IncumbentLastName. The
ticket asks for POSITION names (titles) and filled-or-not, NOT the incumbent
person's name; the related 3.5 explicitly says "No names for now." Per the
project's hard NO-PII rule AND the verbatim, we emit ONLY the position title,
appointment type, and filled/vacant status. Incumbent person names are never
read into the output.

Output: data/plum_positions_by_org.json
  {
    version, created, source, as_of,
    agencies: {
      <agency_key>: {
        <org_name>: {
          total, filled, vacant,
          positions: [ {title, type, status}, ... ]  # status: "Filled"|"Vacant"|"Unknown"
        }, ...
      }, ...
    }
  }

Usage:
  uv run python3 scripts/build_plum_positions_by_org.py
"""

from __future__ import annotations

import csv
import importlib.util
import json
from datetime import datetime
from pathlib import Path

SCRIPT_DIR = Path(__file__).parent.absolute()
PROJECT_ROOT = SCRIPT_DIR.parent
SOURCE_CSV = PROJECT_ROOT / "data" / "source" / "plum_book_current.csv"
OUTPUT_FILE = PROJECT_ROOT / "data" / "plum_positions_by_org.json"
CURRENT_JSON = PROJECT_ROOT / "data" / "plum_book_current.json"


def _load_fetch_module():
    spec = importlib.util.spec_from_file_location(
        "fetch_plum_book", SCRIPT_DIR / "fetch_plum_book.py"
    )
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


_fetch = _load_fetch_module()
map_agency = _fetch.map_agency
norm = _fetch.normalize_whitespace
PII_COLUMNS = _fetch.PII_COLUMNS


def main():
    if not SOURCE_CSV.exists():
        raise SystemExit(
            f"Missing {SOURCE_CSV}. Run scripts/fetch_plum_book.py first to cache the ESCS export."
        )

    # agency_key -> org_name -> {total, filled, vacant, positions:[...]}
    agencies: dict[str, dict[str, dict]] = {}
    total_rows = 0
    kept = 0

    with open(SOURCE_CSV, encoding="utf-8-sig") as f:
        # The export's header row changed by 2026-09-29; map to the legacy names.
        rows = _fetch.normalize_export_columns(list(csv.DictReader(f)))
    total_rows = len(rows)

    # DATA.66 (2026-08-26): the export has one row per INCUMBENCY, so the list
    # is built from resolve_positions() (unique positions, one status each),
    # the same rule that builds plum_book_current.json. Vacated positions (no
    # current incumbent, no vacancy listed) are counted per org but not listed.
    # PII rule unchanged: title/type/status ONLY. No incumbent names.
    for pos in _fetch.resolve_positions(rows):
        org = agencies.setdefault(pos["agency_key"], {}).setdefault(
            pos["org"], {"total": 0, "filled": 0, "vacant": 0, "vacated": 0, "positions": []}
        )
        if pos["status"] == "Vacated":
            org["vacated"] += 1
            continue
        org["total"] += 1
        if pos["status"] == "Filled":
            org["filled"] += 1
        else:
            org["vacant"] += 1
        org["positions"].append(
            {
                "title": pos["title"] or "(untitled position)",
                "type": pos["type"],
                "status": pos["status"],
            }
        )
        kept += 1

    # Sort each org's positions: vacant first (the interesting ones), then title.
    for orgs in agencies.values():
        for org in orgs.values():
            org["positions"].sort(key=lambda p: (p["status"] != "Vacant", p["title"]))

    # Read as_of from the existing current file so the citation stays in sync.
    as_of = None
    if CURRENT_JSON.exists():
        as_of = json.load(open(CURRENT_JSON)).get("as_of")

    out = {
        "version": "1.0.0",
        "created": datetime.now().isoformat(),
        "source": (
            "OPM Plum Book (ESCS API), position-level detail from the cached export "
            "data/source/plum_book_current.csv (same pull as plum_book_current.json). "
            "Position TITLES + appointment type + filled/vacant status only; incumbent "
            "person names are excluded (PII). "
            "Regenerate: uv run python3 scripts/build_plum_positions_by_org.py"
        ),
        "as_of": as_of,
        "agency_set": _fetch.AGENCY_SET,
        "note": (
            "Per-agency, per-organization position lists for the 3.4.2 subagency "
            "click-through. Positions carry title/type/status; no personal names."
        ),
        "agencies": agencies,
    }

    OUTPUT_FILE.parent.mkdir(parents=True, exist_ok=True)
    with open(OUTPUT_FILE, "w", encoding="utf-8") as f:
        json.dump(out, f, indent=2)
        f.write("\n")

    # Reconciliation against the counts file: per-agency filled/vacant totals must
    # match plum_book_current.json exactly (same source, same rows).
    print(f"Wrote {OUTPUT_FILE}")
    print(
        f"  {total_rows:,} CSV rows; {kept:,} kept (24 CFO Act agencies); {len(agencies)} agencies."
    )
    if CURRENT_JSON.exists():
        cur = json.load(open(CURRENT_JSON))["agencies"]
        print("\n  agency   positions  filled  vacant   (vs plum_book_current.json total)")
        for code in sorted(agencies):
            tot = sum(o["total"] for o in agencies[code].values())
            fil = sum(o["filled"] for o in agencies[code].values())
            vac = sum(o["vacant"] for o in agencies[code].values())
            ref = cur.get(code, {}).get("total_positions", "?")
            flag = "" if ref == tot else "  <-- MISMATCH"
            print(f"  {code:>7}  {tot:>8,}  {fil:>6,}  {vac:>6,}   ({ref}){flag}")


if __name__ == "__main__":
    main()
