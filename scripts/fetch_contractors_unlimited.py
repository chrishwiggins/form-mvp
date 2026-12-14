#!/usr/bin/env python3
"""
USASpending Unlimited Contractor Fetcher

Fetches unlimited contractor data from USASpending.gov API with full pagination
support. Bypasses Cloudflare IP blocking by running locally with your IP.

Outputs JSON files compatible with the live contractor API format.

Usage:
    python3 scripts/fetch_contractors_unlimited.py                    # All agencies
    python3 scripts/fetch_contractors_unlimited.py --agency state     # Single agency
    python3 scripts/fetch_contractors_unlimited.py --fiscal-year 2024 # Specific FY
    python3 scripts/fetch_contractors_unlimited.py --limit 100        # Max per agency
"""

import argparse
import concurrent.futures
import json
import os
import sys
import threading
import time
from datetime import datetime
from urllib.error import HTTPError, URLError
from urllib.request import Request, urlopen

# Import contractor normalization utility
from contractor_normalizer import ContractorNormalizer

# Progress must stay visible when stdout is a pipe: a backgrounded run piped
# through `tail -3` (2026-07-20) buffered everything, so the task log stayed
# at 0 bytes and a COMPLETED fetch was misread as dead and redundantly rerun.
sys.stdout.reconfigure(line_buffering=True)

# Agency codes (matches existing FORM data)
AGENCY_CODES = {
    "state": {"code": "019", "name": "Department of State"},
    "va": {"code": "036", "name": "Department of Veterans Affairs"},
    "doj": {"code": "015", "name": "Department of Justice"},
    "ag": {"code": "012", "name": "Department of Agriculture"},
    "commerce": {"code": "013", "name": "Department of Commerce"},
    "hhs": {"code": "075", "name": "Department of Health and Human Services"},
    "education": {"code": "091", "name": "Department of Education"},
    "dhs": {"code": "070", "name": "Department of Homeland Security"},
    "defense": {"code": "097", "name": "Department of Defense"},
    "treasury": {"code": "020", "name": "Department of the Treasury"},
    "labor": {"code": "1601", "name": "Department of Labor"},
    "energy": {"code": "089", "name": "Department of Energy"},
    "transportation": {"code": "069", "name": "Department of Transportation"},
    "hud": {"code": "086", "name": "Department of Housing and Urban Development"},
    "usaid": {"code": "072", "name": "Agency for International Development"},
}

# B6 ([internal note, not in this copy]): the rest of the 24 CFO Act agencies come from the
# canonical file, using USASpending's OWN toptier name (usaspending_name, added
# in B5). The awarding-agency filter matches on that name exactly; a wrong name
# returns zero rows silently (DATA.61). setdefault keeps the 15 entries above
# byte-for-byte as they were.
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import cfo_act  # noqa: E402

for _a in cfo_act.load():
    AGENCY_CODES.setdefault(
        _a["key"], {"code": _a["usaspending_toptier"], "name": _a["usaspending_name"]}
    )

BASE_URL = "https://api.usaspending.gov/api/v2"
OUTPUT_DIR = "data/contractors"
TSC_DAT_DIR = "../proprietary-data/contractors"

# Rate limiting - be respectful to USASpending.gov
REQUEST_DELAY = 0.5  # 500ms between requests
MAX_CONCURRENT_AGENCIES = 3  # Process max 3 agencies in parallel
PAGE_RETRIES = 4  # attempts per page before giving up (B6)
# REL.tgD.2: part-year windows. Both PIs chose October to June in each year
# until the whole of FY2026 is complete. A window gets its own file names, so
# the whole-year files and their completeness guard are never touched.
WINDOWS = {"oct-jun": {"suffix": "_oct_jun", "end": "06-30", "label": "October to June"}}
STRICT_PAGES = True  # a page that still fails stops the run; never save a partial universe

# Thread-safe print for parallel processing
print_lock = threading.Lock()


def format_currency(amount):
    """Format amount as currency string."""
    return f"${amount:,.0f}"


def safe_request(url, data=None, timeout=30):
    """Make HTTP request with error handling and retries."""
    try:
        if data:
            # POST request
            data_bytes = json.dumps(data).encode("utf-8")
            req = Request(
                url,
                data=data_bytes,
                headers={
                    "Content-Type": "application/json",
                    "User-Agent": "FORM-Research/1.0",
                },
            )
        else:
            # GET request
            req = Request(url, headers={"User-Agent": "FORM-Research/1.0"})

        with urlopen(req, timeout=timeout) as response:
            return json.loads(response.read().decode())

    except HTTPError as e:
        if e.code == 525:
            print("SSL handshake failed (525) - this indicates IP blocking")
            raise
        print(f"HTTP Error {e.code}: {e.reason}")
        raise
    except URLError as e:
        print(f"URL Error: {e}")
        raise
    except Exception as e:
        print(f"Request failed: {e}")
        raise


