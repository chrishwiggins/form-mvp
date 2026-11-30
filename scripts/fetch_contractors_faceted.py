#!/usr/bin/env python3
"""Fetch top contractors FACETED by subagency and PSC category (ticket 4.4.5).

Ticket 4.4.5: "Add Spending Category or Sub-Agency filters to the right of
Agency. Will be able to click on Subagency or spending category to filter."

The existing contractor files (data/contractors/*.json) list an agency's top
contractors with NO subagency or category dimension, so the contractor table
cannot be filtered by those. This fetches, for each agency, the top contractors
WITHIN each subagency and WITHIN each PSC spending category, so a click on a
subagency or category can swap the table to that facet's contractor list.

Source: USASpending.gov spending_by_category endpoint (category=recipient_duns),
FY2025 (the snapshot the filter operates on). Contract award types A/B/C/D, same
as the base contractor fetch. Two facet dimensions per agency:
  - by_subagency: for each subagency (from data/usaspending_subagency.json), a
    subtier-agency-filtered top-N contractor list.
  - by_category:  for each PSC category (from data/usaspending_contracts.json
    spending_by_category), a psc_codes-filtered top-N contractor list. The PSC
    "code" there is the top-level PSC group (e.g. "R499" -> we filter by its
    first char/prefix as USASpending psc_codes expects hierarchy nodes).

Output: data/contractors_faceted.json
  {
    version, created, source, fiscal_year, top_n,
    agencies: {
      <agency_key>: {
        by_subagency: { <subagency_name>: [ {name, amount}, ... ], ... },
        by_category:  { <category_name>: [ {name, amount}, ... ], ... }
      }, ...
    }
  }

Usage:
  # one agency first to prove the pipeline:
  uv run python3 scripts/fetch_contractors_faceted.py --agency hhs
  # then all 24:
  uv run python3 scripts/fetch_contractors_faceted.py
  # or add one agency to the existing file, keeping raw responses:
  uv run python3 scripts/fetch_contractors_faceted.py --agency nasa --merge --raw-dir <the project's proprietary data repository>/usaspending/<dir>
"""

from __future__ import annotations

import argparse
import json
import sys
import time
import urllib.request
from datetime import datetime
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import cfo_act  # noqa: E402

SCRIPT_DIR = Path(__file__).parent.absolute()
PROJECT_ROOT = SCRIPT_DIR.parent
OUTPUT_FILE = PROJECT_ROOT / "data" / "contractors_faceted.json"
SUBAGENCY_FILE = PROJECT_ROOT / "data" / "usaspending_subagency.json"
CONTRACTS_FILE = PROJECT_ROOT / "data" / "usaspending_contracts.json"

BASE_URL = "https://api.usaspending.gov/api/v2/search/spending_by_category"
AWARD_TYPES = ["A", "B", "C", "D"]  # contract award types (match base fetch)
REQUEST_DELAY = 0.4
MAX_RETRIES = 4  # USASpending drops connections under sustained load
RETRY_BACKOFF = 2.5  # seconds, multiplied by attempt number
TOP_N = 25

# The 24 CFO Act agencies, statutory order, from data/cfo_act_agencies.json
# (batch B5 of [internal note, not in this copy]). USAID was left out of the original 14
# (ticket 4.4.3) because its contract summaries were empty; that was a name bug
# (the fetchers sent 'U.S. Agency for International Development', and
# USASpending's toptier name is 'Agency for International Development'), so it
# is in now. AGENCY_CODES[key]["name"] is USASpending's own toptier name.
AGENCIES = cfo_act.order()
AGENCY_CODES = cfo_act.usaspending_agencies()

# Raw responses of the current agency, written per agency when --raw-dir is set.
_raw_log = []


def post(payload, timeout=40):
    req = urllib.request.Request(
        BASE_URL,
        data=json.dumps(payload).encode("utf-8"),
        headers={"User-Agent": "FORM-Research/1.0", "Content-Type": "application/json"},
    )
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return json.load(r)


