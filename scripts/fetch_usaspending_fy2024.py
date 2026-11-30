#!/usr/bin/env python3
"""
Fetch FY2024 USASpending contract data and compute YoY changes vs FY2025.

Fetches the same contract categories, top contractors, and subagency spending
as the Phase 2 script but for FY2024, then computes deltas against existing
FY2025 data files.

Output:
  data/usaspending_contracts_fy2024.json  - raw FY2024 contract data
  data/usaspending_subagency_fy2024.json  - raw FY2024 subagency data
  data/usaspending_changes.json           - pre-computed FY2024 vs FY2025 deltas
"""

import json
import sys
import time
from datetime import datetime
from pathlib import Path
from urllib.error import URLError
from urllib.request import Request, urlopen

sys.path.insert(0, str(Path(__file__).resolve().parent))
import cfo_act  # noqa: E402

SCRIPT_DIR = Path(__file__).parent.absolute()
PROJECT_ROOT = SCRIPT_DIR.parent
DATA_DIR = PROJECT_ROOT / "data"

BASE_URL = "https://api.usaspending.gov/api/v2"

# The 24 CFO Act agencies from data/cfo_act_agencies.json (plan
# [internal note, not in this copy], batch B5): {key: {"code": toptier, "name": USASpending's
# own toptier name}}. Never retype this map; edit the canonical file.
AGENCY_CODES = cfo_act.usaspending_agencies()

FY = 2024  # The fiscal year to fetch


def fetch_json(url, data=None, retries=2):
    """Fetch JSON from URL with error handling and retries."""
    for attempt in range(retries + 1):
        try:
            if data:
                body = json.dumps(data).encode("utf-8")
                req = Request(
                    url,
                    data=body,
                    headers={
                        "User-Agent": "FORM-Project/2.0",
                        "Content-Type": "application/json",
                    },
                )
            else:
                req = Request(url, headers={"User-Agent": "FORM-Project/2.0"})
            with urlopen(req, timeout=30) as resp:
                return json.loads(resp.read().decode("utf-8"))
        except (URLError, TimeoutError) as e:
            if attempt < retries:
                print(f"  Retry {attempt + 1}/{retries} after error: {e}")
                time.sleep(2)
            else:
                print(f"  Failed after {retries + 1} attempts: {e}")
                return None


def format_currency(amount):
    if amount >= 1e12:
        return f"${amount / 1e12:.2f}T"
    if amount >= 1e9:
        return f"${amount / 1e9:.1f}B"
    if amount >= 1e6:
        return f"${amount / 1e6:.1f}M"
    return f"${amount:,.0f}"


def fetch_subagency_spending(agency_key):
    info = AGENCY_CODES[agency_key]
    url = f"{BASE_URL}/search/spending_by_category"
    payload = {
        "category": "awarding_subagency",
        "filters": {
            "time_period": [{"start_date": f"{FY - 1}-10-01", "end_date": f"{FY}-09-30"}],
            "agencies": [{"type": "awarding", "tier": "toptier", "name": info["name"]}],
            # DATA.64 (2026-08-22): contracts only, like the category and
            # contractor calls. Without this the sub-agency rows include grants
            # and direct payments, so VBA showed $204B of benefit outlays on a
            # contracting page.
            "award_type_codes": ["A", "B", "C", "D"],
        },
        "limit": 50,
        "page": 1,
    }
    return fetch_json(url, data=payload)


def fetch_contract_categories(agency_key):
    info = AGENCY_CODES[agency_key]
    url = f"{BASE_URL}/search/spending_by_category"
    payload = {
        "category": "psc",
        "filters": {
            "time_period": [{"start_date": f"{FY - 1}-10-01", "end_date": f"{FY}-09-30"}],
            "agencies": [{"type": "awarding", "tier": "toptier", "name": info["name"]}],
            "award_type_codes": ["A", "B", "C", "D"],
        },
        "limit": 20,
        "page": 1,
    }
    return fetch_json(url, data=payload)