def safe_print(*args, **kwargs):
    """Thread-safe printing for parallel processing."""
    with print_lock:
        print(*args, **kwargs)


def fetch_agency_data_threadsafe(agency_key, fiscal_year, max_contractors):
    """Thread-safe wrapper for fetching agency data."""
    try:
        data = fetch_contractors_paginated(agency_key, fiscal_year, max_contractors)
        safe_print(f"✅ {agency_key}: {len(data['contractors'])} contractors")

        # Save individual agency file
        save_contractor_data(data, agency_key, fiscal_year)

        return agency_key, data

    except Exception as e:
        safe_print(f"❌ {agency_key}: {e}")
        return agency_key, {
            "agency": agency_key,
            "error": str(e),
            "fetchedAt": datetime.now().isoformat(),
        }


def period_suffix(window):
    """File name suffix for a window; empty for a whole fiscal year."""
    return WINDOWS[window]["suffix"] if window else ""


def period_end_date(fiscal_year, window):
    """Last day requested: September 30, or the window's end in the same fiscal year."""
    return f"{fiscal_year}-{WINDOWS[window]['end'] if window else '09-30'}"


def fetch_contractors_paginated(agency_key, fiscal_year=2025, max_contractors=500000, window=None):
    """Fetch all contractors for an agency with pagination."""
    info = AGENCY_CODES[agency_key]
    agency_name = info["name"]

    print(f"Fetching contractors + grantees for {agency_name} (FY{fiscal_year})...")

    # Initialize contractor normalizer for entity resolution at fetch time
    normalizer = ContractorNormalizer()

    url = f"{BASE_URL}/search/spending_by_category"
    base_payload = {
        "category": "recipient_duns",
        "filters": {
            "time_period": [
                {
                    "start_date": f"{fiscal_year - 1}-10-01",
                    "end_date": period_end_date(fiscal_year, window),
                }
            ],
            "agencies": [
                {
                    "type": "awarding",
                    "tier": "toptier",
                    "name": agency_name,
                }
            ],
            "award_type_codes": [
                "A",
                "B",
                "C",
                "D",
            ],  # Contract award types only for now
        },
        "limit": 50,  # Max per request
        "page": 1,
        "sort_by": "amount",
        "sort_order": "desc",
    }

    all_contractors = []
    page = 1
    total_fetched = 0
    api_calls = 0

    while total_fetched < max_contractors:
        print(f"  Page {page}... ", end="", flush=True)

        payload = base_payload.copy()
        payload["page"] = page
        payload["limit"] = min(50, max_contractors - total_fetched)

        try:
            # B6: retry a failed page instead of silently ending pagination
            # (the old `break` on any error saved a truncated universe as if
            # it were complete). After the last attempt the error propagates
            # and the outer handler below stops the run without writing.
            for attempt in range(1, PAGE_RETRIES + 1):
                try:
                    response = safe_request(url, data=payload, timeout=90)
                    api_calls += 1
                    break
                except (HTTPError, URLError, TimeoutError, OSError, ValueError):
                    api_calls += 1
                    if attempt == PAGE_RETRIES:
                        raise
                    print(f"(retry {attempt}) ", end="", flush=True)
                    time.sleep(5 * attempt)
            time.sleep(REQUEST_DELAY)  # Rate limiting

            if not response or "results" not in response:
                print("No results")
                break

            results = response["results"]
            if not results:
                print("Empty page")
                break

            # Process contractors. DER.7: uei is returned natively by
            # spending_by_category and is the entity key the profile links
            # need; losing it here was the root of the UEI demon.
            for item in results:
                contractor = {
                    "name": item.get("name", "Unknown"),
                    "recipient_id": item.get("id"),
                    "uei": item.get("uei"),
                    "amount": float(item.get("amount", 0)),
                    "contracts": int(item.get("count", 0)),  # Number of contracts
                    "fiscal_year": fiscal_year,
                }
                all_contractors.append(contractor)

            total_fetched += len(results)
            print(f"{len(results)} contractors (total: {total_fetched})")

            # Check if we have more pages
            has_more = response.get("hasMore", False) or len(results) == payload["limit"]
            if not has_more:
                print("  Reached end of data")
                break

            page += 1

        except Exception as e:
            print(f"Error on page {page}: {e}")
            if STRICT_PAGES:
                raise SystemExit(
                    f"{agency_key} FY{fiscal_year}: page {page} failed after "
                    f"{PAGE_RETRIES} attempts; refusing to save a truncated universe"
                )
            break

    print(f"  Total contractors fetched: {len(all_contractors)} ({api_calls} API calls)")
    raw_fetched = len(all_contractors)
    # Keep the API rows exactly as returned, before entity resolution merges
    # names (never delete raw inputs; data acquisition rules in CLAUDE.md).
    raw_rows = [dict(c) for c in all_contractors]
    # Written now because name matching can take hours and the pages took longer.
    request = {"url": url, "payload": base_payload, "api_calls": api_calls}
    write_raw_rows(raw_rows, agency_key, fiscal_year, request, datetime.now().isoformat(), window)

    # Apply entity resolution to consolidate duplicate contractors
    if all_contractors:
        original_count = len(all_contractors)
        print(f"  Applying entity resolution to {original_count} contractors...")

        # Add agency information for entity resolution
        for contractor in all_contractors:
            contractor["agency"] = agency_key

        # Consolidate contractors using entity resolution
        entities = normalizer.build_entity_mapping(all_contractors, similarity_threshold=0.8)

        # DER.7: keep the entity keys through consolidation when they are
        # UNAMBIGUOUS. A consolidated entity keeps a uei/recipient_id only
        # if its member rows agree on exactly one non-null value; any
        # ambiguity yields null and the frontend's honest search fallback.
        rows_by_name = {}
        for c in all_contractors:
            rows_by_name.setdefault(c["name"], []).append(c)

        def unambiguous_keys(raw_names):
            members = []
            for rn in raw_names or []:
                members.extend(rows_by_name.get(rn, []))
            ueis = {m["uei"] for m in members if m.get("uei")}
            rids = {m["recipient_id"] for m in members if m.get("recipient_id")}
            return (
                ueis.pop() if len(ueis) == 1 else None,
                rids.pop() if len(rids) == 1 else None,
            )

        # Convert entities back to contractor list format
        consolidated_contractors = []
        for entity in entities.values():
            entity_uei, entity_rid = unambiguous_keys(entity.raw_names)
            contractor = {
                "entity_id": entity.entity_id,
                "canonical_name": entity.canonical_name,
                "raw_names": entity.raw_names,
                "name": entity.canonical_name,  # For backward compatibility
                "recipient_id": entity_rid,
                "uei": entity_uei,
                "amount": entity.total_spending,
                "contracts": entity.contract_count,
                "fiscal_year": fiscal_year,
                "confidence_score": entity.confidence_score,
                "agencies": list(entity.agencies or []),
            }
            consolidated_contractors.append(contractor)

        # Sort by amount (largest first)
        consolidated_contractors.sort(key=lambda x: x["amount"], reverse=True)

        consolidated_count = len(consolidated_contractors)
        duplicates_removed = original_count - consolidated_count

        if duplicates_removed > 0:
            print(
                f"  ✅ Entity resolution: {original_count} → {consolidated_count} contractors ({duplicates_removed} duplicates consolidated)"
            )

        all_contractors = consolidated_contractors

    if all_contractors:
        top_contractor = all_contractors[0]
        print(
            f"  Top contractor: {top_contractor['name']} ({format_currency(top_contractor['amount'])})"
        )

    return {
        "agency": agency_key,
        "agency_name": agency_name,
        "fiscal_year": fiscal_year,
        "period": {
            "window": window,
            "label": WINDOWS[window]["label"] if window else "Whole fiscal year",
            "start_date": f"{fiscal_year - 1}-10-01",
            "end_date": period_end_date(fiscal_year, window),
        },
        "contractors": all_contractors,
        "raw_fetched": raw_fetched,
        "totalResults": len(all_contractors),
        "fetchedAt": datetime.now().isoformat(),
        "cached": False,
        "entity_resolution_applied": len(all_contractors) > 0,
    }