def top_contractors(filters, top_n=TOP_N):
    """Return [{name, amount, uei, recipient_id}] top contractors for a filter block.

    Tickets 4.5/4.5.2: this endpoint natively returns `uei` (the Unique Entity
    Identifier) and `recipient_id` on every row, so we persist them here rather
    than resolving names after the fact. UEI is the canonical entity key and is
    what the USASpending recipient profile is keyed on.
    """
    payload = {
        "category": "recipient_duns",
        "filters": filters,
        "limit": top_n,
        "page": 1,
        "sort_by": "amount",
        "sort_order": "desc",
    }
    # USASpending drops connections under sustained load; retry with backoff so a
    # transient failure does not silently drop a whole facet from the output.
    resp = None
    for attempt in range(1, MAX_RETRIES + 1):
        try:
            resp = post(payload)
            break
        except Exception as e:
            if attempt == MAX_RETRIES:
                print(f"      ERROR after {MAX_RETRIES} attempts: {type(e).__name__}: {e}")
                return None
            time.sleep(RETRY_BACKOFF * attempt)
    if resp is None:
        return None
    _raw_log.append({"payload": payload, "response": resp})
    out = []
    for item in resp.get("results", []):
        name = (item.get("name") or "").strip()
        amt = item.get("amount")
        if name and amt:
            row = {"name": name, "amount": amt}
            if item.get("uei"):
                row["uei"] = item["uei"]
            if item.get("recipient_id"):
                row["recipient_id"] = item["recipient_id"]
            out.append(row)
    return out


def fetch_agency(agency_key, fiscal_year, dim="all", raw_dir=None):
    _raw_log.clear()
    try:
        return _fetch_agency(agency_key, fiscal_year, dim)
    finally:
        if raw_dir is not None:
            raw_dir.mkdir(parents=True, exist_ok=True)
            out = raw_dir / f"{agency_key}_fy{fiscal_year}_faceted_{dim}.json"
            out.write_text(
                json.dumps(
                    {
                        "fetched_at": datetime.now().isoformat(),
                        "url": BASE_URL,
                        "requests": _raw_log,
                    },
                    indent=1,
                )
            )
            print(f"    raw: {len(_raw_log)} responses -> {out}")