def fetch_top_contractors(agency_key):
    info = AGENCY_CODES[agency_key]
    url = f"{BASE_URL}/search/spending_by_category"
    payload = {
        "category": "recipient_duns",
        "filters": {
            "time_period": [{"start_date": f"{FY - 1}-10-01", "end_date": f"{FY}-09-30"}],
            "agencies": [{"type": "awarding", "tier": "toptier", "name": info["name"]}],
            "award_type_codes": ["A", "B", "C", "D"],
        },
        "limit": 10,
        "page": 1,
    }
    return fetch_json(url, data=payload)


def fetch_all():
    """Fetch FY2024 contracts and subagency data for all agencies."""
    contracts = {}
    subagency = {}

    for key, info in AGENCY_CODES.items():
        print(f"\n{key.upper()} ({info['name']})...")

        # Categories
        print("  Categories (PSC)...")
        psc = fetch_contract_categories(key)
        categories = []
        if psc and "results" in psc:
            categories = [
                {
                    "name": r.get("name", "?"),
                    "code": r.get("code", ""),
                    "amount": r.get("amount", 0),
                }
                for r in psc["results"]
            ]
            print(f"  {len(categories)} categories")
        time.sleep(0.5)

        # Contractors
        print("  Top contractors...")
        cont = fetch_top_contractors(key)
        top_contractors = []
        if cont and "results" in cont:
            top_contractors = [
                {
                    "name": r.get("name", "?"),
                    "amount": r.get("amount", 0),
                    "id": r.get("id"),
                }
                for r in cont["results"]
            ]
            if top_contractors:
                print(
                    f"  Top: {top_contractors[0]['name']} ({format_currency(top_contractors[0]['amount'])})"
                )
        time.sleep(0.5)

        contracts[key] = {
            "agency_name": info["name"],
            "agency_code": info["code"],
            "fiscal_year": FY,
            "spending_by_category": categories,
            "top_contractors": top_contractors,
        }

        # Subagency
        print("  Subagency spending...")
        sub = fetch_subagency_spending(key)
        subs = []
        if sub and "results" in sub:
            subs = [
                {
                    "name": r.get("name", "?"),
                    "amount": r.get("amount", 0),
                    "id": r.get("id"),
                }
                for r in sub["results"]
            ]
            print(f"  {len(subs)} subagencies")
        time.sleep(0.5)

        subagency[key] = {
            "agency_name": info["name"],
            "agency_code": info["code"],
            "fiscal_year": FY,
            "subagencies": subs,
            "total_subagencies": len(subs),
        }

    return contracts, subagency


def delta_rows(old_amounts, new_amounts, limit):
    """FY2024 -> FY2025 rows for one block: union of names, top `limit` by
    FY2025 amount, pct = delta/old (100 when old is zero and new is not).
    The one rule every *_changes block uses (also imported by
    [internal script, not in this copy]).

    Ties on the FY2025 amount (typically names absent in FY2025, amount 0)
    break by name. Before 2026-10-04 they broke by Python's randomized set
    order, so which tied names made the cut varied between runs; the files
    written then (ag and hud contractor_changes) hold one such draw."""
    names = sorted(
        set(old_amounts) | set(new_amounts),
        key=lambda n: (-new_amounts.get(n, 0), n),
    )
    rows = []
    for name in names[:limit]:
        old_amt = old_amounts.get(name, 0)
        new_amt = new_amounts.get(name, 0)
        delta = new_amt - old_amt
        pct = round(delta / old_amt * 100, 1) if old_amt else (100.0 if new_amt else 0)
        rows.append(
            {
                "name": name,
                "fy2024": old_amt,
                "fy2025": new_amt,
                "change": delta,
                "pct": pct,
            }
        )
    return rows