def write_raw_rows(raw_rows, agency_key, fiscal_year, request, fetched_at, window=None):
    """B6: keep the API rows from before name matching, so the merged file can be re-derived."""
    os.makedirs(TSC_DAT_DIR, exist_ok=True)
    raw_path = os.path.join(TSC_DAT_DIR, f"{agency_key}_contractors_fy{fiscal_year}{period_suffix(window)}_api_rows.json")
    with open(raw_path, "w") as f:
        json.dump(
            {
                "agency": agency_key,
                "fiscal_year": fiscal_year,
                "fetchedAt": fetched_at,
                "request": request,
                "note": "spending_by_category/recipient_duns rows exactly as returned, before entity resolution",
                "rows": raw_rows,
            },
            f,
        )
    print(f"Raw API rows saved to {raw_path} ({len(raw_rows)} rows)")


def save_contractor_data(data, agency_key, fiscal_year, window=None):
    """Save contractor data to JSON file(s) with smart routing."""
    # Estimate file size based on contractor count
    contractor_count = len(data.get("contractors", []))

    # Completeness guard (lesson from 2026-07-19: a throttled re-run silently
    # halved a dataset). Refuse to overwrite an existing file with one that
    # is more than 2% smaller; a genuinely shrunken universe needs a human.
    guard_name = f"{agency_key}_contractors_fy{fiscal_year}{period_suffix(window)}.json"
    for prior_dir in (TSC_DAT_DIR, OUTPUT_DIR):
        prior_path = os.path.join(prior_dir, guard_name)
        if os.path.exists(prior_path):
            try:
                with open(prior_path) as pf:
                    prior = json.load(pf)
                prior_count = prior.get("totalResults") or len(prior.get("contractors", []))
            except (ValueError, OSError):
                continue
            # Compare RAW fetched rows against the prior file: entity
            # resolution legitimately shrinks the stored count (it merged
            # 104 transportation duplicates on 2026-07-20 and tripped the
            # first version of this guard), but a THROTTLED fetch shrinks
            # the raw universe, which is what this guard is for.
            new_count = data.get("raw_fetched") or contractor_count
            if prior_count > 200 and new_count < prior_count * 0.98:
                raise SystemExit(
                    f"COMPLETENESS GUARD: {guard_name} raw fetch "
                    f"{new_count} vs prior {prior_count} rows (>2% shrink). "
                    "Refusing to overwrite; likely a throttled/partial fetch."
                )
            break
    estimated_size_kb = contractor_count * 0.16  # ~160 bytes per contractor

    filename = guard_name

    # Always save to this repository (for smaller datasets and fallback)
    os.makedirs(OUTPUT_DIR, exist_ok=True)
    src_filepath = os.path.join(OUTPUT_DIR, filename)

    # For large datasets, also save to the project's proprietary data repository
    # B6: every fetched agency keeps its full file in the project's proprietary data repository, which is the
    # only place finish_der7_landing.py reads; the old size threshold left
    # small agencies with a this repository copy only.
    if True:
        os.makedirs(TSC_DAT_DIR, exist_ok=True)
        dat_filepath = os.path.join(TSC_DAT_DIR, filename)

        with open(dat_filepath, "w") as f:
            json.dump(data, f, indent=2)
        print(
            f"Large dataset saved to {dat_filepath} ({contractor_count} contractors, ~{estimated_size_kb:.0f}KB)"
        )

        # Save a smaller version to this repository (first 200 contractors for fallback)
        if contractor_count > 200:
            fallback_data = data.copy()
            fallback_data["contractors"] = data["contractors"][:200]
            fallback_data["totalResults"] = 200
            fallback_data["note"] = (
                f"Fallback dataset (200/{contractor_count} contractors). Full dataset in the project's private data repository."
            )

            with open(src_filepath, "w") as f:
                json.dump(fallback_data, f, indent=2)
            print(f"Fallback saved to {src_filepath} (200 contractors)")
        else:
            # Small enough to save full dataset to both locations
            with open(src_filepath, "w") as f:
                json.dump(data, f, indent=2)
            print("Small dataset saved to both locations")
    else:
        # Small dataset - only save to this repository
        with open(src_filepath, "w") as f:
            json.dump(data, f, indent=2)
        print(f"Small dataset saved to {src_filepath} ({contractor_count} contractors)")

    return src_filepath


