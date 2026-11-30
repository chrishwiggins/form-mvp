#!/usr/bin/env python3
"""Build the UEI -> USASpending recipient-profile map (tickets 4.5, 4.5.2).

Ticket 4.5: link each contractor offsite to its USASpending recipient profile.
Ticket 4.5.2: "Use UEI as UEI, not regexp/name."

No API calls and no name matching: USASpending's spending_by_category endpoint
returns BOTH `uei` (the Unique Entity Identifier) and `recipient_id` natively on
every row, and fetch_contractors_faceted.py now persists them. This script just
pivots that data into a UEI -> {id, name} lookup for the frontend.

Why recipient_id is needed at all: the recipient PROFILE URL is keyed on
USASpending's recipient_id hash, not on the UEI. Verified 2026-07-19:
  GET /api/v2/recipient/<uei>/          -> HTTP 400
  GET /api/v2/recipient/<recipient_id>/ -> HTTP 200
The ids come back in the "-C" (child/recipient) form the profile expects.

History: an earlier version of this resolved contractor NAMES via keyword search,
on the mistaken premise that our data carried no entity key. It did; the fetch
simply was not persisting it. That script (resolve_contractor_recipients.py) is
obsolete and removed. Do not reintroduce name-based matching here.

Input:  data/contractors_faceted.json  (must contain uei + recipient_id)
Output: data/contractor_recipients.json
  { version, created, source, count, by_uei: { "<UEI>": {id, name}, ... } }

Usage:
  uv run python3 scripts/build_contractor_recipients.py
"""

from __future__ import annotations

import json
from datetime import datetime
from pathlib import Path

PROJECT_ROOT = Path(__file__).parent.parent.absolute()
FACETED = PROJECT_ROOT / "data" / "contractors_faceted.json"
OUTPUT_FILE = PROJECT_ROOT / "data" / "contractor_recipients.json"


def main():
    if not FACETED.exists():
        raise SystemExit(f"Missing {FACETED}; run fetch_contractors_faceted.py first.")

    data = json.load(open(FACETED))
    by_uei: dict[str, dict] = {}
    rows = 0
    rows_with_uei = 0

    for agency in data.get("agencies", {}).values():
        for dim in ("by_subagency", "by_category"):
            for facet_rows in agency.get(dim, {}).values():
                for c in facet_rows:
                    rows += 1
                    uei = (c.get("uei") or "").strip()
                    if not uei:
                        continue
                    rows_with_uei += 1
                    rid = (c.get("recipient_id") or "").strip()
                    if rid and uei not in by_uei:
                        by_uei[uei] = {"id": rid, "name": c.get("name", "")}

    if not by_uei:
        raise SystemExit(
            "No UEI -> recipient_id pairs found. The faceted file predates UEI "
            "capture; re-run scripts/fetch_contractors_faceted.py."
        )

    out = {
        "version": "3.0.0",
        "created": datetime.now().isoformat(),
        "source": (
            "Derived directly from data/contractors_faceted.json. USASpending "
            "spending_by_category returns both uei and recipient_id natively on every "
            "row, so no separate name or UEI resolution step is needed. recipient_id "
            "is the key the recipient profile URL requires (GET /api/v2/recipient/"
            "<uei>/ returns 400). "
            "Regenerate: uv run python3 scripts/build_contractor_recipients.py"
        ),
        "count": len(by_uei),
        "by_uei": by_uei,
    }

    OUTPUT_FILE.parent.mkdir(parents=True, exist_ok=True)
    with open(OUTPUT_FILE, "w", encoding="utf-8") as f:
        json.dump(out, f, indent=2)
        f.write("\n")

    print(f"Wrote {OUTPUT_FILE}")
    print(f"  {rows:,} contractor rows scanned; {rows_with_uei:,} carried a UEI.")
    print(f"  {len(by_uei):,} distinct UEIs mapped to a recipient profile id.")


if __name__ == "__main__":
    main()
