#!/usr/bin/env python3
"""
Fetch USASpending contract data by federal account (TAS code).

Cross-tabs CBJ appropriation accounts with USASpending obligation data,
allowing us to see which contract categories are funded from each account.

Usage:
  python3 scripts/fetch_usaspending_by_account.py

Output:
  data/usaspending_by_account.json - Contract data by federal account per agency
"""

import json
import time
from datetime import datetime
from pathlib import Path
from urllib.request import Request, urlopen

SCRIPT_DIR = Path(__file__).parent.absolute()
PROJECT_ROOT = SCRIPT_DIR.parent
DATA_DIR = PROJECT_ROOT / "data"

BASE_URL = "https://api.usaspending.gov/api/v2"

# State Department CBJ accounts with confirmed TAS codes
STATE_ACCOUNTS = {
    "diplomatic_programs": {
        "tas_code": "019-0113",
        "federal_account": "019-0113",
        "name": "Diplomatic and Consular Programs",
        "cbj_key": "diplomatic_programs",
    },
    "embassy_security": {
        "tas_code": "019-0535",
        "federal_account": "019-0535",
        "name": "Embassy Security, Construction, and Maintenance",
        "cbj_key": "embassy_security_construction",
    },
    "educational_cultural": {
        "tas_code": "019-0209",
        "federal_account": "019-0209",
        "name": "Educational and Cultural Exchange Programs",
        "cbj_key": "educational_cultural_exchange",
    },
    "contributions_international_orgs": {
        "tas_code": "019-1126",
        "federal_account": "019-1126",
        "name": "Contributions to International Organizations",
        "cbj_key": "contributions_international_orgs",
    },
    "international_peacekeeping": {
        "tas_code": "019-1124",
        "federal_account": "019-1124",
        "name": "Contributions for International Peacekeeping Activities",
        "cbj_key": "international_peacekeeping",
    },
    "inspector_general": {
        "tas_code": "019-0529",
        "federal_account": "019-0529",
        "name": "Office of the Inspector General",
        "cbj_key": "office_of_inspector_general",
    },
    "ned": {
        "tas_code": "019-0210",
        "federal_account": "019-0210",
        "name": "National Endowment for Democracy",
        "cbj_key": "national_endowment_democracy",
    },
    "capital_investment": {
        "tas_code": "019-0120",
        "federal_account": "019-0120",
        "name": "Capital Investment Fund",
        "cbj_key": "capital_investment_fund",
    },
}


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
            with urlopen(req, timeout=60) as resp:
                return json.loads(resp.read().decode("utf-8"))
        except Exception as e:
            if attempt < retries:
                print(f"    Retry {attempt + 1}... ({e})", flush=True)
                time.sleep(2)
            else:
                raise


def fetch_account_spending(federal_account, fiscal_year):
    """Fetch spending summary for a federal account in a given FY."""
    # This endpoint doesn't filter by specific account, so we use the
    # federal_accounts endpoint instead
    return None


def fetch_account_obligations(federal_account, fiscal_year):
    """Fetch total obligations for a federal account using the federal_accounts spending endpoint."""
    # Split federal_account into components
    parts = federal_account.split("-")
    agency_code = parts[0]
    main_account = parts[1]

    # Use the spending by category endpoint with federal account filter
    url = f"{BASE_URL}/search/spending_by_category/psc/"
    payload = {
        "filters": {
            "time_period": [
                {
                    "start_date": f"{fiscal_year - 1}-10-01",
                    "end_date": f"{fiscal_year}-09-30",
                }
            ],
            "tas_codes": [{"aid": agency_code, "main": main_account}],
        },
        "category": "psc",
        "limit": 20,
        "page": 1,
    }

    try:
        result = fetch_json(url, data=payload)
        return result
    except Exception as e:
        print(f"    Error: {e}")
        return None