def main():
    global OUTPUT_DIR

    parser = argparse.ArgumentParser(
        description="Fetch unlimited contractor data from USASpending.gov"
    )
    parser.add_argument("--agency", help="Single agency to fetch (e.g., 'state')")
    parser.add_argument("--fiscal-year", type=int, default=2025, help="Fiscal year (default: 2025)")
    parser.add_argument(
        "--limit",
        type=int,
        default=500000,
        help="Max contractors per agency (default: 500000, use 0 for unlimited)",
    )
    parser.add_argument(
        "--output-dir",
        default=OUTPUT_DIR,
        help=f"Output directory (default: {OUTPUT_DIR})",
    )
    parser.add_argument(
        "--parallel",
        action="store_true",
        help="Use parallel processing for multiple agencies",
    )
    parser.add_argument(
        "--max-workers",
        type=int,
        default=MAX_CONCURRENT_AGENCIES,
        help=f"Max parallel workers (default: {MAX_CONCURRENT_AGENCIES})",
    )

    parser.add_argument(
        "--window",
        choices=sorted(WINDOWS),
        help="Fetch only part of the fiscal year, into separately named files",
    )

    args = parser.parse_args()
    OUTPUT_DIR = args.output_dir
    if args.window and args.parallel:
        parser.error("--window fetches run one at a time; drop --parallel")

    print("USASpending Unlimited Contractor Fetcher")
    print(f"Fiscal Year: {args.fiscal_year}")
    print(f"Max contractors per agency: {args.limit}")
    print(f"Output directory: {OUTPUT_DIR}")
    print(f"Parallel processing: {'enabled' if args.parallel else 'disabled'}")
    if args.parallel:
        print(f"Max parallel workers: {args.max_workers}")
    print()

    # Test connectivity first
    print("Testing USASpending.gov connectivity...")
    try:
        test_url = f"{BASE_URL}/references/toptier_agencies/"
        safe_request(test_url)
        print("✅ Connection successful")
    except Exception as e:
        print(f"❌ Connection failed: {e}")
        print("Make sure you're not running this from Cloudflare Workers!")
        return 1

    print()

    # Determine which agencies to fetch
    if args.agency:
        if args.agency not in AGENCY_CODES:
            print(f"Unknown agency: {args.agency}")
            print(f"Available: {', '.join(AGENCY_CODES.keys())}")
            return 1
        agencies_to_fetch = [args.agency]
    else:
        agencies_to_fetch = list(AGENCY_CODES.keys())

    print(f"Fetching data for {len(agencies_to_fetch)} agencies...")

    # Fetch data for each agency
    results = {}

    if args.parallel and len(agencies_to_fetch) > 1:
        # Parallel processing for multiple agencies
        print(f"🔄 Processing {len(agencies_to_fetch)} agencies in parallel...")

        with concurrent.futures.ThreadPoolExecutor(max_workers=args.max_workers) as executor:
            # Submit all agency fetch tasks
            future_to_agency = {
                executor.submit(
                    fetch_agency_data_threadsafe,
                    agency_key,
                    args.fiscal_year,
                    args.limit,
                ): agency_key
                for agency_key in agencies_to_fetch
            }

            # Collect results as they complete
            for future in concurrent.futures.as_completed(future_to_agency):
                agency_key, data = future.result()
                results[agency_key] = data

    else:
        # Sequential processing (original behavior)
        print(f"🔄 Processing {len(agencies_to_fetch)} agencies sequentially...")

        for agency_key in agencies_to_fetch:
            try:
                data = fetch_contractors_paginated(
                    agency_key, args.fiscal_year, args.limit, args.window
                )
                results[agency_key] = data
                print(f"✅ {agency_key}: {len(data['contractors'])} contractors")

                # Save individual agency file
                save_contractor_data(data, agency_key, args.fiscal_year, args.window)

            except Exception as e:
                print(f"❌ {agency_key}: {e}")
                results[agency_key] = {
                    "agency": agency_key,
                    "error": str(e),
                    "fetchedAt": datetime.now().isoformat(),
                }

            # Brief pause between agencies
            time.sleep(REQUEST_DELAY)
            print()

    # Save summary file
    summary_file = os.path.join(OUTPUT_DIR, f"contractors_summary_fy{args.fiscal_year}{period_suffix(args.window)}.json")
    summary = {
        "fiscal_year": args.fiscal_year,
        "agencies": len(agencies_to_fetch),
        "successful": len([r for r in results.values() if "contractors" in r]),
        "total_contractors": sum(len(r.get("contractors", [])) for r in results.values()),
        "fetchedAt": datetime.now().isoformat(),
        "agencies_data": {
            k: {"contractors": len(v.get("contractors", [])), "error": v.get("error")}
            for k, v in results.items()
        },
    }

    with open(summary_file, "w") as f:
        json.dump(summary, f, indent=2)

    print(f"Summary saved to {summary_file}")
    print()

    # Print final stats
    print("=== FINAL RESULTS ===")
    print(f"Agencies processed: {len(results)}")
    print(f"Total contractors: {summary['total_contractors']}")
    for agency, data in results.items():
        if "contractors" in data:
            count = len(data["contractors"])
            print(f"  {agency}: {count} contractors")
        else:
            print(f"  {agency}: ERROR - {data.get('error', 'Unknown')}")

    # Exit nonzero when any agency failed, so `make` and update_site.sh
    # report the failure instead of passing stale files off as fresh.
    failed = [k for k, v in results.items() if "contractors" not in v]
    if failed:
        print(f"❌ {len(failed)} of {len(results)} agencies failed: {', '.join(sorted(failed))}")
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