def _fetch_agency(agency_key, fiscal_year, dim="all"):
    toptier = AGENCY_CODES[agency_key]["name"]
    time_period = [{"start_date": f"{fiscal_year - 1}-10-01", "end_date": f"{fiscal_year}-09-30"}]

    subagency_data = json.load(open(SUBAGENCY_FILE))["agencies"].get(agency_key, {})
    subagencies = subagency_data.get("subagencies", [])
    contracts_data = json.load(open(CONTRACTS_FILE))["agencies"].get(agency_key, {})
    categories = contracts_data.get("spending_by_category", [])

    naics_categories = contracts_data.get("spending_by_naics", [])

    print(
        f"\n{agency_key} ({toptier}): {len(subagencies)} subagencies, "
        f"{len(categories)} categories, {len(naics_categories)} NAICS"
    )

    out = {}
    # SME.1 (2026-08-27): third facet dimension, independent of PSC per the
    # SME's design. Filter is USASpending's naics_codes on the same
    # recipient_duns search that powers the other two facets.
    if dim in ("all", "naics"):
        by_naics = {}
        for c in naics_categories:
            name = c.get("name")
            code = (c.get("code") or "").strip()
            if not name or not code:
                continue
            filters = {
                "time_period": time_period,
                "agencies": [{"type": "awarding", "tier": "toptier", "name": toptier}],
                "award_type_codes": AWARD_TYPES,
                "naics_codes": [code],
            }
            rows = top_contractors(filters)
            time.sleep(REQUEST_DELAY)
            if rows:
                by_naics[name] = rows
            print(f"    naics:     {name[:45]:45} ({code}) {len(rows) if rows else 0} contractors")
        out["by_naics"] = by_naics
    if dim == "naics":
        return out

    by_subagency = {}
    for s in subagencies:
        name = s.get("name")
        if not name:
            continue
        filters = {
            "time_period": time_period,
            "agencies": [{"type": "awarding", "tier": "subtier", "name": name}],
            "award_type_codes": AWARD_TYPES,
        }
        rows = top_contractors(filters)
        time.sleep(REQUEST_DELAY)
        if rows:
            by_subagency[name] = rows
        print(f"    subagency: {name[:45]:45} {len(rows) if rows else 0} contractors")

    by_category = {}
    for c in categories:
        name = c.get("name")
        code = (c.get("code") or "").strip()
        if not name or not code:
            continue
        # USASpending psc_codes expects PSC hierarchy nodes. The category code
        # (e.g. "R499") is a specific PSC; filtering by the exact code narrows to
        # that product/service. Pass the code directly.
        filters = {
            "time_period": time_period,
            "agencies": [{"type": "awarding", "tier": "toptier", "name": toptier}],
            "award_type_codes": AWARD_TYPES,
            "psc_codes": [code],
        }
        rows = top_contractors(filters)
        time.sleep(REQUEST_DELAY)
        if rows:
            by_category[name] = rows
        print(f"    category:  {name[:45]:45} ({code}) {len(rows) if rows else 0} contractors")

    out["by_subagency"] = by_subagency
    out["by_category"] = by_category
    return out


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--agency", help="Single agency key to fetch (default: all 24)")
    ap.add_argument(
        "--raw-dir",
        type=Path,
        help="Save every raw response here, one file per agency (the private data repo)",
    )
    ap.add_argument("--fiscal-year", type=int, default=2025)
    ap.add_argument(
        "--merge",
        action="store_true",
        help="Merge into existing output instead of overwriting (for incremental single-agency runs)",
    )
    ap.add_argument(
        "--force",
        action="store_true",
        help="Write even if this run produced fewer facets than the existing file",
    )
    ap.add_argument(
        "--dim",
        choices=["all", "naics"],
        default="all",
        help="Facet dimensions to fetch. 'naics' fetches only by_naics and merges "
        "it into the existing file, leaving by_subagency/by_category untouched.",
    )
    args = ap.parse_args()

    agencies = [args.agency] if args.agency else AGENCIES
    for a in agencies:
        if a not in AGENCY_CODES:
            raise SystemExit(f"Unknown agency key: {a}")

    result_agencies = {}
    if args.merge and OUTPUT_FILE.exists():
        result_agencies = json.load(open(OUTPUT_FILE)).get("agencies", {})

    if args.dim == "naics" and OUTPUT_FILE.exists():
        result_agencies = json.load(open(OUTPUT_FILE)).get("agencies", {})

    for a in agencies:
        fetched = fetch_agency(a, args.fiscal_year, dim=args.dim, raw_dir=args.raw_dir)
        merged = dict(result_agencies.get(a, {}))
        merged.update(fetched)
        result_agencies[a] = merged

    out = {
        "version": "1.0.0",
        "created": datetime.now().isoformat(),
        "source": (
            "USASpending.gov spending_by_category (recipient_duns), FY"
            f"{args.fiscal_year}, contract award types A/B/C/D. Top contractors "
            "faceted by awarding subtier agency, by PSC spending category, and by "
            "NAICS industry (SME.1; PSC and NAICS are independent codings). "
            "Regenerate: uv run python3 scripts/fetch_contractors_faceted.py "
            "(add --dim naics to refresh only the NAICS facet)"
        ),
        "fiscal_year": args.fiscal_year,
        "top_n": TOP_N,
        "agencies": result_agencies,
    }

    # Completeness guard: a rate-limited run silently drops facets (failed calls
    # return None). Refuse to overwrite an existing, more complete file unless
    # --force. Learned the hard way 2026-07-19: a throttled re-run cut 376 facets
    # to 182 and would have silently halved the shipped 4.4.5 filters.
    new_facets = sum(
        len(d.get("by_subagency", {})) + len(d.get("by_category", {})) + len(d.get("by_naics", {}))
        for d in result_agencies.values()
    )
    if OUTPUT_FILE.exists() and not args.force:
        prev = json.load(open(OUTPUT_FILE)).get("agencies", {})
        prev_facets = sum(
            len(d.get("by_subagency", {}))
            + len(d.get("by_category", {}))
            + len(d.get("by_naics", {}))
            for d in prev.values()
        )
        # Allow a small shrink (a facet can legitimately go empty between runs);
        # block only a material loss, which is the rate-limiting signature.
        if new_facets < prev_facets * 0.98:
            raise SystemExit(
                f"REFUSING TO WRITE: this run produced {new_facets} facets but the existing file "
                f"has {prev_facets} (>2% loss). Likely rate-limited/partial. Re-run (retries are "
                f"built in), or pass --force if the shrink is intended."
            )
        if new_facets < prev_facets:
            print(
                f"  NOTE: {prev_facets - new_facets} facet(s) fewer than the previous file "
                f"({new_facets} vs {prev_facets}); within tolerance, writing."
            )

    OUTPUT_FILE.parent.mkdir(parents=True, exist_ok=True)
    with open(OUTPUT_FILE, "w", encoding="utf-8") as f:
        json.dump(out, f, indent=2)
        f.write("\n")

    print(f"\nWrote {OUTPUT_FILE}")
    for a, d in result_agencies.items():
        print(
            f"  {a}: {len(d.get('by_subagency', {}))} subagency, {len(d.get('by_category', {}))} category, "
            f"{len(d.get('by_naics', {}))} naics facets"
        )


if __name__ == "__main__":
    main()