def agency_changes(agency_name, old_c, new_c, old_s, new_s):
    """The usaspending_changes.json entry for one agency, from its FY2024 and
    FY2025 contract entries (old_c, new_c) and sub-agency entries (old_s, new_s)."""

    def amounts(entry, field):
        # Rows are matched by name, so two registrations sharing a name (NASA
        # and Defense list THE BOEING COMPANY twice) are summed. Before
        # 2026-10-04 the last one silently won; Defense's stored entry in
        # data/usaspending_changes.json was built that way.
        out = {}
        for row in entry.get(field, []):
            out[row["name"]] = out.get(row["name"], 0) + (row["amount"] or 0)
        return out

    return {
        "agency_name": agency_name,
        "category_changes": delta_rows(
            amounts(old_c, "spending_by_category"), amounts(new_c, "spending_by_category"), 20
        ),
        "contractor_changes": delta_rows(
            amounts(old_c, "top_contractors"), amounts(new_c, "top_contractors"), 15
        ),
        "subagency_changes": delta_rows(
            amounts(old_s, "subagencies"), amounts(new_s, "subagencies"), 20
        ),
    }


def compute_changes(fy2024_contracts, fy2024_subagency):
    """Compute YoY changes by comparing FY2024 to existing FY2025 files."""
    # Load existing FY2025 data
    with open(DATA_DIR / "usaspending_contracts.json") as f:
        fy2025_contracts = json.load(f)
    with open(DATA_DIR / "usaspending_subagency.json") as f:
        fy2025_subagency = json.load(f)

    changes = {}

    for key in AGENCY_CODES:
        changes[key] = agency_changes(
            AGENCY_CODES[key]["name"],
            fy2024_contracts.get(key, {}),
            fy2025_contracts.get("agencies", {}).get(key, {}),
            fy2024_subagency.get(key, {}),
            fy2025_subagency.get("agencies", {}).get(key, {}),
        )
        category_changes = changes[key]["category_changes"]
        contractor_changes = changes[key]["contractor_changes"]

        # Print summary
        biggest_cat = max(category_changes, key=lambda x: abs(x["change"]), default=None)
        biggest_cont = max(contractor_changes, key=lambda x: abs(x["change"]), default=None)
        if biggest_cat:
            print(
                f"  {key.upper()} biggest category shift: {biggest_cat['name']} ({format_currency(biggest_cat['change'])})"
            )
        if biggest_cont:
            print(
                f"  {key.upper()} biggest contractor shift: {biggest_cont['name']} ({format_currency(biggest_cont['change'])})"
            )

    return changes


def main():
    print("=" * 60)
    print(f"USASpending FY{FY} Fetch + YoY Changes")
    print(f"Timestamp: {datetime.now().isoformat()}")
    print("=" * 60)

    contracts, subagency = fetch_all()

    # Save raw FY2024 data
    contracts_file = DATA_DIR / f"usaspending_contracts_fy{FY}.json"
    with open(contracts_file, "w") as f:
        json.dump(
            {
                "fetched_at": datetime.now().isoformat(),
                "source": f"USASpending.gov API (FY{FY})",
                "fiscal_year": FY,
                "agencies": contracts,
            },
            f,
            indent=2,
        )
    print(f"\nSaved FY{FY} contracts to {contracts_file}")

    subagency_file = DATA_DIR / f"usaspending_subagency_fy{FY}.json"
    with open(subagency_file, "w") as f:
        json.dump(
            {
                "fetched_at": datetime.now().isoformat(),
                "source": f"USASpending.gov API (FY{FY})",
                "fiscal_year": FY,
                "agencies": subagency,
            },
            f,
            indent=2,
        )
    print(f"Saved FY{FY} subagency to {subagency_file}")

    # Compute changes vs FY2025
    print(f"\n--- Computing FY{FY} vs FY2025 changes ---")
    changes = compute_changes(contracts, subagency)

    changes_file = DATA_DIR / "usaspending_changes.json"
    with open(changes_file, "w") as f:
        json.dump(
            {
                "created": datetime.now().isoformat(),
                "source": "USASpending.gov API",
                "periods": [f"FY{FY}", "FY2025"],
                "description": f"Year-over-year contract spending changes (FY{FY} vs FY2025)",
                "agencies": changes,
            },
            f,
            indent=2,
        )
    print(f"\nSaved changes to {changes_file}")
    print("\nDone.")


if __name__ == "__main__":
    main()