def fetch_account_total(federal_account, fiscal_year):
    """Fetch total obligated amount for a federal account."""
    parts = federal_account.split("-")
    agency_code = parts[0]
    main_account = parts[1]

    url = f"{BASE_URL}/search/spending_over_time/"
    payload = {
        "group": "fiscal_year",
        "filters": {
            "time_period": [
                {
                    "start_date": f"{fiscal_year - 1}-10-01",
                    "end_date": f"{fiscal_year}-09-30",
                }
            ],
            "tas_codes": [{"aid": agency_code, "main": main_account}],
        },
    }

    try:
        result = fetch_json(url, data=payload)
        return result
    except Exception as e:
        print(f"    Error fetching total: {e}")
        return None


def fetch_all_state_accounts():
    """Fetch contract spending data for all State Department CBJ accounts."""
    results = {}

    for key, account in STATE_ACCOUNTS.items():
        print(f"\n  {account['name']} ({account['federal_account']}):")

        account_result = {
            "tas_code": account["tas_code"],
            "name": account["name"],
            "cbj_key": account["cbj_key"],
            "fiscal_years": {},
        }

        for fy in [2024, 2025]:
            print(f"    FY{fy}...", end=" ", flush=True)

            # Fetch contract categories (PSC)
            psc_data = fetch_account_obligations(account["federal_account"], fy)
            time.sleep(0.5)

            # Fetch spending over time
            total_data = fetch_account_total(account["federal_account"], fy)
            time.sleep(0.5)

            fy_result = {"categories": [], "total_obligated": None}

            if psc_data and "results" in psc_data:
                categories = []
                for item in psc_data["results"]:
                    categories.append(
                        {
                            "name": item.get("name", "Unknown"),
                            "code": item.get("code", ""),
                            "amount": item.get("amount", 0),
                        }
                    )
                fy_result["categories"] = categories
                fy_result["category_count"] = len(categories)

            if total_data and "results" in total_data:
                for item in total_data["results"]:
                    if item.get("aggregated_amount"):
                        fy_result["total_obligated"] = item["aggregated_amount"]

            account_result["fiscal_years"][str(fy)] = fy_result
            cats = fy_result.get("categories")
            cat_count = len(cats) if isinstance(cats, list) else 0
            total = fy_result.get("total_obligated")
            total_str = f"${float(total) / 1e6:.1f}M" if isinstance(total, (int, float)) else "N/A"
            print(f"{cat_count} categories, {total_str} obligated")

        results[key] = account_result

    return results


def main():
    print("USASpending Federal Account Contract Data")
    print("=" * 45)
    print("\nFetching State Department accounts...")

    state_results = fetch_all_state_accounts()

    output = {
        "version": "1.0.0",
        "last_updated": datetime.now().strftime("%Y-%m-%dT%H:%M:%S"),
        "source": "USASpending.gov API v2",
        "notes": "Contract spending by Product/Service Code (PSC) category for each federal account. Amounts are in dollars.",
        "agencies": {
            "state": {
                "agency_code": "019",
                "agency_name": "Department of State",
                "accounts": state_results,
            }
        },
    }

    DATA_DIR.mkdir(parents=True, exist_ok=True)
    output_path = DATA_DIR / "usaspending_by_account.json"
    with open(output_path, "w") as f:
        json.dump(output, f, indent=2)
    print(f"\nWrote {output_path} ({output_path.stat().st_size:,} bytes)")

    # Summary
    print("\nSummary:")
    for key, acct in state_results.items():
        for fy, fy_data in acct["fiscal_years"].items():
            total = fy_data.get("total_obligated")
            cats_list = fy_data.get("categories")
            cats = len(cats_list) if isinstance(cats_list, list) else 0
            total_str = f"${float(total) / 1e6:.1f}M" if isinstance(total, (int, float)) else "N/A"
            print(f"  {acct['name'][:40]:40s} FY{fy}: {cats:2d} categories, {total_str}")


if __name__ == "__main__":
    main()
